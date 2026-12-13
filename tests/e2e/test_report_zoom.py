"""Browser-Tests: Zoomen in den Diagrammen der Auswertung (Verlauf und Uhrzeit)."""
from playwright.sync_api import expect

from test_report import open_report, page, points, report_login, show_day  # noqa: F401  (page = Fixture)

TL = "#tlChart"
TLBAR = "#tlZoom"
HOURS = "#hourChart"
HBAR = "#hourZoom"


def view(page, sel=TL):
    """Sichtbarer Bereich (erster, letzter Index) laut Diagramm."""
    lo, hi = page.eval_on_selector(sel, "b => [b.dataset.lo, b.dataset.hi]")
    return int(lo), int(hi)


def start(page, base_url, sb):
    open_report(page, base_url, sb)
    report_login(page)
    show_day(page, bucket="60")          # 12.12., 24 Stunden-Intervalle
    expect(page.locator(f"{TL} polyline")).to_have_count(1)
    page.locator(TL).scroll_into_view_if_needed()     # Mausaktionen brauchen das Diagramm im Bild


def plot_x(page, frac):
    """Bildschirm-x eines Anteils (0…1) der Zeichenfläche des Verlaufs."""
    return page.evaluate("""(f) => {
        const box = document.querySelector('#tlChart');
        const svg = box.querySelector('svg');
        const r = (svg || box).getBoundingClientRect();
        if (!svg) return r.left + f * r.width;
        const W = svg.viewBox.baseVal.width, s = r.width / W;
        return r.left + (44 + f * (W - 56)) * s;
    }""", frac)


def hour_x(page, h):
    """Bildschirm-x der Stunde h (Kommazahl, Mitte des Balkens = ganze Zahl), ungezoomt."""
    return page.evaluate("(h) => { const r = document.querySelector('#hourChart').getBoundingClientRect();"
                         " return r.left + (h + 0.5) / 24 * r.width; }", h)


def plot_y(page, sel=TL):
    return page.evaluate("(sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return r.top + r.height / 2; }", sel)


def pointer(page, kind, pid, x, y=None, sel=TL, ptype="touch"):
    """Künstliches Pointer-Ereignis (Playwright kann kein Mehrfinger-Touch)."""
    page.evaluate("""([kind, pid, x, y, sel, ptype]) => {
        const box = document.querySelector(sel);
        const r = box.getBoundingClientRect();
        const t = box.querySelector('svg') || box;
        t.dispatchEvent(new PointerEvent(kind, { pointerId: pid, pointerType: ptype, isPrimary: pid === 1,
            clientX: x, clientY: y ?? r.top + r.height / 2, button: 0, buttons: kind === 'pointerup' ? 0 : 1,
            bubbles: true, cancelable: true }));
    }""", [kind, pid, x, y, sel, ptype])


def test_zoom_knoepfe_im_verlauf(page, base_url, sb):
    start(page, base_url, sb)
    calls = len(sb.report_calls)
    bar = page.locator(TLBAR)
    expect(bar.locator('[data-zoom="in"]')).to_have_attribute("aria-label", "Verlauf vergrößern")
    expect(bar.locator('[data-zoom="out"]')).to_have_attribute("aria-label", "Verlauf verkleinern")
    expect(bar.locator('[data-zoom="reset"]')).to_have_text("Zurücksetzen")
    expect(bar.locator('[data-zoom="out"]')).to_be_disabled()
    expect(bar.locator('[data-zoom="reset"]')).to_be_disabled()
    expect(bar.locator(".zoom-range")).to_have_text("00:00 – 23:00")
    assert view(page) == (0, 23)

    bar.locator('[data-zoom="in"]').click()
    lo, hi = view(page)
    assert 0 < lo and hi < 23 and hi - lo == 15             # um die Mitte, 1,5-fach
    assert len(points(page, "brettchen")) == hi - lo + 1
    expect(bar.locator(".zoom-range")).to_have_text(f"{lo:02d}:00 – {hi:02d}:00")
    # Achsenbeschriftung zeigt den sichtbaren Bereich
    texts = page.locator(f"{TL} svg text").all_text_contents()
    assert f"{lo:02d}:00" in texts and f"{hi:02d}:00" in texts and "00:00" not in texts
    expect(bar.locator('[data-zoom="out"]')).to_be_enabled()

    bar.locator('[data-zoom="out"]').click()
    assert view(page) == (0, 23)
    while bar.locator('[data-zoom="in"]').is_enabled():     # bis zum Anschlag: 2 Intervalle
        bar.locator('[data-zoom="in"]').click()
    lo, hi = view(page)
    assert hi - lo == 1
    expect(bar.locator('[data-zoom="in"]')).to_be_disabled()
    bar.locator('[data-zoom="reset"]').click()
    assert view(page) == (0, 23)
    expect(bar.locator('[data-zoom="reset"]')).to_be_disabled()
    assert len(sb.report_calls) == calls, "Zoomen darf nicht neu laden"


