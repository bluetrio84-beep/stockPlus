import os
import pymysql
import pandas as pd
import numpy as np
import torch
import torch.nn as nn
import joblib
import xgboost as xgb
from datetime import datetime
from scipy.stats import spearmanr
from ai_engine import StockLSTM, StockTCN, AIEngine, MODEL_DIR, DEFAULT_ENSEMBLE_WEIGHTS, resolve_ensemble_weights, resolve_strategy_mode_weights, build_market_regime_maps, build_exchange_date_index_map

# DB 설정
DB_CONFIG = {
    'host': '127.0.0.1', 'port': 3306, 'user': 'lms', 'password': os.getenv('MYSQL_PASSWORD', ''), 'database': 'stockplus', 'charset': 'utf8mb4'
}

def _safe_rsi(val, default=50.0):
    """[v60.2] 결측(None/NaN/inf)만 default로 대체하고 실제 RSI=0.0은 보존."""
    if val is None:
        return default
    try:
        fv = float(val)
        return fv if np.isfinite(fv) else default
    except (TypeError, ValueError):
        return default


class NextLeaderEngine(AIEngine):
    def __init__(self):
        super().__init__()
        print(">>> [NextLeader Engine] Initialization Complete.")

    def get_financial_boost(self, stock_code, preloaded_row=False):
        """
        [v19.0 / v55.2] 실적 데이터를 기반으로 한 가점 산출 (벌크 사전 로드 지원)
        """
        try:
            if preloaded_row is not False:
                row = preloaded_row
            else:
                if not self.conn or not self.conn.open: self.connect()
                with self.conn.cursor(pymysql.cursors.DictCursor) as cursor:
                    sql = """
                        SELECT revenue, op_profit, net_income, roe 
                        FROM company_financials 
                        WHERE stock_code = %s 
                        ORDER BY report_year DESC, report_code DESC LIMIT 1
                    """
                    cursor.execute(sql, (stock_code,))
                    row = cursor.fetchone()
            if not row: return 0.0, ""
            
            boost = 0.0
            reasons = []
            rev = float(row['revenue'] or 0)
            op = float(row['op_profit'] or 0)
            margin = (op / rev) * 100 if rev > 0 else 0
            if margin > 10: 
                boost += 5.0
                reasons.append("고수익")
            if float(row['roe'] or 0) > 15: 
                boost += 5.0
                reasons.append("고성장")
            if op > 0: boost += 2.0
            
            return boost, ",".join(reasons)
        except: return 0.0, ""

    def calculate_turnaround_score(self, row, prev_row, ma60_info=None):
        score = 40.0 # [v27.0] 50.0 -> 40.0 하향 (거품 제거)
        reasons = []
        price = float(row['price'] or 0)
        prev_price = float(prev_row['price'] or 0) if prev_row is not None else price
        rsi = _safe_rsi(row.get('rsi') if hasattr(row, 'get') else row['rsi'], 50.0)
        prev_rsi = _safe_rsi(prev_row.get('rsi') if hasattr(prev_row, 'get') else prev_row['rsi'], 50.0) if prev_row is not None else 50.0
        if prev_rsi <= 35 and rsi > prev_rsi:
            score += 20
            reasons.append("RSI바닥탈출")
        elif rsi <= 30:
            score += 10
            reasons.append("과매도진입")
        ma5 = float(row['ma5'] or 0); ma20 = float(row['ma20'] or 0)
        vol = float(row['volume'] or 0); prev_vol = float(prev_row['volume'] or 1) if prev_row is not None else 1
        is_vol_breakout = (prev_vol > 0 and vol >= prev_vol * 1.8 and price > prev_price and ma5 > 0 and price > ma5)
        if ma5 > 0 and ma20 > 0:
            gap = abs(ma5 - ma20) / ma20
            if gap < 0.02:
                score += 10
                reasons.append("이평선수렴")
            if prev_row is not None and ma5 > ma20 and float(prev_row['ma5'] or 0) <= float(prev_row['ma20'] or 0):
                score += 10
                reasons.append("골든크로스")
            # [v54.0] 하락 추세(역배열) 원천 감점 (거래량 실린 5일선 돌파 양봉 초입은 면제)
            if ma5 < ma20:
                if is_vol_breakout:
                    score += 5
                    reasons.append("돌파초입")
                else:
                    score -= 10
                    reasons.append("역배열감점")
        # [v55.4] 중기 추세(20×60 골든크로스 / 5·20·60 완전정배열) - 1,759종목 확정 일봉 기반
        if ma60_info:
            d_ma5 = ma60_info.get('ma5', 0.0)
            d_ma20 = ma60_info.get('ma20', 0.0)
            d_ma60 = ma60_info.get('ma60', 0.0)
            p_ma20 = ma60_info.get('prev_ma20', 0.0)
            p_ma60 = ma60_info.get('prev_ma60', 0.0)
            if d_ma60 > 0 and d_ma20 > 0:
                if d_ma20 > d_ma60 and p_ma20 > 0 and p_ma60 > 0 and p_ma20 <= p_ma60:
                    score += 12
                    reasons.append("중기골크")
                elif d_ma5 > d_ma20 > d_ma60:
                    score += 6
                    reasons.append("완전정배열")
        if ma5 > 0 and price < ma5 and price < prev_price:
            score -= 5
            reasons.append("하락진행")
        if vol > prev_vol * 2.5:
            score += 15
            reasons.append("거래량폭발")
        return max(0, min(100, score)), ", ".join(reasons)

    def get_program_boost(self, stock_code, total_volume, current_price, preloaded_vals=None):
        """
        [v30.0 / v55.2] 통합 스마트머니(S-Power) 분석 (최근 3틱 중앙값 스무딩 + 벌크 지원)
        """
        try:
            if preloaded_vals is not None:
                vals = preloaded_vals
            else:
                if not self.conn or not self.conn.open: self.connect()
                with self.conn.cursor(pymysql.cursors.DictCursor) as cursor:
                    sql = """
                        SELECT program_net_buy 
                        FROM stock_intraday_history 
                        WHERE stock_code = %s 
                        ORDER BY captured_at DESC LIMIT 3
                    """
                    cursor.execute(sql, (stock_code,))
                    rows = cursor.fetchall()
                    vals = [int(r['program_net_buy'] or 0) for r in rows]
            if not vals: return 0.0, ""

            boost = 0.0
            reasons = []
            curr_net = float(np.median(vals[:3]))
            pgm_ratio = (curr_net / total_volume) * 100 if total_volume > 0 else 0
            pgm_amt = curr_net * current_price
            
            if pgm_ratio >= 15 or pgm_amt >= 10000000000:
                boost += 12.5; reasons.append("🔥메가스마트머니")
            elif pgm_ratio >= 10 or pgm_amt >= 5000000000:
                boost += 10.0; reasons.append("스마트수급폭발")
            elif pgm_ratio >= 5 or pgm_amt >= 2000000000:
                boost += 7.5; reasons.append("스마트머니유입")
            elif pgm_ratio >= 2 or pgm_amt >= 1000000000:
                boost += 5.0; reasons.append("프로그램매수")

            if len(vals) > 1 and float(vals[0]) > float(vals[1]):
                boost += 3.0; reasons.append("수급강화")
            
            return boost, ",".join(reasons)
        except: return 0.0, ""

    def get_smart_money_score(self, code, price, volume, current_obv,
                              short_row=False, inv_row=False,
                              pgm_recent_vals=None, pgm_daily_vals=None,
                              obv_daily_rows=None, avg_energy_5d=None, ref_dt=None):
        """
        [v55.2] 초정밀 스마트머니 S-Score (Smart Money Core Engine)
        - P축: 프로그램 3틱 중앙값 스무딩 + 절대금액 하이브리드 + 외인/기관 양매수(쌍끌이) (Max 30 / 미대상 40)
        - S축: 공매도 세력 평단가(avg_short_price > 0) 돌파율 + 누적 숏스퀴즈 압박 (Max 15 / 미대상 0)
        - O축: 일봉 마감 OBV 12거래일 정규화 + 신고가/잠행매집 다이버전스 보너스 (Max 25 / 미대상 30)
        - T축: 장중 경과시간 비례 환산 급증율(Surge) + 절대 거래대금 티어(1,000억+) (Max 30)
        - 벌크 사전 로드 인자 지원으로 1,786종목 루프 내 개별 DB 조회 0회 달성
        """
        try:
            use_db = (short_row is False)
            cursor = None
            if use_db:
                if not self.conn or not self.conn.open: self.connect()
                cursor = self.conn.cursor(pymysql.cursors.DictCursor)
            try:
                # 0. 공매도 데이터 존재 여부 확인
                if short_row is not False:
                    sd_row = short_row
                else:
                    cursor.execute("""
                        SELECT avg_short_price, total_short_ratio, short_ratio
                        FROM daily_short_selling
                        WHERE stock_code = %s AND avg_short_price > 0
                        ORDER BY bsop_date DESC LIMIT 1
                    """, (code,))
                    sd_row = cursor.fetchone()
                has_short = bool(sd_row and float(sd_row['avg_short_price'] or 0) > 0)

                # 1. P축: 프로그램 수급(3틱 중앙값 스무딩) + 연속 순매수 + 외인/기관 양매수
                p_score = 0.0
                p_limit = 30.0 if has_short else 40.0
                tags = []

                if pgm_recent_vals is None or pgm_daily_vals is None:
                    if cursor is None:
                        if not self.conn or not self.conn.open: self.connect()
                        cursor = self.conn.cursor(pymysql.cursors.DictCursor)
                    cursor.execute("""
                        SELECT program_net_buy, captured_at
                        FROM stock_intraday_history
                        WHERE stock_code = %s AND DATE(captured_at) >= DATE_SUB(CURDATE(), INTERVAL 5 DAY)
                        ORDER BY captured_at DESC
                    """, (code,))
                    pgm_rows = cursor.fetchall()
                    if pgm_rows:
                        pgm_recent_vals = [float(r['program_net_buy'] or 0) for r in pgm_rows[:5]]
                        df_pgm = pd.DataFrame(pgm_rows)
                        df_pgm['date'] = pd.to_datetime(df_pgm['captured_at']).dt.date
                        daily_pgm = df_pgm.sort_values('captured_at').groupby('date')['program_net_buy'].last().sort_index(ascending=False)
                        pgm_daily_vals = [float(v or 0) for v in daily_pgm.values]
                    else:
                        pgm_recent_vals, pgm_daily_vals = [], []

                if pgm_recent_vals:
                    curr_pgm = float(np.median(pgm_recent_vals[:3]))
                    pgm_ratio = (curr_pgm / volume) * 100 if volume > 0 else 0
                    pgm_amt = curr_pgm * price

                    ratio_score = min(20.0 if has_short else 25.0, pgm_ratio * 1.5) if pgm_ratio > 0 else 0.0

                    amt_score = 0.0
                    if pgm_amt >= 50000000000:   amt_score = 20.0 if has_short else 25.0
                    elif pgm_amt >= 20000000000: amt_score = 16.0 if has_short else 21.0
                    elif pgm_amt >= 10000000000: amt_score = 13.0 if has_short else 17.0
                    elif pgm_amt >= 5000000000:  amt_score = 10.0 if has_short else 13.0
                    elif pgm_amt >= 2000000000:  amt_score = 6.0  if has_short else 8.0
                    elif pgm_amt >= 1000000000:  amt_score = 3.0  if has_short else 4.0

                    base_p = max(0.0, max(ratio_score, amt_score))

                    consecutive_days = 0
                    for val in (pgm_daily_vals or []):
                        if val > 0: consecutive_days += 1
                        else: break
                    consec_bonus = 8.0 if consecutive_days >= 3 else (4.0 if consecutive_days >= 2 else 0.0)
                    p_score = base_p + consec_bonus

                # C. 외인/기관 양매수(쌍끌이) 팩터 결합
                if inv_row is not False:
                    ir = inv_row
                else:
                    cursor.execute("""
                        SELECT foreign_net_buy, institution_net_buy, individual_net_buy
                        FROM daily_stock_investor
                        WHERE stock_code = %s
                        ORDER BY bsop_date DESC LIMIT 1
                    """, (code,))
                    ir = cursor.fetchone()
                if ir:
                    f_buy = int(ir.get('foreign_net_buy') or 0)
                    i_buy = int(ir.get('institution_net_buy') or 0)
                    ind_buy = int(ir.get('individual_net_buy') or 0)
                    if f_buy > 0 and i_buy > 0:
                        p_score += (6.0 if has_short else 8.0)
                        tags.append("💎외인기관쌍끌이" if ind_buy < 0 else "메이저양매수")
                    elif f_buy > 0 or i_buy > 0:
                        if max(f_buy, i_buy) * price >= 10000000000:
                            p_score += 3.0

                p_score = max(0.0, min(p_limit, p_score))

                # 2. S축: 숏스퀴즈 및 공매도 (Max 15 or 0)
                s_score = 0.0
                if has_short:
                    s_boost, s_tag = self.get_short_cover_boost(code, price, preloaded_row=sd_row)
                    s_score = max(0.0, min(15.0, s_boost))
                    if s_tag: tags.extend([t.strip() for t in s_tag.split(',') if t.strip()])

                # 3. O축: 일봉 마감 OBV 정규화 + 신고가/잠행매집 다이버전스 (Max 25 or 30)
                o_score = 0.0
                o_limit = 20.0 if has_short else 25.0
                o_cap = 25.0 if has_short else 30.0
                if obv_daily_rows is None:
                    if cursor is None:
                        if not self.conn or not self.conn.open: self.connect()
                        cursor = self.conn.cursor(pymysql.cursors.DictCursor)
                    cursor.execute("""
                        SELECT h.obv, h.price, DATE(h.captured_at) AS d
                        FROM stock_intraday_history h
                        JOIN (
                            SELECT MAX(id) AS max_id
                            FROM stock_intraday_history
                            WHERE stock_code = %s AND captured_at >= DATE_SUB(CURDATE(), INTERVAL 18 DAY)
                            GROUP BY DATE(captured_at)
                        ) t ON h.id = t.max_id
                        ORDER BY d ASC
                    """, (code,))
                    obv_daily_rows = cursor.fetchall()

                if obv_daily_rows:
                    obvs = [float(r['obv'] or 0) for r in obv_daily_rows]
                    max_o, min_o = max(obvs + [current_obv]), min(obvs + [current_obv])
                    if max_o > min_o:
                        pos_ratio = max(0.0, min(1.0, (current_obv - min_o) / (max_o - min_o)))
                        o_score += pos_ratio * o_limit

                    today_d = datetime.now(self.tz).date()
                    prev_obvs = [float(r['obv'] or 0) for r in obv_daily_rows if str(r.get('d', '')) < str(today_d)]
                    if prev_obvs and current_obv > max(prev_obvs):
                        o_score += 5.0
                        tags.append("💎OBV매집포착")
                    elif len(obv_daily_rows) >= 5:
                        # [v55.2] 잠행 매집 다이버전스: 최근 5거래일 주가 횡보/하락(+1.5% 이하)인데 OBV 상승
                        p5 = float(obv_daily_rows[-5]['price'] or 0)
                        o5 = float(obv_daily_rows[-5]['obv'] or 0)
                        if p5 > 0 and ((price - p5) / p5 * 100.0) <= 1.5 and current_obv > o5:
                            o_score += 5.0
                            tags.append("💎OBV잠행매집")

                o_score = max(0.0, min(o_cap, o_score))

                # 4. T축: 거래대금 회전율 (장중 경과시간 비례 환산 + 50억 Floor + 절대 티어)
                t_score = 0.0
                t_limit = 30.0
                current_energy = price * volume
                elapsed_ratio = self._get_market_elapsed_ratio(ref_dt=ref_dt)
                est_daily_energy = current_energy / elapsed_ratio if elapsed_ratio > 0 else current_energy
                if est_daily_energy >= 5000000000:
                    if avg_energy_5d is None:
                        if cursor is None:
                            if not self.conn or not self.conn.open: self.connect()
                            cursor = self.conn.cursor(pymysql.cursors.DictCursor)
                        _ref_day_bound = (
                            f"{str(ref_dt)[:10]} 00:00:00"
                            if ref_dt is not None else
                            datetime.now(self.tz).strftime('%Y-%m-%d 00:00:00')
                        )
                        cursor.execute("""
                            SELECT AVG(energy) as avg_tr FROM (
                                SELECT MAX(volume * price) as energy
                                FROM stock_intraday_history
                                WHERE stock_code = %s AND captured_at < %s
                                GROUP BY DATE(captured_at)
                                ORDER BY DATE(captured_at) DESC LIMIT 5
                            ) as sub
                        """, (code, _ref_day_bound))
                        avg_tr_row = cursor.fetchone()
                        avg_energy_5d = float(avg_tr_row['avg_tr']) if (avg_tr_row and avg_tr_row['avg_tr']) else 0.0

                    surge_score = min(t_limit, (est_daily_energy / avg_energy_5d) * (t_limit / 3)) if avg_energy_5d > 0 else 0.0
                    tier_score = 0.0
                    if est_daily_energy >= 300000000000:   tier_score = 25.0
                    elif est_daily_energy >= 100000000000: tier_score = 20.0
                    elif est_daily_energy >= 50000000000:  tier_score = 15.0
                    elif est_daily_energy >= 20000000000:  tier_score = 10.0

                    t_score = max(0.0, min(t_limit, max(surge_score, tier_score)))

                total_s = round(min(100.0, max(0.0, p_score + s_score + o_score + t_score)), 1)
                unique_tags = []
                for t in tags:
                    if t not in unique_tags: unique_tags.append(t)
                return total_s, ", ".join(unique_tags)
            finally:
                if cursor is not None:
                    cursor.close()
        except Exception as e:
            print(f">>> [Ultimate S-Score Error] {e}")
            return 0.0, ""

    def get_short_cover_boost(self, code, current_price, preloaded_row=False):
        """
        [v26.0 / v55.2] 숏커버링 및 숏스퀴즈 정밀 분석 (벌크 사전 로드 지원)
        """
        try:
            if preloaded_row is not False:
                curr = preloaded_row
            else:
                if not self.conn or not self.conn.open: self.connect()
                with self.conn.cursor(pymysql.cursors.DictCursor) as cursor:
                    sql = """
                        SELECT avg_short_price, short_ratio, total_short_ratio
                        FROM daily_short_selling
                        WHERE stock_code = %s AND avg_short_price > 0
                        ORDER BY bsop_date DESC LIMIT 1
                    """
                    cursor.execute(sql, (code,))
                    curr = cursor.fetchone()
            if not curr or not curr['avg_short_price']: return 0.0, ""

            avg_price = float(curr['avg_short_price'])
            total_ratio = float(curr['total_short_ratio'] or 0)
            curr_ratio = float(curr['short_ratio'] or 0)

            boost = 0.0
            tags = []

            # A. 숏스퀴즈 압박 점수 (현재가 vs 공매도 평단가)
            # 평단가보다 현재가가 높을수록 세력의 패닉(숏커버) 유도
            if current_price > avg_price:
                diff_pct = ((current_price - avg_price) / avg_price) * 100
                boost += min(12.5, diff_pct * 1.25)
                if diff_pct > 5.0: tags.append("숏스퀴즈임박")
                elif diff_pct > 2.0: tags.append("세력손실전환")

            # B. 누적 에너지 가점 (누적 비중이 높을수록 폭발력 증가)
            if total_ratio > 15.0:
                boost += 7.5
                tags.append("고농축공매도")
            elif total_ratio > 10.0:
                boost += 4.0

            # C. 공격 중단 가점 (당일 공매도 비중 급감 시)
            if curr_ratio < 3.0 and total_ratio > 8.0:
                boost += 4.0
                tags.append("공매도항복")

            return round(boost, 2), ",".join(tags)
        except: return 0.0, ""

    def _bundle_version_id(self, loaded_dir):
        """[v60.19] 번들 디렉터리명(v_YYYYMMDD_HHMMSS_PID) 우선, 레거시 루트는 초 단위 mtime으로 동일 분 충돌 차단"""
        norm_loaded = os.path.normpath(loaded_dir or MODEL_DIR)
        norm_root = os.path.normpath(MODEL_DIR)
        if norm_loaded != norm_root:
            return os.path.basename(norm_loaded)[:32]
        xgb_path = os.path.join(norm_loaded, 'stock_xgb_v1.json')
        if os.path.exists(xgb_path):
            mt = datetime.fromtimestamp(os.path.getmtime(xgb_path), tz=self.tz)
            return f"QLTX-v56.4@{mt.strftime('%Y%m%d-%H%M%S')}"
        return 'QLTX-v56.4'

    def _get_market_elapsed_ratio(self, ref_dt=None):
        """[v55.0 / v60.16] KRX 정규장(09:00~15:30=390분) 경과 비율 반환 (배치 시각 ref_dt 지원, 장외/주말은 1.0)"""
        if ref_dt is None:
            now = datetime.now(self.tz)
        elif isinstance(ref_dt, str):
            try:
                now = pd.to_datetime(ref_dt).to_pydatetime()
            except Exception:
                now = datetime.now(self.tz)
        else:
            now = ref_dt
        if now.weekday() >= 5:
            return 1.0
        cur_min = now.hour * 60 + now.minute
        open_min = 9 * 60
        close_min = 15 * 60 + 30
        if cur_min <= open_min or cur_min >= close_min:
            return 1.0
        return max(0.08, min(1.0, (cur_min - open_min) / float(close_min - open_min)))

    def analyze_next_leaders(self, slot=None, target_batch_id=None):
        if not self.conn or not self.conn.open: self.connect()
        try:
            # [v55.0] 재학습된 모델 자동 핫리로드
            self.reload_models_if_updated()
            run_loaded_dir = getattr(self, '_loaded_model_dir', MODEL_DIR)
            ai_models_ready = all([self.scaler is not None, self.lstm_model is not None, self.tcn_model is not None, self.patchtst_model is not None, self.xgb_model is not None])
            if not ai_models_ready:
                print(">>> [AI장애·규칙+S전환] 5개 모델 세트 미로딩 — 50점 AI 폴백 대신 순수 규칙+S 점수로 명시 전환")

            # 1. 최신 스냅샷([v60.2] 장중 회차는 완료된 수집 회차만 허용, 개장 전 PRE_0700은 최근 7일 허용)
            is_intraday_slot = slot in ('OPEN_0940', 'MID_1130', 'AFT_1400')
            source_batch_id = None
            cutoff_sql = ""
            b_end = None
            if is_intraday_slot:
                with self.conn.cursor(pymysql.cursors.DictCursor) as cur_b:
                    if target_batch_id:
                        cur_b.execute("""
                            SELECT batch_id, started_at, finished_at, total_saved
                            FROM stock_intraday_batch_log
                            WHERE batch_id = %s AND batch_date = CURDATE()
                              AND status = 'COMPLETED' AND total_saved >= 500
                            LIMIT 1
                        """, (target_batch_id,))
                    else:
                        cur_b.execute("""
                            SELECT batch_id, started_at, finished_at, total_saved
                            FROM stock_intraday_batch_log
                            WHERE batch_date = CURDATE()
                              AND status = 'COMPLETED' AND total_saved >= 500
                            ORDER BY finished_at DESC LIMIT 1
                        """)
                    b_row = cur_b.fetchone()
                if not b_row:
                    print(f">>> [Batch Guard] No COMPLETED intraday batch found for today (slot={slot}, target_batch_id={target_batch_id}) -> skipping to avoid mixing rounds")
                    return 0
                source_batch_id = b_row['batch_id']
                b_start = b_row['started_at'].strftime('%Y-%m-%d %H:%M:%S')
                b_end = b_row['finished_at'].strftime('%Y-%m-%d %H:%M:%S')
                curr_filter = f"captured_at >= '{b_start}' AND captured_at <= '{b_end}'"
                cutoff_sql = f"AND captured_at <= '{b_end}'"
                print(f">>> [Batch Guard] Using COMPLETED batch={source_batch_id} ({b_start} ~ {b_end}, saved={b_row['total_saved']})")
            else:
                curr_filter = "captured_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)"
            query_curr = f"""
                SELECT h1.*, m.stock_name
                FROM stock_intraday_history h1
                JOIN stock_master m ON h1.stock_code COLLATE utf8mb4_unicode_ci = m.stock_code COLLATE utf8mb4_unicode_ci
                JOIN (
                    SELECT stock_code, MAX(id) AS max_id
                    FROM stock_intraday_history
                    WHERE {curr_filter}
                    GROUP BY stock_code
                ) t ON h1.id = t.max_id
                WHERE h1.price > 0 AND h1.volume > 0
            """
            df_curr = pd.read_sql(query_curr, self.conn)
            if df_curr.empty: return 0

            # 각 종목의 최신 스냅샷 날짜 기준 '이전 거래일' 마지막 스냅샷 조회
            query_prev = f"""
                SELECT h.stock_code, h.price, h.volume, h.rsi, h.ma5, h.ma20, h.obv, h.program_net_buy,
                       DATE(h.captured_at) AS bar_date
                FROM stock_intraday_history h
                JOIN (
                    SELECT s.stock_code, MAX(s.id) AS prev_id
                    FROM stock_intraday_history s
                    JOIN (
                        SELECT stock_code, MAX(DATE(captured_at)) AS last_date
                        FROM stock_intraday_history
                        WHERE captured_at >= DATE_SUB(NOW(), INTERVAL 14 DAY)
                          AND price > 0 AND volume > 0
                          {cutoff_sql}
                        GROUP BY stock_code
                    ) ld ON s.stock_code = ld.stock_code AND DATE(s.captured_at) < ld.last_date
                    WHERE s.captured_at >= DATE_SUB(NOW(), INTERVAL 21 DAY)
                      AND s.price > 0 AND s.volume > 0
                      {cutoff_sql.replace('captured_at', 's.captured_at')}
                    GROUP BY s.stock_code
                ) p ON h.id = p.prev_id
            """
            df_prev = pd.read_sql(query_prev, self.conn)
            prev_map = {row['stock_code']: row for _, row in df_prev.iterrows()} if not df_prev.empty else {}

            # 실시간 유니버스 중앙값 수익률(당일 시장 레짐)
            day_rets = []
            for _, row in df_curr.iterrows():
                pr = prev_map.get(row['stock_code'])
                if pr is not None and float(pr['price'] or 0) > 0:
                    day_rets.append(((float(row['price']) - float(pr['price'])) / float(pr['price'])) * 100.0)
            curr_mkt_ret_1d = float(np.clip(np.median(day_rets), -10.0, 10.0)) if day_rets else 0.0

            # 1-b. [v55.4 / v60.11] QLTX 16피처 + 중기 MA60 공용 벌크 로드 (장중 회차는 확정 일봉을 전일(< batch_date)까지만 허용해 사후 종가 누수 차단)
            _inv_upper_sql = f"AND bsop_date < '{b_end[:10].replace('-', '')}'" if b_end else ""
            inv_bulk = pd.read_sql(f"""
                SELECT stock_code, bsop_date, close_price, foreign_net_buy, institution_net_buy, volume
                FROM daily_stock_investor
                WHERE bsop_date >= DATE_FORMAT(DATE_SUB(CURDATE(), INTERVAL 105 DAY), '%Y%m%d')
                  {_inv_upper_sql}
                ORDER BY stock_code, bsop_date ASC
            """, self.conn)
            inv_groups = {c: g.reset_index(drop=True) for c, g in inv_bulk.groupby('stock_code', sort=False)} if not inv_bulk.empty else {}

            # 중기 MA60 / prev_MA60 맵 (1,759종목 확정 일봉 기반, 추가 API 호출 0회)
            ma60_map = {}
            for c, g in inv_groups.items():
                if len(g) >= 61:
                    closes = pd.to_numeric(g['close_price'], errors='coerce').dropna().values
                    if len(closes) >= 61:
                        ma60_map[c] = {
                            'ma5': float(closes[-5:].mean()),
                            'ma20': float(closes[-20:].mean()),
                            'ma60': float(closes[-60:].mean()),
                            'prev_ma20': float(closes[-21:-1].mean()),
                            'prev_ma60': float(closes[-61:-1].mean()),
                        }

            intra_bulk = pd.read_sql(f"""
                SELECT h.stock_code,
                       DATE_FORMAT(h.captured_at, '%Y%m%d') AS bsop_date,
                       h.price AS close_price,
                       COALESCE(h.program_net_buy, 0) AS program_net_buy,
                       h.volume
                FROM stock_intraday_history h
                JOIN (
                    SELECT MAX(id) AS max_id
                    FROM stock_intraday_history
                    WHERE captured_at >= DATE_SUB(CURDATE(), INTERVAL 55 DAY)
                      {cutoff_sql}
                    GROUP BY stock_code, DATE(captured_at)
                ) t ON h.id = t.max_id
                WHERE h.price > 0 AND h.volume > 0
                ORDER BY h.stock_code, bsop_date ASC
            """, self.conn)
            intra_groups = {c: g.reset_index(drop=True) for c, g in intra_bulk.groupby('stock_code', sort=False)} if not intra_bulk.empty else {}

            # [v60.8 / v60.9 / v61.22] 거래소 달력 인덱스 먼저 산출 후 공용 시장 레짐에 전달 (전 종목 결측일 점프 차단)
            _cal_dates = sorted(
                set(inv_bulk['bsop_date'].astype(str).tolist() if not inv_bulk.empty else [])
                | set(intra_bulk['bsop_date'].astype(str).tolist() if not intra_bulk.empty else [])
            )
            date_index_map = build_exchange_date_index_map(self.conn, _cal_dates[0], _cal_dates[-1]) if _cal_dates else {}
            mkt_ret_map, mkt_ret_5d_map = build_market_regime_maps(inv_df=inv_bulk, intra_df=intra_bulk, date_index_map=date_index_map)

            # 2. [v20.1] AI 전략 및 동적 가중치 로드 (4각 앙상블)
            strategy_mode = 'BALANCED'
            w_l, w_t, w_p, w_x = DEFAULT_ENSEMBLE_WEIGHTS
            try:
                with self.conn.cursor(pymysql.cursors.DictCursor) as cursor:
                    cursor.execute("SELECT ai_strategy_mode, weight_lstm, weight_tcn, weight_patchtst, weight_xgb FROM collector_config WHERE id = 1")
                    cfg = cursor.fetchone()
                    if cfg:
                        strategy_mode = cfg['ai_strategy_mode'] or 'BALANCED'
                        w_l, w_t, w_p, w_x = resolve_ensemble_weights(cfg)
            except Exception as e:
                print(f">>> [Warning] Failed to load dynamic weights: {e}")

            # [v58.9 / v61.1] 전략 모드별 Q / AI / SmartMoney 실연동 (공용 resolve_strategy_mode_weights)
            weight_algo, weight_ai, weight_smart, min_threshold = resolve_strategy_mode_weights(strategy_mode)

            print(f">>> [NextLeader v55.3] Mode: {strategy_mode} (Q:{int(weight_algo*100)}% AI:{int(weight_ai*100)}% S:{int(weight_smart*100)}%) | Weights: L({int(w_l*100)}%) T({int(w_t*100)}%) P({int(w_p*100)}%) X({int(w_x*100)}%) | mkt_ret_1d={curr_mkt_ret_1d:+.2f}%")

            # [v59.4] 52주 고가 (정확히 최근 365일 범위로 제한 — 오래된 고점 혼입으로 과열 필터 우회 방지)
            h52_map = {}
            try:
                with self.conn.cursor(pymysql.cursors.DictCursor) as cursor:
                    cursor.execute(f"""
                        SELECT stock_code, MAX(price) AS max_p
                        FROM stock_intraday_history
                        WHERE price > 0 AND captured_at >= DATE_SUB(CURDATE(), INTERVAL 365 DAY)
                          {cutoff_sql}
                        GROUP BY stock_code
                    """)
                    for row in cursor.fetchall():
                        h52_map[row['stock_code']] = float(row['max_p'])
                    cursor.execute(f"""
                        SELECT stock_code, MAX(close_price) AS max_p
                        FROM daily_stock_investor
                        WHERE close_price > 0
                          AND bsop_date >= DATE_FORMAT(DATE_SUB(CURDATE(), INTERVAL 365 DAY), '%Y%m%d')
                          {_inv_upper_sql}
                        GROUP BY stock_code
                    """)
                    for row in cursor.fetchall():
                        prev_h = h52_map.get(row['stock_code'], 0.0)
                        h52_map[row['stock_code']] = max(prev_h, float(row['max_p']))
                    # [v60.13] 장중 배치 시점 재현 시 시점 제한 없는 stock_master.h52_price 혼입 차단
                    if not b_end:
                        cursor.execute("SELECT stock_code, h52_price FROM stock_master WHERE h52_price > 0")
                        for row in cursor.fetchall():
                            h52_map[row['stock_code']] = max(h52_map.get(row['stock_code'], 0.0), float(row['h52_price']))
            except Exception as e:
                print(f">>> [Warning] h52_map fallback error: {e}")

            # 1-c. [v55.2] SmartMoney / Financial / ShortSelling 벌크 사전 로드 (1,786종목 루프 내 개별 DB 조회 0회!)
            fin_map = {}
            short_map = {}
            inv_latest_map = {}
            energy_5d_map = {}
            obv_daily_map = {}
            pgm_daily_map = {}
            pgm_recent_map = {}
            try:
                with self.conn.cursor(pymysql.cursors.DictCursor) as cursor:
                    cursor.execute("""
                        SELECT f.stock_code, f.revenue, f.op_profit, f.net_income, f.roe
                        FROM company_financials f
                        JOIN (
                            SELECT stock_code, MAX(CONCAT(LPAD(report_year,4,'0'), LPAD(report_code,5,'0'))) AS mx
                            FROM company_financials GROUP BY stock_code
                        ) t ON f.stock_code = t.stock_code
                           AND CONCAT(LPAD(f.report_year,4,'0'), LPAD(f.report_code,5,'0')) = t.mx
                    """)
                    for r in cursor.fetchall():
                        fin_map[r['stock_code']] = r

                    cursor.execute(f"""
                        SELECT s.stock_code, s.avg_short_price, s.total_short_ratio, s.short_ratio
                        FROM daily_short_selling s
                        JOIN (
                            SELECT stock_code, MAX(bsop_date) AS mx_d
                            FROM daily_short_selling
                            WHERE avg_short_price > 0 {_inv_upper_sql}
                            GROUP BY stock_code
                        ) t ON s.stock_code = t.stock_code AND s.bsop_date = t.mx_d
                    """)
                    for r in cursor.fetchall():
                        short_map[r['stock_code']] = r

                    cursor.execute(f"""
                        SELECT d.stock_code, d.foreign_net_buy, d.institution_net_buy, d.individual_net_buy
                        FROM daily_stock_investor d
                        JOIN (
                            SELECT stock_code, MAX(bsop_date) AS mx_d
                            FROM daily_stock_investor
                            WHERE 1=1 {_inv_upper_sql}
                            GROUP BY stock_code
                        ) t ON d.stock_code = t.stock_code AND d.bsop_date = t.mx_d
                    """)
                    for r in cursor.fetchall():
                        inv_latest_map[r['stock_code']] = r

                    # 최근 18일 일봉 마감 OBV / 가격 / 프로그램 (커버링 인덱스 MAX(id), [v60.2] 배치 종료 시각 상한 고정)
                    cursor.execute(f"""
                        SELECT h.stock_code, DATE(h.captured_at) AS d, h.obv, h.price, h.volume, h.program_net_buy
                        FROM stock_intraday_history h
                        JOIN (
                            SELECT MAX(id) AS max_id
                            FROM stock_intraday_history
                            WHERE captured_at >= DATE_SUB(CURDATE(), INTERVAL 18 DAY)
                              {cutoff_sql}
                            GROUP BY stock_code, DATE(captured_at)
                        ) t ON h.id = t.max_id
                        ORDER BY h.stock_code, d ASC
                    """)
                    today_str_d = str(datetime.now(self.tz).date())
                    tmp_energy = {}
                    for r in cursor.fetchall():
                        c = r['stock_code']
                        obv_daily_map.setdefault(c, []).append(r)
                        d_str = str(r['d'])
                        if d_str < today_str_d:
                            tmp_energy.setdefault(c, []).append(float(r['price'] or 0) * float(r['volume'] or 0))
                        pgm_daily_map.setdefault(c, []).append(float(r['program_net_buy'] or 0))
                    for c, vals in tmp_energy.items():
                        recent5 = vals[-5:]
                        energy_5d_map[c] = sum(recent5) / len(recent5) if recent5 else 0.0
                    for c in list(pgm_daily_map.keys()):
                        pgm_daily_map[c] = pgm_daily_map[c][-5:][::-1]  # 최신 -> 과거

                    # 최근 2시간 내 종목별 최근 3틱 프로그램 순매수 (스무딩용, [v60.2] 배치 종료 시각 상한 고정)
                    pgm_recent_sql = (
                        f"""
                        SELECT stock_code, program_net_buy
                        FROM stock_intraday_history
                        WHERE captured_at >= DATE_SUB('{b_end}', INTERVAL 2 HOUR)
                          AND captured_at <= '{b_end}'
                        ORDER BY stock_code, captured_at DESC
                        """
                        if b_end else
                        """
                        SELECT stock_code, program_net_buy
                        FROM stock_intraday_history
                        WHERE captured_at >= DATE_SUB(
                            (SELECT MAX(captured_at) FROM stock_intraday_history),
                            INTERVAL 2 HOUR
                        )
                        ORDER BY stock_code, captured_at DESC
                        """
                    )
                    cursor.execute(pgm_recent_sql)
                    for r in cursor.fetchall():
                        c = r['stock_code']
                        lst = pgm_recent_map.setdefault(c, [])
                        if len(lst) < 5:
                            lst.append(float(r['program_net_buy'] or 0))
            except Exception as e:
                print(f">>> [Warning] SmartMoney bulk preload warning: {e}")

            # 1차 패스: 원시 예측값(pred_*)과 퀀트/스마트머니 점수 수집
            raw_candidates = []
            print(f">>> [NextLeader v55.2] Analyzing {len(df_curr)} stocks (100% bulk preload + daily OBV divergence + smoothed P-axis)...")

            for _, curr in df_curr.iterrows():
                code = curr['stock_code']
                prev = prev_map.get(code)
                curr_price = float(curr['price'])
                curr_vol = float(curr['volume'])
                curr_pgm = float(curr.get('program_net_buy') or 0)

                # A. 퀀트 점수 (Q) - 진짜 직전 거래일 대비 + 중기 MA60 골크/완전정배열
                algo_score, reason = self.calculate_turnaround_score(curr, prev, ma60_info=ma60_map.get(code))

                # B. AI 모델 점수 (L, T, P, X) - 당일 프로그램 수급 & 시장 레짐(1d/5d) & 실제 스냅샷 날짜 반영
                snap_bar_date = pd.to_datetime(curr['captured_at']).strftime('%Y%m%d') if curr.get('captured_at') is not None else None
                e_data = self.get_ensemble_score_details(
                    code, curr_price, curr_f=0, curr_vol=curr_vol,
                    curr_pgm=curr_pgm, curr_inst=0, mkt_ret_1d=0.0,
                    inv_df=inv_groups.get(code), intra_df=intra_groups.get(code),
                    mkt_ret_map=mkt_ret_map, mkt_ret_5d_map=mkt_ret_5d_map,
                    bar_date=snap_bar_date, date_index_map=date_index_map,
                )

                # C. 실적 가점 (F-Boost)
                f_boost, f_tag = self.get_financial_boost(code, preloaded_row=fin_map.get(code))
                if f_tag: reason = f"{f_tag}, {reason}"

                # D. 프로그램/공매도 태그 (점수는 s_score 20%에서 단일 반영 → algo 이중가산 제거!)
                pgm_vals = pgm_recent_map.get(code, [curr_pgm])
                _, p_tag = self.get_program_boost(code, curr_vol, curr_price, preloaded_vals=pgm_vals)
                if p_tag: reason = f"{p_tag}, {reason}"
                s_row = short_map.get(code)
                _, s_tag = self.get_short_cover_boost(code, curr_price, preloaded_row=s_row)
                if s_tag: reason = f"{s_tag}, {reason}"

                # E. 초정밀 스마트머니 S-Score (벌크 + 일봉 OBV 다이버전스 + P축 스무딩 + T축 시간환산)
                s_score, sm_tags = self.get_smart_money_score(
                    code, curr_price, curr_vol, float(curr.get('obv', 0)),
                    short_row=s_row,
                    inv_row=inv_latest_map.get(code),
                    pgm_recent_vals=pgm_vals,
                    pgm_daily_vals=pgm_daily_map.get(code, []),
                    obv_daily_rows=obv_daily_map.get(code, []),
                    avg_energy_5d=energy_5d_map.get(code, 0.0),
                    ref_dt=curr.get('captured_at') if b_end else None,
                )
                if sm_tags: reason = f"{sm_tags}, {reason}"

                raw_candidates.append({
                    'code': code,
                    'name': curr['stock_name'],
                    'algo_score': max(0.0, min(100.0, algo_score)),
                    'f_boost': f_boost,
                    's_score': s_score,
                    'e_data': e_data,
                    'rsi': _safe_rsi(curr.get('rsi') if hasattr(curr, 'get') else curr['rsi'], 50.0),
                    'price': curr_price,
                    'reason': reason,
                    'source_captured_at': pd.to_datetime(curr['captured_at']).strftime('%Y-%m-%d %H:%M:%S') if curr.get('captured_at') is not None else None,
                })

            if not raw_candidates:
                return 0

            # 2차 패스: 횡단면 Z-score 캘리브레이션 ([v59.6] ok_* 성공 표본만으로 평균·표준편차 산출)
            def calibrate_series(key, ok_key):
                ok_vals = [float(c['e_data'].get(key, 0.0)) for c in raw_candidates if c['e_data'].get(ok_key, True)]
                if not ok_vals:
                    return [50.0] * len(raw_candidates)
                arr_ok = np.array(ok_vals, dtype=np.float32)
                mean_v = float(np.mean(arr_ok))
                std_v = float(np.std(arr_ok))
                out = []
                for c in raw_candidates:
                    if not c['e_data'].get(ok_key, True):
                        out.append(50.0)
                        continue
                    v = float(c['e_data'].get(key, 0.0))
                    if std_v < 1e-6:
                        out.append(max(5.0, min(95.0, 50.0 + v * 6.0)))
                    else:
                        out.append(max(5.0, min(95.0, 50.0 + ((v - mean_v) / std_v) * 15.0)))
                return out

            cal_l = calibrate_series('pred_lstm', 'ok_lstm')
            cal_t = calibrate_series('pred_tcn', 'ok_tcn')
            cal_p = calibrate_series('pred_patchtst', 'ok_patchtst')
            cal_x = calibrate_series('pred_xgb', 'ok_xgb')

            results = []
            # [v56.8] KIS 모의투자 현재 순보유 종목은 TOP20 탈락 시에도 최신 점수를 강제 기록 (is_top10='N')
            held_codes = set()
            try:
                with self.conn.cursor(pymysql.cursors.DictCursor) as hcur:
                    hcur.execute("""
                        SELECT stock_code, SUM(CASE WHEN side='BUY' THEN quantity ELSE -quantity END) AS net_qty
                        FROM ai_paper_trades
                        WHERE usr_id LIKE '%KIS%'
                        GROUP BY stock_code
                        HAVING net_qty > 0
                    """)
                    held_codes = {str(row['stock_code']).strip() for row in hcur.fetchall()}
            except Exception as he:
                print(f">>> [Warn] Failed to load held KIS stocks: {he}")

            held_forced = []
            rule_candidates = []
            non_ai_sum = (weight_algo + weight_smart) if (weight_algo + weight_smart) > 0 else 1.0
            w_algo_norm = weight_algo / non_ai_sum
            w_smart_norm = weight_smart / non_ai_sum

            for i, cand in enumerate(raw_candidates):
                code = cand['code']
                algo_score = cand['algo_score']
                f_boost = cand['f_boost']
                s_score = cand['s_score']
                reason = cand['reason']
                rsi = cand['rsi']
                price = cand['price']

                ed = cand['e_data']
                ok_l = bool(ed.get('ok_lstm', True))
                ok_t = bool(ed.get('ok_tcn', True))
                ok_p = bool(ed.get('ok_patchtst', True))
                ok_x = bool(ed.get('ok_xgb', True))
                # [v59.5] 순수 AI 예측 점수 분리 + F-Boost는 규칙/AI 양쪽에 동일 공통 가점으로 반영
                lstm_f = max(0.0, min(100.0, cal_l[i])) if ok_l else 50.0
                tcn_f = max(0.0, min(100.0, cal_t[i])) if ok_t else 50.0
                patch_f = max(0.0, min(100.0, cal_p[i])) if ok_p else 50.0
                xgb_f = max(0.0, min(100.0, cal_x[i])) if ok_x else 50.0
                common_f_boost = float(f_boost) * weight_ai

                # [v59.4 / v59.9] 실패 모델 제외 재정규화 + 전체 AI 미로딩 시 규칙+S 명시 전환 (50점 가짜 혼입 차단)
                active_pairs = [(lstm_f, w_l, ok_l), (tcn_f, w_t, ok_t), (patch_f, w_p, ok_p), (xgb_f, w_x, ok_x)]
                w_active_sum = sum(w for _, w, ok in active_pairs if ok)
                if ai_models_ready and w_active_sum > 0:
                    e_score = sum(s * w for s, w, ok in active_pairs if ok) / w_active_sum
                    total_score = max(0.0, min(100.0, (algo_score * weight_algo) + (e_score * weight_ai) + (s_score * weight_smart) + common_f_boost))
                else:
                    e_score = 50.0
                    total_score = max(0.0, min(100.0, (algo_score * w_algo_norm) + (s_score * w_smart_norm) + common_f_boost))

                h52 = h52_map.get(code, price)
                is_pullback = (price < h52 * 0.85)
                rsi_mult = 1.0
                if not is_pullback:
                    if rsi >= 75:
                        rsi_mult = 0.70
                        total_score *= rsi_mult
                        reason = f"⚠️심각과열, {reason}"
                    elif rsi >= 65:
                        rsi_mult = 0.90
                        total_score *= rsi_mult
                        reason = f"⚠️고점경계, {reason}"
                    elif rsi >= 60:
                        rsi_mult = 0.96
                        total_score *= rsi_mult
                        reason = f"⚠️추세주의, {reason}"

                is_dangerous = "⚠️심각과열" in reason
                if not is_dangerous:
                    # [v60.3 / v60.5 / v60.6] AI 효과 측정 공정화: 동일 산식에서 AI=50 치환 + 상한(100) 적용 후 RSI 감점 순서까지 완전 통일
                    if ai_models_ready and w_active_sum > 0:
                        rule_base = max(0.0, min(100.0, (algo_score * weight_algo) + (50.0 * weight_ai) + (s_score * weight_smart) + common_f_boost))
                    else:
                        rule_base = max(0.0, min(100.0, (algo_score * w_algo_norm) + (s_score * w_smart_norm) + common_f_boost))
                    rule_only_score = rule_base * rsi_mult
                    if rule_only_score >= min_threshold or s_score >= 85.0:
                        rule_candidates.append({
                            'code': code, 'name': cand['name'],
                            'rule_score_raw': rule_only_score,
                            'rule_score': round(rule_only_score, 1),
                            'algo': round(algo_score, 1),
                            'smart_score': round(s_score, 1),
                            'ensemble': round(e_score, 1),
                            'total': round(total_score, 1),
                            'price_at': price,
                        })
                if (total_score >= min_threshold or s_score >= 85.0 or code in held_codes) and not is_dangerous:
                    if s_score >= 85: reason = f"🔥스마트머니({int(s_score)}%), {reason}"
                    if code in held_codes and "[보유]" not in reason: reason = f"[보유], {reason}"
                    reason_list = [r.strip() for r in reason.split(',') if r.strip()]
                    unique_reasons = []
                    for r in reason_list:
                        if r not in unique_reasons: unique_reasons.append(r)
                    final_reason = ", ".join(unique_reasons)

                    item_obj = {
                        'code': code, 'name': cand['name'],
                        'total_raw': total_score,
                        'total': round(total_score, 1), 'algo': round(algo_score, 1),
                        'lstm': round(lstm_f, 1), 'tcn': round(tcn_f, 1),
                        'patchtst': round(patch_f, 1), 'xgb': round(xgb_f, 1), 'ensemble': round(e_score, 1),
                        'ok_flags': f"{int(ok_l)}{int(ok_t)}{int(ok_p)}{int(ok_x)}",
                        'price_at': price, 'reason': final_reason,
                        'smart_score': s_score,
                        'source_captured_at': cand.get('source_captured_at'),
                    }
                    if total_score >= min_threshold or s_score >= 85.0:
                        results.append(item_obj)
                    if code in held_codes:
                        held_forced.append(item_obj)
                elif code in held_codes:
                    held_forced.append({
                        'code': code, 'name': cand['name'],
                        'total_raw': total_score,
                        'total': round(total_score, 1), 'algo': round(algo_score, 1),
                        'lstm': round(lstm_f, 1), 'tcn': round(tcn_f, 1),
                        'patchtst': round(patch_f, 1), 'xgb': round(xgb_f, 1), 'ensemble': round(e_score, 1),
                        'ok_flags': f"{int(ok_l)}{int(ok_t)}{int(ok_p)}{int(ok_x)}",
                        'price_at': price, 'reason': f"[보유], {reason}",
                        'smart_score': s_score,
                        'source_captured_at': cand.get('source_captured_at'),
                    })

            # [v55.0 / v59.6 / v60.3 / v61.9] 원점수(total_raw) + 고정 동점 기준(-smart_score, code ASC)으로 결정적 TOP 10 확정
            sorted_results = sorted(results, key=lambda x: (-x.get('total_raw', x['total']), -float(x.get('smart_score', 0.0)), str(x['code'])))
            top10_codes = {item['code'] for item in sorted_results[:10]}
            top_by_total = sorted_results[:20]
            high_smart_money = [r for r in sorted_results if r['smart_score'] >= 85.0]
            merged_map = {item['code']: item for item in (top_by_total + high_smart_money + held_forced)}
            final_list = sorted(merged_map.values(), key=lambda x: (-x.get('total_raw', x['total']), -float(x.get('smart_score', 0.0)), str(x['code'])))

            # [v57.7 / v60.3 / v61.9] 원점수(rule_score_raw) + 고정 동점 기준(-smart_score, code ASC)으로 규칙 TOP 10 확정
            rule_top10 = sorted(rule_candidates, key=lambda x: (-x.get('rule_score_raw', x['rule_score']), -float(x.get('smart_score', 0.0)), str(x['code'])))[:10]

            with self.conn.cursor() as cursor:
                cursor.execute("""
                    CREATE TABLE IF NOT EXISTS ai_next_leaders_run_log (
                        run_date VARCHAR(10) NOT NULL,
                        slot VARCHAR(20) NOT NULL,
                        saved_count INT DEFAULT 0,
                        status VARCHAR(16) DEFAULT 'SUCCESS',
                        ran_at DATETIME NOT NULL,
                        PRIMARY KEY (run_date, slot)
                    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
                """)
                cursor.execute("""
                    CREATE TABLE IF NOT EXISTS ai_next_leaders_rule_top10 (
                        id BIGINT AUTO_INCREMENT PRIMARY KEY,
                        run_at DATETIME NOT NULL,
                        rule_rank INT NOT NULL,
                        stock_code VARCHAR(16) NOT NULL,
                        stock_name VARCHAR(100),
                        rule_score DOUBLE,
                        algo_score DOUBLE,
                        smart_money_score DOUBLE,
                        ensemble_score DOUBLE,
                        total_score DOUBLE,
                        price_at_recom DOUBLE,
                        w_algo_norm DOUBLE,
                        w_smart_norm DOUBLE,
                        model_version VARCHAR(32),
                        INDEX idx_nlrt_run_at (run_at)
                    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
                """)
                cursor.execute("""
                    CREATE TABLE IF NOT EXISTS ai_next_leaders_history (
                        id BIGINT AUTO_INCREMENT PRIMARY KEY,
                        run_at DATETIME NOT NULL,
                        stock_code VARCHAR(16) NOT NULL,
                        stock_name VARCHAR(100),
                        rank_no INT,
                        is_top10 CHAR(1) DEFAULT 'N',
                        total_score DOUBLE,
                        algo_score DOUBLE,
                        smart_money_score DOUBLE,
                        ensemble_score DOUBLE,
                        lstm_score DOUBLE,
                        tcn_score DOUBLE,
                        patchtst_score DOUBLE,
                        xgb_score DOUBLE,
                        price_at_recom DOUBLE,
                        model_version VARCHAR(32) DEFAULT 'QLTX-v56.4',
                        weight_lstm DOUBLE,
                        weight_tcn DOUBLE,
                        weight_patchtst DOUBLE,
                        weight_xgb DOUBLE,
                        weight_algo DOUBLE,
                        weight_ai DOUBLE,
                        weight_smart DOUBLE,
                        reason TEXT,
                        ok_flags VARCHAR(8) DEFAULT NULL,
                        source_batch_id VARCHAR(32) DEFAULT NULL,
                        source_captured_at DATETIME DEFAULT NULL,
                        INDEX idx_nlh_run_at (run_at),
                        INDEX idx_nlh_code_run (stock_code, run_at)
                    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
                """)
                for _col_ddl in (
                    "ALTER TABLE ai_next_leaders_history ADD COLUMN ok_flags VARCHAR(8) DEFAULT NULL",
                    "ALTER TABLE ai_next_leaders_history ADD COLUMN source_batch_id VARCHAR(32) DEFAULT NULL",
                    "ALTER TABLE ai_next_leaders_history ADD COLUMN source_captured_at DATETIME DEFAULT NULL",
                    "ALTER TABLE ai_next_leaders_run_log ADD COLUMN source_batch_id VARCHAR(32) DEFAULT NULL",
                    "ALTER TABLE ai_next_leaders_run_log ADD COLUMN model_version VARCHAR(64) DEFAULT NULL",
                    "ALTER TABLE ai_next_leaders_run_log ADD COLUMN valid_infer_cnt INT DEFAULT NULL",
                ):
                    try:
                        cursor.execute(_col_ddl)
                    except Exception:
                        pass
                run_at_str = datetime.now(self.tz).strftime('%Y-%m-%d %H:%M:%S')
                model_ver = 'RULE_ONLY_AI_DOWN' if not ai_models_ready else self._bundle_version_id(run_loaded_dir)
                record_only = (slot == 'OPEN_0940')
                if not record_only:
                    cursor.execute("DELETE FROM ai_next_leaders WHERE DATE(captured_at) = CURDATE()")
                for idx, item in enumerate(final_list):
                    is_top10 = 'Y' if item['code'] in top10_codes else 'N'
                    if not record_only:
                        sql = """INSERT INTO ai_next_leaders
                                 (stock_code, stock_name, total_score, algo_score,
                                  lstm_score, tcn_score, xgb_score, patchtst_score, ensemble_score,
                                  reason, price_at_recom, is_top10, smart_money_score, captured_at)
                                 VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, NOW())"""
                        cursor.execute(sql, (
                            item['code'], item['name'], item['total'], item['algo'],
                            item['lstm'], item['tcn'], item['xgb'], item['patchtst'], item['ensemble'],
                            item['reason'], item['price_at'], is_top10, item['smart_score']
                        ))
                    hist_sql = """INSERT INTO ai_next_leaders_history
                                  (run_at, stock_code, stock_name, rank_no, is_top10,
                                   total_score, algo_score, smart_money_score, ensemble_score,
                                   lstm_score, tcn_score, patchtst_score, xgb_score,
                                   price_at_recom, model_version,
                                   weight_lstm, weight_tcn, weight_patchtst, weight_xgb,
                                   weight_algo, weight_ai, weight_smart, reason, ok_flags,
                                   source_batch_id, source_captured_at)
                                  VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)"""
                    cursor.execute(hist_sql, (
                        run_at_str, item['code'], item['name'], idx + 1, is_top10,
                        item['total'], item['algo'], item['smart_score'], item['ensemble'],
                        item['lstm'], item['tcn'], item['patchtst'], item['xgb'],
                        item['price_at'], model_ver,
                        round(float(w_l), 4), round(float(w_t), 4), round(float(w_p), 4), round(float(w_x), 4),
                        round(float(weight_algo), 4), round(float(weight_ai), 4), round(float(weight_smart), 4),
                        item['reason'], item['ok_flags'],
                        source_batch_id, item.get('source_captured_at')
                    ))
                for r_idx, r_item in enumerate(rule_top10):
                    cursor.execute("""INSERT INTO ai_next_leaders_rule_top10
                                      (run_at, rule_rank, stock_code, stock_name, rule_score,
                                       algo_score, smart_money_score, ensemble_score, total_score,
                                       price_at_recom, w_algo_norm, w_smart_norm, model_version)
                                      VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)""", (
                        run_at_str, r_idx + 1, r_item['code'], r_item['name'], r_item['rule_score'],
                        r_item['algo'], r_item['smart_score'], r_item['ensemble'], r_item['total'],
                        r_item['price_at'], round(float(w_algo_norm), 4), round(float(w_smart_norm), 4), model_ver
                    ))
                if slot:
                    run_date_str = run_at_str[:10]
                    st_val = 'SUCCESS' if len(final_list) > 0 else 'EMPTY'
                    # [v62.1] 추천 필터 통과 여부와 무관하게 실제 추론에 성공한 전체 후보 수를 기록
                    valid_infer_cnt = sum(
                        1 for c in raw_candidates
                        if any(bool((c.get('e_data') or {}).get(k, False)) for k in ('ok_lstm', 'ok_tcn', 'ok_patchtst', 'ok_xgb'))
                    )
                    cursor.execute("""
                        INSERT INTO ai_next_leaders_run_log
                            (run_date, slot, saved_count, status, ran_at, source_batch_id, model_version, valid_infer_cnt)
                        VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                        ON DUPLICATE KEY UPDATE
                            saved_count=VALUES(saved_count),
                            status=VALUES(status),
                            ran_at=VALUES(ran_at),
                            source_batch_id=VALUES(source_batch_id),
                            model_version=VALUES(model_version),
                            valid_infer_cnt=VALUES(valid_infer_cnt)
                    """, (run_date_str, slot, len(final_list), st_val, run_at_str, source_batch_id, model_ver, valid_infer_cnt))
            self.conn.commit()
            print(f">>> [Success] {model_ver} Sync + History + RuleTop10 Saved (saved={len(final_list)} / rule_pool={len(rule_candidates)} / candidates={len(results)} / run_at={run_at_str}).")
            return len(final_list)
        except Exception as e:
            print(f">>> [Error] {e}")
            return 0
        finally:
            if self.conn and self.conn.open: self.conn.close()

    def optimize_weights(self):
        """
        [v59.4] 주말 자동 가중치 최적화 (ai_next_leaders_history 회차별 T+3 Rank IC 기반)
        - 오전/점심/오후 모든 회차를 동일 비중으로 평가 (당일 덮어쓰기 유실 방지)
        - 표본 부족(n<40 또는 채점 회차<3) 또는 전 모델 IC<=0 시 현재 DB 설정을 그대로 유지(덮어쓰기 금지)
        - 변경 시 가중치 합계가 정확히 100%가 되도록 최대잔여(largest-remainder) 보정
        """
        print(">>> [Auto-Optimization v59.4] Starting Per-Run History Rank-IC AI Weight Optimization...")
        MIN_SAMPLES = 40
        MIN_RUNS = 3
        try:
            self.reload_models_if_updated()
            _loaded_dir = getattr(self, '_loaded_model_dir', MODEL_DIR)
            _xgb_p = os.path.join(_loaded_dir, 'stock_xgb_v1.json')
            _cur_ver = self._bundle_version_id(_loaded_dir) if os.path.exists(_xgb_p) else None
            if not _cur_ver:
                print(">>> [가중치유지] 현재 활성 번들 버전 확인 불가로 기존 설정 유지")
                return 'KEPT'
            print(f">>> [Auto-Optimization v60.18] Filtering strictly by active model_version={_cur_ver}")

            if not self.conn or not self.conn.open: self.connect()
            with self.conn.cursor(pymysql.cursors.DictCursor) as cursor:
                cursor.execute("""
                    WITH RECURSIVE offs(n) AS (
                        SELECT 1 UNION ALL SELECT n + 1 FROM offs WHERE n < 20
                    ),
                    runs AS (
                        SELECT MIN(h0.run_at) AS run_at
                        FROM ai_next_leaders_history h0
                        WHERE h0.run_at >= DATE_SUB(NOW(), INTERVAL 35 DAY)
                          AND h0.model_version = %s
                          AND h0.run_at NOT IN (
                              SELECT ran_at FROM ai_next_leaders_run_log WHERE slot = 'OPEN_0940'
                          )
                        GROUP BY COALESCE(h0.source_batch_id, DATE_FORMAT(h0.run_at, '%%Y-%%m-%%d %%H:%%i:%%s'))
                    ),
                    run_t3 AS (
                        SELECT r.run_at,
                               DATE_FORMAT(DATE_ADD(DATE(r.run_at), INTERVAL o.n DAY), '%%Y%%m%%d') AS t3_date,
                               ROW_NUMBER() OVER (PARTITION BY r.run_at ORDER BY o.n ASC) AS rn
                        FROM runs r
                        JOIN offs o ON DAYOFWEEK(DATE_ADD(DATE(r.run_at), INTERVAL o.n DAY)) NOT IN (1, 7)
                                   AND DATE_ADD(DATE(r.run_at), INTERVAL o.n DAY) NOT IN (SELECT holiday_date FROM market_holidays)
                    )
                    SELECT DATE_FORMAT(h.run_at, '%%Y-%%m-%%d %%H:%%i:%%s') AS run_at,
                           h.lstm_score, h.tcn_score, h.patchtst_score, h.xgb_score,
                           h.ok_flags AS ok_flags,
                           ((d.close_price - h.price_at_recom) / h.price_at_recom * 100.0) AS ret_3d
                    FROM ai_next_leaders_history h
                    JOIN run_t3 t ON h.run_at = t.run_at AND t.rn = 3
                    JOIN daily_stock_investor d ON d.stock_code COLLATE utf8mb4_unicode_ci = h.stock_code COLLATE utf8mb4_unicode_ci
                                               AND d.bsop_date = t.t3_date
                                               AND d.close_price > 0
                    WHERE h.price_at_recom > 0
                      AND h.model_version = %s
                      AND h.ok_flags IS NOT NULL AND CHAR_LENGTH(h.ok_flags) = 4
                      AND h.model_version <> 'RULE_ONLY_AI_DOWN'
                      AND NOT (h.lstm_score = h.tcn_score AND h.tcn_score = h.patchtst_score AND h.patchtst_score = h.xgb_score)
                """, (_cur_ver, _cur_ver))
                rows = cursor.fetchall()

            n_samples = len(rows)
            run_ics = {'lstm': [], 'tcn': [], 'patchtst': [], 'xgb': []}
            per_model_samples = {'lstm': 0, 'tcn': 0, 'patchtst': 0, 'xgb': 0}
            if rows:
                df_ev = pd.DataFrame(rows)
                for _, grp in df_ev.groupby('run_at'):
                    flags_s = grp['ok_flags'].astype(str)
                    for bit_idx, (key, col) in enumerate([('lstm', 'lstm_score'), ('tcn', 'tcn_score'), ('patchtst', 'patchtst_score'), ('xgb', 'xgb_score')]):
                        ok_m = flags_s.apply(lambda f: len(f) > bit_idx and f[bit_idx] == '1')
                        sub = grp[ok_m]
                        if len(sub) < 8:
                            continue
                        y_ret = pd.to_numeric(sub['ret_3d'], errors='coerce').fillna(0.0).values
                        x_s = pd.to_numeric(sub[col], errors='coerce').fillna(50.0).values
                        if np.std(x_s) < 1e-6:
                            continue
                        ic, _ = spearmanr(x_s, y_ret)
                        if not np.isnan(ic):
                            run_ics[key].append(float(ic))
                            per_model_samples[key] += len(sub)

            min_model_runs = min((len(v) for v in run_ics.values()), default=0)
            min_model_n = min(per_model_samples.values()) if per_model_samples else 0
            n_runs = min_model_runs
            ics = {k: (float(np.mean(v)) if v else 0.0) for k, v in run_ics.items()}

            if min_model_n < MIN_SAMPLES or min_model_runs < MIN_RUNS:
                per_cnt = {k: len(v) for k, v in run_ics.items()}
                msg = f"[가중치유지] 모델별 최소 유효 표본 미달로 현재 설정 유지 (회차={per_cnt}/{MIN_RUNS}, 건수={per_model_samples}/{MIN_SAMPLES})"
                with self.conn.cursor() as cursor:
                    cursor.execute("INSERT INTO collector_logs (log_level, message, created_at) VALUES ('INFO', %s, NOW())", (msg,))
                self.conn.commit()
                print(f">>> {msg}")
                return 'KEPT'

            pos_ics = {k: max(0.0, v) for k, v in ics.items()}
            sum_pos = sum(pos_ics.values())
            if sum_pos <= 0.01:
                ic_info = f"L({ics['lstm']:+.3f}), T({ics['tcn']:+.3f}), P({ics['patchtst']:+.3f}), X({ics['xgb']:+.3f})"
                msg = f"[가중치유지] 전 모델 Rank IC<=0 ({ic_info}, n={n_samples}, {n_runs}회차) → 현재 설정 유지"
                with self.conn.cursor() as cursor:
                    cursor.execute("INSERT INTO collector_logs (log_level, message, created_at) VALUES ('INFO', %s, NOW())", (msg,))
                self.conn.commit()
                print(f">>> {msg}")
                return 'KEPT'

            # 최소 10% 바닥 + 양의 Rank IC 비례 배분 + 최대잔여 방식(합계 정확히 100%)
            keys = ['lstm', 'tcn', 'patchtst', 'xgb']
            raw_w = {k: 10.0 + (pos_ics[k] / sum_pos) * 60.0 for k in keys}
            floors = {k: int(np.floor(raw_w[k])) for k in keys}
            rem = 100 - sum(floors.values())
            for k in sorted(keys, key=lambda kk: (raw_w[kk] - floors[kk]), reverse=True)[:rem]:
                floors[k] += 1
            new_l, new_t, new_p, new_x = floors['lstm'], floors['tcn'], floors['patchtst'], floors['xgb']
            best_model = max(ics, key=ics.get).upper()
            ic_info = f"L({ics['lstm']:+.3f}), T({ics['tcn']:+.3f}), P({ics['patchtst']:+.3f}), X({ics['xgb']:+.3f})"
            tuning_reason = f"[{best_model} 강세 | 회차별 Rank IC] {n_runs}회차 n={n_samples} IC: {ic_info} | 조정 비중: L:{new_l}% T:{new_t}% P:{new_p}% X:{new_x}%"

            with self.conn.cursor() as cursor:
                cursor.execute("SET NAMES utf8mb4")
                cursor.execute("""
                    UPDATE collector_config
                    SET weight_lstm = %s, weight_tcn = %s, weight_patchtst = %s, weight_xgb = %s, tuning_reason = %s
                    WHERE id = 1
                """, (new_l / 100.0, new_t / 100.0, new_p / 100.0, new_x / 100.0, tuning_reason))
                cursor.execute("INSERT INTO collector_logs (log_level, message, created_at) VALUES ('INFO', %s, NOW())", (f"[가중치최적화] {tuning_reason}",))

            self.conn.commit()
            print(f">>> [Success] {tuning_reason}")
            return 'UPDATED'
        except Exception as e:
            print(f">>> [Auto-Optimization Error] {e}")
            return False
        finally:
            if self.conn and self.conn.open: self.conn.close()

if __name__ == "__main__":
    engine = NextLeaderEngine()
    engine.analyze_next_leaders()
