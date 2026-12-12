"""
Tests gegen die echte Deploy-Ausgabe (eine einzige index.html mit eingebetteten
Skripten, CSP per Hash, Secrets eingesetzt).
"""
import re

import pytest
from playwright.sync_api import expect

from conftest import PIN, SB, FakeSupabase, enter_pin, login, tap


@pytest.fixture
def site(browser, built_url):
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, has_touch=True, locale="de-DE")
    page = ctx.new_page()
    errors, foreign = [], []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: m.type == "error" and errors.append(m.text))
    sb = FakeSupabase()
    page.route(f"{SB}/**", sb.handle)
    page.route(re.compile(r"^https?://(?!127\.0\.0\.1|kasse-test\.supabase\.co).*"),
               lambda r: (foreign.append(r.request.url), r.abort()))
    page.goto(built_url + "/")
    page.errs = errors
    yield page, sb, built_url
    assert not errors, errors
    assert not foreign, foreign
    ctx.close()


def test_nur_eine_html_datei_wird_geladen(site):
    page, _, url = site
    resources = page.evaluate("performance.getEntriesByType('resource').map(e => e.name)")
    local = [r for r in resources if r.startswith(url) and not r.endswith((".svg", ".webmanifest"))]
    assert local == [], f"Zusätzliche Dateien geladen: {local}"


def test_gebaute_seite_funktioniert_komplett(site):
    page, sb, _ = site
    enter_pin(page, PIN)
    expect(page.locator("#app")).to_be_visible()
    expect(page.locator('[data-id="gluehwein-rot"] .price')).to_have_text("3,00\xa0€")   # aus Supabase
    login(page)
    page.wait_for_timeout(200)
    tap(page, "gluehwein-rot", 2)
    page.click("#done")
    page.wait_for_timeout(500)
    assert len(sb.sales) == 1


def test_gebaute_seite_falsches_passwort(site):
    page, _, _ = site
    enter_pin(page, "000000")
    page.wait_for_timeout(500)
    expect(page.locator("#app")).to_be_hidden()


def test_csp_der_gebauten_seite(site):
    page, _, url = site
    html = page.content()
    csp = re.search(r'Content-Security-Policy" content="([^"]+)"', html).group(1)
    assert "'unsafe-inline'" not in csp and "'unsafe-eval'" not in csp
    assert f"connect-src 'self' {SB};" in csp, csp       # nur das eigene Projekt
    assert csp.count("'sha256-") == 6                    # 5 Skripte + 1 Stylesheet
    # Eingeschleustes Inline-Skript wird blockiert
    page.evaluate("""() => { const s = document.createElement('script');
                             s.textContent = 'window.__pwn = 1'; document.head.append(s); }""")
    assert page.evaluate("window.__pwn") is None
    # Fremde Supabase-Projekte sind ebenfalls gesperrt
    blocked = page.evaluate("""async () => {
        try { await fetch('https://anderes-projekt.supabase.co/rest/v1/'); return false; } catch { return true; }
    }""")
    assert blocked
    assert page.errs and all("Content Security Policy" in e or "Refused to connect" in e for e in page.errs), page.errs
    page.errs.clear()   # das waren die absichtlich ausgelösten Blockaden


def test_kein_passwort_in_der_ausgelieferten_datei(built_url):
    import urllib.request
    html = urllib.request.urlopen(built_url + "/index.html").read().decode()
    assert PIN not in html
    assert re.search(r'"hash": "[0-9a-f]{64}"', html) and re.search(r'"salt": "[0-9a-f]{32}"', html)


# ---------------------------------------------------------------- Branch-Vorschau

@pytest.fixture(scope="module")
def site_with_preview(tmp_path_factory):
    """Hauptseite + Vorschau unter derselben Adresse – wie auf GitHub Pages."""
    import build
    from conftest import ANON_KEY, _serve
    out = tmp_path_factory.mktemp("pages")
    build.build(str(out), {"KASSE_PASSWORD": PIN, "SUPABASE_URL": SB, "SUPABASE_ANON_KEY": ANON_KEY}, "main0001")
    build.build(str(out / "preview" / "feature-x"),
                {"KASSE_PASSWORD": "4711", "SUPABASE_URL": SB, "SUPABASE_ANON_KEY": ANON_KEY}, "prev0001", "feature-x")
    srv, url = _serve(out)
    yield url
    srv.shutdown()