def test_aufziehen_mit_der_maus_und_y_achse_passt_sich_an(page, base_url, sb):
    start(page, base_url, sb)
    page.click('#tlItems [data-item="gluehwein-rot"]')      # dazu: 2 und 3 Stück um 17/18 Uhr
    page.click('#tlItems [data-item="brettchen"]')          # weg
    labels = page.locator(f"{TL} svg text").all_text_contents()
    assert "5" in labels                                    # Maximum 3 → Achse bis 5
    y = plot_y(page)
    page.mouse.move(plot_x(page, 15.8 / 23), y)
    page.mouse.down()
    page.mouse.move(plot_x(page, 16.5 / 23), y, steps=4)
    expect(page.locator(f"{TL} .zoom-select")).to_have_count(1)
    page.mouse.move(plot_x(page, 17.1 / 23), y, steps=4)
    page.mouse.up()
    expect(page.locator(f"{TL} .zoom-select")).to_have_count(0)
    assert view(page) == (16, 17)
    labels = page.locator(f"{TL} svg text").all_text_contents()
    assert "2" in labels and "5" not in labels, labels      # sichtbar nur 0 und 2 → Achse bis 2
    titles = page.locator(f"{TL} circle title").all_text_contents()
    assert titles == ["Roter Glühwein · 12.12. 17:00: 2"], titles


def test_kurzer_klick_zoomt_nicht(page, base_url, sb):
    start(page, base_url, sb)
    x, y = plot_x(page, 0.5), plot_y(page)
    page.mouse.click(x, y)
    assert view(page) == (0, 23)


def test_mausrad_zoomt_um_den_zeiger(page, base_url, sb):
    start(page, base_url, sb)
    calls = len(sb.report_calls)
    y = plot_y(page)
    page.mouse.move(plot_x(page, 0.75), y)
    page.mouse.wheel(0, -200)
    expect(page.locator(TLBAR).locator('[data-zoom="reset"]')).to_be_enabled()
    lo, hi = view(page)
    assert lo > 0 and lo > 23 - hi                          # rechts (unter dem Zeiger) bleibt mehr stehen
    for _ in range(10):                                     # nach unten bis ganz heraus
        page.mouse.wheel(0, 300)
    assert view(page) == (0, 23)
    # Waagrechtes Rad verschiebt, wenn gezoomt
    page.locator(TLBAR).locator('[data-zoom="in"]').click()
    lo, _ = view(page)
    page.mouse.move(plot_x(page, 0.5), plot_y(page))        # Klick hat die Maus bewegt (evtl. auch gescrollt)
    page.mouse.wheel(200, 0)
    assert view(page)[0] > lo
    assert len(sb.report_calls) == calls


