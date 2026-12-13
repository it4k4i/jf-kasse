// Unit-Tests für core.js – ausführen mit:  node --test tests/unit
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import vm from "node:vm";
import fs from "node:fs";

const require = createRequire(import.meta.url);
const Core = require("../../core.js");

const goodItem = { id: "gluehwein-rot", name: "Roter Glühwein", price: 2.5, pfand: 1 };

/* ---------------- parseEuro ---------------- */

test("parseEuro: gültige Eingaben", () => {
  assert.equal(Core.parseEuro("2,50"), 250);
  assert.equal(Core.parseEuro("2.5"), 250);
  assert.equal(Core.parseEuro(" 3 € "), 300);
  assert.equal(Core.parseEuro("0"), 0);
  assert.equal(Core.parseEuro("1000"), 100000);
});

test("parseEuro: lehnt Unsinn und Angriffe ab", () => {
  for (const bad of [
    "", "abc", "-1", "1,234", "1e3", "Infinity", "NaN", "0x10", "1000,01", "10000",
    "2,50; drop table sales", "<script>", "1 2", "1,,5", ".5", null, undefined, {}, [],
  ]) {
    assert.equal(Core.parseEuro(bad), null, `sollte ablehnen: ${JSON.stringify(bad)}`);
  }
});

/* ---------------- validateMenu ---------------- */

test("validateMenu: Standard-items.js ist gültig", () => {
  const ctx = { window: {} };
  vm.runInNewContext(fs.readFileSync(new URL("../../items.js", import.meta.url), "utf8"), ctx);
  const menu = Core.validateMenu(ctx.window.MENU);
  assert.ok(menu);
  const count = ctx.window.MENU.reduce((n, c) => n + c.items.length, 0);
  assert.equal(menu.reduce((n, c) => n + c.items.length, 0), count, "kein Artikel darf verloren gehen");
});

test("validateMenu: verwirft manipulierte Einträge", () => {
  const menu = Core.validateMenu([{
    category: "Test",
    items: [
      goodItem,
      { ...goodItem, id: "gluehwein-rot" },                    // doppelte ID
      { ...goodItem, id: "x\"><img src=x onerror=alert(1)>" },   // HTML in ID
      { ...goodItem, id: "neg", price: -1 },
      { ...goodItem, id: "huge", price: 1e9 },
      { ...goodItem, id: "nan", price: "abc" },
      { ...goodItem, id: "pf", pfand: 1.5 },
      { ...goodItem, id: "pf2", pfand: -1 },
      { ...goodItem, id: "noname", name: "   " },
      { ...goodItem, id: "longname", name: "x".repeat(61) },
      { ...goodItem, id: "proto", name: { toString: () => "x" } },
      null, 42, "string",
    ],
  }]);
  assert.deepEqual(menu, [{ category: "Test", items: [goodItem] }]);
});

test("validateMenu: HTML im Namen bleibt reiner Text (Darstellung über textContent)", () => {
  const menu = Core.validateMenu([{ category: "<b>x</b>", items: [{ ...goodItem, name: "<img src=x onerror=alert(1)>" }] }]);
  assert.equal(menu[0].items[0].name, "<img src=x onerror=alert(1)>");
  assert.equal(menu[0].category, "<b>x</b>");
});

test("validateMenu: entfernt Steuer- und Bidi-Zeichen", () => {
  const menu = Core.validateMenu([{ category: "A", items: [{ ...goodItem, name: "Glüh‮wein\u0000\n" }] }]);
  assert.equal(menu[0].items[0].name, "Glühwein");
});

test("validateMenu: leer/kaputt → null", () => {
  for (const bad of [null, undefined, {}, "x", [], [{}], [{ category: "A", items: [] }], [{ category: "A", items: "x" }]]) {
    assert.equal(Core.validateMenu(bad), null);
  }
});

test("validateMenu: __proto__ / constructor als ID wird abgelehnt", () => {
  const evil = JSON.parse('{"id":"__proto__","name":"x","price":1}');
  assert.equal(Core.validateMenu([{ category: "A", items: [evil] }]), null);
});

/* ---------------- menuFromRows ---------------- */

