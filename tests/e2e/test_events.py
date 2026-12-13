"""
Browser-Tests: Events in der Kasse.
Ein Artikel kann in mehreren Events stehen, mehrere Events können parallel
aktiv sein – jedes Gerät wählt sein Event. Alles funktioniert auch offline.
"""
import pytest
from playwright.sync_api import expect

from conftest import login, open_kasse, tap

WM = {"id": "weihnachtsmarkt", "name": "Weihnachtsmarkt", "subtitle": "Feuerwehr Eppertshausen", "active": True}
SF = {"id": "sommerfest", "name": "Sommerfest", "subtitle": None, "active": True}


def ei(event_id, item_id, category, sort):
    return {"event_id": event_id, "item_id": item_id, "category": category, "sort": sort}


@pytest.fixture
def two_events(sb):
    sb.events = [WM, SF]
    sb.event_items = [
        ei("weihnachtsmarkt", "kinderpunsch", "Heißes", 10),
        ei("weihnachtsmarkt", "gluehwein-rot", "Heißes", 20),
        ei("sommerfest", "gluehwein-rot", "Getränke", 10),
        ei("sommerfest", "brettchen", "Schnaps", 20),
    ]
    return sb


def tiles(page):
    return page.locator("#menu .tile:not(.return)").evaluate_all("els => els.map(e => e.dataset.id)")


def categories(page):
    return page.locator("#menu .cat h2").all_text_contents()


def choose_event(page, event_id):
    expect(page.locator("#eventDialog")).to_be_visible()
    page.click(f'#eventList [data-event="{event_id}"]')
    expect(page.locator("#eventDialog")).to_be_hidden()


def test_ein_event_name_oben_links_und_anordnung(page, base_url, sb):
    sb.events = [WM]
    sb.event_items = [ei("weihnachtsmarkt", "kinderpunsch", "Warm", 10), ei("weihnachtsmarkt", "gluehwein-rot", "Warm", 20)]
    open_kasse(page, base_url, sb)
    expect(page.locator("#title")).to_have_text("Weihnachtsmarkt")
    expect(page.locator("#subtitle")).to_have_text("Feuerwehr Eppertshausen")
    expect(page.locator("#eventDialog")).to_be_hidden()   # nur ein Event → keine Frage
    expect(page.locator("#menu .cat h2").first).to_have_text("Warm")
    assert tiles(page) == ["kinderpunsch", "gluehwein-rot"]


def test_mehrere_events_geraet_waehlt_und_merkt_sich(page, base_url, two_events):
    open_kasse(page, base_url, two_events)
    expect(page.locator("#eventList button")).to_have_count(2)
    choose_event(page, "sommerfest")
    expect(page.locator("#title")).to_have_text("Sommerfest")
    expect(page.locator("#subtitle")).to_have_text("")
    assert categories(page)[:2] == ["Getränke", "Schnaps"]
    assert tiles(page) == ["gluehwein-rot", "brettchen"]
    page.reload()
    expect(page.locator("#title")).to_have_text("Sommerfest")
    expect(page.locator("#eventDialog")).to_be_hidden()


def test_event_wechseln_ueber_titel(page, base_url, two_events):
    open_kasse(page, base_url, two_events)
    choose_event(page, "sommerfest")
    page.click("#brand")
    choose_event(page, "weihnachtsmarkt")
    expect(page.locator("#title")).to_have_text("Weihnachtsmarkt")
    assert tiles(page) == ["kinderpunsch", "gluehwein-rot"]


def test_verkauf_traegt_das_event(page, base_url, two_events):
    open_kasse(page, base_url, two_events)
    choose_event(page, "sommerfest")
    login(page)
    expect(page.locator("#syncDialog")).to_be_hidden()
    tap(page, "brettchen")
    page.click("#done")
    expect(page.locator("#syncCount")).to_have_text("")
    (sale,) = two_events.sales.values()
    assert sale["event_id"] == "sommerfest"


def test_offline_start_mit_event_aus_dem_speicher(page, base_url, two_events):
    open_kasse(page, base_url, two_events)
    choose_event(page, "sommerfest")
    two_events.offline = True
    page.reload()
    expect(page.locator("#title")).to_have_text("Sommerfest")
    assert tiles(page) == ["gluehwein-rot", "brettchen"]


def test_gewaehltes_event_deaktiviert_fragt_neu(page, base_url, two_events):
    open_kasse(page, base_url, two_events)
    choose_event(page, "sommerfest")
    two_events.events = [WM, {**SF, "active": False}, {"id": "hof", "name": "Hoffest", "subtitle": None, "active": True}]
    page.reload()
    expect(page.locator("#eventList button")).to_have_count(2)
    choose_event(page, "hof")
    expect(page.locator("#title")).to_have_text("Hoffest")


def test_event_name_mit_html_ist_nur_text(page, base_url, sb):
    sb.events = [{**WM, "name": '<img src=x onerror="window.__xss=1">'}]
    sb.event_items = [ei("weihnachtsmarkt", "kinderpunsch", "Warm", 10)]
    open_kasse(page, base_url, sb)
    expect(page.locator("#title")).to_have_text('<img src=x onerror="window.__xss=1">')
    assert page.evaluate("window.__xss") is None


def test_datenbank_ohne_events_wie_bisher(page, base_url, sb):
    sb.events_missing = True          # altes Schema: Tabelle gibt es nicht
    open_kasse(page, base_url, sb)
    expect(page.locator("#title")).to_have_text("Jugendfeuerwehr Weihnachtsmarkt")
    expect(page.locator("#menu .cat h2").first).to_have_text("Heißes & Warmes")
    assert tiles(page) == ["gluehwein-rot", "kinderpunsch", "brettchen"]
