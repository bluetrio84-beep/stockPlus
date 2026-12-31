import argparse
import html
import json
import os
import re
import sys
import time
from datetime import datetime, timedelta
import pymysql
import pytz
import requests

DB_CONFIG = {
    "host": "127.0.0.1",
    "port": 3306,
    "user": "lms",
    "password": os.getenv('MYSQL_PASSWORD', ''),
    "database": "stockplus",
    "charset": "utf8mb4",
}

KST = pytz.timezone("Asia/Seoul")

RESEARCH_CATEGORIES = [
    ("market", "시황정보"),
    ("invest", "투자정보"),
    ("company", "종목분석"),
    ("industry", "산업분석"),
    ("economy", "경제분석"),
    ("debenture", "채권분석"),
]

HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
    "Referer": "https://stock.naver.com/research/daily",
}


def get_db_connection():
    return pymysql.connect(**DB_CONFIG)


def ensure_table(conn):
    with conn.cursor() as cursor:
        cursor.execute(
            """
            CREATE TABLE IF NOT EXISTS daily_report_magazine (
              report_date DATE NOT NULL PRIMARY KEY,
              title VARCHAR(255) NOT NULL,
              report_count INT NOT NULL DEFAULT 0,
              summary_json LONGTEXT,
              rendered_html LONGTEXT,
              status VARCHAR(24) NOT NULL DEFAULT 'READY',
              created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
              updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
            """
        )
    conn.commit()


def clean_html_text(raw_html: str, max_len: int = 900) -> str:
    if not raw_html:
        return ""
    text = re.sub(r"<br\s*/?>", "\n", raw_html, flags=re.IGNORECASE)
    text = re.sub(r"</(p|div|li|tr|h[1-6])>", "\n", text, flags=re.IGNORECASE)
    text = re.sub(r"<[^>]+>", " ", text)
    text = html.unescape(text)
    lines = [re.sub(r"\s+", " ", line).strip() for line in text.splitlines()]
    cleaned = "\n".join([l for l in lines if l and l != "&nbsp;"])
    if len(cleaned) > max_len:
        cleaned = cleaned[:max_len].rstrip() + "..."
    return cleaned


def fetch_naver_researches(target_date_str: str):
    """네이버 증권 리서치 v2 API에서 6개 카테고리 최신 리포트 수집 (~70~80건 상한)"""
    target_dt = datetime.strptime(target_date_str, "%Y-%m-%d").date()
    prev_dt_1 = (target_dt - timedelta(days=1)).strftime("%Y-%m-%d")
    prev_dt_3 = (target_dt - timedelta(days=3)).strftime("%Y-%m-%d")

    all_by_cat = {}
    for cat_key, cat_label in RESEARCH_CATEGORIES:
        cat_items = []
        for page_idx in (0, 20):
            try:
                url = f"https://stock.naver.com/api/stockSecurity/researches/v2/{cat_key}?index={page_idx}&size=20"
                res = requests.get(url, headers=HEADERS, timeout=12)
                if res.status_code != 200:
                    break
                items = res.json().get("items", [])
                if not items:
                    break
                for it in items:
                    wdate = (it.get("writeDate") or "")[:10]
                    if wdate < prev_dt_3 or wdate > target_date_str:
                        continue
                    cat_items.append({
                        "category": cat_label,
                        "catKey": cat_key,
                        "nid": it.get("nid"),
                        "title": (it.get("title") or "").strip(),
                        "broker": (it.get("brokerName") or "").strip(),
                        "writeDate": wdate,
                        "itemName": (it.get("itemName") or "").strip(),
                        "goalPrice": it.get("goalPrice"),
                        "opinionText": (it.get("opinionText") or "").strip(),
                        "opinionType": (it.get("opinionType") or "").strip(),
                        "content": clean_html_text(it.get("content") or "", max_len=850),
                    })
            except Exception:
                break
        all_by_cat[cat_key] = cat_items

    # 당일 리포트가 충분하면 당일+전일 위주, 주말/이른 아침이면 최근 3일 내 최신 75건으로 정제
    today_only_count = sum(1 for lst in all_by_cat.values() for x in lst if x["writeDate"] == target_date_str)
    selected_by_cat = {}
    total_count = 0
    per_cat_limit = {"market": 12, "invest": 14, "company": 22, "industry": 14, "economy": 10, "debenture": 8}

    for cat_key, _ in RESEARCH_CATEGORIES:
        items = all_by_cat.get(cat_key, [])
        if today_only_count >= 25:
            filtered = [x for x in items if x["writeDate"] in (target_date_str, prev_dt_1)]
        else:
            filtered = items
        filtered.sort(key=lambda x: x["writeDate"], reverse=True)
        capped = filtered[: per_cat_limit.get(cat_key, 12)]
        selected_by_cat[cat_key] = capped
        total_count += len(capped)

    return selected_by_cat, total_count


def fetch_macro_calendar_events(conn, target_date_str: str):
    events = []
    try:
        with conn.cursor(pymysql.cursors.DictCursor) as cursor:
            cursor.execute(
                """
                SELECT DATE_FORMAT(event_date, '%m/%d') AS eventDate,
                       event_time_kst AS timeKst,
                       category,
                       title,
                       impact
                FROM macro_economic_calendar
                WHERE event_date >= %s AND event_date <= DATE_ADD(%s, INTERVAL 21 DAY)
                ORDER BY event_date ASC, impact DESC
                LIMIT 15
                """,
                (target_date_str, target_date_str),
            )
            events = cursor.fetchall()
    except Exception:
        pass
    return events


