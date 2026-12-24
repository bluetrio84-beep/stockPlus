import html
import os
import re
from datetime import datetime


def _esc(val) -> str:
    return html.escape(str(val or ""))


def _colorize_numbers(text: str, highlight_key_nums: bool = False) -> str:
    """등락률/수치(+는 빨강 볼드, -는 파랑 볼드, 주요 금융 수치 강조)"""
    s = _esc(text)
    s = re.sub(r"(\+[0-9][0-9.,]*%?(?:pt|bp|원|p|P)?)", r'<strong style="color:#dc2626;">\1</strong>', s)
    s = re.sub(r"(?<![A-Za-z0-9])(-[0-9][0-9.,]*%?(?:pt|bp|원|p|P)?)", r'<strong style="color:#2563eb;">\1</strong>', s)
    if highlight_key_nums:
        # 5,200선 / 1조 2,345억원 / 3.2% / 3.5배 / 4,600~6,000P 등 주요 수치 강조
        s = re.sub(
            r"(?<!>)(\b[0-9][0-9.,~]*(?:조\s*[0-9.,]*)?(?:억원|만주|배|선|원|%|p|P|bp)\b)",
            r'<strong style="color:#dc2626;">\1</strong>',
            s,
        )
        # 종목/지수/핵심 키워드 볼드
        for kw in ["코스피", "코스닥", "삼성전자", "SK하이닉스", "외국인", "기관", "개인", "배당수익률", "배당락일", "예상 밴드"]:
            s = s.replace(kw, f'<strong style="color:#0f172a;">{kw}</strong>')
    return s


def _chg_color(chg: str) -> str:
    s = str(chg or "")
    if "+" in s or "상승" in s or "강세" in s:
        return "#dc2626"
    if "-" in s or "하락" in s or "약세" in s:
        return "#2563eb"
    return "#475569"


def _flag_svg(code: str) -> str:
    """리눅스 폰트 환경에 무관하게 선명하게 나오는 인라인 SVG 국기/지표 아이콘"""
    flags = {
        "KR": '<svg width="18" height="13" viewBox="0 0 18 13" style="border-radius:2px;border:1px solid #cbd5e1;flex-shrink:0;"><rect width="18" height="13" fill="#fff"/><circle cx="9" cy="6.5" r="3" fill="#cd2e3a"/><path d="M9 6.5a1.5 1.5 0 0 1 0 3 3 3 0 0 1-3-3 1.5 1.5 0 0 1 3 0z" fill="#0047a0"/><path d="M3 3l1.5-1M3.5 4l1.5-1M13.5 2l1.5 1M13 3l1.5 1M3 10l1.5 1M13.5 11l1.5-1" stroke="#111" stroke-width="0.9"/></svg>',
        "US": '<svg width="18" height="13" viewBox="0 0 18 13" style="border-radius:2px;border:1px solid #cbd5e1;flex-shrink:0;"><rect width="18" height="13" fill="#fff"/><path d="M0 1h18M0 3.5h18M0 6h18M0 8.5h18M0 11h18" stroke="#b22234" stroke-width="1.3"/><rect width="8" height="7" fill="#3c3b6e"/><circle cx="2" cy="2" r="0.6" fill="#fff"/><circle cx="4.5" cy="2" r="0.6" fill="#fff"/><circle cx="6.5" cy="2" r="0.6" fill="#fff"/><circle cx="3" cy="4.5" r="0.6" fill="#fff"/><circle cx="5.5" cy="4.5" r="0.6" fill="#fff"/></svg>',
        "EU": '<svg width="18" height="13" viewBox="0 0 18 13" style="border-radius:2px;flex-shrink:0;"><rect width="18" height="13" fill="#003399"/><circle cx="9" cy="6.5" r="3.6" fill="none" stroke="#ffcc00" stroke-width="1.2" stroke-dasharray="1.1 1.6"/></svg>',
        "DE": '<svg width="18" height="13" viewBox="0 0 18 13" style="border-radius:2px;border:1px solid #cbd5e1;flex-shrink:0;"><rect width="18" height="4.3" fill="#111"/><rect y="4.3" width="18" height="4.4" fill="#dd0000"/><rect y="8.7" width="18" height="4.3" fill="#ffce00"/></svg>',
        "JP": '<svg width="18" height="13" viewBox="0 0 18 13" style="border-radius:2px;border:1px solid #cbd5e1;flex-shrink:0;"><rect width="18" height="13" fill="#fff"/><circle cx="9" cy="6.5" r="3.3" fill="#bc002d"/></svg>',
        "CN": '<svg width="18" height="13" viewBox="0 0 18 13" style="border-radius:2px;flex-shrink:0;"><rect width="18" height="13" fill="#de2910"/><polygon points="4,2 4.7,4.2 6.8,4.2 5.1,5.4 5.7,7.5 4,6.2 2.3,7.5 2.9,5.4 1.2,4.2 3.3,4.2" fill="#ffde00"/></svg>',
        "TW": '<svg width="18" height="13" viewBox="0 0 18 13" style="border-radius:2px;flex-shrink:0;"><rect width="18" height="13" fill="#fe0000"/><rect width="9" height="6.5" fill="#000095"/><circle cx="4.5" cy="3.25" r="1.7" fill="#fff"/></svg>',
        "HK": '<svg width="18" height="13" viewBox="0 0 18 13" style="border-radius:2px;flex-shrink:0;"><rect width="18" height="13" fill="#de2910"/><circle cx="9" cy="6.5" r="2.8" fill="none" stroke="#fff" stroke-width="1.3" stroke-dasharray="1.4 0.9"/></svg>',
        "BOND": '<svg width="16" height="14" viewBox="0 0 24 24" fill="none" stroke="#1e3a5f" stroke-width="2.2"><path d="M3 21h18M5 21V10M9 21V10M15 21V10M19 21V10M2 10l10-7 10 7H2z"/></svg>',
        "USD": '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#059669" stroke-width="2.3"><circle cx="12" cy="12" r="9"/><path d="M12 6v12M15 9.5c0-1.1-1.3-2-3-2s-3 .9-3 2 1.3 2 3 2 3 .9 3 2-1.3 2-3 2-3-.9-3-2"/></svg>',
        "OIL": '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#1e293b" stroke-width="2.2"><path d="M12 2.5s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/></svg>',
        "GOLD": '<svg width="15" height="15" viewBox="0 0 24 24" fill="#f59e0b" stroke="#b45309" stroke-width="1.5"><polygon points="6 8 18 8 21 17 3 17"/></svg>',
        "BTC": '<svg width="15" height="15" viewBox="0 0 24 24" fill="#f97316"><circle cx="12" cy="12" r="10"/><text x="12" y="16" text-anchor="middle" fill="#fff" font-size="12" font-weight="900">₿</text></svg>',
        "VIX": '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#2563eb" stroke-width="2.3"><polyline points="3 7 9 13 13 9 21 17"/><polyline points="16 17 21 17 21 12"/></svg>',
    }
    return flags.get(code, "")