test("menuFromRows: gruppiert nach Kategorie in Reihenfolge", () => {
  const menu = Core.menuFromRows([
    { id: "a", category: "Heiß", name: "A", note: null, price_cents: 250, pfand: 1 },
    { id: "b", category: "Bier", name: "B", note: "0,33 l", price_cents: 250, pfand: 1 },
    { id: "c", category: "Heiß", name: "C", note: null, price_cents: 100, pfand: 0 },
  ]);
  assert.deepEqual(menu.map((c) => c.category), ["Heiß", "Bier"]);
  assert.deepEqual(menu[0].items.map((i) => i.id), ["a", "c"]);
  assert.equal(menu[1].items[0].note, "0,33 l");
});

test("menuFromRows: Preise als Kommazahl/Text werden verworfen", () => {
  assert.equal(Core.menuFromRows([{ id: "a", category: "X", name: "A", price_cents: 2.5, pfand: 0 }]), null);
  assert.equal(Core.menuFromRows([{ id: "a", category: "X", name: "A", price_cents: "250", pfand: 0 }]), null);
  assert.equal(Core.menuFromRows("nope"), null);
});

/* ---------------- Summen ---------------- */

function setup() {
  const items = new Map([
    ["gw", { id: "gw", name: "Glühwein", pfand: 1, base: 250 }],
    ["br", { id: "br", name: "Brettchen", pfand: 11, base: 2000 }],
    ["sc", { id: "sc", name: "Schuss", pfand: 0, base: 100 }],
  ]);
  return { items, priceOf: (id) => items.get(id).base };
}

test("computeTotals: Artikel + Pfand − Rückgabe", () => {
  const { items, priceOf } = setup();
  const cart = new Map([["gw", 2], ["br", 1], ["sc", 1]]);
  const t = Core.computeTotals(cart, 3, items, priceOf, 100);
  assert.equal(t.goods, 2 * 250 + 2000 + 100);
  assert.equal(t.cups, 2 + 11);
  assert.equal(t.pfand, 1300);
  assert.equal(t.refund, 300);
  assert.equal(t.total, 2600 + 1300 - 300);
});

test("computeTotals: nur Rückgabe ergibt Auszahlung", () => {
  const { items, priceOf } = setup();
  assert.equal(Core.computeTotals(new Map(), 4, items, priceOf, 100).total, -400);
});

test("computeTotals: keine Rundungsfehler (Cent-Rechnung)", () => {
  const items = new Map([["x", { id: "x", name: "X", pfand: 0, base: 10 }]]);
  const t = Core.computeTotals(new Map([["x", 3]]), 0, items, () => 10, 100);
  assert.equal(t.total, 30); // 0,1 + 0,1 + 0,1 wäre als Float 0.30000000000000004
});

/* ---------------- Verkauf ---------------- */

test("buildSale erzeugt gültigen Datensatz", () => {
  const { items, priceOf } = setup();
  const sale = Core.buildSale({
    cart: new Map([["gw", 2], ["br", 1]]), returns: 1, itemsById: items, priceOf, pfandCents: 100,
    device: "Tablet 1", now: new Date("2026-12-12T18:00:00Z"),
  });
  assert.ok(Core.validateSale(sale), "selbst gebauter Verkauf muss gültig sein");
  assert.equal(sale.sold_at, "2026-12-12T18:00:00.000Z");
  assert.deepEqual(sale.items, [
    { item_id: "gw", name: "Glühwein", qty: 2, price_cents: 250 },
    { item_id: "br", name: "Brettchen", qty: 1, price_cents: 2000 },
  ]);
  assert.equal(sale.pfand_count, 13);
  assert.equal(sale.total_cents, 500 + 2000 + 1300 - 100);
});

test("buildSale: kaputter Gerätename wird ersetzt", () => {
  const { items, priceOf } = setup();
  const sale = Core.buildSale({ cart: new Map([["gw", 1]]), returns: 0, itemsById: items, priceOf, pfandCents: 100, device: "\u0000" });
  assert.equal(sale.device, "Kasse");
});

