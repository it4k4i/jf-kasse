"""
Browser-Tests: Kacheln einer Kategorie nebeneinander oder untereinander.
Der Admin legt es im Editor fest – Kachel am Griff ⠿ ziehen oder Knopf ↵
(neue Zeile). Gespeichert und synchronisiert wie die übrige Anordnung.
"""
from playwright.sync_api import expect

from conftest import open_kasse
from test_admin_sync import until
from test_categories import last_layout, stable_box
from test_editor import open_admin, wm  # noqa: F401  (Fixture)


def tile_box(page, item_id):
    return stable_box(page, f'#menu .tile[data-id="{item_id}"]')


def stacked(page, upper, lower):
    a, b = tile_box(page, upper), tile_box(page, lower)
    return abs(a["x"] - b["x"]) < 2 and b["y"] > a["y"] + a["height"] - 1


def side_by_side(page, left, right):
    a, b = tile_box(page, left), tile_box(page, right)
    return abs(a["y"] - b["y"]) < 2 and b["x"] > a["x"]


def drag_tile(page, item_id, target_id, where):
    h = stable_box(page, f'[data-drag-item="{item_id}"]')
    t = tile_box(page, target_id)
    x = {"left": t["x"] + 6, "right": t["x"] + t["width"] - 6}.get(where, t["x"] + t["width"] / 2)
    y = {"above": t["y"] + 6, "below": t["y"] + t["height"] - 6}.get(where, t["y"] + t["height"] / 2)
    page.mouse.move(h["x"] + h["width"] / 2, h["y"] + h["height"] / 2)
    page.mouse.down()
    page.mouse.move(x, y, steps=8)
    page.mouse.up()


def newline_of(sb, item_id):
    return next(x for x in last_layout(sb)["p_layout"] if x["item_id"] == item_id).get("newline", False)


def test_neue_zeile_aus_der_datenbank(page, base_url, wm):
    wm.event_items = [dict(x, newline=True) if x["item_id"] == "gluehwein-rot" else x for x in wm.event_items]
    open_kasse(page, base_url, wm)
    assert stacked(page, "kinderpunsch", "gluehwein-rot")


def test_knopf_neue_zeile_untereinander_und_zurueck(page, base_url, wm):
    open_admin(page, base_url, wm)
    expect(page.locator('[data-newline="kinderpunsch"]')).to_have_count(0)    # erste Kachel: kein Knopf
    assert side_by_side(page, "kinderpunsch", "gluehwein-rot")
    page.click('[data-newline="gluehwein-rot"]')
    assert stacked(page, "kinderpunsch", "gluehwein-rot")
    until(page, "KasseSync.status().adminPending === 0")
    assert newline_of(wm, "gluehwein-rot") is True
    page.click("#adminToggle")                                    # normale Ansicht: auch untereinander
    assert stacked(page, "kinderpunsch", "gluehwein-rot")
    page.click("#adminToggle")
    page.click('[data-newline="gluehwein-rot"]')
    assert side_by_side(page, "kinderpunsch", "gluehwein-rot")


def test_kachel_unter_und_neben_andere_ziehen(page, base_url, wm):
    open_admin(page, base_url, wm)
    drag_tile(page, "gluehwein-rot", "kinderpunsch", "below")
    assert stacked(page, "kinderpunsch", "gluehwein-rot")
    drag_tile(page, "gluehwein-rot", "kinderpunsch", "right")
    assert side_by_side(page, "kinderpunsch", "gluehwein-rot")
    drag_tile(page, "gluehwein-rot", "kinderpunsch", "left")
    assert side_by_side(page, "gluehwein-rot", "kinderpunsch")
    until(page, "KasseSync.status().adminPending === 0")
    assert [x["item_id"] for x in last_layout(wm)["p_layout"]][:2] == ["gluehwein-rot", "kinderpunsch"]


def test_kachel_in_andere_kategorie_ziehen(page, base_url, wm):
    open_admin(page, base_url, wm)
    drag_tile(page, "brettchen", "kinderpunsch", "right")
    assert side_by_side(page, "kinderpunsch", "brettchen")
    until(page, "KasseSync.status().adminPending === 0")
    assert next(x for x in last_layout(wm)["p_layout"] if x["item_id"] == "brettchen")["category"] == "Warm"


def test_kachel_auf_sich_selbst_ziehen_aendert_nichts(page, base_url, wm):
    open_admin(page, base_url, wm)
    drag_tile(page, "kinderpunsch", "kinderpunsch", "below")
    page.wait_for_timeout(100)
    assert not [n for n, _ in wm.admin_calls if n == "save_layout"]
    assert side_by_side(page, "kinderpunsch", "gluehwein-rot")
