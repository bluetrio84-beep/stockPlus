import os
import pymysql
import pandas as pd
import numpy as np
from datetime import datetime, timedelta
import pytz
import re
import torch
import torch.nn as nn
import joblib

import xgboost as xgb

# DB 설정
DB_CONFIG = {
    'host': '127.0.0.1', 'port': 3306, 'user': 'lms', 'password': os.getenv('MYSQL_PASSWORD', ''), 'database': 'stockplus', 'charset': 'utf8mb4'
}

# [v56.3] QLTX 공용 피처 정의 (12 -> 16피처: 오프라인 A/B 검증 Top20% +29% 개선 4개 피처 추가)
FEATURE_COLS = [
    'ret_1d',            # 1일 수익률 (%)
    'ma5_ratio',         # 5일 이평 괴리율 (%)
    'ma20_ratio',        # 20일 이평 괴리율 (%)
    'ma5_ma20_gap',      # 5/20 이평선 격차 (%)
    'rsi14_norm',        # (RSI14 - 50) / 25
    'vol_surge',         # 5일 평균 대비 거래량 급증율
    'volatility_5d',     # 5일 수익률 표준편차 (%)
    'foreign_ratio',     # 외인 순매수 비중 (%, daily_stock_investor 전용)
    'institution_ratio', # 기관 순매수 비중 (%, daily_stock_investor 전용)
    'program_ratio',     # 프로그램 순매수 비중 (%, stock_intraday_history 분리)
    'mkt_ret_1d',        # 당일 유니버스 중앙값 수익률 (%)
    'rs_1d',             # 상대강도 = ret_1d - mkt_ret_1d (%)
    'mkt_rel_ret_5d',    # [v56.3] 5일 시장 대비 초과 모멘텀 (%)
    'smart_persist_5d',  # [v56.3] 최근 5거래일 외인+기관 순매수 양수 지속 비율 (0~1)
    'amt_surge_5d',      # [v56.3] 5일 평균 대비 거래대금 급증률 (log1p)
    'pos_20d_high',      # [v56.3] 20일 고점 대비 이격도 (%)
]
MODEL_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'models')
os.makedirs(MODEL_DIR, exist_ok=True)
MODEL_FILES = [
    'stock_scaler.gz',
    'stock_lstm_v1.pth',
    'stock_tcn_v1.pth',
    'stock_patchtst_v1.pth',
    'stock_xgb_v1.json',
]

ENSEMBLE_WEIGHT_COLUMNS = ('weight_lstm', 'weight_tcn', 'weight_patchtst', 'weight_xgb')
DEFAULT_ENSEMBLE_WEIGHTS = (0.20, 0.10, 0.35, 0.35)


STRATEGY_MODE_CONFIG = {
    'STABLE': (0.50, 0.30, 0.20, 65.0),
    'NEUTRAL': (0.40, 0.40, 0.20, 60.0),
    'AGGRESSIVE': (0.30, 0.50, 0.20, 55.0),
    'DEEP_AI': (0.25, 0.55, 0.20, 55.0),
    'BALANCED': (0.35, 0.45, 0.20, 65.0),
}


def resolve_strategy_mode_weights(mode):
    """[v61.1] 학습 승격 게이트·운영 NextLeaders 공용 전략 모드별 (Q, AI, S, min_threshold)"""
    key = str(mode or 'BALANCED').strip().upper()
    return STRATEGY_MODE_CONFIG.get(key, STRATEGY_MODE_CONFIG['BALANCED'])


def resolve_ensemble_weights(config):
    weights = []
    for column, default in zip(ENSEMBLE_WEIGHT_COLUMNS, DEFAULT_ENSEMBLE_WEIGHTS):
        value = config.get(column)
        try:
            weight = float(value) if value is not None else default
        except (TypeError, ValueError, OverflowError):
            weight = default
        weights.append(weight if np.isfinite(weight) and weight >= 0.0 else default)
    return tuple(weights)


def build_exchange_date_index_map(conn, start_yyyymmdd, end_yyyymmdd):
    """[v60.9] 학습·NextLeaders·블랙박스 공용 거래소 달력(주말·market_holidays 제외) 인덱스 맵"""
    from datetime import datetime as _dt_e, timedelta as _td_e
    holidays = set()
    try:
        with conn.cursor() as cur:
            cur.execute("SELECT DATE_FORMAT(holiday_date, '%Y%m%d') FROM market_holidays")
            holidays = {str(r[0]) for r in cur.fetchall() if r[0]}
    except Exception:
        pass
    out = {}
    if not start_yyyymmdd or not end_yyyymmdd:
        return out
    try:
        cur_d = _dt_e.strptime(str(start_yyyymmdd)[:8], '%Y%m%d').date()
        end_d = _dt_e.strptime(str(end_yyyymmdd)[:8], '%Y%m%d').date()
        idx = 0
        while cur_d <= end_d:
            ds = cur_d.strftime('%Y%m%d')
            if cur_d.weekday() < 5 and ds not in holidays:
                out[ds] = idx
                idx += 1
            cur_d += _td_e(days=1)
    except Exception:
        return {}
    return out