test("validateSale: lehnt manipulierte Warteschlangen-Einträge ab", () => {
  const { items, priceOf } = setup();
  const base = Core.buildSale({ cart: new Map([["gw", 1]]), returns: 0, itemsById: items, priceOf, pfandCents: 100, device: "T1" });
  const cases = {
    "Zusatzfeld user_id": { ...base, user_id: "x" },
    "Zusatzfeld in Zeile": { ...base, items: [{ ...base.items[0], admin: true }] },
    "keine UUID": { ...base, id: "1; drop table sales" },
    "kaputtes Datum": { ...base, sold_at: "gestern" },
    "Menge 0": { ...base, items: [{ ...base.items[0], qty: 0 }] },
    "Menge Kommazahl": { ...base, items: [{ ...base.items[0], qty: 1.5 }] },
    "Menge Text": { ...base, items: [{ ...base.items[0], qty: "1" }] },
    "Preis negativ": { ...base, items: [{ ...base.items[0], price_cents: -1 }] },
    "SQL in item_id": { ...base, items: [{ ...base.items[0], item_id: "a'--" }] },
    "Name mit Steuerzeichen": { ...base, items: [{ ...base.items[0], name: "a\nb" }] },
    "Gerät zu lang": { ...base, device: "x".repeat(41) },
    "leerer Verkauf": { ...base, items: [] },
    "Summe absurd": { ...base, total_cents: 1e12 },
    "zu viele Zeilen": { ...base, items: Array(51).fill(base.items[0]) },
    "Array statt Objekt": [base],
  };
  for (const [label, s] of Object.entries(cases)) {
    assert.equal(Core.validateSale(s), false, label);
  }
  assert.equal(Core.validateSale(base), true);
});

