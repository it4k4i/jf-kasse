// Unit-Tests für Events, Katalog und Admin-Änderungen in core.js
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const Core = require("../../core.js");

const item = (id, over = {}) => ({ id, name: id.toUpperCase(), note: null, price_cents: 250, pfand: 1, active: true, ...over });
const catalog = () => ({
  items: [item("gluehwein"), item("punsch", { price_cents: 200 }), item("wurst", { pfand: 0 }), item("weg", { active: false })],
  events: [
    { id: "weihnachtsmarkt", name: "Weihnachtsmarkt", subtitle: "Feuerwehr", active: true },
    { id: "sommerfest", name: "Sommerfest", subtitle: null, active: true },
    { id: "alt", name: "Alt", subtitle: null, active: false },
  ],
  eventItems: [
    { event_id: "weihnachtsmarkt", item_id: "punsch", category: "Heißes", sort: 20 },
    { event_id: "weihnachtsmarkt", item_id: "gluehwein", category: "Heißes", sort: 10 },
    { event_id: "weihnachtsmarkt", item_id: "weg", category: "Heißes", sort: 30 },
    { event_id: "sommerfest", item_id: "wurst", category: "Essen", sort: 10 },
    { event_id: "sommerfest", item_id: "gluehwein", category: "Getränke", sort: 5 },
  ],
});

/* ---------------- validateCatalog ---------------- */

test("validateCatalog: gültiger Katalog bleibt vollständig", () => {
  const c = Core.validateCatalog(catalog());
  assert.equal(c.items.length, 4);
  assert.equal(c.events.length, 3);
  assert.equal(c.eventItems.length, 5);
});

test("validateCatalog: verwirft manipulierte Einträge", () => {
  const raw = catalog();
  raw.items.push(item("x\"><img src=x>"), item("neg", { price_cents: -1 }), item("gluehwein"), null, 7);
  raw.events.push({ id: "bad id", name: "x", active: true }, { id: "leer", name: "  ", active: true },
    { id: "weihnachtsmarkt", name: "doppelt", active: true });
  raw.eventItems.push(
    { event_id: "gibtsnicht", item_id: "wurst", category: "x", sort: 1 },   // Event fehlt
    { event_id: "sommerfest", item_id: "gibtsnicht", category: "x", sort: 1 }, // Artikel fehlt
    { event_id: "sommerfest", item_id: "wurst", category: "doppelt", sort: 1 },
    { event_id: "sommerfest", item_id: "punsch", category: "", sort: 1 },
    { event_id: "sommerfest", item_id: "punsch", category: "x", sort: 1.5 },
  );
  const c = Core.validateCatalog(raw);
  assert.deepEqual(c.items.map((i) => i.id), ["gluehwein", "punsch", "wurst", "weg"]);
  assert.deepEqual(c.events.map((e) => e.name), ["Weihnachtsmarkt", "Sommerfest", "Alt"]);
  assert.equal(c.eventItems.length, 5);
});

test("validateCatalog: Unsinn → null", () => {
  for (const bad of [null, undefined, 42, "x", [], { items: [] }, { items: "x", events: [], eventItems: [] }]) {
    assert.equal(Core.validateCatalog(bad), null, JSON.stringify(bad));
  }
});

/* ---------------- activeEvents / menuForEvent ---------------- */

test("activeEvents: nur aktive, mehrere parallel", () => {
  assert.deepEqual(Core.activeEvents(Core.validateCatalog(catalog())).map((e) => e.id), ["weihnachtsmarkt", "sommerfest"]);
});

test("menuForEvent: Kategorien und Reihenfolge des Events, nur aktive Artikel", () => {
  const c = Core.validateCatalog(catalog());
  assert.deepEqual(Core.menuForEvent(c, "weihnachtsmarkt"), [
    { category: "Heißes", items: [
      { id: "gluehwein", name: "GLUEHWEIN", price: 2.5, pfand: 1 },
      { id: "punsch", name: "PUNSCH", price: 2, pfand: 1 },
    ] },
  ]);
});

test("menuForEvent: derselbe Artikel steht in einem anderen Event anders", () => {
  const menu = Core.menuForEvent(Core.validateCatalog(catalog()), "sommerfest");
  assert.deepEqual(menu.map((c) => c.category), ["Getränke", "Essen"]);
  assert.equal(menu[0].items[0].id, "gluehwein");
});

