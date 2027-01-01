from playwright.sync_api import sync_playwright
import playwright_stealth as ps
import pymysql
import time
import random
from datetime import datetime
import os
import sys
import signal
import pytz
from bs4 import BeautifulSoup
import re
import requests
import subprocess
from ai_engine import AIEngine
from next_leader_engine import NextLeaderEngine

# DB 설정 (Host 모드 기준)
DB_CONFIG = {
    'host': '127.0.0.1', 'port': 3306, 'user': 'lms', 'password': os.getenv('MYSQL_PASSWORD', ''), 'database': 'stockplus', 'charset': 'utf8mb4'
}

BACKEND_API_URL = "http://127.0.0.1:8080/api/dashboard"

class MegaCollector:
    def __init__(self):
        self.tz = pytz.timezone('Asia/Seoul')
        self.user_agent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36"

    def get_db_connection(self):
        try: return pymysql.connect(**DB_CONFIG)
        except: return pymysql.connect(host=os.getenv('DB_HOST', '127.0.0.1'), port=int(os.getenv('DB_PORT', '3306')), user=os.getenv('MYSQL_USER', 'lms'), password=os.getenv('MYSQL_PASSWORD', ''), database=os.getenv('MYSQL_DATABASE', 'stockplus'))

    def log_to_db(self, level, message):
        conn = self.get_db_connection()
        try:
            with conn.cursor() as cursor:
                sql = "INSERT INTO collector_logs (log_level, message, created_at) VALUES (%s, %s, NOW())"
                cursor.execute(sql, (level, message))
            conn.commit()
        except: pass
        finally: conn.close()

    def update_stats(self, count):
        conn = self.get_db_connection()
        try:
            with conn.cursor() as cursor:
                hour_key = datetime.now(self.tz).strftime('%Y-%m-%d %H')
                sql = "INSERT INTO collector_hourly_stats (stat_hour, row_count) VALUES (%s, %s) ON DUPLICATE KEY UPDATE row_count = row_count + %s"
                cursor.execute(sql, (hour_key, count, count))
            conn.commit()
            print(f">>> [Stats Update] Hour: {hour_key}, Added: {count}")
        except Exception as e: print(f">>> [Stats Update Error] {e}")
        finally: conn.close()

    def sync_market_cap(self):
        self.log_to_db("INFO", "[마스터갱신] 전 종목 시가총액/실적 업데이트 시작")
        conn = self.get_db_connection()
        try:
            with conn.cursor(pymysql.cursors.DictCursor) as cursor:
                # [v19.0] 전 종목 대상 업데이트 및 실적 수집
                cursor.execute("SELECT stock_code FROM stock_master")
                stocks = cursor.fetchall()
            
            total = len(stocks)
            print(f">>> [Sync] Updating Market Cap & Financials for {total} stocks...")
            
            for i, s in enumerate(stocks):
                code = s['stock_code']
                try:
                    res = requests.get(f"{BACKEND_API_URL}/stocks/{code}/price?exchangeCode=UN", timeout=5).json()
                    m_cap = int(float(str(res.get('marketCap', '0')).replace(',', '')))
                    ind_name = res.get('industryName', '')
                    h52 = float(res.get('high52w', '0') or 0)
                    l52 = float(res.get('low52w', '0') or 0)
                    
                    if m_cap > 0:
                        with conn.cursor() as cursor:
                            cursor.execute("""
                                UPDATE stock_master
                                SET market_cap = %s,
                                    h52_price = IF(%s > 0, %s, h52_price),
                                    l52_price = IF(%s > 0, %s, l52_price)
                                WHERE stock_code = %s
                            """, (m_cap, h52, h52, l52, l52, code))
                        conn.commit()
                    
                    # [v19.0] 실적 데이터 동기화 API 호출 추가
                    try:
                        requests.get(f"{BACKEND_API_URL.replace('/dashboard', '/admin/intelligence')}/sync-financials/{code}", timeout=10)
                    except: pass
                except: continue
                if (i+1) % 100 == 0: print(f">>> [Sync] Progress: {i+1}/{total}")
                time.sleep(0.1)
            
            self.log_to_db("INFO", f"[마스터갱신] {total}개 종목 시가총액 업데이트 완료")
        finally: conn.close()

    def fetch_market_indices(self):
        indices = []
        try:
            # 국내 지수 (백엔드 연동) - 메인 수집기는 이 작업만 빠르게 수행
            res_k = requests.get(f"{BACKEND_API_URL}/stocks/0001/price?exchangeCode=IDX", timeout=3).json()
            if res_k and res_k.get('currentPrice'):
                indices.append({'name': 'KOSPI', 'val': float(res_k['currentPrice']), 'change': float(res_k['change']), 'rate': float(res_k['changeRate'])})
            res_q = requests.get(f"{BACKEND_API_URL}/stocks/1001/price?exchangeCode=IDX", timeout=3).json()
            if res_q and res_q.get('currentPrice'):
                indices.append({'name': 'KOSDAQ', 'val': float(res_q['currentPrice']), 'change': float(res_q['change']), 'rate': float(res_q['changeRate'])})
        except: pass
        return indices

    def scrape_lists(self, page):
        all_sects, all_themes = [], []
        try:
            page.goto("https://finance.daum.net/domestic/wics", timeout=30000, wait_until="networkidle")
            time.sleep(3) 
            for pg in range(1, 4):
                if pg > 1:
                    try:
                        btn = page.locator(f"xpath=//a[text()='{pg}']")
                        if btn.is_visible(timeout=3000): btn.click(); time.sleep(2)
                        else: break
                    except: break
                rows = page.locator("tr").all()
                for row in rows:
                    try:
                        txt = row.inner_text().split('\n')
                        if len(txt) < 5: txt = row.inner_text().split('\t')
                        if len(txt) >= 7:
                            name = txt[0].strip()
                            if name and name != '업종명':
                                a_tag = row.locator("a").first
                                href = a_tag.get_attribute("href") if a_tag.count() > 0 else ""
                                rate_str = next((p for p in txt if '%' in p), "0.0")
                                rate_m = re.search(r'([-+]?\d*\.?\d+)', rate_str)
                                rate_val = float(rate_m.group(1)) if rate_m else 0.0
                                idx_m = re.search(r'(\d[\d,]*\.?\d*)', txt[1].strip()) if len(txt) > 1 else None
                                idx_val = float(idx_m.group(1).replace(',', '')) if idx_m else 0.0
                                all_sects.append({'name': name, 'rate': rate_val, 'idx': idx_val, 'amt': int(txt[6].replace(',','')), 'link': href})
                    except: continue
        except: pass
        try:
            # [v16.74] 2026.09 네이버 금융 리뉴얼(Next.js) 대응: 단 1회 로드로 전체 260+ 테마 전수 수집
            page.goto("https://stock.naver.com/market/stock/kr/theme/1", timeout=30000, wait_until="networkidle")
            page.wait_for_timeout(2000)
            theme_links = page.locator("a[href*='/theme/']").all()
            for a in theme_links:
                try:
                    href = a.get_attribute("href")
                    txt_lines = [l.strip() for l in a.inner_text().split('\n') if l.strip()]
                    if len(txt_lines) >= 3 and '%' in txt_lines[-1]:
                        t_name = txt_lines[1]
                        rate_m = re.search(r'([-+]?\d*\.?\d+)', txt_lines[-1])
                        t_rate = float(rate_m.group(1)) if rate_m else 0.0
                        all_themes.append({'name': t_name, 'rate': t_rate, 'link': href})
                except: continue
        except Exception as e:
            print(f">>> [Naver Theme Scrape Error] {e}")
        return all_sects, all_themes

    def run_quick_sync(self):
        sects, themes, sc_cnt = [], [], 0
        try:
            with sync_playwright() as p:
                browser = p.chromium.launch(headless=True, args=['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'])
                context = browser.new_context(user_agent=self.user_agent)
                try:
                    page = context.new_page()
                    page.set_default_timeout(15000)
                    sects, themes = self.scrape_lists(page)
                    indices = self.fetch_market_indices() # [v15.1] 원복: 무거운 스크래핑 제외
                    sc_cnt = len(sects) + len(themes) + len(indices)
                    if sc_cnt == 0:
                        raise RuntimeError("퀵싱크 수집 결과 0건 (업종·테마·지수 모두 비어있음)")
                    conn = self.get_db_connection()
                    try:
                        with conn.cursor() as cursor:
                            cursor.execute("""
                                CREATE TABLE IF NOT EXISTS industry_quotes_history (
                                    id BIGINT AUTO_INCREMENT PRIMARY KEY,
                                    industry_name VARCHAR(100) NOT NULL,
                                    index_value DOUBLE DEFAULT 0,
                                    change_rate DOUBLE DEFAULT 0,
                                    trade_amount VARCHAR(64) DEFAULT '',
                                    captured_at DATETIME NOT NULL,
                                    INDEX idx_iqh_name_time (industry_name, captured_at)
                                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
                            """)
                            try:
                                cursor.execute("ALTER TABLE industry_quotes_history ADD COLUMN index_value DOUBLE DEFAULT 0 AFTER industry_name")
                            except Exception:
                                pass
                            for idx in indices: cursor.execute("INSERT INTO market_index_history (index_name, index_value, change_val, change_rate, captured_at) VALUES (%s, %s, %s, %s, NOW())", (idx['name'], idx['val'], idx['change'], idx['rate']))
                            for s in sects:
                                cursor.execute("INSERT INTO industry_quotes (industry_name, change_rate, trade_amount, detail_url, updated_at) VALUES (%s, %s, %s, %s, NOW()) ON DUPLICATE KEY UPDATE change_rate=%s, trade_amount=%s, detail_url=%s, updated_at=NOW()", (s['name'], s['rate'], s['amt'], s['link'], s['rate'], s['amt'], s['link']))
                                cursor.execute("INSERT INTO industry_quotes_history (industry_name, index_value, change_rate, trade_amount, captured_at) VALUES (%s, %s, %s, %s, NOW())", (s['name'], s.get('idx', 0.0), s['rate'], str(s['amt'])))
                            for t in themes: cursor.execute("INSERT INTO market_themes (theme_name, avg_change_rate, updated_at) VALUES (%s, %s, NOW()) ON DUPLICATE KEY UPDATE avg_change_rate=%s, updated_at=NOW()", (t['name'], t['rate'], t['rate']))
                            conn.commit()
                            self.log_to_db("INFO", f"[메가수집] WICS({len(sects)})/테마({len(themes)})/지수({len(indices)}) 반영 완료")
                    finally: conn.close()
                finally: context.close(); browser.close()
        except Exception as e:
            print(f">>> [Quick Sync Error] {e}", flush=True)
            raise
        return sects, themes, sc_cnt

    def run_deep_analysis(self, sects, themes):
        upd_cnt = 0
        chunk_failures = 0
        if sects:
            chunk_size = 20
            for i in range(0, len(sects), chunk_size):
                chunk = sects[i:i + chunk_size]
                try:
                    with sync_playwright() as p:
                        browser = p.chromium.launch(headless=True, args=['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'])
                        context = browser.new_context(user_agent=self.user_agent)
                        try:
                            page = context.new_page()
                            page.set_default_timeout(15000)
                            conn = self.get_db_connection()
                            try:
                                with conn.cursor() as cursor:
                                    for s in chunk:
                                        if not s.get('link'): continue
                                        try:
                                            url = "https://finance.daum.net" + s['link'] if not s['link'].startswith('http') else s['link']
                                            page.goto(url, timeout=15000, wait_until="domcontentloaded")
                                            time.sleep(1.8)
                                            rows = page.locator("tr").all()
                                            stock_items = []
                                            for row in rows:
                                                try:
                                                    parts = [pt.strip() for pt in re.split(r'[\n\t]', row.inner_text()) if pt.strip()]
                                                    # 구성 종목 테이블 행은 [순위(숫자), (선택: 1글자 이니셜 아바타), 종목명, 현재가, 등락률(%), ...] 구조
                                                    # 로고 이미지 대신 텍스트 이니셜(1글자)이 렌더링되는 종목은 parts[1]이 1글자이므로 parts[2]가 실제 종목명
                                                    if len(parts) >= 4 and parts[0].isdigit():
                                                        if len(parts[1]) == 1 and len(parts) >= 5 and not re.match(r'^[\d,.-]+$', parts[2]):
                                                            name = parts[2]
                                                            rate_candidates = parts[3:]
                                                        else:
                                                            name = parts[1]
                                                            rate_candidates = parts[2:]
                                                        rate_str = next((p for p in rate_candidates if '%' in p), "")
                                                        rate_m = re.search(r'([-+]?\d*\.?\d+)', rate_str)
                                                        if name and rate_m and name != '종목명':
                                                            raw_val = float(rate_m.group(1)); sign = "+" if raw_val > 0 else ""
                                                            stock_items.append(f"{name}({sign}{raw_val:.2f}%)")
                                                except: continue
                                                if len(stock_items) >= 5: break
                                            if stock_items:
                                                cursor.execute("UPDATE industry_quotes SET lead_stocks = %s WHERE industry_name = %s", (", ".join(stock_items), s['name']))
                                                upd_cnt += 1
                                        except: continue
                                    conn.commit()
                            finally: conn.close()
                        finally: context.close(); browser.close()
                except Exception as e:
                    chunk_failures += 1
                    print(f">>> [Deep Analysis Sector Chunk Error] {e}", flush=True)
                    continue
        if themes:
            themes_sorted = sorted(themes, key=lambda x: x['rate'], reverse=True)[:100]
            chunk_size = 25
            for i in range(0, len(themes_sorted), chunk_size):
                chunk = themes_sorted[i:i + chunk_size]
                try:
                    with sync_playwright() as p:
                        browser = p.chromium.launch(headless=True, args=['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'])
                        context = browser.new_context(user_agent=self.user_agent)
                        try:
                            page = context.new_page()
                            page.set_default_timeout(15000)
                            conn = self.get_db_connection()
                            try:
                                with conn.cursor() as cursor:
                                    for t in chunk:
                                        if not t.get('link'): continue
                                        try:
                                            detail_url = "https://stock.naver.com" + t['link'] if not t['link'].startswith('http') else t['link']
                                            page.goto(detail_url, timeout=20000, wait_until="networkidle")
                                            page.wait_for_timeout(1500)
                                            trs = page.locator("tr").all()
                                            valid_stocks = []
                                            for tr in trs[1:6]:
                                                parts = [pt.strip() for pt in tr.inner_text().split('\n') if pt.strip()]
                                                if len(parts) >= 2 and parts[1] != '종목명':
                                                    valid_stocks.append(parts[1])
                                                if len(valid_stocks) >= 3: break
                                            valid = ", ".join(valid_stocks)
                                            if valid:
                                                cursor.execute("UPDATE market_themes SET lead_stocks = %s WHERE theme_name = %s", (valid, t['name']))
                                                upd_cnt += 1
                                        except: continue
                                    conn.commit()
                            finally: conn.close()
                        finally: context.close(); browser.close()
                except Exception as e:
                    chunk_failures += 1
                    print(f">>> [Deep Analysis Theme Chunk Error] {e}", flush=True)
                    continue
        if chunk_failures > 0:
            raise RuntimeError(f"심층분석 청크 실패 ({chunk_failures}건, 반영 {upd_cnt}건)")
        self.log_to_db("INFO", f"[메가수집] (테마/업종)주도주 전수 갱신 완료")
        return upd_cnt