test("uuid: v4-Format und eindeutig", () => {
  const ids = new Set(Array.from({ length: 1000 }, () => Core.uuid()));
  assert.equal(ids.size, 1000);
  for (const id of ids) assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

/* ---------------- Supabase-URL ---------------- */

test("validSupabaseUrl: nur echte Supabase-Projekte per HTTPS", () => {
  assert.equal(Core.validSupabaseUrl("https://abcd1234.supabase.co"), "https://abcd1234.supabase.co");
  assert.equal(Core.validSupabaseUrl("https://abcd1234.supabase.co/"), "https://abcd1234.supabase.co");
  for (const bad of [
    "", "http://abcd.supabase.co", "https://evil.com", "https://abcd.supabase.co.evil.com",
    "https://user:pw@abcd.supabase.co", "https://abcd.supabase.co/rest", "https://abcd.supabase.co?x=1",
    "javascript:alert(1)", "https://evil.com#.supabase.co", null, 42,
  ]) {
    assert.equal(Core.validSupabaseUrl(bad), null, `sollte ablehnen: ${bad}`);
  }
});

/* ---------------- statische Sicherheitsprüfungen ---------------- */

test("Kein innerHTML/eval/document.write im Code", () => {
  for (const f of ["app.js", "sync.js", "core.js", "theme.js", "items.js", "sw.js", "report.js"]) {
    const src = fs.readFileSync(new URL(`../../${f}`, import.meta.url), "utf8");
    for (const bad of [/\.innerHTML\s*=/, /\.outerHTML\s*=/, /insertAdjacentHTML/, /\beval\s*\(/, /new Function\s*\(/, /document\.write/]) {
      assert.doesNotMatch(src, bad, `${f} enthält ${bad}`);
    }
  }
});

for (const page of ["index.html", "auswertung/index.html"]) test(`${page}: CSP aktiv, kein Inline-Skript, keine Inline-Handler`, () => {
  const html = fs.readFileSync(new URL(`../../${page}`, import.meta.url), "utf8");
  assert.match(html, /http-equiv="Content-Security-Policy"/);
  assert.match(html, /script-src 'self';/);
  assert.doesNotMatch(html, /'unsafe-inline'|'unsafe-eval'/);
  assert.doesNotMatch(html, /<script>(?!\s*<\/script>)/, "kein Inline-<script>");
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i, "keine onclick= o. ä.");
  assert.doesNotMatch(html, /src="https?:\/\//, "keine fremden Skripte");
});

test("Kein Passwort und kein Hash im Repo (kommt aus GitHub-Secret)", () => {
  const ctx = { window: {} };
  vm.runInNewContext(fs.readFileSync(new URL("../../items.js", import.meta.url), "utf8"), ctx);
  assert.deepEqual({ ...ctx.window.CONFIG.password }, { salt: "", hash: "", iterations: 0 });
  for (const f of ["app.js", "items.js", "index.html", "README.md", ".github/workflows/deploy.yml"]) {
    const src = fs.readFileSync(new URL(`../../${f}`, import.meta.url), "utf8");
    assert.doesNotMatch(src, /112112/, `${f} enthält das Passwort im Klartext`);
    assert.doesNotMatch(src, /c899ed0bd28dd27b/, `${f} enthält den alten Passwort-Hash`);
  }
});

test("Kein service_role-Key im Repo", () => {
  for (const f of ["items.js", "sync.js", "app.js", ".github/workflows/deploy.yml"]) {
    const src = fs.readFileSync(new URL(`../../${f}`, import.meta.url), "utf8");
    assert.doesNotMatch(src, /service_role|sb_secret_/i, f);
  }
});

test("uuid: Fallback ohne crypto.randomUUID (ältere Browser)", () => {
  const desc = Object.getOwnPropertyDescriptor(globalThis.crypto, "randomUUID");
  Object.defineProperty(globalThis.crypto, "randomUUID", { value: undefined, configurable: true });
  try {
    const id = Core.uuid();
    assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  } finally {
    if (desc) Object.defineProperty(globalThis.crypto, "randomUUID", desc);
    else delete globalThis.crypto.randomUUID;
  }
});

test("menuFromRows: überspringt kaputte Zeilen, behält gültige", () => {
  const menu = Core.menuFromRows([
    null, "x", { id: "a" }, { id: "b", category: 5, price_cents: 1 },
    { id: "ok", category: "K", name: "Gut", price_cents: 100, pfand: 0 },
  ]);
  assert.deepEqual(menu, [{ category: "K", items: [{ id: "ok", name: "Gut", price: 1, pfand: 0 }] }]);
});

test("cleanText/toCents: Grenzfälle", () => {
  assert.equal(Core.cleanText("  ", 5, { allowEmpty: true }), "");
  assert.equal(Core.cleanText("äöü", 3), "äöü");
  assert.equal(Core.cleanText("😀😀", 2), "😀😀", "Emoji zählen als ein Zeichen");
  assert.ok(Number.isNaN(Core.toCents("abc")));
  assert.equal(Core.validatePfandCents(100), 100);
  assert.equal(Core.validatePfandCents(-1), null);
});

test("Browser-Export: setzt window.KasseCore ohne module.exports", () => {
  const ctx = { self: {}, crypto: globalThis.crypto };
  vm.runInNewContext(fs.readFileSync(new URL("../../core.js", import.meta.url), "utf8"), ctx);
  assert.equal(typeof ctx.self.KasseCore.parseEuro, "function");
});


test("Vorschau: Name und getrennter Speicher", () => {
  assert.equal(Core.previewName({ preview: "" }), "");
  assert.equal(Core.previewName({ preview: "feature-x" }), "feature-x");
  for (const bad of ["../x", "X", "a b", "<b>", 5, null]) assert.equal(Core.previewName({ preview: bad }), "");
  assert.equal(Core.previewName(null), "");
  assert.equal(Core.storagePrefix({ preview: "" }), "jfw-kasse");
  assert.equal(Core.storagePrefix({ preview: "feature-x" }), "jfw-kasse@feature-x");
});

test("Service Worker: räumt nur eigene Caches auf, ignoriert Vorschauen", async () => {
  const src = fs.readFileSync(new URL("../../sw.js", import.meta.url), "utf8")
    .replaceAll("__SCOPE__", "main").replaceAll("__BUILD__", "neu");
  const handlers = {};
  const deleted = [];
  const keys = ["jfw-kasse-main-alt", "jfw-kasse-main-neu", "jfw-kasse-feature-x-abc", "fremd"];
  const ctx = {
    self: { addEventListener: (t, fn) => { handlers[t] = fn; }, skipWaiting() {}, clients: { claim() {} },
            registration: { scope: "https://x.github.io/kasse/" } },
    caches: { keys: async () => keys, delete: async (k) => { deleted.push(k); return true; } },
    location: { origin: "https://x.github.io" },
    URL,
  };
  vm.runInNewContext(src, ctx);
  let done;
  handlers.activate({ waitUntil: (p) => { done = p; } });
  await done;
  assert.deepEqual(deleted, ["jfw-kasse-main-alt"]);

  let responded = false;
  handlers.fetch({ request: { method: "GET", url: "https://x.github.io/kasse/preview/feature-x/" },
                   respondWith: () => { responded = true; } });
  assert.equal(responded, false, "Vorschau-Anfragen gehören nicht zur Hauptseite");
});

/* ---------------- Eingabefilter & Auswertung ---------------- */

test("sanitizeDecimal: nur Ziffern und ein Komma", () => {
  const cases = {
    "2,50": "2,50", "2.5": "2,5", "abc1x2": "12", "1,2,3": "1,23", "12345,678": "1234,67",
    "-5": "5", "1e3": "13", "€3": "3", "<script>": "", "': drop": "", "": "", "0,": "0,",
  };
  for (const [input, out] of Object.entries(cases)) assert.equal(Core.sanitizeDecimal(input), out, input);
  assert.equal(Core.sanitizeDecimal(null), "");
  // Ergebnis ist immer von parseEuro lesbar (oder leer/unvollständig)
  assert.equal(Core.parseEuro(Core.sanitizeDecimal("abc2.5x")), 250);
  assert.equal(Core.parseEuro(Core.sanitizeDecimal("1234,67")), null, "über 1.000 € wird beim Speichern abgelehnt");
});

test("sanitizeDigits: nur Ziffern", () => {
  assert.equal(Core.sanitizeDigits("1a2b3"), "123");
  assert.equal(Core.sanitizeDigits("١٢٣ 45"), "45", "keine fremden Ziffernsysteme");
  assert.equal(Core.sanitizeDigits("9".repeat(20), 6), "999999");
  assert.equal(Core.sanitizeDigits(undefined), "");
});

test("reportParams: gültige Filter werden zu gebundenen Parametern", () => {
  assert.deepEqual(Core.reportParams({ from: "2026-12-12", to: "2026-12-14", timeFrom: "17:00", timeTo: "20:30" }), {
    ok: true, params: { p_from: "2026-12-12", p_to: "2026-12-14", p_time_from: "17:00", p_time_to: "20:30", p_bucket_minutes: 30 },
  });
  assert.equal(Core.reportParams({ from: "2026-12-12", to: "2026-12-12" }).params.p_time_from, "00:00");
});

test("reportParams: Event-Filter wird als p_event gebunden, leer = alle Events", () => {
  const base = { from: "2026-12-12", to: "2026-12-12" };
  assert.equal(Core.reportParams({ ...base, event: "weihnachtsmarkt-2026" }).params.p_event, "weihnachtsmarkt-2026");
  for (const none of [undefined, null, ""]) {
    const r = Core.reportParams({ ...base, event: none });
    assert.equal(r.ok, true);
    assert.equal("p_event" in r.params, false, String(none));
  }
});

test("reportParams: ungültiges Event wird abgelehnt", () => {
  const base = { from: "2026-12-12", to: "2026-12-12" };
  for (const bad of ["Weihnachtsmarkt", "a b", "x'; drop table sales;--", "<b>x</b>", "a".repeat(41), 42, {}, ["x"]]) {
    assert.deepEqual(Core.reportParams({ ...base, event: bad }), { ok: false, error: "Ungültiges Event" }, String(bad));
  }
});

test("reportEventOptions: Katalog und Bericht zusammengeführt, nur gültige IDs, nach Name sortiert", () => {
  const catalog = [{ id: "wm-2026", name: "Weihnachtsmarkt 2026", active: true }, { id: "fest-2025", name: " Sommerfest ", active: false }];
  const report = [
    { event_id: "wm-2026", name: null },          // Name aus dem Katalog bleibt
    { event_id: "alt-2024", name: null },         // unbekannt → ID als Name
    { event_id: null, name: null },               // ohne Event: kein Filter
    { event_id: "<b>x</b>", name: "Böse" },       // ungültige ID
    { event_id: "neu", name: "Zirkus" },
  ];
  assert.deepEqual(Core.reportEventOptions(catalog, report), [
    { id: "alt-2024", name: "alt-2024" },
    { id: "fest-2025", name: "Sommerfest" },
    { id: "wm-2026", name: "Weihnachtsmarkt 2026" },
    { id: "neu", name: "Zirkus" },
  ]);
  assert.deepEqual(Core.reportEventOptions([{ id: "a", name: "" }], [{ event_id: "a", name: "Aa" }]), [{ id: "a", name: "Aa" }]);
  assert.deepEqual(Core.reportEventOptions(null, undefined, "x", [null, 5]), []);
});

test("reportEventLabel: Name, sonst ID, sonst „ohne Event“", () => {
  assert.equal(Core.reportEventLabel({ event_id: "wm", name: "Markt" }), "Markt");
  assert.equal(Core.reportEventLabel({ event_id: "wm", name: null }), "wm");
  assert.equal(Core.reportEventLabel({ event_id: "<b>x</b>", name: "" }), "<b>x</b>");
  assert.equal(Core.reportEventLabel({ event_id: null, name: null }), "ohne Event");
  assert.equal(Core.reportEventLabel(null), "ohne Event");
});

test("reportParams: lehnt alles Ungültige ab", () => {
  const bad = [
    { from: "2026-02-30", to: "2026-03-01" },
    { from: "2026-12-12", to: "2026-12-01" },
    { from: "2020-01-01", to: "2026-01-01" },
    { from: "12.12.2026", to: "2026-12-12" },
    { from: "2026-12-12'; drop table sales;--", to: "2026-12-12" },
    { from: "2026-12-12", to: "2026-12-12", timeFrom: "24:00" },
    { from: "2026-12-12", to: "2026-12-12", timeFrom: "7:00" },
    { from: "2026-12-12", to: "2026-12-12", timeTo: "12:60" },
    { from: 20261212, to: "2026-12-12" },
    {},
  ];
  for (const b of bad) assert.equal(Core.reportParams(b).ok, false, JSON.stringify(b));
  assert.equal(Core.reportParams().ok, false);
});

test("validDate / isoDate", () => {
  assert.equal(Core.validDate("2028-02-29"), true);
  assert.equal(Core.validDate("2026-02-29"), false);
  assert.equal(Core.validDate("2026-13-01"), false);
  assert.equal(Core.isoDate(new Date(2026, 0, 5)), "2026-01-05");
});

test("csvField: Formel-Injection und Trennzeichen", () => {
  assert.equal(Core.csvField("=1+1"), "'=1+1");
  assert.equal(Core.csvField("+49"), "'+49");
  assert.equal(Core.csvField("-2"), "'-2");
  assert.equal(Core.csvField("@SUM(A1)"), "'@SUM(A1)");
  assert.equal(Core.csvField('a;"b"'), '"a;""b"""');
  assert.equal(Core.csvField("Zeile\numbruch"), '"Zeile\numbruch"');
  assert.equal(Core.csvField(5), "5");
  assert.equal(Core.csvField(null), "");
});


test("Login: Benutzername + Domain", () => {
  assert.equal(Core.loginDomain({ loginDomain: " Feuerwehr.DE " }), "feuerwehr.de");
  for (const bad of ["", "localhost", "x", "a..de", "-a.de", 'x.de"; alert(1)//', "x.de/evil", "x.de @y", null]) {
    assert.equal(Core.loginDomain({ loginDomain: bad }), "", String(bad));
  }
  assert.equal(Core.loginEmail("Kasse", "feuerwehr.de"), "kasse@feuerwehr.de");
  assert.equal(Core.loginEmail(" auswertung ", "feuerwehr.de"), "auswertung@feuerwehr.de");
  for (const bad of ["", "kasse@evil.de", "a b", ".kasse", "kasse.", "<b>", "x".repeat(65)]) {
    assert.equal(Core.loginEmail(bad, "feuerwehr.de"), null, bad);
  }
  assert.equal(Core.loginEmail("Kasse@Test.de", ""), "kasse@test.de");
  assert.equal(Core.loginEmail("kasse", ""), null);
  assert.equal(Core.loginEmail("a@b@c", ""), null);
  assert.equal(Core.sanitizeUsername("Kasse 1!<x>"), "kasse1x");
  assert.equal(Core.sanitizeUsername(undefined), "");
});

test("parseGiven / centsToInput: gegebener Betrag", () => {
  const ok = { "": 0, "12": 1200, "12,": 1200, "12,5": 1250, "12,50": 1250, "0,05": 5, "9999,99": 999999 };
  for (const [i, c] of Object.entries(ok)) assert.equal(Core.parseGiven(i), c, i);
  for (const bad of ["12345", "a", "1,2,3", "-5", "1.50", "1e3", "12,345", "<b>"]) assert.equal(Core.parseGiven(bad), null, bad);
  assert.equal(Core.parseGiven(null), 0);
  assert.equal(Core.centsToInput(1250), "12,50");
  assert.equal(Core.centsToInput(5), "0,05");
  assert.equal(Core.centsToInput(0), "");
  assert.equal(Core.centsToInput(-100), "");
  assert.equal(Core.centsToInput(1.5), "");
  for (const c of [5, 99, 100, 1250, 999999]) assert.equal(Core.parseGiven(Core.centsToInput(c)), c, "Rundreise");
});


test("Verlauf: Intervall automatisch und Grenzen", () => {
  assert.equal(Core.autoBucket("2026-12-12", "2026-12-12"), 15);
  assert.equal(Core.autoBucket("2026-12-12", "2026-12-14"), 30);
  assert.equal(Core.autoBucket("2026-12-01", "2026-12-07"), 60);
  assert.equal(Core.autoBucket("2026-12-01", "2026-12-31"), 1440);
  assert.equal(Core.autoBucket("kaputt", "x"), 15);
  assert.equal(Core.reportParams({ from: "2026-12-01", to: "2026-12-20", bucket: "15" }).ok, true);   // 1920 Intervalle
  assert.equal(Core.reportParams({ from: "2026-12-01", to: "2026-12-21", bucket: "15" }).ok, false);  // 2016
  for (const bad of ["7", "0", "-60", "60; drop", "abc", 1441]) {
    assert.equal(Core.reportParams({ from: "2026-12-12", to: "2026-12-12", bucket: bad }).ok, false, String(bad));
  }
  assert.equal(Core.reportParams({ from: "2026-12-12", to: "2026-12-12", bucket: "1440" }).params.p_bucket_minutes, 1440);
});

test("Verlauf: Zeitachse folgt dem Uhrzeit-Fenster", () => {
  const p = (o) => Core.reportParams(o).params;
  assert.equal(Core.timelineBuckets(p({ from: "2026-12-12", to: "2026-12-12", bucket: "60" })).length, 24);
  assert.deepEqual(Core.timelineBuckets(p({ from: "2026-12-12", to: "2026-12-12", timeFrom: "17:10", timeTo: "18:00", bucket: "30" })),
    ["2026-12-12T17:00", "2026-12-12T17:30"]);
  assert.deepEqual(Core.timelineBuckets(p({ from: "2026-12-12", to: "2026-12-12", timeFrom: "23:00", timeTo: "01:00", bucket: "60" })),
    ["2026-12-12T00:00", "2026-12-12T23:00"]);
  assert.deepEqual(Core.timelineBuckets(p({ from: "2026-12-30", to: "2027-01-02", bucket: "1440" })),
    ["2026-12-30T00:00", "2026-12-31T00:00", "2027-01-01T00:00", "2027-01-02T00:00"]);
  assert.equal(Core.inWindow(17 * 60, "17:00", "17:00"), true);
  assert.equal(Core.inWindow(20 * 60, "17:00", "20:00"), false);
});
