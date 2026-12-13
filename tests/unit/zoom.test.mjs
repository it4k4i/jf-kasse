// Unit-Tests für das Zoomen der Diagramme (reine Funktionen in core.js)
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const Core = require("../../core.js");

/* ---------------- zoomFull / zoomClamp ---------------- */

test("zoomFull: ganzer Bereich", () => {
  assert.deepEqual(Core.zoomFull(24), { lo: 0, hi: 23 });
  assert.deepEqual(Core.zoomFull(1), { lo: 0, hi: 0 });
  assert.deepEqual(Core.zoomFull(0), { lo: 0, hi: 0 });
  assert.deepEqual(Core.zoomFull(-3), { lo: 0, hi: 0 });
  assert.deepEqual(Core.zoomFull("x"), { lo: 0, hi: 0 });
});

test("zoomClamp: gültige Ansicht bleibt", () => {
  assert.deepEqual(Core.zoomClamp({ lo: 3, hi: 9 }, 24), { lo: 3, hi: 9 });
});

test("zoomClamp: verschiebt in die Grenzen, Breite bleibt", () => {
  assert.deepEqual(Core.zoomClamp({ lo: -4, hi: 2 }, 24), { lo: 0, hi: 6 });
  assert.deepEqual(Core.zoomClamp({ lo: 20, hi: 30 }, 24), { lo: 13, hi: 23 });
});

test("zoomClamp: mindestens 2 Intervalle, höchstens alles", () => {
  assert.deepEqual(Core.zoomClamp({ lo: 5, hi: 5 }, 24), { lo: 5, hi: 6 });
  assert.deepEqual(Core.zoomClamp({ lo: 23, hi: 23 }, 24), { lo: 22, hi: 23 });
  assert.deepEqual(Core.zoomClamp({ lo: 9, hi: 3 }, 24), { lo: 3, hi: 9 });     // vertauscht
  assert.deepEqual(Core.zoomClamp({ lo: -10, hi: 50 }, 24), { lo: 0, hi: 23 });
  assert.deepEqual(Core.zoomClamp({ lo: 0, hi: 0 }, 1), { lo: 0, hi: 0 });
});

test("zoomClamp: Unsinn ergibt ganzen Bereich, Kommazahlen werden gerundet", () => {
  assert.deepEqual(Core.zoomClamp(null, 10), { lo: 0, hi: 9 });
  assert.deepEqual(Core.zoomClamp({ lo: "a", hi: 3 }, 10), { lo: 0, hi: 9 });
  assert.deepEqual(Core.zoomClamp({ lo: NaN, hi: Infinity }, 10), { lo: 0, hi: 9 });
  assert.deepEqual(Core.zoomClamp({ lo: 1.4, hi: 4.6 }, 10), { lo: 1, hi: 5 });
});

test("isZoomed", () => {
  assert.equal(Core.isZoomed({ lo: 0, hi: 23 }, 24), false);
  assert.equal(Core.isZoomed({ lo: 0, hi: 22 }, 24), true);
  assert.equal(Core.isZoomed({ lo: 0, hi: 0 }, 1), false);
  assert.equal(Core.isZoomed(null, 24), false);
});

/* ---------------- zoomBy ---------------- */

test("zoomBy: um die Mitte", () => {
  assert.deepEqual(Core.zoomBy({ lo: 0, hi: 20 }, 21, 2), { lo: 5, hi: 15 });
  assert.deepEqual(Core.zoomBy({ lo: 5, hi: 15 }, 21, 0.5), { lo: 0, hi: 20 });
});

test("zoomBy: um den Mauszeiger (Anker bleibt an seiner Stelle)", () => {
  // Anker ganz links: linker Rand bleibt
  assert.deepEqual(Core.zoomBy({ lo: 0, hi: 20 }, 21, 2, 0), { lo: 0, hi: 10 });
  // Anker ganz rechts: rechter Rand bleibt
  assert.deepEqual(Core.zoomBy({ lo: 0, hi: 20 }, 21, 2, 1), { lo: 10, hi: 20 });
  // Anker bei 25 % → Index 5 bleibt bei 25 %
  assert.deepEqual(Core.zoomBy({ lo: 0, hi: 20 }, 21, 2, 0.25), { lo: 3, hi: 13 });
});