def build_market_regime_maps(inv_df=None, intra_df=None, date_index_map=None):
    """[v60.8/v61.22] 학습·NextLeaders·블랙박스 공용 시장 레짐(1d/5d 중앙값) 산출 — 확정 일봉 우선, 결측 거래일 점프 제외"""
    frames = []
    if intra_df is not None and len(intra_df) > 0:
        a = intra_df[['stock_code', 'bsop_date', 'close_price']].copy()
        a['_prio'] = 0
        frames.append(a)
    if inv_df is not None and len(inv_df) > 0:
        b = inv_df[['stock_code', 'bsop_date', 'close_price']].copy()
        b['_prio'] = 1
        frames.append(b)
    if not frames:
        return {}, {}
    m = pd.concat(frames, ignore_index=True)
    m['bsop_date'] = m['bsop_date'].astype(str)
    m['close_price'] = pd.to_numeric(m['close_price'], errors='coerce')
    m = m.dropna(subset=['close_price'])
    m = m[m['close_price'] > 0]
    if m.empty:
        return {}, {}
    m = m.sort_values(['stock_code', 'bsop_date', '_prio']).drop_duplicates(
        subset=['stock_code', 'bsop_date'], keep='last'
    )
    m['_r1'] = (m.groupby('stock_code')['close_price'].pct_change() * 100.0).replace([np.inf, -np.inf], np.nan).clip(-15.0, 15.0)
    m['_r5'] = (m.groupby('stock_code')['close_price'].pct_change(5) * 100.0).replace([np.inf, -np.inf], np.nan).clip(-30.0, 30.0)
    # [v61.22] 거래일 달력 기준 결측 거래일을 건너뛴 수익률은 시장 중앙값에서 제외
    _dim = date_index_map
    if _dim is None:
        _unique_d = sorted(m['bsop_date'].unique())
        if len(_unique_d) > 10:
            _dim = {d: i for i, d in enumerate(_unique_d)}
    if _dim is not None:
        _tidx = m['bsop_date'].map(_dim)
        _gap_1d_bad = (_tidx.groupby(m['stock_code']).diff() > 1).fillna(False)
        _gap_5d_bad = (_tidx.groupby(m['stock_code']).diff(5) > 5).fillna(False)
    else:
        _dt = pd.to_datetime(m['bsop_date'], format='%Y%m%d', errors='coerce')
        _gap_1d_bad = (_dt.groupby(m['stock_code']).diff().dt.days > 4).fillna(False)
        _gap_5d_bad = (_dt.groupby(m['stock_code']).diff(5).dt.days > 10).fillna(False)
    m.loc[_gap_1d_bad, '_r1'] = np.nan
    m.loc[_gap_5d_bad, '_r5'] = np.nan
    return (
        m.groupby('bsop_date')['_r1'].median().fillna(0.0).to_dict(),
        m.groupby('bsop_date')['_r5'].median().fillna(0.0).to_dict(),
    )


def compute_stock_features(df, mkt_ret_map=None, default_mkt_ret=0.0, mkt_ret_5d_map=None, default_mkt_ret_5d=0.0, date_index_map=None):
    """단일 종목 시계열(과거 -> 최근 정렬)에 대해 16개 정상 시계열 피처 산출 ([v60.7] 결측 거래일 점프 마스킹 지원)"""
    g = df.copy()
    for col in ['close_price', 'volume', 'foreign_net_buy', 'institution_net_buy', 'program_net_buy']:
        if col not in g.columns:
            g[col] = 0.0
        g[col] = pd.to_numeric(g[col], errors='coerce').fillna(0.0).astype(float)

    g['ret_1d'] = (g['close_price'].pct_change() * 100.0).replace([np.inf, -np.inf], 0.0).fillna(0.0).clip(-15.0, 15.0)
    # [v60.7] 거래일 달력 기준 결측 구간을 건너뛴 수익률이 ret_1d/ret_5d로 혼입되지 않도록 마스킹
    _gap_1d_bad = None
    _gap_5d_bad = None
    if 'bsop_date' in g.columns and len(g) > 1:
        _ds = g['bsop_date'].astype(str)
        if date_index_map is None and mkt_ret_map is not None and len(mkt_ret_map) > 10:
            _sorted_d = sorted(str(k) for k in mkt_ret_map.keys())
            date_index_map = {d: i for i, d in enumerate(_sorted_d)}
        if date_index_map is not None:
            _tidx = _ds.map(date_index_map)
            _gap_1d_bad = (_tidx.diff() > 1).fillna(False)
            _gap_5d_bad = (_tidx.diff(5) > 5).fillna(False)
        else:
            _dt = pd.to_datetime(_ds, format='%Y%m%d', errors='coerce')
            _gap_1d_bad = (_dt.diff().dt.days > 4).fillna(False)
            _gap_5d_bad = (_dt.diff(5).dt.days > 10).fillna(False)
        g.loc[_gap_1d_bad, 'ret_1d'] = 0.0
    g['_gap_1d_bad'] = _gap_1d_bad.values if _gap_1d_bad is not None else False
    ma5 = g['close_price'].rolling(5, min_periods=1).mean()
    ma20 = g['close_price'].rolling(20, min_periods=1).mean()
    g['ma5_ratio'] = ((g['close_price'] / ma5.replace(0, np.nan) - 1.0) * 100.0).fillna(0.0).clip(-20.0, 20.0)
    g['ma20_ratio'] = ((g['close_price'] / ma20.replace(0, np.nan) - 1.0) * 100.0).fillna(0.0).clip(-30.0, 30.0)
    g['ma5_ma20_gap'] = ((ma5 / ma20.replace(0, np.nan) - 1.0) * 100.0).fillna(0.0).clip(-20.0, 20.0)

    delta = g['close_price'].diff()
    gain = delta.where(delta > 0, 0.0).rolling(14, min_periods=1).mean()
    loss = (-delta.where(delta < 0, 0.0)).rolling(14, min_periods=1).mean()
    rs = gain / (loss + 1e-9)
    rsi14 = np.where((gain == 0) & (loss == 0), 50.0, 100.0 - (100.0 / (1.0 + rs)))
    g['rsi14_norm'] = ((pd.Series(rsi14, index=g.index) - 50.0) / 25.0).clip(-2.0, 2.0)

    vol5 = g['volume'].rolling(5, min_periods=1).mean()
    g['vol_surge'] = (g['volume'] / vol5.replace(0, np.nan)).fillna(1.0).clip(0.1, 5.0)
    g['volatility_5d'] = g['ret_1d'].rolling(5, min_periods=1).std().fillna(0.0).clip(0.0, 15.0)

    vol_safe = g['volume'].replace(0, np.nan)
    # [v55.3] 수급 극단값(±50%) 꼬리 압축 -> signed log1p 변환 (Epoch 1 과적합 완화)
    raw_f = (g['foreign_net_buy'] / vol_safe * 100.0).fillna(0.0).clip(-50.0, 50.0)
    raw_i = (g['institution_net_buy'] / vol_safe * 100.0).fillna(0.0).clip(-50.0, 50.0)
    raw_p = (g['program_net_buy'] / vol_safe * 100.0).fillna(0.0).clip(-50.0, 50.0)
    g['foreign_ratio'] = np.sign(raw_f) * np.log1p(np.abs(raw_f))
    g['institution_ratio'] = np.sign(raw_i) * np.log1p(np.abs(raw_i))
    g['program_ratio'] = np.sign(raw_p) * np.log1p(np.abs(raw_p))

    if 'mkt_ret_1d' not in g.columns:
        if mkt_ret_map is not None and 'bsop_date' in g.columns:
            g['mkt_ret_1d'] = g['bsop_date'].astype(str).map(mkt_ret_map).fillna(default_mkt_ret).astype(float)
        else:
            g['mkt_ret_1d'] = float(default_mkt_ret)
    g['mkt_ret_1d'] = g['mkt_ret_1d'].clip(-10.0, 10.0)
    g['rs_1d'] = (g['ret_1d'] - g['mkt_ret_1d']).clip(-15.0, 15.0)
    if _gap_1d_bad is not None:
        g.loc[_gap_1d_bad, 'rs_1d'] = 0.0

    # [v56.3 / v60.7 / v60.8] 100% 커버리지 신규 4피처 (결측 거래일 5일 점프 및 상대수익률 마스킹 적용)
    ret_5d = (g['close_price'].pct_change(5) * 100.0).replace([np.inf, -np.inf], 0.0).fillna(0.0).clip(-30.0, 30.0)
    if _gap_5d_bad is not None:
        ret_5d = ret_5d.where(~_gap_5d_bad, 0.0)
    if mkt_ret_5d_map is not None and 'bsop_date' in g.columns:
        mkt_5d = g['bsop_date'].astype(str).map(mkt_ret_5d_map).fillna(default_mkt_ret_5d).astype(float)
    else:
        mkt_5d = float(default_mkt_ret_5d)
    g['mkt_rel_ret_5d'] = (ret_5d - mkt_5d).clip(-30.0, 30.0)
    if _gap_5d_bad is not None:
        g.loc[_gap_5d_bad, 'mkt_rel_ret_5d'] = 0.0

    smart_flow = g['foreign_net_buy'] + g['institution_net_buy']
    g['smart_persist_5d'] = (smart_flow > 0).astype(float).rolling(5, min_periods=1).mean()

    amt = g['close_price'] * g['volume']
    amt5 = amt.rolling(5, min_periods=1).mean().replace(0, np.nan)
    g['amt_surge_5d'] = np.log1p((amt / amt5).fillna(1.0).clip(0.05, 10.0))

    high20 = g['close_price'].rolling(20, min_periods=1).max().replace(0, np.nan)
    g['pos_20d_high'] = ((g['close_price'] / high20 - 1.0) * 100.0).fillna(0.0).clip(-40.0, 0.0)
    return g


