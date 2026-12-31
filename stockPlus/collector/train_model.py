import os
import fcntl
import pymysql
import pandas as pd
import numpy as np
import torch
import torch.nn as nn
import torch.optim as optim
from sklearn.preprocessing import StandardScaler
from scipy.stats import spearmanr
import joblib
import xgboost as xgb
from ai_engine import (
    DB_CONFIG,
    DEFAULT_ENSEMBLE_WEIGHTS,
    FEATURE_COLS,
    MODEL_DIR,
    build_market_regime_maps,
    compute_stock_features,
    StockLSTM,
    StockTCN,
    StockPatchTST,
    resolve_ensemble_weights,
    resolve_strategy_mode_weights,
)
os.makedirs(MODEL_DIR, exist_ok=True)


def atomic_torch_save(state_dict, path):
    tmp = f"{path}.tmp"
    torch.save(state_dict, tmp)
    os.replace(tmp, path)


def atomic_joblib_dump(obj, path):
    tmp = f"{path}.tmp"
    joblib.dump(obj, tmp)
    os.replace(tmp, path)


def atomic_xgb_save(model, path):
    d, base = os.path.split(path)
    tmp = os.path.join(d, f".tmp_{base}")
    model.save_model(tmp)
    os.replace(tmp, path)


from datetime import datetime as _run_dt
import shutil as _shutil

STAGING_DIR = os.path.join(MODEL_DIR, f".staging_{os.getpid()}_{_run_dt.now().strftime('%Y%m%d_%H%M%S')}")


def _count_scorable_days(dates, min_per_day=20):
    _, counts = np.unique(dates, return_counts=True)
    return int(np.sum(counts >= min_per_day))


def _calc_daily_ic(preds, y_true, dates):
    """[v59.8] 상수·동점·비정상 예측일도 0.0으로 동일 반영 (운 좋은 하루만 남는 착시 차단)"""
    df_e = pd.DataFrame({'d': dates, 'p': preds, 'y': y_true})
    d_ics = []
    for _, g in df_e.groupby('d'):
        if len(g) < 20:
            continue
        pv = g['p'].values.astype(np.float64)
        yv = g['y'].values.astype(np.float64)
        if not np.all(np.isfinite(pv)) or np.std(pv) < 1e-9:
            d_ics.append(0.0)
            continue
        ic_d, _ = spearmanr(pv, yv)
        d_ics.append(0.0 if np.isnan(ic_d) else float(ic_d))
    return float(np.mean(d_ics)) if d_ics else 0.0


def _live_model_dir():
    ptr = os.path.join(MODEL_DIR, 'active_version.txt')
    if os.path.exists(ptr):
        try:
            ver = open(ptr, 'r', encoding='utf-8').read().strip()
            if ver:
                vdir = os.path.join(MODEL_DIR, ver)
                if os.path.isdir(vdir):
                    return vdir
        except OSError:
            pass
    return MODEL_DIR


def _scale_seq3d(X_raw, scaler):
    n, t, c = X_raw.shape
    return scaler.transform(X_raw.reshape(-1, c)).reshape(n, t, c).astype(np.float32)


def _load_live_ensemble_weights():
    try:
        conn = pymysql.connect(**DB_CONFIG)
        try:
            with conn.cursor(pymysql.cursors.DictCursor) as cur:
                cur.execute("SELECT weight_lstm, weight_tcn, weight_patchtst, weight_xgb FROM collector_config WHERE id = 1")
                return resolve_ensemble_weights(cur.fetchone() or {})
        finally:
            conn.close()
    except Exception as e:
        print(f">>> [Warn] Failed to load collector_config weights ({e}) -> using engine default {DEFAULT_ENSEMBLE_WEIGHTS}")
    return DEFAULT_ENSEMBLE_WEIGHTS


def _load_live_pillar_weights():
    """[v61.0 / v61.1] 운영 collector_config의 3축(Q/AI/S) 가중치 조회 (공용 resolve_strategy_mode_weights)"""
    try:
        conn = pymysql.connect(**DB_CONFIG)
        try:
            with conn.cursor() as cur:
                cur.execute("SELECT ai_strategy_mode FROM collector_config WHERE id = 1")
                row = cur.fetchone()
                if row and row[0]:
                    wq, wai, ws, _ = resolve_strategy_mode_weights(row[0])
                    return (wq, wai, ws)
        finally:
            conn.close()
    except Exception:
        pass
    wq, wai, ws, _ = resolve_strategy_mode_weights('BALANCED')
    return (wq, wai, ws)


def _build_gate_composite_scores(X20_gate_raw, ai_ens, pillar_weights):
    """[v61.0] 원시 피처 기반 Q/S 프록시 + RSI 과열 감점으로 운영 종합점수(Q+AI+S) 리플레이 산출"""
    wq, wai, ws = pillar_weights
    last_f = np.asarray(X20_gate_raw[:, -1, :], dtype=np.float64)
    idx_map = {c: i for i, c in enumerate(FEATURE_COLS)}
    def _col(name, default=0.0):
        i = idx_map.get(name)
        if i is None or i >= last_f.shape[1]:
            return np.full(len(last_f), default, dtype=np.float64)
        return np.nan_to_num(last_f[:, i], nan=default, posinf=default, neginf=default)

    rsi = np.clip(_col('rsi14_norm', 0.0) * 25.0 + 50.0, 0.0, 100.0)
    ma5_gap = _col('ma5_ma20_gap', 0.0)
    vol_surge = _col('vol_surge', 1.0)
    pos_20h = _col('pos_20d_high', 0.0)
    q_proxy = np.clip(
        40.0
        + np.where(rsi <= 35.0, 15.0, 0.0)
        + np.where(np.abs(ma5_gap) < 2.0, 10.0, 0.0)
        + np.where(ma5_gap < 0.0, -10.0, 6.0)
        + np.where(vol_surge >= 2.0, 15.0, np.where(vol_surge >= 1.3, 6.0, 0.0)),
        0.0, 100.0,
    )
    f_r = _col('foreign_ratio', 0.0)
    i_r = _col('institution_ratio', 0.0)
    p_r = _col('program_ratio', 0.0)
    sp5 = _col('smart_persist_5d', 0.0)
    s_proxy = np.clip(
        20.0
        + np.clip(p_r * 10.0, 0.0, 30.0)
        + np.where((f_r > 0) & (i_r > 0), 18.0, np.where((f_r > 0) | (i_r > 0), 8.0, 0.0))
        + np.clip(sp5 * 20.0, 0.0, 20.0)
        + np.clip(vol_surge * 4.0, 0.0, 12.0),
        0.0, 100.0,
    )
    rsi_mult = np.where(
        pos_20h < -15.0, 1.0,
        np.where(rsi >= 75.0, 0.70, np.where(rsi >= 65.0, 0.90, np.where(rsi >= 60.0, 0.96, 1.0))),
    )
    base = np.clip((q_proxy * wq) + (np.asarray(ai_ens, dtype=np.float64) * wai) + (s_proxy * ws), 0.0, 100.0)
    return base * rsi_mult


def _calibrate_daily_ens(pl, pt, pp, px, dates, weights, return_valid_mask=False):
    """[v60.1 / v61.3] 운영과 동일: 정상(finite) 표본만으로 일별 Z-score 보정 + 종목별 정상 모델 가중치 재정규화"""
    wl, wt, wp, wx = weights
    out = np.full(len(dates), np.nan, dtype=np.float32)
    valid_mask = np.zeros(len(dates), dtype=bool)
    df_tmp = pd.DataFrame({'d': dates})
    arrs = [np.asarray(pl, dtype=np.float64), np.asarray(pt, dtype=np.float64),
            np.asarray(pp, dtype=np.float64), np.asarray(px, dtype=np.float64)]
    ws = [wl, wt, wp, wx]
    for _, idx_grp in df_tmp.groupby('d').groups.items():
        idxs = np.asarray(idx_grp)
        scores = []
        oks = []
        for a in arrs:
            v = a[idxs]
            ok = np.isfinite(v)
            oks.append(ok)
            sc = np.full(len(idxs), 50.0, dtype=np.float64)
            if np.any(ok):
                vo = v[ok]
                s = float(np.std(vo))
                if s < 1e-6:
                    sc[ok] = np.clip(50.0 + vo * 6.0, 5.0, 95.0)
                else:
                    sc[ok] = np.clip(50.0 + ((vo - float(np.mean(vo))) / s) * 15.0, 5.0, 95.0)
            scores.append(sc)
        num = np.zeros(len(idxs), dtype=np.float64)
        den = np.zeros(len(idxs), dtype=np.float64)
        for sc, ok, w in zip(scores, oks, ws):
            num[ok] += sc[ok] * w
            den[ok] += w
        daily_scores = np.full(len(idxs), 50.0, dtype=np.float64)
        np.divide(num, den, out=daily_scores, where=den > 0)
        out[idxs] = daily_scores
        valid_mask[idxs] = (den > 0)
    return (out, valid_mask) if return_valid_mask else out