def test_vorschau_ist_markiert_und_getrennt(browser, site_with_preview):
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, has_touch=True)
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    sb = FakeSupabase()
    page.route(f"{SB}/**", sb.handle)

    # Hauptseite entsperren und einen Verkauf offline vormerken
    page.goto(site_with_preview + "/")
    enter_pin(page, PIN)
    expect(page.locator("#app")).to_be_visible()
    expect(page.locator(".preview-banner")).to_have_count(0)
    login(page)
    page.wait_for_timeout(200)
    sb.offline = True
    tap(page, "kinderpunsch")
    page.click("#done")

    # Vorschau: eigenes Passwort, eigener Speicher, deutlich markiert
    page.goto(site_with_preview + "/preview/feature-x/")
    expect(page.locator(".preview-banner")).to_contain_text("VORSCHAU")
    expect(page.locator(".preview-banner")).to_contain_text("feature-x")
    assert page.title().startswith("[VORSCHAU feature-x]")
    expect(page.locator("#lock")).to_be_visible()          # Entsperrung von main gilt hier nicht
    enter_pin(page, PIN)                                    # main-Passwort funktioniert nicht
    page.wait_for_timeout(400)
    expect(page.locator("#app")).to_be_hidden()
    enter_pin(page, "4711")
    expect(page.locator("#app")).to_be_visible()
    expect(page.locator("#syncBtn")).to_have_attribute("data-state", "warn")   # nicht angemeldet
    assert page.evaluate("JSON.parse(localStorage.getItem('jfw-kasse@feature-x:outbox') || '[]').length") == 0
    # Die offene Verkauf der Hauptseite ist unberührt
    assert page.evaluate("JSON.parse(localStorage.getItem('jfw-kasse:outbox') || '[]').length") == 1
    assert not errors, errors
    ctx.close()


def test_gebaute_auswertung(browser, built_url):
    ctx = browser.new_context(viewport={"width": 390, "height": 844})
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    sb = FakeSupabase()
    page.route(f"{SB}/**", sb.handle)
    page.goto(built_url + "/auswertung/")
    csp = re.search(r'Content-Security-Policy" content="([^"]+)"', page.content()).group(1)
    assert csp.count("'sha256-") == 5 and "'unsafe-inline'" not in csp
    assert f"connect-src 'self' {SB};" in csp
    resources = page.evaluate("performance.getEntriesByType('resource').map(e => e.name)")
    assert not [r for r in resources if r.endswith((".js", ".css"))], resources
    page.fill("#email", "admin@test.de")
    page.fill("#password", "admin-pw")
    page.click("#loginForm button[type=submit]")
    expect(page.locator("#results")).to_be_visible()
    assert not errors, errors
    ctx.close()


def test_offline_nach_dem_laden_und_beim_neu_laden(browser, built_url):
    """Seite laden → Internet aus → weiterverkaufen → neu laden → Internet an → wird gesendet."""
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, service_workers="allow")
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    sb = FakeSupabase()
    ctx.route(f"{SB}/**", sb.handle)
    page.goto(built_url + "/")
    page.evaluate("navigator.serviceWorker.ready.then(() => true)")
    page.reload()                                   # jetzt kontrolliert der Service Worker die Seite
    enter_pin(page, PIN)
    expect(page.locator("#app")).to_be_visible()
    login(page)
    page.wait_for_timeout(300)

    # Internet aus
    ctx.set_offline(True)
    sb.offline = True
    tap(page, "gluehwein-rot", 2)
    page.click("#done")
    tap(page, "kinderpunsch")
    page.click("#done")
    expect(page.locator("#syncCount")).to_have_text("2")

    # Neu laden OHNE Internet → kommt aus dem Offline-Speicher
    page.reload()
    expect(page.locator("#app")).to_be_visible()               # Entsperrung gilt im Tab weiter
    expect(page.locator('[data-id="gluehwein-rot"] .price')).to_have_text("3,00\xa0€")   # letzte Preisliste
    expect(page.locator("#syncCount")).to_have_text("2")       # nichts verloren
    tap(page, "brettchen")
    page.click("#done")
    expect(page.locator("#syncCount")).to_have_text("3")

    # Internet wieder an → alles wird automatisch gesendet
    sb.offline = False
    ctx.set_offline(False)
    for _ in range(100):
        if len(sb.sales) == 3:
            break
        page.wait_for_timeout(100)
    assert len(sb.sales) == 3
    expect(page.locator("#syncCount")).to_have_text("")
    assert not errors, errors
    ctx.close()