def fetch_global_metrics():
    """KOSPI/KOSDAQ + 주요 글로벌 지수·국채·환율·원자재·VIX 전일 대비 실시간/종가 수집"""
    hdr = {"User-Agent": "Mozilla/5.0"}
    metrics = []
    for k, yahoo_sym in [("KOSPI", "^KS11"), ("KOSDAQ", "^KQ11")]:
        cp, ratio = "", ""
        try:
            r = requests.get(f"https://m.stock.naver.com/api/index/{k}/basic", headers=hdr, timeout=5)
            if r.status_code == 200:
                d = r.json()
                cp = str(d.get("closePrice", "") or "").strip()
                ratio = str(d.get("fluctuationsRatio", "") or "").strip()
        except Exception:
            pass
        # [v62.2] 08:25 장전에는 basic API의 fluctuationsRatio가 0.00으로 초기화되므로 price(최근 거래일 확정 종가) 우선 보강
        def _is_zero_ratio(val):
            try:
                return val == "" or abs(float(str(val).replace(",", ""))) < 1e-9
            except Exception:
                return True
        if not cp or _is_zero_ratio(ratio):
            try:
                r2 = requests.get(f"https://m.stock.naver.com/api/index/{k}/price?pageSize=5&page=1", headers=hdr, timeout=5)
                if r2.status_code == 200:
                    rows = r2.json() or []
                    picked = next((x for x in rows if x.get("closePrice") and not _is_zero_ratio(x.get("fluctuationsRatio"))), None)
                    if picked is None and rows:
                        picked = rows[0]
                    if picked:
                        cp = str(picked.get("closePrice", "") or "").strip()
                        ratio = str(picked.get("fluctuationsRatio", "") or "").strip()
            except Exception:
                pass
        if not cp or _is_zero_ratio(ratio):
            try:
                ry = requests.get(f"https://query1.finance.yahoo.com/v8/finance/chart/{yahoo_sym}?range=5d&interval=1d", headers=hdr, timeout=6)
                if ry.status_code == 200:
                    closes = [c for c in ry.json()["chart"]["result"][0]["indicators"]["quote"][0]["close"] if c is not None]
                    if len(closes) >= 2 and closes[-2]:
                        pct = (closes[-1] - closes[-2]) / closes[-2] * 100.0
                        cp = f"{closes[-1]:,.2f}"
                        ratio = f"{pct:.2f}"
            except Exception:
                pass
        if cp:
            ratio_clean = ratio if ratio else "0.00"
            sign = "+" if (ratio_clean and not ratio_clean.startswith("-") and not _is_zero_ratio(ratio_clean)) else ""
            metrics.append({"label": k, "value": cp, "change": f"{sign}{ratio_clean}%"})

    yahoo_list = [
        ("다우", "^DJI", False),
        ("S&P500", "^GSPC", False),
        ("나스닥", "^IXIC", False),
        ("필라델피아 반도체지수", "^SOX", False),
        ("유로스톡스50", "^STOXX50E", False),
        ("독일 DAX", "^GDAXI", False),
        ("일본 닛케이", "^N225", False),
        ("중국 상해", "000001.SS", False),
        ("대만 가권", "^TWII", False),
        ("홍콩 항생", "^HSI", False),
        ("미국 10년물", "^TNX", True),
        ("달러인덱스", "DX-Y.NYB", False),
        ("원·달러", "KRW=X", False),
        ("VIX", "^VIX", False),
        ("WTI", "CL=F", False),
        ("브렌트유", "BZ=F", False),
        ("금", "GC=F", False),
        ("비트코인", "BTC-USD", False),
    ]
    for name, sym, is_yield in yahoo_list:
        try:
            r = requests.get(f"https://query1.finance.yahoo.com/v8/finance/chart/{sym}?range=5d&interval=1d", headers=hdr, timeout=6)
            if r.status_code != 200:
                continue
            res = r.json()["chart"]["result"][0]
            meta = res["meta"]
            closes = [c for c in res["indicators"]["quote"][0]["close"] if c is not None]
            price = meta.get("regularMarketPrice") or (closes[-1] if closes else None)
            if price is None:
                continue
            prev = closes[-2] if len(closes) >= 2 and abs(closes[-1] - price) <= max(0.05, abs(price) * 0.0005) else (closes[-1] if closes else price)
            pct = ((price - prev) / prev * 100) if prev else 0.0
            if is_yield:
                val_str = f"{price:.2f}%"
                chg_str = f"{(price - prev):+.2f}%p" if prev else "0.00%p"
            elif name == "원·달러":
                val_str = f"{price:,.1f}원"
                chg_str = f"{pct:+.2f}%"
            elif name in ("WTI", "브렌트유", "금"):
                val_str = f"${price:,.2f}"
                chg_str = f"{pct:+.2f}%"
            elif name == "비트코인":
                val_str = f"${price:,.0f}"
                chg_str = f"{pct:+.2f}%"
            else:
                val_str = f"{price:,.2f}"
                chg_str = f"{pct:+.2f}%"
            metrics.append({"label": name, "value": val_str, "change": chg_str})
        except Exception:
            continue
    return metrics


def fetch_market_snapshot():
    return [f"{m['label']}: {m['value']} ({m['change']})" for m in fetch_global_metrics()]


