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
