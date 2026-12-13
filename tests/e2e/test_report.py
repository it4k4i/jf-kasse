"""Browser-Tests der Auswertungsseite (/auswertung/)."""
import datetime as dt

import pytest
from playwright.sync_api import expect

from conftest import collect_coverage, open_kasse, start_coverage

XSS = '<img src=x onerror="window.__xss=1">'


@pytest.fixture(params=[{"width": 390, "height": 844}, {"width": 1180, "height": 820}], ids=["handy", "tablet"])
def page(browser, request):
    ctx = browser.new_context(viewport=request.param, has_touch=True, locale="de-DE", service_workers="block", accept_downloads=True)
    p = ctx.new_page()
    cdp = start_coverage(ctx, p)
    yield p
    collect_coverage(cdp)
    assert not p.errors, p.errors
    assert not p.foreign, p.foreign
    ctx.close()


def open_report(page, base_url, sb=None, domain=""):
    return open_kasse(page, base_url, sb, unlock=False, path="auswertung/index.html", domain=domain)


def report_login(page, email="admin@test.de", password="admin-pw"):
    page.fill("#email", email)
    page.fill("#password", password)
    page.click("#loginForm button[type=submit]")


def today():
    return dt.date.today().isoformat()


def test_ohne_supabase_nur_hinweis(page, base_url):
    open_report(page, base_url)
    expect(page.locator("#notConfigured")).to_be_visible()
    expect(page.locator("#loginForm")).to_be_hidden()


def test_falsches_passwort(page, base_url, sb):
    open_report(page, base_url, sb)
    report_login(page, password="falsch")
    expect(page.locator("#loginError")).to_have_text("E-Mail oder Passwort falsch")
    expect(page.locator("#reportView")).to_be_hidden()


def test_kasse_sieht_keine_auswertung(page, base_url, sb):
    open_report(page, base_url, sb)
    report_login(page, email="kasse@test.de", password="richtig")
    expect(page.locator("#status")).to_contain_text("Kein Zugriff")
    expect(page.locator("#results")).to_be_hidden()


def test_auswertung_heute_und_kennzahlen(page, base_url, sb):
    open_report(page, base_url, sb)
    report_login(page)
    expect(page.locator("#results")).to_be_visible()
    assert sb.report_calls[-1] == {"p_from": today(), "p_to": today(), "p_time_from": "00:00", "p_time_to": "00:00",
                                   "p_bucket_minutes": 15}
    expect(page.locator("#kpis")).to_contain_text("42,50\xa0€")
    expect(page.locator("#kpis")).to_contain_text("15 raus · 2 zurück")
    expect(page.locator("#kpis")).to_contain_text("13 offen")
    expect(page.locator("#itemTable tbody tr")).to_have_count(2)
    expect(page.locator("#hourChart .vbar")).to_have_count(24)
    expect(page.locator("#dayTable tbody")).to_contain_text("12.12.2026")
    # Passwort nirgends gespeichert, Token nur für diesen Tab
    assert "admin-pw" not in page.evaluate("JSON.stringify(localStorage) + JSON.stringify(sessionStorage)")
    assert page.evaluate("Object.keys(localStorage).some(k => k.includes('report'))") is False


def test_schnellwahl_und_eigener_zeitraum(page, base_url, sb):
    open_report(page, base_url, sb)
    report_login(page)
    expect(page.locator("#results")).to_be_visible()

    page.click('[data-preset="7days"]')
    page.wait_for_timeout(200)
    start = (dt.date.today() - dt.timedelta(days=6)).isoformat()
    assert sb.report_calls[-1]["p_from"] == start and sb.report_calls[-1]["p_to"] == today()

    page.click('[data-preset="yesterday"]')
    page.wait_for_timeout(200)
    y = (dt.date.today() - dt.timedelta(days=1)).isoformat()
    assert sb.report_calls[-1]["p_from"] == y == sb.report_calls[-1]["p_to"]

    # Tag X von 17:00 bis 20:30
    page.fill("#fromDate", "2026-12-12")
    page.fill("#toDate", "2026-12-12")
    page.fill("#timeFrom", "17:00")
    page.fill("#timeTo", "20:30")
    page.click("#showBtn")
    page.wait_for_timeout(200)
    assert sb.report_calls[-1] == {"p_from": "2026-12-12", "p_to": "2026-12-12", "p_time_from": "17:00", "p_time_to": "20:30",
                                   "p_bucket_minutes": 15}