class DaumTraderScraper:
    def __init__(self):
        self.user_agent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Safari/537.36"
        self.tz = pytz.timezone('Asia/Seoul')

    def get_db_connection(self):
        try: return pymysql.connect(**DB_CONFIG)
        except: return pymysql.connect(host=os.getenv('DB_HOST', '127.0.0.1'), port=int(os.getenv('DB_PORT', '3306')), user=os.getenv('MYSQL_USER', 'lms'), password=os.getenv('MYSQL_PASSWORD', ''), database=os.getenv('MYSQL_DATABASE', 'stockplus'))

    def fetch_price_and_volume(self, code):
        try:
            res = requests.get(f"{BACKEND_API_URL}/stocks/{code}/price?exchangeCode=UN", timeout=3).json()
            def safe_int(val):
                try: return int(float(str(val).replace(',', '')))
                except: return 0
            return {'price': safe_int(res.get('currentPrice')), 'volume': safe_int(res.get('volume'))}
        except: return {'price': 0, 'volume': 0}

    def scrape_daum_trader(self, page, code):
        url = f"https://m.finance.daum.net/quotes/A{code}/influential_investors/trader"
        try:
            page.goto(url, timeout=15000, wait_until="commit") 
            time.sleep(1.5); soup = BeautifulSoup(page.content(), 'html.parser')
            pv = self.fetch_price_and_volume(code)
            if pv['price'] == 0: return None
            f_sell, f_buy = 0, 0
            tables = soup.select("table")
            for t in tables:
                txt = t.get_text()
                if "매도상위" in txt or "매수상위" in txt:
                    for r in t.select("tr"):
                        if "외국계" in r.get_text() and "합" in r.get_text():
                            f_m = re.search(r'([0-9,]{2,})', r.get_text())
                            if f_m:
                                val = int(f_m.group(1).replace(',', ''))
                                if "매도" in txt: f_sell = val
                                else: f_buy = val
            lines = [l.strip() for l in soup.get_text(separator='\n').split('\n') if l.strip()]
            s_i, b_i = -1, -1
            for i, l in enumerate(lines):
                if "매도상위" in l: s_i = i
                if "매수상위" in l: b_i = i
            if s_i == -1 or b_i == -1: return None
            def get_top_5(target_lines, f_total):
                names, values = [], []
                for line in target_lines:
                    v = line.replace(',', '').strip()
                    if v.isdigit(): values.append(v)
                    elif re.match(r'^[가-힣A-Za-z]{2,}', line) and "상위" not in line: names.append(line)
                return [f"{n}({v})" for n, v in zip(names, values)][:5] + [str(f_total)]
            brokers = f"매도: {','.join(get_top_5(lines[s_i:b_i], f_sell))} / 매수: {','.join(get_top_5(lines[b_i:], f_buy))}"
            return {'f_net': f_buy - f_sell, 'brokers': brokers, 'price': pv['price'], 'volume': pv['volume']}
        except: return None

    def run_relay_cycle(self, mega):
        conn = self.get_db_connection()
        total_sc_cnt = 0
        try:
            with conn.cursor(pymysql.cursors.DictCursor) as cursor:
                cursor.execute("SELECT DISTINCT stock_code FROM watchlist")
                queue = cursor.fetchall()
            if not queue: return 0
            chunk_size = 25
            for i in range(0, len(queue), chunk_size):
                chunk = queue[i:i + chunk_size]
                try:
                    with sync_playwright() as p:
                        browser = p.chromium.launch(headless=True, args=['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'])
                        context = browser.new_context(user_agent=self.user_agent)
                        try:
                            page = context.new_page()
                            page.set_default_timeout(15000)
                            for item in chunk:
                                try:
                                    if page.is_closed(): break 
                                    res = self.scrape_daum_trader(page, item['stock_code'])
                                    # [v59.5] 레거시 stock_supply_demand INSERT 제거 (v54.4부터 TraderRelay 비활성)
                                    if res:
                                        total_sc_cnt += 1
                                except: continue
                                time.sleep(random.uniform(0.3, 0.7))
                        finally: context.close(); browser.close()
                except: continue
            mega.log_to_db("INFO", f"[거래원수집] 실시간 종목수급 {total_sc_cnt}건 완료")
        finally: conn.close()
        return total_sc_cnt

