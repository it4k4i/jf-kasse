"""
Browser-Tests: Admin-Änderungen (Artikel, Events, Anordnung) laufen über eine
eigene Warteschlange – offline-fähig, in Reihenfolge, vor den Verkäufen.
"""
import json

import pytest
from playwright.sync_api import expect

from conftest import login, open_kasse, tap

WM = {"id": "weihnachtsmarkt", "name": "Weihnachtsmarkt", "subtitle": None, "active": True}
ADMIN_BOX = "jfw-kasse:admin-outbox"


def ei(event_id, item_id, category, sort):
    return {"event_id": event_id, "item_id": item_id, "category": category, "sort": sort}


@pytest.fixture
def wm(sb):
    sb.events = [dict(WM)]
    sb.event_items = [ei("weihnachtsmarkt", "kinderpunsch", "Warm", 10), ei("weihnachtsmarkt", "gluehwein-rot", "Warm", 20)]
    return sb


def admin_login(page):
    login(page, password=page.sb.report_password, user="admin@test.de")
    expect(page.locator("#syncDialog")).to_be_hidden()
    expect(page.locator("#reportTab")).to_be_visible()     # Rolle admin ist bekannt


def until(page, js, timeout_ms=5000):
    """Wartet, bis der Ausdruck wahr ist (ohne wait_for_function – die CSP verbietet eval)."""
    for _ in range(timeout_ms // 50):
        if page.evaluate(js):
            return
        page.wait_for_timeout(50)
    raise AssertionError(f"Bedingung nicht erfüllt: {js}")


def open_admin(page, base_url, sb):
    page.sb = sb
    open_kasse(page, base_url, sb)
    admin_login(page)
    return page


ITEM = {"id": "kinderpunsch", "name": "Punsch", "note": None, "price_cents": 250, "pfand": 1, "active": True}


def change(page, op_type, payload):
    """Änderung wie der Editor über KasseCore.adminOp bauen und an KasseSync geben."""
    return page.evaluate("([t, p]) => Boolean(KasseSync.adminChange(KasseCore.adminOp(t, p)))", [op_type, payload])


def admin_box(page):
    return page.evaluate(f"JSON.parse(localStorage.getItem('{ADMIN_BOX}') || '[]')")


def test_admin_aenderung_wird_gesendet_und_entfernt(page, base_url, wm):
    open_admin(page, base_url, wm)
    assert change(page, "item", {"item": ITEM})
    until(page, "KasseSync.status().adminPending === 0")
    ((name, params),) = wm.admin_calls
    assert name == "save_item"
    assert params["p_id"] == "kinderpunsch" and params["p_name"] == "Punsch" and params["p_price_cents"] == 250
    assert admin_box(page) == []
    row = next(r for r in wm.rows if r["id"] == "kinderpunsch")
    assert row["name"] == "Punsch"


def rest_calls(sb):
    """Reihenfolge der schreibenden Anfragen (Admin-Funktionen und Verkäufe)."""
    return [path.split("?")[0].rsplit("/", 1)[-1] for (method, path, _h, _b) in sb.requests
            if method == "POST" and ("kasse_admin_save" in path or path.startswith("/rest/v1/sales"))]


def test_offline_reihenfolge_admin_vor_verkaeufen(page, base_url, wm):
    open_admin(page, base_url, wm)
    wm.offline = True
    page.context.set_offline(True)
    tap(page, "kinderpunsch")
    page.click("#done")
    assert change(page, "item", {"item": ITEM})
    assert change(page, "event", {"event": {**WM, "name": "WM 2026"}})
    expect(page.locator("#syncCount")).to_have_text("3")          # 1 Verkauf + 2 Änderungen
    wm.offline = False
    page.context.set_offline(False)
    page.evaluate("KasseSync.flush()")
    until(page, "KasseSync.status().pending + KasseSync.status().adminPending === 0")
    assert rest_calls(wm) == ["kasse_admin_save_item", "kasse_admin_save_event", "sales"]
    assert wm.events[0]["name"] == "WM 2026"


def test_aeltere_aenderung_false_wird_trotzdem_entfernt(page, base_url, wm):
    open_admin(page, base_url, wm)
    wm.rows[1]["changed_at"] = "2999-01-01T00:00:00.000Z"      # Server hat Neueres
    assert change(page, "item", {"item": ITEM})
    until(page, "KasseSync.status().adminPending === 0")
    assert len(wm.admin_calls) == 1
    assert next(r for r in wm.rows if r["id"] == "kinderpunsch")["name"] == "Kinderpunsch"


def test_ungueltig_vom_server_blockiert_nicht(page, base_url, wm):
    open_admin(page, base_url, wm)
    wm.offline = True
    assert change(page, "item", {"item": ITEM})
    assert change(page, "event", {"event": {**WM, "name": "WM 2026"}})
    wm.offline = False
    wm.admin_fail_status = 400
    page.evaluate("KasseSync.flush()")
    until(page, "KasseSync.status().adminPending === 0")
    assert [n for n, _p in wm.admin_calls] == ["save_item", "save_event"]   # beide versucht, keiner hängt
    assert "abgelehnt" in page.evaluate("KasseSync.status().lastError")


@pytest.mark.parametrize("fail", ["500", "offline"])
def test_serverfehler_und_offline_behalten_die_aenderung(page, base_url, wm, fail):
    open_admin(page, base_url, wm)
    if fail == "500":
        wm.admin_fail_status = 500
    else:
        wm.offline = True
    assert change(page, "item", {"item": ITEM})
    assert change(page, "event", {"event": {**WM, "name": "WM 2026"}})
    page.evaluate("KasseSync.flush()")
    page.wait_for_timeout(300)
    assert len(admin_box(page)) == 2
    assert all(n == "save_item" for n, _p in wm.admin_calls)   # bleibt bei der ersten stehen
    expect(page.locator("#syncCount")).to_have_text("2")
    wm.admin_fail_status = None
    wm.offline = False
    page.evaluate("KasseSync.flush()")
    until(page, "KasseSync.status().adminPending === 0")
    assert wm.events[0]["name"] == "WM 2026"


def test_abgelaufenes_token_wird_erneuert(page, base_url, wm):
    open_admin(page, base_url, wm)
    wm.admin_unauthorized_once = True
    assert change(page, "item", {"item": ITEM})
    until(page, "KasseSync.status().adminPending === 0")
    assert next(r for r in wm.rows if r["id"] == "kinderpunsch")["name"] == "Punsch"


def test_manipulierte_eintraege_werden_nie_gesendet(page, base_url, wm):
    open_admin(page, base_url, wm)
    wm.offline = True
    assert change(page, "item", {"item": ITEM})
    good = admin_box(page)[0]
    bad = [
        {**good, "id": "keine-uuid"},
        {**good, "item": {**ITEM, "name": "<b>x</b>‮", "id": "x"}},
        {**good, "item": {**ITEM, "price_cents": -1}},
        {**good, "extra": 1},
        {**good, "type": "sql"},
        {"id": good["id"], "type": "layout", "changed_at": good["changed_at"], "event_id": "weihnachtsmarkt",
         "layout": [{"item_id": "kinderpunsch", "category": "A", "sort": 1, "evil": True}]},
        "kaputt", None,
    ]
    page.evaluate(f"localStorage.setItem('{ADMIN_BOX}', JSON.stringify({json.dumps([*bad, good])}))")
    wm.offline = False
    page.evaluate("KasseSync.flush()")
    until(page, "KasseSync.status().adminPending === 0")
    assert [p["p_name"] for _n, p in wm.admin_calls] == ["Punsch"]


def cached_catalog(page):
    return page.evaluate("JSON.parse(localStorage.getItem('jfw-kasse:menu-cache')).catalog")


def test_neue_daten_vom_server_behalten_ungesendete_aenderungen(page, base_url, wm):
    open_admin(page, base_url, wm)
    wm.admin_fail_status = 500                 # Änderung bleibt in der Warteschlange
    assert change(page, "item", {"item": ITEM})
    names = page.evaluate("KasseSync.fetchMenu().then(d => d.catalog.items.map(i => i.name))")
    assert "Punsch" in names and "Kinderpunsch" not in names
    assert next(i for i in cached_catalog(page)["items"] if i["id"] == "kinderpunsch")["name"] == "Punsch"


def test_admin_laedt_auch_ausgeblendetes(page, base_url, wm):
    wm.rows.append({"id": "eierlikoer", "category": "Liköre", "name": "Eierlikör", "note": None,
                    "price_cents": 250, "pfand": 1, "sort": 4, "active": False})
    wm.events.append({"id": "sommerfest", "name": "Sommerfest", "subtitle": None, "active": False})
    open_admin(page, base_url, wm)
    data = page.evaluate("KasseSync.fetchMenu().then(d => d.catalog)")
    assert {"id": "eierlikoer", "active": False}.items() <= next(i for i in data["items"] if i["id"] == "eierlikoer").items()
    assert [e["id"] for e in data["events"]] == ["weihnachtsmarkt", "sommerfest"]
    assert len(data["eventItems"]) == 2


def test_kasse_laedt_kein_admin_katalog(page, base_url, wm):
    wm.rows.append({"id": "eierlikoer", "category": "Liköre", "name": "Eierlikör", "note": None,
                    "price_cents": 250, "pfand": 1, "sort": 4, "active": False})
    open_kasse(page, base_url, wm)
    login(page)
    expect(page.locator("#syncDialog")).to_be_hidden()
    data = page.evaluate("KasseSync.fetchMenu().then(d => d.catalog)")
    assert "eierlikoer" not in [i["id"] for i in data["items"]]
    assert not [p for (_m, p, _h, _b) in wm.requests if "kasse_admin" in p]
    assert page.evaluate("KasseSync.adminChange(KasseCore.adminOp('item', {item: {id: 'x', name: 'X', note: null, price_cents: 1, pfand: 0, active: true}}))") is not None
    page.wait_for_timeout(200)
    assert not wm.admin_calls                    # eine Kasse sendet nie Admin-Änderungen


def test_ungueltige_aenderung_wird_nicht_angenommen(page, base_url, wm):
    open_admin(page, base_url, wm)
    assert not change(page, "item", {"item": {**ITEM, "name": "  "}})
    assert not change(page, "item", {"item": {**ITEM, "price_cents": 100001}})
    assert admin_box(page) == []