def call_gemini(prompt: str, models=None, expect_json: bool = False, temperature: float = 0.25) -> str:
    api_keys_raw = os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_keys_raw:
        raise RuntimeError("GEMINI_API_KEY 환경변수가 비어 있습니다.")
    api_keys = [k.strip() for k in api_keys_raw.split(",") if k.strip()]
    if models is None:
        models = ["gemini-flash-lite-latest", "gemini-flash-latest"]

    payload = {
        "contents": [{"parts": [{"text": prompt}]}],
        "generationConfig": {"temperature": temperature},
    }
    if expect_json:
        payload["generationConfig"]["responseMimeType"] = "application/json"

    last_err = None
    for api_key in api_keys:
        for model in models:
            for attempt in range(3):
                url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key}"
                try:
                    res = requests.post(url, json=payload, timeout=90)
                    if res.status_code == 200:
                        data = res.json()
                        cands = data.get("candidates") or []
                        if cands:
                            parts = cands[0].get("content", {}).get("parts", [])
                            if parts and "text" in parts[0]:
                                return parts[0]["text"].strip()
                    elif res.status_code == 429:
                        wait_s = 8 * (attempt + 1)
                        time.sleep(wait_s)
                        last_err = f"429 Rate Limit ({model})"
                        continue
                    else:
                        last_err = f"HTTP {res.status_code}: {res.text[:200]}"
                        break
                except Exception as e:
                    last_err = str(e)
                    time.sleep(3)
    raise RuntimeError(f"Gemini 호출 실패: {last_err}")


def summarize_category_map(cat_label: str, items: list) -> str:
    if not items:
        return f"[{cat_label}] 수집된 리포트 없음."

    lines = []
    for idx, it in enumerate(items, 1):
        extra = ""
        if it.get("itemName"):
            extra = f" | 종목:{it['itemName']} | 의견:{it.get('opinionText') or '-'} | 목표가:{it.get('goalPrice') or '-'}"
        lines.append(
            f"{idx}. [{it['writeDate']}] {it['broker']} - 「{it['title']}」{extra}\n"
            f"   요약: {it['content']}"
        )
    joined = "\n\n".join(lines)

    prompt = f"""다음은 네이버 증권 리서치 [{cat_label}] 카테고리의 최신 증권사 리포트 {len(items)}건입니다.
이 리포트들에서 사실에 근거한 핵심 정보만 빠짐없이 압축 정리해 주세요. (없는 수치나 종목은 절대 지어내지 마세요.)

[추출 항목]
- 핵심 시황/거시/산업 논지 및 구체적 수치(지수, 금리, 환율, 증감률, 예상 밴드 등)
- 언급된 주요 종목, 투자의견(신규 매수/상향 등), 목표주가, 핵심 근거
- 주요 일정(발표일, 실적, 정책 이벤트) 및 리스크 요인
- 반드시 출처(증권사명, 리포트 제목)를 함께 남기세요.

[원문 데이터]
{joined}
"""
    return call_gemini(prompt, models=["gemini-flash-lite-latest", "gemini-flash-latest"], expect_json=False, temperature=0.15)


def synthesize_10_sections(target_date_str: str, total_count: int, cat_digests: dict, market_snapshot: list, calendar_events: list) -> dict:
    dt = datetime.strptime(target_date_str, "%Y-%m-%d")
    mmdd = dt.strftime("%m월 %d일")
    ymd_dot = dt.strftime("%Y.%m.%d")

    digest_text = "\n\n".join([f"=== {k} ===\n{v}" for k, v in cat_digests.items()])
    market_text = ", ".join(market_snapshot) if market_snapshot else "지수 스냅샷 없음(리포트 내 수치 우선 활용)"
    cal_text = "\n".join(
        [f"- {ev['eventDate']} ({ev.get('timeKst') or '종일'}) [{ev['category']}] {ev['title']}" for ev in calendar_events]
    ) or "등록된 캘린더 일정 없음"

    prompt = f"""당신은 한국 증권사 리서치 6개 분야(시황·투자·종목·산업·경제·채권) 리포트 총 {total_count}건을 매일 아침 종합해
독자가 한눈에 시장을 읽을 수 있는 'StockPlus 데일리 리포트 매거진'을 작성하는 수석 애널리스트입니다.

기준일: {target_date_str} ({mmdd})
참고 실시간/마감 지수: {market_text}
참고 거시경제 캘린더:
{cal_text}

[카테고리별 1차 요약 자료]
{digest_text}

위 자료에 실제로 등장하는 팩트·수치·종목·목표가·출처만 사용하여 아래 JSON 스키마에 맞춰 10개 섹션을 작성하세요.
없는 숫자를 추측하거나 지어내지 마세요.

{{
  "title": "[{mmdd} 기준] 국내 증권사 리포트 통합 요약 | 국내·미국 증시·업종·추천주",
  "subtitle": "📈 {ymd_dot} 데일리 증시 리포트 (리서치 {total_count}건 통합 분석)",
  "oneLineSummary": "시장의 핵심 흐름을 관통하는 한 줄 인용문",
  "globalBriefing": {{
    "metrics": [{{"label": "지표명", "value": "수치", "change": "등락"}}],
    "highlights": ["글로벌 시장 핵심 포인트 2~4줄"],
    "commentary": "해설 2~3문장",
    "sources": "참고 증권사·리포트명"
  }},
  "domesticFocus": {{
    "bullets": ["국내 증시 수급, 특징주, 정책/자금 동향 3~5줄"],
    "expectedBands": [{{"broker": "증권사", "band": "예상 밴드"}}],
    "commentary": "해설 2~3문장",
    "sources": "참고 증권사·리포트명"
  }},
  "macroInsight": {{
    "bullets": ["국내외 거시지표, 물가/금리/고용 전망 3~4줄"],
    "commentary": "해설 2~3문장",
    "sources": "참고 증권사·리포트명"
  }},
  "themeSnapshot": {{
    "themes": [{{"name": "테마명", "stocks": "관련주/수치", "summary": "핵심 모멘텀 1문장"}}],
    "commentary": "해설 2~3문장",
    "sources": "참고 증권사·리포트명"
  }},
  "sectorView": {{
    "bullish": ["강세/선호 업종 5~8개"],
    "bearish": ["약세/부진 업종 3~5개"],
    "commentary": "업종 차별화 요약 2~3문장",
    "sources": "참고 증권사·리포트명"
  }},
  "newsTopline": {{
    "items": [{{"headline": "핵심 이슈 제목", "detail": "요약 설명 1~2문장"}}],
    "commentary": "포인트 2문장",
    "sources": "참고 증권사·리포트명"
  }},
  "strategyNote": {{
    "strategies": [{{"title": "전략 키워드", "detail": "구체적 대응 전략 1~2문장"}}],
    "commentary": "전략 요약 2~3문장",
    "sources": "참고 증권사·리포트명"
  }},
  "topPicks": {{
    "rows": [{{"stock": "종목명", "point": "Top Pick / 상향 / 신규 매수", "targetPrice": "목표가", "brokerComment": "증권사명: 핵심 근거 1문장"}}],
    "_rule": "topPicks.rows 배열에는 반드시 서로 다른 10개 종목(10개 객체)을 채우세요. 종목분석 리포트를 우선 사용하고 부족하면 산업/투자 리포트의 핵심 추천·수혜주를 포함해 10개를 맞추세요.",
    "commentary": "추천주 종합 코멘트 2문장",
    "sources": "참고 증권사·리포트명"
  }},
  "keySchedule": {{
    "events": [{{"date": "MM/DD", "event": "주요 경제·실적·정책 일정"}}],
    "commentary": "일정 관전 포인트 2문장",
    "sources": "참고 증권사·캘린더"
  }},
  "riskCheck": {{
    "risks": [{{"category": "리스크 유형", "detail": "구체적 위험 요인 1~2문장"}}],
    "commentary": "리스크 정리 2문장",
    "sources": "참고 증권사·리포트명"
  }},
  "finalConclusion": "전체 시황과 대응 전략을 마무리하는 최종 요약 3~4문장"
}}
"""
    raw = call_gemini(prompt, models=["gemini-flash-latest", "gemini-flash-lite-latest"], expect_json=True, temperature=0.2)
    raw = re.sub(r"^```json\s*|\s*```$", "", raw.strip(), flags=re.IGNORECASE)
    return json.loads(raw)