def _record_promotion_history(candidate_version, live_version, gate_start, gate_end,
                              paired_days=None, ic_new=None, ic_live=None,
                              ai_top10_new=None, ai_top10_old=None,
                              qas_top10_new=None, qas_top10_old=None,
                              valid_ratio=None, decision='REJECTED', reason=''):
    """[v62.0] 재학습·승격 심사 결과를 ai_model_promotion_history 테이블에 영구 기록"""
    try:
        hc = pymysql.connect(**DB_CONFIG)
        try:
            with hc.cursor() as cur:
                cur.execute("""
                    CREATE TABLE IF NOT EXISTS ai_model_promotion_history (
                        id BIGINT AUTO_INCREMENT PRIMARY KEY,
                        ran_at DATETIME NOT NULL,
                        candidate_version VARCHAR(64),
                        live_version VARCHAR(64),
                        gate_start_date VARCHAR(16),
                        gate_end_date VARCHAR(16),
                        paired_days INT,
                        ic_new DOUBLE,
                        ic_live DOUBLE,
                        ai_top10_new DOUBLE,
                        ai_top10_old DOUBLE,
                        qas_top10_new DOUBLE,
                        qas_top10_old DOUBLE,
                        valid_ratio DOUBLE,
                        decision VARCHAR(24) NOT NULL,
                        reason TEXT,
                        INDEX idx_mph_ran_at (ran_at)
                    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
                """)
                cur.execute("""
                    INSERT INTO ai_model_promotion_history
                        (ran_at, candidate_version, live_version, gate_start_date, gate_end_date,
                         paired_days, ic_new, ic_live, ai_top10_new, ai_top10_old,
                         qas_top10_new, qas_top10_old, valid_ratio, decision, reason)
                    VALUES (NOW(), %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                """, (
                    str(candidate_version or '')[:64],
                    str(live_version or '')[:64],
                    str(gate_start or '')[:16],
                    str(gate_end or '')[:16],
                    int(paired_days) if paired_days is not None else None,
                    float(ic_new) if ic_new is not None and np.isfinite(ic_new) else None,
                    float(ic_live) if ic_live is not None and np.isfinite(ic_live) else None,
                    float(ai_top10_new) if ai_top10_new is not None and np.isfinite(ai_top10_new) else None,
                    float(ai_top10_old) if ai_top10_old is not None and np.isfinite(ai_top10_old) else None,
                    float(qas_top10_new) if qas_top10_new is not None and np.isfinite(qas_top10_new) else None,
                    float(qas_top10_old) if qas_top10_old is not None and np.isfinite(qas_top10_old) else None,
                    float(valid_ratio) if valid_ratio is not None and np.isfinite(valid_ratio) else None,
                    str(decision)[:24],
                    str(reason or '')[:1000],
                ))
            hc.commit()
        finally:
            hc.close()
    except Exception as _pe:
        print(f">>> [Warn] Failed to record promotion history: {_pe}")


_LAST_IDX_TO_DATE = {}


def _fmt_gate_date(val):
    if val is None:
        return ''
    s = str(val).strip()
    if len(s) == 8 and s.isdigit():
        return f"{s[:4]}-{s[4:6]}-{s[6:8]}"
    if len(s) == 10 and s[4] == '-' and s[7] == '-':
        return s
    try:
        mapped = _LAST_IDX_TO_DATE.get(int(val), '')
        if len(mapped) == 8 and mapped.isdigit():
            return f"{mapped[:4]}-{mapped[4:6]}-{mapped[6:8]}"
        return mapped or s
    except Exception:
        return s


