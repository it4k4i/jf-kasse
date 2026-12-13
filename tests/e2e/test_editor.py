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


def edit_item(page, item_id, **fields):
    page.click(f'#menu .tile[data-id="{item_id}"]')
    fill_item(page, **fields)


def fill_item(page, name=None, note=None, price=None, pfand=None, category=None, new_category=None, active=None):
    expect(page.locator("#itemDialog")).to_be_visible()
    for sel, v in (("#itemName", name), ("#itemNote", note), ("#itemPrice", price), ("#itemPfand", pfand)):
        if v is not None:
            page.fill(sel, v)
    if category is not None:
        page.select_option("#itemCategory", category)
    if new_category is not None:
        page.select_option("#itemCategory", "")
        page.fill("#itemNewCat", new_category)
    if active is not None:
        page.set_checked("#itemActive", active)
    page.click("#itemDialog button[value=save]")


def row(sb, item_id):
    return next(r for r in sb.rows if r["id"] == item_id)


def test_artikel_aendern_wird_gespeichert(page, base_url, wm):
    open_admin(page, base_url, wm)
    edit_item(page, "kinderpunsch", name="Punsch", note="heiß", price="2,50", pfand="2")
    expect(page.locator("#itemDialog")).to_be_hidden()
    expect(page.locator('#menu .tile[data-id="kinderpunsch"] .name')).to_have_text("Punsch")
    until(page, "KasseSync.status().adminPending === 0")
    r = row(wm, "kinderpunsch")
    assert (r["name"], r["note"], r["price_cents"], r["pfand"], r["active"]) == ("Punsch", "heiß", 250, 2, True)
    page.click("#adminToggle")
    expect(page.locator('#menu .tile[data-id="kinderpunsch"] .price')).to_have_text("2,50\xa0€")


def test_artikel_ausblenden_und_wieder_einblenden(page, base_url, wm):
    open_admin(page, base_url, wm)
    edit_item(page, "kinderpunsch", active=False)
    expect(page.locator('#menu .hidden-item .tile[data-id="kinderpunsch"]')).to_have_count(1)   # Admin sieht es noch
    until(page, "KasseSync.status().adminPending === 0")
    assert row(wm, "kinderpunsch")["active"] is False
    page.click("#adminToggle")
    expect(page.locator('#menu .tile[data-id="kinderpunsch"]')).to_have_count(0)                 # Kasse nicht
    page.reload()                                                                                # wieder vom Server
    page.click("#adminToggle")
    edit_item(page, "kinderpunsch", active=True)
    until(page, "KasseSync.status().adminPending === 0")
    assert row(wm, "kinderpunsch")["active"] is True


@pytest.mark.parametrize("field,value,msg", [
    ("name", "   ", "Name"),
    ("price", "", "Preis"),
    ("pfand", "", "Pfand"),
    ("pfand", "51", "Pfand"),
])
def test_artikel_eingaben_werden_geprueft(page, base_url, wm, field, value, msg):
    open_admin(page, base_url, wm)
    edit_item(page, "kinderpunsch", **{field: value})
    expect(page.locator("#itemDialog")).to_be_visible()
    expect(page.locator("#itemError")).to_contain_text(msg)
    assert admin_box(page) == [] and not wm.admin_calls


def test_preisfeld_laesst_nur_betraege_zu(page, base_url, wm):
    open_admin(page, base_url, wm)
    page.click('#menu .tile[data-id="kinderpunsch"]')
    page.fill("#itemPrice", "")
    page.type("#itemPrice", "3a.5x")
    expect(page.locator("#itemPrice")).to_have_value("3,5")
    page.fill("#itemPfand", "")
    page.type("#itemPfand", "x1y2z3")
    expect(page.locator("#itemPfand")).to_have_value("12")


def test_unveraendert_speichern_sendet_nichts(page, base_url, wm):
    open_admin(page, base_url, wm)
    edit_item(page, "kinderpunsch")
    expect(page.locator("#itemDialog")).to_be_hidden()
    assert admin_box(page) == []


XSS = '<img src=x onerror="window.__xss=1">'


def test_xss_im_artikelnamen_ist_nur_text(page, base_url, wm):
    open_admin(page, base_url, wm)
    edit_item(page, "kinderpunsch", name=XSS[:60], note=XSS)
    expect(page.locator('#menu .tile[data-id="kinderpunsch"] .name')).to_have_text(XSS[:60])
    until(page, "KasseSync.status().adminPending === 0")
    page.click("#adminToggle")
    expect(page.locator('#menu .tile[data-id="kinderpunsch"] .note')).to_have_text(XSS)
    page.reload()
    expect(page.locator('#menu .tile[data-id="kinderpunsch"] .name')).to_have_text(XSS[:60])
    assert page.evaluate("window.__xss") is None
    assert page.locator("#menu img").count() == 0