def _metric_icon(label: str) -> str:
    lb = str(label or "").upper()
    if "KOSPI" in lb or "KOSDAQ" in lb or "한국" in lb or "원·달러" in lb:
        return _flag_svg("KR")
    if "유로" in lb:
        return _flag_svg("EU")
    if "독일" in lb or "DAX" in lb:
        return _flag_svg("DE")
    if "일본" in lb or "니케이" in lb:
        return _flag_svg("JP")
    if "중국" in lb or "상해" in lb:
        return _flag_svg("CN")
    if "대만" in lb or "가권" in lb:
        return _flag_svg("TW")
    if "홍콩" in lb or "항생" in lb:
        return _flag_svg("HK")
    if "국채" in lb or "10년물" in lb or "3년물" in lb:
        return _flag_svg("BOND")
    if "달러인덱스" in lb:
        return _flag_svg("USD")
    if "WTI" in lb or "브렌트" in lb or "유가" in lb:
        return _flag_svg("OIL")
    if "금" in lb or "GOLD" in lb:
        return _flag_svg("GOLD")
    if "비트코인" in lb or "BTC" in lb:
        return _flag_svg("BTC")
    if "VIX" in lb:
        return _flag_svg("VIX")
    if "다우" in lb or "S&P" in lb or "나스닥" in lb or "필라델피아" in lb or "SOX" in lb:
        return _flag_svg("US")
    return _flag_svg("USD")


def _theme_svg(name: str, idx: int) -> str:
    n = str(name or "")
    palette = ["#2563eb", "#0891b2", "#4f46e5", "#7c3aed", "#059669", "#d97706", "#dc2626", "#0284c7"]
    col = palette[idx % len(palette)]
    if "반도체" in n or "AI" in n or "HBM" in n:
        path = '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>'
    elif "전력" in n or "원전" in n or "에너지" in n or "배터리" in n or "ESS" in n:
        path = '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>'
    elif "로봇" in n or "휴머노이드" in n or "기계" in n or "자율주행" in n:
        path = '<rect x="4" y="8" width="16" height="12" rx="2"/><path d="M12 2v6M8 13h.01M16 13h.01M9 17h6"/>'
    elif "보안" in n or "양자" in n:
        path = '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>'
    elif "우주" in n or "방산" in n or "위성" in n:
        path = '<path d="M12 2L4 9l8 13 8-13-8-7z"/>'
    elif "바이오" in n or "뷰티" in n or "화장품" in n or "의료" in n:
        path = '<path d="M12 21s-7-4.5-7-10a5 5 0 0 1 9-3 5 5 0 0 1 9 3c0 5.5-7 10-7 10z"/>'
    else:
        path = '<polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/><polyline points="16 7 22 7 22 13"/>'
    return (
        f'<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="{col}" '
        f'stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;">{path}</svg>'
    )


def _strategy_svg(idx: int) -> str:
    icons = [
        '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M9 9h6v6H9z"/>',
        '<path d="M12 3v18M3 12h18M5 7l7-4 7 4M5 17l7 4 7-4"/>',
        '<path d="M3 17l6-6 4 4 8-8"/><path d="M17 7h4v4"/>',
    ]
    return (
        '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#1e3a5f" '
        f'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;">{icons[idx % len(icons)]}</svg>'
    )