def test_ziehen_verschiebt_wenn_gezoomt(page, base_url, sb):
    start(page, base_url, sb)
    page.locator(TLBAR).locator('[data-zoom="in"]').click()
    lo, hi = view(page)
    y = plot_y(page)
    page.mouse.move(plot_x(page, 0.5), y)                   # nach links ziehen → späterer Zeitraum
    page.mouse.down()
    page.mouse.move(plot_x(page, 0.25), y, steps=5)
    page.mouse.up()
    lo2, hi2 = view(page)
    assert lo2 > lo and hi2 - lo2 == hi - lo
    page.mouse.move(plot_x(page, 0.25), y)                  # zurück nach rechts
    page.mouse.down()
    page.mouse.move(plot_x(page, 0.5), y, steps=5)
    page.mouse.up()
    assert view(page) == (lo, hi)


def test_mausrad_ohne_zoom_scrollt_die_seite_weiter(page, base_url, sb):
    start(page, base_url, sb)
    page.locator(TL).scroll_into_view_if_needed()
    page.mouse.move(plot_x(page, 0.5), plot_y(page))
    before = page.evaluate("scrollY")
    page.mouse.wheel(0, 200)                                # herauszoomen geht nicht → Seite scrollt
    page.wait_for_timeout(200)
    assert view(page) == (0, 23)
    assert page.evaluate("scrollY") > before


def test_touch_zwei_finger_zoom_ein_finger_verschieben_doppeltipp(page, base_url, sb):
    start(page, base_url, sb)
    assert page.eval_on_selector(TL, "b => getComputedStyle(b).touchAction") == "pan-y"
    a, b = plot_x(page, 0.4), plot_x(page, 0.6)
    # Ein Finger ohne Zoom: nichts passiert (Seite darf scrollen)
    pointer(page, "pointerdown", 1, a)
    pointer(page, "pointermove", 1, a + 80)
    pointer(page, "pointerup", 1, a + 80)
    assert view(page) == (0, 23)
    # Zwei Finger auseinander → hineinzoomen
    pointer(page, "pointerdown", 1, a)
    pointer(page, "pointerdown", 2, b)
    pointer(page, "pointermove", 1, a - 60)
    pointer(page, "pointermove", 2, b + 60)
    pointer(page, "pointerup", 1, a - 60)
    pointer(page, "pointerup", 2, b + 60)
    lo, hi = view(page)
    assert hi - lo < 20 and lo > 0
    # Ein Finger verschiebt jetzt
    pointer(page, "pointerdown", 3, b)
    pointer(page, "pointermove", 3, a)
    pointer(page, "pointerup", 3, a)
    assert view(page)[0] > lo
    # Abgebrochene Geste lässt den Stand
    v = view(page)
    pointer(page, "pointerdown", 4, a)
    pointer(page, "pointercancel", 4, a)
    assert view(page) == v
    # Doppeltipp setzt zurück
    pointer(page, "pointerdown", 5, a)
    pointer(page, "pointerup", 5, a)
    pointer(page, "pointerdown", 6, a)
    pointer(page, "pointerup", 6, a)
    assert view(page) == (0, 23)


def test_doppelklick_setzt_zurueck(page, base_url, sb):
    start(page, base_url, sb)
    page.locator(TLBAR).locator('[data-zoom="in"]').click()
    assert view(page) != (0, 23)
    page.mouse.dblclick(plot_x(page, 0.5), plot_y(page))
    assert view(page) == (0, 23)


def test_tastatur_im_diagramm(page, base_url, sb):
    start(page, base_url, sb)
    page.focus(TL)
    page.keyboard.press("+")
    lo, hi = view(page)
    assert hi - lo < 23
    page.keyboard.press("ArrowRight")
    assert view(page)[0] > lo
    page.keyboard.press("ArrowLeft")
    assert view(page)[0] == lo
    page.keyboard.press("-")
    assert view(page) == (0, 23)
    page.keyboard.press("+")
    page.keyboard.press("0")
    assert view(page) == (0, 23)


