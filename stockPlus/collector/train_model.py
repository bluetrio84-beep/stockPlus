import os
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
    FEATURE_COLS,
    MODEL_DIR,
    compute_stock_features,
    StockLSTM,
    StockTCN,
    StockPatchTST,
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

        # Covering Index(idx_stock_time: stock_code, captured_at + PK id) 기반 초고속 추출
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
                WHERE captured_at >= DATE_SUB(NOW(), INTERVAL 180 DAY)
                GROUP BY stock_code, DATE(captured_at)
            ) t ON h.id = t.max_id
            WHERE h.price > 0 AND h.volume > 0
            ORDER BY h.stock_code, bsop_date ASC
        """
        df_intra = pd.read_sql(query_intra, conn)
    finally:
        conn.close()

    if len(df_inv) == 0 and len(df_intra) == 0:
        print(">>> [Error] Not enough data to train.")
        return None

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
    df['close_price'] = pd.to_numeric(df['close_price_inv'].combine_first(df['close_price_intra']), errors='coerce')
    df['volume'] = pd.to_numeric(df['volume_inv'].combine_first(df['volume_intra']), errors='coerce')
    df['foreign_net_buy'] = pd.to_numeric(df['foreign_net_buy'], errors='coerce').fillna(0.0)
    df['institution_net_buy'] = pd.to_numeric(df['institution_net_buy'], errors='coerce').fillna(0.0)
    df['program_net_buy'] = pd.to_numeric(df['program_net_buy'], errors='coerce').fillna(0.0)
    df = df[['stock_code', 'bsop_date', 'close_price', 'volume', 'foreign_net_buy', 'institution_net_buy', 'program_net_buy']]
    df = df.dropna(subset=['close_price', 'volume'])
    df = df[(df['close_price'] > 0) & (df['volume'] > 0)]
    df = df.drop_duplicates(subset=['stock_code', 'bsop_date'], keep='last')
    df = df.sort_values(['stock_code', 'bsop_date']).reset_index(drop=True)

    print(f">>> [Merged Data] Investor: {len(df_inv):,} | Intraday bars: {len(df_intra):,} | Unique bars: {len(df):,} | Stocks: {df['stock_code'].nunique()}")

    # 1) 일별 유니버스 중앙값 1일/5일 수익률(시장 레짐) 산출
    df['raw_ret_1d'] = df.groupby('stock_code')['close_price'].pct_change() * 100.0
    df['raw_ret_1d'] = df['raw_ret_1d'].replace([np.inf, -np.inf], np.nan).clip(-15.0, 15.0)
    mkt_ret_map = df.groupby('bsop_date')['raw_ret_1d'].median().fillna(0.0).to_dict()

    df['raw_ret_5d'] = df.groupby('stock_code')['close_price'].pct_change(5) * 100.0
    df['raw_ret_5d'] = df['raw_ret_5d'].replace([np.inf, -np.inf], np.nan).clip(-30.0, 30.0)
    mkt_ret_5d_map = df.groupby('bsop_date')['raw_ret_5d'].median().fillna(0.0).to_dict()

    # 2) 종목별 16개 피처 + 원시 3거래일 미래 수익률 생성
    feat_dfs = []
    for code, grp in df.groupby('stock_code', sort=False):
        if len(grp) < seq_len + horizon + 2:
            continue
        g = compute_stock_features(grp, mkt_ret_map=mkt_ret_map, mkt_ret_5d_map=mkt_ret_5d_map)
        g['raw_target_3d'] = ((g['close_price'].shift(-horizon) - g['close_price']) / g['close_price'] * 100.0).clip(-20.0, 20.0)
        feat_dfs.append(g)

    if not feat_dfs:
        print(">>> [Error] No stocks have enough history for 20D sequences.")
        return None

    all_df = pd.concat(feat_dfs, ignore_index=True).dropna(subset=['raw_target_3d'] + FEATURE_COLS)

    # 3) 타깃을 시장 초과수익률(종목 3일 수익 - 당일 유니버스 중앙값)로 변환
    mkt_fwd_3d = all_df.groupby('bsop_date')['raw_target_3d'].median().to_dict()
    all_df['target_3d'] = (all_df['raw_target_3d'] - all_df['bsop_date'].map(mkt_fwd_3d)).clip(-20.0, 20.0)

    all_dates = sorted(all_df['bsop_date'].unique())
    if len(all_dates) < 35:
        print(f">>> [Error] Not enough unique dates: {len(all_dates)}")
        return None

    # 4) [v55.2] 샘플 비율 기준 엄격한 날짜 분할 (80% 샘플 | 3거래일 Purge Gap | 20% 검증)
    date_counts = all_df.groupby('bsop_date').size().sort_index()
    cum_ratio = date_counts.cumsum() / float(date_counts.sum())
    split_candidates = cum_ratio[cum_ratio >= 0.80]
    if len(split_candidates) > 0:
        split_pos = max(seq_len + 5, int(all_dates.index(split_candidates.index[0])))
    else:
        split_pos = int(len(all_dates) * 0.80)
    split_pos = min(len(all_dates) - horizon - 5, split_pos)
    train_end_date = all_dates[split_pos - 1]
    val_start_pos = min(len(all_dates) - 1, split_pos + horizon)  # 최소 3거래일 공백
    val_start_date = all_dates[val_start_pos]

    print(f">>> [Chrono Split] Total dates: {len(all_dates)} | Train <= {train_end_date} | Purge: {horizon}d | Val >= {val_start_date}")

    # 5) StandardScaler는 반드시 Train 구간 데이터로만 적합 (누수 원천 차단)
    train_rows_mask = all_df['bsop_date'] <= train_end_date
    scaler = StandardScaler()
    scaler.fit(all_df.loc[train_rows_mask, FEATURE_COLS].values.astype(np.float32))
    atomic_joblib_dump(scaler, os.path.join(MODEL_DIR, 'stock_scaler.gz'))
    print(f">>> [Scaler Saved] features={len(FEATURE_COLS)} | foreign_std={scaler.scale_[FEATURE_COLS.index('foreign_ratio')]:.3f} | program_std={scaler.scale_[FEATURE_COLS.index('program_ratio')]:.3f}")

    # 6) 정렬된 20D 시퀀스 생성 (LSTM/TCN은 끝 5일 사용, PatchTST는 전체 20일 사용)
    date_to_idx = {d: i for i, d in enumerate(all_dates)}
    X20_tr, y_tr, d_tr = [], [], []
    X20_va, y_va, d_va = [], [], []

    for code, grp in all_df.groupby('stock_code', sort=False):
        grp = grp.sort_values('bsop_date')
        vals = scaler.transform(grp[FEATURE_COLS].values.astype(np.float32))
        targs = grp['target_3d'].values.astype(np.float32)
        dates = grp['bsop_date'].values
        if len(vals) < seq_len:
            continue
        for i in range(len(vals) - seq_len + 1):
            end_d = dates[i + seq_len - 1]
            if end_d <= train_end_date:
                X20_tr.append(vals[i:i + seq_len])
                y_tr.append(targs[i + seq_len - 1])
                d_tr.append(date_to_idx[end_d])
            elif end_d >= val_start_date:
                X20_va.append(vals[i:i + seq_len])
                y_va.append(targs[i + seq_len - 1])
                d_va.append(date_to_idx[end_d])

    X20_tr = np.asarray(X20_tr, dtype=np.float32)
    y_tr = np.asarray(y_tr, dtype=np.float32)
    d_tr = np.asarray(d_tr, dtype=np.int32)
    X20_va = np.asarray(X20_va, dtype=np.float32)
    y_va = np.asarray(y_va, dtype=np.float32)
    d_va = np.asarray(d_va, dtype=np.int32)

    # 최근 데이터 가중치 (반감기 약 80거래일 수준, 완만한 감쇠)
    max_tr_d = d_tr.max()
    w_tr = np.exp(-0.008 * (max_tr_d - d_tr)).astype(np.float32)

    print(f">>> [Dataset Ready] Train 20D: {len(X20_tr):,} | Val 20D: {len(X20_va):,} | Features: {len(FEATURE_COLS)}")
    return X20_tr, y_tr, d_tr, w_tr, X20_va, y_va, d_va, scaler


def predict_batched(model, tensor_x, bs=2048):
    model.eval()
    preds = []
    with torch.no_grad():
        for i in range(0, len(tensor_x), bs):
            preds.append(model(tensor_x[i:i + bs]).cpu().numpy().flatten())
    return np.concatenate(preds)


def train_torch_model(model, X_tr_t, y_tr_t, w_tr_t, X_va_t, y_va_t, epochs, batch_size, lr, device, label):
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
                val_ic, _ = spearmanr(vp_np, vy_np)
                if np.isnan(val_ic):
                    val_ic = 0.0
            # [v56.4] Val Loss 대신 실전 순위 일치도(Val Rank IC) 기준으로 최적 에폭 저장
            if val_ic > best_ic + 1e-4:
                best_ic = float(val_ic)
                best_loss = val_loss
                best_epoch = epoch + 1
                best_state = {k: v.cpu().clone() for k, v in model.state_dict().items()}
                no_improve = 0
            else:
                no_improve += 1
            if (epoch + 1) % 5 == 0 or epoch == epochs - 1:
                print(f"{label} Epoch [{epoch+1:02d}/{epochs}] Train: {ep_loss/len(X_tr_t):.4f} | ValLoss: {val_loss:.4f} | ValIC: {val_ic:+.4f} (best={best_ic:+.4f} @{best_epoch})")
            if no_improve >= patience:
                print(f"{label} Early stopping at epoch {epoch+1} (best ValIC={best_ic:+.4f} @{best_epoch}, ValLoss={best_loss:.4f})")
                break
        else:
            if (epoch + 1) == epochs:
                print(f"{label} OOF Epoch [{epoch+1:02d}/{epochs}] Train: {ep_loss/len(X_tr_t):.4f}")

    if best_state is not None:
        model.load_state_dict({k: v.to(device) for k, v in best_state.items()})
    return model


def eval_predictions(name, pred, y_true, dates=None):
    ic, _ = spearmanr(pred, y_true)
    if np.isnan(ic):
        ic = 0.0
    dir_acc = float(np.mean(np.sign(pred) == np.sign(y_true)) * 100.0)
    q80 = np.quantile(pred, 0.80)
    q20 = np.quantile(pred, 0.20)
    top_ret = float(np.mean(y_true[pred >= q80])) if np.any(pred >= q80) else 0.0
    bot_ret = float(np.mean(y_true[pred <= q20])) if np.any(pred <= q20) else 0.0

    daily_info = ""
    if dates is not None and len(dates) == len(pred):
        daily_ics, daily_top10 = [], []
        for dt in np.unique(dates):
            mask = (dates == dt)
            if mask.sum() < 30:
                continue
            p_d, y_d = pred[mask], y_true[mask]
            dic, _ = spearmanr(p_d, y_d)
            if not np.isnan(dic):
                daily_ics.append(dic)
            top10_idx = np.argsort(p_d)[-10:]
            daily_top10.append(float(np.mean(y_d[top10_idx])))
        if daily_ics:
            daily_info = f" | DailyIC: {float(np.mean(daily_ics)):+.4f} | Top10/d: {float(np.mean(daily_top10)):+.2f}% ({len(daily_ics)}d)"

    print(f"{name:<14} | Rank IC: {ic:+.4f} | Dir: {dir_acc:5.2f}% | Top20%: {top_ret:+.2f}% | Bot20%: {bot_ret:+.2f}% | Spread: {top_ret-bot_ret:+.2f}%{daily_info}")
    return ic


def train():
    dataset = load_and_build_aligned_dataset(seq_len=20, horizon=3)
    if dataset is None:
        return
    X20_tr, y_tr, d_tr, w_tr, X20_va, y_va, d_va, _ = dataset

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

    # --- [1/4] Strictly Expanding-Window OOF (4 Date Blocks: block 0 warm-up, blocks 1~3 past-only, Purge 3d) ---
    print("\n--- [1/4] Building Expanding-Window Past-Only OOF Predictions for XGBoost Stacking ---")
    unique_tr_d = np.sort(np.unique(d_tr))
    folds = np.array_split(unique_tr_d, 4)
    oof_l = np.zeros(len(X20_tr), dtype=np.float32)
    oof_t = np.zeros(len(X20_tr), dtype=np.float32)
    oof_p = np.zeros(len(X20_tr), dtype=np.float32)
    oof_valid_mask = np.zeros(len(X20_tr), dtype=bool)

    for fi in range(1, len(folds)):
        val_days = folds[fi]
        if len(val_days) == 0:
            continue
        val_min, val_max = int(val_days.min()), int(val_days.max())
        val_mask = (d_tr >= val_min) & (d_tr <= val_max)
        # [v59.2] 미래 데이터 누수 원천 차단: 엄격히 과거 날짜(3거래일 Purge Gap)만 학습에 사용
        tr_mask = (d_tr < val_min - 3)
        if val_mask.sum() == 0 or tr_mask.sum() < 500:
            continue
        f_x5_tr = X5_tr_t[tr_mask]
        f_x20_tr = X20_tr_t[tr_mask]
        f_y_tr = y_tr_t[tr_mask]
        f_w_tr = w_tr_t[tr_mask]
        f_x5_va = X5_tr_t[val_mask]
        f_x20_va = X20_tr_t[val_mask]

        m_l = train_torch_model(StockLSTM(input_size=input_size).to(device), f_x5_tr, f_y_tr, f_w_tr, None, None, oof_epochs, batch_size, 0.0006, device, f"OOF{fi}-LSTM")
        m_t = train_torch_model(StockTCN(input_size=input_size).to(device), f_x5_tr, f_y_tr, f_w_tr, None, None, oof_epochs, batch_size, 0.0006, device, f"OOF{fi}-TCN")
        m_p = train_torch_model(StockPatchTST(input_size=input_size, seq_len=20, patch_len=5).to(device), f_x20_tr, f_y_tr, f_w_tr, None, None, oof_epochs, batch_size, 0.0006, device, f"OOF{fi}-PATCH")

        oof_l[val_mask] = predict_batched(m_l, f_x5_va)
        oof_t[val_mask] = predict_batched(m_t, f_x5_va)
        oof_p[val_mask] = predict_batched(m_p, f_x20_va)
        oof_valid_mask[val_mask] = True
    print(f">>> [Expanding OOF Ready] valid_meta_rows={int(oof_valid_mask.sum()):,} / {len(X20_tr):,}")

    # --- [2/4] Final Base Models (v55.3 과적합 완화: 낮은 LR + 강한 Dropout/WD) ---
    print("\n--- [2/4] Training Final LSTM / TCN / PatchTST (v55.3 regularized) ---")
    lstm_model = train_torch_model(StockLSTM(input_size=input_size).to(device), X5_tr_t, y_tr_t, w_tr_t, X5_va_t, y_va_t, nn_epochs, batch_size, 0.0005, device, "LSTM")
    atomic_torch_save(lstm_model.state_dict(), os.path.join(MODEL_DIR, "stock_lstm_v1.pth"))

    tcn_model = train_torch_model(StockTCN(input_size=input_size).to(device), X5_tr_t, y_tr_t, w_tr_t, X5_va_t, y_va_t, nn_epochs, batch_size, 0.0005, device, "TCN")
    atomic_torch_save(tcn_model.state_dict(), os.path.join(MODEL_DIR, "stock_tcn_v1.pth"))

    patch_model = train_torch_model(StockPatchTST(input_size=input_size, seq_len=20, patch_len=5).to(device), X20_tr_t, y_tr_t, w_tr_t, X20_va_t, y_va_t, max(18, nn_epochs - 4), batch_size, 0.0005, device, "PatchTST")
    atomic_torch_save(patch_model.state_dict(), os.path.join(MODEL_DIR, "stock_patchtst_v1.pth"))

    val_lstm_pred = predict_batched(lstm_model, X5_va_t)
    val_tcn_pred = predict_batched(tcn_model, X5_va_t)
    val_patch_pred = predict_batched(patch_model, X20_va_t)

    # --- [3/4] XGBoost Meta-Learner (OOF 19피처: L, T, P + 최근 16피처, 과거->미래 유효 OOF만 학습) ---
    print(f"\n--- [3/4] Training XGBoost Meta-Learner (Past-Only Expanding OOF, n_features={3 + X20_tr.shape[2]}) ---")
    meta_mask = oof_valid_mask if oof_valid_mask.sum() >= 500 else np.ones(len(X20_tr), dtype=bool)
    X_train_meta = np.column_stack([oof_l[meta_mask], oof_t[meta_mask], oof_p[meta_mask], X20_tr[meta_mask, -1, :]])
    y_train_meta = y_tr[meta_mask]
    w_train_meta = w_tr[meta_mask]
    X_val_meta = np.column_stack([val_lstm_pred, val_tcn_pred, val_patch_pred, X20_va[:, -1, :]])

    xgb_meta = xgb.XGBRegressor(
        n_estimators=260,
        max_depth=3,
        min_child_weight=25,
        learning_rate=0.03,
        subsample=0.75,
        colsample_bytree=0.75,
        reg_alpha=2.0,
        reg_lambda=10.0,
        n_jobs=2,
        objective='reg:pseudohubererror',
        huber_slope=1.5,
        early_stopping_rounds=30,
        random_state=42,
    )
    xgb_meta.fit(
        X_train_meta,
        y_train_meta,
        sample_weight=w_train_meta,
        eval_set=[(X_val_meta, y_va)],
        verbose=False,
    )
    val_xgb_pred = xgb_meta.predict(X_val_meta)
    atomic_xgb_save(xgb_meta, os.path.join(MODEL_DIR, "stock_xgb_v1.json"))
    print(f">>> [Success] XGBoost Meta-Learner saved (best_iter={xgb_meta.best_iteration}, n_features={X_train_meta.shape[1]})")

    # --- [4/4] Validation Evaluation (Leak-Free Out-of-Sample Excess Return + Daily Cross-Sectional TOP10) ---
    print("\n=== [4/4] Out-of-Sample Validation (Chrono Split + 3d Purge + Daily TOP10) ===")
    eval_predictions("LSTM", val_lstm_pred, y_va, d_va)
    eval_predictions("TCN", val_tcn_pred, y_va, d_va)
    eval_predictions("PatchTST", val_patch_pred, y_va, d_va)
    eval_predictions("XGBoost-OOF", val_xgb_pred, y_va, d_va)
    ens_val = (val_lstm_pred * 0.20) + (val_tcn_pred * 0.25) + (val_patch_pred * 0.15) + (val_xgb_pred * 0.40)
    eval_predictions("4-Model Ens", ens_val, y_va, d_va)
    print(">>> [Complete] QLTX v56.4 4-Model Ensemble Successfully Rebuilt!")


if __name__ == "__main__":
    train()
