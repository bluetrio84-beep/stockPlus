import os
import sys
import time
import pymysql
import requests
from historical_dump import APP_KEY, APP_SECRET, API_URL, DB_CONFIG

# 2026-06-29 ~ 2026-12-24 (stock_intraday_history 180일 구간과 1:1 매칭되는 ~120거래일 확보)
# 각 호출당 30거래일 반환 -> 4~5개 앵커 일자로 전 구간 빈틈없이 커버
ANCHOR_DATES = ["20261224", "20261112", "20260929", "20260814"]
MIN_DATE = "20260629"
DONE_FILE = "/app/.investor_backfill_done_v1.txt"
SLEEP_SEC = 0.16  # 약 6 req/s (KIS 실전 TPS 여유 보호)


def get_access_token():
    url = f"{API_URL}/oauth2/tokenP"
    body = {"grant_type": "client_credentials", "appkey": APP_KEY, "appsecret": APP_SECRET}
    r = requests.post(url, json=body, timeout=15).json()
    return r.get("access_token")


def get_target_codes():
    conn = pymysql.connect(**DB_CONFIG)
    try:
        with conn.cursor() as cur:
            cur.execute("""
                SELECT stock_code FROM (
                    SELECT DISTINCT stock_code COLLATE utf8mb4_unicode_ci AS stock_code
                    FROM stock_intraday_history
                    WHERE captured_at >= DATE_SUB(CURDATE(), INTERVAL 30 DAY)
                    UNION
                    SELECT DISTINCT stock_code COLLATE utf8mb4_unicode_ci AS stock_code
                    FROM watchlist
                ) u ORDER BY stock_code
            """)
            return [row[0] for row in cur.fetchall()]
    finally:
        conn.close()


def load_done_codes():
    if not os.path.exists(DONE_FILE):
        return set()
    with open(DONE_FILE, "r") as f:
        return {line.strip() for line in f if line.strip()}


def mark_done(codes):
    with open(DONE_FILE, "a") as f:
        for c in codes:
            f.write(f"{c}\n")


def safe_int(v):
    try:
        return int(str(v).replace(",", "").strip()) if v not in (None, "") else 0
    except Exception:
        return 0


def safe_float(v):
    try:
        return float(str(v).replace(",", "").strip()) if v not in (None, "") else 0.0
    except Exception:
        return 0.0


def fetch_stock_page(session, token, code, end_date):
    url = f"{API_URL}/uapi/domestic-stock/v1/quotations/investor-trade-by-stock-daily"
    headers = {
        "Content-Type": "application/json",
        "authorization": f"Bearer {token}",
        "appkey": APP_KEY,
        "appsecret": APP_SECRET,
        "tr_id": "FHPTJ04160001",
        "custtype": "P",
    }
    params = {
        "FID_COND_MRKT_DIV_CODE": "J",
        "FID_INPUT_ISCD": code,
        "FID_INPUT_DATE_1": end_date,
        "FID_ORG_ADJ_PRC": "",
        "FID_ETC_CLS_CODE": "",
    }
    for attempt in range(3):
        try:
            resp = session.get(url, headers=headers, params=params, timeout=12)
            data = resp.json()
            msg_cd = data.get("msg_cd", "")
            if msg_cd == "EGW00201":  # 초당 거래건수 초과
                time.sleep(0.8 * (attempt + 1))
                continue
            if msg_cd in ("EGW00123", "EGW00121"):  # 토큰 만료
                return None, "TOKEN_EXPIRED"
            out2 = data.get("output2") or []
            rows = []
            for d in out2:
                dt = d.get("stck_bsop_date", "")
                if len(dt) != 8 or dt < MIN_DATE:
                    continue
                close_p = safe_float(d.get("stck_clpr"))
                vol = safe_int(d.get("acml_vol"))
                if close_p <= 0 or vol <= 0:
                    continue
                rows.append((
                    code,
                    dt,
                    close_p,
                    safe_int(d.get("prsn_ntby_qty")),
                    safe_int(d.get("frgn_ntby_qty")),
                    safe_int(d.get("orgn_ntby_qty")),
                    vol,
                ))
            return rows, "OK"
        except Exception as e:
            if attempt == 2:
                return [], f"ERR:{e}"
            time.sleep(0.6)
    return [], "RETRY_EXHAUSTED"


def upsert_batch(rows):
    if not rows:
        return
    conn = pymysql.connect(**DB_CONFIG)
    try:
        with conn.cursor() as cur:
            sql = """
                INSERT INTO daily_stock_investor
                    (stock_code, bsop_date, close_price, individual_net_buy, foreign_net_buy, institution_net_buy, volume, created_at)
                VALUES (%s, %s, %s, %s, %s, %s, %s, NOW())
                ON DUPLICATE KEY UPDATE
                    close_price = VALUES(close_price),
                    individual_net_buy = VALUES(individual_net_buy),
                    foreign_net_buy = VALUES(foreign_net_buy),
                    institution_net_buy = VALUES(institution_net_buy),
                    volume = VALUES(volume),
                    created_at = NOW()
            """
            cur.executemany(sql, rows)
        conn.commit()
    finally:
        conn.close()


def main():
    codes = get_target_codes()
    done = load_done_codes()
    todo = [c for c in codes if c not in done]
    print(f">>> [Backfill FHPTJ04160001] Total={len(codes)} | Done={len(done)} | Todo={len(todo)} | Anchors={ANCHOR_DATES} | min_date={MIN_DATE}")
    if not todo:
        print(">>> Nothing to do!")
        return

    token = get_access_token()
    if not token:
        print(">>> [Error] Failed to obtain KIS token.")
        sys.exit(1)

    session = requests.Session()
    buffer_rows = []
    buffer_codes = []
    total_saved = 0
    t0 = time.time()

    for idx, code in enumerate(todo, 1):
        seen_dates = set()
        stock_rows = []
        for dt in ANCHOR_DATES:
            rows, status = fetch_stock_page(session, token, code, dt)
            if status == "TOKEN_EXPIRED":
                print(">>> Token expired, refreshing...")
                token = get_access_token()
                rows, status = fetch_stock_page(session, token, code, dt)
            if rows:
                for r in rows:
                    if r[1] not in seen_dates:
                        seen_dates.add(r[1])
                        stock_rows.append(r)
            time.sleep(SLEEP_SEC)

        buffer_rows.extend(stock_rows)
        buffer_codes.append(code)

        if idx % 20 == 0 or idx == len(todo):
            upsert_batch(buffer_rows)
            mark_done(buffer_codes)
            total_saved += len(buffer_rows)
            buffer_rows.clear()
            buffer_codes.clear()
            elapsed = time.time() - t0
            rate = idx / max(1.0, elapsed)
            eta_min = (len(todo) - idx) / max(0.01, rate) / 60.0
            print(f">>> [{idx}/{len(todo)}] saved_total={total_saved:,} | elapsed={elapsed/60:.1f}m | ETA={eta_min:.1f}m")

    print(f">>> [Complete] Full-universe investor backfill finished! Total rows upserted={total_saved:,}")


if __name__ == "__main__":
    main()