def layout_rows(sb, event_id="weihnachtsmarkt"):
    rows = sorted((x for x in sb.event_items if x["event_id"] == event_id), key=lambda x: x["sort"])
    return [(x["item_id"], x["category"]) for x in rows]


def test_kachel_innerhalb_der_kategorie_verschieben(page, base_url, wm):
    open_admin(page, base_url, wm)
    page.click('[data-move="1"][data-id="kinderpunsch"]')
    assert tiles(page) == ["gluehwein-rot", "kinderpunsch", "brettchen"]
    page.click('[data-move="-1"][data-id="gluehwein-rot"]')             # ganz vorne: bleibt
    page.click('[data-move="1"][data-id="kinderpunsch"]')               # letzte in der Kategorie: bleibt
    assert tiles(page) == ["gluehwein-rot", "kinderpunsch", "brettchen"]
    until(page, "KasseSync.status().adminPending === 0")
    assert layout_rows(wm) == [("gluehwein-rot", "Warm"), ("kinderpunsch", "Warm"), ("brettchen", "Schnaps")]
    page.click("#adminToggle")
    assert tiles(page) == ["gluehwein-rot", "kinderpunsch", "brettchen"]


def test_kategorie_verschieben(page, base_url, wm):
    open_admin(page, base_url, wm)
    page.click('[data-cat-move="-1"][data-cat="Schnaps"]')
    assert categories(page) == ["Schnaps", "Warm"]
    assert tiles(page) == ["brettchen", "kinderpunsch", "gluehwein-rot"]
    until(page, "KasseSync.status().adminPending === 0")
    assert layout_rows(wm)[0] == ("brettchen", "Schnaps")


def test_kategorie_wechseln_und_neue_kategorie(page, base_url, wm):
    open_admin(page, base_url, wm)
    edit_item(page, "kinderpunsch", category="Schnaps")
    assert categories(page) == ["Warm", "Schnaps"]
    assert tiles(page) == ["gluehwein-rot", "brettchen", "kinderpunsch"]
    edit_item(page, "gluehwein-rot", new_category="Kalt & Lecker")
    assert categories(page) == ["Schnaps", "Kalt & Lecker"]
    until(page, "KasseSync.status().adminPending === 0")
    assert layout_rows(wm) == [("brettchen", "Schnaps"), ("kinderpunsch", "Schnaps"), ("gluehwein-rot", "Kalt & Lecker")]


def test_neue_kategorie_braucht_namen(page, base_url, wm):
    open_admin(page, base_url, wm)
    edit_item(page, "kinderpunsch", new_category="  ")
    expect(page.locator("#itemError")).to_contain_text("Kategorie")


def test_artikel_aus_event_entfernen(page, base_url, wm):
    open_admin(page, base_url, wm)
    page.click('#menu .tile[data-id="brettchen"]')
    page.click("#itemRemove")
    expect(page.locator("#itemDialog")).to_be_hidden()
    assert tiles(page) == ["kinderpunsch", "gluehwein-rot"]
    until(page, "KasseSync.status().adminPending === 0")
    assert [i for i, _c in layout_rows(wm)] == ["kinderpunsch", "gluehwein-rot"]
    assert row(wm, "brettchen").get("active", True) is True       # nur aus dem Event, nicht gelöscht


def test_neuer_artikel_mit_eindeutiger_id(page, base_url, wm):
    open_admin(page, base_url, wm)
    page.click("#newItemBtn")
    expect(page.locator("#itemTitle")).to_have_text("Neuer Artikel")
    expect(page.locator("#itemRemove")).to_be_hidden()
    fill_item(page, name="Kinderpunsch", price="1,50", pfand="0", category="Schnaps")
    expect(page.locator("#itemDialog")).to_be_hidden()
    assert tiles(page) == ["kinderpunsch", "gluehwein-rot", "brettchen", "kinderpunsch-2"]
    until(page, "KasseSync.status().adminPending === 0")
    assert [n for n, _p in wm.admin_calls] == ["save_item", "save_layout"]     # Artikel vor Anordnung
    assert row(wm, "kinderpunsch-2")["price_cents"] == 150
    assert layout_rows(wm)[-1] == ("kinderpunsch-2", "Schnaps")
    page.click("#adminToggle")
    tap(page, "kinderpunsch-2")
    expect(page.locator("#total")).to_have_text("1,50\xa0€")


