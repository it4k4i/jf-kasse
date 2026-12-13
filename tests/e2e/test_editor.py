"""
Browser-Tests: Editor für Admins direkt in der Kasse.
Artikel anlegen/ändern, Events verwalten, Kacheln anordnen – alles offline-fähig.
"""
import pytest
from playwright.sync_api import expect

from conftest import login, open_kasse, tap
from test_admin_sync import WM, admin_box, admin_login, ei, until

SF = {"id": "sommerfest", "name": "Sommerfest", "subtitle": None, "active": True}


@pytest.fixture
def wm(sb):
    sb.events = [dict(WM)]
    sb.event_items = [ei("weihnachtsmarkt", "kinderpunsch", "Warm", 10), ei("weihnachtsmarkt", "gluehwein-rot", "Warm", 20),
                      ei("weihnachtsmarkt", "brettchen", "Schnaps", 30)]
    return sb


def open_admin(page, base_url, sb, edit=True):
    page.sb = sb
    open_kasse(page, base_url, sb)
    admin_login(page)
    if edit:
        page.click("#adminToggle")
        expect(page.locator("#adminBanner")).to_be_visible()
    return page


def tiles(page):
    return page.locator("#menu .tile:not(.return)").evaluate_all("els => els.map(e => e.dataset.id)")


def categories(page):
    return page.locator("#menu .cat h2 .cat-name").all_text_contents()


def test_bearbeiten_nur_fuer_admin(page, base_url, wm):
    open_kasse(page, base_url, wm)
    expect(page.locator("#adminToggle")).to_be_hidden()
    login(page)                                         # kasse
    expect(page.locator("#syncDialog")).to_be_hidden()
    page.wait_for_timeout(300)
    expect(page.locator("#adminToggle")).to_be_hidden()
    expect(page.locator("#menu [data-move]")).to_have_count(0)
    page.click("#syncBtn")
    page.click("#logoutBtn")
    page.sb = wm
    admin_login(page)
    expect(page.locator("#adminToggle")).to_be_visible()


def test_bearbeiten_modus_kachel_oeffnet_dialog_statt_warenkorb(page, base_url, wm):
    open_admin(page, base_url, wm)
    expect(page.locator("#adminToggle")).to_have_attribute("aria-pressed", "true")
    page.click('#menu .tile[data-id="kinderpunsch"]')
    expect(page.locator("#itemDialog")).to_be_visible()
    expect(page.locator("#itemName")).to_have_value("Kinderpunsch")
    expect(page.locator("#itemPrice")).to_have_value("2,00")
    expect(page.locator("#itemPfand")).to_have_value("1")
    expect(page.locator("#itemCategory")).to_have_value("Warm")
    expect(page.locator("#itemActive")).to_be_checked()
    page.click("#itemDialog button[value=cancel]")
    expect(page.locator("#cartLines .empty")).to_have_count(1)          # nichts im Warenkorb
    page.click("#adminToggle")                                          # Fertig
    expect(page.locator("#adminBanner")).to_be_hidden()
    tap(page, "kinderpunsch")
    expect(page.locator("#cartLines .empty")).to_have_count(0)
