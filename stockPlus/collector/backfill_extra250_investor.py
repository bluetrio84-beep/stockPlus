import sys
import time
import pymysql
import requests
from historical_dump import DB_CONFIG
from backfill_investor_history import (
    ANCHOR_DATES,
    MIN_DATE,
    SLEEP_SEC,
    get_access_token,
    fetch_stock_page,
    upsert_batch,
)


def get_extra_250_codes():
    conn = pymysql.connect(**DB_CONFIG)
    try:
        with conn.cursor() as cur:
            cur.execute("""
                SELECT stock_code, stock_name, market_type, market_cap
                FROM stock_master
                WHERE market_type IN ('KOSPI', 'KOSDAQ')
                  AND stock_name NOT LIKE '%%스팩%%'
                  AND stock_name NOT LIKE '%%리츠%%'
                  AND stock_name NOT LIKE '%%우'
                  AND stock_name NOT LIKE '%%우B'
                  AND stock_name NOT LIKE '%%우(전환)'
                  AND stock_code REGEXP '^[0-9]{5}0$'
                  AND market_cap > 0
                  AND NOT EXISTS (
                      SELECT 1 FROM daily_stock_investor d
                      WHERE d.stock_code COLLATE utf8mb4_unicode_ci = stock_master.stock_code COLLATE utf8mb4_unicode_ci
                  )
                  AND NOT EXISTS (
                      SELECT 1 FROM stock_intraday_history h
                      WHERE h.captured_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)
                        AND h.stock_code COLLATE utf8mb4_unicode_ci = stock_master.stock_code COLLATE utf8mb4_unicode_ci
                  )
                ORDER BY market_cap DESC
                LIMIT 250
            """)
            return cur.fetchall()
    finally:
        conn.close()


def main():
    targets = get_extra_250_codes()
    print(f">>> [Backfill Extra 250] Found={len(targets)} | Anchors={ANCHOR_DATES} | min_date={MIN_DATE}")
    if not targets:
        print(">>> Nothing to do!")
        return

    token = get_access_token()
    if not token:
        print(">>> [Error] Failed to obtain KIS token.")
        sys.exit(1)

    session = requests.Session()
    buffer_rows = []
    total_saved = 0
    active_stocks = 0
    skipped_stocks = 0
    t0 = time.time()

    for idx, (code, name, mkt, cap) in enumerate(targets, 1):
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

        if stock_rows:
            active_stocks += 1
            buffer_rows.extend(stock_rows)
        else:
            skipped_stocks += 1

        if idx % 20 == 0 or idx == len(targets):
            if buffer_rows:
                upsert_batch(buffer_rows)
                total_saved += len(buffer_rows)
                buffer_rows.clear()
            elapsed = time.time() - t0
            rate = idx / max(1.0, elapsed)
            eta_min = (len(targets) - idx) / max(0.01, rate) / 60.0
            print(f">>> [{idx}/{len(targets)}] active={active_stocks} skipped={skipped_stocks} saved_total={total_saved:,} | elapsed={elapsed/60:.1f}m | ETA={eta_min:.1f}m", flush=True)

    print(f">>> [Complete] Extra 250 backfill done! active={active_stocks} skipped(halted/delisted)={skipped_stocks} total_rows={total_saved:,}", flush=True)


if __name__ == "__main__":
    main()