def test_vorhandenen_artikel_hinzufuegen(page, base_url, wm):
    wm.rows.append({"id": "eierlikoer", "category": "Liköre", "name": "Eierlikör", "note": None,
                    "price_cents": 250, "pfand": 1, "sort": 4, "active": False})
    wm.event_items = [x for x in wm.event_items if x["item_id"] != "brettchen"]
    open_admin(page, base_url, wm)
    page.click("#pickItemBtn")
    expect(page.locator("#pickDialog")).to_be_visible()
    expect(page.locator("#pickList button")).to_have_count(2)          # brettchen + ausgeblendeter eierlikoer
    page.click('#pickList [data-pick="eierlikoer"]')
    fill_item(page, new_category="Liköre", active=True)
    assert categories(page) == ["Warm", "Liköre"]
    until(page, "KasseSync.status().adminPending === 0")
    assert row(wm, "eierlikoer")["active"] is True
    assert layout_rows(wm)[-1] == ("eierlikoer", "Liköre")
    page.click("#pickItemBtn")
    expect(page.locator("#pickList button")).to_have_count(1)


def open_events(page):
    page.click("#brand")
    expect(page.locator("#eventDialog")).to_be_visible()
    expect(page.locator("#eventAdmin")).to_be_visible()


def fill_event(page, name=None, subtitle=None, active=None, copy=None):
    expect(page.locator("#eventEditDialog")).to_be_visible()
    if name is not None:
        page.fill("#eventName", name)
    if subtitle is not None:
        page.fill("#eventSubtitle", subtitle)
    if active is not None:
        page.set_checked("#eventActive", active)
    if copy is not None:
        page.set_checked("#eventCopy", copy)
    page.click("#eventEditDialog button[value=save]")


def test_kasse_kann_events_nicht_verwalten(page, base_url, wm):
    open_kasse(page, base_url, wm)
    login(page)
    expect(page.locator("#syncDialog")).to_be_hidden()
    page.click("#brand")                                # nur ein Event → nichts zu wählen
    expect(page.locator("#eventDialog")).to_be_hidden()
    wm.events.append(dict(SF))
    page.reload()
    page.click("#brand")                                # jetzt zwei Events → wählen ja, verwalten nein
    expect(page.locator("#eventDialog")).to_be_visible()
    expect(page.locator("#eventAdmin")).to_be_hidden()
    expect(page.locator("#newEventBtn")).to_be_hidden()


def test_neues_event_mit_kopierter_anordnung(page, base_url, wm):
    open_admin(page, base_url, wm, edit=False)
    open_events(page)                                   # Admin: auch bei nur einem Event
    page.click("#newEventBtn")
    expect(page.locator("#eventCopyField")).to_be_visible()
    fill_event(page, name="Sommerfest 2027", subtitle="Am Gerätehaus", copy=True)
    expect(page.locator("#eventEditDialog")).to_be_hidden()
    expect(page.locator("#eventDialog")).to_be_hidden()
    expect(page.locator("#title")).to_have_text("Sommerfest 2027")            # Gerät wechselt aufs neue Event
    assert tiles(page) == ["kinderpunsch", "gluehwein-rot", "brettchen"]
    until(page, "KasseSync.status().adminPending === 0")
    assert [n for n, _p in wm.admin_calls] == ["save_event", "save_layout"]
    ev = next(e for e in wm.events if e["id"] == "sommerfest-2027")
    assert (ev["name"], ev["subtitle"], ev["active"]) == ("Sommerfest 2027", "Am Gerätehaus", True)
    assert layout_rows(wm, "sommerfest-2027") == layout_rows(wm)


def test_neues_leeres_event_und_artikel_dazu(page, base_url, wm):
    open_admin(page, base_url, wm)
    page.click("#eventsBtn")
    page.click("#newEventBtn")
    fill_event(page, name="Hoffest", copy=False)
    expect(page.locator("#title")).to_have_text("Hoffest")
    assert tiles(page) == []
    page.click("#newItemBtn")
    expect(page.locator("#itemNewCatField")).to_be_visible()                  # noch keine Kategorie
    fill_item(page, name="Bratwurst", price="3", new_category="Essen")
    assert tiles(page) == ["bratwurst"]
    until(page, "KasseSync.status().adminPending === 0")
    assert layout_rows(wm, "hoffest") == [("bratwurst", "Essen")]
    assert layout_rows(wm) == [("kinderpunsch", "Warm"), ("gluehwein-rot", "Warm"), ("brettchen", "Schnaps")]