# [v55.0] 고도화된 LSTM 딥러닝 모델 정의 (정상 시계열 피처 12개)
class StockLSTM(nn.Module):
    def __init__(self, input_size=12, hidden_size=64, num_layers=2, output_size=1, dropout=0.40):
        super(StockLSTM, self).__init__()
        self.hidden_size = hidden_size
        self.num_layers = num_layers
        self.lstm = nn.LSTM(input_size, hidden_size, num_layers, batch_first=True, dropout=dropout)
        self.fc = nn.Sequential(
            nn.Linear(hidden_size, 32),
            nn.ReLU(),
            nn.Dropout(0.30),
            nn.Linear(32, output_size)
        )

    def forward(self, x):
        h0 = torch.zeros(self.num_layers, x.size(0), self.hidden_size, device=x.device)
        c0 = torch.zeros(self.num_layers, x.size(0), self.hidden_size, device=x.device)
        out, _ = self.lstm(x, (h0, c0))
        out = self.fc(out[:, -1, :])
        return out


# [v59.3] 인과적(causal) TCN: 우측 패딩을 절단해 out[:, :, -1]이 전체 5거래일을 참조하도록 보장
class Chomp1d(nn.Module):
    def __init__(self, chomp_size):
        super(Chomp1d, self).__init__()
        self.chomp_size = chomp_size

    def forward(self, x):
        return x[:, :, :-self.chomp_size].contiguous() if self.chomp_size > 0 else x


# [v55.0 / v59.3] TCN (Temporal Convolutional Network) 모델 정의
class StockTCN(nn.Module):
    def __init__(self, input_size=12, num_channels=(32, 64), kernel_size=2, dropout=0.40):
        super(StockTCN, self).__init__()
        layers = []
        in_channels = input_size
        pad = kernel_size - 1
        for out_channels in num_channels:
            layers.append(nn.Conv1d(in_channels, out_channels, kernel_size, padding=pad))
            if pad > 0:
                layers.append(Chomp1d(pad))
            layers.append(nn.BatchNorm1d(out_channels))
            layers.append(nn.ReLU())
            layers.append(nn.Dropout(dropout))
            in_channels = out_channels
        self.network = nn.Sequential(*layers)
        self.fc = nn.Sequential(
            nn.Linear(num_channels[-1], 32),
            nn.ReLU(),
            nn.Linear(32, 1)
        )

    def forward(self, x):
        x = x.transpose(1, 2)
        out = self.network(x)
        out = out[:, :, -1]
        return self.fc(out)


