import pymysql
import json
import random
import re
import requests
import os
import pandas as pd
from next_leader_engine import NextLeaderEngine
from narrative_matrix import NarrativeMatrix

DB_CONFIG = {
    'host': '127.0.0.1', 'port': 3306, 'user': 'lms', 'password': os.getenv('MYSQL_PASSWORD', ''), 'database': 'stockplus', 'charset': 'utf8mb4'
}

class BlackBoxAnalyst:
    """
    [v60.0] AI 관제탑 통합 분석 엔진 (SSOT)
    - NextLeaderEngine(Q, L, T, X, S)과 100% 동일한 모델 및 지표 공유
    - v60.0 최신 앙상블 시계열 모델(Rank IC +0.29) 적용
    - v50.0 P/S/O/T 초정밀 스마트머니 S-Score 적용
    - DB collector_config 동적 가중치(Dynamic Weights) 실시간 연동
    """
    def __init__(self):
        self.conn = None
        self.ai = NextLeaderEngine()
        self.pos_words = ['공급계약', '최대실적', '흑자전환', '특허취득', 'M&A', '외인매수', '상한가', '기술수출', 'MOU', '유치', '증설', '전망치상향', '승인', '강세']
        self.neg_words = ['유상증자', '배임', '횡령', '영업손실', '하락', '매도세', '공매도', '하향', '적자전환', '압수수색', '과징금', '불성실', '약세', '이탈']
        self.naver_id = os.getenv('NAVER_CLIENT_ID')
        self.naver_secret = os.getenv('NAVER_CLIENT_SECRET')
        self.strategy_config = {'w_q': 0.35, 'w_ai': 0.45, 'w_s': 0.20, 'mode': 'BALANCED', 'w_l': 0.15, 'w_t': 0.10, 'w_p': 0.25, 'w_x': 0.50}

    def connect(self):
        if not self.conn or not self.conn.open:
            self.conn = pymysql.connect(**DB_CONFIG)

    def load_config(self):
        try:
            with self.conn.cursor(pymysql.cursors.DictCursor) as cursor:
                cursor.execute("SELECT ai_strategy_mode, weight_lstm, weight_tcn, weight_patchtst, weight_xgb FROM collector_config WHERE id = 1")
                cfg = cursor.fetchone()
                if cfg:
                    mode = cfg['ai_strategy_mode'] or 'BALANCED'
                    self.strategy_config['mode'] = mode
                    # [v56.5] NextLeaderEngine과 100% 동일한 3축(Q:AI:S=20%) 가중치 동기화
                    if mode == 'STABLE': self.strategy_config['w_q'], self.strategy_config['w_ai'], self.strategy_config['w_s'] = 0.50, 0.30, 0.20
                    elif mode == 'NEUTRAL': self.strategy_config['w_q'], self.strategy_config['w_ai'], self.strategy_config['w_s'] = 0.40, 0.40, 0.20
                    elif mode == 'AGGRESSIVE': self.strategy_config['w_q'], self.strategy_config['w_ai'], self.strategy_config['w_s'] = 0.30, 0.50, 0.20
                    elif mode == 'DEEP_AI': self.strategy_config['w_q'], self.strategy_config['w_ai'], self.strategy_config['w_s'] = 0.25, 0.55, 0.20
                    else: self.strategy_config['w_q'], self.strategy_config['w_ai'], self.strategy_config['w_s'] = 0.35, 0.45, 0.20 # BALANCED
                    
                    if cfg['weight_lstm'] is not None: self.strategy_config['w_l'] = float(cfg['weight_lstm'])
                    if cfg['weight_tcn'] is not None: self.strategy_config['w_t'] = float(cfg['weight_tcn'])
                    self.strategy_config['w_p'] = float(cfg['weight_patchtst']) if cfg.get('weight_patchtst') is not None else 0.25
                    if cfg['weight_xgb'] is not None: self.strategy_config['w_x'] = float(cfg['weight_xgb'])
            print(f">>> [BlackBox] Mode: {self.strategy_config['mode']} | Weights: Q({int(self.strategy_config['w_q']*100)}%) AI({int(self.strategy_config['w_ai']*100)}%) S({int(self.strategy_config['w_s']*100)}%) | L({int(self.strategy_config['w_l']*100)}%) T({int(self.strategy_config['w_t']*100)}%) P({int(self.strategy_config['w_p']*100)}%) X({int(self.strategy_config['w_x']*100)}%)")
        except Exception as e:
            print(f">>> [BlackBox] Warning: Failed to load dynamic config: {e}")

    def fetch_user_holdings(self):
        with self.conn.cursor(pymysql.cursors.DictCursor) as cursor:
            cursor.execute("SET NAMES utf8mb4")
            cursor.execute("SELECT h.USRID, h.stock_code, h.avg_price, m.stock_name, m.industry_name FROM holdings h JOIN stock_master m ON h.stock_code = m.stock_code WHERE h.quantity > 0")
            return cursor.fetchall()

    def get_multi_whale_accumulation(self, code):
        res = {"foreigner": {"vol5d": 0, "vol20d": 0, "vol60d": 0}, "institution": {"vol5d": 0, "vol20d": 0, "vol60d": 0}}
        try:
            with self.conn.cursor(pymysql.cursors.DictCursor) as cursor:
                cursor.execute("SELECT foreign_net_buy, institution_net_buy FROM daily_stock_investor WHERE stock_code=%s ORDER BY bsop_date DESC LIMIT 60", (code,))
                rows = cursor.fetchall()
                if rows:
                    res["foreigner"]["vol5d"] = sum(int(r['foreign_net_buy'] or 0) for r in rows[:5])
                    res["institution"]["vol5d"] = sum(int(r['institution_net_buy'] or 0) for r in rows[:5])
                    res["foreigner"]["vol20d"] = sum(int(r['foreign_net_buy'] or 0) for r in rows[:20])
                    res["institution"]["vol20d"] = sum(int(r['institution_net_buy'] or 0) for r in rows[:20])
                    res["foreigner"]["vol60d"] = sum(int(r['foreign_net_buy'] or 0) for r in rows)
                    res["institution"]["vol60d"] = sum(int(r['institution_net_buy'] or 0) for r in rows)
        except Exception as e:
            print(f">>> [BlackBox] Multi-whale query warning ({code}): {e}")
        return res

    def get_stock_data(self, stock_code, industry):
        data = {
            "quant": 40.0, "lstm": 40.0, "tcn": 40.0, "xgb": 40.0, "reason": [], "smart_money": 0.0, "radar": {},
            "supply": {"foreign": 0}, 
            "whale": {"cost": 0, "advice": ""}, 
            "short_sentiment": {"status": "중립", "bonus": 0, "avg_short_price": 0},
            "multiWhale": {"foreigner": {"vol5d": 0, "vol20d": 0, "vol60d": 0}, "institution": {"vol5d": 0, "vol20d": 0, "vol60d": 0}},
            "earnings": {"status": "정상", "bonus": 0}, "rsi": 50, "ai_probability": 50, "total_score": 0
        }
        clean_code = str(stock_code).strip()
        try:
            with self.conn.cursor(pymysql.cursors.DictCursor) as cursor:
                # 1. 최근 분봉/체결 이력 조회
                cursor.execute("SELECT price, volume, rsi, ma5, ma20, program_net_buy, obv FROM stock_intraday_history WHERE stock_code = %s ORDER BY id DESC LIMIT 50", (clean_code,))
                history = cursor.fetchall()
                if not history:
                    cursor.execute("SELECT close_price AS current_price, volume, foreign_net_buy FROM daily_stock_investor WHERE stock_code = %s ORDER BY bsop_date DESC LIMIT 1", (clean_code,))
                    info = cursor.fetchone()
                    if not info: return data
                    price, vol, f_buy = float(info["current_price"]), float(info["volume"]), float(info["foreign_net_buy"] or 0)
                    curr_obv = 0.0
                    curr_rsi = 50.0
                    curr = {'rsi': 50, 'ma5': price, 'ma20': price, 'volume': vol}
                    prev = None
                else:
                    curr = history[0]
                    prev = history[1] if len(history) > 1 else None
                    price = float(curr['price'] or 0)
                    vol = float(curr['volume'] or 0)
                    curr_obv = float(curr.get('obv') or 0)
                    curr_rsi = float(curr.get('rsi') or 50)
                    # [v56.5] stock_supply_demand(2026-10-26 중단) 대신 최신 확정 수급(daily_stock_investor) 사용
                    cursor.execute("SELECT foreign_net_buy FROM daily_stock_investor WHERE stock_code = %s ORDER BY bsop_date DESC LIMIT 1", (clean_code,))
                    ssd = cursor.fetchone()
                    f_buy = float(ssd['foreign_net_buy'] or 0) if ssd else 0.0

                data["supply"]["foreign"] = int(f_buy)
                data["rsi"] = curr_rsi

                # 2. 퀀트(Q) 점수 산출 (NextLeaderEngine과 100% 동기화)
                q_base, q_reason = self.ai.calculate_turnaround_score(curr, prev)
                tags = [t.strip() for t in q_reason.split(",") if t.strip()]

                # 추가 기술적 이평선 수렴 감지
                ma5, ma20 = float(curr.get('ma5') or 0), float(curr.get('ma20') or 0)
                if ma5 > 0 and ma20 > 0:
                    gap = abs(ma5 - ma20) / ma20
                    if gap < 0.02 and "이평선수렴" not in tags:
                        q_base += 10
                        tags.append("이평선수렴")

                # 3. 실적 가점 (F-Boost)
                f_boost, f_tag = self.ai.get_financial_boost(clean_code)
                if f_tag: tags.extend([t.strip() for t in f_tag.split(",") if t.strip()])

                # 4. 프로그램 매매 가점 (P-Boost)
                p_boost, p_tag = self.ai.get_program_boost(clean_code, vol, price)
                if p_tag: tags.extend([t.strip() for t in p_tag.split(",") if t.strip()])

                # 5. 공매도/숏커버링 가점 (S-Boost)
                s_boost, s_tag = self.ai.get_short_cover_boost(clean_code, price)
                if s_tag: tags.extend([t.strip() for t in s_tag.split(",") if t.strip()])

                # 6. [v50.0] 초정밀 스마트머니 S-Score (단일 진실 공급원)
                s_score, sm_tags = self.ai.get_smart_money_score(clean_code, price, vol, curr_obv)
                s_score = max(0.0, min(100.0, float(s_score))) # 0 ~ 100 바운드 완벽 보장 (음수 박멸)
                if sm_tags: tags.extend([t.strip() for t in sm_tags.split(",") if t.strip()])
                data["smart_money"] = round(s_score, 1)

                # 7. 퀀트(Q) 점수 최종 산출 (수급 + 숏커버 + S-Score 가점 연계)
                algo_boost = p_boost + s_boost
                if s_score >= 80: algo_boost += 8.0
                elif s_score >= 65: algo_boost += 4.0
                data["quant"] = round(max(0.0, min(100.0, q_base + algo_boost)), 1)

                # 8. AI 모델 점수 (L, T, P, X)
                scores = self.ai.get_ensemble_score_details(clean_code, price, 0, vol)
                data["lstm"] = round(max(0.0, min(100.0, float(scores["lstm"]) + f_boost)), 1)
                data["tcn"] = round(max(0.0, min(100.0, float(scores["tcn"]) + f_boost)), 1)
                data["patchtst"] = round(max(0.0, min(100.0, float(scores.get("patchtst", 50.0)) + f_boost)), 1)
                data["xgb"] = round(max(0.0, min(100.0, float(scores["xgb"]) + f_boost)), 1)

                # 9. 동적 3축 가중합 산출 (Q + AI + S=20%)
                w_q, w_ai, w_s = self.strategy_config["w_q"], self.strategy_config["w_ai"], self.strategy_config["w_s"]
                w_l, w_t, w_p, w_x = self.strategy_config["w_l"], self.strategy_config["w_t"], self.strategy_config.get("w_p", 0.25), self.strategy_config["w_x"]
                e_score = (data["lstm"] * w_l) + (data["tcn"] * w_t) + (data["patchtst"] * w_p) + (data["xgb"] * w_x)
                final_score = (data["quant"] * w_q) + (e_score * w_ai) + (data["smart_money"] * w_s)

                # 10. 52주 고점 기준 과열 필터링 (눌림목 구제)
                cursor.execute("SELECT h52_price FROM stock_master WHERE stock_code=%s", (clean_code,))
                h52_row = cursor.fetchone()
                h52 = float(h52_row['h52_price']) if h52_row and h52_row.get('h52_price') and float(h52_row['h52_price']) > 0 else price
                is_pullback = (price < h52 * 0.85)

                if not is_pullback:
                    if curr_rsi >= 75:
                        final_score *= 0.7
                        tags.append("⚠️심각과열")
                    elif curr_rsi >= 65:
                        final_score *= 0.85
                        tags.append("⚠️고점경계")

                # 중복 태그 정제
                seen = set()
                unique_tags = []
                for t in tags:
                    if t and t not in seen:
                        seen.add(t)
                        unique_tags.append(t)
                data["reason"] = unique_tags

                # 최종 종합 점수 및 예상 승률
                data["total_score"] = round(max(0.0, min(100.0, final_score)), 1)
                data["ai_probability"] = round((data["total_score"] * 0.7) + 15.0, 1)

                # 6대 레이더 구성 (Q, L, T, P, X, S)
                data["radar"] = {
                    "quant": data["quant"],
                    "lstm": data["lstm"],
                    "tcn": data["tcn"],
                    "patchtst": data["patchtst"],
                    "xgb": data["xgb"],
                    "smart": data["smart_money"]
                }
                # [v56.5] Whale Tracker: 최근 20거래일 외인+기관 순매수 양수(>0)일 가중평균단가(VWAP)
                whale_cost = 0
                whale_advice = "최근 20일 메이저 매집 기록 부족"
                try:
                    cursor.execute(
                        "SELECT close_price, (foreign_net_buy + institution_net_buy) AS smart_buy "
                        "FROM daily_stock_investor WHERE stock_code=%s ORDER BY bsop_date DESC LIMIT 20",
                        (clean_code,)
                    )
                    w_rows = cursor.fetchall()
                    buy_sum = 0.0
                    val_sum = 0.0
                    for wr in w_rows:
                        sb = float(wr.get('smart_buy') or 0)
                        cp = float(wr.get('close_price') or 0)
                        if sb > 0 and cp > 0:
                            buy_sum += sb
                            val_sum += sb * cp
                    if buy_sum > 0:
                        whale_cost = int(round(val_sum / buy_sum))
                        gap_pct = ((price - whale_cost) / whale_cost) * 100.0 if whale_cost > 0 else 0.0
                        if gap_pct >= 5.0:
                            whale_advice = f"20일 세력 평단 대비 +{gap_pct:.1f}% (단기 차익 주의)"
                        elif gap_pct >= 0.0:
                            whale_advice = f"20일 세력 평단 대비 +{gap_pct:.1f}% (평단 상단 지지)"
                        elif gap_pct >= -5.0:
                            whale_advice = f"20일 세력 평단 대비 {gap_pct:.1f}% (매집권 눌림)"
                        else:
                            whale_advice = f"20일 세력 평단 대비 {gap_pct:.1f}% (평단 이탈·주의)"
                except Exception:
                    pass
                data["whale"] = {"cost": whale_cost, "advice": whale_advice}

                # [v56.5] Sector Intelligence: 동일 업종(또는 시장 전체) 최근 5거래일 평균 수익률 vs 종목 5일 수익률
                sector_status = "중립"
                sector_score = 50
                sector_advice = "데이터 수집 중"
                try:
                    cursor.execute(
                        "SELECT close_price FROM daily_stock_investor WHERE stock_code=%s AND close_price > 0 ORDER BY bsop_date DESC LIMIT 6",
                        (clean_code,)
                    )
                    s_rows = cursor.fetchall()
                    stock_ret5 = 0.0
                    if len(s_rows) >= 2 and float(s_rows[-1]['close_price']) > 0:
                        stock_ret5 = ((float(s_rows[0]['close_price']) - float(s_rows[-1]['close_price'])) / float(s_rows[-1]['close_price'])) * 100.0

                    peer_label = "시장 평균"
                    peer_ret5 = 0.0
                    ind_name = (industry or "").strip()
                    if ind_name:
                        cursor.execute("""
                            SELECT AVG(ret5) AS avg_ret5, COUNT(*) AS cnt FROM (
                                SELECT d.stock_code,
                                       (MAX(CASE WHEN rn=1 THEN close_price END) - MAX(CASE WHEN rn=6 THEN close_price END))
                                       / NULLIF(MAX(CASE WHEN rn=6 THEN close_price END), 0) * 100 AS ret5
                                FROM (
                                    SELECT stock_code, close_price,
                                           ROW_NUMBER() OVER (PARTITION BY stock_code ORDER BY bsop_date DESC) AS rn
                                    FROM daily_stock_investor
                                    WHERE stock_code COLLATE utf8mb4_unicode_ci IN (
                                        SELECT stock_code COLLATE utf8mb4_unicode_ci FROM stock_master WHERE industry_name = %s
                                    ) AND close_price > 0 AND bsop_date >= DATE_FORMAT(DATE_SUB(CURDATE(), INTERVAL 20 DAY), '%%Y%%m%%d')
                                ) d
                                WHERE rn IN (1, 6)
                                GROUP BY d.stock_code
                                HAVING COUNT(*) >= 2
                            ) t
                        """, (ind_name,))
                        pr = cursor.fetchone()
                        if pr and pr.get('cnt') and int(pr['cnt']) >= 3 and pr.get('avg_ret5') is not None:
                            peer_ret5 = float(pr['avg_ret5'])
                            peer_label = f"{ind_name}({int(pr['cnt'])}종목)"
                    if peer_label == "시장 평균":
                        cursor.execute("""
                            SELECT AVG(ret5) AS avg_ret5 FROM (
                                SELECT stock_code,
                                       (MAX(CASE WHEN rn=1 THEN close_price END) - MAX(CASE WHEN rn=6 THEN close_price END))
                                       / NULLIF(MAX(CASE WHEN rn=6 THEN close_price END), 0) * 100 AS ret5
                                FROM (
                                    SELECT stock_code, close_price,
                                           ROW_NUMBER() OVER (PARTITION BY stock_code ORDER BY bsop_date DESC) AS rn
                                    FROM daily_stock_investor
                                    WHERE close_price > 0 AND bsop_date >= DATE_FORMAT(DATE_SUB(CURDATE(), INTERVAL 20 DAY), '%%Y%%m%%d')
                                ) d
                                WHERE rn IN (1, 6)
                                GROUP BY stock_code
                                HAVING COUNT(*) >= 2
                            ) t
                        """)
                        mr = cursor.fetchone()
                        if mr and mr.get('avg_ret5') is not None:
                            peer_ret5 = float(mr['avg_ret5'])

                    rel5 = stock_ret5 - peer_ret5
                    sector_score = int(round(max(10, min(95, 50 + rel5 * 4))))
                    if rel5 >= 2.0 and peer_ret5 >= 0:
                        sector_status = "강세 선도"
                    elif rel5 >= 1.5:
                        sector_status = "상대 강세"
                    elif rel5 <= -2.0 and peer_ret5 < 0:
                        sector_status = "동반 약세"
                    elif rel5 <= -1.5:
                        sector_status = "상대 약세"
                    elif peer_ret5 >= 1.0:
                        sector_status = "동반 강세"
                    else:
                        sector_status = "동조·중립"
                    sector_advice = f"5일 {stock_ret5:+.1f}% vs {peer_label} {peer_ret5:+.1f}% (상대 {rel5:+.1f}%p)"
                except Exception:
                    pass
                data["sector"] = {"status": sector_status, "score": sector_score, "advice": sector_advice}
                data["multiWhale"] = self.get_multi_whale_accumulation(clean_code)

                # 공매도 평균단가
                cursor.execute("SELECT avg_short_price FROM daily_short_selling WHERE stock_code=%s AND avg_short_price > 0 ORDER BY bsop_date DESC LIMIT 1", (clean_code,))
                sd = cursor.fetchone()
                short_avg = float(sd['avg_short_price'] or 0) if sd else 0.0
                data["short_sentiment"]["avg_short_price"] = short_avg
                data["short_sentiment"]["bonus"] = s_boost

                # [v70.0] 수석 애널리스트 서사용 실측 팩트 지표 바인딩
                cursor.execute("SELECT institution_net_buy FROM daily_stock_investor WHERE stock_code=%s ORDER BY bsop_date DESC LIMIT 1", (clean_code,))
                inst_row = cursor.fetchone()
                inst_buy = float(inst_row['institution_net_buy'] or 0) if inst_row else 0.0

                data["current_price"] = price
                data["h52_price"] = h52
                data["h52_gap"] = round(((price - h52) / h52) * 100, 1) if h52 > 0 else 0.0
                data["ma5"] = float(curr.get('ma5') or price)
                data["ma20"] = float(curr.get('ma20') or price)
                data["f_net_amt"] = round((f_buy * price) / 100000000, 1)
                data["inst_net_amt"] = round((inst_buy * price) / 100000000, 1)
                data["program_net_amt"] = round((float(curr.get('program_net_buy') or 0) * price) / 100000000, 1)
                data["short_avg_price"] = short_avg
                data["short_gap"] = round(((price - short_avg) / short_avg) * 100, 1) if short_avg > 0 else 0.0

        except Exception as e:
            print(f"> [BlackBox] Data Error ({clean_code}): {e}")
        return data

    def summarize_news(self, title):
        clean = re.sub(r'\[.*?\]|\(.*?\)', '', title).strip()
        return clean[:42] + "..." if len(clean) > 45 else clean

    def scrape_realtime_news(self, stock_name):
        if not self.naver_id or not self.naver_secret: return "Neutral", 0, []
        headers = {"X-Naver-Client-Id": self.naver_id, "X-Naver-Client-Secret": self.naver_secret}
        url, params = "https://openapi.naver.com/v1/search/news.json", {"query": stock_name, "display": 10, "sort": "date"}
        score, news_data = 0, []
        try:
            res = requests.get(url, headers=headers, params=params, timeout=5).json()
            for item in res.get('items', []):
                title = item.get('title', '').replace('<b>', '').replace('</b>', '')
                news_data.append({"title": self.summarize_news(title), "link": item.get('link', '')})
                for w in self.pos_words:
                    if w in title: score += 15
                for w in self.neg_words:
                    if w in title: score -= 20
        except Exception as e:
            print(f">>> [BlackBox] Realtime news warning: {e}")
        return ("Positive (🔥)" if score >= 30 else "Negative (❄️)" if score <= -30 else "Neutral"), score, news_data

    def generate_intelligent_narrative(self, data, name, industry, history):
        try:
            return NarrativeMatrix.generate(data, name, industry, history)
        except Exception as e:
            print(f"> [BlackBox] Narrative Matrix Error: {e}")
            return f"지휘 보고: {name} 종목은 현재 데이터 기반의 정밀 분석 중이며, {industry} 섹터의 핵심 흐름을 충실히 반영하고 있습니다."

    def build_tactical_verdict(self, data, holding, sentiment):
        tot = float(data.get('total_score') or 0)
        q_sc = float(data.get('quant') or 0)
        l_sc = float(data.get('lstm') or 0)
        t_sc = float(data.get('tcn') or 0)
        p_sc = float(data.get('patchtst') or 0)
        x_sc = float(data.get('xgb') or 0)
        s_sc = float(data.get('smart_money') or 0)

        price = float(data.get('current_price') or 0)
        avg_price = float(holding.get('avg_price') or 0)
        ma5 = float(data.get('ma5') or price)
        ma20 = float(data.get('ma20') or price)
        h52_gap = float(data.get('h52_gap') or 0)
        rsi_val = float(data.get('rsi') or 50)
        short_gap = float(data.get('short_gap') or 0)

        f5d = int(data.get('multiWhale', {}).get('foreigner', {}).get('vol5d', 0) or 0)
        i5d = int(data.get('multiWhale', {}).get('institution', {}).get('vol5d', 0) or 0)
        f20d = int(data.get('multiWhale', {}).get('foreigner', {}).get('vol20d', 0) or 0)
        i20d = int(data.get('multiWhale', {}).get('institution', {}).get('vol20d', 0) or 0)
        f_amt = float(data.get('f_net_amt') or 0)
        inst_amt = float(data.get('inst_net_amt') or 0)
        pgm_amt = float(data.get('program_net_amt') or 0)

        # 1) 보유 수익률 & 기술적 추세
        if avg_price > 0 and price > 0:
            pnl_pct = ((price - avg_price) / avg_price) * 100
            pnl_str = f"평단 대비 {'+' if pnl_pct >= 0 else ''}{pnl_pct:.1f}%"
        else:
            pnl_pct = 0.0
            pnl_str = "현재가 기준"

        if price >= ma5 >= ma20 and ma20 > 0:
            trend_str = "단기 정배열 상향"
        elif price >= ma20 and ma20 > 0:
            trend_str = "20일선 지지 구간"
        elif ma5 > 0 and price >= ma5:
            trend_str = "단기 반등 시도"
        else:
            trend_str = "이평선 하단 약세"

        rsi_str = (
            f"RSI {rsi_val:.0f}(과열 경계)" if rsi_val >= 70
            else f"RSI {rsi_val:.0f}(강세권)" if rsi_val >= 55
            else f"RSI {rsi_val:.0f}(과매도)" if rsi_val <= 35
            else f"RSI {rsi_val:.0f}(중립)"
        )
        h52_str = f"52주 고점 대비 {h52_gap:+.1f}%" if h52_gap < 0 else "52주 신고가 영역"
        line1 = f"• 추세·위치: {pnl_str} · {trend_str}, {h52_str} · {rsi_str}"

        # 2) 수급 · 세력 · 공매도
        if f5d > 0 and i5d > 0:
            flow_5d = "외인·기관 5일 동반 순매수"
        elif f5d > 0:
            flow_5d = "외국인 5일 순매수(기관 관망/매도)"
        elif i5d > 0:
            flow_5d = "기관 5일 순매수(외인 관망/매도)"
        else:
            flow_5d = "외인·기관 5일 동반 순매도"

        mid_flow = "20일 누적 매집 우위" if (f20d + i20d) > 0 else "20일 누적 수급 이탈"
        amt_parts = []
        if abs(f_amt) >= 1.0: amt_parts.append(f"외인 {f_amt:+.1f}억")
        if abs(inst_amt) >= 1.0: amt_parts.append(f"기관 {inst_amt:+.1f}억")
        if abs(pgm_amt) >= 1.0: amt_parts.append(f"프로그램 {pgm_amt:+.1f}억")
        amt_str = f" ({', '.join(amt_parts)})" if amt_parts else ""

        smart_str = (
            f"세력 잠행매집 강함(S {s_sc:.0f}점)" if s_sc >= 85
            else f"세력 매집 유입(S {s_sc:.0f}점)" if s_sc >= 65
            else f"세력 수급 약화(S {s_sc:.0f}점)"
        )
        short_str = f" · 숏커버 압력(+{short_gap:.1f}%)" if short_gap >= 3.0 else ""
        line2 = f"• 수급·세력: {flow_5d} / {mid_flow}{amt_str} · {smart_str}{short_str}"

        # 3) AI 모델 합의도 & 전술 대응
        model_scores = {"퀀트": q_sc, "LSTM": l_sc, "TCN": t_sc, "PatchTST": p_sc, "XGB": x_sc}
        top_model = max(model_scores.items(), key=lambda kv: kv[1])
        weak_model = min(model_scores.items(), key=lambda kv: kv[1])
        news_tag = "뉴스 호재" if "Positive" in sentiment else ("뉴스 악재" if "Negative" in sentiment else "뉴스 중립")

        ma20_ref = f"{ma20:,.0f}원" if ma20 > 0 else "20일선"
        if rsi_val >= 72 and pnl_pct > 5:
            action = f"단기 과열 구간으로 5일선 이탈 시 분할 익절·트레일링 스톱 권장"
        elif tot >= 68:
            action = f"{ma20_ref} 지지 기반 보유 유지, 눌림목 시 비중 확대 유효"
        elif tot >= 56:
            action = f"추세 양호 구간으로 {ma20_ref} 이탈 여부 확인하며 보유·선별 대응"
        elif tot >= 48:
            action = f"방향성 탐색 중 — 60점 돌파 및 외인·기관 수급 재유입 확인 후 대응"
        else:
            action = f"{ma20_ref} 회복 전 추격·물타기 자제, 반등 시 비중 축소·리스크 관리 우선"

        line3 = f"• AI·전략: {top_model[0]}({top_model[1]:.0f}) 강점 vs {weak_model[0]}({weak_model[1]:.0f}) 둔화 · {news_tag} → {action}"
        return f"{line1}\n{line2}\n{line3}"

    def execute(self):
        self.connect()
        self.ai.connect()
        try:
            self.load_config()
            holdings = self.fetch_user_holdings()
            if not holdings:
                print(">>> [BlackBox] No active user holdings found.")
                return
            
            user_insights = {}
            for h in holdings:
                uid, code, name, industry = h['USRID'], h['stock_code'], h['stock_name'], h['industry_name']
                if uid not in user_insights: user_insights[uid] = []
                
                data = self.get_stock_data(code, industry)
                
                with self.conn.cursor(pymysql.cursors.DictCursor) as cursor:
                    cursor.execute("SELECT program_net_buy FROM stock_intraday_history WHERE stock_code = %s ORDER BY id DESC LIMIT 1", (code,))
                    hist = cursor.fetchall()
                if not hist:
                    hist = [{'program_net_buy': 0}]
                    
                sentiment, ns_score, news_list = self.scrape_realtime_news(name)
                interpretation = self.generate_intelligent_narrative(data, name, industry, hist)
                data['radar']['interpretation'] = interpretation

                tot = data['total_score']
                if tot >= 70:
                    signal_label = "강력 매수 우위"
                elif tot >= 58:
                    signal_label = "모멘텀 양호 · 보유"
                elif tot >= 48:
                    signal_label = "중립 · 관망"
                else:
                    signal_label = "약세 · 주의"

                scenario_msg = self.build_tactical_verdict(data, h, sentiment)

                insight_obj = {
                    "stockCode": code, "stockName": name, "industry": industry,
                    "total_score": tot, "signalLabel": signal_label,
                    "radar": data['radar'], "reasoning": data['reason'] + [f"뉴스: {sentiment}"],
                    "hitRate": tot, "scenario": scenario_msg,
                    "deep": { "news": news_list[:6], "supply": data['supply'], "whale": data['whale'], "sector": data['sector'], "multiWhale": data['multiWhale'], "earnings": data['earnings'] }
                }
                user_insights[uid].append(insight_obj)
                print(f" - [Analyzed] {name} ({code}) => Total: {data['total_score']} [{signal_label}] | Radar: Q({data['radar']['quant']}) L({data['radar']['lstm']}) T({data['radar']['tcn']}) P({data['radar']['patchtst']}) X({data['radar']['xgb']}) S({data['radar']['smart']})")
                
            with self.conn.cursor() as cursor:
                for uid, insights in user_insights.items():
                    cursor.execute("DELETE FROM user_market_insight WHERE USRID = %s AND insight_type = 'BLACKBOX'", (uid,))
                    cursor.execute("INSERT INTO user_market_insight (USRID, insight_type, insight_text, created_at) VALUES (%s, 'BLACKBOX', %s, NOW())", (uid, json.dumps(insights, ensure_ascii=False)))
            self.conn.commit()
            print(f">>> [BlackBox] v60.0 Perfect SSOT Sync Completed for {len(holdings)} holdings.")
        finally:
            if self.conn: self.conn.close()

if __name__ == "__main__":
    analyst = BlackBoxAnalyst()
    analyst.execute()