def promote_staged_bundle(input_size, X20_gate_raw=None, y_gate=None, d_gate=None, *, live_weights=None, y_gate_unclipped=None, d_gate_dates=None):
    """[v59.6/v62.1] 버전별 디렉터리에 5개 세트 검증 + 모델별 자체 스케일러 기반 DailyIC 비교 후 active_version.txt 단일 포인터 교체"""
    names = ['stock_scaler.gz', 'stock_lstm_v1.pth', 'stock_tcn_v1.pth', 'stock_patchtst_v1.pth', 'stock_xgb_v1.json']
    _early_ver = f"v_{_run_dt.now().strftime('%Y%m%d_%H%M%S')}_{os.getpid()}"
    _early_ptr = os.path.join(MODEL_DIR, 'active_version.txt')
    _early_live = 'legacy_root'
    if os.path.exists(_early_ptr):
        try:
            with open(_early_ptr, 'r', encoding='utf-8') as _epf:
                _early_live = _epf.read().strip() or 'legacy_root'
        except Exception:
            _early_live = 'unknown'
    _date_src_early = d_gate_dates if (d_gate_dates is not None and len(d_gate_dates) > 0) else d_gate
    _gs_early = _fmt_gate_date(min(_date_src_early)) if _date_src_early is not None and len(_date_src_early) > 0 else ''
    _ge_early = _fmt_gate_date(max(_date_src_early)) if _date_src_early is not None and len(_date_src_early) > 0 else ''
    for fname in names:
        p = os.path.join(STAGING_DIR, fname)
        if not os.path.exists(p) or os.path.getsize(p) <= 0:
            _msg = f"Missing or empty staged artifact: {p}"
            _record_promotion_history(_early_ver, _early_live, _gs_early, _ge_early, decision='REJECTED', reason=_msg)
            raise RuntimeError(_msg)

    # 1) 새 스테이징 세트 로드 검증
    try:
        sc = joblib.load(os.path.join(STAGING_DIR, 'stock_scaler.gz'))
        n_feat = int(getattr(sc, 'n_features_in_', input_size))
        m_l = StockLSTM(input_size=n_feat).eval()
        m_l.load_state_dict(torch.load(os.path.join(STAGING_DIR, 'stock_lstm_v1.pth'), map_location='cpu'))
        m_t = StockTCN(input_size=n_feat).eval()
        m_t.load_state_dict(torch.load(os.path.join(STAGING_DIR, 'stock_tcn_v1.pth'), map_location='cpu'))
        m_p = StockPatchTST(input_size=n_feat, seq_len=20, patch_len=5).eval()
        m_p.load_state_dict(torch.load(os.path.join(STAGING_DIR, 'stock_patchtst_v1.pth'), map_location='cpu'))
        m_x = xgb.XGBRegressor()
        m_x.load_model(os.path.join(STAGING_DIR, 'stock_xgb_v1.json'))
    except Exception as _le:
        _msg = f"Failed to load staged bundle artifact: {_le}"
        _record_promotion_history(_early_ver, _early_live, _gs_early, _ge_early, decision='ERROR', reason=_msg)
        raise RuntimeError(_msg)

    # 2) & 3) [v60.2] 동시 승격 직렬화: live 확인 -> DailyIC 비교 -> 버전 이동 -> active_version.txt 교체를 단일 flock 임계구역으로 보호
    lock_path = os.path.join(MODEL_DIR, '.promote.lock')
    os.makedirs(MODEL_DIR, exist_ok=True)
    with open(lock_path, 'a+', encoding='utf-8') as lock_fp:
        fcntl.flock(lock_fp.fileno(), fcntl.LOCK_EX)
        try:
            live_dir = _live_model_dir()
            has_pointer = os.path.exists(os.path.join(MODEL_DIR, 'active_version.txt'))
            live_ver_before = os.path.basename(live_dir) if has_pointer else 'legacy_root'
            ver_name = f"v_{_run_dt.now().strftime('%Y%m%d_%H%M%S')}_{os.getpid()}"
            _date_src = d_gate_dates if (d_gate_dates is not None and len(d_gate_dates) > 0) else d_gate
            _gate_start = _fmt_gate_date(min(_date_src)) if _date_src is not None and len(_date_src) > 0 else ''
            _gate_end = _fmt_gate_date(max(_date_src)) if _date_src is not None and len(_date_src) > 0 else ''
            _promo_stats = {
                'paired_days': None, 'ic_new': None, 'ic_live': None,
                'ai_top10_new': None, 'ai_top10_old': None,
                'qas_top10_new': None, 'qas_top10_old': None,
                'valid_ratio': None,
            }
            _promo_recorded = False
            print(f">>> [Promotion Lock] Acquired lock (live_version={live_ver_before})")

            try:
              if X20_gate_raw is not None and len(X20_gate_raw) > 0 and y_gate is not None and d_gate is not None:
                if live_weights is None:
                    live_weights = _load_live_ensemble_weights()
                X20_new = _scale_seq3d(X20_gate_raw, sc)
                X20_new_t = torch.FloatTensor(X20_new)
                X5_new_t = X20_new_t[:, -5:, :]
                p_new_l = predict_batched(m_l, X5_new_t)
                p_new_t = predict_batched(m_t, X5_new_t)
                p_new_p = predict_batched(m_p, X20_new_t)
                p_new_x = m_x.predict(X20_new[:, -1, :])

                # [v60.18 / v60.19] 추론 실패(NaN)/전체 상수/날짜별 전종목 동점 후보 원천 차단
                for _mn, _arr in (('LSTM', p_new_l), ('TCN', p_new_t), ('PatchTST', p_new_p), ('XGB', p_new_x)):
                    _a = np.asarray(_arr, dtype=np.float64)
                    _fin = np.isfinite(_a)
                    _fr = float(_fin.mean()) if len(_a) > 0 else 0.0
                    _sd = float(np.std(_a[_fin])) if _fin.any() else 0.0
                    if _fr < 0.95 or _sd < 1e-6:
                        raise RuntimeError(f"Rejected candidate bundle (invalid {_mn} predictions: finite_ratio={_fr:.3f}, std={_sd:.6f})")
                    _tmp_m = pd.DataFrame({'v': _a, 'd': d_gate})
                    _sc_days = 0
                    _var_days = 0
                    for _, _dg in _tmp_m.groupby('d'):
                        _gv = _dg['v'][np.isfinite(_dg['v'])]
                        if len(_gv) >= 20:
                            _sc_days += 1
                            if float(np.std(_gv)) >= 1e-6:
                                _var_days += 1
                    if _sc_days > 0 and _var_days < max(1, int(np.ceil(_sc_days * 0.5))):
                        raise RuntimeError(f"Rejected candidate bundle (cross-sectional constant {_mn}: var_days={_var_days}/{_sc_days})")

                new_ens, new_valid_mask = _calibrate_daily_ens(p_new_l, p_new_t, p_new_p, p_new_x, d_gate, live_weights, return_valid_mask=True)
                new_ens_eval = np.where(new_valid_mask, new_ens, np.nan).astype(np.float32)
                _ens_fin = np.isfinite(new_ens_eval)
                if (float(_ens_fin.mean()) if len(new_ens_eval) > 0 else 0.0) < 0.95 or float(np.std(new_ens_eval[_ens_fin])) < 1e-6:
                    raise RuntimeError("Rejected candidate bundle (degenerate or failed ensemble scores)")

                # [v60.20 / v61.3] 최종 앙상블 점수에도 날짜별 유효 비율(>=95%)·횡단면 분산 검사 적용
                _ens_df = pd.DataFrame({'s': new_ens_eval, 'v': new_valid_mask, 'd': d_gate})
                _ens_sc_days = 0
                _ens_var_days = 0
                for _dk, _dg in _ens_df.groupby('d'):
                    if len(_dg) >= 20:
                        _day_vr = float(_dg['v'].mean())
                        if _day_vr < 0.95:
                            raise RuntimeError(f"Rejected candidate bundle (day {_dk} valid inference ratio={_day_vr:.3f} < 0.95)")
                    _gv = _dg['s'][np.isfinite(_dg['s'])]
                    if len(_gv) >= 20:
                        _ens_sc_days += 1
                        if float(np.std(_gv)) >= 1e-6:
                            _ens_var_days += 1
                if _ens_sc_days == 0 or _ens_var_days < max(1, int(np.ceil(_ens_sc_days * 0.5))):
                    raise RuntimeError(f"Rejected candidate bundle (cross-sectional constant ensemble: var_days={_ens_var_days}/{_ens_sc_days})")

                def _topk_mean_tie_invariant(_gdf, _score_col, k=10):
                    """[v61.8] 10위 경계 동점 시 입력 행 순서 의존성 제거 (기댓값 평균)"""
                    _sv = np.sort(_gdf[_score_col].values)[::-1]
                    _cut = _sv[k - 1]
                    _above = _gdf[_gdf[_score_col] > _cut]['y'].values
                    _tied = _gdf[_gdf[_score_col] == _cut]['y'].values
                    _rem = k - len(_above)
                    return float((_above.sum() + (float(_tied.mean()) * _rem if len(_tied) > 0 and _rem > 0 else 0.0)) / float(k))

                def _calc_daily_top10_ret(_scores, _ys, _dates, k=10):
                    _df = pd.DataFrame({'s': _scores, 'y': _ys, 'd': _dates})
                    _rets = []
                    for _, _grp in _df.groupby('d'):
                        _gv = _grp[np.isfinite(_grp['s']) & np.isfinite(_grp['y'])]
                        if len(_gv) < max(20, k) or float(np.std(_gv['s'])) < 1e-6:
                            continue
                        _rets.append(_topk_mean_tie_invariant(_gv, 's', k))
                    return (float(np.mean(_rets)), len(_rets)) if _rets else (None, 0)

                y_top10_eval = y_gate_unclipped if (y_gate_unclipped is not None and len(y_gate_unclipped) == len(y_gate)) else y_gate
                new_dic = _calc_daily_ic(new_ens_eval, y_gate, d_gate)
                new_top10, new_top10_days = _calc_daily_top10_ret(new_ens_eval, y_top10_eval, d_gate)
                if new_top10_days < 5 or new_top10 is None:
                    raise RuntimeError(f"Rejected candidate bundle (insufficient scorable Top10 days: valid_days={new_top10_days}; need >=5)")
                pillar_weights = _load_live_pillar_weights()
                new_comp = _build_gate_composite_scores(X20_gate_raw, new_ens_eval, pillar_weights)
                new_comp_top10, new_comp_days = _calc_daily_top10_ret(new_comp, y_gate, d_gate)
                has_live = has_pointer or any(os.path.exists(os.path.join(live_dir, f)) for f in names)
                allow_incompat = os.getenv('ALLOW_INCOMPAT_PROMOTE', '0') == '1'
                if has_live:
                    scaler_path = os.path.join(live_dir, 'stock_scaler.gz')
                    if not os.path.exists(scaler_path):
                        raise RuntimeError(f"Rejected candidate bundle (active/existing model pointer present but scaler missing in {live_dir})")
                    try:
                        old_sc = joblib.load(scaler_path)
                        old_nf = int(getattr(old_sc, 'n_features_in_', -1))
                        if old_nf != n_feat:
                            if not allow_incompat:
                                raise RuntimeError(f"Rejected candidate bundle (feature mismatch live={old_nf} vs new={n_feat}; set ALLOW_INCOMPAT_PROMOTE=1 to override)")
                            print(f">>> [Promotion Gate] ALLOW_INCOMPAT_PROMOTE=1 (live={old_nf} -> new={n_feat})")
                        else:
                            ol = StockLSTM(input_size=old_nf).eval()
                            ol.load_state_dict(torch.load(os.path.join(live_dir, 'stock_lstm_v1.pth'), map_location='cpu'))
                            ot = StockTCN(input_size=old_nf).eval()
                            ot.load_state_dict(torch.load(os.path.join(live_dir, 'stock_tcn_v1.pth'), map_location='cpu'))
                            op = StockPatchTST(input_size=old_nf, seq_len=20, patch_len=5).eval()
                            op.load_state_dict(torch.load(os.path.join(live_dir, 'stock_patchtst_v1.pth'), map_location='cpu'))
                            ox = xgb.XGBRegressor()
                            ox.load_model(os.path.join(live_dir, 'stock_xgb_v1.json'))
                            if int(getattr(ox, 'n_features_in_', -1)) != X20_gate_raw.shape[2]:
                                if not allow_incompat:
                                    raise RuntimeError(f"Rejected candidate bundle (xgb feature mismatch live={getattr(ox, 'n_features_in_', -1)} vs new={X20_gate_raw.shape[2]}; set ALLOW_INCOMPAT_PROMOTE=1 to override)")
                                print(f">>> [Promotion Gate] ALLOW_INCOMPAT_PROMOTE=1 (xgb {getattr(ox, 'n_features_in_', -1)} -> {X20_gate_raw.shape[2]})")
                            else:
                                X20_old = _scale_seq3d(X20_gate_raw, old_sc)
                                X20_old_t = torch.FloatTensor(X20_old)
                                X5_old_t = X20_old_t[:, -5:, :]
                                old_ens, old_valid_mask = _calibrate_daily_ens(
                                    predict_batched(ol, X5_old_t),
                                    predict_batched(ot, X5_old_t),
                                    predict_batched(op, X20_old_t),
                                    ox.predict(X20_old[:, -1, :]),
                                    d_gate, live_weights, return_valid_mask=True
                                )
                                old_ens_eval = np.where(old_valid_mask, old_ens, np.nan).astype(np.float32)
                                def _calc_paired_top10_ret(_s_new, _s_old, _ys, _dates, k=10):
                                    """[v61.2 / v61.7] 동일 공통 거래일에서 (공통 종목 Top10 + 각 모델 전체 유효 종목 Top10) 동시 비교"""
                                    _df = pd.DataFrame({'sn': _s_new, 'so': _s_old, 'y': _ys, 'd': _dates})
                                    _rn, _ro, _fn, _fo = [], [], [], []
                                    _old_only_days = 0
                                    for _, _grp in _df.groupby('d'):
                                        _gy = _grp[np.isfinite(_grp['y'])]
                                        _gn = _gy[np.isfinite(_gy['sn'])]
                                        _go = _gy[np.isfinite(_gy['so'])]
                                        _ok_n = len(_gn) >= max(20, k) and float(np.std(_gn['sn'])) >= 1e-6
                                        _ok_o = len(_go) >= max(20, k) and float(np.std(_go['so'])) >= 1e-6
                                        if _ok_o and not _ok_n:
                                            _old_only_days += 1
                                        if _ok_n and _ok_o:
                                            _common = _gy[np.isfinite(_gy['sn']) & np.isfinite(_gy['so'])]
                                            if len(_common) >= max(20, k) and float(np.std(_common['sn'])) >= 1e-6 and float(np.std(_common['so'])) >= 1e-6:
                                                _rn.append(_topk_mean_tie_invariant(_common, 'sn', k))
                                                _ro.append(_topk_mean_tie_invariant(_common, 'so', k))
                                                _fn.append(_topk_mean_tie_invariant(_gn, 'sn', k))
                                                _fo.append(_topk_mean_tie_invariant(_go, 'so', k))
                                            else:
                                                _old_only_days += 1
                                    return (
                                        (float(np.mean(_rn)) if _rn else None),
                                        (float(np.mean(_ro)) if _ro else None),
                                        (float(np.mean(_fn)) if _fn else None),
                                        (float(np.mean(_fo)) if _fo else None),
                                        len(_rn),
                                        _old_only_days,
                                    )

                                def _calc_paired_daily_ic(_s_new, _s_old, _ys, _dates, min_per_day=20):
                                    """[v61.4] 후보·운영 모델을 동일한 공통 유효 종목(paired finite)으로 일별 Rank IC 비교"""
                                    _df = pd.DataFrame({'sn': _s_new, 'so': _s_old, 'y': _ys, 'd': _dates})
                                    _in, _io = [], []
                                    for _, _grp in _df.groupby('d'):
                                        _c = _grp[np.isfinite(_grp['sn']) & np.isfinite(_grp['so']) & np.isfinite(_grp['y'])]
                                        if len(_c) < min_per_day:
                                            continue
                                        _yn = _c['y'].values
                                        _sn = _c['sn'].values
                                        _so = _c['so'].values
                                        if np.std(_yn) < 1e-9:
                                            continue
                                        _ic_n = 0.0 if np.std(_sn) < 1e-9 else float(spearmanr(_sn, _yn).statistic)
                                        _ic_o = 0.0 if np.std(_so) < 1e-9 else float(spearmanr(_so, _yn).statistic)
                                        _in.append(_ic_n if np.isfinite(_ic_n) else 0.0)
                                        _io.append(_ic_o if np.isfinite(_ic_o) else 0.0)
                                    return (
                                        (float(np.mean(_in)) if _in else 0.0),
                                        (float(np.mean(_io)) if _io else 0.0),
                                        len(_in),
                                    )

                                new_dic, old_dic, p_ic_days = _calc_paired_daily_ic(new_ens_eval, old_ens_eval, y_gate, d_gate)
                                old_comp = _build_gate_composite_scores(X20_gate_raw, old_ens_eval, pillar_weights)
                                p_ai_new, p_ai_old, f_ai_new, f_ai_old, p_ai_days, p_ai_miss = _calc_paired_top10_ret(new_ens_eval, old_ens_eval, y_top10_eval, d_gate)
                                p_qas_new, p_qas_old, f_qas_new, f_qas_old, p_qas_days, p_qas_miss = _calc_paired_top10_ret(new_comp, old_comp, y_top10_eval, d_gate)
                                _promo_stats.update({
                                    'paired_days': p_ic_days, 'ic_new': new_dic, 'ic_live': old_dic,
                                    'ai_top10_new': p_ai_new, 'ai_top10_old': p_ai_old,
                                    'qas_top10_new': p_qas_new, 'qas_top10_old': p_qas_old,
                                    'valid_ratio': float(np.mean(new_valid_mask)) * 100.0 if len(new_valid_mask) > 0 else None,
                                })
                                print(
                                    f">>> [Promotion Gate] PairedIC({p_ic_days}d) new={new_dic:+.4f} vs live={old_dic:+.4f} "
                                    f"| AI_Top10({p_ai_days}d, miss={p_ai_miss}d) pair={p_ai_new if p_ai_new is not None else 0.0:+.2f}%/{p_ai_old if p_ai_old is not None else 0.0:+.2f}% full={f_ai_new if f_ai_new is not None else 0.0:+.2f}%/{f_ai_old if f_ai_old is not None else 0.0:+.2f}% "
                                    f"| QAS_Top10({p_qas_days}d, miss={p_qas_miss}d) pair={p_qas_new if p_qas_new is not None else 0.0:+.2f}%/{p_qas_old if p_qas_old is not None else 0.0:+.2f}% full={f_qas_new if f_qas_new is not None else 0.0:+.2f}%/{f_qas_old if f_qas_old is not None else 0.0:+.2f}% "
                                    f"(pillars={pillar_weights}, n={len(y_gate):,})"
                                )
                                if p_ai_miss > 0 or p_qas_miss > 0:
                                    raise RuntimeError(f"Rejected candidate bundle (candidate missed scorable days: ai_miss={p_ai_miss}, qas_miss={p_qas_miss})")
                                if p_ic_days < 5 or p_ai_days < 5 or p_qas_days < 5:
                                    raise RuntimeError(f"Rejected candidate bundle (insufficient paired comparison days: ic={p_ic_days}, ai_top10={p_ai_days}, qas_top10={p_qas_days}; need >=5)")
                                if new_dic < old_dic - 0.015:
                                    raise RuntimeError(f"Rejected candidate bundle (IC regression: new={new_dic:+.4f} < live={old_dic:+.4f} - 0.015)")
                                if p_ai_new is not None and p_ai_old is not None and p_ai_new < p_ai_old - 0.25:
                                    raise RuntimeError(f"Rejected candidate bundle (AI Top10 paired regression: new={p_ai_new:+.2f}% < live={p_ai_old:+.2f}% - 0.25%p over {p_ai_days}d)")
                                if f_ai_new is not None and f_ai_old is not None and f_ai_new < f_ai_old - 0.25:
                                    raise RuntimeError(f"Rejected candidate bundle (AI Top10 full regression: new={f_ai_new:+.2f}% < live={f_ai_old:+.2f}% - 0.25%p over {p_ai_days}d)")
                                if p_qas_new is not None and p_qas_old is not None and p_qas_new < p_qas_old - 0.25:
                                    raise RuntimeError(f"Rejected candidate bundle (Composite Q+AI+S Top10 paired regression: new={p_qas_new:+.2f}% < live={p_qas_old:+.2f}% - 0.25%p over {p_qas_days}d)")
                                if f_qas_new is not None and f_qas_old is not None and f_qas_new < f_qas_old - 0.25:
                                    raise RuntimeError(f"Rejected candidate bundle (Composite Q+AI+S Top10 full regression: new={f_qas_new:+.2f}% < live={f_qas_old:+.2f}% - 0.25%p over {p_qas_days}d)")
                    except RuntimeError as _re:
                        _promo_recorded = True
                        _record_promotion_history(
                            ver_name, live_ver_before, _gate_start, _gate_end,
                            decision='REJECTED', reason=str(_re), **_promo_stats
                        )
                        raise
                    except Exception as ce:
                        _msg = f"Rejected candidate bundle (failed to evaluate live model in {live_dir}: {ce})"
                        _promo_recorded = True
                        _record_promotion_history(
                            ver_name, live_ver_before, _gate_start, _gate_end,
                            decision='ERROR', reason=_msg, **_promo_stats
                        )
                        raise RuntimeError(_msg)
                else:
                    print(">>> [Promotion Gate] No existing live model found (initial install) -> promoting validated bundle")
            except RuntimeError as _outer_re:
                if not _promo_recorded:
                    _promo_recorded = True
                    _record_promotion_history(
                        ver_name, live_ver_before, _gate_start, _gate_end,
                        decision='REJECTED', reason=str(_outer_re), **_promo_stats
                    )
                raise
            except Exception as _outer_e:
                if not _promo_recorded:
                    _promo_recorded = True
                    _record_promotion_history(
                        ver_name, live_ver_before, _gate_start, _gate_end,
                        decision='ERROR', reason=str(_outer_e), **_promo_stats
                    )
                raise

            # 3) 버전별 디렉터리에 5개 파일 이동 후 active_version.txt 포인터 단일 원자적 교체
            ver_dir = os.path.join(MODEL_DIR, ver_name)
            os.makedirs(ver_dir, exist_ok=True)
            for fname in names:
                os.replace(os.path.join(STAGING_DIR, fname), os.path.join(ver_dir, fname))
            ptr = os.path.join(MODEL_DIR, 'active_version.txt')
            ptr_tmp = f"{ptr}.tmp_{os.getpid()}"
            with open(ptr_tmp, 'w', encoding='utf-8') as f:
                f.write(ver_name)
            os.replace(ptr_tmp, ptr)
            _shutil.rmtree(STAGING_DIR, ignore_errors=True)
            _record_promotion_history(
                ver_name, live_ver_before, _gate_start, _gate_end,
                decision='PROMOTED' if has_pointer or os.path.exists(os.path.join(MODEL_DIR, 'stock_scaler.gz')) else 'INITIAL_INSTALL',
                reason='승격 게이트 전 항목 통과', **_promo_stats
            )
            print(f">>> [Bundle Promoted] Verified 5 artifacts -> {ver_dir} (active_version.txt swapped atomically)")
        finally:
            fcntl.flock(lock_fp.fileno(), fcntl.LOCK_UN)