def esc(text) -> str:
    return html.escape(str(text or ""))


def render_blog_html(data: dict, target_date_str: str, total_count: int) -> str:
    """네이버 블로그 임시저장 호환 라이트 테마 HTML 생성 (StockPlus 고유 디자인)"""
    dt = datetime.strptime(target_date_str, "%Y-%m-%d")
    mmdd = dt.strftime("%m월 %d일")

    def section_box(icon_num: str, title: str, body_html: str, commentary: str = "", sources: str = "") -> str:
        comm_html = (
            f'<p style="margin:10px 0;padding:10px 14px;background:#fffbeb;color:#1c1917;font-size:14px;line-height:1.65;">'
            f'<strong style="color:#9a3412;">💬 해설:</strong> {esc(commentary)}</p>'
            if commentary else ""
        )
        src_html = (
            f'<p style="margin:6px 0 0 0;font-size:12px;color:#64748b;">📍 출처: {esc(sources)}</p>'
            if sources else ""
        )
        return (
            f'<div style="margin:16px 0;padding:4px 0;background:#ffffff;">'
            f'<h3 style="margin:0;font-size:18px;font-weight:900;color:#1c1917;">'
            f'{esc(icon_num)} {esc(title)}</h3>'
            f'<p style="margin:0;line-height:1.2;">&nbsp;</p>'
            f'{body_html}{src_html}{comm_html}'
            f'<p style="margin:0;line-height:1.4;">&nbsp;</p>'
            f'</div>'
        )

    # 1. 글로벌 브리핑
    gb = data.get("globalBriefing") or {}
    gb_metrics = gb.get("metrics") or []
    gb_table = ""
    if gb_metrics:
        rows = "".join(
            f'<tr><td style="padding:7px 10px;border:1px solid #e2e8f0;font-weight:700;">{esc(m.get("label"))}</td>'
            f'<td style="padding:7px 10px;border:1px solid #e2e8f0;">{esc(m.get("value"))}</td>'
            f'<td style="padding:7px 10px;border:1px solid #e2e8f0;">{esc(m.get("change"))}</td></tr>'
            for m in gb_metrics
        )
        gb_table = f'<table style="width:100%;border-collapse:collapse;margin-bottom:10px;font-size:13px;">{rows}</table>'
    gb_list = "".join(f'<li style="margin:4px 0;">{esc(x)}</li>' for x in (gb.get("highlights") or []))
    s1 = section_box("🌐 1.", "글로벌 브리핑", f'{gb_table}<ul style="margin:6px 0 0 18px;padding:0;font-size:14px;line-height:1.65;">{gb_list}</ul>', gb.get("commentary", ""), gb.get("sources", ""))

    # 2. 국내 포커스
    df = data.get("domesticFocus") or {}
    df_list = "".join(f'<li style="margin:4px 0;">{esc(x)}</li>' for x in (df.get("bullets") or []))
    bands = df.get("expectedBands") or []
    band_html = (
        '<p style="margin:8px 0 0 0;font-size:13px;color:#334155;"><strong>예상 밴드:</strong> ' +
        " / ".join([f'{esc(b.get("broker"))} {esc(b.get("band"))}' for b in bands]) + "</p>"
        if bands else ""
    )
    s2 = section_box("📈 2.", "국내 포커스", f'<ul style="margin:0 0 0 18px;padding:0;font-size:14px;line-height:1.65;">{df_list}</ul>{band_html}', df.get("commentary", ""), df.get("sources", ""))

    # 3. 매크로 인사이트
    mi = data.get("macroInsight") or {}
    mi_list = "".join(f'<li style="margin:4px 0;">{esc(x)}</li>' for x in (mi.get("bullets") or []))
    s3 = section_box("📊 3.", "매크로 인사이트", f'<ul style="margin:0 0 0 18px;padding:0;font-size:14px;line-height:1.65;">{mi_list}</ul>', mi.get("commentary", ""), mi.get("sources", ""))

    # 4. 테마 스냅샷
    ts = data.get("themeSnapshot") or {}
    ts_list = "".join(
        f'<li style="margin:6px 0;"><strong>{esc(t.get("name"))}</strong> ({esc(t.get("stocks"))}): {esc(t.get("summary"))}</li>'
        for t in (ts.get("themes") or [])
    )
    s4 = section_box("🔥 4.", "테마 스냅샷", f'<ul style="margin:0 0 0 18px;padding:0;font-size:14px;line-height:1.65;">{ts_list}</ul>', ts.get("commentary", ""), ts.get("sources", ""))

    # 5. 업종 뷰
    sv = data.get("sectorView") or {}
    sv_html = (
        f'<p style="margin:4px 0;font-size:14px;"><strong>🔼 강세 업종:</strong> {esc(", ".join(sv.get("bullish") or []))}</p>'
        f'<p style="margin:4px 0;font-size:14px;"><strong>🔽 약세 업종:</strong> {esc(", ".join(sv.get("bearish") or []))}</p>'
    )
    s5 = section_box("🏭 5.", "업종 뷰", sv_html, sv.get("commentary", ""), sv.get("sources", ""))

    # 6. 뉴스 톱라인
    nt = data.get("newsTopline") or {}
    nt_list = "".join(f'<li style="margin:5px 0;"><strong>{esc(n.get("headline"))}:</strong> {esc(n.get("detail"))}</li>' for n in (nt.get("items") or []))
    s6 = section_box("📰 6.", "뉴스 톱라인", f'<ul style="margin:0 0 0 18px;padding:0;font-size:14px;line-height:1.65;">{nt_list}</ul>', nt.get("commentary", ""), nt.get("sources", ""))

    # 7. 전략 노트
    sn = data.get("strategyNote") or {}
    sn_list = "".join(f'<li style="margin:5px 0;"><strong>{esc(st.get("title"))}:</strong> {esc(st.get("detail"))}</li>' for st in (sn.get("strategies") or []))
    s7 = section_box("🧭 7.", "전략 노트", f'<ul style="margin:0 0 0 18px;padding:0;font-size:14px;line-height:1.65;">{sn_list}</ul>', sn.get("commentary", ""), sn.get("sources", ""))

    # 8. 오늘의 추천 10선
    tp = data.get("topPicks") or {}
    tp_rows = "".join(
        f'<tr><td style="padding:8px;border:1px solid #e7e5e4;font-weight:700;">{esc(r.get("stock"))}</td>'
        f'<td style="padding:8px;border:1px solid #e7e5e4;">{esc(r.get("point"))}<br><strong style="color:#dc2626;">{esc(r.get("targetPrice"))}</strong></td>'
        f'<td style="padding:8px;border:1px solid #e7e5e4;">{esc(r.get("brokerComment"))}</td></tr>'
        for r in (tp.get("rows") or [])
    )
    tp_table = (
        '<table style="width:100%;border-collapse:collapse;font-size:13px;">'
        '<thead><tr style="background:#fff7ed;">'
        '<th style="padding:8px;border:1px solid #e7e5e4;text-align:left;color:#9a3412;">종목</th>'
        '<th style="padding:8px;border:1px solid #e7e5e4;text-align:left;color:#9a3412;">포인트 / 목표가</th>'
        '<th style="padding:8px;border:1px solid #e7e5e4;text-align:left;color:#9a3412;">증권사 코멘트</th>'
        f'</tr></thead><tbody>{tp_rows}</tbody></table>'
    )
    s8 = section_box("🏆 8.", "오늘의 추천 10선", tp_table, tp.get("commentary", ""), tp.get("sources", ""))

    # 9. 주요 일정
    ks = data.get("keySchedule") or {}
    ks_list = "".join(f'<li style="margin:4px 0;"><strong>{esc(ev.get("date"))}:</strong> {esc(ev.get("event"))}</li>' for ev in (ks.get("events") or []))
    s9 = section_box("📅 9.", "주요 일정", f'<ul style="margin:0 0 0 18px;padding:0;font-size:14px;line-height:1.65;">{ks_list}</ul>', ks.get("commentary", ""), ks.get("sources", ""))

    # 10. 리스크 체크
    rc = data.get("riskCheck") or {}
    rc_list = "".join(f'<li style="margin:5px 0;"><strong>{esc(r.get("category"))}:</strong> {esc(r.get("detail"))}</li>' for r in (rc.get("risks") or []))
    s10 = section_box("⚠️ 10.", "리스크 체크", f'<ul style="margin:0 0 0 18px;padding:0;font-size:14px;line-height:1.65;">{rc_list}</ul>', rc.get("commentary", ""), rc.get("sources", ""))

    # 최종 요약 & Compliance Notice
    conclusion_box = (
        '<div style="margin:22px 0;padding:20px;border-radius:10px;background:#fffbeb;border:1px solid #fde68a;color:#7c2d12;">'
        '<h3 style="margin:0 0 10px 0;font-size:19px;font-weight:900;">✅ 최종 요약</h3>'
        f'<p style="margin:0 0 10px 0;font-size:17.5px;font-weight:800;line-height:1.5;">“{esc(data.get("oneLineSummary"))}”</p>'
        f'<p style="margin:0;font-size:16px;font-weight:700;line-height:1.7;color:#1c1917;">{esc(data.get("finalConclusion"))}</p>'
        '</div>'
    )

    compliance_box = (
        '<div style="margin:24px 0 10px 0;padding:14px 16px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;font-size:12px;color:#475569;line-height:1.65;">'
        '<strong>📌 참고 및 유의사항</strong><br>'
        f'• 본 글은 {mmdd} 기준 네이버 증권 리서치에 공개된 {total_count}건의 증권사 리포트를 바탕으로 요약·정리한 정보 제공용 콘텐츠입니다.<br>'
        '• 특정 종목의 매수·매도를 권유하지 않으며, 모든 투자 판단과 최종 책임은 투자자 본인에게 있습니다.'
        '</div>'
    )

    cards = data.get("cardImages") or []
    def card_img(idx: int, alt: str) -> str:
        if idx < len(cards) and cards[idx]:
            return f'<p style="margin:14px 0;text-align:center;"><img src="{esc(cards[idx])}" alt="{esc(alt)}" style="max-width:100%;border-radius:10px;border:1px solid #cbd5e1;" /></p>'
        return ""

    return (
        card_img(0, "글로벌 브리핑 및 국내 포커스 카드")
        + s1 + s2
        + card_img(1, "매크로 인사이트 및 오늘의 테마 스냅샷 카드")
        + s3 + s4
        + card_img(2, "업종 뷰, 뉴스 톱라인, 전략 노트 카드")
        + s5 + s6 + s7
        + card_img(3, "오늘의 추천 10선 카드")
        + s8
        + card_img(4, "주요 일정, 리스크 체크, 최종 요약 카드")
        + s9 + s10 + conclusion_box + compliance_box
    )


