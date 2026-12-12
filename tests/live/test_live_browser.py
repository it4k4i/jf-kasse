"""
Echter Browser gegen das Live-Deployment: Lädt die Seite fehlerfrei (CSP-Hashes passen),
blockiert eingeschleusten Code, lehnt falsche PIN ab.
"""
import pytest

pw = pytest.importorskip("playwright.sync_api")


import os


def new_context(browser, target):
    ctx = browser.new_context(service_workers="block")
    if os.environ.get("LIVE_SUPABASE_OVERRIDE") and target.sb_url:
        ctx.route(target.sb_url + "/**", lambda r: r.abort())   # nur in den Selbsttests des Scanners
    return ctx


@pytest.fixture(scope="module")
def browser():
    with pw.sync_playwright() as p:
        b = p.chromium.launch()
        yield b
        b.close()


@pytest.mark.parametrize("page_path", ["", "auswertung/"])
def test_seite_laedt_ohne_fehler_und_blockiert_injection(target, browser, page_path):
    ctx = new_context(browser, target)
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: m.type == "error" and "Content Security Policy" in m.text and errors.append(m.text))
    page.goto(target.base + page_path, wait_until="load")
    page.wait_for_timeout(500)
    assert not errors, f"Fehler beim Laden (z. B. CSP-Hash passt nicht): {errors}"
    errors.clear()
    page.evaluate("""() => { const s = document.createElement('script');
                             s.textContent = 'window.__pwn = 1'; document.head.append(s); }""")
    assert page.evaluate("window.__pwn") is None, "Eingeschleustes Skript wurde ausgeführt"
    ctx.close()


def test_falsche_pin_wird_abgelehnt(target, browser):
    ctx = new_context(browser, target)
    page = ctx.new_page()
    page.goto(target.base)
    for k in "0000000":
        page.click(f'[data-k="{k}"]')
    page.click('[data-k="ok"]')
    page.wait_for_timeout(800)
    assert page.is_hidden("#app")
    ctx.close()