def run_subtask(cmd, timeout_sec=180, label="Subtask", mega=None):
    """서브프로세스를 독립 프로세스 그룹으로 실행하고 타임아웃 시 하위 Playwright 프로세스까지 강제 정리."""
    proc = subprocess.Popen(cmd, start_new_session=True)
    try:
        ret = proc.wait(timeout=timeout_sec)
        return ret == 0
    except subprocess.TimeoutExpired:
        msg = f"[타임아웃복구] {label} ({timeout_sec}s 초과) 강제 종료 및 스케줄러 정상화"
        print(f">>> {msg}", flush=True)
        if mega:
            mega.log_to_db("WARN", msg)
        try:
            os.killpg(os.getpgid(proc.pid), signal.SIGKILL)
        except Exception:
            try:
                proc.kill()
            except Exception:
                pass
        try:
            proc.wait(timeout=5)
        except Exception:
            pass
        return False

def run_realtime_cycle():
    """단일 통합 수집 사이클을 독립 프로세스에서 실행 (Playwright 행/메모리 누수 원천 격리)."""
    mega = MegaCollector()
    trader = DaumTraderScraper()
    engine = AIEngine()
    start_time = datetime.now()
    total_collected = 0
    sects, themes = [], []
    quick_ok = False
    deep_ok = False
    analyze_ok = False
    try:
        sects, themes, q_cnt = mega.run_quick_sync()
        total_collected += (q_cnt if q_cnt else 0)
        quick_ok = True
    except Exception as e:
        print(f">>> [Quick Sync Error] {e}", flush=True)
        mega.log_to_db("ERROR", f"[수집오류] 퀵싱크 실패: {e}")
    # [v54.4] Daum 모바일 거래원 크롤러(stock_supply_demand)는 2026-10-26 이후 미사용/0건 상태로 비활성화
    # try:
    #     t_cnt = trader.run_relay_cycle(mega)
    #     total_collected += (t_cnt if t_cnt else 0)
    # except Exception as e:
    #     print(f">>> [Relay Cycle Error] {e}", flush=True)
    try:
        d_cnt = mega.run_deep_analysis(sects, themes)
        total_collected += (d_cnt if d_cnt else 0)
        deep_ok = True
    except Exception as e:
        print(f">>> [Deep Analysis Error] {e}", flush=True)
        mega.log_to_db("ERROR", f"[수집오류] 심층분석 실패: {e}")
    try:
        duration = (datetime.now() - start_time).seconds
        mega.update_stats(total_collected)
        if quick_ok and deep_ok and total_collected > 0:
            mega.log_to_db("INFO", f"[수집완료] {total_collected}건 처리 완료 ({duration}초 소요)")
            updated_industries = [s['name'] for s in (sects or []) if s.get('name')]
            if not updated_industries:
                mega.log_to_db("WARN", "[업종수집0건] 이번 회차 갱신된 업종이 없어 업종 신호 발행을 생략합니다")
            pred_cnt = engine.analyze_market(updated_industries=updated_industries)
            if not pred_cnt or pred_cnt <= 0:
                raise RuntimeError("AI 분석 저장 건수 0건")
            analyze_ok = True
        else:
            mega.log_to_db("WARN", f"[수집부분실패] quick={quick_ok}, deep={deep_ok}, {total_collected}건 ({duration}초 소요) - 시장분석 생략")
    except Exception as e:
        print(f">>> [Post Cycle Error] {e}", flush=True)
        mega.log_to_db("ERROR", f"[분석오류] 후처리/시장분석 실패: {e}")
    if not (quick_ok and deep_ok and total_collected > 0 and analyze_ok):
        sys.exit(1)