test("menuForEvent: unbekanntes, inaktives oder leeres Event → null", () => {
  const c = Core.validateCatalog(catalog());
  assert.equal(Core.menuForEvent(c, "gibtsnicht"), null);
  assert.equal(Core.menuForEvent(c, "alt"), null);
  assert.equal(Core.menuForEvent({ ...c, eventItems: [] }, "sommerfest"), null);
});

/* ---------------- Verkauf mit Event ---------------- */

const saleArgs = (over = {}) => ({
  cart: new Map([["gluehwein", 1]]), returns: 0, pfandCents: 100, device: "Tablet 1",
  itemsById: new Map([["gluehwein", { name: "Glühwein", pfand: 1 }]]), priceOf: () => 250, ...over,
});

test("buildSale: trägt das Event, an dem verkauft wurde", () => {
  const sale = Core.buildSale(saleArgs({ eventId: "sommerfest" }));
  assert.equal(sale.event_id, "sommerfest");
  assert.ok(Core.validateSale(sale));
});

test("buildSale: ohne (gültiges) Event kein event_id-Feld", () => {
  assert.equal("event_id" in Core.buildSale(saleArgs()), false);
  assert.equal("event_id" in Core.buildSale(saleArgs({ eventId: "x'; drop" })), false);
});

test("validateSale: alter Verkauf ohne Event aus der Warteschlange bleibt gültig", () => {
  assert.ok(Core.validateSale(Core.buildSale(saleArgs())));
});

test("validateSale: manipuliertes Event wird abgelehnt", () => {
  const sale = Core.buildSale(saleArgs({ eventId: "sommerfest" }));
  for (const bad of ["", "A", "x'; drop table sales;--", "a".repeat(41), 7, null, {}]) {
    assert.equal(Core.validateSale({ ...sale, event_id: bad }), false, JSON.stringify(bad));
  }
});

/* ---------------- Admin-Änderungen (offline-fähig) ---------------- */

const T = (h) => new Date(`2026-12-10T${String(h).padStart(2, "0")}:00:00Z`);
const newItem = { id: "bratwurst", name: "Bratwurst", note: "mit Senf", price_cents: 300, pfand: 0, active: true };

test("adminOp: baut gültige Änderungen mit Zeitpunkt und eigener ID", () => {
  const op = Core.adminOp("item", { item: newItem }, T(10));
  assert.equal(op.type, "item");
  assert.equal(op.changed_at, "2026-12-10T10:00:00.000Z");
  assert.match(op.id, /^[0-9a-f-]{36}$/);
  assert.ok(Core.validateAdminOp(op));
  assert.ok(Core.validateAdminOp(Core.adminOp("event", { event: { id: "fest", name: "Fest", subtitle: null, active: true } })));
  assert.ok(Core.validateAdminOp(Core.adminOp("layout", { event_id: "fest", layout: [{ item_id: "wurst", category: "Essen", sort: 10 }] })));
});

test("validateAdminOp: lehnt manipulierte Warteschlangen-Einträge ab", () => {
  const ok = Core.adminOp("item", { item: newItem }, T(10));
  const layout = Core.adminOp("layout", { event_id: "fest", layout: [] }, T(10));
  const bad = [
    null, 5, { ...ok, type: "sql" }, { ...ok, id: "1; drop" }, { ...ok, changed_at: "gestern" },
    { ...ok, extra: true }, { ...ok, item: { ...newItem, price_cents: -1 } }, { ...ok, item: { ...newItem, id: "A B" } },
    { ...ok, item: { ...newItem, admin: true } }, { ...ok, item: { ...newItem, active: "ja" } },
    { ...layout, event_id: "x y" }, { ...layout, layout: "[]" },
    { ...layout, layout: [{ item_id: "a", category: "x", sort: 1, price_cents: 0 }] },
    { ...layout, layout: [{ item_id: "a", category: "x", sort: 1 }, { item_id: "a", category: "y", sort: 2 }] },
  ];
  for (const op of bad) assert.equal(Core.validateAdminOp(op), false, JSON.stringify(op));
});