def test_ungueltiger_zeitraum_wird_nicht_gesendet(page, base_url, sb):
    open_report(page, base_url, sb)
    report_login(page)
    expect(page.locator("#results")).to_be_visible()
    n = len(sb.report_calls)
    page.fill("#fromDate", "2026-12-12")
    page.fill("#toDate", "2026-12-01")
    page.click("#showBtn")
    expect(page.locator("#filterError")).to_have_text("„Bis“ liegt vor „Von“")
    # Manipuliertes Feld (z. B. über DevTools) wird ebenfalls abgefangen
    page.evaluate("""() => { const i = document.querySelector('#toDate'); i.type = 'text'; i.value = "2026-12-31'; drop table sales;--"; }""")
    page.click("#showBtn")
    expect(page.locator("#filterError")).to_have_text("Bitte gültiges Datum wählen")
    page.evaluate("""() => { const i = document.querySelector('#toDate'); i.type = 'date'; i.value = '2026-12-31';
                             const t = document.querySelector('#timeFrom'); t.type = 'text'; t.value = '25:99'; }""")
    page.click("#showBtn")
    expect(page.locator("#filterError")).to_have_text("Bitte gültige Uhrzeit wählen (HH:MM)")
    assert len(sb.report_calls) == n


def test_xss_aus_der_datenbank_bleibt_text(page, base_url, sb):
    sb.report_data["items"] = [{"item_id": "x", "name": XSS, "qty": 1, "cents": 100}]
    sb.report_data["devices"] = [{"device": XSS, "sales": 1, "total_cents": 100}]
    sb.report_data["days"] = [{"day": "<b>kaputt</b>", "sales": "x", "qty": None, "total_cents": "abc"}]
    open_report(page, base_url, sb)
    report_login(page)
    expect(page.locator("#itemTable tbody")).to_contain_text(XSS)
    expect(page.locator("#deviceTable tbody")).to_contain_text(XSS)
    expect(page.locator("#dayTable tbody")).to_contain_text("?")
    page.wait_for_timeout(300)
    assert page.evaluate("window.__xss") is None
    assert page.locator("#results img").count() == 0


def test_csv_export_schuetzt_vor_formel_injection(page, base_url, sb):
    sb.report_data["items"] = [
        {"item_id": "a", "name": "=HYPERLINK(\"http://evil\")", "qty": 2, "cents": 500},
        {"item_id": "b", "name": "Glühwein; heiß", "qty": 1, "cents": 250},
    ]
    open_report(page, base_url, sb)
    report_login(page)
    expect(page.locator("#results")).to_be_visible()
    with page.expect_download() as d:
        page.click("#csvBtn")
    content = open(d.value.path(), encoding="utf-8-sig").read()
    assert d.value.suggested_filename == f"auswertung_{today()}_{today()}.csv"
    assert "\"'=HYPERLINK(\"\"http://evil\"\")\"" in content     # als Text, nicht als Formel
    assert '"Glühwein; heiß";b;1;2,50' in content


def test_abgelaufene_anmeldung_fuehrt_zum_login(page, base_url, sb):
    open_report(page, base_url, sb)
    report_login(page)
    expect(page.locator("#results")).to_be_visible()
    sb.valid_tokens.clear()
    page.click("#showBtn")
    expect(page.locator("#loginError")).to_have_text("Anmeldung abgelaufen – bitte neu anmelden")