def test_event_umbenennen_deaktivieren_und_wieder_aktivieren(page, base_url, wm):
    wm.events.append(dict(SF))
    page.sb = wm
    open_kasse(page, base_url, wm)
    page.click('#eventList [data-event="weihnachtsmarkt"]')     # Auswahl zuerst (sonst verdeckt sie alles)
    admin_login(page)
    open_events(page)
    page.click('#eventAdminList [data-edit-event="sommerfest"]')
    expect(page.locator("#eventCopyField")).to_be_hidden()
    expect(page.locator("#eventName")).to_have_value("Sommerfest")
    fill_event(page, name="Sommerfest 2026", active=False)
    expect(page.locator("#eventList button")).to_have_count(1)                # nur noch ein aktives
    expect(page.locator('#eventAdminList [data-edit-event="sommerfest"]')).to_contain_text("inaktiv")
    until(page, "KasseSync.status().adminPending === 0")
    sf = next(e for e in wm.events if e["id"] == "sommerfest")
    assert (sf["name"], sf["active"]) == ("Sommerfest 2026", False)
    page.click('#eventAdminList [data-edit-event="sommerfest"]')
    fill_event(page, active=True)
    expect(page.locator("#eventList button")).to_have_count(2)
    until(page, "KasseSync.status().adminPending === 0")
    assert next(e for e in wm.events if e["id"] == "sommerfest")["active"] is True


def test_event_name_wird_geprueft(page, base_url, wm):
    open_admin(page, base_url, wm, edit=False)
    open_events(page)
    page.click("#newEventBtn")
    fill_event(page, name="   ")
    expect(page.locator("#eventError")).to_contain_text("Name")
    assert admin_box(page) == []
    page.click("#eventEditDialog button[value=cancel]")
    expect(page.locator("#eventEditDialog")).to_be_hidden()


def test_erstes_event_uebernimmt_bisherige_preisliste(page, base_url, sb):
    page.sb = sb                                        # Tabellen da, aber noch kein Event
    open_admin(page, base_url, sb)
    expect(page.locator("#menu")).to_contain_text("Kein Event")
    page.click("#eventsBtn")
    page.click("#newEventBtn")
    fill_event(page, name="Weihnachtsmarkt", copy=True)
    expect(page.locator("#title")).to_have_text("Weihnachtsmarkt")
    assert categories(page) == ["Heißes & Warmes", "Liköre"]
    until(page, "KasseSync.status().adminPending === 0")
    assert layout_rows(sb) == [("gluehwein-rot", "Heißes & Warmes"), ("kinderpunsch", "Heißes & Warmes"), ("brettchen", "Liköre")]


def test_xss_im_eventnamen_im_editor(page, base_url, wm):
    open_admin(page, base_url, wm, edit=False)
    open_events(page)
    page.click("#newEventBtn")
    fill_event(page, name=XSS, subtitle=XSS, copy=False)
    expect(page.locator("#title")).to_have_text(XSS)
    open_events(page)
    expect(page.locator("#eventAdminList")).to_contain_text(XSS)
    assert page.evaluate("window.__xss") is None
    assert page.locator("img[src=x]").count() == 0


def test_offline_bearbeiten_bleibt_nach_neuladen_und_wird_spaeter_gesendet(page, base_url, wm):
    open_admin(page, base_url, wm)
    wm.offline = True                                   # Server nicht erreichbar
    edit_item(page, "kinderpunsch", name="Punsch offline")
    page.click('[data-move="1"][data-id="kinderpunsch"]')
    expect(page.locator("#syncCount")).to_have_text("2")
    page.reload()
    expect(page.locator('#menu .tile[data-id="kinderpunsch"] .name')).to_have_text("Punsch offline")
    assert tiles(page) == ["gluehwein-rot", "kinderpunsch", "brettchen"]
    wm.offline = False
    page.evaluate("window.dispatchEvent(new Event('online'))")
    until(page, "KasseSync.status().adminPending === 0")
    assert row(wm, "kinderpunsch")["name"] == "Punsch offline"
    assert layout_rows(wm)[:2] == [("gluehwein-rot", "Warm"), ("kinderpunsch", "Warm")]
    expect(page.locator('#menu .tile[data-id="kinderpunsch"] .name')).to_have_text("Punsch offline")


def test_abgelehnte_aenderung_zeigt_fehler_im_editor(page, base_url, wm):
    open_admin(page, base_url, wm)
    wm.admin_fail_status = 400
    edit_item(page, "kinderpunsch", name="Punsch")
    expect(page.locator("#adminError")).to_contain_text("abgelehnt")