test("applyAdminOp: neuer Artikel ist sofort lokal da (auch offline)", () => {
  const c = Core.applyAdminOp(Core.validateCatalog(catalog()), Core.adminOp("item", { item: newItem }, T(10)));
  assert.equal(c.items.find((i) => i.id === "bratwurst").price_cents, 300);
});

test("applyAdminOp: letzte Änderung gewinnt, ältere wird ignoriert", () => {
  let c = Core.validateCatalog(catalog());
  c = Core.applyAdminOp(c, Core.adminOp("item", { item: { ...newItem, price_cents: 350 } }, T(11)));
  c = Core.applyAdminOp(c, Core.adminOp("item", { item: { ...newItem, price_cents: 100 } }, T(10)));
  assert.equal(c.items.find((i) => i.id === "bratwurst").price_cents, 350);
});

test("applyAdminOp: Event anlegen und deaktivieren", () => {
  let c = Core.validateCatalog(catalog());
  c = Core.applyAdminOp(c, Core.adminOp("event", { event: { id: "fest", name: "Fest", subtitle: "Hof", active: true } }, T(10)));
  assert.deepEqual(Core.activeEvents(c).map((e) => e.id), ["weihnachtsmarkt", "sommerfest", "fest"]);
  c = Core.applyAdminOp(c, Core.adminOp("event", { event: { id: "sommerfest", name: "Sommerfest", subtitle: null, active: false } }, T(11)));
  assert.deepEqual(Core.activeEvents(c).map((e) => e.id), ["weihnachtsmarkt", "fest"]);
});

test("applyAdminOp: Anordnung ersetzt nur die des einen Events", () => {
  let c = Core.validateCatalog(catalog());
  c = Core.applyAdminOp(c, Core.adminOp("layout", { event_id: "sommerfest", layout: [
    { item_id: "wurst", category: "Grill", sort: 10 }, { item_id: "punsch", category: "Getränke", sort: 20 },
  ] }, T(10)));
  assert.deepEqual(Core.menuForEvent(c, "sommerfest").map((x) => [x.category, x.items.map((i) => i.id)]),
    [["Grill", ["wurst"]], ["Getränke", ["punsch"]]]);
  assert.equal(Core.menuForEvent(c, "weihnachtsmarkt")[0].items.length, 2, "anderes Event unverändert");
  const older = Core.applyAdminOp(c, Core.adminOp("layout", { event_id: "sommerfest", layout: [] }, T(9)));
  assert.equal(Core.menuForEvent(older, "sommerfest").length, 2, "ältere Anordnung ignoriert");
});

test("applyAdminOp: Anordnung für unbekanntes Event ändert nichts", () => {
  const c = Core.validateCatalog(catalog());
  assert.deepEqual(Core.applyAdminOp(c, Core.adminOp("layout", { event_id: "gibtsnicht", layout: [] }, T(10))), c);
});

test("adminOpRequest: übersetzt in die typisierten Datenbank-Funktionen", () => {
  assert.deepEqual(Core.adminOpRequest(Core.adminOp("item", { item: newItem }, T(10))), {
    path: "/rest/v1/rpc/kasse_admin_save_item",
    body: { p_id: "bratwurst", p_name: "Bratwurst", p_note: "mit Senf", p_price_cents: 300, p_pfand: 0, p_active: true,
            p_changed_at: "2026-12-10T10:00:00.000Z" },
  });
  assert.deepEqual(Core.adminOpRequest(Core.adminOp("event", { event: { id: "fest", name: "Fest", subtitle: null, active: false } }, T(10))).body,
    { p_id: "fest", p_name: "Fest", p_subtitle: null, p_active: false, p_changed_at: "2026-12-10T10:00:00.000Z" });
  const layout = [{ item_id: "wurst", category: "Essen", sort: 10 }];
  assert.deepEqual(Core.adminOpRequest(Core.adminOp("layout", { event_id: "fest", layout }, T(10))), {
    path: "/rest/v1/rpc/kasse_admin_save_layout",
    body: { p_event_id: "fest", p_layout: layout, p_changed_at: "2026-12-10T10:00:00.000Z" },
  });
});

/* ---------------- Anordnungs-Editor ---------------- */