def render_infographic_poster(data: dict, target_date_str: str, total_count: int) -> str:
    """aaa.PNG 스타일의 원페이지 10섹션 인포그래픽 포스터 PNG 생성 후 /api/snapshots URL 반환"""
    from playwright.sync_api import sync_playwright

    out_dir = "/app/snapshots"
    os.makedirs(out_dir, exist_ok=True)
    dt = datetime.strptime(target_date_str, "%Y-%m-%d")
    ymd_dot = dt.strftime("%Y.%m.%d")

    gb = data.get("globalBriefing") or {}
    df = data.get("domesticFocus") or {}
    mi = data.get("macroInsight") or {}
    ts = data.get("themeSnapshot") or {}
    sv = data.get("sectorView") or {}
    nt = data.get("newsTopline") or {}
    sn = data.get("strategyNote") or {}
    tp = data.get("topPicks") or {}
    ks = data.get("keySchedule") or {}
    rc = data.get("riskCheck") or {}

    # 1. 글로벌 브리핑 카드 (Row1: 5개, Row2: 7개, Row3: 6개)
    metrics = gb.get("metrics") or []
    def metric_cell(m, compact=False):
        fz_val = "12.5px" if compact else "14px"
        fz_lbl = "10px" if compact else "11px"
        return (
            f'<div class="m-cell" style="padding:{("5px 4px" if compact else "6px 6px")};">'
            f'<div class="m-top" style="font-size:{fz_lbl};">{_metric_icon(m.get("label"))} <span>{_esc(m.get("label"))}</span></div>'
            f'<div class="m-val" style="font-size:{fz_val};">{_esc(m.get("value"))}</div>'
            f'<div class="m-chg" style="color:{_chg_color(m.get("change"))};">{_esc(m.get("change"))}</div>'
            f'</div>'
        )

    r1_m = "".join(metric_cell(m) for m in metrics[:5])
    r2_m = "".join(metric_cell(m, compact=True) for m in metrics[5:12])
    r3_m = "".join(metric_cell(m, compact=True) for m in metrics[12:18])
    gb_grid_html = (
        f'<div class="m-grid-5">{r1_m}</div>'
        + (f'<div class="m-grid-7">{r2_m}</div>' if r2_m else "")
        + (f'<div class="m-grid-6">{r3_m}</div>' if r3_m else "")
    )
    gb_highlights = "".join(f'<li>{_colorize_numbers(h, highlight_key_nums=True)}</li>' for h in (gb.get("highlights") or [])[:3])

    # 2. 국내 포커스 (핵심 수치 빨간/파란 볼드체 & 키워드 볼드 적용)
    df_bullets = "".join(f'<li>{_colorize_numbers(b, highlight_key_nums=True)}</li>' for b in (df.get("bullets") or [])[:7])
    bands = df.get("expectedBands") or []
    if bands:
        band_str = " / ".join([f'{b.get("broker")} {b.get("band")}' for b in bands])
        df_bullets += f'<li><strong style="color:#0f172a;">예상 밴드:</strong> {_colorize_numbers(band_str, highlight_key_nums=True)}</li>'

    # 3. 매크로 인사이트 (2단 분할)
    mi_list = mi.get("bullets") or []
    mid_idx = max(1, (len(mi_list) + 1) // 2)
    mi_left = "".join(f'<li>{_colorize_numbers(x, highlight_key_nums=True)}</li>' for x in mi_list[:mid_idx])
    mi_right = "".join(f'<li>{_colorize_numbers(x, highlight_key_nums=True)}</li>' for x in mi_list[mid_idx:])

    # 4. 테마 스냅샷
    theme_rows = "".join(
        f'<div class="th-row">'
        f'<div class="th-left">{_theme_svg(t.get("name"), i)}<span>{_esc(t.get("name"))}</span></div>'
        f'<div class="th-right"><strong>{_esc(t.get("stocks"))}</strong> · {_colorize_numbers(t.get("summary"))}</div>'
        f'</div>'
        for i, t in enumerate((ts.get("themes") or [])[:8])
    )

    # 6. 뉴스 톱라인
    news_items = "".join(
        f'<div class="news-item">'
        f'<div class="news-num">{i}</div>'
        f'<div><div class="news-hl">{_colorize_numbers(n.get("headline"))}</div>'
        f'<div class="news-dt">{_colorize_numbers(n.get("detail"))}</div></div>'
        f'</div>'
        for i, n in enumerate((nt.get("items") or [])[:3], 1)
    )

    # 7. 전략 노트
    strat_items = "".join(
        f'<div class="strat-item">{_strategy_svg(i)}'
        f'<div><div class="strat-t">{_esc(s.get("title"))}</div>'
        f'<div class="strat-d">{_colorize_numbers(s.get("detail"))}</div></div></div>'
        for i, s in enumerate((sn.get("strategies") or [])[:3])
    )

    # 8. 추천 10선
    tp_rows = "".join(
        f'<tr>'
        f'<td style="text-align:center;font-weight:800;color:#475569;">{i}</td>'
        f'<td style="font-weight:800;color:#0f172a;white-space:nowrap;">{_esc(r.get("stock"))}</td>'
        f'<td style="white-space:nowrap;">{_esc(r.get("point"))} <strong style="color:#dc2626;">{_esc(r.get("targetPrice"))}</strong></td>'
        f'<td style="color:#334155;">{_colorize_numbers(r.get("brokerComment"))}</td>'
        f'</tr>'
        for i, r in enumerate((tp.get("rows") or [])[:10], 1)
    )

    # 9. 주요 일정 (타임라인)
    sched_rows = "".join(
        f'<div class="tl-row">'
        f'<div class="tl-dot"></div>'
        f'<div class="tl-date">{_esc(e.get("date"))}</div>'
        f'<div class="tl-ev">{_esc(e.get("event"))}</div>'
        f'</div>'
        for e in (ks.get("events") or [])[:9]
    )

    # 10. 리스크 체크
    risk_rows = "".join(
        f'<div class="risk-row">'
        f'<span style="color:#dc2626;font-size:15px;flex-shrink:0;">⚠️</span>'
        f'<div><strong style="color:#0f172a;">{_esc(r.get("category"))}:</strong> {_esc(r.get("detail"))}</div>'
        f'</div>'
        for r in (rc.get("risks") or [])[:3]
    )

    src_parts = [
        gb.get("sources"), df.get("sources"), mi.get("sources"),
        ts.get("sources"), tp.get("sources"),
    ]
    sources_line = " | ".join([s for s in src_parts if s])[:160]

    poster_html = f"""<!doctype html>
<html>
<head>
<meta charset="utf-8">
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/pretendard.min.css" />
  <style>
  * {{ box-sizing: border-box; margin: 0; padding: 0; }}
  body {{
    width: 1200px;
    background: #dbe4f0;
    font-family: 'Pretendard', 'NanumGothic', -apple-system, sans-serif;
    font-weight: 500;
    color: #020617;
    padding: 14px;
    -webkit-font-smoothing: antialiased;
  }}
  .poster {{
    background: #e9eff7;
    border: 2px solid #1e3a5f;
    border-radius: 10px;
    overflow: hidden;
  }}
  .top-banner {{
    background: linear-gradient(90deg, #0f2744 0%, #16375e 55%, #0f2744 100%);
    color: #ffffff;
    padding: 14px 20px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    border-bottom: 3px solid #38bdf8;
  }}
  .brand-box {{
    background: rgba(255,255,255,0.12);
    border: 1px solid rgba(255,255,255,0.28);
    border-radius: 8px;
    padding: 8px 14px;
    text-align: left;
  }}
  .brand-box .b1 {{ font-size: 13px; font-weight: 900; color: #7dd3fc; }}
  .brand-box .b2 {{ font-size: 11px; color: #e2e8f0; margin-top: 2px; }}
  .title-center {{ text-align: center; flex: 1; padding: 0 16px; }}
  .title-center h1 {{ font-size: 28px; font-weight: 900; letter-spacing: -0.5px; }}
  .title-center p {{ font-size: 13px; color: #cbd5e1; margin-top: 4px; font-weight: 600; }}
  .count-pill {{
    background: #2563eb;
    color: #fff;
    font-size: 12px;
    font-weight: 800;
    padding: 7px 12px;
    border-radius: 8px;
    white-space: nowrap;
  }}

  .content {{ padding: 12px; display: flex; flex-direction: column; gap: 10px; }}
  .row-r1 {{ display: grid; grid-template-columns: 1.32fr 0.95fr; gap: 10px; }}
  .row-r2 {{ display: grid; grid-template-columns: 0.95fr 1.15fr; gap: 10px; }}
  .row-r3 {{ display: grid; grid-template-columns: 0.95fr 1.05fr 1fr; gap: 10px; }}
  .row-r4 {{ display: grid; grid-template-columns: 1.15fr 0.95fr; gap: 10px; }}
  .row-r5 {{ display: grid; grid-template-columns: 0.95fr 1.05fr; gap: 10px; }}

  .panel {{
    background: #ffffff;
    border: 1.5px solid #cbd5e1;
    border-radius: 8px;
    overflow: hidden;
    display: flex;
    flex-direction: column;
  }}
  .p-head {{
    background: #16375e;
    color: #ffffff;
    padding: 7px 12px;
    font-size: 15px;
    font-weight: 900;
    display: flex;
    align-items: center;
    gap: 8px;
  }}
  .p-num {{
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 22px;
    height: 22px;
    border-radius: 4px;
    background: #ffffff;
    color: #16375e;
    font-size: 13px;
    font-weight: 900;
  }}
  .p-body {{ padding: 10px 12px; flex: 1; display: flex; flex-direction: column; justify-content: space-between; gap: 8px; }}

  .m-grid-5 {{ display: grid; grid-template-columns: repeat(5, 1fr); gap: 5px; }}
  .m-grid-7 {{ display: grid; grid-template-columns: repeat(7, 1fr); gap: 4px; }}
  .m-grid-6 {{ display: grid; grid-template-columns: repeat(6, 1fr); gap: 5px; }}
  .m-cell {{
    background: #f8fafc;
    border: 1px solid #e2e8f0;
    border-radius: 6px;
    text-align: center;
  }}
  .m-top {{ font-weight: 800; color: #334155; display: flex; align-items: center; justify-content: center; gap: 3px; white-space: nowrap; }}
  .m-val {{ font-weight: 900; color: #0f172a; margin-top: 2px; white-space: nowrap; }}
  .m-chg {{ font-size: 10.5px; font-weight: 800; margin-top: 1px; }}

  ul.sq {{ list-style: none; font-size: 12.2px; font-weight: 500; line-height: 1.6; color: #020617; }}
  ul.sq li {{ position: relative; padding-left: 12px; margin-bottom: 5px; }}
  ul.sq li::before {{
    content: "";
    position: absolute;
    left: 0;
    top: 6px;
    width: 5px;
    height: 5px;
    background: #dc2626;
  }}

  .callout {{
    background: #f1f5f9;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    padding: 8px 10px;
    font-size: 11.8px;
    font-weight: 500;
    line-height: 1.52;
    color: #020617;
  }}
  .callout strong {{ color: #0f2744; font-weight: 800; }}

  .th-row {{
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px 0;
    border-bottom: 1px dashed #cbd5e1;
    font-size: 11.8px;
    font-weight: 500;
  }}
  .th-row:last-child {{ border-bottom: none; }}
  .th-left {{
    width: 145px;
    flex-shrink: 0;
    font-weight: 800;
    color: #020617;
    display: flex;
    align-items: center;
    gap: 6px;
  }}
  .th-right {{ color: #0f172a; line-height: 1.4; font-weight: 500; }}

  .sec-split {{ display: grid; grid-template-columns: 1fr 1fr; gap: 8px; flex: 1; }}
  .sec-col {{ border-radius: 6px; overflow: hidden; border: 1px solid #cbd5e1; }}
  .sec-col-h-bull {{ background: #dc2626; color: #fff; font-size: 12.5px; font-weight: 900; text-align: center; padding: 5px; }}
  .sec-col-h-bear {{ background: #2563eb; color: #fff; font-size: 12.5px; font-weight: 900; text-align: center; padding: 5px; }}
  .sec-col-b {{ padding: 8px; font-size: 12px; font-weight: 600; line-height: 1.55; color: #020617; }}

  .news-item {{ display: flex; gap: 8px; align-items: flex-start; margin-bottom: 7px; }}
  .news-num {{
    width: 20px; height: 20px; border-radius: 50%; background: #dc2626; color: #fff;
    font-size: 11.5px; font-weight: 900; display: flex; align-items: center; justify-content: center; flex-shrink: 0; margin-top: 2px;
  }}
  .news-hl {{ font-size: 12.5px; font-weight: 800; color: #dc2626; }}
  .news-dt {{ font-size: 11.8px; font-weight: 500; color: #0f172a; line-height: 1.45; margin-top: 1px; }}

  .strat-item {{ display: flex; gap: 8px; align-items: flex-start; margin-bottom: 7px; }}
  .strat-t {{ font-size: 12.5px; font-weight: 800; color: #020617; }}
  .strat-d {{ font-size: 11.8px; font-weight: 500; color: #0f172a; line-height: 1.45; margin-top: 1px; }}

  table.tp {{ width: 100%; border-collapse: collapse; font-size: 11.8px; font-weight: 500; color: #020617; }}
  table.tp th {{ background: #f1f5f9; color: #0f2744; padding: 6px 8px; border-bottom: 1.5px solid #94a3b8; font-weight: 800; text-align: left; }}
  table.tp td {{ padding: 5px 8px; border-bottom: 1px solid #e2e8f0; line-height: 1.38; }}

  .tl-wrap {{ position: relative; padding-left: 14px; border-left: 2px solid #93c5fd; margin-left: 6px; }}
  .tl-row {{ position: relative; display: flex; gap: 8px; margin-bottom: 6px; font-size: 11.8px; font-weight: 500; align-items: baseline; }}
  .tl-dot {{ position: absolute; left: -19px; top: 4px; width: 8px; height: 8px; border-radius: 50%; background: #1d4ed8; }}
  .tl-date {{ width: 72px; flex-shrink: 0; font-weight: 800; color: #0f2744; }}
  .tl-ev {{ color: #020617; line-height: 1.38; }}

  .risk-row {{ display: flex; gap: 7px; align-items: flex-start; font-size: 12px; font-weight: 500; color: #020617; line-height: 1.45; margin-bottom: 6px; }}
  .final-quote {{
    background: #16375e; color: #ffffff; border-radius: 6px; padding: 10px 14px;
    font-size: 13.5px; font-weight: 800; text-align: center; line-height: 1.45;
  }}
  .final-chk {{ font-size: 12.2px; font-weight: 600; line-height: 1.55; color: #020617; }}

  .bottom-bar {{
    background: #0f2744; color: #cbd5e1; padding: 8px 16px;
    display: flex; justify-content: space-between; align-items: center; font-size: 11px; gap: 16px;
  }}
</style>
</head>
<body>
  <div class="poster">
    <div class="top-banner">
      <div class="brand-box">
        <div class="b1">📊 데일리 증시 리포트</div>
        <div class="b2">국내·글로벌 리서치 통합본</div>
      </div>
      <div class="title-center">
        <h1>📈 {ymd_dot} 데일리 증시 리포트</h1>
        <p>국내외 증시 · 매크로 · 테마 · 전략 요약</p>
      </div>
      <div class="count-pill">리서치 {total_count}건 취합</div>
    </div>

    <div class="content">
      <!-- ROW 1 -->
      <div class="row-r1">
        <div class="panel">
          <div class="p-head"><span class="p-num">1</span> 글로벌 브리핑</div>
          <div class="p-body">
            {gb_grid_html}
            <ul class="sq">{gb_highlights}</ul>
            <div class="callout"><strong>💬 해설:</strong> {_colorize_numbers(gb.get("commentary", ""))}</div>
          </div>
        </div>
        <div class="panel">
          <div class="p-head"><span class="p-num">2</span> 국내 포커스</div>
          <div class="p-body">
            <ul class="sq">{df_bullets}</ul>
            <div class="callout"><strong>🎯 핵심 코멘트:</strong> {_colorize_numbers(df.get("commentary", ""), highlight_key_nums=True)}</div>
          </div>
        </div>
      </div>

      <!-- ROW 2 -->
      <div class="row-r2">
        <div class="panel">
          <div class="p-head"><span class="p-num">3</span> 매크로 인사이트</div>
          <div class="p-body">
            <div class="grid2" style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
              <ul class="sq">{mi_left}</ul>
              <ul class="sq">{mi_right}</ul>
            </div>
            <div class="callout"><strong>📊 핵심 노트:</strong> {_colorize_numbers(mi.get("commentary", ""))}</div>
          </div>
        </div>
        <div class="panel">
          <div class="p-head"><span class="p-num">4</span> 테마 스냅샷</div>
          <div class="p-body">
            <div>{theme_rows}</div>
            <div class="callout"><strong>🎯 한줄 요약:</strong> {_colorize_numbers(ts.get("commentary", ""))}</div>
          </div>
        </div>
      </div>

      <!-- ROW 3 -->
      <div class="row-r3">
        <div class="panel">
          <div class="p-head"><span class="p-num">5</span> 업종 뷰</div>
          <div class="p-body">
            <div class="sec-split">
              <div class="sec-col">
                <div class="sec-col-h-bull">▲ 강세 업종</div>
                <div class="sec-col-b">{_esc(", ".join(sv.get("bullish") or []))}</div>
              </div>
              <div class="sec-col">
                <div class="sec-col-h-bear">▼ 약세 업종</div>
                <div class="sec-col-b">{_esc(", ".join(sv.get("bearish") or []))}</div>
              </div>
            </div>
            <div class="callout"><strong>📊 업종 동향:</strong> {_colorize_numbers(sv.get("commentary", ""))}</div>
          </div>
        </div>
        <div class="panel">
          <div class="p-head"><span class="p-num">6</span> 뉴스 톱라인</div>
          <div class="p-body">
            <div>{news_items}</div>
            <div class="callout"><strong>💡 포인트:</strong> {_colorize_numbers(nt.get("commentary", ""))}</div>
          </div>
        </div>
        <div class="panel">
          <div class="p-head"><span class="p-num">7</span> 전략 노트</div>
          <div class="p-body">
            <div>{strat_items}</div>
            <div class="callout"><strong>🎯 전략 요약:</strong> {_colorize_numbers(sn.get("commentary", ""))}</div>
          </div>
        </div>
      </div>

      <!-- ROW 4 -->
      <div class="row-r4">
        <div class="panel">
          <div class="p-head"><span class="p-num">8</span> 오늘의 추천 10선</div>
          <div class="p-body" style="padding:8px 10px;">
            <table class="tp">
              <thead><tr><th style="width:32px;text-align:center;">No.</th><th>종목</th><th>포인트 / 목표가</th><th>코멘트</th></tr></thead>
              <tbody>{tp_rows}</tbody>
            </table>
          </div>
        </div>
        <div class="panel">
          <div class="p-head"><span class="p-num">9</span> 주요 일정</div>
          <div class="p-body">
            <div class="tl-wrap">{sched_rows}</div>
            <div class="callout"><strong>📌 체크:</strong> {_colorize_numbers(ks.get("commentary", ""))}</div>
          </div>
        </div>
      </div>

      <!-- ROW 5 -->
      <div class="row-r5">
        <div class="panel">
          <div class="p-head"><span class="p-num">10</span> 리스크 체크</div>
          <div class="p-body">
            <div>{risk_rows}</div>
            <div class="callout">{_colorize_numbers(rc.get("commentary", ""))}</div>
          </div>
        </div>
        <div class="panel">
          <div class="p-head" style="background:#0f766e;"><span class="p-num" style="color:#0f766e;">✓</span> 최종 요약</div>
          <div class="p-body">
            <div class="final-quote">“ {_esc(data.get("oneLineSummary"))} ”</div>
            <div class="final-chk">✅ {_colorize_numbers(data.get("finalConclusion", ""))}</div>
          </div>
        </div>
      </div>
    </div>

    <div class="bottom-bar">
      <div>📋 출처: {_esc(sources_line)}</div>
      <div style="white-space:nowrap;">본 자료는 정보 제공 목적이며 투자 권유가 아닙니다.</div>
    </div>
  </div>
</body>
</html>"""

    fname = f"magazine_{target_date_str}_infographic.png"
    fpath = os.path.join(out_dir, fname)
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        page = browser.new_page(viewport={"width": 1200, "height": 1800}, device_scale_factor=2)
        page.set_content(poster_html, wait_until="networkidle")
        page.evaluate("() => document.fonts.ready")
        page.wait_for_timeout(300)
        page.locator(".poster").screenshot(path=fpath)
        browser.close()
    return f"/api/snapshots/{fname}"


def render_infographic_cards(data: dict, target_date_str: str, total_count: int) -> list:
    """원페이지 인포그래픽을 가독성 극대화한 대형 폰트(14.5~16px) 5장 카드뉴스 PNG로 분할 생성"""
    from playwright.sync_api import sync_playwright

    out_dir = "/app/snapshots"
    os.makedirs(out_dir, exist_ok=True)
    dt = datetime.strptime(target_date_str, "%Y-%m-%d")
    ymd_dot = dt.strftime("%Y.%m.%d")

    gb = data.get("globalBriefing") or {}
    df = data.get("domesticFocus") or {}
    mi = data.get("macroInsight") or {}
    ts = data.get("themeSnapshot") or {}
    sv = data.get("sectorView") or {}
    nt = data.get("newsTopline") or {}
    sn = data.get("strategyNote") or {}
    tp = data.get("topPicks") or {}
    ks = data.get("keySchedule") or {}
    rc = data.get("riskCheck") or {}

    card_css = """
      <link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/pretendard.min.css" />
      <style>
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body {
          width: 900px;
          background: #f5f0e8;
          font-family: 'Pretendard', 'NanumGothic', -apple-system, sans-serif;
          font-weight: 500;
          color: #020617;
          padding: 16px;
          -webkit-font-smoothing: antialiased;
        }
        .card-wrap {
          background: #fbf8f3;
          border: 2px solid #9a3412;
          border-radius: 14px;
          overflow: hidden;
        }
        .top-banner {
          background: linear-gradient(90deg, #1c1917 0%, #431407 55%, #1c1917 100%);
          color: #ffffff;
          padding: 16px 22px;
          display: flex;
          align-items: center;
          justify-content: space-between;
          border-bottom: 3px solid #f59e0b;
        }
        .brand-box {
          background: rgba(255,255,255,0.10);
          border: 1px solid rgba(251,191,36,0.35);
          border-radius: 8px;
          padding: 7px 12px;
        }
        .brand-box .b1 { font-size: 13px; font-weight: 900; color: #fbbf24; }
        .brand-box .b2 { font-size: 11px; color: #fde68a; margin-top: 2px; }
        .title-center { text-align: center; flex: 1; padding: 0 12px; }
        .title-center h1 { font-size: 25px; font-weight: 900; letter-spacing: -0.4px; }
        .title-center p { font-size: 13px; color: #fed7aa; margin-top: 3px; font-weight: 600; }
        .count-pill {
          background: linear-gradient(135deg, #f59e0b 0%, #ea580c 100%); color: #fff; font-size: 12.5px; font-weight: 800;
          padding: 7px 12px; border-radius: 8px; white-space: nowrap;
        }
        .stack { padding: 14px; display: flex; flex-direction: column; gap: 14px; }
        .panel {
          background: #ffffff; border: 1.5px solid #e7e5e4; border-radius: 10px; overflow: hidden;
        }
        .p-head {
          background: linear-gradient(90deg, #292524 0%, #7c2d12 100%); color: #ffffff; padding: 10px 16px;
          font-size: 17.5px; font-weight: 900; display: flex; align-items: center; gap: 10px;
        }
        .p-num {
          display: inline-flex; align-items: center; justify-content: center;
          width: 26px; height: 26px; border-radius: 7px;
          background: linear-gradient(135deg, #fbbf24 0%, #ea580c 100%); color: #ffffff;
          font-size: 15px; font-weight: 900; flex-shrink: 0;
        }
        .p-body { padding: 14px 16px; display: flex; flex-direction: column; gap: 12px; }
        .m-grid-5 { display: grid; grid-template-columns: repeat(5, 1fr); gap: 8px; }
        .m-grid-6 { display: grid; grid-template-columns: repeat(6, 1fr); gap: 7px; }
        .m-cell {
          background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 8px;
          padding: 8px 6px; text-align: center;
        }
        .m-top { font-size: 12px; font-weight: 800; color: #1e293b; display: flex; align-items: center; justify-content: center; gap: 4px; white-space: nowrap; }
        .m-val { font-size: 15.5px; font-weight: 900; color: #020617; margin-top: 3px; white-space: nowrap; }
        .m-chg { font-size: 12px; font-weight: 800; margin-top: 2px; }
        ul.sq { list-style: none; font-size: 14.5px; font-weight: 500; line-height: 1.65; color: #020617; }
        ul.sq li { position: relative; padding-left: 14px; margin-bottom: 6px; }
        ul.sq li::before {
          content: ""; position: absolute; left: 0; top: 8px; width: 6px; height: 6px; background: #dc2626;
        }
        .callout {
          background: #fffbeb; border: 1px solid #fde68a; border-left: 4px solid #ea580c;
          border-radius: 8px; padding: 11px 14px; font-size: 14px; font-weight: 500; line-height: 1.6; color: #020617;
        }
        .callout strong { color: #9a3412; font-weight: 800; }
        .grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
        .theme-card {
          background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 10px; padding: 12px 14px;
        }
        .theme-head { display: flex; align-items: center; gap: 7px; font-size: 15px; font-weight: 800; color: #0f2744; }
        .theme-stk { font-size: 12.5px; font-weight: 700; color: #2563eb; margin-top: 4px; }
        .theme-sum { font-size: 13.5px; font-weight: 500; color: #020617; margin-top: 5px; line-height: 1.5; }
        .sec-split { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
        .sec-col { border-radius: 8px; overflow: hidden; border: 1.5px solid #cbd5e1; }
        .sec-col-h-bull { background: #dc2626; color: #fff; font-size: 15px; font-weight: 900; text-align: center; padding: 7px; }
        .sec-col-h-bear { background: #2563eb; color: #fff; font-size: 15px; font-weight: 900; text-align: center; padding: 7px; }
        .sec-col-b { padding: 12px; font-size: 14.5px; font-weight: 600; line-height: 1.65; color: #020617; }
        .news-item { display: flex; gap: 10px; align-items: flex-start; margin-bottom: 10px; }
        .news-num {
          width: 24px; height: 24px; border-radius: 50%; background: #dc2626; color: #fff;
          font-size: 13.5px; font-weight: 900; display: flex; align-items: center; justify-content: center; flex-shrink: 0; margin-top: 2px;
        }
        .news-hl { font-size: 15px; font-weight: 800; color: #dc2626; }
        .news-dt { font-size: 14px; font-weight: 500; color: #020617; line-height: 1.55; margin-top: 2px; }
        .strat-item { display: flex; gap: 10px; align-items: flex-start; margin-bottom: 10px; }
        .strat-t { font-size: 15px; font-weight: 800; color: #020617; }
        .strat-d { font-size: 14px; font-weight: 500; color: #020617; line-height: 1.55; margin-top: 2px; }
        table.tp { width: 100%; border-collapse: collapse; font-size: 13.8px; font-weight: 500; color: #020617; }
        table.tp th { background: #fff7ed; color: #9a3412; padding: 10px; border-bottom: 2px solid #fdba74; font-weight: 800; text-align: left; }
        table.tp td { padding: 9px 10px; border-bottom: 1px solid #e7e5e4; line-height: 1.5; vertical-align: top; }
        .tl-wrap { position: relative; padding-left: 18px; border-left: 2.5px solid #fdba74; margin-left: 8px; }
        .tl-row { position: relative; display: flex; gap: 12px; margin-bottom: 9px; font-size: 14.5px; font-weight: 500; align-items: baseline; }
        .tl-dot { position: absolute; left: -24px; top: 5px; width: 10px; height: 10px; border-radius: 50%; background: #ea580c; }
        .tl-date { width: 92px; flex-shrink: 0; font-weight: 800; color: #9a3412; }
        .tl-ev { color: #020617; line-height: 1.45; }
        .risk-row { display: flex; gap: 9px; align-items: flex-start; font-size: 14.5px; font-weight: 500; color: #020617; line-height: 1.55; margin-bottom: 8px; }
        .final-quote {
          background: linear-gradient(90deg, #292524 0%, #7c2d12 100%); color: #ffffff; border-radius: 10px; padding: 16px 20px;
          font-size: 18.5px; font-weight: 900; text-align: center; line-height: 1.5;
        }
        .final-chk { font-size: 16.5px; font-weight: 700; line-height: 1.7; color: #020617; }
        .bottom-bar {
          background: #1c1917; color: #fde68a; padding: 9px 16px;
          display: flex; justify-content: space-between; align-items: center; font-size: 12px; font-weight: 600;
        }
      </style>
    """

    def footer_bar(idx: int) -> str:
        return (
            f'<div class="bottom-bar">'
            f'<span>📊 데일리 증시 리포트 · {ymd_dot}</span>'
            f'<span>Card {idx} / 5 · 투자 참고용 자료</span>'
            f'</div>'
        )

    # --- CARD 1: 상단 배너 + 1 글로벌 브리핑 + 2 국내 포커스 ---
    metrics = gb.get("metrics") or []
    def m_cell(m, compact=False):
        return (
            f'<div class="m-cell" style="padding:{("7px 4px" if compact else "8px 6px")};">'
            f'<div class="m-top" style="font-size:{("11px" if compact else "12px")};">{_metric_icon(m.get("label"))} <span>{_esc(m.get("label"))}</span></div>'
            f'<div class="m-val" style="font-size:{("14px" if compact else "15.5px")};">{_esc(m.get("value"))}</div>'
            f'<div class="m-chg" style="color:{_chg_color(m.get("change"))};">{_esc(m.get("change"))}</div>'
            f'</div>'
        )
    r1_m = "".join(m_cell(m) for m in metrics[:5])
    r2_m = "".join(m_cell(m, compact=True) for m in metrics[5:11])
    r3_m = "".join(m_cell(m, compact=True) for m in metrics[11:17])
    gb_grid = (
        f'<div class="m-grid-5">{r1_m}</div>'
        + (f'<div class="m-grid-6">{r2_m}</div>' if r2_m else "")
        + (f'<div class="m-grid-6">{r3_m}</div>' if r3_m else "")
    )
    gb_hi = "".join(f'<li>{_colorize_numbers(h, highlight_key_nums=True)}</li>' for h in (gb.get("highlights") or [])[:3])
    df_bul = "".join(f'<li>{_colorize_numbers(b, highlight_key_nums=True)}</li>' for b in (df.get("bullets") or [])[:6])
    bands = df.get("expectedBands") or []
    if bands:
        band_str = " / ".join([f'{b.get("broker")} {b.get("band")}' for b in bands])
        df_bul += f'<li><strong style="color:#020617;">예상 밴드:</strong> {_colorize_numbers(band_str, highlight_key_nums=True)}</li>'

    card1_html = f"""<!doctype html><html><head><meta charset="utf-8">{card_css}</head><body>
      <div class="card-wrap">
        <div class="top-banner">
          <div class="brand-box"><div class="b1">📊 데일리 증시 리포트</div><div class="b2">국내·글로벌 리서치 통합본</div></div>
          <div class="title-center"><h1>📈 {ymd_dot} 데일리 증시 리포트</h1><p>국내외 증시 · 매크로 · 테마 · 전략 요약</p></div>
          <div class="count-pill">리서치 {total_count}건 취합</div>
        </div>
        <div class="stack">
          <div class="panel">
            <div class="p-head"><span class="p-num">1</span> 글로벌 브리핑</div>
            <div class="p-body">
              {gb_grid}
              <ul class="sq">{gb_hi}</ul>
              <div class="callout"><strong>💬 해설:</strong> {_colorize_numbers(gb.get("commentary", ""))}</div>
            </div>
          </div>
          <div class="panel">
            <div class="p-head"><span class="p-num">2</span> 국내 포커스</div>
            <div class="p-body">
              <ul class="sq">{df_bul}</ul>
              <div class="callout"><strong>🎯 핵심 코멘트:</strong> {_colorize_numbers(df.get("commentary", ""), highlight_key_nums=True)}</div>
            </div>
          </div>
        </div>
        {footer_bar(1)}
      </div></body></html>"""

    # --- CARD 2: 3 매크로 인사이트 + 4 오늘의 테마 스냅샷 (2열 그리드 카드 유지) ---
    mi_bul = "".join(f'<li>{_colorize_numbers(x, highlight_key_nums=True)}</li>' for x in (mi.get("bullets") or [])[:6])
    th_cards = "".join(
        f'<div class="theme-card">'
        f'<div class="theme-head">{_theme_svg(t.get("name"), i)}<span>{_esc(t.get("name"))}</span></div>'
        f'<div class="theme-stk">{_esc(t.get("stocks"))}</div>'
        f'<div class="theme-sum">{_colorize_numbers(t.get("summary"))}</div>'
        f'</div>'
        for i, t in enumerate((ts.get("themes") or [])[:8])
    )
    card2_html = f"""<!doctype html><html><head><meta charset="utf-8">{card_css}</head><body>
      <div class="card-wrap">
        <div class="stack">
          <div class="panel">
            <div class="p-head"><span class="p-num">3</span> 매크로 인사이트</div>
            <div class="p-body">
              <ul class="sq">{mi_bul}</ul>
              <div class="callout"><strong>📊 핵심 노트:</strong> {_colorize_numbers(mi.get("commentary", ""))}</div>
            </div>
          </div>
          <div class="panel">
            <div class="p-head"><span class="p-num">4</span> 오늘의 테마 스냅샷</div>
            <div class="p-body">
              <div class="grid2">{th_cards}</div>
              <div class="callout"><strong>🎯 한줄 요약:</strong> {_colorize_numbers(ts.get("commentary", ""))}</div>
            </div>
          </div>
        </div>
        {footer_bar(2)}
      </div></body></html>"""

    # --- CARD 3: 5 업종 뷰 + 6 뉴스 톱라인 + 7 전략 노트 ---
    news_html = "".join(
        f'<div class="news-item"><div class="news-num">{i}</div>'
        f'<div><div class="news-hl">{_colorize_numbers(n.get("headline"))}</div>'
        f'<div class="news-dt">{_colorize_numbers(n.get("detail"))}</div></div></div>'
        for i, n in enumerate((nt.get("items") or [])[:3], 1)
    )
    strat_html = "".join(
        f'<div class="strat-item">{_strategy_svg(i)}'
        f'<div><div class="strat-t">{_esc(s.get("title"))}</div>'
        f'<div class="strat-d">{_colorize_numbers(s.get("detail"))}</div></div></div>'
        for i, s in enumerate((sn.get("strategies") or [])[:3])
    )
    card3_html = f"""<!doctype html><html><head><meta charset="utf-8">{card_css}</head><body>
      <div class="card-wrap">
        <div class="stack">
          <div class="panel">
            <div class="p-head"><span class="p-num">5</span> 업종 뷰</div>
            <div class="p-body">
              <div class="sec-split">
                <div class="sec-col"><div class="sec-col-h-bull">▲ 강세 업종</div><div class="sec-col-b">{_esc(", ".join(sv.get("bullish") or []))}</div></div>
                <div class="sec-col"><div class="sec-col-h-bear">▼ 약세 업종</div><div class="sec-col-b">{_esc(", ".join(sv.get("bearish") or []))}</div></div>
              </div>
              <div class="callout"><strong>📊 업종 동향:</strong> {_colorize_numbers(sv.get("commentary", ""))}</div>
            </div>
          </div>
          <div class="grid2">
            <div class="panel">
              <div class="p-head"><span class="p-num">6</span> 뉴스 톱라인</div>
              <div class="p-body">
                <div>{news_html}</div>
                <div class="callout"><strong>💡 포인트:</strong> {_colorize_numbers(nt.get("commentary", ""))}</div>
              </div>
            </div>
            <div class="panel">
              <div class="p-head"><span class="p-num">7</span> 전략 노트</div>
              <div class="p-body">
                <div>{strat_html}</div>
                <div class="callout"><strong>🎯 전략 요약:</strong> {_colorize_numbers(sn.get("commentary", ""))}</div>
              </div>
            </div>
          </div>
        </div>
        {footer_bar(3)}
      </div></body></html>"""

    # --- CARD 4: 8 오늘의 추천 10선 ---
    tp_rows = "".join(
        f'<tr><td style="text-align:center;font-weight:800;color:#475569;">{i}</td>'
        f'<td style="font-weight:800;color:#020617;white-space:nowrap;">{_esc(r.get("stock"))}</td>'
        f'<td style="white-space:nowrap;"><div>{_esc(r.get("point"))}</div><strong style="color:#dc2626;">{_esc(r.get("targetPrice"))}</strong></td>'
        f'<td style="color:#0f172a;">{_colorize_numbers(r.get("brokerComment"))}</td></tr>'
        for i, r in enumerate((tp.get("rows") or [])[:10], 1)
    )
    card4_html = f"""<!doctype html><html><head><meta charset="utf-8">{card_css}</head><body>
      <div class="card-wrap">
        <div class="stack">
          <div class="panel">
            <div class="p-head"><span class="p-num">8</span> 오늘의 증권사 추천 10선 (Top Picks &amp; 목표가)</div>
            <div class="p-body">
              <table class="tp">
                <thead><tr><th style="width:42px;text-align:center;">No.</th><th>종목</th><th>포인트 / 목표가</th><th>증권사 코멘트</th></tr></thead>
                <tbody>{tp_rows}</tbody>
              </table>
              {f'<div class="callout"><strong>💬 추천주 코멘트:</strong> {_colorize_numbers(tp.get("commentary", ""))}</div>' if tp.get("commentary") else ""}
            </div>
          </div>
        </div>
        {footer_bar(4)}
      </div></body></html>"""

    # --- CARD 5: 9 주요 일정(타임라인 그대로) + 10 리스크 체크 + 최종 요약 ---
    sched_rows = "".join(
        f'<div class="tl-row"><div class="tl-dot"></div><div class="tl-date">{_esc(e.get("date"))}</div><div class="tl-ev">{_esc(e.get("event"))}</div></div>'
        for e in (ks.get("events") or [])[:9]
    )
    risk_rows = "".join(
        f'<div class="risk-row"><span style="color:#dc2626;font-size:16px;flex-shrink:0;">⚠️</span>'
        f'<div><strong style="color:#020617;">{_esc(r.get("category"))}:</strong> {_esc(r.get("detail"))}</div></div>'
        for r in (rc.get("risks") or [])[:4]
    )
    card5_html = f"""<!doctype html><html><head><meta charset="utf-8">{card_css}</head><body>
      <div class="card-wrap">
        <div class="stack">
          <div class="panel">
            <div class="p-head"><span class="p-num">9</span> 주요 일정</div>
            <div class="p-body">
              <div class="tl-wrap">{sched_rows}</div>
              {f'<div class="callout"><strong>📌 체크:</strong> {_colorize_numbers(ks.get("commentary", ""))}</div>' if ks.get("commentary") else ""}
            </div>
          </div>
          <div class="panel">
            <div class="p-head"><span class="p-num">10</span> 리스크 체크</div>
            <div class="p-body">
              <div>{risk_rows}</div>
              {f'<div class="callout">{_colorize_numbers(rc.get("commentary", ""))}</div>' if rc.get("commentary") else ""}
            </div>
          </div>
          <div class="panel">
            <div class="p-head" style="background:#0f766e;"><span class="p-num" style="color:#0f766e;">✓</span> 최종 요약</div>
            <div class="p-body">
              <div class="final-quote">“ {_esc(data.get("oneLineSummary"))} ”</div>
              <div class="final-chk">✅ {_colorize_numbers(data.get("finalConclusion", ""))}</div>
            </div>
          </div>
        </div>
        {footer_bar(5)}
      </div></body></html>"""

    card_urls = []
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        page = browser.new_page(viewport={"width": 900, "height": 1200}, device_scale_factor=2)
        for idx, ch in enumerate([card1_html, card2_html, card3_html, card4_html, card5_html], 1):
            fname = f"magazine_{target_date_str}_card_{idx}.png"
            fpath = os.path.join(out_dir, fname)
            page.set_content(ch, wait_until="networkidle")
            page.evaluate("() => document.fonts.ready")
            page.wait_for_timeout(250)
            page.locator(".card-wrap").screenshot(path=fpath)
            card_urls.append(f"/api/snapshots/{fname}")
        browser.close()
    return card_urls
