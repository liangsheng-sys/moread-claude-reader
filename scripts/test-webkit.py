"""Mobile WebKit smoke test through the local phone gateway. No Tailscale or model calls."""
import json
import os
from pathlib import Path
import socket
import subprocess
import tempfile
import time
import urllib.request

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
PORT = 18756
URL = f"http://127.0.0.1:{PORT + 1}"


def fetch(path):
    with urllib.request.urlopen(URL + path, timeout=3) as response:
        return json.load(response)


def run(data):
    deadline = time.monotonic() + 55
    while time.monotonic() < deadline:
        try:
            books = fetch("/api/books")["books"]
            if len(books) == 2 and all(b.get("sectionCount") for b in books):
                break
        except (OSError, KeyError):
            pass
        time.sleep(0.25)
    else:
        raise RuntimeError("Phone gateway or test book not ready")
    txt = next(b for b in books if b["format"] == "txt")
    pdf = next(b for b in books if b["format"] == "pdf")
    with sync_playwright() as pw:
        browser = pw.webkit.launch(executable_path=os.getenv("MOREAD_WEBKIT") or None)
        print("WebKit", browser.version, flush=True)
        page = browser.new_page(**pw.devices["iPhone 13"], locale="zh-CN")
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.set_default_timeout(15000)
        try:
            page.goto(URL + "/")
            manifest = page.locator('link[rel="manifest"]').get_attribute("href")
            assert manifest == "/m/reader.webmanifest"
            response = page.request.get(URL + manifest)
            assert response.ok and response.headers["content-type"].startswith("application/manifest+json")
            assert response.json()["start_url"] == "/m/" and response.json()["display"] == "standalone"
            # A stale shell must revalidate on return. Matching versions can use a 304.
            shell = page.request.get(URL + "/m/reader.js", headers={"If-None-Match": '"previous-build"'})
            assert shell.status == 200 and shell.headers["cache-control"] == "no-cache"
            assert page.request.get(URL + "/m/reader.js", headers={"If-None-Match": shell.headers["etag"]}).status == 304
            page.locator(f".bk[href*='{txt['id']}']").tap()
            page.wait_for_url("**/m/reader.html*")
            page.locator("#wait").wait_for(state="hidden")
            page.wait_for_function("document.querySelector('foliate-view')?.lastLocation?.range?.toString().length > 0")
            # Programmatic selection exercises the WebKit range and real touch toolbar.
            page.evaluate("""() => {
                const doc = document.querySelector('foliate-view').renderer.getContents()[0].doc
                const walker = doc.createTreeWalker(doc.body, 4)
                for (let n; (n = walker.nextNode());) {
                    const i = n.nodeValue.indexOf('信封上写着')
                    if (i < 0) continue
                    const range = doc.createRange()
                    range.setStart(n, i)
                    range.setEnd(n, i + 9)
                    doc.getSelection().removeAllRanges()
                    doc.getSelection().addRange(range)
                    return
                }
                throw Error('Missing fixture paragraph')
            }""")
            page.locator("#sel:not([hidden]) [data-color]").first.tap()
            page.locator("#sel").wait_for(state="hidden")
            page.wait_for_function("async url => (await (await fetch(url)).json()).length === 1",
                                   arg="/api/books/" + txt["id"] + "/annotations")
            page.touchscreen.tap(355, 370)
            page.wait_for_function("parseInt(document.querySelector('#pct').textContent) > 0")
            page.wait_for_timeout(2300)
            assert fetch("/api/books/" + txt["id"])["progress"]["fraction"] > 0
            page.touchscreen.tap(195, 370)
            page.locator("[data-key=chat]").tap()
            page.locator("[data-group]").tap()
            page.locator("[data-choose]").select_option("pi")
            page.locator("[data-add-member]").tap()
            page.locator("[data-remove-member]").wait_for()
            page.locator(".guest-dialog [data-close]").tap()
            page.locator("[data-group]").filter(has_text="Pi").wait_for()
            question = page.locator(".sheet .ask textarea")
            question.fill("@")
            page.locator(".mention-menu button").filter(has_text="@Pi").tap()
            page.wait_for_function("document.querySelector('.sheet .ask textarea').value === '@Pi '")
            question.fill("@Pi hello")
            page.locator(".sheet .send").tap()
            page.locator(".bub").filter(has_text="Pi-1").locator(".who-name").filter(has_text="Pi").wait_for()
            page.locator("[data-group]").tap()
            page.locator("[data-remove-member]").tap()
            page.locator("[data-remove-member]").wait_for(state="detached")
            page.locator(".guest-dialog [data-close]").tap()
            assert not fetch("/api/group")["members"]
            page.wait_for_function("!document.querySelector('[data-group]').textContent.includes('Pi')")
            # A returning Pi can explicitly catch up with the selected excerpts.
            page.locator("[data-group]").tap()
            page.locator("[data-choose]").select_option("pi")
            page.locator("[data-catchup]").select_option("2")
            page.locator("[data-excerpts]").filter(has_text="Pi-1").wait_for()
            assert page.locator(".guest-dialog").evaluate("e => e.scrollWidth <= e.clientWidth")
            page.locator("[data-add-member]").tap()
            page.locator("[data-remove-member]").wait_for()
            page.locator(".guest-dialog [data-close]").tap()
            page.locator("[data-group]").filter(has_text="Pi").wait_for()
            question.fill("@Pi again")
            page.locator(".sheet .send").tap()
            page.locator(".bub").filter(has_text="Pi-1").nth(1).wait_for()
            last = json.loads((data / "calls").read_text(encoding="utf-8").splitlines()[-1])
            assert [entry["text"] for entry in last["primer"]] == ["@Pi hello", "Pi-1"]
            page.locator("[data-group]").tap()
            page.locator("[data-remove-member]").tap()
            page.locator("[data-remove-member]").wait_for(state="detached")
            page.locator(".guest-dialog [data-close]").tap()
            page.wait_for_function("!document.querySelector('[data-group]').textContent.includes('Pi')")
            page.locator(".sheet .ask textarea").fill("Test question")
            page.locator(".sheet .send").tap()
            page.locator(".bub").filter(has_text="Test question").wait_for()
            base = "/api/books/" + txt["id"]
            assert fetch(base + "/messages")[-1]["text"] == "Test question"
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
            page.go_back()
            page.locator("#sheetWrap").wait_for(state="hidden")
            page.reload()
            page.locator("#wait").wait_for(state="hidden")
            page.wait_for_function("!JSON.parse(localStorage.getItem('m.outbox') || '[]').length")
            before = fetch(base)["progress"]["fraction"]
            assert before > 0
            page.wait_for_function("document.querySelector('foliate-view')?.lastLocation?.range?.toString().length > 0")
            # Reload before the debounced position save fires.
            page.touchscreen.tap(355, 370)
            page.wait_for_timeout(450)
            page.reload()
            page.locator("#wait").wait_for(state="hidden")
            page.wait_for_function("!JSON.parse(localStorage.getItem('m.outbox') || '[]').length")
            assert fetch(base)["progress"]["fraction"] > before
            # The phone turns back a page offline. On the desktop the reader returns to
            # the later page. A replay confirmation must not replace the jump action.
            page.wait_for_function("document.querySelector('foliate-view')?.lastLocation?.range?.toString().length > 0")
            page.wait_for_timeout(2000)
            later = fetch(base)["progress"]
            page.context.set_offline(True)
            page.touchscreen.tap(30, 370)
            page.wait_for_function("""fraction => JSON.parse(localStorage.getItem('m.outbox') || '[]')
                .some(o => o.kind === 'pos' && o.tried && o.body.fraction < fraction)""", arg=later["fraction"])
            desktop = {k: later[k] for k in ("section", "fraction", "cfi", "label")}
            desktop["tocLabel"] = "电脑记录"
            req = urllib.request.Request(f"http://127.0.0.1:{PORT}" + base + "/progress",
                                         data=json.dumps(desktop).encode(), headers={"Content-Type": "application/json"})
            with urllib.request.urlopen(req, timeout=5) as response:
                assert json.load(response)["at"]
            page.context.set_offline(False)
            page.wait_for_function("!JSON.parse(localStorage.getItem('m.outbox') || '[]').length")
            assert fetch(base)["progress"]["cfi"] == later["cfi"]
            jump = page.locator(".m-toast button").filter(has_text="跳过去")
            assert jump.is_visible(), page.locator(".m-toast").all_text_contents()
            jump.tap()
            page.wait_for_function("f => Math.abs(window.moreadViewer().getPosition().fraction - f) < 0.002",
                                   arg=later["fraction"])
            page.wait_for_timeout(2000)
            assert fetch(base)["progress"]["cfi"] == page.evaluate("window.moreadViewer().getPosition().cfi") == later["cfi"]
            # Rotate and add a bookmark offline. Only one write may reach the server.
            page.set_viewport_size({"width": 844, "height": 390})
            page.wait_for_function("innerWidth > innerHeight && document.documentElement.scrollWidth <= innerWidth")
            # Simulate asymmetric camera cutouts on landscape screens.
            page.add_style_tag(content=":root { --safe-l: 58px; --safe-r: 48px; }")
            bounds = page.locator("#rd").bounding_box()
            assert bounds["x"] == 58 and bounds["width"] == 844 - 58 - 48, bounds
            page.touchscreen.tap(422, 195)
            page.locator("#mark").wait_for()
            page.context.set_offline(True)
            page.locator("#mark").tap()
            page.wait_for_function("JSON.parse(localStorage.getItem('m.outbox') || '[]').some(x => x.kind === 'bm+' || x.url.endsWith('/bookmarks'))")
            assert not fetch(base + "/knowledge")["bookmarks"]
            page.context.set_offline(False)
            page.wait_for_function("!JSON.parse(localStorage.getItem('m.outbox') || '[]').length")
            assert len(fetch(base + "/knowledge")["bookmarks"]) == 1
            page.locator("#search").tap()
            search = page.locator("#sq")
            search.fill("日期")
            panel = page.locator(".sheet").bounding_box()
            assert panel["x"] >= 58 and panel["x"] + panel["width"] <= 844 - 48, panel
            search.evaluate("""el => el.dispatchEvent(new KeyboardEvent('keydown',
                {key: 'Enter', bubbles: true, isComposing: true}))""")
            assert search.evaluate("el => document.activeElement === el"), "IME commit submitted search"
            with page.expect_response(lambda res: "/search?q=" in res.url, timeout=5000) as sent:
                search.press("Enter")
            assert sent.value.ok and sent.value.json()["exact"], (sent.value.url, sent.value.status, sent.value.text()[:150])
            page.locator(".sheet [data-h]").first.wait_for()
            page.set_viewport_size({"width": 390, "height": 844})
            page.goto(URL + "/m/reader.html?id=" + pdf["id"])
            page.locator(".pdfViewer .page canvas").first.wait_for(timeout=25000)
            page.wait_for_function("document.querySelector('#loc').textContent.includes('1 / 1')")
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
            assert not errors, errors
            print("OK: manifest, cache, EPUB, highlight, group chat, progress conflict and jump, rotation, safe areas, IME, offline bookmark replay and PDF")
        finally:
            if errors:
                print(errors)
            browser.close()