const L = (...rows) => rows.map(([item_id, category, sort]) => ({ item_id, category, sort }));
const shape = (layout) => layout.map((l) => `${l.category}:${l.item_id}`);

test("layoutOf: Anordnung eines Events, sortiert und durchnummeriert", () => {
  assert.deepEqual(Core.layoutOf(Core.validateCatalog(catalog()), "sommerfest"),
    L(["gluehwein", "Getränke", 10], ["wurst", "Essen", 20]));
});

test("layoutOf: Kategorien bleiben zusammen, auch wenn die Sortierung springt", () => {
  const c = Core.validateCatalog(catalog());
  c.eventItems.push({ event_id: "sommerfest", item_id: "punsch", category: "Getränke", sort: 99 });
  assert.deepEqual(shape(Core.layoutOf(c, "sommerfest")), ["Getränke:gluehwein", "Getränke:punsch", "Essen:wurst"]);
});

test("moveItem: innerhalb einer Kategorie nach vorne", () => {
  const layout = L(["a", "X", 10], ["b", "X", 20], ["c", "X", 30]);
  assert.deepEqual(Core.moveItem(layout, "c", "X", 0), L(["c", "X", 10], ["a", "X", 20], ["b", "X", 30]));
});

test("moveItem: in eine andere Kategorie an eine Position", () => {
  const layout = L(["a", "X", 10], ["b", "X", 20], ["c", "Y", 30]);
  assert.deepEqual(shape(Core.moveItem(layout, "a", "Y", 1)), ["X:b", "Y:c", "Y:a"]);
});

test("moveItem: in eine neue Kategorie (landet am Ende)", () => {
  assert.deepEqual(shape(Core.moveItem(L(["a", "X", 10], ["b", "X", 20]), "a", "Neu", 0)), ["X:b", "Neu:a"]);
});

test("moveItem: Position wird begrenzt, Eingabe bleibt unverändert", () => {
  const layout = L(["a", "X", 10], ["b", "X", 20]);
  assert.deepEqual(shape(Core.moveItem(layout, "a", "X", 99)), ["X:b", "X:a"]);
  assert.deepEqual(shape(Core.moveItem(layout, "a", "X", -5)), ["X:a", "X:b"]);
  assert.deepEqual(shape(layout), ["X:a", "X:b"]);
});

test("moveItem: unbekannter Artikel ändert nichts", () => {
  const layout = L(["a", "X", 10]);
  assert.deepEqual(Core.moveItem(layout, "zz", "X", 0), layout);
});

test("moveCategory: ganze Kategorie nach vorne/hinten", () => {
  const layout = L(["a", "X", 10], ["b", "Y", 20], ["c", "Y", 30], ["d", "Z", 40]);
  assert.deepEqual(shape(Core.moveCategory(layout, "Y", -1)), ["Y:b", "Y:c", "X:a", "Z:d"]);
  assert.deepEqual(shape(Core.moveCategory(layout, "Y", 1)), ["X:a", "Z:d", "Y:b", "Y:c"]);
  assert.deepEqual(shape(Core.moveCategory(layout, "X", -1)), shape(layout), "schon ganz vorne");
  assert.deepEqual(shape(Core.moveCategory(layout, "Q", 1)), shape(layout), "unbekannt");
});

test("addToLayout / removeFromLayout: Artikel ins Event aufnehmen und entfernen", () => {
  let layout = L(["a", "X", 10]);
  layout = Core.addToLayout(layout, "b", "X");
  assert.deepEqual(layout, L(["a", "X", 10], ["b", "X", 20]));
  assert.deepEqual(Core.addToLayout(layout, "a", "Y"), layout, "schon drin");
  assert.deepEqual(Core.removeFromLayout(layout, "a"), L(["b", "X", 10]));
});

test("slugify: ID aus dem Namen, eindeutig", () => {
  assert.equal(Core.slugify("Weißer Glühwein (0,2 l)", []), "weisser-gluehwein-0-2-l");
  assert.equal(Core.slugify("Bratwurst", ["bratwurst", "bratwurst-2"]), "bratwurst-3");
  assert.equal(Core.slugify("<script>", []), "script");
  assert.equal(Core.slugify("€€€", []), "artikel");
  assert.match(Core.slugify("x".repeat(80), []), /^x{1,40}$/);
  const second = Core.slugify("x".repeat(80), ["x".repeat(40)]);
  assert.match(second, /^x+-2$/);
  assert.ok(second.length <= 40, "höchstens 40 Zeichen wie in der Datenbank");
});