def test_abmelden_und_neu_laden(page, base_url, sb):
    open_report(page, base_url, sb)
    report_login(page)
    expect(page.locator("#results")).to_be_visible()
    page.reload()                                            # Tab-Sitzung bleibt
    expect(page.locator("#reportView")).to_be_visible()
    page.click("#logoutBtn")
    expect(page.locator("#loginView")).to_be_visible()
    page.reload()
    expect(page.locator("#loginView")).to_be_visible()
    page.click("#themeToggle")


def test_server_fehler_und_offline(page, base_url, sb):
    open_report(page, base_url, sb)
    report_login(page)
    expect(page.locator("#results")).to_be_visible()
    sb.offline = True
    page.click("#showBtn")
    expect(page.locator("#status")).to_have_text("Server nicht erreichbar")


def test_keine_verkaeufe(page, base_url, sb):
    sb.report_data = {"summary": {"sales": 0}, "goods": {}, "items": [], "hours": [], "days": [], "devices": []}
    open_report(page, base_url, sb)
    report_login(page)
    expect(page.locator("#status")).to_have_text("Keine Verkäufe im gewählten Zeitraum.")


# ---------------------------------------------------------------- Kasse: Zahlenfelder

@pytest.mark.parametrize("tippen,ergebnis", [
    ("abc2.5x", "2,5"), ("1,2,3", "1,23"), ("-7", "7"), ("12345", "1234"), ("<b>3</b>", "3"), ("1e3", "13"),
])
def test_preisfeld_nimmt_nur_zahlen(page, base_url, tippen, ergebnis):
    open_kasse(page, base_url)
    page.click("#editToggle")
    page.click('[data-id="gluehwein-rot"]')
    page.fill("#priceInput", "")
    page.type("#priceInput", tippen)
    assert page.input_value("#priceInput") == ergebnis



def test_auswertung_mit_benutzername(page, base_url, sb):
    open_report(page, base_url, sb, domain="test.de")
    expect(page.locator("#emailLabel")).to_have_text("Benutzername")
    page.type("#email", "Admin")
    assert page.input_value("#email") == "admin"
    page.fill("#password", "admin-pw")
    page.click("#loginForm button[type=submit]")
    expect(page.locator("#results")).to_be_visible()
    assert sb.login_emails[-1] == "admin@test.de"
    expect(page.locator("#subtitle")).to_have_text("admin")


def test_auswertung_ungueltige_email(page, base_url, sb):
    open_report(page, base_url, sb)
    page.evaluate("document.querySelector('#email').type = 'text'")
    report_login(page, email="keine-mail")
    expect(page.locator("#loginError")).to_have_text("Bitte gültige E-Mail eingeben")



# ---------------------------------------------------------------- Verlauf

def show_day(page, day="2026-12-12", bucket=None):
    page.fill("#fromDate", day)
    page.fill("#toDate", day)
    if bucket:
        page.select_option("#tlBucket", bucket)   # lädt neu
    page.click("#showBtn")
    page.wait_for_timeout(250)


def points(page, item):
    pts = page.get_attribute(f'#tlChart polyline[data-item="{item}"]', "points")
    return [tuple(map(float, p.split(","))) for p in pts.split()]


def test_verlauf_zeigt_meistverkauften_artikel(page, base_url, sb):
    open_report(page, base_url, sb)
    report_login(page)
    show_day(page, bucket="60")
    assert sb.report_calls[-1]["p_bucket_minutes"] == 60
    expect(page.locator("#tlChart polyline")).to_have_count(1)
    expect(page.locator('#tlItems [data-item="brettchen"]')).to_have_attribute("aria-pressed", "true")
    assert len(points(page, "brettchen")) == 24          # 24 Stunden