def render_magazine_cards(data: dict, target_date_str: str, total_count: int) -> list:
    """Playwright(Chromium)를 이용해 4장의 고해상도 카드뉴스 PNG를 /app/snapshots에 렌더링"""
    from playwright.sync_api import sync_playwright

    out_dir = "/app/snapshots"
    os.makedirs(out_dir, exist_ok=True)
    dt = datetime.strptime(target_date_str, "%Y-%m-%d")
    ymd_dot = dt.strftime("%Y.%m.%d")

    base_css = """
      <link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/pretendard.min.css" />
      <style>
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body {
          width: 820px;
          background: #f1f5f9;
          font-family: 'Pretendard', 'NanumGothic', -apple-system, sans-serif;
          font-weight: 500;
          color: #020617;
          padding: 20px;
        }
        .card {
          background: #ffffff;
          border-radius: 18px;
          overflow: hidden;
          border: 1px solid #cbd5e1;
          box-shadow: 0 10px 25px rgba(15, 23, 42, 0.08);
        }
        .hero {
          background: linear-gradient(135deg, #0f172a 0%, #1e1b4b 60%, #312e81 100%);
          color: #ffffff;
          padding: 26px 28px;
        }
        .badge {
          display: inline-block;
          background: rgba(56, 189, 248, 0.18);
          color: #7dd3fc;
          border: 1px solid rgba(56, 189, 248, 0.35);
          font-size: 12px;
          font-weight: 800;
          padding: 4px 10px;
          border-radius: 999px;
          margin-bottom: 10px;
        }
        .hero h1 { font-size: 22px; font-weight: 900; line-height: 1.35; }
        .quote {
          margin-top: 12px;
          padding: 10px 14px;
          background: rgba(255,255,255,0.08);
          border-left: 4px solid #38bdf8;
          font-size: 13px;
          color: #e0f2fe;
          font-weight: 600;
        }
        .body { padding: 22px 26px; }
        .sec-title {
          font-size: 16px;
          font-weight: 900;
          color: #1e293b;
          margin-bottom: 12px;
          padding-bottom: 8px;
          border-bottom: 2px solid #e0e7ff;
        }
        .grid4 { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 14px; }
        .grid2 { display: grid; grid-template-columns: repeat(2, 1fr); gap: 12px; }
        .metric {
          background: #f8fafc;
          border: 1px solid #e2e8f0;
          border-radius: 10px;
          padding: 10px 12px;
        }
        .metric .lbl { font-size: 11px; color: #64748b; font-weight: 700; }
        .metric .val { font-size: 15px; font-weight: 900; color: #0f172a; margin-top: 3px; }
        .metric .chg { font-size: 11px; font-weight: 700; color: #4f46e5; margin-top: 2px; }
        ul.clean { padding-left: 18px; font-size: 13px; line-height: 1.65; color: #334155; }
        ul.clean li { margin-bottom: 5px; }
        .pill-box { padding: 14px; border-radius: 12px; }
        .bull { background: #ecfdf5; border: 1px solid #a7f3d0; }
        .bear { background: #fff1f2; border: 1px solid #fecdd3; }
        .pill-title { font-size: 13px; font-weight: 900; margin-bottom: 8px; }
        .theme-item {
          background: #f8fafc;
          border: 1px solid #e2e8f0;
          border-radius: 10px;
          padding: 10px 12px;
        }
        .theme-item .t-name { font-size: 13px; font-weight: 800; color: #3730a3; }
        .theme-item .t-stk { font-size: 11px; color: #64748b; margin-top: 2px; }
        .theme-item .t-sum { font-size: 12px; color: #334155; margin-top: 5px; line-height: 1.5; }
        table.tp { width: 100%; border-collapse: collapse; font-size: 12px; }
        table.tp th { background: #eef2ff; color: #1e1b4b; padding: 8px 10px; text-align: left; border-bottom: 2px solid #c7d2fe; font-weight: 800; }
        table.tp td { padding: 8px 10px; border-bottom: 1px solid #e2e8f0; vertical-align: top; line-height: 1.45; }
        .footer {
          padding: 10px 26px;
          background: #f8fafc;
          border-top: 1px solid #e2e8f0;
          font-size: 11px;
          color: #64748b;
          display: flex;
          justify-content: space-between;
        }
      </style>
    """

    gb = data.get("globalBriefing") or {}
    df = data.get("domesticFocus") or {}
    metrics_html = "".join(
        f'<div class="metric"><div class="lbl">{esc(m.get("label"))}</div>'
        f'<div class="val">{esc(m.get("value"))}</div>'
        f'<div class="chg">{esc(m.get("change"))}</div></div>'
        for m in (gb.get("metrics") or [])[:8]
    )
    df_bullets = "".join(f"<li>{esc(b)}</li>" for b in (df.get("bullets") or [])[:4])
    card1_html = f"""<!doctype html><html><head><meta charset="utf-8">{base_css}</head><body>
      <div class="card">
        <div class="hero">
          <div class="badge">STOCKPLUS DAILY MAGAZINE · {ymd_dot} · 리포트 {total_count}건 통합</div>
          <h1>{esc(data.get("title"))}</h1>
          <div class="quote">“{esc(data.get("oneLineSummary"))}”</div>
        </div>
        <div class="body">
          <div class="sec-title">1️⃣ 글로벌 핵심 지표 &amp; 2️⃣ 국내 증시 포커스</div>
          <div class="grid4">{metrics_html}</div>
          <ul class="clean">{df_bullets}</ul>
        </div>
        <div class="footer"><span>StockPlus AI Research Digest</span><span>Card 1 / 4</span></div>
      </div></body></html>"""

    ts = data.get("themeSnapshot") or {}
    sv = data.get("sectorView") or {}
    themes_html = "".join(
        f'<div class="theme-item"><div class="t-name">{esc(t.get("name"))}</div>'
        f'<div class="t-stk">{esc(t.get("stocks"))}</div>'
        f'<div class="t-sum">{esc(t.get("summary"))}</div></div>'
        for t in (ts.get("themes") or [])[:6]
    )
    card2_html = f"""<!doctype html><html><head><meta charset="utf-8">{base_css}</head><body>
      <div class="card">
        <div class="body">
          <div class="sec-title">4️⃣ 오늘의 핵심 테마 스냅샷</div>
          <div class="grid2" style="margin-bottom:18px;">{themes_html}</div>
          <div class="sec-title">5️⃣ 증권사 업종 뷰</div>
          <div class="grid2">
            <div class="pill-box bull"><div class="pill-title" style="color:#065f46;">🔼 강세 / 선호 업종</div><div style="font-size:12.5px;line-height:1.6;color:#064e3b;">{esc(", ".join(sv.get("bullish") or []))}</div></div>
            <div class="pill-box bear"><div class="pill-title" style="color:#9f1239;">🔽 약세 / 보수 업종</div><div style="font-size:12.5px;line-height:1.6;color:#881337;">{esc(", ".join(sv.get("bearish") or []))}</div></div>
          </div>
        </div>
        <div class="footer"><span>StockPlus AI Research Digest · {ymd_dot}</span><span>Card 2 / 4</span></div>
      </div></body></html>"""

    tp = data.get("topPicks") or {}
    tp_rows = "".join(
        f'<tr><td style="font-weight:800;white-space:nowrap;">{esc(r.get("stock"))}</td>'
        f'<td style="white-space:nowrap;"><div>{esc(r.get("point"))}</div><div style="color:#4f46e5;font-weight:800;">{esc(r.get("targetPrice"))}</div></td>'
        f'<td style="color:#334155;">{esc(r.get("brokerComment"))}</td></tr>'
        for r in (tp.get("rows") or [])[:10]
    )
    card3_html = f"""<!doctype html><html><head><meta charset="utf-8">{base_css}</head><body>
      <div class="card">
        <div class="body">
          <div class="sec-title">8️⃣ 오늘의 증권사 추천 10선 (Top Picks &amp; 목표가)</div>
          <table class="tp"><thead><tr><th>종목</th><th>포인트 / 목표가</th><th>증권사 코멘트</th></tr></thead><tbody>{tp_rows}</tbody></table>
        </div>
        <div class="footer"><span>StockPlus AI Research Digest · {ymd_dot}</span><span>Card 3 / 4</span></div>
      </div></body></html>"""

    ks = data.get("keySchedule") or {}
    rc = data.get("riskCheck") or {}
    ks_items = "".join(f'<li><strong>{esc(e.get("date"))}:</strong> {esc(e.get("event"))}</li>' for e in (ks.get("events") or [])[:6])
    rc_items = "".join(f'<li><strong>{esc(r.get("category"))}:</strong> {esc(r.get("detail"))}</li>' for r in (rc.get("risks") or [])[:4])
    card4_html = f"""<!doctype html><html><head><meta charset="utf-8">{base_css}</head><body>
      <div class="card">
        <div class="body">
          <div class="grid2" style="margin-bottom:16px;">
            <div><div class="sec-title">9️⃣ 주요 일정</div><ul class="clean">{ks_items}</ul></div>
            <div><div class="sec-title">🔟 리스크 체크</div><ul class="clean">{rc_items}</ul></div>
          </div>
          <div style="padding:14px 16px;background:#eef2ff;border:1px solid #c7d2fe;border-radius:12px;">
            <div style="font-size:14px;font-weight:900;color:#312e81;margin-bottom:6px;">✅ 최종 요약</div>
            <div style="font-size:13px;line-height:1.65;color:#1e1b4b;">{esc(data.get("finalConclusion"))}</div>
          </div>
        </div>
        <div class="footer"><span>StockPlus AI Research Digest · {ymd_dot}</span><span>Card 4 / 4</span></div>
      </div></body></html>"""

    card_urls = []
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        page = browser.new_page(viewport={"width": 820, "height": 800}, device_scale_factor=2)
        for idx, card_html in enumerate([card1_html, card2_html, card3_html, card4_html], 1):
            fname = f"magazine_{target_date_str}_card_{idx}.png"
            fpath = os.path.join(out_dir, fname)
            page.set_content(card_html, wait_until="networkidle")
            page.evaluate("() => document.fonts.ready")
            page.wait_for_timeout(200)
            card_el = page.locator(".card")
            card_el.screenshot(path=fpath)
            card_urls.append(f"/api/snapshots/{fname}")
        browser.close()
    return card_urls


