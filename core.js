/*
 * Reine Logik ohne DOM – wird von der Kasse UND von den Tests benutzt.
 * Alle Daten von außen (Supabase, localStorage, Eingaben) laufen hier durch
 * eine strikte Prüfung, bevor sie verwendet werden.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.KasseCore = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // Grenzen – identisch zu den CHECK-Constraints in supabase/schema.sql
  const LIMITS = Object.freeze({
    idPattern: /^[a-z0-9-]{1,40}$/,
    categoryMax: 40,
    nameMax: 60,
    noteMax: 120,
    priceMaxCents: 100000, // 1.000 €
    pfandPerItemMax: 50,
    pfandMaxCents: 10000,
    itemsPerSaleMax: 50,
    qtyMax: 999,
    returnsMax: 999,
    pfandCountMax: 2500,
    deviceMax: 40,
    totalMinCents: -1000000,
    totalMaxCents: 10000000,
  });

  const isInt = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;

  // Steuerzeichen (inkl. Zeilenumbrüche, Bidi-Overrides) entfernen, trimmen
  // eslint-disable-next-line no-control-regex
  const CONTROL = /[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/g;
  function cleanText(value, max, { allowEmpty = false } = {}) {
    if (typeof value !== "string") return null;
    const s = value.replace(CONTROL, "").trim();
    if (!allowEmpty && s.length === 0) return null;
    if ([...s].length > max) return null;
    return s;
  }

  function toCents(eur) {
    const n = Number(eur);
    if (!Number.isFinite(n)) return NaN;
    return Math.round(n * 100);
  }

  /** "2,50" / "2.5" / "2,50 €" → 250; alles andere → null */
  function parseEuro(input) {
    if (typeof input !== "string" && typeof input !== "number") return null;
    const s = String(input).trim().replace(/\s*€$/, "").replace(",", ".");
    if (!/^\d{1,4}(\.\d{1,2})?$/.test(s)) return null;
    const cents = toCents(s);
    return isInt(cents, 0, LIMITS.priceMaxCents) ? cents : null;
  }

  /**
   * Prüft eine Speisekarte (aus items.js, Cache oder Supabase).
   * Ungültige Einträge werden verworfen, doppelte IDs ebenfalls.
   * Rückgabe: [{category, items:[{id,name,note,price,pfand}]}] oder null.
   */
  function validateMenu(menu) {
    if (!Array.isArray(menu)) return null;
    const seen = new Set();
    const out = [];
    for (const cat of menu) {
      if (!cat || typeof cat !== "object") continue;
      const category = cleanText(cat.category, LIMITS.categoryMax);
      if (!category || !Array.isArray(cat.items)) continue;
      const items = [];
      for (const it of cat.items) {
        const item = validateMenuItem(it);
        if (!item || seen.has(item.id)) continue;
        seen.add(item.id);
        items.push(item);
      }
      if (items.length) out.push({ category, items });
    }
    return out.length ? out : null;
  }

  function validateMenuItem(it) {
    if (!it || typeof it !== "object") return null;
    if (typeof it.id !== "string" || !LIMITS.idPattern.test(it.id)) return null;
    const name = cleanText(it.name, LIMITS.nameMax);
    if (!name) return null;
    let note;
    if (it.note != null && it.note !== "") {
      note = cleanText(it.note, LIMITS.noteMax);
      if (note == null) return null;
    }
    const cents = toCents(it.price);
    if (!isInt(cents, 0, LIMITS.priceMaxCents)) return null;
    const pfand = it.pfand == null ? 0 : it.pfand;
    if (!isInt(pfand, 0, LIMITS.pfandPerItemMax)) return null;
    const item = { id: it.id, name, price: cents / 100, pfand };
    if (note) item.note = note;
    return item;
  }

  /** Zeilen aus der Supabase-Tabelle menu_items → Menüstruktur */
  function menuFromRows(rows) {
    if (!Array.isArray(rows)) return null;
    const cats = new Map();
    for (const r of rows) {
      if (!r || typeof r !== "object" || typeof r.category !== "string") continue;
      if (!isInt(r.price_cents, 0, LIMITS.priceMaxCents)) continue;
      if (!cats.has(r.category)) cats.set(r.category, []);
      cats.get(r.category).push({
        id: r.id, name: r.name, note: r.note, price: r.price_cents / 100, pfand: r.pfand,
      });
    }
    return validateMenu([...cats].map(([category, items]) => ({ category, items })));
  }

  function validatePfandCents(v) {
    return isInt(v, 0, LIMITS.pfandMaxCents) ? v : null;
  }

  function cleanDeviceName(name) {
    return cleanText(name, LIMITS.deviceMax);
  }

  /**
   * Summen berechnen. cart: Map(id → qty), priceOf(id) → Cent, itemsById: Map
   */
  function computeTotals(cart, returns, itemsById, priceOf, pfandCents) {
    let goods = 0, cups = 0, count = 0;
    for (const [id, qty] of cart) {
      const it = itemsById.get(id);
      if (!it) continue;
      goods += priceOf(id) * qty;
      cups += it.pfand * qty;
      count += qty;
    }
    const pfand = cups * pfandCents;
    const refund = returns * pfandCents;
    return { goods, cups, count, pfand, refund, total: goods + pfand - refund };
  }

  function uuid() {
    const c = typeof crypto !== "undefined" ? crypto : null;
    if (c && typeof c.randomUUID === "function") return c.randomUUID();
    const b = new Uint8Array(16);
    c.getRandomValues(b);
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  }

  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

  /** Verkauf erstellen, der in die Tabelle sales passt */
  function buildSale({ cart, returns, itemsById, priceOf, pfandCents, device, now = new Date() }) {
    const t = computeTotals(cart, returns, itemsById, priceOf, pfandCents);
    const items = [];
    for (const [id, qty] of cart) {
      const it = itemsById.get(id);
      if (!it) continue;
      items.push({ item_id: id, name: it.name, qty, price_cents: priceOf(id) });
    }
    return {
      id: uuid(),
      sold_at: now.toISOString(),
      device: cleanDeviceName(device) || "Kasse",
      items,
      pfand_count: t.cups,
      returns_count: returns,
      pfand_cents: pfandCents,
      total_cents: t.total,
    };
  }

  const SALE_KEYS = ["id", "sold_at", "device", "items", "pfand_count", "returns_count", "pfand_cents", "total_cents"];
  const LINE_KEYS = ["item_id", "name", "qty", "price_cents"];
  const sameKeys = (obj, keys) =>
    obj && typeof obj === "object" && !Array.isArray(obj) &&
    Object.keys(obj).length === keys.length && keys.every((k) => Object.prototype.hasOwnProperty.call(obj, k));

  /** Prüft einen Verkauf (z. B. aus der lokalen Warteschlange) vor dem Senden */
  function validateSale(s) {
    if (!sameKeys(s, SALE_KEYS)) return false;
    if (typeof s.id !== "string" || !UUID_RE.test(s.id)) return false;
    if (typeof s.sold_at !== "string" || Number.isNaN(Date.parse(s.sold_at))) return false;
    if (cleanDeviceName(s.device) !== s.device) return false;
    if (!Array.isArray(s.items) || s.items.length > LIMITS.itemsPerSaleMax) return false;
    for (const l of s.items) {
      if (!sameKeys(l, LINE_KEYS)) return false;
      if (typeof l.item_id !== "string" || !LIMITS.idPattern.test(l.item_id)) return false;
      if (cleanText(l.name, LIMITS.nameMax) !== l.name) return false;
      if (!isInt(l.qty, 1, LIMITS.qtyMax)) return false;
      if (!isInt(l.price_cents, 0, LIMITS.priceMaxCents)) return false;
    }
    if (!isInt(s.pfand_count, 0, LIMITS.pfandCountMax)) return false;
    if (!isInt(s.returns_count, 0, LIMITS.returnsMax)) return false;
    if (!isInt(s.pfand_cents, 0, LIMITS.pfandMaxCents)) return false;
    if (!isInt(s.total_cents, LIMITS.totalMinCents, LIMITS.totalMaxCents)) return false;
    if (s.items.length === 0 && s.returns_count === 0) return false;
    return true;
  }

  /** Erlaubt nur echte Supabase-Projekt-URLs (https, kein Pfad/Query) */
  function validSupabaseUrl(url) {
    if (typeof url !== "string") return null;
    let u;
    try { u = new URL(url); } catch { return null; }
    if (u.protocol !== "https:" || u.username || u.password || u.search || u.hash) return null;
    if (u.pathname !== "/" && u.pathname !== "") return null;
    if (!/^[a-z0-9-]+\.supabase\.co$/.test(u.hostname)) return null;
    return u.origin;
  }

  /** Name der Branch-Vorschau oder "" (Hauptseite) */
  function previewName(cfg) {
    const p = cfg && cfg.preview;
    return typeof p === "string" && /^[a-z0-9-]{1,40}$/.test(p) ? p : "";
  }

  /** Getrennter Browser-Speicher je Vorschau, damit nichts vermischt wird */
  function storagePrefix(cfg) {
    const p = previewName(cfg);
    return p ? `jfw-kasse@${p}` : "jfw-kasse";
  }

  return {
    previewName, storagePrefix,
    LIMITS, cleanText, toCents, parseEuro, validateMenu, menuFromRows, validatePfandCents,
    cleanDeviceName, computeTotals, uuid, buildSale, validateSale, validSupabaseUrl,
  };
});