/* ---------------- Kategorien nebeneinander (Tablet) ---------------- */

const C = (...rows) => rows.map(([category, beside]) => ({ category, beside }));
const catsLayout = () => L(["a", "Heiß", 10], ["b", "Bier", 20], ["c", "Schnaps", 30], ["d", "Essen", 40]);
const rowsOf = (layout, cats) => Core.categoryRows(layout, cats);

test("validateCatalog: Kategorie-Anordnung prüfen, fehlt sie → leer", () => {
  assert.deepEqual(Core.validateCatalog(catalog()).eventCategories, []);
  const raw = { ...catalog(), eventCategories: [
    { event_id: "sommerfest", category: "Essen", beside: true },
    { event_id: "sommerfest", category: "Essen", beside: false },      // doppelt
    { event_id: "gibtsnicht", category: "Essen", beside: true },       // Event fehlt
    { event_id: "sommerfest", category: "", beside: true },
    { event_id: "sommerfest", category: "x", beside: "ja" },
  ] };
  assert.deepEqual(Core.validateCatalog(raw).eventCategories, [{ event_id: "sommerfest", category: "Essen", beside: true }]);
});

test("categoriesOf: Kategorien eines Events in Reihenfolge mit Merkmal", () => {
  const c = Core.validateCatalog({ ...catalog(), eventCategories: [{ event_id: "sommerfest", category: "Essen", beside: true }] });
  assert.deepEqual(Core.categoriesOf(c, "sommerfest"), C(["Getränke", false], ["Essen", true]));
  assert.deepEqual(Core.categoriesOf(c, "weihnachtsmarkt"), C(["Heißes", false]));
});

test("categoryRows: Zeilen aus Reihenfolge + nebeneinander", () => {
  assert.deepEqual(rowsOf(catsLayout(), C(["Bier", true], ["Essen", true])), [["Heiß", "Bier"], ["Schnaps", "Essen"]]);
  assert.deepEqual(rowsOf(catsLayout(), []), [["Heiß"], ["Bier"], ["Schnaps"], ["Essen"]]);
  assert.deepEqual(rowsOf(catsLayout(), C(["Heiß", true])), [["Heiß"], ["Bier"], ["Schnaps"], ["Essen"]], "erste kann nicht daneben");
});

test("placeCategory: rechts neben eine andere ziehen", () => {
  const r = Core.placeCategory(catsLayout(), [], "Essen", "Heiß", "right");
  assert.deepEqual(rowsOf(r.layout, r.categories), [["Heiß", "Essen"], ["Bier"], ["Schnaps"]]);
  assert.deepEqual(shape(r.layout), ["Heiß:a", "Essen:d", "Bier:b", "Schnaps:c"]);
});

test("placeCategory: links neben eine andere ziehen", () => {
  const r = Core.placeCategory(catsLayout(), [], "Essen", "Heiß", "left");
  assert.deepEqual(rowsOf(r.layout, r.categories), [["Essen", "Heiß"], ["Bier"], ["Schnaps"]]);
});

test("placeCategory: über / unter eine Zeile ziehen (neue Zeile)", () => {
  const cats = C(["Bier", true]);                       // [Heiß, Bier], [Schnaps], [Essen]
  let r = Core.placeCategory(catsLayout(), cats, "Essen", "Bier", "above");
  assert.deepEqual(rowsOf(r.layout, r.categories), [["Essen"], ["Heiß", "Bier"], ["Schnaps"]]);
  r = Core.placeCategory(catsLayout(), cats, "Schnaps", "Heiß", "below");
  assert.deepEqual(rowsOf(r.layout, r.categories), [["Heiß", "Bier"], ["Schnaps"], ["Essen"]]);
  r = Core.placeCategory(catsLayout(), cats, "Essen", "Heiß", "below");
  assert.deepEqual(rowsOf(r.layout, r.categories), [["Heiß", "Bier"], ["Essen"], ["Schnaps"]]);
});

