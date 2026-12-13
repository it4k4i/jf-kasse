"""
Browser-Tests: Kasse gegen eine Datenbank, deren Schema noch nicht aktualisiert
wurde. Admin-Änderungen dürfen dabei nie verloren gehen, Verkäufe nie blockiert werden.
"""
from playwright.sync_api import expect

from conftest import tap
from test_admin_sync import admin_box, until
from test_editor import open_admin, wm  # noqa: F401  (Fixture)


def test_datenbank_ohne_nebeneinander_speichert_anordnung_trotzdem(page, base_url, wm):
    """save_layout ohne p_categories (Schema vor „Kategorien nebeneinander“) → 404.
    Die Anordnung wird dann ohne das Nebeneinander gespeichert statt verworfen."""
    wm.layout_without_categories = True
    open_admin(page, base_url, wm)
    page.click('[data-move="1"][data-id="kinderpunsch"]')
    until(page, "KasseSync.status().adminPending === 0")
    assert [x["item_id"] for x in wm.event_items if x["event_id"] == "weihnachtsmarkt"][:2] == ["gluehwein-rot", "kinderpunsch"]
    assert wm.admin_calls_missing, "erst mit p_categories versucht"
    assert "p_categories" not in [p for n, p in wm.admin_calls if n == "save_layout"][-1]
    assert "schema.sql" in page.evaluate("KasseSync.status().lastError || ''")


def test_fehlende_admin_funktion_behaelt_aenderung_und_verkauf_geht_raus(page, base_url, wm):
    wm.admin_functions_missing = True
    open_admin(page, base_url, wm)
    page.click('[data-move="1"][data-id="kinderpunsch"]')
    until(page, "(KasseSync.status().lastError || '').includes('schema.sql')")
    assert len(admin_box(page)) == 1, "Änderung bleibt in der Warteschlange"
    page.click("#adminToggle")                       # Editor zu, verkaufen
    tap(page, "kinderpunsch")
    page.click("#done")
    until(page, "Object.keys(localStorage).length > 0 && JSON.parse(localStorage.getItem('jfw-kasse:outbox') || '[]').length === 0")
    assert len(wm.sales) == 1, "Verkauf trotz hängender Admin-Änderung gesendet"
    assert len(admin_box(page)) == 1
    # Schema aktualisiert → beim nächsten Senden geht die Änderung raus
    wm.admin_functions_missing = False
    page.evaluate("KasseSync.flush()")
    until(page, "KasseSync.status().adminPending === 0")
    expect(page.locator("#syncCount")).to_have_text("")