def test_verlauf_artikel_selbst_auswaehlen(page, base_url, sb):
    open_report(page, base_url, sb)
    report_login(page)
    show_day(page, bucket="60")
    page.click('#tlItems [data-item="gluehwein-rot"]')     # dazu
    page.click('#tlItems [data-item="brettchen"]')         # weg
    expect(page.locator("#tlChart polyline")).to_have_count(1)
    pts = points(page, "gluehwein-rot")
    ys = [y for _, y in pts]
    assert ys[17] < ys[16] and ys[18] < ys[17]            # 0 → 2 → 3 Stück (y kleiner = höher)
    page.click('#tlItems [data-item="__total"]')
    expect(page.locator("#tlChart polyline")).to_have_count(2)
    page.click('#tlItems [data-item="gluehwein-rot"]')
    page.click('#tlItems [data-item="__total"]')
    expect(page.locator("#tlChart .tl-empty")).to_have_text("Artikel auswählen")


def test_verlauf_umsatz_und_aufsummiert(page, base_url, sb):
    open_report(page, base_url, sb)
    report_login(page)
    show_day(page, bucket="60")
    page.click('#tlItems [data-item="gluehwein-rot"]')
    page.click('#tlMetric [data-metric="cents"]')
    expect(page.locator('#tlMetric [data-metric="cents"]')).to_have_attribute("aria-pressed", "true")
    expect(page.locator("#tlChart svg")).to_have_attribute("aria-label", "Verlauf Umsatz")
    page.check("#tlCumulative")
    ys = [y for _, y in points(page, "gluehwein-rot")]
    assert all(b <= a for a, b in zip(ys, ys[1:])), "aufsummiert darf nie fallen"
    assert page.locator("#tlChart circle title", has_text="Roter Glühwein").count() > 0


def test_verlauf_intervalle(page, base_url, sb):
    open_report(page, base_url, sb)
    report_login(page)
    show_day(page, bucket="30")
    assert sb.report_calls[-1]["p_bucket_minutes"] == 30
    assert len(points(page, "brettchen")) == 48
    page.fill("#fromDate", "2026-12-01")
    page.fill("#toDate", "2026-12-31")
    page.select_option("#tlBucket", "auto")
    page.wait_for_timeout(250)
    assert sb.report_calls[-1]["p_bucket_minutes"] == 1440
    assert len(points(page, "brettchen")) == 31
    n = len(sb.report_calls)
    page.select_option("#tlBucket", "15")                  # 31 Tage in 15 Min = zu viel
    expect(page.locator("#filterError")).to_contain_text("Intervall zu fein")
    assert len(sb.report_calls) == n


def test_verlauf_uhrzeitfenster_ohne_luecken(page, base_url, sb):
    open_report(page, base_url, sb)
    report_login(page)
    page.fill("#fromDate", "2026-12-11")
    page.fill("#toDate", "2026-12-12")
    page.fill("#timeFrom", "17:00")
    page.fill("#timeTo", "20:00")
    page.select_option("#tlBucket", "60")
    page.click("#showBtn")
    page.wait_for_timeout(250)
    assert len(points(page, "brettchen")) == 6           # 2 Tage × 3 Stunden, keine Nacht


def test_verlauf_xss_im_artikelnamen(page, base_url, sb):
    sb.report_data["items"] = [{"item_id": "x", "name": XSS, "qty": 1, "cents": 100}]
    sb.report_data["timeline"] = [{"t": "2026-12-12T17:00:00", "item_id": "x", "qty": 1, "cents": 100}]
    open_report(page, base_url, sb)
    report_login(page)
    show_day(page, bucket="60")
    expect(page.locator('#tlItems [data-item="x"]')).to_contain_text(XSS)
    expect(page.locator("#tlChart circle title").first).to_contain_text(XSS)
    page.wait_for_timeout(200)
    assert page.evaluate("window.__xss") is None
    assert page.locator("#timeline img").count() == 0