class StockPatchTST(nn.Module):
    def __init__(self, input_size=12, seq_len=20, patch_len=5, d_model=64, nhead=4, num_layers=2, dropout=0.25):
        super(StockPatchTST, self).__init__()
        self.patch_len = patch_len
        self.num_patches = seq_len // patch_len
        patch_dim = patch_len * input_size
        self.patch_proj = nn.Linear(patch_dim, d_model)
        self.pos_embed = nn.Parameter(torch.zeros(1, self.num_patches, d_model))
        encoder_layer = nn.TransformerEncoderLayer(
            d_model=d_model, nhead=nhead, dim_feedforward=128, dropout=dropout, batch_first=True
        )
        self.encoder = nn.TransformerEncoder(encoder_layer, num_layers=num_layers)
        self.head = nn.Linear(d_model, 1)

    def forward(self, x):
        b, t, c = x.shape
        x = x.reshape(b, self.num_patches, self.patch_len * c)
        x = self.patch_proj(x) + self.pos_embed
        x = self.encoder(x)
        x = x.mean(dim=1)
        return self.head(x)


class AIEngine:
    def __init__(self):
        self.conn = None
        self.tz = pytz.timezone('Asia/Seoul')

        # 4대 앙상블 모델
        self.lstm_model = None
        self.tcn_model = None
        self.patchtst_model = None
        self.xgb_model = None
        self.scaler = None
        self.input_size = len(FEATURE_COLS)
        self._model_mtimes = {}
        self._loaded_model_dir = MODEL_DIR

        self.reload_models_if_updated(force=True)

    def _active_model_dir(self):
        """[v59.6] active_version.txt 포인터 기반 원자적 모델 버전 디렉터리 반환"""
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

    def _model_path(self, fname):
        return os.path.join(self._active_model_dir(), fname)

    def _current_mtimes(self):
        mtimes = {}
        active_dir = self._active_model_dir()
        mtimes['__dir__'] = active_dir
        for f in MODEL_FILES:
            p = os.path.join(active_dir, f)
            if os.path.exists(p):
                try:
                    mtimes[f] = os.path.getmtime(p)
                except OSError:
                    pass
        return mtimes

    def _log_model_error(self, msg):
        try:
            conn = pymysql.connect(
                host=os.getenv('DB_HOST', '127.0.0.1'),
                port=int(os.getenv('DB_PORT', '3306')),
                user=os.getenv('MYSQL_USER', 'lms'),
                password=os.getenv('MYSQL_PASSWORD', ''),
                database=os.getenv('MYSQL_DATABASE', 'stockplus'),
            )
            try:
                with conn.cursor() as cur:
                    cur.execute("INSERT INTO collector_logs (log_level, message, created_at) VALUES ('ERROR', %s, NOW())", (msg[:900],))
                conn.commit()
            finally:
                conn.close()
        except Exception:
            pass

    def reload_models_if_updated(self, force=False):
        """[v55.0 / v59.8] 5개 파일 전부 로드 성공 시에만 원자적 메모리 교체 (부분 실패 시 기존 모델 유지)"""
        active_dir = self._active_model_dir()
        latest = {'__dir__': active_dir}
        for f in MODEL_FILES:
            p = os.path.join(active_dir, f)
            if os.path.exists(p):
                try:
                    latest[f] = os.path.getmtime(p)
                except OSError:
                    pass
        if not force and latest == self._model_mtimes:
            return False
        def _p(fname):
            return os.path.join(active_dir, fname)
        try:
            scaler = joblib.load(_p('stock_scaler.gz'))
            n_feat = int(getattr(scaler, 'n_features_in_', len(FEATURE_COLS)))

            lstm_model = StockLSTM(input_size=n_feat)
            lstm_model.load_state_dict(torch.load(_p('stock_lstm_v1.pth'), map_location=torch.device('cpu')))
            lstm_model.eval()

            tcn_model = StockTCN(input_size=n_feat)
            tcn_model.load_state_dict(torch.load(_p('stock_tcn_v1.pth'), map_location=torch.device('cpu')))
            tcn_model.eval()

            patchtst_model = StockPatchTST(input_size=n_feat, seq_len=20, patch_len=5)
            patchtst_model.load_state_dict(torch.load(_p('stock_patchtst_v1.pth'), map_location=torch.device('cpu')))
            patchtst_model.eval()

            xgb_model = xgb.XGBRegressor()
            xgb_model.load_model(_p('stock_xgb_v1.json'))

            self.scaler = scaler
            self.input_size = n_feat
            self.lstm_model = lstm_model
            self.tcn_model = tcn_model
            self.patchtst_model = patchtst_model
            self.xgb_model = xgb_model
            self._model_mtimes = latest
            self._loaded_model_dir = active_dir
            print(f">>> [AI Engine] Ensemble Ready/Reloaded (dir={active_dir}, features={n_feat}, LSTM:True, TCN:True, PatchTST:True, XGB:True)")
            return True
        except Exception as e:
            err_msg = f"[AI모델장애] 5개 모델 세트 부분/전체 로드 실패 ({active_dir}): {e}. 기존 운영 모델 유지."
            print(f">>> [AI Engine] {err_msg}")
            self._log_model_error(err_msg)
            return False

    def connect(self):
        try: self.conn = pymysql.connect(**DB_CONFIG)
        except Exception: self.conn = pymysql.connect(host=os.getenv('DB_HOST', '127.0.0.1'), port=int(os.getenv('DB_PORT', '3306')), user=os.getenv('MYSQL_USER', 'lms'), password=os.getenv('MYSQL_PASSWORD', ''), database=os.getenv('MYSQL_DATABASE', 'stockplus'))

    def calculate_technical_indicators(self, df):
        if len(df) < 5: return 50 
        close = df['current_price'].astype(float); volume = df['volume'].astype(float)
        ma5 = close.rolling(window=5).mean(); ma20 = close.rolling(window=20).mean()
        ma60 = close.rolling(window=60).mean() if len(df) >= 60 else ma20
        delta = close.diff(); gain = (delta.where(delta > 0, 0)).rolling(window=14).mean()
        loss = (-delta.where(delta < 0, 0)).rolling(window=14).mean()
        rsi = 100 - (100 / (1 + (gain / (loss + 1e-9))))
        ema12 = close.ewm(span=12, adjust=False).mean(); ema26 = close.ewm(span=26, adjust=False).mean()
        macd = ema12 - ema26; macd_signal = macd.ewm(span=9, adjust=False).mean()
        
        last_price = close.iloc[-1]; t_score = 50
        if last_price > ma20.iloc[-1]: t_score += 5
        if ma5.iloc[-1] > ma20.iloc[-1]: t_score += 5 
        if ma5.iloc[-1] > ma20.iloc[-1] > ma60.iloc[-1]: t_score += 10
        if macd.iloc[-1] > macd_signal.iloc[-1]: t_score += 10
        if rsi.iloc[-1] < 35: t_score += 15 
        if last_price < ma20.iloc[-1]: t_score -= 15 
        if rsi.iloc[-1] > 70: t_score -= 20 
        return max(0, min(100, t_score))

    # [v16.2] 실시간 강도 측정 하이브리드 앙상블 엔진
    def get_ensemble_score(self, stock_code, curr_price, curr_f, curr_vol):
        details = self.get_ensemble_score_details(stock_code, curr_price, curr_f, curr_vol)
        return details['total']

    def get_ensemble_score_details(self, stock_code, curr_price, curr_f=0, curr_vol=0,
                                   curr_pgm=0, curr_inst=0, mkt_ret_1d=0.0,
                                   inv_df=None, intra_df=None, mkt_ret_map=None, mkt_ret_5d_map=None,
                                   bar_date=None, date_index_map=None, cutoff_ts=None):
        """
        [v55.0] QLTX 4대 앙상블 (LSTM, TCN, PatchTST, XGB) 초과수익률 예측 추론 엔진
        - 공용 compute_stock_features()로 학습/추론 100% 동일 12피처 적용
        - program_net_buy를 foreign_net_buy에서 완전 분리
        - 원시 예측 수익률(pred_*) 반환으로 배치 횡단면 캘리브레이션 지원
        """
        neutral = {
            'total': 50.0, 'lstm': 50.0, 'tcn': 50.0, 'patchtst': 50.0, 'xgb': 50.0,
            'pred_lstm': 0.0, 'pred_tcn': 0.0, 'pred_patchtst': 0.0, 'pred_xgb': 0.0,
            'ok_lstm': False, 'ok_tcn': False, 'ok_patchtst': False, 'ok_xgb': False,
        }
        if self.lstm_model is None or self.scaler is None:
            return neutral
        try:
            # 1. 과거 일별 데이터 로드 (사전 벌크 로드 우선, 없으면 DB 단건 조회)
            if inv_df is None and intra_df is None:
                with self.conn.cursor(pymysql.cursors.DictCursor) as cursor:
                    _inv_cutoff = f"AND bsop_date < '{str(cutoff_ts)[:10].replace('-', '')}'" if cutoff_ts else ""
                    cursor.execute(f"""
                        SELECT bsop_date, close_price, foreign_net_buy, institution_net_buy, volume
                        FROM daily_stock_investor
                        WHERE stock_code = %s {_inv_cutoff}
                        ORDER BY bsop_date DESC LIMIT 75
                    """, (stock_code,))
                    inv_rows = cursor.fetchall()
                    inv_df = pd.DataFrame(inv_rows[::-1]) if inv_rows else pd.DataFrame()

                    _cutoff_clause = f"AND captured_at <= '{cutoff_ts}'" if cutoff_ts else ""
                    cursor.execute(f"""
                        SELECT DATE_FORMAT(h.captured_at, '%%Y%%m%%d') AS bsop_date,
                               h.price AS close_price, h.program_net_buy, h.volume
                        FROM stock_intraday_history h
                        JOIN (
                            SELECT MAX(id) AS max_id
                            FROM stock_intraday_history
                            WHERE stock_code = %s AND price > 0 AND volume > 0
                              AND captured_at >= DATE_SUB(CURDATE(), INTERVAL 105 DAY)
                              {_cutoff_clause}
                            GROUP BY DATE(captured_at)
                        ) t ON h.id = t.max_id
                        ORDER BY h.captured_at DESC LIMIT 75
                    """, (stock_code,))
                    intra_rows = cursor.fetchall()
                    intra_df = pd.DataFrame(intra_rows[::-1]) if intra_rows else pd.DataFrame()

            # 병합: daily_stock_investor(외인/기관) + stock_intraday_history(종가/거래량/프로그램)
            inv_part = inv_df.copy() if (inv_df is not None and len(inv_df) > 0) else pd.DataFrame(columns=['bsop_date', 'close_price', 'foreign_net_buy', 'institution_net_buy', 'volume'])
            intra_part = intra_df.copy() if (intra_df is not None and len(intra_df) > 0) else pd.DataFrame(columns=['bsop_date', 'close_price', 'program_net_buy', 'volume'])

            if len(inv_part) == 0 and len(intra_part) == 0:
                return neutral

            inv_part['bsop_date'] = inv_part['bsop_date'].astype(str)
            intra_part['bsop_date'] = intra_part['bsop_date'].astype(str)

            if len(intra_part) > 0 and len(inv_part) > 0:
                intra_clean = intra_part[['bsop_date', 'close_price', 'volume', 'program_net_buy']].copy()
                inv_clean = inv_part[['bsop_date', 'close_price', 'volume', 'foreign_net_buy', 'institution_net_buy']].copy()
                for c in ['close_price', 'volume', 'program_net_buy']:
                    intra_clean[c] = pd.to_numeric(intra_clean[c], errors='coerce')
                for c in ['close_price', 'volume', 'foreign_net_buy', 'institution_net_buy']:
                    inv_clean[c] = pd.to_numeric(inv_clean[c], errors='coerce')
                past_df = pd.merge(intra_clean, inv_clean, on='bsop_date', how='outer', suffixes=('_intra', '_inv'))
                past_df['close_price'] = past_df['close_price_inv'].where(past_df['close_price_inv'].notna(), past_df['close_price_intra'])
                past_df['volume'] = past_df['volume_inv'].where(past_df['volume_inv'].notna(), past_df['volume_intra'])
                past_df = past_df[['bsop_date', 'close_price', 'volume', 'foreign_net_buy', 'institution_net_buy', 'program_net_buy']]
            elif len(inv_part) > 0:
                past_df = inv_part[['bsop_date', 'close_price', 'volume', 'foreign_net_buy', 'institution_net_buy']].copy()
                past_df['program_net_buy'] = 0.0
            else:
                past_df = intra_part[['bsop_date', 'close_price', 'volume', 'program_net_buy']].copy()
                past_df['foreign_net_buy'] = 0.0
                past_df['institution_net_buy'] = 0.0

            past_df = past_df.sort_values('bsop_date').reset_index(drop=True)
            for col in ['close_price', 'volume', 'foreign_net_buy', 'institution_net_buy', 'program_net_buy']:
                past_df[col] = pd.to_numeric(past_df[col], errors='coerce').fillna(0.0).astype(float)

            # [v59.4] 스냅샷 실제 거래일(bar_date) 기준 반영 (07:00 개장 전 전일 봉 중복 복제 방지)
            ref_date_str = str(bar_date).replace('-', '')[:8] if bar_date else datetime.now(self.tz).strftime('%Y%m%d')
            if curr_price > 0 and curr_vol > 0:
                last_f = float(curr_f) if curr_f else 0.0
                last_i = float(curr_inst) if curr_inst else 0.0
                last_p = float(curr_pgm) if curr_pgm else 0.0
                if len(past_df) > 0 and past_df.iloc[-1]['bsop_date'] == ref_date_str:
                    idx = past_df.index[-1]
                    past_df.loc[idx, 'close_price'] = float(curr_price)
                    past_df.loc[idx, 'volume'] = float(curr_vol)
                    if last_p != 0.0:
                        past_df.loc[idx, 'program_net_buy'] = last_p
                    if last_f != 0.0:
                        past_df.loc[idx, 'foreign_net_buy'] = last_f
                    if last_i != 0.0:
                        past_df.loc[idx, 'institution_net_buy'] = last_i
                elif len(past_df) == 0 or ref_date_str > str(past_df.iloc[-1]['bsop_date']):
                    today_row = {
                        'bsop_date': ref_date_str,
                        'close_price': float(curr_price),
                        'volume': float(curr_vol),
                        'foreign_net_buy': last_f,
                        'institution_net_buy': last_i,
                        'program_net_buy': last_p,
                    }
                    past_df = pd.concat([past_df, pd.DataFrame([today_row])], ignore_index=True)

            # 최소 20일치 미만이면 보수적 패딩 (신규상장 등)
            if len(past_df) < 5:
                return neutral
            if len(past_df) < 20:
                pad = pd.concat([past_df.iloc[[0]]] * (20 - len(past_df)), ignore_index=True)
                past_df = pd.concat([pad, past_df], ignore_index=True)

            # 2. 16개 공용 피처 계산 (학습과 100% 동일: mkt_ret_5d_map + date_index_map 전달)
            past_df = compute_stock_features(
                past_df, mkt_ret_map=mkt_ret_map, default_mkt_ret=mkt_ret_1d,
                mkt_ret_5d_map=mkt_ret_5d_map, date_index_map=date_index_map,
            )
            if mkt_ret_1d != 0.0:
                past_df.loc[past_df.index[-1], 'mkt_ret_1d'] = float(np.clip(mkt_ret_1d, -10.0, 10.0))
                # [v60.9] 마지막 봉이 결측 거래일 점프인 경우 rs_1d 마스킹(0.0) 유지
                if bool(past_df.iloc[-1].get('_gap_1d_bad', False)):
                    past_df.loc[past_df.index[-1], 'rs_1d'] = 0.0
                else:
                    past_df.loc[past_df.index[-1], 'rs_1d'] = float(np.clip(past_df.iloc[-1]['ret_1d'] - past_df.iloc[-1]['mkt_ret_1d'], -15.0, 15.0))

            if self.input_size == len(FEATURE_COLS):
                feat_cols = FEATURE_COLS
            elif self.input_size == 12:
                feat_cols = FEATURE_COLS[:12]
            else:
                # 구버전 6피처 스케일러 호환 안전장치
                past_df['retail_ratio'] = 0.0
                feat_cols = ['ret_1d', 'ma5_ratio', 'foreign_ratio', 'institution_ratio', 'retail_ratio', 'vol_surge']

            seq_df = past_df[feat_cols].iloc[-5:]
            seq20_df = past_df[feat_cols].iloc[-20:]

            scaled_seq = self.scaler.transform(seq_df.values.astype(np.float32))
            input_tensor = torch.FloatTensor(scaled_seq).unsqueeze(0)
            scaled_seq20 = self.scaler.transform(seq20_df.values.astype(np.float32))
            input_tensor20 = torch.FloatTensor(scaled_seq20).unsqueeze(0)

            # 3. 앙상블 추론 (LSTM, TCN, PatchTST) — [v59.4] 모델별 성공 플래그 분리
            ok_lstm = ok_tcn = ok_patchtst = ok_xgb = False
            lstm_pred = tcn_pred = patchtst_pred = xgb_pred = 0.0
            with torch.no_grad():
                try:
                    lstm_pred = float(self.lstm_model(input_tensor).item())
                    ok_lstm = np.isfinite(lstm_pred)
                    if not ok_lstm: lstm_pred = 0.0
                except Exception:
                    lstm_pred = 0.0

                try:
                    if self.tcn_model is not None:
                        tcn_pred = float(self.tcn_model(input_tensor).item())
                        ok_tcn = np.isfinite(tcn_pred)
                        if not ok_tcn: tcn_pred = 0.0
                except Exception:
                    tcn_pred = 0.0

                try:
                    if self.patchtst_model is not None:
                        patchtst_pred = float(self.patchtst_model(input_tensor20).item())
                        ok_patchtst = np.isfinite(patchtst_pred)
                        if not ok_patchtst: patchtst_pred = 0.0
                except Exception as ex:
                    print(f"> [AIEngine] PatchTST inference error ({stock_code}): {ex}")
                    patchtst_pred = 0.0

            # 4. XGBoost (v59.3: 순수 16피처 단독 추론 우선, 구 19/15/8피처 스태킹 모델 하위 호환)
            if self.xgb_model is not None:
                try:
                    n_meta = int(getattr(self.xgb_model, 'n_features_in_', 0))
                    if n_meta == len(seq_df.columns):
                        xgb_pred = float(self.xgb_model.predict(np.array([scaled_seq[-1, :]], dtype=np.float32))[0])
                        ok_xgb = np.isfinite(xgb_pred)
                    elif n_meta == 3 + len(seq_df.columns):
                        meta_features = [lstm_pred, tcn_pred, patchtst_pred] + list(scaled_seq[-1, :])
                        xgb_pred = float(self.xgb_model.predict(np.array([meta_features], dtype=np.float32))[0])
                        ok_xgb = np.isfinite(xgb_pred)
                    elif n_meta == 15 and len(seq_df.columns) >= 12:
                        meta_features = [lstm_pred, tcn_pred, patchtst_pred] + list(scaled_seq[-1, :12])
                        xgb_pred = float(self.xgb_model.predict(np.array([meta_features], dtype=np.float32))[0])
                        ok_xgb = np.isfinite(xgb_pred)
                    elif n_meta == 8:
                        meta_features = [lstm_pred, tcn_pred] + list(scaled_seq[-1, :])
                        xgb_pred = float(self.xgb_model.predict(np.array([meta_features], dtype=np.float32))[0])
                        ok_xgb = np.isfinite(xgb_pred)
                    if not ok_xgb: xgb_pred = 0.0
                except Exception:
                    xgb_pred = 0.0

            # 5. 단건 호출용 폴백 스코어 (배치 추론 시 analyze_next_leaders가 횡단면 Z-score + 성공 모델 재정규화)
            def calc_score(pred_ret):
                return round(max(5.0, min(95.0, 50.0 + (pred_ret * 6.0))), 1)

            l_score = calc_score(lstm_pred) if ok_lstm else 50.0
            t_score = calc_score(tcn_pred) if ok_tcn else 50.0
            p_score = calc_score(patchtst_pred) if ok_patchtst else 50.0
            x_score = calc_score(xgb_pred) if ok_xgb else 50.0
            w_pairs = [(l_score, 0.25, ok_lstm), (t_score, 0.15, ok_tcn), (p_score, 0.25, ok_patchtst), (x_score, 0.35, ok_xgb)]
            w_sum = sum(w for _, w, ok in w_pairs if ok)
            tot_score = round(sum(s * w for s, w, ok in w_pairs if ok) / w_sum, 1) if w_sum > 0 else 50.0

            return {
                'total': tot_score,
                'lstm': l_score,
                'tcn': t_score,
                'patchtst': p_score,
                'xgb': x_score,
                'pred_lstm': lstm_pred,
                'pred_tcn': tcn_pred,
                'pred_patchtst': patchtst_pred,
                'pred_xgb': xgb_pred,
                'ok_lstm': ok_lstm,
                'ok_tcn': ok_tcn,
                'ok_patchtst': ok_patchtst,
                'ok_xgb': ok_xgb,
            }
        except Exception:
            return neutral

    # [v1.11] 정밀 적중률 산출 로직 (최근 7일 사후 검증)
    def calculate_ai_hit_rate(self):
        try:
            with self.conn.cursor(pymysql.cursors.DictCursor) as cursor:
                # 1. 최근 7일간 발생한 주요 매수 신호 가져오기
                cursor.execute("""
                    SELECT target_name, signal_type, created_at 
                    FROM ai_prediction 
                    WHERE signal_type IN ('MEGA_FOREIGN_BOMB', 'FOREIGN_POWER_BUY', 'FOREIGN_SMART_ENTRY', 'BULL_ENTRY')
                    AND created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)
                    ORDER BY created_at ASC
                """)
                signals = cursor.fetchall()
                if not signals: return 0.0

                success_count = 0
                for sig in signals:
                    code = sig['target_name'].replace("STOCK_", "")
                    # 신호 발생 시점의 가격 조회 (daily_stock_investor 최신 확정 종가)
                    cursor.execute("SELECT close_price AS current_price FROM daily_stock_investor WHERE stock_code = %s AND bsop_date <= DATE_FORMAT(%s, '%%Y%%m%%d') ORDER BY bsop_date DESC LIMIT 1", (code, sig['created_at']))
                    start_res = cursor.fetchone()
                    
                    # 현재 최신 확정 종가 조회
                    cursor.execute("SELECT close_price AS current_price FROM daily_stock_investor WHERE stock_code = %s ORDER BY bsop_date DESC LIMIT 1", (code,))
                    curr_res = cursor.fetchone()

                    if start_res and curr_res:
                        # 가격이 상승했으면 성공으로 간주
                        if float(curr_res['current_price']) > float(start_res['current_price']):
                            success_count += 1
                
                hit_rate = (success_count / len(signals)) * 100
                return round(hit_rate, 1)
        except Exception as e:
            print(f">>> [HitRate Error] {e}")
            return 0.0

    def is_market_open(self):
        now = datetime.now(self.tz)
        if now.weekday() >= 5: return False # 주말 제외
        
        # [v17.8] DB 기반 공휴일 체크
        try:
            if not self.conn or not self.conn.open: self.connect()
            today_str = now.strftime('%Y-%m-%d')
            with self.conn.cursor() as cursor:
                cursor.execute("SELECT COUNT(*) FROM market_holidays WHERE holiday_date = %s", (today_str,))
                res = cursor.fetchone()
                if res and res[0] > 0:
                    print(f">>> [AI Engine] Market Closed Today (DB Identified: {today_str})")
                    return False
        except Exception as e:
            print(f">>> [AI Engine] Holiday check DB error (fail-closed): {e}")
            return False
        
        return 9 <= now.hour < 16

    def analyze_market(self, updated_industries=None):
        if not self.conn: self.connect()
        try:
            now = datetime.now(self.tz)
            market_open = self.is_market_open()
            
            with self.conn.cursor(pymysql.cursors.DictCursor) as cursor:
                predictions = []
                
                # 1. 업종 순환매 분석 & 마켓 게이지 (이번 회차 실제 갱신된 업종만 대상)
                if updated_industries is None:
                    cursor.execute("""
                        SELECT industry_name, AVG(change_rate) as avg_change, AVG(trade_amount) as avg_amount
                        FROM (SELECT industry_name, change_rate, trade_amount FROM industry_quotes ORDER BY updated_at DESC LIMIT 300) as recent_data
                        GROUP BY industry_name
                    """)
                    industries = cursor.fetchall()
                elif len(updated_industries) > 0:
                    placeholders = ", ".join(["%s"] * len(updated_industries))
                    cursor.execute(
                        f"""
                        SELECT industry_name, AVG(change_rate) as avg_change, AVG(trade_amount) as avg_amount
                        FROM industry_quotes
                        WHERE industry_name IN ({placeholders})
                        GROUP BY industry_name
                        """,
                        tuple(updated_industries),
                    )
                    industries = cursor.fetchall()
                else:
                    industries = []
                market_scores = []
                
                if industries:
                    print(f">>> [AI Engine] Analyzing {len(industries)} industries...")
                    for ind in industries:
                        name = ind['industry_name']
                        avg_change = float(ind['avg_change'] or 0)
                        avg_amt = float(ind['avg_amount'] or 0)
                        
                        vol_bonus = min(25, avg_amt / 50000) 
                        ind_score = 50 + (avg_change * 5) + vol_bonus
                        ind_score = max(0, min(100, ind_score))
                        market_scores.append(ind_score)
                        
                        signal = 'WAIT'
                        if ind_score >= 85: signal = 'BUY'
                        elif ind_score <= 35: signal = 'SELL'
                        predictions.append((name, ind_score, signal))
                    
                    if market_scores:
                        avg_gauge = sum(market_scores) / len(market_scores)
                        predictions.append(('MARKET_GAUGE', avg_gauge, 'SYSTEM'))

                # 2. AI 적중률 및 기타 시스템 지표 (가짜 75.0% 폴백 제거)
                hit_rate = self.calculate_ai_hit_rate()
                predictions.append(('AI_HIT_RATE', hit_rate, 'SYSTEM'))

                # 3. 종목별 하이브리드 앙상블 분석 (daily_stock_investor 최신 확정 수급 기준)
                cursor.execute("""
                    SELECT stock_code, close_price AS current_price, volume, foreign_net_buy
                    FROM daily_stock_investor
                    WHERE bsop_date = (SELECT MAX(bsop_date) FROM daily_stock_investor)
                """)
                supply_rows = cursor.fetchall()
                if supply_rows:
                    print(f">>> [AI Engine] Analyzing {len(supply_rows)} stocks with Ensemble Stacking...")
                    sdf = pd.DataFrame(supply_rows)
                    for _, row in sdf.iterrows():
                        code = row['stock_code']
                        price = float(row['current_price'] or 0)
                        f_net = float(row['foreign_net_buy'] or 0)
                        vol = float(row['volume'] or 0)
                        val_f = f_net * price
                        
                        # 수급 기반 점수 (S-Score)
                        s_score = 50
                        if val_f >= 300_000_000: s_score += 20
                        elif val_f >= 100_000_000: s_score += 10
                        
                        # 앙상블 스코어 (L-Score) - 과거 4일 + 오늘 1틱 하이브리드
                        l_score = self.get_ensemble_score(code, price, f_net, vol)
                        
                        # 최종 점수 산출 (수급 50% + 앙상블 50%)
                        final_score = (s_score * 0.5) + (l_score * 0.5)
                        if l_score >= 85: final_score = max(final_score, l_score)

                        signal = 'WAIT'
                        if market_open:
                            if val_f >= 2_000_000_000: signal = 'MEGA_FOREIGN_BOMB'; final_score = 100
                            elif val_f >= 1_000_000_000: signal = 'FOREIGN_POWER_BUY'; final_score = 95
                            elif val_f >= 500_000_000: signal = 'FOREIGN_SMART_ENTRY'; final_score = 90
                            elif val_f >= 300_000_000: signal = 'FOREIGN_WINDOW_PICK'; final_score = 85
                            elif val_f >= 100_000_000: signal = 'FOREIGN_BULL_RIDE'; final_score = max(final_score, 80)
                            elif final_score >= 80: signal = 'FOREIGN_BULL_RIDE'
                        
                        predictions.append((f"STOCK_{code}", final_score, signal))

                data_pred_cnt = sum(1 for _, _, sig in predictions if sig != 'SYSTEM')
                if data_pred_cnt == 0:
                    raise RuntimeError("AI 분석 유효 예측 0건 (업종·종목 데이터 없음)")
                if predictions:
                    cursor.executemany("INSERT INTO ai_prediction (target_name, prediction_score, signal_type, created_at) VALUES (%s, %s, %s, NOW())", predictions)
                    self.conn.commit()
                    return data_pred_cnt
            return 0
        except Exception as e:
            print(f">>> [AI Engine Error] {str(e)}", flush=True)
            raise
        finally:
            try:
                if self.conn and self.conn.open:
                    self.conn.close()
            except Exception:
                pass

if __name__ == "__main__":
    engine = AIEngine()
    print("Market Analysis Count:", engine.analyze_market())
