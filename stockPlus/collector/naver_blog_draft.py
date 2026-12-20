import base64
import json
import os
import re
import sys
from html import unescape
import requests
from playwright.sync_api import sync_playwright

COOKIES_PATH = "/app/snapshots/naver_cookies.json"

FONT_SIZE_MAP = {
    "1": "11px",
    "2": "13px",
    "3": "15px",
    "4": "18px",
    "5": "22px",
    "6": "26px",
    "7": "32px",
}


def html_to_plain_lines(html_text: str):
    if not html_text:
        return []
    text = re.sub(r"<br\s*/?>", "\n", html_text, flags=re.IGNORECASE)
    text = re.sub(r"</(p|div|li|h[1-6]|tr)>", "\n", text, flags=re.IGNORECASE)
    text = re.sub(r"<[^>]+>", "", text)
    text = unescape(text)
    return [line.rstrip() for line in text.splitlines()]


def normalize_rich_html(seg: str) -> str:
    if not seg:
        return ""
    # <font size="5" color="#..."> -> <span style="font-size:22px;color:#...;">
    def repl_font(m):
        attrs = m.group(1)
        styles = []
        sm = re.search(r'size=["\']?(\d)["\']?', attrs, flags=re.IGNORECASE)
        if sm and sm.group(1) in FONT_SIZE_MAP:
            styles.append(f"font-size:{FONT_SIZE_MAP[sm.group(1)]}")
        cm = re.search(r'color=["\']([^"\']+)["\']', attrs, flags=re.IGNORECASE)
        if cm:
            styles.append(f"color:{cm.group(1)}")
        st_m = re.search(r'style=["\']([^"\']+)["\']', attrs, flags=re.IGNORECASE)
        if st_m:
            styles.append(st_m.group(1))
        return f'<span style="{";".join(styles)}">'

    out = re.sub(r"<font\b([^>]*)>", repl_font, seg, flags=re.IGNORECASE)
    out = re.sub(r"</font>", "</span>", out, flags=re.IGNORECASE)
    # 다크모드 기본 var(--theme-text) 색상은 네이버 블로그 흰 배경용 검정으로 치환
    out = re.sub(r"color\s*:\s*var\(--theme-text\)\s*;?", "color:#111827;", out, flags=re.IGNORECASE)
    # 단락(div/p) 시작 시 직전 서식 색상이 번지지 않도록 기본 검정색(#111827) 명시
    out = re.sub(r"<(div|p)(\s+[^>]*)?>", r'<\1\2 style="color:#111827;">', out, flags=re.IGNORECASE)
    return out


def paste_rich_html(page, html_seg: str):
    clean_html = normalize_rich_html(html_seg)
    plain_text = "\n".join(html_to_plain_lines(clean_html)).strip()
    if not plain_text:
        return
    try:
        page.evaluate(
            """async ({ html, plain }) => {
                const htmlBlob = new Blob([html], { type: 'text/html' });
                const textBlob = new Blob([plain], { type: 'text/plain' });
                await navigator.clipboard.write([
                    new ClipboardItem({ 'text/html': htmlBlob, 'text/plain': textBlob })
                ]);
            }""",
            {"html": clean_html, "plain": plain_text},
        )
        page.keyboard.press("Control+v")
        page.wait_for_timeout(400)
        return
    except Exception:
        pass

    lines = html_to_plain_lines(clean_html)
    for idx, line in enumerate(lines):
        if line:
            page.keyboard.insert_text(line)
        if idx < len(lines) - 1:
            page.keyboard.press("Enter")


def resolve_image_file(src: str, idx: int):
    if not src:
        return None
    src = src.strip()
    try:
        if src.startswith("data:image/"):
            header, b64_data = src.split(",", 1)
            ext = "png"
            m = re.search(r"data:image/([a-zA-Z0-9+]+)", header)
            if m:
                ext = m.group(1).lower().replace("jpeg", "jpg")
            out_path = f"/tmp/nb_img_{idx}.{ext}"
            with open(out_path, "wb") as f:
                f.write(base64.b64decode(b64_data))
            return out_path

        if src.startswith("/api/"):
            url = f"http://127.0.0.1:8080{src}"
        elif src.startswith("/"):
            url = f"https://stockplus.158.180.66.45.nip.io{src}"
        elif src.startswith("http://") or src.startswith("https://"):
            url = src
        else:
            return None

        resp = requests.get(url, timeout=15)
        if resp.status_code == 200 and resp.content:
            ctype = resp.headers.get("Content-Type", "")
            ext = "png" if "png" in ctype else ("webp" if "webp" in ctype else "jpg")
            out_path = f"/tmp/nb_img_{idx}.{ext}"
            with open(out_path, "wb") as f:
                f.write(resp.content)
            return out_path
    except Exception:
        return None
    return None