def test_auswertung_uebernimmt_admin_anmeldung_der_kasse(page, base_url, sb):
    import json as _j
    tok = sb._issue(90, admin=True)
    expired = {"access_token": tok["access_token"], "refresh_token": tok["refresh_token"], "expires_at": 1,
               "email": "admin@test.de", "role": "admin"}
    init = f"localStorage.setItem('jfw-kasse:sb-session', {_j.dumps(_j.dumps(expired))});"
    open_kasse(page, base_url, sb, unlock=False, path="auswertung/index.html", before=init, domain="test.de")
    expect(page.locator("#results")).to_be_visible()                 # kein Login-Formular
    assert any("refresh_token" in r[1] for r in sb.requests)          # abgelaufene Anmeldung erneuert …
    stored = page.evaluate("JSON.parse(localStorage.getItem('jfw-kasse:sb-session'))")
    assert stored["refresh_token"] != tok["refresh_token"] and stored["role"] == "admin"   # … und für die Kasse gespeichert
    expect(page.locator("#kasseLink")).to_have_attribute("href", "../")


def test_auswertung_uebernimmt_keine_kassen_anmeldung(page, base_url, sb):
    import json as _j
    tok = sb._issue(91)
    s = {"access_token": tok["access_token"], "refresh_token": tok["refresh_token"], "expires_at": 4102444800,
         "email": "kasse@test.de", "role": "kasse"}
    init = f"localStorage.setItem('jfw-kasse:sb-session', {_j.dumps(_j.dumps(s))});"
    open_kasse(page, base_url, sb, unlock=False, path="auswertung/index.html", before=init)
    expect(page.locator("#loginView")).to_be_visible()
    assert sb.report_calls == []


def test_gefaelschte_admin_rolle_im_speicher_hilft_nicht(page, base_url, sb):
    import json as _j
    tok = sb._issue(92)                                               # echter kasse-Token …
    s = {"access_token": tok["access_token"], "refresh_token": tok["refresh_token"], "expires_at": 4102444800,
         "email": "kasse@test.de", "role": "admin"}                   # … aber Rolle im Speicher gefälscht
    init = f"localStorage.setItem('jfw-kasse:sb-session', {_j.dumps(_j.dumps(s))});"
    open_kasse(page, base_url, sb, unlock=False, path="auswertung/index.html", before=init)
    expect(page.locator("#status")).to_contain_text("Kein Zugriff")   # Server lehnt ab
    expect(page.locator("#results")).to_be_hidden()


# ---------------------------------------------------------------- Events

EVENTS = [{"id": "wm-2026", "name": "Weihnachtsmarkt 2026", "subtitle": "", "active": True},
          {"id": "fest-2025", "name": "Sommerfest 2025", "subtitle": "", "active": False}]
REPORT_EVENTS = [{"event_id": "wm-2026", "name": "Weihnachtsmarkt 2026", "sales": 2, "total_cents": 3000},
                 {"event_id": "alt-2024", "name": None, "sales": 1, "total_cents": 500},
                 {"event_id": None, "name": None, "sales": 1, "total_cents": 750}]


def event_options(page):
    return page.eval_on_selector_all("#eventFilter option", "os => os.map(o => [o.value, o.textContent])")


def test_event_filter_mit_vergangenen_events(page, base_url, sb):
    sb.events = [dict(e) for e in EVENTS]
    sb.report_data["events"] = REPORT_EVENTS
    open_report(page, base_url, sb)
    report_login(page)
    expect(page.locator("#results")).to_be_visible()
    assert "p_event" not in sb.report_calls[-1]                          # Standard: alle Events
    expect(page.locator('#eventFilter option[value="fest-2025"]')).to_have_count(1)
    opts = event_options(page)
    assert opts[0] == ["", "Alle Events"]
    assert ["fest-2025", "Sommerfest 2025"] in opts                     # inaktiv, aber auswertbar
    assert ["wm-2026", "Weihnachtsmarkt 2026"] in opts
    assert ["alt-2024", "alt-2024"] in opts                              # nur aus dem Bericht bekannt
    assert all(v for v, _ in opts[1:])                                   # "ohne Event" ist kein Filter

    page.select_option("#eventFilter", "fest-2025")
    page.click("#showBtn")
    page.wait_for_timeout(200)
    assert sb.report_calls[-1]["p_event"] == "fest-2025"
    expect(page.locator("#eventFilter")).to_have_value("fest-2025")     # Auswahl bleibt nach dem Laden
    assert ["wm-2026", "Weihnachtsmarkt 2026"] in event_options(page)   # andere Events bleiben wählbar

    page.select_option("#eventFilter", "")
    page.click("#showBtn")
    page.wait_for_timeout(200)
    assert "p_event" not in sb.report_calls[-1]


