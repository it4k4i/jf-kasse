"""
Browser-Tests: Kategorien nebeneinander (vor allem für Tablets).
Der Admin legt im Editor fest, welche Kategorie neben welcher steht – per
Ziehen am Griff ⠿ oder per Knopf ⇆. Gespeichert und synchronisiert wie die
übrige Anordnung, auch offline. Auf dem Handy stehen Kategorien untereinander.
"""
from playwright.sync_api import expect

from conftest import open_kasse
from test_admin_sync import admin_box, until
from test_editor import open_admin, wm  # noqa: F401  (Fixture)

BESIDE = {"event_id": "weihnachtsmarkt", "category": "Schnaps", "beside": True}


def rows(page):
    """Zeilen im Menü als [[Kategorie, …], …] (ohne Pfand)"""
    return page.locator("#menu .cat-row").evaluate_all(
        "rs => rs.map(r => [...r.querySelectorAll('section.cat[data-category]')].map(s => s.dataset.category))"
        ".filter(r => r.length)")


def box(page, cat):
    return page.locator(f'#menu section.cat[data-category="{cat}"]').bounding_box()


def is_tablet(page):
    return page.viewport_size["width"] > 760


def last_layout(sb):
    return [p for n, p in sb.admin_calls if n == "save_layout"][-1]


def stable_box(page, selector):
    """Position messen, wenn das Element zweimal hintereinander gleich da ist
    (die Kasse zeichnet nach dem Nachladen im Hintergrund neu)."""
    last = None
    for _ in range(100):
        b = page.locator(selector).bounding_box()
        if b and b == last:
            return b
        last = b
        page.wait_for_timeout(30)
    raise AssertionError(f"{selector} nicht stabil sichtbar")


def grab(page, cat):
    h = stable_box(page, f'[data-drag="{cat}"]')
    page.mouse.move(h["x"] + h["width"] / 2, h["y"] + h["height"] / 2)
    page.mouse.down()


def drop(page, target, where):
    t = stable_box(page, f'#menu section.cat[data-category="{target}"]')
    x = {"left": t["x"] + 8, "right": t["x"] + t["width"] - 8}.get(where, t["x"] + t["width"] / 2)
    y = {"above": t["y"] + 6, "below": t["y"] + t["height"] - 6}.get(where, t["y"] + t["height"] / 2)
    page.mouse.move(x, y, steps=8)
    page.mouse.up()


def drag(page, cat, target, where):
    """Kategorie am Griff packen und auf einen Bereich der Ziel-Kategorie ziehen"""
    grab(page, cat)
    drop(page, target, where)


def test_nebeneinander_aus_der_datenbank(page, base_url, wm):
    wm.event_categories = [BESIDE]
    open_kasse(page, base_url, wm)
    assert rows(page) == [["Warm", "Schnaps"]]
    a, b = box(page, "Warm"), box(page, "Schnaps")
    if is_tablet(page):
        assert abs(a["y"] - b["y"]) < 2 and b["x"] > a["x"] + a["width"] - 1, (a, b)
    else:                                   # Handy: trotzdem untereinander
        assert b["y"] >= a["y"] + a["height"] - 1, (a, b)


def test_datenbank_ohne_kategorie_tabelle_wie_bisher(page, base_url, wm):
    wm.categories_missing = True
    open_kasse(page, base_url, wm)
    expect(page.locator("#title")).to_have_text("Weihnachtsmarkt")
    assert rows(page) == [["Warm"], ["Schnaps"]]


def test_knopf_stellt_neben_vorherige_und_wird_gespeichert(page, base_url, wm):
    open_admin(page, base_url, wm)
    expect(page.locator('[data-beside="Warm"]')).to_have_count(0)   # erste Kategorie: kein Knopf
    page.click('[data-beside="Schnaps"]')
    assert rows(page) == [["Warm", "Schnaps"]]
    until(page, "KasseSync.status().adminPending === 0")
    assert last_layout(wm)["p_categories"] == [{"category": "Warm", "beside": False}, {"category": "Schnaps", "beside": True}]
    page.click('[data-beside="Schnaps"]')
    assert rows(page) == [["Warm"], ["Schnaps"]]


def test_kachel_verschieben_behaelt_nebeneinander(page, base_url, wm):
    wm.event_categories = [BESIDE]
    open_admin(page, base_url, wm)
    page.click('[data-move="1"][data-id="kinderpunsch"]')
    until(page, "KasseSync.status().adminPending === 0")
    assert {"category": "Schnaps", "beside": True} in last_layout(wm)["p_categories"]
    assert rows(page) == [["Warm", "Schnaps"]]


def test_kategorie_neben_andere_ziehen(page, base_url, wm):
    open_admin(page, base_url, wm)
    drag(page, "Schnaps", "Warm", "right")
    assert rows(page) == [["Warm", "Schnaps"]]
    drag(page, "Schnaps", "Warm", "left")
    assert rows(page) == [["Schnaps", "Warm"]]
    until(page, "KasseSync.status().adminPending === 0")
    lay = last_layout(wm)
    assert lay["p_layout"][0]["category"] == "Schnaps"
    assert lay["p_categories"] == [{"category": "Schnaps", "beside": False}, {"category": "Warm", "beside": True}]


def test_kategorie_ueber_und_unter_ziehen(page, base_url, wm):
    wm.event_categories = [BESIDE]
    open_admin(page, base_url, wm)
    drag(page, "Schnaps", "Warm", "above")
    assert rows(page) == [["Schnaps"], ["Warm"]]
    drag(page, "Schnaps", "Warm", "below")
    assert rows(page) == [["Warm"], ["Schnaps"]]


def test_ziehen_auf_sich_selbst_oder_abbrechen_aendert_nichts(page, base_url, wm):
    open_admin(page, base_url, wm)
    drag(page, "Schnaps", "Schnaps", "right")
    grab(page, "Warm")
    page.mouse.move(2, 2, steps=4)            # irgendwohin außerhalb
    page.mouse.up()
    assert rows(page) == [["Warm"], ["Schnaps"]]
    assert admin_box(page) == [] and not [n for n, _ in wm.admin_calls if n == "save_layout"]


def test_offline_nebeneinander_bleibt_nach_neuladen(page, base_url, wm):
    open_admin(page, base_url, wm)
    wm.offline = True
    page.click('[data-beside="Schnaps"]')
    assert len(admin_box(page)) == 1
    page.reload()
    expect(page.locator("#app")).to_be_visible()
    assert rows(page) == [["Warm", "Schnaps"]]
    wm.offline = False
    page.evaluate("KasseSync.flush()")
    until(page, "KasseSync.status().adminPending === 0")
    assert wm.event_categories == [{"event_id": "weihnachtsmarkt", "category": "Warm", "beside": False}, BESIDE]


def test_neu_zeichnen_waehrend_des_ziehens_stoert_nicht(page, base_url, wm):
    """Nachladen im Hintergrund (alle 5 Min., nach dem Senden) kann mitten im Ziehen kommen."""
    open_admin(page, base_url, wm)
    grab(page, "Schnaps")
    page.evaluate("document.querySelector('[data-drag=\"Schnaps\"]').alterGriff = true")
    page.evaluate("window.dispatchEvent(new Event('online'))")   # löst Nachladen + Neuzeichnen aus
    until(page, "!document.querySelector('[data-drag=\"Schnaps\"]').alterGriff")   # Griff wirklich ersetzt
    drop(page, "Warm", "right")
    assert rows(page) == [["Warm", "Schnaps"]]
    expect(page.locator("#menu .dragging, #menu .drop")).to_have_count(0)