def load_and_build_aligned_dataset(seq_len=20, horizon=3):
    """
    [v55.0] 누수 차단 · 피처 분리 · 정렬된 20D 시계열 데이터셋 생성
    - daily_stock_investor(정확한 외인/기관) + stock_intraday_history(종가/거래량/프로그램 분리)
    - 타깃: 3거래일 후 시장 초과수익률(종목 3일 수익 - 당일 유니버스 중앙값)
    - 날짜 기준 시계열 분할 (80% Train | 3거래일 Purge Gap | 20% Val)
    - StandardScaler는 반드시 Train 구간에만 적합(fit)
    """
    print(">>> [Train v55.0] Loading daily_stock_investor + stock_intraday_history (separated program flow)...")
    conn = pymysql.connect(**DB_CONFIG)
    try:
        query_inv = """
            SELECT stock_code, bsop_date, close_price,
                   foreign_net_buy, institution_net_buy, volume
            FROM daily_stock_investor
            ORDER BY stock_code, bsop_date ASC
        """
        df_inv = pd.read_sql(query_inv, conn)

        # Covering Index(idx_stock_time) 기반 추출 (365일 틱 + 영구 백업 daily_program_archive 병합)
        query_intra = """
            SELECT h.stock_code,
                   DATE_FORMAT(h.captured_at, '%Y%m%d') AS bsop_date,
                   h.price AS close_price,
                   COALESCE(h.program_net_buy, 0) AS program_net_buy,
                   h.volume
            FROM stock_intraday_history h
            JOIN (
                SELECT MAX(id) AS max_id
                FROM stock_intraday_history
                WHERE captured_at >= DATE_SUB(NOW(), INTERVAL 365 DAY)
                GROUP BY stock_code, DATE(captured_at)
            ) t ON h.id = t.max_id
            WHERE h.price > 0 AND h.volume > 0
            ORDER BY h.stock_code, bsop_date ASC
        """
        df_intra = pd.read_sql(query_intra, conn)
        try:
            df_arch = pd.read_sql("""
                SELECT stock_code, bsop_date, close_price, COALESCE(program_net_buy, 0) AS program_net_buy, volume
                FROM daily_program_archive
                WHERE close_price > 0 AND volume > 0
            """, conn)
            if not df_arch.empty:
                df_intra = pd.concat([df_arch, df_intra], ignore_index=True).drop_duplicates(
                    subset=['stock_code', 'bsop_date'], keep='last'
                ).sort_values(['stock_code', 'bsop_date']).reset_index(drop=True)
        except Exception:
            pass
    finally:
        conn.close()

    if len(df_inv) == 0 and len(df_intra) == 0:
        raise RuntimeError("Not enough data to train (both investor and intraday tables empty)")

    df_inv['bsop_date'] = df_inv['bsop_date'].astype(str)
    df_intra['bsop_date'] = df_intra['bsop_date'].astype(str)

    # 외인/기관과 프로그램을 덮어쓰지 않고 outer merge로 완전 분리
    df = pd.merge(
        df_intra[['stock_code', 'bsop_date', 'close_price', 'volume', 'program_net_buy']],
        df_inv[['stock_code', 'bsop_date', 'close_price', 'volume', 'foreign_net_buy', 'institution_net_buy']],
        on=['stock_code', 'bsop_date'],
        how='outer',
        suffixes=('_intra', '_inv'),
    )
    df['confirmed_close'] = pd.to_numeric(df['close_price_inv'], errors='coerce')
    df['close_price'] = pd.to_numeric(df['close_price_inv'].combine_first(df['close_price_intra']), errors='coerce')
    df['volume'] = pd.to_numeric(df['volume_inv'].combine_first(df['volume_intra']), errors='coerce')
    df['foreign_net_buy'] = pd.to_numeric(df['foreign_net_buy'], errors='coerce').fillna(0.0)
    df['institution_net_buy'] = pd.to_numeric(df['institution_net_buy'], errors='coerce').fillna(0.0)
    df['program_net_buy'] = pd.to_numeric(df['program_net_buy'], errors='coerce').fillna(0.0)
    df = df[['stock_code', 'bsop_date', 'close_price', 'confirmed_close', 'volume', 'foreign_net_buy', 'institution_net_buy', 'program_net_buy']]
    df = df.dropna(subset=['close_price', 'volume'])
    df = df[(df['close_price'] > 0) & (df['volume'] > 0)]
    df = df.drop_duplicates(subset=['stock_code', 'bsop_date'], keep='last')
    df = df.sort_values(['stock_code', 'bsop_date']).reset_index(drop=True)

    print(f">>> [Merged Data] Investor: {len(df_inv):,} | Intraday bars: {len(df_intra):,} | Unique bars: {len(df):,} | Stocks: {df['stock_code'].nunique()}")

    # 1) [v60.1] 운영 채점과 동일한 거래소 달력(주말 + market_holidays 제외) — 조회 실패 시 즉시 학습 중단
    from datetime import datetime as _dt_cal, timedelta as _td_cal
    try:
        hc = pymysql.connect(**DB_CONFIG)
        try:
            with hc.cursor() as hcur:
                hcur.execute("SELECT DATE_FORMAT(holiday_date, '%Y%m%d') FROM market_holidays")
                holidays = {str(r[0]) for r in hcur.fetchall() if r[0]}
        finally:
            hc.close()
    except Exception as he:
        raise RuntimeError(f"Failed to load market_holidays for T+3 label generation: {he}")
    global_dates = sorted(df['bsop_date'].unique())
    t3_date_map = {}
    for d_str in global_dates:
        try:
            cur_d = _dt_cal.strptime(d_str, '%Y%m%d').date()
            steps = 0
            while steps < horizon:
                cur_d += _td_cal(days=1)
                if cur_d.weekday() >= 5:
                    continue
                if cur_d.strftime('%Y%m%d') in holidays:
                    continue
                steps += 1
            t3_date_map[d_str] = cur_d.strftime('%Y%m%d')
        except Exception:
            pass
    # [v60.7 / v60.8] T+3 정답은 확정 일봉(confirmed_close)만 사용 + 거래일 달력(주말·휴장일 제외)으로 결측일 점프 판정
    confirmed_close_lookup = df.set_index(['stock_code', 'bsop_date'])['confirmed_close']
    date_index_map = {}
    if global_dates:
        _cal_cur = _dt_cal.strptime(global_dates[0], '%Y%m%d').date()
        _cal_end = _dt_cal.strptime(global_dates[-1], '%Y%m%d').date()
        _idx = 0
        while _cal_cur <= _cal_end:
            _ds = _cal_cur.strftime('%Y%m%d')
            if _cal_cur.weekday() < 5 and _ds not in holidays:
                date_index_map[_ds] = _idx
                _idx += 1
            _cal_cur += _td_cal(days=1)

    # 2) [v60.9 / v61.22] 거래소 달력(date_index_map)을 전달해 전 종목 결측일 점프까지 제외한 시장 레짐(1d/5d 중앙값) 산출
    mkt_ret_map, mkt_ret_5d_map = build_market_regime_maps(inv_df=df_inv, intra_df=df_intra, date_index_map=date_index_map)

    feat_dfs = []
    for code, grp in df.groupby('stock_code', sort=False):
        if len(grp) < seq_len + horizon + 2:
            continue
        g = compute_stock_features(grp, mkt_ret_map=mkt_ret_map, mkt_ret_5d_map=mkt_ret_5d_map, date_index_map=date_index_map)
        g['target_date'] = g['bsop_date'].map(t3_date_map)
        t_closes = [confirmed_close_lookup.get((code, td), np.nan) if isinstance(td, str) else np.nan for td in g['target_date']]
        t_closes_arr = np.asarray(t_closes, dtype=np.float64)
        base_closes = g['confirmed_close'].values.astype(np.float64)
        with np.errstate(divide='ignore', invalid='ignore'):
            raw_t3 = np.where((t_closes_arr > 0) & (base_closes > 0), (t_closes_arr - base_closes) / base_closes * 100.0, np.nan)
        g['raw_target_3d_unclipped'] = raw_t3
        g['raw_target_3d'] = np.clip(raw_t3, -20.0, 20.0)
        feat_dfs.append(g)

    if not feat_dfs:
        raise RuntimeError("No stocks have enough history for 20D sequences.")

    # [v59.7] 피처용 과거 봉 유지: T+3 라벨 결측은 시퀀스 마지막 행에서만 제외 (운영 추론 시퀀스와 100% 일치)
    all_df = pd.concat(feat_dfs, ignore_index=True).dropna(subset=FEATURE_COLS)

    # 3) 타깃을 시장 초과수익률(종목 3일 수익 - 당일 유니버스 중앙값)로 변환 (+ [v61.13] 승격 Top10 검증용 미클리핑 수익률 보존)
    mkt_fwd_3d = all_df.groupby('bsop_date')['raw_target_3d'].median().to_dict()
    mkt_fwd_3d_unclipped = all_df.groupby('bsop_date')['raw_target_3d_unclipped'].median().to_dict()
    all_df['target_3d'] = (all_df['raw_target_3d'] - all_df['bsop_date'].map(mkt_fwd_3d)).clip(-20.0, 20.0)
    all_df['target_3d_unclipped'] = all_df['raw_target_3d_unclipped'] - all_df['bsop_date'].map(mkt_fwd_3d_unclipped)

    valid_label_dates = sorted(all_df.loc[all_df['target_3d'].notna(), 'bsop_date'].unique())
    all_dates = sorted(all_df['bsop_date'].unique())
    if len(valid_label_dates) < 35:
        raise RuntimeError(f"Not enough unique labeled dates to train: {len(valid_label_dates)}")

    # 4) [v55.2] 샘플 비율 기준 엄격한 날짜 분할 (80% 샘플 | 3거래일 Purge Gap | 20% 검증)
    date_counts = all_df.loc[all_df['target_3d'].notna()].groupby('bsop_date').size().sort_index()
    cum_ratio = date_counts.cumsum() / float(date_counts.sum())
    split_candidates = cum_ratio[cum_ratio >= 0.80]
    if len(split_candidates) > 0:
        split_pos = max(seq_len + 5, int(valid_label_dates.index(split_candidates.index[0])))
    else:
        split_pos = int(len(valid_label_dates) * 0.80)
    split_pos = min(len(valid_label_dates) - horizon - 5, split_pos)
    train_end_date = valid_label_dates[split_pos - 1]
    val_start_pos = min(len(valid_label_dates) - 1, split_pos + horizon)  # 최소 3거래일 공백
    val_start_date = valid_label_dates[val_start_pos]

    print(f">>> [Chrono Split] Total dates: {len(all_dates)} (labeled: {len(valid_label_dates)}) | Train <= {train_end_date} | Purge: {horizon}d | Val >= {val_start_date}")

    # 5) StandardScaler는 반드시 Train 구간 데이터로만 적합 (누수 원천 차단, 스테이징 경로 저장)
    os.makedirs(STAGING_DIR, exist_ok=True)
    train_rows_mask = all_df['bsop_date'] <= train_end_date
    scaler = StandardScaler()
    scaler.fit(all_df.loc[train_rows_mask, FEATURE_COLS].values.astype(np.float32))
    atomic_joblib_dump(scaler, os.path.join(STAGING_DIR, 'stock_scaler.gz'))
    print(f">>> [Scaler Saved] features={len(FEATURE_COLS)} | foreign_std={scaler.scale_[FEATURE_COLS.index('foreign_ratio')]:.3f} | program_std={scaler.scale_[FEATURE_COLS.index('program_ratio')]:.3f}")

    # 6) 정렬된 20D 시퀀스 생성 ([v59.7] 마지막 행 라벨 유효성만 검사 + 실제 target_date 보관)
    date_to_idx = {d: i for i, d in enumerate(all_dates)}
    X20_tr, y_tr, d_tr = [], [], []
    X20_va, y_va, y_va_unclipped, d_va, t_va = [], [], [], [], []
    X20_va_raw = []

    for code, grp in all_df.groupby('stock_code', sort=False):
        grp = grp.sort_values('bsop_date')
        raw_vals = grp[FEATURE_COLS].values.astype(np.float32)
        vals = scaler.transform(raw_vals)
        targs = grp['target_3d'].values.astype(np.float32)
        targs_unclipped = grp['target_3d_unclipped'].values.astype(np.float32)
        dates = grp['bsop_date'].values
        t_dates = grp['target_date'].values
        if len(vals) < seq_len:
            continue
        for i in range(len(vals) - seq_len + 1):
            y_last = targs[i + seq_len - 1]
            y_last_unc = targs_unclipped[i + seq_len - 1]
            lbl_d = t_dates[i + seq_len - 1]
            if not np.isfinite(y_last) or not isinstance(lbl_d, str):
                continue
            end_d = dates[i + seq_len - 1]
            if end_d <= train_end_date and lbl_d < val_start_date:
                X20_tr.append(vals[i:i + seq_len])
                y_tr.append(y_last)
                d_tr.append(date_to_idx[end_d])
            elif end_d >= val_start_date:
                X20_va.append(vals[i:i + seq_len])
                X20_va_raw.append(raw_vals[i:i + seq_len])
                y_va.append(y_last)
                y_va_unclipped.append(y_last_unc if np.isfinite(y_last_unc) else y_last)
                d_va.append(date_to_idx[end_d])
                t_va.append(date_to_idx.get(lbl_d, 10**9))

    X20_tr = np.asarray(X20_tr, dtype=np.float32)
    y_tr = np.asarray(y_tr, dtype=np.float32)
    d_tr = np.asarray(d_tr, dtype=np.int32)
    X20_va = np.asarray(X20_va, dtype=np.float32)
    X20_va_raw = np.asarray(X20_va_raw, dtype=np.float32)
    y_va = np.asarray(y_va, dtype=np.float32)
    y_va_unclipped = np.asarray(y_va_unclipped, dtype=np.float32)
    d_va = np.asarray(d_va, dtype=np.int32)
    t_va = np.asarray(t_va, dtype=np.int32)

    # 최근 데이터 가중치 (반감기 약 80거래일 수준, 완만한 감쇠)
    max_tr_d = d_tr.max()
    w_tr = np.exp(-0.008 * (max_tr_d - d_tr)).astype(np.float32)

    print(f">>> [Dataset Ready] Train 20D: {len(X20_tr):,} | Val 20D: {len(X20_va):,} | Features: {len(FEATURE_COLS)}")
    _LAST_IDX_TO_DATE.clear()
    _LAST_IDX_TO_DATE.update({int(idx): str(d) for d, idx in date_to_idx.items()})
    return X20_tr, y_tr, d_tr, w_tr, X20_va, y_va, d_va, scaler, X20_va_raw, t_va, y_va_unclipped