test("placeCategory: wer aus einer Zeile wegzieht, lässt den Nachbarn nicht in die Zeile davor rutschen", () => {
  const cats = C(["Schnaps", true]);                    // [Heiß], [Bier, Schnaps], [Essen]
  const r = Core.placeCategory(catsLayout(), cats, "Bier", "Essen", "right");
  assert.deepEqual(rowsOf(r.layout, r.categories), [["Heiß"], ["Schnaps"], ["Essen", "Bier"]]);
});

test("placeCategory: auf sich selbst oder unbekannt ändert nichts", () => {
  const layout = catsLayout();
  for (const [cat, target] of [["Bier", "Bier"], ["Zz", "Bier"], ["Bier", "Zz"]]) {
    const r = Core.placeCategory(layout, [], cat, target, "right");
    assert.deepEqual(rowsOf(r.layout, r.categories), [["Heiß"], ["Bier"], ["Schnaps"], ["Essen"]]);
  }
});

test("toggleBeside: Knopf ⇆ stellt neben die vorherige bzw. zurück", () => {
  let cats = Core.toggleBeside(catsLayout(), [], "Bier");
  assert.deepEqual(rowsOf(catsLayout(), cats), [["Heiß", "Bier"], ["Schnaps"], ["Essen"]]);
  cats = Core.toggleBeside(catsLayout(), cats, "Bier");
  assert.deepEqual(rowsOf(catsLayout(), cats), [["Heiß"], ["Bier"], ["Schnaps"], ["Essen"]]);
  assert.deepEqual(Core.toggleBeside(catsLayout(), [], "Heiß"), C(["Heiß", false], ["Bier", false], ["Schnaps", false], ["Essen", false]), "erste geht nicht");
});

test("Anordnung mit Kategorien: Änderung, Prüfung, lokal anwenden, senden", () => {
  const layout = L(["wurst", "Essen", 10], ["gluehwein", "Getränke", 20]);
  const categories = C(["Essen", false], ["Getränke", true]);
  const op = Core.adminOp("layout", { event_id: "sommerfest", layout, categories }, T(10));
  assert.ok(Core.validateAdminOp(op));
  assert.ok(Core.validateAdminOp(Core.adminOp("layout", { event_id: "sommerfest", layout }, T(10))), "ältere Änderung ohne Kategorien");
  for (const bad of [{ ...op, categories: "x" }, { ...op, categories: [{ category: "x", beside: "ja" }] },
    { ...op, categories: [{ category: "x", beside: true, w: 1 }] }, { ...op, categories: C(["x", true], ["x", false]) }]) {
    assert.equal(Core.validateAdminOp(bad), false, JSON.stringify(bad.categories));
  }
  const c = Core.applyAdminOp(Core.validateCatalog(catalog()), op);
  assert.deepEqual(Core.categoriesOf(c, "sommerfest"), categories);
  assert.deepEqual(Core.adminOpRequest(op).body.p_categories, categories);
  const plain = Core.applyAdminOp(c, Core.adminOp("layout", { event_id: "sommerfest", layout }, T(11)));
  assert.deepEqual(Core.categoriesOf(plain, "sommerfest"), C(["Essen", false], ["Getränke", false]), "ohne Kategorien = untereinander");
  assert.equal("p_categories" in Core.adminOpRequest(Core.adminOp("layout", { event_id: "x", layout }, T(10))).body, false);
});

/* ---------------- Kacheln untereinander (neue Zeile) ---------------- */

const N = (...rows) => rows.map(([item_id, category, sort, newline]) =>
  (newline ? { item_id, category, sort, newline: true } : { item_id, category, sort }));
const itemRows = (layout) => Core.itemRows(layout).map((r) => r.join(" "));
const abc = () => L(["a", "X", 10], ["b", "X", 20], ["c", "X", 30], ["d", "Y", 40]);