def test_abmelden_beendet_den_editor(page, base_url, wm):
    open_admin(page, base_url, wm)
    page.click("#syncBtn")
    page.click("#logoutBtn")
    expect(page.locator("#adminToggle")).to_be_hidden()
    expect(page.locator("#adminBanner")).to_be_hidden()
    expect(page.locator("#menu [data-move]")).to_have_count(0)
    tap(page, "kinderpunsch")                                           # wieder normale Kasse
    expect(page.locator("#cartLines .empty")).to_have_count(0)


def test_preise_aendern_und_bearbeiten_schliessen_sich_aus(page, base_url, wm):
    open_admin(page, base_url, wm, edit=False)
    page.click("#editToggle")
    page.click("#adminToggle")
    expect(page.locator("#editToggle")).to_have_attribute("aria-pressed", "false")
    expect(page.locator("#editBanner")).to_be_hidden()
    expect(page.locator("#editToggle")).to_be_hidden()                  # im Editor gar nicht wählbar
    page.click("#adminToggle")
    page.click("#editToggle")
    expect(page.locator("#editBanner")).to_be_visible()
    expect(page.locator("#adminBanner")).to_be_hidden()


def test_kopfzeile_passt_auf_das_handy(page, base_url, wm):
    open_admin(page, base_url, wm)
    over = page.evaluate("document.documentElement.scrollWidth - window.innerWidth")
    assert over <= 0
    box = page.locator("#lockBtn").bounding_box()
    assert box["x"] + box["width"] <= page.viewport_size["width"]


def test_abmelden_mit_offenen_aenderungen_fragt_nach(page, base_url, wm):
    open_admin(page, base_url, wm)
    wm.offline = True
    edit_item(page, "kinderpunsch", name="Punsch")
    page.click("#syncBtn")
    expect(page.locator("#syncPending")).to_have_text("1")
    messages = []
    page.once("dialog", lambda d: (messages.append(d.message), d.dismiss()))
    page.click("#logoutBtn")
    expect(page.locator("#logoutBtn")).to_be_visible()                  # noch angemeldet
    assert "Änderungen" in messages[0]
    assert len(admin_box(page)) == 1


def test_dialog_und_titel_passen_auf_das_handy(page, base_url, wm):
    open_admin(page, base_url, wm)
    expect(page.locator("#checkToggle")).to_be_hidden()                 # im Editor nicht gebraucht
    expect(page.locator("#editToggle")).to_be_hidden()
    assert page.locator("#title").bounding_box()["width"] >= 60          # Eventname bleibt lesbar
    page.click('#menu .tile[data-id="kinderpunsch"]')
    dlg = page.locator("#itemDialog").bounding_box()
    pfand = page.locator("#itemPfand").bounding_box()
    assert pfand["x"] + pfand["width"] <= dlg["x"] + dlg["width"]
    page.click("#itemDialog button[value=cancel]")
    page.click("#adminToggle")
    expect(page.locator("#checkToggle")).to_be_visible()


def test_alte_datenbank_ohne_events_editor_zeigt_hinweis(page, base_url, sb):
    sb.events_missing = True
    page.sb = sb
    open_admin(page, base_url, sb)
    expect(page.locator("#menu")).to_contain_text("schema.sql")
    for btn in ("#newItemBtn", "#pickItemBtn", "#eventsBtn"):
        expect(page.locator(btn)).to_be_hidden()
    page.click("#brand")
    expect(page.locator("#eventDialog")).to_be_hidden()
    page.click("#adminToggle")
    assert tiles(page) == ["gluehwein-rot", "kinderpunsch", "brettchen"]   # Kasse wie bisher


@pytest.mark.parametrize("edit", [False, True], ids=["admin", "admin-bearbeiten"])
def test_event_name_bleibt_auf_dem_handy_lesbar(page, base_url, wm, edit):
    """Auch mit allen Admin-Knöpfen darf der Event-Name oben links nicht verschwinden
    (CI hat andere Schriften als lokal – deshalb eine feste Mindestbreite prüfen)."""
    open_admin(page, base_url, wm, edit=edit)
    expect(page.locator("#reportTab")).to_be_visible()
    box = page.locator("#brand").bounding_box()
    assert box and box["width"] >= 80, box
    lock = page.locator("#lockBtn").bounding_box()
    assert lock["x"] + lock["width"] <= page.viewport_size["width"], "Knöpfe ragen aus dem Bildschirm"