if __name__ == "__main__":
    for port in [PORT, PORT + 1]:
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", port))
    with tempfile.TemporaryDirectory(prefix="moread-webkit-") as tmp:
        data = Path(tmp)
        lib = data / "library"
        lib.mkdir()
        (lib / "test.txt").write_text("第一章 来信\n" + "信封上写着昨天的日期。\n" * 120, encoding="utf-8")
        pdf = subprocess.check_output(["node", "--input-type=module", "-e",
                        "import { samplePdf } from './scripts/sample-pdf.mjs'; process.stdout.write(samplePdf())"],
                       cwd=ROOT)
        (lib / "page.pdf").write_bytes(pdf)
        (data / "settings.json").write_text(json.dumps({
            "remote": {"enabled": True}, "reminders": {"enabled": False},
            "update": {"autoCheck": False}, "proactive": {"chapterAnnotations": False}
        }), encoding="utf-8")
        env = dict(os.environ, MOREAD_NO_EMBEDDING="1", MOREAD_DATA_DIR=tmp, MOREAD_LIBRARY_DIR=str(lib),
                   MOREAD_PORT=str(PORT), MOREAD_REMOTE_DIR=str(data / "remote"),
                   MOREAD_TEST_REMOTE=str(ROOT / "scripts/fake-remote.mjs"),
                   MOREAD_TEST_PI=str(ROOT / "scripts/test-group.mjs"), MOREAD_TEST_CALLS=str(data / "calls"),
                   MOREAD_FAKE_REMOTE_PORT=str(PORT + 1))
        server = subprocess.Popen(["node", "server/index.js"], cwd=ROOT, env=env,
                                  stdout=subprocess.DEVNULL, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        try:
            run(data)
        finally:
            server.terminate()
            server.wait(timeout=10)
            time.sleep(0.6)
