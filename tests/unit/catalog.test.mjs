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