def main():
    if len(sys.argv) < 2:
        print(json.dumps({"status": "ERROR", "message": "Draft JSON path required"}, ensure_ascii=False))
        return

    draft_path = sys.argv[1]
    if not os.path.exists(draft_path):
        print(json.dumps({"status": "ERROR", "message": "Draft file not found"}, ensure_ascii=False))
        return

    if not os.path.exists(COOKIES_PATH):
        print(json.dumps({"status": "LOGIN_REQUIRED", "message": "네이버 세션 쿠키(NID_AUT, NID_SES)가 등록되지 않았습니다."}, ensure_ascii=False))
        return

    with open(draft_path, "r", encoding="utf-8") as f:
        draft = json.load(f)

    with open(COOKIES_PATH, "r", encoding="utf-8") as f:
        cookie_cfg = json.load(f)

    nid_aut = (cookie_cfg.get("nidAut") or "").replace("NID_AUT=", "").strip(" ;\r\n\t")
    nid_ses = (cookie_cfg.get("nidSes") or "").replace("NID_SES=", "").strip(" ;\r\n\t")
    if not nid_aut or not nid_ses:
        print(json.dumps({"status": "LOGIN_REQUIRED", "message": "NID_AUT 또는 NID_SES 값이 비어 있습니다."}, ensure_ascii=False))
        return

    title = draft.get("title") or "투자일지"
    raw_html = draft.get("content") or ""
    segments = re.split(r"(<img\b[^>]*>)", raw_html, flags=re.IGNORECASE)
    temp_images = []

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, args=["--disable-dev-shm-usage", "--no-sandbox"])
        context = browser.new_context(
            user_agent="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
            viewport={"width": 1280, "height": 900},
            permissions=["clipboard-read", "clipboard-write"],
        )
        context.add_cookies([
            {"name": "NID_AUT", "value": nid_aut, "domain": ".naver.com", "path": "/"},
            {"name": "NID_SES", "value": nid_ses, "domain": ".naver.com", "path": "/"},
        ])
        page = context.new_page()
        page.set_default_timeout(20000)

        try:
            page.goto("https://blog.naver.com/GoBlogWrite.naver", wait_until="domcontentloaded", timeout=25000)
            page.wait_for_timeout(3000)

            if "nid.naver.com" in page.url or "nidlogin" in page.url:
                print(json.dumps({"status": "LOGIN_REQUIRED", "message": "네이버 세션이 만료되었습니다. 쿠키를 다시 등록해 주세요."}, ensure_ascii=False))
                return

            target = page
            if page.locator("iframe#mainFrame").count() > 0:
                target = page.frame_locator("iframe#mainFrame")

            try:
                cancel_btn = target.locator("button.se-popup-button-cancel").first
                if cancel_btn.is_visible(timeout=2000):
                    cancel_btn.click()
                    page.wait_for_timeout(400)
            except Exception:
                pass

            # 제목 입력
            title_loc = target.locator(".se-documentTitle .se-text-paragraph, .se-title-text").first
            title_loc.click()
            page.keyboard.insert_text(title)
            page.wait_for_timeout(300)

            # 본문 클릭 후 서식(HTML) + 이미지 순차 입력
            body_loc = target.locator(".se-component.se-text .se-text-paragraph").last
            body_loc.click()

            img_idx = 0
            for seg in segments:
                if not seg:
                    continue
                if seg.lower().startswith("<img"):
                    m = re.search(r'src=["\']([^"\']+)["\']', seg, flags=re.IGNORECASE)
                    if m:
                        img_path = resolve_image_file(m.group(1), img_idx)
                        img_idx += 1
                        if img_path:
                            temp_images.append(img_path)
                            try:
                                with page.expect_file_chooser(timeout=8000) as fc_info:
                                    target.locator("button.se-image-toolbar-button, button[data-name='image']").first.click(force=True)
                                fc_info.value.set_files(img_path)
                                page.wait_for_timeout(2500)
                                page.keyboard.press("Enter")
                            except Exception:
                                pass
                else:
                    paste_rich_html(page, seg)

            page.wait_for_timeout(500)

            # 임시저장 버튼 클릭
            save_btn = target.locator("button[data-click-area='tpb.save'], button:has-text('저장')").first
            save_btn.evaluate("el => el.click()")
            page.wait_for_timeout(2500)

            print(json.dumps({"status": "SUCCESS", "message": "네이버 블로그 임시저장 완료! (서식·이미지 포함) 블로그에서 임시저장 글을 열어 발행해 주세요."}, ensure_ascii=False))
        except Exception as e:
            print(json.dumps({"status": "ERROR", "message": f"자동 임시저장 중 오류: {str(e)}"}, ensure_ascii=False))
        finally:
            for p_img in temp_images:
                try:
                    os.remove(p_img)
                except Exception:
                    pass
            try:
                os.remove(draft_path)
            except Exception:
                pass
            browser.close()


if __name__ == "__main__":
    main()