def test_event_aufschluesselung(page, base_url, sb):
    sb.events = [dict(e) for e in EVENTS]
    sb.report_data["events"] = REPORT_EVENTS
    open_report(page, base_url, sb)
    report_login(page)
    rows = page.locator("#eventTable tbody tr")
    expect(rows).to_have_count(3)
    expect(rows.nth(0).locator("td")).to_have_text(["Weihnachtsmarkt 2026", "2", "30,00\xa0€"])
    expect(rows.nth(1)).to_contain_text("alt-2024")                      # Name unbekannt → ID
    expect(rows.nth(2)).to_contain_text("ohne Event")                    # alte App-Version
    expect(rows.nth(2)).to_contain_text("7,50\xa0€")


def test_event_liste_ohne_katalog_aus_dem_bericht(page, base_url, sb):
    sb.events_missing = True                                             # altes Schema / kein Katalog
    sb.report_data["events"] = REPORT_EVENTS
    open_report(page, base_url, sb)
    report_login(page)
    expect(page.locator("#results")).to_be_visible()
    expect(page.locator("#eventFilter option")).to_have_count(3)
    assert event_options(page) == [["", "Alle Events"], ["alt-2024", "alt-2024"], ["wm-2026", "Weihnachtsmarkt 2026"]]


def test_event_ohne_events_im_bericht(page, base_url, sb):
    sb.report_data.pop("events", None)                                   # Datenbank ohne Event-Spalte
    open_report(page, base_url, sb)
    report_login(page)
    expect(page.locator("#results")).to_be_visible()
    expect(page.locator("#eventTable tbody tr")).to_have_count(0)
    assert event_options(page) == [["", "Alle Events"]]


def test_event_xss_bleibt_text(page, base_url, sb):
    sb.events = [{"id": "boese", "name": XSS, "subtitle": "", "active": False}]
    sb.report_data["events"] = [{"event_id": "boese", "name": XSS, "sales": 1, "total_cents": 100},
                                {"event_id": "<b>x</b>", "name": None, "sales": 1, "total_cents": 100}]
    open_report(page, base_url, sb)
    report_login(page)
    expect(page.locator("#eventTable tbody")).to_contain_text(XSS)
    expect(page.locator("#eventTable tbody")).to_contain_text("<b>x</b>")
    assert ["boese", XSS] in event_options(page)
    assert all(v != "<b>x</b>" for v, _ in event_options(page))         # ungültige ID nie als Filter
    page.wait_for_timeout(300)
    assert page.evaluate("window.__xss") is None
    assert page.locator("#results img, #filterForm img, #eventTable b").count() == 0


def test_ungueltiges_event_wird_nicht_gesendet(page, base_url, sb):
    open_report(page, base_url, sb)
    report_login(page)
    expect(page.locator("#results")).to_be_visible()
    n = len(sb.report_calls)
    page.evaluate("""() => { const s = document.querySelector('#eventFilter'); const o = document.createElement('option');
                             o.value = "x'; drop table sales;--"; s.append(o); s.value = o.value; }""")
    page.click("#showBtn")
    expect(page.locator("#filterError")).to_have_text("Ungültiges Event")
    assert len(sb.report_calls) == n


def test_csv_dateiname_enthaelt_event(page, base_url, sb):
    sb.events = [dict(e) for e in EVENTS]
    open_report(page, base_url, sb)
    report_login(page)
    expect(page.locator('#eventFilter option[value="wm-2026"]')).to_have_count(1)
    page.select_option("#eventFilter", "wm-2026")
    page.click("#showBtn")
    page.wait_for_timeout(200)
    with page.expect_download() as d:
        page.click("#csvBtn")
    assert d.value.suggested_filename == f"auswertung_{today()}_{today()}_wm-2026.csv"
