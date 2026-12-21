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
from ai_engine import StockLSTM, StockTCN, StockPatchTST

# DB 설정
DB_CONFIG = {
    'host': '127.0.0.1', 'port': 3306, 'user': 'lms', 'password': 'cnbas.2015', 'database': 'stockplus', 'charset': 'utf8mb4'
}

def load_and_preprocess_data():
    """
    [v60.0] 스케일 불변 정상 시계열 피처 및 3일 후 미래 수익률 타깃 생성
    - 피처 6종: 1일 수익률, 5일 이평 괴리율, 외인 순매수 비중, 기관 순매수 비중, 개인 순매수 비중, 거래량 서지
    - 타깃: 3일 후 미래 수익률(%)
    """
    print(">>> [Train] Loading Daily Investor + Stock Intraday History (5.5M+ rows) from DB...")
    conn = pymysql.connect(**DB_CONFIG)
    try:
        query_investor = """
            SELECT d.stock_code, d.bsop_date, d.close_price, 
                   d.individual_net_buy, d.foreign_net_buy, d.institution_net_buy, d.volume 
            FROM daily_stock_investor d
            LEFT JOIN ai_next_leaders f ON d.stock_code = f.stock_code 
                 AND DATE(d.bsop_date) = DATE(f.captured_at)
            WHERE (f.feedback_tag IS NULL OR f.feedback_tag NOT IN ('실패', '노이즈'))
            ORDER BY d.stock_code, d.bsop_date ASC
        """
        df_inv = pd.read_sql(query_investor, conn)

        # 전 종목(1,863개+) 장중 스냅샷을 일봉으로 집계 (최근 180일, 558만건 원천 활용)
        query_intraday = """
            SELECT stock_code,
                   DATE_FORMAT(captured_at, '%Y%m%d') AS bsop_date,
                   SUBSTRING_INDEX(GROUP_CONCAT(price ORDER BY captured_at DESC), ',', 1) AS close_price,
                   0.0 AS individual_net_buy,
                   SUBSTRING_INDEX(GROUP_CONCAT(COALESCE(program_net_buy, 0) ORDER BY captured_at DESC), ',', 1) AS foreign_net_buy,
                   0.0 AS institution_net_buy,
                   MAX(volume) AS volume
            FROM stock_intraday_history
            WHERE price > 0 AND volume > 0
              AND captured_at >= DATE_SUB(NOW(), INTERVAL 180 DAY)
            GROUP BY stock_code, bsop_date
            ORDER BY stock_code, bsop_date ASC
        """
        df_intra = pd.read_sql(query_intraday, conn)

        if len(df_inv) == 0 and len(df_intra) == 0:
            print(">>> [Error] Not enough data to train.")
            return None, None, None, None, None

        # daily_stock_investor(정밀 수급) 우선 유지, 나머지 종목/일자는 stock_intraday_history로 보충
        df_inv['bsop_date'] = df_inv['bsop_date'].astype(str)
        df_intra['bsop_date'] = df_intra['bsop_date'].astype(str)
        df = pd.concat([df_inv, df_intra], ignore_index=True)
        df = df.drop_duplicates(subset=['stock_code', 'bsop_date'], keep='first')
        df = df.sort_values(['stock_code', 'bsop_date']).reset_index(drop=True)
        print(f">>> [Merged Data] Investor rows: {len(df_inv)}, Intraday daily bars: {len(df_intra)}, Merged unique bars: {len(df)}")

        for col in ['close_price', 'individual_net_buy', 'foreign_net_buy', 'institution_net_buy', 'volume']:
            df[col] = df[col].astype(float)

        feature_dfs = []
        for code, group in df.groupby('stock_code'):
            g = group.copy()
            if len(g) < 15: continue
            
            # 1. 1일 수익률 (%)
            g['ret_1d'] = (g['close_price'].pct_change() * 100).fillna(0.0).clip(-15.0, 15.0)
            
            # 2. 5일 이평선 괴리율 (%)
            ma5 = g['close_price'].rolling(5, min_periods=1).mean()
            g['ma5_ratio'] = ((g['close_price'] / ma5 - 1) * 100).fillna(0.0).clip(-20.0, 20.0)
            
            # 3. 거래량 대비 외인/기관/개인 순매수 비중 (%)
            vol_safe = g['volume'].replace(0, np.nan)
            g['foreign_ratio'] = (g['foreign_net_buy'] / vol_safe * 100).fillna(0.0).clip(-50.0, 50.0)
            g['institution_ratio'] = (g['institution_net_buy'] / vol_safe * 100).fillna(0.0).clip(-50.0, 50.0)
            g['retail_ratio'] = (g['individual_net_buy'] / vol_safe * 100).fillna(0.0).clip(-50.0, 50.0)
            
            # 4. 과거 5일 대비 거래량 급증율 (Surge)
            vol5 = g['volume'].rolling(5, min_periods=1).mean()
            g['vol_surge'] = (g['volume'] / vol5.replace(0, np.nan)).fillna(1.0).clip(0.1, 5.0)
            
            # 5. 타깃: 3일 후 미래 수익률 (%)
            g['target_3d'] = ((g['close_price'].shift(-3) - g['close_price']) / g['close_price'] * 100).clip(-20.0, 20.0)
            
            feature_dfs.append(g)

        all_df = pd.concat(feature_dfs, ignore_index=True).dropna()
        feat_cols = ['ret_1d', 'ma5_ratio', 'foreign_ratio', 'institution_ratio', 'retail_ratio', 'vol_surge']
        
        # 정상 시계열 피처에 대한 StandardScaler 적합 및 저장
        scaler = StandardScaler()
        scaler.fit(all_df[feat_cols].values.astype(np.float32))
        joblib.dump(scaler, 'stock_scaler.gz')
        print(f">>> [Success] Scaler saved with {len(feat_cols)} stationary features.")

        window_size = 5
        patch_window = 20
        X, y = [], []
        X20, y20 = [], []

        for code, group in all_df.groupby('stock_code'):
            scaled_vals = scaler.transform(group[feat_cols].values.astype(np.float32))
            targs = group['target_3d'].values.astype(np.float32)
            if len(scaled_vals) >= window_size:
                for i in range(len(scaled_vals) - window_size):
                    X.append(scaled_vals[i:i + window_size])
                    y.append(targs[i + window_size - 1])
            if len(scaled_vals) >= patch_window:
                for i in range(len(scaled_vals) - patch_window):
                    X20.append(scaled_vals[i:i + patch_window])
                    y20.append(targs[i + patch_window - 1])

        X = np.array(X, dtype=np.float32)
        y = np.array(y, dtype=np.float32)
        X20 = np.array(X20, dtype=np.float32)
        y20 = np.array(y20, dtype=np.float32)

        # 80% Train, 20% Validation 분할
        split_idx = int(len(X) * 0.8)
        indices = np.random.RandomState(42).permutation(len(X))
        train_idx, val_idx = indices[:split_idx], indices[split_idx:]

        X_train, y_train = X[train_idx], y[train_idx]
        X_val, y_val = X[val_idx], y[val_idx]

        split20 = int(len(X20) * 0.8)
        idx20 = np.random.RandomState(42).permutation(len(X20))
        tr20, va20 = idx20[:split20], idx20[split20:]
        X20_train, y20_train = X20[tr20], y20[tr20]
        X20_val, y20_val = X20[va20], y20[va20]

        print(f">>> [Data Ready] Total 5D samples: {len(X)} | Total 20D PatchTST samples: {len(X20)}")
        return X_train, y_train, X_val, y_val, X20_train, y20_train, X20_val, y20_val, scaler
    finally:
        conn.close()