def render_cards_only(target_date_str: str):
    """이미 DB에 저장된 summary_json으로 카드뉴스 PNG와 HTML만 재생성 (Gemini 토큰 0)"""
    conn = get_db_connection()
    try:
        ensure_table(conn)
        with conn.cursor(pymysql.cursors.DictCursor) as cursor:
            cursor.execute(
                "SELECT title, report_count, summary_json FROM daily_report_magazine WHERE report_date = %s LIMIT 1",
                (target_date_str,),
            )
            row = cursor.fetchone()
        if not row or not row.get("summary_json"):
            return {"status": "ERROR", "message": f"{target_date_str} 저장된 매거진이 없습니다."}

        summary_data = json.loads(row["summary_json"])
        if summary_data.get("subtitle"):
            summary_data["subtitle"] = re.sub(r"StockPlus\s*", "", str(summary_data["subtitle"]), flags=re.IGNORECASE).strip()
        total_count = int(row.get("report_count") or 0)
        global_metrics = fetch_global_metrics()
        if global_metrics:
            summary_data.setdefault("globalBriefing", {})["metrics"] = global_metrics
        from magazine_infographic import render_infographic_poster, render_infographic_cards
        summary_data["infographicImage"] = render_infographic_poster(summary_data, target_date_str, total_count)
        summary_data["cardImages"] = render_infographic_cards(summary_data, target_date_str, total_count)
        rendered_html = render_blog_html(summary_data, target_date_str, total_count)

        with conn.cursor() as cursor:
            cursor.execute(
                "UPDATE daily_report_magazine SET summary_json = %s, rendered_html = %s WHERE report_date = %s",
                (json.dumps(summary_data, ensure_ascii=False), rendered_html, target_date_str),
            )
        conn.commit()
        return {
            "status": "SUCCESS",
            "reportDate": target_date_str,
            "infographicImage": summary_data["infographicImage"],
            "cardCount": len(summary_data["cardImages"]),
            "cardImages": summary_data["cardImages"],
        }
    finally:
        conn.close()