def predict_batched(model, tensor_x, bs=2048):
    model.eval()
    preds = []
    with torch.no_grad():
        for i in range(0, len(tensor_x), bs):
            preds.append(model(tensor_x[i:i + bs]).cpu().numpy().flatten())
    return np.concatenate(preds)


def train_torch_model(model, X_tr_t, y_tr_t, w_tr_t, X_va_t, y_va_t, epochs, batch_size, lr, device, label, d_va=None):
    optimizer = optim.AdamW(model.parameters(), lr=lr, weight_decay=1e-3)
    scheduler = optim.lr_scheduler.CosineAnnealingLR(optimizer, T_max=max(1, epochs))
    loader = torch.utils.data.DataLoader(
        torch.utils.data.TensorDataset(X_tr_t, y_tr_t, w_tr_t),
        batch_size=batch_size,
        shuffle=True,
    )

    best_ic = -9.0
    best_loss = float('inf')
    best_state = None
    best_epoch = 0
    patience = 8
    no_improve = 0
    criterion_raw = nn.SmoothL1Loss(beta=1.5, reduction='none')

    for epoch in range(epochs):
        model.train()
        ep_loss = 0.0
        for b_x, b_y, b_w in loader:
            optimizer.zero_grad()
            preds = model(b_x)
            loss_vec = criterion_raw(preds, b_y)
            loss = (loss_vec * b_w).mean()
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), max_norm=1.0)
            optimizer.step()
            ep_loss += loss.item() * len(b_x)
        scheduler.step()

        if X_va_t is not None:
            model.eval()
            with torch.no_grad():
                v_preds = []
                for i in range(0, len(X_va_t), 4096):
                    v_preds.append(model(X_va_t[i:i + 4096]))
                v_pred = torch.cat(v_preds, dim=0)
                val_loss = criterion_raw(v_pred, y_va_t).mean().item()
                vp_np = v_pred.squeeze(1).cpu().numpy()
                vy_np = y_va_t.squeeze(1).cpu().numpy()
                # [v59.5] pooled Rank IC 대신 날짜별 평균 DailyIC 기준으로 최적 에폭 선택
                if d_va is not None and len(d_va) == len(vp_np):
                    val_ic = _calc_daily_ic(vp_np, vy_np, d_va)
                else:
                    val_ic, _ = spearmanr(vp_np, vy_np)
                    if np.isnan(val_ic):
                        val_ic = 0.0
            # [v56.4 / v59.5] 실전 날짜별 순위 일치도(Val DailyIC) 기준으로 최적 에폭 저장
            if val_ic > best_ic + 1e-4:
                best_ic = float(val_ic)
                best_loss = val_loss
                best_epoch = epoch + 1
                best_state = {k: v.cpu().clone() for k, v in model.state_dict().items()}
                no_improve = 0
            else:
                no_improve += 1
            if (epoch + 1) % 5 == 0 or epoch == epochs - 1:
                print(f"{label} Epoch [{epoch+1:02d}/{epochs}] Train: {ep_loss/len(X_tr_t):.4f} | ValLoss: {val_loss:.4f} | ValDailyIC: {val_ic:+.4f} (best={best_ic:+.4f} @{best_epoch})")
            if no_improve >= patience:
                print(f"{label} Early stopping at epoch {epoch+1} (best ValDailyIC={best_ic:+.4f} @{best_epoch}, ValLoss={best_loss:.4f})")
                break
        else:
            if (epoch + 1) == epochs:
                print(f"{label} OOF Epoch [{epoch+1:02d}/{epochs}] Train: {ep_loss/len(X_tr_t):.4f}")

    if best_state is not None:
        model.load_state_dict({k: v.to(device) for k, v in best_state.items()})
    return model