def train():
    data = load_and_preprocess_data()
    if data[0] is None or len(data[0]) == 0: 
        print(">>> [Error] No training sequences generated.")
        return
    X_train, y_train, X_val, y_val, X20_train, y20_train, X20_val, y20_val, scaler = data

    input_size = 6
    torch.set_num_threads(2)
    device = torch.device('cuda' if torch.cuda.is_available() else 'cpu')
    print(f">>> [Device] Using {device} for Deep Learning Training")

    X_train_t = torch.FloatTensor(X_train).to(device)
    y_train_t = torch.FloatTensor(y_train).view(-1, 1).to(device)
    X_val_t = torch.FloatTensor(X_val).to(device)
    y_val_t = torch.FloatTensor(y_val).view(-1, 1).to(device)

    # 금융 데이터에 강건한 SmoothL1 (Huber) 손실 함수 적용
    criterion = nn.SmoothL1Loss(beta=1.0)
    is_large = len(X_train) > 40000
    batch_size = 1024 if is_large else 256
    epochs = 25 if is_large else 80
    lr = 0.002 if is_large else 0.001

    train_dataset = torch.utils.data.TensorDataset(X_train_t, y_train_t)
    train_loader = torch.utils.data.DataLoader(train_dataset, batch_size=batch_size, shuffle=True)

    # --- 1. LSTM Training ---
    print(f"\n--- [1/3] Training LSTM (Expected Return Forecaster, samples={len(X_train)}, epochs={epochs}) ---")
    lstm_model = StockLSTM(input_size=input_size, hidden_size=64, num_layers=2, output_size=1).to(device)
    optimizer_lstm = optim.Adam(lstm_model.parameters(), lr=lr, weight_decay=1e-5)

    for epoch in range(epochs):
        lstm_model.train()
        epoch_loss = 0.0
        for b_x, b_y in train_loader:
            optimizer_lstm.zero_grad()
            preds = lstm_model(b_x)
            loss = criterion(preds, b_y)
            loss.backward()
            optimizer_lstm.step()
            epoch_loss += loss.item() * len(b_x)
        
        if (epoch + 1) % 20 == 0:
            lstm_model.eval()
            with torch.no_grad():
                val_loss = criterion(lstm_model(X_val_t), y_val_t).item()
            print(f"LSTM Epoch [{epoch+1}/{epochs}] Train Loss: {epoch_loss/len(X_train):.4f} | Val Loss: {val_loss:.4f}")

    torch.save(lstm_model.state_dict(), "stock_lstm_v1.pth")
    print(">>> [Success] LSTM saved as 'stock_lstm_v1.pth'")

    # --- 2. TCN Training ---
    print("\n--- [2/3] Training TCN (Dilated Temporal Conv Network) ---")
    tcn_model = StockTCN(input_size=input_size, num_channels=[32, 64], kernel_size=2, dropout=0.2).to(device)
    optimizer_tcn = optim.Adam(tcn_model.parameters(), lr=lr, weight_decay=1e-5)

    for epoch in range(epochs):
        tcn_model.train()
        epoch_loss = 0.0
        for b_x, b_y in train_loader:
            optimizer_tcn.zero_grad()
            preds = tcn_model(b_x)
            loss = criterion(preds, b_y)
            loss.backward()
            optimizer_tcn.step()
            epoch_loss += loss.item() * len(b_x)
        
        if (epoch + 1) % 20 == 0:
            tcn_model.eval()
            with torch.no_grad():
                val_loss = criterion(tcn_model(X_val_t), y_val_t).item()
            print(f"TCN Epoch [{epoch+1}/{epochs}] Train Loss: {epoch_loss/len(X_train):.4f} | Val Loss: {val_loss:.4f}")

    torch.save(tcn_model.state_dict(), "stock_tcn_v1.pth")
    print(">>> [Success] TCN saved as 'stock_tcn_v1.pth'")

    # --- 3. XGBoost Stacking (Meta-Learner) Training ---
    print("\n--- [3/3] Training XGBoost Meta-Learner (Stacking) ---")
    lstm_model.eval()
    tcn_model.eval()

    def predict_batched(model, tensor_x, bs=2048):
        preds = []
        with torch.no_grad():
            for i in range(0, len(tensor_x), bs):
                preds.append(model(tensor_x[i:i+bs]).cpu().numpy().flatten())
        return np.concatenate(preds)

    train_lstm_pred = predict_batched(lstm_model, X_train_t)
    train_tcn_pred = predict_batched(tcn_model, X_train_t)
    val_lstm_pred = predict_batched(lstm_model, X_val_t)
    val_tcn_pred = predict_batched(tcn_model, X_val_t)

    X_train_meta = np.column_stack([
        train_lstm_pred,
        train_tcn_pred,
        X_train[:, -1, :] # 6개 피처
    ])
    X_val_meta = np.column_stack([
        val_lstm_pred,
        val_tcn_pred,
        X_val[:, -1, :] # 6개 피처
    ])

    xgb_meta_model = xgb.XGBRegressor(
        n_estimators=100, 
        max_depth=4, 
        learning_rate=0.05, 
        subsample=0.8,
        colsample_bytree=0.8,
        n_jobs=2,
        objective='reg:squarederror',
        random_state=42
    )
    xgb_meta_model.fit(X_train_meta, y_train)
    val_xgb_pred = xgb_meta_model.predict(X_val_meta)

    xgb_meta_model.save_model("stock_xgb_v1.json")
    print(">>> [Success] XGBoost Meta-Learner saved as 'stock_xgb_v1.json'")

    # --- 4. Validation Performance & IC Evaluation ---
    print("\n=== Validation Evaluation (Information Coefficient & Accuracy) ===")
    ic_lstm, _ = spearmanr(val_lstm_pred, y_val)
    ic_tcn, _ = spearmanr(val_tcn_pred, y_val)
    ic_xgb, _ = spearmanr(val_xgb_pred, y_val)

    # 앙상블 평균 예측
    ensemble_val_pred = (val_lstm_pred * 0.33) + (val_tcn_pred * 0.33) + (val_xgb_pred * 0.34)
    ic_ens, _ = spearmanr(ensemble_val_pred, y_val)

    # 방향성 적중률 (Sign Accuracy)
    dir_acc = np.mean(np.sign(ensemble_val_pred) == np.sign(y_val)) * 100

    print(f"LSTM Rank IC       : {ic_lstm:+.4f}")
    print(f"TCN Rank IC        : {ic_tcn:+.4f}")
    print(f"XGBoost Rank IC    : {ic_xgb:+.4f}")
    print(f"3-Model Rank IC    : {ic_ens:+.4f}")
    print(f"Direction Accuracy : {dir_acc:.2f}%")

    # --- 5. PatchTST (20-Day Transformer) Training ---
    if len(X20_train) > 100:
        print(f"\n--- [4/4] Training PatchTST (20D Transformer, samples={len(X20_train)}) ---")
        X20_tr_t = torch.FloatTensor(X20_train).to(device)
        y20_tr_t = torch.FloatTensor(y20_train).view(-1, 1).to(device)
        X20_va_t = torch.FloatTensor(X20_val).to(device)
        y20_va_t = torch.FloatTensor(y20_val).view(-1, 1).to(device)
        patch_epochs = 20 if len(X20_train) > 40000 else 60
        patch_loader = torch.utils.data.DataLoader(
            torch.utils.data.TensorDataset(X20_tr_t, y20_tr_t), batch_size=batch_size, shuffle=True
        )
        patch_model = StockPatchTST(input_size=input_size, seq_len=20, patch_len=5).to(device)
        opt_patch = optim.Adam(patch_model.parameters(), lr=0.0015, weight_decay=1e-5)
        for epoch in range(patch_epochs):
            patch_model.train()
            ep_loss = 0.0
            for b_x, b_y in patch_loader:
                opt_patch.zero_grad()
                loss = criterion(patch_model(b_x), b_y)
                loss.backward()
                opt_patch.step()
                ep_loss += loss.item() * len(b_x)
            if (epoch + 1) % 10 == 0:
                patch_model.eval()
                with torch.no_grad():
                    v_loss = criterion(patch_model(X20_va_t[:4096]), y20_va_t[:4096]).item()
                print(f"PatchTST Epoch [{epoch+1}/{patch_epochs}] Train Loss: {ep_loss/len(X20_train):.4f} | Val Loss: {v_loss:.4f}")
        torch.save(patch_model.state_dict(), "stock_patchtst_v1.pth")
        patch_model.eval()
        val_patch_pred = predict_batched(patch_model, X20_va_t)
        ic_patch, _ = spearmanr(val_patch_pred, y20_val)
        dir_patch = np.mean(np.sign(val_patch_pred) == np.sign(y20_val)) * 100
        print(f"PatchTST Rank IC   : {ic_patch:+.4f} | Dir Acc: {dir_patch:.2f}%")
        print(">>> [Success] PatchTST saved as 'stock_patchtst_v1.pth'")
    print(">>> [Complete] 4-Model Ensemble Successfully Rebuilt!")

if __name__ == "__main__":
    train()