def main():
    mega = MegaCollector()
    next_engine = NextLeaderEngine() 
    last_sync_date = ""
    last_next_leader_date = ""
    last_next_leader_open_date = ""
    last_next_leader_mid_date = ""
    last_next_leader_close_date = "" 
    last_weekly_retrain_key = ""
    last_weekly_opt_key = ""
    last_magazine_date = ""
    next_magazine_attempt = 0.0
    last_snapshot_date = "" 
    last_re_tx_hour = -1
    last_reb_date = ""
    last_kb_date = ""
    last_blackbox_ts = 0.0

    def generate_magazine_if_due(schedule_date):
        nonlocal last_magazine_date, next_magazine_attempt
        current = datetime.now(mega.tz)
        if (current.strftime('%Y-%m-%d') != schedule_date
                or (current.hour, current.minute) < (8, 25)
                or last_magazine_date == schedule_date
                or time.monotonic() < next_magazine_attempt):
            return

        mega.log_to_db("INFO", f"[리포트] 데일리 매거진 발행 확인 (실제 {current:%H:%M:%S})")
        success = run_subtask(
            ["python3", "daily_magazine_generator.py", "--date", schedule_date, "--if-missing"],
            timeout_sec=300, label="데일리매거진", mega=mega,
        )
        if success:
            last_magazine_date = schedule_date
            mega.log_to_db("INFO", "[리포트] 데일리 매거진 발행 확인 완료")
        else:
            next_magazine_attempt = time.monotonic() + 600
            mega.log_to_db("WARN", "[리포트] 데일리 매거진 생성 실패. 10분 후 재시도 가능")

    def already_logged_today(keyword, date_str):
        try:
            c = mega.get_db_connection()
            try:
                with c.cursor() as cur:
                    cur.execute(
                        "SELECT COUNT(*) FROM collector_logs WHERE DATE(created_at) = %s AND message LIKE %s",
                        (date_str, f"%{keyword}%")
                    )
                    return cur.fetchone()[0] > 0
            finally:
                c.close()
        except Exception:
            return False
    
    while True:
        try:
            now = datetime.now(mega.tz)
            now_str = now.strftime('%Y-%m-%d')
            now_hour, now_min, now_weekday = now.hour, now.minute, now.weekday()

            # [v18.4] 실시간 정책 조회 (주말/공휴일 가동 여부)
            policy = {'weekend': 'N', 'holiday': 'Y'}
            conn = mega.get_db_connection()
            try:
                with conn.cursor(pymysql.cursors.DictCursor) as cursor:
                    cursor.execute("SELECT collect_on_weekend, collect_on_holiday FROM collector_config WHERE id = 1")
                    res = cursor.fetchone()
                    if res:
                        policy['weekend'] = res['collect_on_weekend']
                        policy['holiday'] = res['collect_on_holiday']
            finally: conn.close()

            # [v60.3 / v60.19] 일요일 주간 가중치 최적화(재학습 전, 누적 T+3 표본 보유 번들 평가) -> 재학습 순서로 실행
            if now_weekday == 6:
                iso_y, iso_w, _ = now.isocalendar()
                week_key = f"{iso_y}-W{iso_w:02d}"
                retrain_marker = f"[주말재학습처리:{week_key}]"
                opt_marker = f"[주말가중치처리:{week_key}]"

                # 1) 일요일 20:30+ 차주 가중치 자동 최적화 (새 모델로 교체하기 전에 기존 번들의 T+3 성적 평가)
                opt_due = ((now_hour, now_min) >= (20, 30)
                           and last_weekly_opt_key != week_key
                           and not already_logged_today(opt_marker, now_str))
                if opt_due:
                    mega.log_to_db("INFO", "[지능가동] 주말 AI 가중치 자동 최적화 시작 (재학습 전 기존 번들 T+3 평가)")
                    opt_res = next_engine.optimize_weights()
                    if opt_res == 'UPDATED':
                        mega.log_to_db("INFO", f"[지능완료] {opt_marker} 주말 AI 가중치 자동 최적화 반영 성공")
                    elif opt_res == 'KEPT':
                        mega.log_to_db("INFO", f"[지능유지] {opt_marker} 주말 AI 가중치 표본 부족/IC<=0으로 기존 설정 유지")
                    else:
                        mega.log_to_db("ERROR", f"[지능실패] {opt_marker} 주말 AI 가중치 자동 최적화 실패 — 기존 설정 유지")
                    last_weekly_opt_key = week_key

                # 2) 가중치 최적화 직후 주간 AI 재학습 (주차별 1회, collect_on_weekend 정책 무관)
                retrain_due = ((now_hour, now_min) >= (20, 30)
                               and last_weekly_retrain_key != week_key
                               and not already_logged_today(retrain_marker, now_str))
                if retrain_due:
                    mega.log_to_db("INFO", "[지능진화] 주말 QLTX 4대 AI 앙상블 모델 정기 딥러닝 재학습 시작 (train_model.py)")
                    train_ok = run_subtask(["python3", "train_model.py"], timeout_sec=1800, label="AI모델재학습", mega=mega)
                    if not train_ok:
                        mega.log_to_db("ERROR", f"[지능진화실패] {retrain_marker} train_model.py 실패 또는 타임아웃 — 기존 운영 모델 유지")
                    else:
                        reloaded = next_engine.reload_models_if_updated(force=True)
                        if reloaded:
                            mega.log_to_db("INFO", f"[지능진화] {retrain_marker} 주말 QLTX 4대 AI 앙상블 모델 재학습 완료 및 메모리 핫리로드 성공")
                        else:
                            mega.log_to_db("ERROR", f"[지능진화실패] {retrain_marker} 재학습 종료 후 모델 핫리로드 실패 — 로그/스테이징 확인 필요")
                    last_weekly_retrain_key = week_key

            # [v18.3] 주말(토:5, 일:6) 완전 정지 로직
            if now_weekday >= 5 and policy['weekend'] == 'N':
                # [v16.1] 일요일 21:10 유튜브 프리미엄 수집 (월요일 장 대비)
                if now_weekday == 6 and now_hour == 21 and 10 <= now_min <= 15:
                    mega.log_to_db("INFO", "[유튜브] 월요일 장 개시 전 주말 분석 영상 수집 시작")
                    run_subtask(["python3", "youtube_engine.py"], timeout_sec=240, label="주말유튜브수집", mega=mega)
                    time.sleep(360)

                if now_min == 0: print(f">>> [Weekend] 주말 휴식 중... (Policy: {policy['weekend']})")
                time.sleep(60); continue

            # [v54.5] 부동산 시장 데이터 정기 수집 (공휴일 무관 + 재시작 시 DB 중복 방지)
            # (1) 한국부동산원(REB) 주간/월간 동향: 매주 목요일 15:00+ (일 1회)
            if now_weekday == 3 and now_hour >= 15 and last_reb_date != now_str:
                if already_logged_today("한국부동산원(REB) 주간", now_str):
                    last_reb_date = now_str
                else:
                    try:
                        mega.log_to_db("INFO", "[부동산] 한국부동산원(REB) 주간·월간 동향 정기 수집 (목요일 15시+, 공휴일 무관)")
                        run_subtask(["python3", "real_estate_collector.py"], timeout_sec=180, label="한국부동산원(REB)수집", mega=mega)
                        last_reb_date = now_str
                    except Exception as e:
                        mega.log_to_db("ERROR", f"[한국부동산원 수집 오류] {e}")

            # (2) KB부동산 주간/월간 동향: 매주 금요일 10:00+ (일 1회)
            if now_weekday == 4 and now_hour >= 10 and last_kb_date != now_str:
                if already_logged_today("KB부동산 주간", now_str):
                    last_kb_date = now_str
                else:
                    try:
                        mega.log_to_db("INFO", "[부동산] KB부동산 주간·월간 동향 정기 수집 (금요일 10시+, 공휴일 무관)")
                        run_subtask(["python3", "real_estate_collector.py"], timeout_sec=180, label="KB부동산수집", mega=mega)
                        last_kb_date = now_str
                    except Exception as e:
                        mega.log_to_db("ERROR", f"[KB부동산 수집 오류] {e}")

            # 2. 공휴일 체크 (설정이 'N'이면 주식 수집 정지)
            is_holiday = False
            conn = mega.get_db_connection()
            try:
                with conn.cursor() as cursor:
                    cursor.execute("SELECT COUNT(*) FROM market_holidays WHERE holiday_date = %s", (now_str,))
                    is_holiday = cursor.fetchone()[0] > 0
            finally: conn.close()

            if is_holiday and policy['holiday'] == 'N':
                if now_min == 0: print(f">>> [Holiday] 공휴일({now_str}) 휴식 중... (Policy: {policy['holiday']})")
                time.sleep(60); continue

            # [v18.1] 06:30 로컬 뉴스 수집 (기능 구현 전까지 주석 처리)
            # if now_hour == 6 and 30 <= now_min <= 35 and last_snapshot_date != now_str:
            #     mega.log_to_db("INFO", "[수집시작] 박달동 로컬 호재 뉴스 수집 (06시 30분)")
            #     subprocess.run(["python3", "snapshot_engine.py", "--mode", "local_news"])

            # 3. [23:00] 어제의 잔상 기록 (히트맵) — [v54.4] 미사용 화면 정리로 비활성화
            # if now_hour == 23 and 0 <= now_min <= 5 and last_snapshot_date != now_str:
            #     mega.log_to_db("INFO", "[스냅샷] 히트맵 캡처 시작 (23시)")
            #     run_subtask(["python3", "snapshot_engine.py", "--mode", "heatmap"], timeout_sec=180, label="히트맵스냅샷", mega=mega)
            #     last_snapshot_date = now_str

            def _slot_done(slot_name, date_str):
                c = None
                try:
                    c = mega.get_db_connection()
                    with c.cursor() as cur:
                        cur.execute("""
                            CREATE TABLE IF NOT EXISTS ai_next_leaders_run_log (
                                run_date VARCHAR(10) NOT NULL,
                                slot VARCHAR(20) NOT NULL,
                                saved_count INT DEFAULT 0,
                                status VARCHAR(16) DEFAULT 'SUCCESS',
                                ran_at DATETIME NOT NULL,
                                PRIMARY KEY (run_date, slot)
                            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
                        """)
                        cur.execute("SELECT COUNT(*) FROM ai_next_leaders_run_log WHERE run_date=%s AND slot=%s AND status IN ('SUCCESS', 'EMPTY')", (date_str, slot_name))
                        row = cur.fetchone()
                        return bool(row and row[0] > 0)
                except Exception as le:
                    print(f">>> [RunLog Read Warn] {le}")
                    return False
                finally:
                    try:
                        if c and c.open: c.close()
                    except Exception:
                        pass

            def _mark_slot(slot_name, date_str, saved_cnt):
                c = None
                try:
                    c = mega.get_db_connection()
                    st = 'SUCCESS' if saved_cnt > 0 else 'EMPTY'
                    with c.cursor() as cur:
                        cur.execute("""
                            INSERT INTO ai_next_leaders_run_log (run_date, slot, saved_count, status, ran_at)
                            VALUES (%s, %s, %s, %s, NOW())
                            ON DUPLICATE KEY UPDATE saved_count=VALUES(saved_count), status=VALUES(status), ran_at=NOW()
                        """, (date_str, slot_name, int(saved_cnt), st))
                    c.commit()
                except Exception as le:
                    print(f">>> [RunLog Write Warn] {le}")
                finally:
                    try:
                        if c and c.open: c.close()
                    except Exception:
                        pass

            def _has_completed_batch_in_window(date_str, start_hhmmss, end_hhmmss):
                c = None
                try:
                    c = mega.get_db_connection()
                    with c.cursor() as cur:
                        cur.execute("""
                            SELECT batch_id FROM stock_intraday_batch_log
                            WHERE batch_date = %s AND status = 'COMPLETED'
                              AND total_saved >= 500
                              AND started_at >= CONCAT(%s, ' ', %s)
                              AND started_at < CONCAT(%s, ' ', %s)
                            ORDER BY started_at ASC LIMIT 1
                        """, (date_str, date_str, start_hhmmss, date_str, end_hhmmss))
                        row = cur.fetchone()
                        return row[0] if row else None
                except Exception as be:
                    print(f">>> [BatchLog Read Warn] {be}")
                    return None
                finally:
                    try:
                        if c and c.open: c.close()
                    except Exception:
                        pass

            # 4. [07:00] 오늘의 바닥 탈출 분석 (개장 전, 동일 트랜잭션 로그 커밋)
            if now_hour == 7 and 0 <= now_min <= 10 and last_next_leader_date != now_str and not _slot_done('PRE_0700', now_str):
                try:
                    mega.log_to_db("INFO", "[분석가동] Next Leaders 전수조사 시작 (07:00 개장 전)")
                    saved = next_engine.analyze_next_leaders(slot='PRE_0700')
                    if saved > 0 or _slot_done('PRE_0700', now_str):
                        last_next_leader_date = now_str
                except Exception as e:
                    mega.log_to_db("ERROR", f"[분석실패] {str(e)}")

            # 4-0. [09:40 수집 완료 직후 ~ 11:29] 평일 장 초반 기록용(관측 전용) 스냅샷 — ai_next_leaders 미덮어쓰기 & 가중치 최적화 제외
            if now_weekday < 5 and ((now_hour == 9 and now_min >= 40) or now_hour == 10 or (now_hour == 11 and now_min < 30)) and last_next_leader_open_date != now_str and not _slot_done('OPEN_0940', now_str):
                open_batch_id = _has_completed_batch_in_window(now_str, '09:40:00', '10:10:00')
                if open_batch_id:
                    try:
                        mega.log_to_db("INFO", f"[분석가동] Next Leaders 장 초반 기록용 스냅샷 산출 (batch={open_batch_id} / 실제 {now_hour:02d}:{now_min:02d})")
                        saved = next_engine.analyze_next_leaders(slot='OPEN_0940', target_batch_id=open_batch_id)
                        if saved > 0 or _slot_done('OPEN_0940', now_str):
                            last_next_leader_open_date = now_str
                    except Exception as e:
                        mega.log_to_db("ERROR", f"[장초반분석실패] {str(e)}")

            # 4-1. [11:30 ~ 13:59] 평일 장중 리플레이 스냅샷 산출 (동일 트랜잭션 로그 커밋)
            if now_weekday < 5 and ((now_hour == 11 and now_min >= 30) or (12 <= now_hour <= 13)) and last_next_leader_mid_date != now_str and not _slot_done('MID_1130', now_str):
                try:
                    mega.log_to_db("INFO", f"[분석가동] Next Leaders 장중 스냅샷 산출 (예정 11:30 / 실제 {now_hour:02d}:{now_min:02d})")
                    saved = next_engine.analyze_next_leaders(slot='MID_1130')
                    if saved > 0 or _slot_done('MID_1130', now_str):
                        last_next_leader_mid_date = now_str
                except Exception as e:
                    mega.log_to_db("ERROR", f"[장중분석실패] {str(e)}")

            # 4-2. [14:00 ~ 15:29] 평일 오후장 리플레이 스냅샷 산출 (동일 트랜잭션 로그 커밋)
            if now_weekday < 5 and ((now_hour == 14) or (now_hour == 15 and now_min < 30)) and last_next_leader_close_date != now_str and not _slot_done('AFT_1400', now_str):
                try:
                    mega.log_to_db("INFO", f"[분석가동] Next Leaders 오후장 스냅샷 산출 (예정 14:00 / 실제 {now_hour:02d}:{now_min:02d})")
                    saved = next_engine.analyze_next_leaders(slot='AFT_1400')
                    if saved > 0 or _slot_done('AFT_1400', now_str):
                        last_next_leader_close_date = now_str
                except Exception as e:
                    mega.log_to_db("ERROR", f"[오후장분석실패] {str(e)}")

            # 5. [07:20] 오늘의 유망주 랭킹 리스트 스냅샷 — [v54.4] 미사용 화면 정리로 비활성화
            # if now_hour == 7 and 20 <= now_min <= 25:
            #     if last_next_leader_date == now_str:
            #         mega.log_to_db("INFO", "[스냅샷] Next Leaders 랭킹 리스트 캡처 시작 (07시 20분)")
            #         run_subtask(["python3", "snapshot_engine.py", "--mode", "ranking"], timeout_sec=120, label="랭킹스냅샷", mega=mega)

            # 6. [08:25 이후] 미발행 매거진 생성
            generate_magazine_if_due(now_str)

            # [v16.1] 08:30 유튜브 프리미엄 인텔리전스 수집 (평일/공휴일 공통)
            if now_hour == 8 and 30 <= now_min <= 35:
                mega.log_to_db("INFO", "[유튜브] 개장 전 프리미엄 주식 교육/추천 영상 수집 시작")
                run_subtask(["python3", "youtube_engine.py"], timeout_sec=240, label="유튜브수집", mega=mega)
                time.sleep(360) # 중복 실행 방지

            # 7. [20:30] 시총 갱신
            if now_hour == 20 and now_min == 30 and last_sync_date != now_str:
                mega.sync_market_cap()
                last_sync_date = now_str

            # 8. 실시간 수집 (정책에 따라 가동: 08:00 ~ 20:10 KRX 애프터마켓 및 야간장 최종 마감 대응)
            is_realtime_market_hours = (8 <= now_hour < 20) or (now_hour == 20 and now_min <= 10)
            if is_realtime_market_hours:
                conn = mega.get_db_connection(); interval = 300
                try:
                    with conn.cursor(pymysql.cursors.DictCursor) as cursor:
                        cursor.execute('SELECT collect_interval FROM collector_config WHERE id = 1')
                        res = cursor.fetchone()
                        if res: interval = int(res['collect_interval'])
                finally: conn.close()

                mega.log_to_db("INFO", f"[수집시작] 통합 수집 사이클 가동 (주기: {interval}s)")
                
                # [v54.5] AI 관제탑 블랙박스 분석 (정규장 09:00 ~ 15:40, 30분 쿨타임 적용)
                is_blackbox_hours = (9 <= now_hour < 15) or (now_hour == 15 and now_min <= 40)
                if is_blackbox_hours and (time.time() - last_blackbox_ts >= 1800):
                    try:
                        mega.log_to_db("INFO", "[지능가동] AI 관제탑 블랙박스 정밀 분석 수행")
                        bb_ok = run_subtask(["python3", "blackbox_analyst.py"], timeout_sec=180, label="블랙박스분석", mega=mega)
                        if bb_ok:
                            mega.log_to_db("INFO", "[지능완료] AI 관제탑 정밀 분석 및 리포트 생성 완료")
                            last_blackbox_ts = time.time()
                        else:
                            mega.log_to_db("ERROR", "[분석오류] 블랙박스 분석 실패 또는 타임아웃 (다음 주기 재시도)")
                    except Exception as e:
                        mega.log_to_db("ERROR", f"[분석오류] {str(e)}")

                # [재발방지] Playwright 크롤링 사이클을 서브프로세스로 격리 실행 (최대 12분 타임아웃)
                rt_ok = run_subtask(["python3", "main.py", "--run-realtime-cycle"], timeout_sec=720, label="통합수집사이클", mega=mega)
                if not rt_ok:
                    mega.log_to_db("ERROR", "[수집실패] 통합 수집 사이클 비정상 종료 또는 타임아웃")
                generate_magazine_if_due(now_str)
                time.sleep(interval)
            else:
                time.sleep(60) 
        except Exception as e:
            mega.log_to_db("ERROR", f"[치명적오류] {str(e)}")
            time.sleep(60)

if __name__ == "__main__":
    if "--run-realtime-cycle" in sys.argv:
        run_realtime_cycle()
    else:
        main()
