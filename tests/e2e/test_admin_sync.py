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