def test_neue_filter_setzen_zoom_zurueck_andere_einstellungen_nicht(page, base_url, sb):
    start(page, base_url, sb)
    page.locator(TLBAR).locator('[data-zoom="in"]').click()
    v = view(page)
    page.click('#tlMetric [data-metric="cents"]')            # Wert umschalten: Zoom bleibt
    assert view(page) == v
    page.check("#tlCumulative")
    assert view(page) == v
    page.click("#showBtn")                                   # neu laden: ganzer Zeitraum
    page.wait_for_timeout(250)
    assert view(page) == (0, 23)
    expect(page.locator(TLBAR).locator('[data-zoom="reset"]')).to_be_disabled()


def test_zoom_ueber_mehrere_tage_zeigt_datum(page, base_url, sb):
    open_report(page, base_url, sb)
    report_login(page)
    page.fill("#fromDate", "2026-12-11")
    page.fill("#toDate", "2026-12-12")
    page.select_option("#tlBucket", "60")
    page.wait_for_timeout(250)
    expect(page.locator(TLBAR).locator(".zoom-range")).to_have_text("11.12. 00:00 – 12.12. 23:00")
    page.locator(TLBAR).locator('[data-zoom="in"]').click()
    lo, hi = view(page)
    assert (lo, hi) != (0, 47)
    expect(page.locator(TLBAR).locator(".zoom-range")).to_contain_text("11.12.")


def test_ohne_kurve_keine_zoom_knoepfe(page, base_url, sb):
    start(page, base_url, sb)
    page.click('#tlItems [data-item="brettchen"]')           # nichts ausgewählt
    expect(page.locator(f"{TL} .tl-empty")).to_be_visible()
    expect(page.locator(TLBAR).locator('[data-zoom="in"]')).to_be_disabled()
    expect(page.locator(TLBAR).locator(".zoom-range")).to_have_text("")
    page.mouse.move(plot_x(page, 0.5), plot_y(page))
    page.mouse.wheel(0, -200)                                # nichts zu zoomen
    pointer(page, "pointerdown", 1, plot_x(page, 0.5))
    pointer(page, "pointerup", 1, plot_x(page, 0.5))


def test_uhrzeit_diagramm_zoomen(page, base_url, sb):
    start(page, base_url, sb)
    calls = len(sb.report_calls)
    bar = page.locator(HBAR)
    expect(page.locator(f"{HOURS} .vbar")).to_have_count(24)
    expect(bar.locator(".zoom-range")).to_have_text("0–24 Uhr")
    expect(bar.locator('[data-zoom="in"]')).to_have_attribute("aria-label", "Uhrzeit vergrößern")
    bar.locator('[data-zoom="in"]').click()
    lo, hi = view(page, HOURS)
    expect(page.locator(f"{HOURS} .vbar")).to_have_count(hi - lo + 1)
    expect(bar.locator(".zoom-range")).to_have_text(f"{lo}–{hi + 1} Uhr")
    expect(page.locator(f"{HOURS} .vbar").first.locator(".vbar-label")).to_have_text(str(lo))
    # Aufziehen 17–19 Uhr: Balken passen sich dem sichtbaren Maximum an
    bar.locator('[data-zoom="reset"]').click()
    page.locator(HOURS).scroll_into_view_if_needed()
    y = plot_y(page, HOURS)
    page.mouse.move(hour_x(page, 16.6), y)
    page.mouse.down()
    page.mouse.move(hour_x(page, 17.4), y, steps=4)
    page.mouse.up()
    assert view(page, HOURS) == (17, 18)
    expect(page.locator(f"{HOURS} .vbar")).to_have_count(2)
    expect(page.locator(f"{HOURS} .vbar").first).to_have_attribute("title", "17–18 Uhr: 2 Artikel, 5,00\xa0€")
    h = page.eval_on_selector(f"{HOURS} .vbar .vbar-fill", "f => f.style.height")
    assert h == "100%"                                       # 2 Artikel = sichtbares Maximum
    page.mouse.dblclick(hour_x(page, 12), y)
    expect(page.locator(f"{HOURS} .vbar")).to_have_count(24)
    assert len(sb.report_calls) == calls