def eval_predictions(name, pred, y_true, dates=None, y_unclipped=None):
    valid = np.isfinite(pred) & np.isfinite(y_true)
    p_valid, y_valid = pred[valid], y_true[valid]
    ic = 0.0
    top_ret = bot_ret = 0.0
    dir_acc = float(np.mean(valid & (np.sign(pred) == np.sign(y_true))) * 100.0) if len(pred) else 0.0
    if len(p_valid) >= 2 and np.std(p_valid) >= 1e-9:
        if np.std(y_valid) >= 1e-9:
            rank_ic, _ = spearmanr(p_valid, y_valid)
            ic = float(rank_ic) if np.isfinite(rank_ic) else 0.0
        q80, q20 = np.quantile(p_valid, [0.80, 0.20])
        top_ret = float(np.mean(y_valid[p_valid >= q80]))
        bot_ret = float(np.mean(y_valid[p_valid <= q20]))

    daily_info = ""
    if dates is not None and len(dates) == len(pred):
        # [v61.12] 표시 채점일 수도 실제 DailyIC 계산과 동일한 유효 표본(dates[valid]) 기준
        scorable_days = _count_scorable_days(dates[valid])
        y_top_src = y_unclipped if (y_unclipped is not None and len(y_unclipped) == len(y_true)) else y_true
        daily_top10 = []
        for dt in np.unique(dates):
            mask = (dates == dt) & valid & np.isfinite(y_top_src)
            if mask.sum() < 20:
                continue
            p_d, y_d = pred[mask], y_top_src[mask]
            if np.std(p_d) >= 1e-9:
                # [v61.9] 완료 로그 Top10/d도 승격 게이트와 동일한 동점 순서 독립 기댓값 평균 적용
                _sv = np.sort(p_d)[::-1]
                _cut = _sv[9]
                _above = y_d[p_d > _cut]
                _tied = y_d[p_d == _cut]
                _rem = 10 - len(_above)
                daily_top10.append(float((_above.sum() + (float(_tied.mean()) * _rem if len(_tied) > 0 and _rem > 0 else 0.0)) / 10.0))
        if scorable_days:
            # [v61.11] 완료 로그 DailyIC도 승격 게이트와 동일하게 유효 표본(valid)만 사용 (단일 NaN 0점 회귀 차단)
            daily_ic = _calc_daily_ic(pred[valid], y_true[valid], dates[valid])
            daily_info = f" | DailyIC: {daily_ic:+.4f} ({scorable_days}d)"
        if daily_top10:
            daily_info += f" | Top10/d(cand-all): {float(np.mean(daily_top10)):+.2f}% ({len(daily_top10)}d)"

    print(f"{name:<14} | Rank IC: {ic:+.4f} | Dir: {dir_acc:5.2f}% | Top20%: {top_ret:+.2f}% | Bot20%: {bot_ret:+.2f}% | Spread: {top_ret-bot_ret:+.2f}%{daily_info}")
    return ic