test("validateCatalog/layoutOf: Merkmal neue Zeile bleibt erhalten, sonst fehlt es", () => {
  const c = Core.validateCatalog({ ...catalog(), eventItems: [
    { event_id: "sommerfest", item_id: "gluehwein", category: "G", sort: 1 },
    { event_id: "sommerfest", item_id: "wurst", category: "G", sort: 2, newline: true },
    { event_id: "sommerfest", item_id: "punsch", category: "G", sort: 3, newline: "ja" },
  ] });
  assert.deepEqual(Core.layoutOf(c, "sommerfest"), N(["gluehwein", "G", 10], ["wurst", "G", 20, true]));
  assert.deepEqual([...Core.newlinesOf(c, "sommerfest")], ["wurst"]);
});

test("itemRows: Zeilen je Kategorie", () => {
  assert.deepEqual(itemRows(N(["a", "X", 10], ["b", "X", 20, true], ["c", "X", 30], ["d", "Y", 40, true])), ["a", "b c", "d"]);
});

test("normalize: erste Kachel einer Kategorie braucht kein Merkmal", () => {
  assert.deepEqual(Core.moveItem(N(["a", "X", 10, true], ["b", "X", 20]), "b", "X", 1), N(["a", "X", 10], ["b", "X", 20]));
});

test("toggleNewline: Knopf ↵ setzt bzw. entfernt die neue Zeile", () => {
  const on = Core.toggleNewline(abc(), "b");
  assert.deepEqual(itemRows(on), ["a", "b c", "d"]);
  assert.deepEqual(itemRows(Core.toggleNewline(on, "b")), ["a b c", "d"]);
  assert.deepEqual(Core.toggleNewline(abc(), "a"), abc(), "erste Kachel: nichts zu tun");
});

test("placeItem: unter eine Kachel ziehen = untereinander", () => {
  let l = Core.placeItem(abc(), "b", "a", "below");
  assert.deepEqual(itemRows(l), ["a c", "b", "d"]);
  l = Core.placeItem(l, "c", "b", "below");
  assert.deepEqual(itemRows(l), ["a", "b", "c", "d"], "Spalte");
});

test("placeItem: über eine Kachel ziehen = eigene Zeile davor", () => {
  assert.deepEqual(itemRows(Core.placeItem(abc(), "c", "a", "above")), ["c", "a b", "d"]);
});

test("placeItem: links/rechts neben eine Kachel = nebeneinander", () => {
  const col = N(["a", "X", 10], ["b", "X", 20, true], ["c", "X", 30, true]);
  assert.deepEqual(itemRows(Core.placeItem(col, "c", "a", "right")), ["a c", "b"]);
  assert.deepEqual(itemRows(Core.placeItem(col, "c", "b", "left")), ["a", "c b"]);
});

test("placeItem: wer eine Zeile anführt und weggeht, lässt den Nachbarn die Zeile anführen", () => {
  const l = N(["a", "X", 10], ["b", "X", 20, true], ["c", "X", 30], ["d", "Y", 40]);   // a | b c | d
  assert.deepEqual(itemRows(Core.placeItem(l, "b", "d", "right")), ["a", "c", "d b"]);
});

test("placeItem: in eine andere Kategorie und Sonderfälle", () => {
  assert.deepEqual(shape(Core.placeItem(abc(), "a", "d", "left")), ["X:b", "X:c", "Y:a", "Y:d"]);
  assert.deepEqual(Core.placeItem(abc(), "a", "a", "below"), abc());
  assert.deepEqual(Core.placeItem(abc(), "zz", "a", "below"), abc());
  assert.deepEqual(Core.placeItem(abc(), "a", "zz", "below"), abc());
});

test("Anordnung mit neuen Zeilen: Prüfung und Senden", () => {
  const layout = N(["wurst", "Essen", 10], ["gluehwein", "Essen", 20, true]);
  const op = Core.adminOp("layout", { event_id: "sommerfest", layout }, T(10));
  assert.ok(Core.validateAdminOp(op));
  assert.equal(Core.validateAdminOp({ ...op, layout: [{ ...layout[1], newline: "ja" }] }), false);
  assert.equal(Core.validateAdminOp({ ...op, layout: [{ ...layout[1], newline: false }] }), true, "false ist erlaubt");
  assert.deepEqual(Core.adminOpRequest(op).body.p_layout, layout);
  const c = Core.applyAdminOp(Core.validateCatalog(catalog()), op);
  assert.deepEqual([...Core.newlinesOf(c, "sommerfest")], ["gluehwein"]);
});