test("zoomBy: kleiner Faktor macht trotzdem einen Schritt", () => {
  assert.deepEqual(Core.zoomBy({ lo: 0, hi: 2 }, 24, 1.1), { lo: 1, hi: 2 });
  assert.deepEqual(Core.zoomBy({ lo: 4, hi: 6 }, 24, 1 / 1.1), { lo: 4, hi: 7 });
});

test("zoomBy: Grenzen – nicht enger als 2 Intervalle, nicht weiter als alles", () => {
  assert.deepEqual(Core.zoomBy({ lo: 4, hi: 5 }, 24, 4), { lo: 4, hi: 5 });
  assert.deepEqual(Core.zoomBy({ lo: 0, hi: 23 }, 24, 0.25), { lo: 0, hi: 23 });
  assert.deepEqual(Core.zoomBy({ lo: 18, hi: 23 }, 24, 0.5, 1), { lo: 13, hi: 23 });
  assert.deepEqual(Core.zoomBy({ lo: 0, hi: 0 }, 1, 2), { lo: 0, hi: 0 });
});

test("zoomBy: ungültiger Faktor/Anker ändert nichts bzw. nimmt die Mitte", () => {
  assert.deepEqual(Core.zoomBy({ lo: 2, hi: 8 }, 24, 0), { lo: 2, hi: 8 });
  assert.deepEqual(Core.zoomBy({ lo: 2, hi: 8 }, 24, NaN), { lo: 2, hi: 8 });
  assert.deepEqual(Core.zoomBy({ lo: 2, hi: 8 }, 24, 1), { lo: 2, hi: 8 });
  assert.deepEqual(Core.zoomBy({ lo: 0, hi: 20 }, 21, 2, "x"), { lo: 5, hi: 15 });
  assert.deepEqual(Core.zoomBy({ lo: 0, hi: 20 }, 21, 2, 7), { lo: 10, hi: 20 });   // Anker auf 0…1 begrenzt
});

/* ---------------- zoomPan ---------------- */

test("zoomPan: verschiebt um Intervalle, bleibt in den Grenzen", () => {
  assert.deepEqual(Core.zoomPan({ lo: 5, hi: 10 }, 24, 3), { lo: 8, hi: 13 });
  assert.deepEqual(Core.zoomPan({ lo: 5, hi: 10 }, 24, -2.6), { lo: 2, hi: 7 });
  assert.deepEqual(Core.zoomPan({ lo: 5, hi: 10 }, 24, -99), { lo: 0, hi: 5 });
  assert.deepEqual(Core.zoomPan({ lo: 5, hi: 10 }, 24, 99), { lo: 18, hi: 23 });
  assert.deepEqual(Core.zoomPan({ lo: 5, hi: 10 }, 24, "x"), { lo: 5, hi: 10 });
});

/* ---------------- zoomSelect ---------------- */

test("zoomSelect: Bereich der sichtbaren Fläche (0…1) → Ansicht", () => {
  assert.deepEqual(Core.zoomSelect({ lo: 0, hi: 20 }, 21, 0.25, 0.5), { lo: 5, hi: 10 });
  assert.deepEqual(Core.zoomSelect({ lo: 0, hi: 20 }, 21, 0.5, 0.25), { lo: 5, hi: 10 });   // nach links gezogen
  assert.deepEqual(Core.zoomSelect({ lo: 10, hi: 20 }, 21, 0, 0.5), { lo: 10, hi: 15 });
});

test("zoomSelect: zu klein → mindestens 2 Intervalle, außerhalb → begrenzt", () => {
  assert.deepEqual(Core.zoomSelect({ lo: 0, hi: 20 }, 21, 0.5, 0.51), { lo: 10, hi: 11 });
  assert.deepEqual(Core.zoomSelect({ lo: 0, hi: 20 }, 21, -1, 2), { lo: 0, hi: 20 });
  assert.equal(Core.zoomSelect({ lo: 0, hi: 20 }, 21, "a", 0.5), null);
});

/* ---------------- zoomTicks ---------------- */

test("zoomTicks: gleichmäßig verteilte Indizes im sichtbaren Bereich", () => {
  assert.deepEqual(Core.zoomTicks({ lo: 0, hi: 23 }, 4), [0, 8, 15, 23]);
  assert.deepEqual(Core.zoomTicks({ lo: 10, hi: 12 }, 7), [10, 11, 12]);
  assert.deepEqual(Core.zoomTicks({ lo: 3, hi: 3 }, 4), [3]);
  assert.deepEqual(Core.zoomTicks({ lo: 0, hi: 9 }, 1), [0]);
});