def train():
    dataset = load_and_build_aligned_dataset(seq_len=20, horizon=3)
    if dataset is None:
        return
    X20_tr, y_tr, d_tr, w_tr, X20_va, y_va, d_va, _, X20_va_raw, t_va, y_va_unclipped = dataset

    input_size = len(FEATURE_COLS)
    torch.set_num_threads(2)
    device = torch.device('cuda' if torch.cuda.is_available() else 'cpu')
    print(f">>> [Device] {device} | input_size={input_size}")

    X20_tr_t = torch.FloatTensor(X20_tr).to(device)
    X5_tr_t = X20_tr_t[:, -5:, :]
    y_tr_t = torch.FloatTensor(y_tr).view(-1, 1).to(device)
    w_tr_t = torch.FloatTensor(w_tr).view(-1, 1).to(device)

    X20_va_t = torch.FloatTensor(X20_va).to(device)
    X5_va_t = X20_va_t[:, -5:, :]
    y_va_t = torch.FloatTensor(y_va).view(-1, 1).to(device)

    batch_size = 1024 if len(X20_tr) > 30000 else 256
    nn_epochs = 24 if len(X20_tr) > 30000 else 45
    oof_epochs = 6 if len(X20_tr) > 30000 else 16

    # --- [1/3] Final Base Deep Models (v55.3 regularized, OOF stacking 제거 → 순수 16피처 XGB 분리) ---
    os.makedirs(STAGING_DIR, exist_ok=True)
    print("\n--- [1/3] Training Final LSTM / TCN / PatchTST (v55.3 regularized, staged) ---")
    # [v59.7] es_val의 실제 라벨 종료일(t_va)이 gate_val 시작일(gate_split_d)보다 반드시 앞서도록 엄격 분리
    unique_va_d = np.sort(np.unique(d_va))
    has_independent_gate = False
    if len(unique_va_d) >= 10:
        gate_split_d = unique_va_d[int(len(unique_va_d) * 0.60)]
        es_mask = (d_va < gate_split_d) & (t_va < gate_split_d)
        gate_mask = (d_va >= gate_split_d)
        gate_days_ok = _count_scorable_days(d_va[gate_mask], min_per_day=20) >= 5
        if es_mask.sum() >= 500 and gate_mask.sum() >= 500 and gate_days_ok:
            has_independent_gate = True
    if not has_independent_gate:
        es_mask = np.ones(len(d_va), dtype=bool)
        gate_mask = np.zeros(len(d_va), dtype=bool)
        print(">>> [Warn] Independent gate_val too small — promotion gate will be skipped (no reuse of es_val)")
    X20_es_t = torch.FloatTensor(X20_va[es_mask]).to(device)
    X5_es_t = X20_es_t[:, -5:, :]
    y_es_t = torch.FloatTensor(y_va[es_mask]).view(-1, 1).to(device)
    d_es = d_va[es_mask]

    lstm_model = train_torch_model(StockLSTM(input_size=input_size).to(device), X5_tr_t, y_tr_t, w_tr_t, X5_es_t, y_es_t, nn_epochs, batch_size, 0.0005, device, "LSTM", d_va=d_es)
    atomic_torch_save(lstm_model.state_dict(), os.path.join(STAGING_DIR, "stock_lstm_v1.pth"))

    tcn_model = train_torch_model(StockTCN(input_size=input_size).to(device), X5_tr_t, y_tr_t, w_tr_t, X5_es_t, y_es_t, nn_epochs, batch_size, 0.0005, device, "TCN", d_va=d_es)
    atomic_torch_save(tcn_model.state_dict(), os.path.join(STAGING_DIR, "stock_tcn_v1.pth"))

    patch_model = train_torch_model(StockPatchTST(input_size=input_size, seq_len=20, patch_len=5).to(device), X20_tr_t, y_tr_t, w_tr_t, X20_es_t, y_es_t, max(18, nn_epochs - 4), batch_size, 0.0005, device, "PatchTST", d_va=d_es)
    atomic_torch_save(patch_model.state_dict(), os.path.join(STAGING_DIR, "stock_patchtst_v1.pth"))

    val_lstm_pred = predict_batched(lstm_model, X5_va_t)
    val_tcn_pred = predict_batched(tcn_model, X5_va_t)
    val_patch_pred = predict_batched(patch_model, X20_va_t)

    # --- [2/3] Standalone XGBoost (v59.3: 순수 16피처 단독, 딥러닝 OOF 누수/노이즈 완전 제거) ---
    print(f"\n--- [2/3] Training Standalone XGBoost (Pure {X20_tr.shape[2]} features, leak-free, staged) ---")
    X_train_xgb = X20_tr[:, -1, :]
    X_val_xgb = X20_va[:, -1, :]

    xgb_meta = xgb.XGBRegressor(
        n_estimators=260,
        max_depth=4,
        min_child_weight=25,
        learning_rate=0.03,
        subsample=0.80,
        colsample_bytree=0.75,
        reg_alpha=1.5,
        reg_lambda=8.0,
        n_jobs=2,
        objective='reg:pseudohubererror',
        huber_slope=1.5,
        early_stopping_rounds=30,
        random_state=42,
    )
    xgb_meta.fit(
        X_train_xgb,
        y_tr,
        sample_weight=w_tr,
        eval_set=[(X_val_xgb[es_mask], y_va[es_mask])],
        verbose=False,
    )
    val_xgb_pred = xgb_meta.predict(X_val_xgb)
    atomic_xgb_save(xgb_meta, os.path.join(STAGING_DIR, "stock_xgb_v1.json"))
    print(f">>> [Success] Standalone XGBoost staged (best_iter={xgb_meta.best_iteration}, n_features={X_train_xgb.shape[1]})")

    # 5개 모델 세트 전체 로드 검증 + 독립 holdout DailyIC 성능 게이트 통과 시에만 active_version.txt 포인터 교체
    if not has_independent_gate:
        raise RuntimeError("Promotion aborted: insufficient independent holdout (gate_val) samples")
    live_weights = _load_live_ensemble_weights()
    promote_staged_bundle(input_size, X20_va_raw[gate_mask], y_va[gate_mask], d_va[gate_mask], live_weights=live_weights, y_gate_unclipped=y_va_unclipped[gate_mask])

    # --- [3/3] Validation Evaluation (v60.1: 독립 holdout gate_val 기준 출력) ---
    eval_m = gate_mask
    print(f"\n=== [3/3] Out-of-Sample Validation (Independent Holdout gate_val, n={int(eval_m.sum()):,}) ===")
    eval_predictions("LSTM", val_lstm_pred[eval_m], y_va[eval_m], d_va[eval_m], y_unclipped=y_va_unclipped[eval_m])
    eval_predictions("TCN", val_tcn_pred[eval_m], y_va[eval_m], d_va[eval_m], y_unclipped=y_va_unclipped[eval_m])
    eval_predictions("PatchTST", val_patch_pred[eval_m], y_va[eval_m], d_va[eval_m], y_unclipped=y_va_unclipped[eval_m])
    eval_predictions("XGBoost-16F", val_xgb_pred[eval_m], y_va[eval_m], d_va[eval_m], y_unclipped=y_va_unclipped[eval_m])
    ens_val, ens_valid_mask = _calibrate_daily_ens(
        val_lstm_pred[eval_m], val_tcn_pred[eval_m], val_patch_pred[eval_m], val_xgb_pred[eval_m],
        d_va[eval_m], live_weights, return_valid_mask=True,
    )
    ens_val_eval = np.where(ens_valid_mask, ens_val, np.nan).astype(np.float32)
    eval_predictions("4-Model Ens", ens_val_eval, y_va[eval_m], d_va[eval_m], y_unclipped=y_va_unclipped[eval_m])
    print(">>> [Complete] QLTX v59.3 4-Model Ensemble (Standalone XGBoost-16F) Successfully Rebuilt!")


if __name__ == "__main__":
    train()