def run_generation(target_date_str: str, *, if_missing: bool = False):
    conn = get_db_connection()
    try:
        ensure_table(conn)
        if if_missing:
            with conn.cursor() as cursor:
                cursor.execute(
                    "SELECT report_count FROM daily_report_magazine WHERE report_date = %s AND status = 'READY'",
                    (target_date_str,),
                )
                existing = cursor.fetchone()
            if existing:
                return {"status": "SUCCESS", "reportDate": target_date_str, "reportCount": existing[0], "skipped": True}
            conn.commit()

        selected_by_cat, total_count = fetch_naver_researches(target_date_str)
        if total_count == 0:
            return {"status": "ERROR", "message": f"{target_date_str} 기준 수집된 네이버 리서치 리포트가 없습니다."}

        cat_digests = {}
        for cat_key, cat_label in RESEARCH_CATEGORIES:
            items = selected_by_cat.get(cat_key, [])
            cat_digests[cat_label] = summarize_category_map(cat_label, items)
            time.sleep(5)  # 무료 Gemini API 분당 호출 제한 보호

        global_metrics = fetch_global_metrics()
        market_snapshot = [f"{m['label']}: {m['value']} ({m['change']})" for m in global_metrics]
        calendar_events = fetch_macro_calendar_events(conn, target_date_str)
        summary_data = synthesize_10_sections(target_date_str, total_count, cat_digests, market_snapshot, calendar_events)
        if global_metrics:
            summary_data.setdefault("globalBriefing", {})["metrics"] = global_metrics
        try:
            from magazine_infographic import render_infographic_poster, render_infographic_cards
            summary_data["infographicImage"] = render_infographic_poster(summary_data, target_date_str, total_count)
            summary_data["cardImages"] = render_infographic_cards(summary_data, target_date_str, total_count)
        except Exception:
            summary_data["infographicImage"] = ""
            summary_data["cardImages"] = []
        rendered_html = render_blog_html(summary_data, target_date_str, total_count)
        title = summary_data.get("title") or f"[{target_date_str}] 데일리 리포트 매거진"

        with conn.cursor() as cursor:
            cursor.execute(
                """
                INSERT INTO daily_report_magazine (report_date, title, report_count, summary_json, rendered_html, status)
                VALUES (%s, %s, %s, %s, %s, 'READY')
                ON DUPLICATE KEY UPDATE
                  title = VALUES(title),
                  report_count = VALUES(report_count),
                  summary_json = VALUES(summary_json),
                  rendered_html = VALUES(rendered_html),
                  status = 'READY'
                """,
                (target_date_str, title, total_count, json.dumps(summary_data, ensure_ascii=False), rendered_html),
            )
        conn.commit()
        return {
            "status": "SUCCESS",
            "reportDate": target_date_str,
            "reportCount": total_count,
            "title": title,
        }
    finally:
        conn.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--date", help="Target date YYYY-MM-DD (default: today KST)", default=None)
    parser.add_argument("--render-only", action="store_true", help="Render card images from existing DB row without Gemini")
    parser.add_argument("--if-missing", action="store_true", help="Skip generation if the date already has a published magazine")
    args = parser.parse_args()

    target_date = args.date or datetime.now(KST).strftime("%Y-%m-%d")
    try:
        result = render_cards_only(target_date) if args.render_only else run_generation(target_date, if_missing=args.if_missing)
        print(json.dumps(result, ensure_ascii=False))
        sys.exit(0 if result.get("status") == "SUCCESS" else 1)
    except Exception as exc:
        print(json.dumps({"status": "ERROR", "message": str(exc)}, ensure_ascii=False))
        sys.exit(1)
