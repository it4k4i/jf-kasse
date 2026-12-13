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
    subtitleMax: 80,
    sortMax: 999999,
  });

  const isInt = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
  const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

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
    const note = optionalText(it.note, LIMITS.noteMax);
    if (!name || note === undefined) return null;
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

  /* ---------- Events & Katalog ---------- */

  const isObj = (v) => v != null && typeof v === "object" && !Array.isArray(v);
  const validId = (v) => typeof v === "string" && LIMITS.idPattern.test(v);
  const validTime = (v) => typeof v === "string" && !Number.isNaN(Date.parse(v));

  /** Optionaler Text: null/leer → null, sonst geprüft; ungültig → undefined */
  function optionalText(v, max) {
    if (v == null || v === "") return null;
    const t = cleanText(v, max);
    return t == null ? undefined : t;
  }

  function validateCatalogItem(r) {
    if (!isObj(r) || !validId(r.id)) return null;
    const name = cleanText(r.name, LIMITS.nameMax);
    const note = optionalText(r.note, LIMITS.noteMax);
    if (!name || note === undefined) return null;
    if (!isInt(r.price_cents, 0, LIMITS.priceMaxCents)) return null;
    if (!isInt(r.pfand, 0, LIMITS.pfandPerItemMax)) return null;
    const out = { id: r.id, name, note, price_cents: r.price_cents, pfand: r.pfand, active: r.active !== false };
    if (validTime(r.changed_at)) out.changed_at = r.changed_at;
    return out;
  }

  function validateEvent(r) {
    if (!isObj(r) || !validId(r.id)) return null;
    const name = cleanText(r.name, LIMITS.nameMax);
    const subtitle = optionalText(r.subtitle, LIMITS.subtitleMax);
    if (!name || subtitle === undefined) return null;
    const out = { id: r.id, name, subtitle, active: r.active !== false };
    if (validTime(r.changed_at)) out.changed_at = r.changed_at;
    if (validTime(r.layout_changed_at)) out.layout_changed_at = r.layout_changed_at;
    return out;
  }

  function validateEventItem(r) {
    if (!isObj(r) || !validId(r.event_id) || !validId(r.item_id)) return null;
    const category = cleanText(r.category, LIMITS.categoryMax);
    if (!category || !isInt(r.sort, 0, LIMITS.sortMax)) return null;
    if (r.newline != null && typeof r.newline !== "boolean") return null;
    const out = { event_id: r.event_id, item_id: r.item_id, category, sort: r.sort };
    if (r.newline) out.newline = true;   // Kachel beginnt eine neue Zeile
    return out;
  }

  /** Gültige Einträge, je Schlüssel nur der erste */
  function uniqueValid(rows, validate, key) {
    const seen = new Set();
    const out = [];
    for (const r of rows) {
      const v = validate(r);
      if (!v || seen.has(key(v))) continue;
      seen.add(key(v));
      out.push(v);
    }
    return out;
  }

  /**
   * Prüft den lokalen Katalog (Artikel, Events, Zuordnungen aus Supabase oder
   * Speicher). Zuordnungen zu unbekannten Events/Artikeln werden verworfen.
   */
  function validateCatalog(c) {
    if (!isObj(c) || !Array.isArray(c.items) || !Array.isArray(c.events) || !Array.isArray(c.eventItems)) return null;
    const items = uniqueValid(c.items, validateCatalogItem, (i) => i.id);
    const events = uniqueValid(c.events, validateEvent, (e) => e.id);
    const itemIds = new Set(items.map((i) => i.id));
    const eventIds = new Set(events.map((e) => e.id));
    const eventItems = uniqueValid(c.eventItems, validateEventItem, (x) => `${x.event_id}/${x.item_id}`)
      .filter((x) => eventIds.has(x.event_id) && itemIds.has(x.item_id));
    // Optional (ältere Daten haben sie nicht): Kategorien nebeneinander
    const eventCategories = uniqueValid(Array.isArray(c.eventCategories) ? c.eventCategories : [],
      validateEventCategory, (x) => `${x.event_id}/${x.category}`).filter((x) => eventIds.has(x.event_id));
    return { items, events, eventItems, eventCategories };
  }

  function validateEventCategory(r) {
    if (!isObj(r) || !validId(r.event_id) || typeof r.beside !== "boolean") return null;
    const category = cleanText(r.category, LIMITS.categoryMax);
    return category ? { event_id: r.event_id, category, beside: r.beside } : null;
  }

  function activeEvents(catalog) {
    return catalog.events.filter((e) => e.active);
  }

  /** Menü (wie validateMenu) eines aktiven Events in dessen Anordnung, oder null */
  function menuForEvent(catalog, eventId) {
    if (!catalog.events.some((e) => e.id === eventId && e.active)) return null;
    const items = new Map(catalog.items.filter((i) => i.active).map((i) => [i.id, i]));
    const entries = catalog.eventItems
      .filter((x) => x.event_id === eventId && items.has(x.item_id))
      .sort((a, b) => a.sort - b.sort || items.get(a.item_id).name.localeCompare(items.get(b.item_id).name));
    const toMenuItem = (x) => {
      const it = items.get(x.item_id);
      return { id: it.id, name: it.name, note: it.note, price: it.price_cents / 100, pfand: it.pfand };
    };
    return validateMenu(groupByCategory(entries).map(([category, list]) => ({ category, items: list.map(toMenuItem) })));
  }

  /* ---------- Admin-Änderungen (offline-fähig) ----------
   * Jede Änderung wird sofort auf den lokalen Katalog angewendet und in eine
   * Warteschlange gelegt. Wie in der Datenbank gilt: die zuletzt gemachte
   * Änderung gewinnt, ältere werden ignoriert.
   */
  const OP_FIELDS = { item: ["item"], event: ["event"], layout: ["event_id", "layout"] };
  const ITEM_KEYS = ["id", "name", "note", "price_cents", "pfand", "active"];
  const EVENT_KEYS = ["id", "name", "subtitle", "active"];
  const LAYOUT_KEYS = ["item_id", "category", "sort"];
  const LAYOUT_MAX = 500;
  const CATEGORY_KEYS = ["category", "beside"];
  const CATEGORIES_MAX = 100;

  function adminOp(type, payload, now = new Date()) {
    return { id: uuid(), type, changed_at: now.toISOString(), ...payload };
  }

  /** Genau diese Felder, active als Boolean, Texte schon bereinigt (nichts wird still geändert) */
  const validOpRow = (row, keys, validate, texts) => {
    if (!sameKeys(row, keys) || typeof row.active !== "boolean") return false;
    const v = validate(row);
    return Boolean(v) && texts.every((k) => v[k] === row[k]);
  };
  const validOpLayout = (eventId, layout) => {
    if (!validId(eventId) || !Array.isArray(layout) || layout.length > LAYOUT_MAX) return false;
    const seen = new Set();
    for (const l of layout) {
      const keys = hasOwn(l, "newline") ? [...LAYOUT_KEYS, "newline"] : LAYOUT_KEYS;
      if (!sameKeys(l, keys) || seen.has(l.item_id)) return false;
      const v = validateEventItem({ event_id: eventId, ...l });
      if (!v || v.category !== l.category) return false;
      seen.add(l.item_id);
    }
    return true;
  };

  const validOpCategories = (cats) => {
    if (!Array.isArray(cats) || cats.length > CATEGORIES_MAX) return false;
    const seen = new Set();
    for (const c of cats) {
      if (!sameKeys(c, CATEGORY_KEYS) || seen.has(c.category)) return false;
      const v = validateEventCategory({ event_id: "x", ...c });
      if (!v || v.category !== c.category) return false;
      seen.add(c.category);
    }
    return true;
  };

  /** Prüft eine Änderung (z. B. aus der lokalen Warteschlange) vor dem Senden */
  function validateAdminOp(op) {
    if (!isObj(op) || !hasOwn(OP_FIELDS, op.type)) return false;
    // Anordnung: "categories" ist optional (ältere Änderungen in der Warteschlange haben es nicht)
    const optional = op.type === "layout" && hasOwn(op, "categories") ? ["categories"] : [];
    if (!sameKeys(op, ["id", "type", "changed_at", ...OP_FIELDS[op.type], ...optional])) return false;
    if (typeof op.id !== "string" || !UUID_RE.test(op.id) || !validTime(op.changed_at)) return false;
    return OP_PAYLOAD[op.type](op);
  }
  const OP_PAYLOAD = {
    item: (op) => validOpRow(op.item, ITEM_KEYS, validateCatalogItem, ["name", "note"]),
    event: (op) => validOpRow(op.event, EVENT_KEYS, validateEvent, ["name", "subtitle"]),
    layout: (op) => validOpLayout(op.event_id, op.layout) && (!hasOwn(op, "categories") || validOpCategories(op.categories)),
  };

  /** Ist die Änderung neuer als der Stand der Zeile? Ohne Zeitstempel = uralt */
  const isNewer = (op, row, field = "changed_at") =>
    !row || !validTime(row[field]) || Date.parse(op.changed_at) > Date.parse(row[field]);

  function upsertNewer(list, row, op) {
    const old = list.find((x) => x.id === row.id);
    if (!isNewer(op, old)) return list;
    const next = { ...row, changed_at: op.changed_at };
    return old ? list.map((x) => (x === old ? next : x)) : [...list, next];
  }

  /** Änderung auf den lokalen Katalog anwenden → neuer Katalog */
  function applyAdminOp(catalog, op) {
    if (op.type === "item") return { ...catalog, items: upsertNewer(catalog.items, op.item, op) };
    if (op.type === "event") return { ...catalog, events: upsertNewer(catalog.events, op.event, op) };
    return replaceLayout(catalog, op);
  }

  /** Die komplette Anordnung eines Events ersetzen, falls die Änderung neuer ist */
  function replaceLayout(catalog, op) {
    const ev = catalog.events.find((e) => e.id === op.event_id);
    if (!ev || !isNewer(op, ev, "layout_changed_at")) return catalog;
    return validateCatalog({
      items: catalog.items,
      events: catalog.events.map((e) => (e === ev ? { ...e, layout_changed_at: op.changed_at } : e)),
      eventItems: [
        ...catalog.eventItems.filter((x) => x.event_id !== op.event_id),
        ...op.layout.map((l) => ({ event_id: op.event_id, ...l })),
      ],
      eventCategories: [
        ...catalog.eventCategories.filter((x) => x.event_id !== op.event_id),
        ...(op.categories || []).map((c) => ({ event_id: op.event_id, ...c })),
      ],
    });
  }

  /** Änderung → Aufruf der passenden Datenbank-Funktion (typisierte Parameter) */
  function adminOpRequest(op) {
    const rpc = (name, body) => ({ path: `/rest/v1/rpc/kasse_admin_save_${name}`, body: { ...body, p_changed_at: op.changed_at } });
    if (op.type === "item") {
      const it = op.item;
      return rpc("item", { p_id: it.id, p_name: it.name, p_note: it.note, p_price_cents: it.price_cents, p_pfand: it.pfand, p_active: it.active });
    }
    if (op.type === "event") {
      const ev = op.event;
      return rpc("event", { p_id: ev.id, p_name: ev.name, p_subtitle: ev.subtitle, p_active: ev.active });
    }
    const body = { p_event_id: op.event_id, p_layout: op.layout };
    if (op.categories) body.p_categories = op.categories;
    return rpc("layout", body);
  }

  /* ---------- Anordnungs-Editor ----------
   * Eine Anordnung ist [{item_id, category, sort}]. Alle Funktionen geben eine
   * neue Liste zurück: Kategorien stehen zusammen, sort = 10, 20, 30, …
   */
  function groupByCategory(rows) {
    const cats = new Map();
    for (const r of rows) {
      if (!cats.has(r.category)) cats.set(r.category, []);
      cats.get(r.category).push(r);
    }
    return [...cats];
  }

  // newline nur behalten, wenn gesetzt und nicht die erste Kachel ihrer Kategorie
  const normalizeLayout = (rows) => groupByCategory(rows)
    .flatMap(([, list]) => list.map((r, k) => ({ ...r, newline: k > 0 && r.newline === true })))
    .map((r, i) => {
      const out = { item_id: r.item_id, category: r.category, sort: (i + 1) * 10 };
      if (r.newline) out.newline = true;
      return out;
    });

  /** Kacheln, die eine neue Zeile beginnen (für die Anzeige) */
  function newlinesOf(catalog, eventId) {
    return new Set(layoutOf(catalog, eventId).filter((l) => l.newline).map((l) => l.item_id));
  }

  /** Zeilen je Kategorie: [[item_id, …], …] */
  function itemRows(layout) {
    const rows = [];
    let cat = null;
    for (const l of layout) {
      if (l.category !== cat || l.newline) rows.push([]);
      rows[rows.length - 1].push(l.item_id);
      cat = l.category;
    }
    return rows;
  }

  /** Knopf ↵: Kachel beginnt eine neue Zeile bzw. wieder nicht */
  function toggleNewline(layout, itemId) {
    return normalizeLayout(layout.map((l) => (l.item_id === itemId ? { ...l, newline: !l.newline } : l)));
  }

  /**
   * Kachel an eine andere ziehen. "left"/"right" = in deren Zeile,
   * "above"/"below" = eigene Zeile vor/nach deren Zeile (auch in andere Kategorie).
   */
  function placeItem(layout, itemId, targetId, where) {
    const moving = layout.find((l) => l.item_id === itemId);
    if (!moving || itemId === targetId || !layout.some((l) => l.item_id === targetId)) return layout;
    const rest = layout.map((l) => ({ ...l }));
    // Herausnehmen; ein Nachbar rechts davon übernimmt den Zeilenanfang
    const i = rest.findIndex((l) => l.item_id === itemId);
    const next = rest[i + 1];
    if (next && next.category === moving.category && !next.newline) next.newline = Boolean(moving.newline);
    rest.splice(i, 1);

    const t = rest.findIndex((l) => l.item_id === targetId);
    const target = rest[t];
    const [start, end] = rowBounds(rest, t, (k) => rest[k].newline || rest[k].category !== rest[k - 1].category);

    const m = { item_id: itemId, category: target.category, newline: false };
    if (where === "left") {
      m.newline = Boolean(target.newline);
      target.newline = false;
      rest.splice(t, 0, m);
    } else if (where === "right") {
      rest.splice(t + 1, 0, m);
    } else if (where === "above") {
      m.newline = Boolean(rest[start].newline);
      rest[start].newline = true;
      rest.splice(start, 0, m);
    } else {
      m.newline = true;
      rest.splice(end + 1, 0, m);
    }
    return normalizeLayout(rest);
  }

  function layoutOf(catalog, eventId) {
    return normalizeLayout(catalog.eventItems.filter((x) => x.event_id === eventId).sort((a, b) => a.sort - b.sort));
  }

  /** Artikel an Position index (innerhalb der Kategorie) verschieben; neue Kategorie → ans Ende */
  function moveItem(layout, itemId, category, index) {
    const moving = layout.find((l) => l.item_id === itemId);
    if (!moving) return layout;
    const rest = layout.filter((l) => l !== moving);
    const inCat = rest.filter((l) => l.category === category);
    const i = Math.max(0, Math.min(index, inCat.length));
    let pos;
    if (!inCat.length) pos = rest.length;
    else if (i < inCat.length) pos = rest.indexOf(inCat[i]);
    else pos = rest.indexOf(inCat[inCat.length - 1]) + 1;
    rest.splice(pos, 0, { ...moving, category });
    return normalizeLayout(rest);
  }

  /** Ganze Kategorie um delta Plätze verschieben (−1 = nach vorne) */
  function moveCategory(layout, category, delta) {
    const groups = groupByCategory(layout);
    const i = groups.findIndex(([c]) => c === category);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= groups.length) return layout;
    [groups[i], groups[j]] = [groups[j], groups[i]];
    return normalizeLayout(groups.flatMap(([, list]) => list));
  }

  /* ---------- Kategorien nebeneinander (Tablet) ----------
   * categories = [{category, beside}] – beside: steht rechts neben der vorherigen
   * Kategorie. Die Reihenfolge der Kategorien kommt immer aus der Anordnung.
   */

  /** Kategorien der Anordnung in Reihenfolge, mit Merkmal (erste nie daneben) */
  function categoriesFor(layout, categories) {
    const beside = new Map(categories.map((c) => [c.category, c.beside]));
    return groupByCategory(layout).map(([category], i) => ({ category, beside: i > 0 && beside.get(category) === true }));
  }

  function categoriesOf(catalog, eventId) {
    return categoriesFor(layoutOf(catalog, eventId), catalog.eventCategories.filter((c) => c.event_id === eventId));
  }

  /** Zeilen: [[Kategorie, …], …] */
  function categoryRows(layout, categories) {
    const rows = [];
    for (const c of categoriesFor(layout, categories)) {
      if (c.beside) rows[rows.length - 1].push(c.category);
      else rows.push([c.category]);
    }
    return rows;
  }

  /** Anordnung in neue Kategorie-Reihenfolge bringen */
  function orderLayout(layout, order) {
    const groups = new Map(groupByCategory(layout));
    return normalizeLayout(order.flatMap((c) => groups.get(c)));
  }

  /**
   * Kategorie an eine andere ziehen. where: "left"/"right" = in deren Zeile,
   * "above"/"below" = als eigene Zeile vor/nach deren Zeile.
   * Rückgabe: { layout, categories }
   */
  function placeCategory(layout, categories, category, target, where) {
    let cats = categoriesFor(layout, categories);
    const known = (name) => cats.some((c) => c.category === name);
    if (category === target || !known(category) || !known(target)) return { layout, categories: cats };
    // Herausnehmen; ein Nachbar rechts davon beginnt dann die Zeile
    const i = cats.findIndex((c) => c.category === category);
    if (!cats[i].beside && cats[i + 1] && cats[i + 1].beside) cats[i + 1] = { ...cats[i + 1], beside: false };
    cats = cats.filter((_, k) => k !== i);

    const t = cats.findIndex((c) => c.category === target);
    const [rowStart, rowEnd] = rowBounds(cats, t, (k) => !cats[k].beside);

    const moving = { category, beside: false };
    if (where === "right") {
      moving.beside = true;
      cats.splice(t + 1, 0, moving);
    } else if (where === "left") {
      moving.beside = cats[t].beside;
      cats[t] = { ...cats[t], beside: true };
      cats.splice(t, 0, moving);
    } else if (where === "above") {
      cats.splice(rowStart, 0, moving);
    } else {
      cats.splice(rowEnd + 1, 0, moving);
    }
    return { layout: orderLayout(layout, cats.map((c) => c.category)), categories: cats };
  }

  /** Erste und letzte Position der Zeile um i; startsRow(k) = beginnt bei k eine neue Zeile? */
  function rowBounds(list, i, startsRow) {
    let start = i, end = i;
    while (start > 0 && !startsRow(start)) start--;
    while (end + 1 < list.length && !startsRow(end + 1)) end++;
    return [start, end];
  }

  /** Knopf ⇆: neben die vorherige Kategorie stellen bzw. wieder darunter */
  function toggleBeside(layout, categories, category) {
    return categoriesFor(layout, categories).map((c, i) =>
      (c.category === category && i > 0 ? { ...c, beside: !c.beside } : c));
  }

  function addToLayout(layout, itemId, category) {
    if (layout.some((l) => l.item_id === itemId)) return layout;
    return moveItem([...layout, { item_id: itemId, category, sort: 0 }], itemId, category, Infinity);
  }

  function removeFromLayout(layout, itemId) {
    return normalizeLayout(layout.filter((l) => l.item_id !== itemId));
  }

  /** Name → eindeutige ID (a-z, 0-9, -), z. B. "Weißer Glühwein" → "weisser-gluehwein" */
  function slugify(name, existing) {
    const trimDash = (v) => v.replace(/^-+|-+$/g, "");
    const base = trimDash(trimDash(String(name).toLowerCase()
      .replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
      .normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-")).slice(0, 40)) || "artikel";
    const taken = new Set(existing);
    if (!taken.has(base)) return base;
    for (let n = 2; ; n++) {
      const id = `${trimDash(base.slice(0, 40 - String(n).length - 1))}-${n}`;
      if (!taken.has(id)) return id;
    }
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
  function buildSale({ cart, returns, itemsById, priceOf, pfandCents, device, eventId, now = new Date() }) {
    const t = computeTotals(cart, returns, itemsById, priceOf, pfandCents);
    const items = [];
    for (const [id, qty] of cart) {
      const it = itemsById.get(id);
      if (!it) continue;
      items.push({ item_id: id, name: it.name, qty, price_cents: priceOf(id) });
    }
    const sale = {
      id: uuid(),
      sold_at: now.toISOString(),
      device: cleanDeviceName(device) || "Kasse",
      items,
      pfand_count: t.cups,
      returns_count: returns,
      pfand_cents: pfandCents,
      total_cents: t.total,
    };
    if (validId(eventId)) sale.event_id = eventId;
    return sale;
  }

  const SALE_KEYS = ["id", "sold_at", "device", "items", "pfand_count", "returns_count", "pfand_cents", "total_cents"];
  const LINE_KEYS = ["item_id", "name", "qty", "price_cents"];
  const sameKeys = (obj, keys) =>
    obj && typeof obj === "object" && !Array.isArray(obj) &&
    Object.keys(obj).length === keys.length && keys.every((k) => hasOwn(obj, k));

  /** Prüft einen Verkauf (z. B. aus der lokalen Warteschlange) vor dem Senden */
  function validateSale(s) {
    // event_id ist optional: ältere Verkäufe in der Warteschlange haben keins
    const withEvent = isObj(s) && hasOwn(s, "event_id");
    if (!sameKeys(s, withEvent ? [...SALE_KEYS, "event_id"] : SALE_KEYS)) return false;
    if (withEvent && !validId(s.event_id)) return false;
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

  /* ---------- Eingabefilter (beim Tippen) ---------- */

  /** Lässt nur Ziffern und EIN Dezimalkomma zu, max. 4 Vor- und 2 Nachkommastellen */
  function sanitizeDecimal(value) {
    const s = String(value == null ? "" : value).replace(/\./g, ",").replace(/[^0-9,]/g, "");
    const i = s.indexOf(",");
    const int = (i < 0 ? s : s.slice(0, i)).slice(0, 4);
    return i < 0 ? int : `${int},${s.slice(i + 1).replace(/,/g, "").slice(0, 2)}`;
  }

  /**
   * Gegebener Betrag aus dem Eingabefeld → Cent. Leer = 0, unfertige Eingabe
   * wie "12," zählt als 12 €. Max. 9.999,99 €. Ungültig → null.
   */
  function parseGiven(input) {
    const s = String(input == null ? "" : input).trim();
    if (s === "") return 0;
    const m = /^(\d{1,4})(?:,(\d{0,2}))?$/.exec(s);
    if (!m) return null;
    return Number(m[1]) * 100 + Number((m[2] || "").padEnd(2, "0"));
  }

  /** Cent → "12,50" für Eingabefelder (ohne €) */
  function centsToInput(cents) {
    if (!Number.isInteger(cents) || cents <= 0) return "";
    return `${Math.floor(cents / 100)},${String(cents % 100).padStart(2, "0")}`;
  }

  /** Lässt nur Ziffern zu */
  function sanitizeDigits(value, max = 12) {
    return String(value == null ? "" : value).replace(/[^0-9]/g, "").slice(0, max);
  }

  /* ---------- Auswertung ---------- */

  const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
  const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

  function validDate(s) {
    const m = typeof s === "string" && DATE_RE.exec(s);
    if (!m) return false;
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
  }

  /**
   * Prüft die Filter der Auswertung. Rückgabe: { ok: true, params } für den
   * RPC-Aufruf (werden dort als typisierte Parameter gebunden) oder { ok: false, error }.
   */
  const BUCKETS = [15, 30, 60, 1440];
  const MAX_BUCKETS = 2000;   // identisch zur Prüfung in der Datenbank

  const dayCount = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1;

  /** Feinstes Intervall mit höchstens ~200 Punkten im Diagramm */
  function autoBucket(from, to) {
    const days = validDate(from) && validDate(to) && to >= from ? dayCount(from, to) : 1;
    return BUCKETS.find((m) => (days * 1440) / m <= 200) || 1440;
  }

  /** Filter der Auswertung prüfen; event leer/null = alle Events (kein p_event) */
  function reportParams({ from, to, timeFrom = "00:00", timeTo = "00:00", bucket = "auto", event = null } = {}) {
    if (!validDate(from) || !validDate(to)) return { ok: false, error: "Bitte gültiges Datum wählen" };
    const allEvents = event == null || event === "";
    if (!allEvents && !validId(event)) return { ok: false, error: "Ungültiges Event" };
    if (!TIME_RE.test(timeFrom) || !TIME_RE.test(timeTo)) return { ok: false, error: "Bitte gültige Uhrzeit wählen (HH:MM)" };
    if (to < from) return { ok: false, error: "„Bis“ liegt vor „Von“" };
    const days = dayCount(from, to) - 1;
    if (days > 366) return { ok: false, error: "Höchstens ein Jahr auf einmal" };
    const minutes = bucket === "auto" || bucket == null ? autoBucket(from, to) : Number(bucket);
    if (!BUCKETS.includes(minutes)) return { ok: false, error: "Ungültiges Intervall" };
    if (((days + 1) * 1440) / minutes > MAX_BUCKETS) {
      return { ok: false, error: "Intervall zu fein für diesen Zeitraum – bitte gröber wählen" };
    }
    const params = { p_from: from, p_to: to, p_time_from: timeFrom, p_time_to: timeTo, p_bucket_minutes: minutes };
    if (!allEvents) params.p_event = event;
    return { ok: true, params };
  }

  /**
   * Auswahlliste für den Event-Filter: Events aus Katalog(en) und Bericht
   * ({id|event_id, name}) zusammengeführt. Nur gültige IDs; fehlt der Name, gilt die ID.
   */
  function reportEventOptions(...lists) {
    const names = new Map();
    for (const list of lists) {
      if (!Array.isArray(list)) continue;
      for (const e of list) {
        const id = isObj(e) ? (e.id ?? e.event_id) : null;
        if (!validId(id)) continue;
        const name = cleanText(e.name, LIMITS.nameMax);
        if (name || !names.has(id)) names.set(id, name || id);
      }
    }
    return [...names].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, "de"));
  }

  /** Beschriftung einer Zeile der Event-Aufschlüsselung */
  function reportEventLabel(row) {
    const name = isObj(row) ? cleanText(row.name, LIMITS.nameMax) : null;
    if (name) return name;
    return isObj(row) && typeof row.event_id === "string" && row.event_id ? row.event_id : "ohne Event";
  }

  const toMin = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

  /** Liegt die Minute des Tages im Uhrzeit-Fenster? (gleiche Regel wie die Datenbank) */
  function inWindow(minute, from, to) {
    const a = toMin(from), b = toMin(to);
    if (a === b) return true;
    return a < b ? minute >= a && minute < b : minute >= a || minute < b;
  }

  /**
   * Alle Zeitpunkte (Intervall-Anfänge, Ortszeit "YYYY-MM-DDTHH:MM") für die x-Achse.
   * Lücken außerhalb des Uhrzeit-Fensters werden weggelassen.
   */
  function timelineBuckets(params) {
    const { p_from: from, p_to: to, p_time_from: tf, p_time_to: tt, p_bucket_minutes: m } = params;
    const out = [];
    const [y, mo, d] = from.split("-").map(Number);
    const days = dayCount(from, to);
    for (let i = 0; i < days; i++) {
      const day = isoDate(new Date(y, mo - 1, d + i));
      if (m === 1440) { out.push(`${day}T00:00`); continue; }
      for (let s = 0; s < 1440; s += m) {
        // Intervall [s, s+m) überschneidet sich mit dem Fenster?
        let hit = false;
        for (let k = s; k < s + m && !hit; k++) hit = inWindow(k, tf, tt);
        if (hit) out.push(`${day}T${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`);
      }
    }
    return out;
  }

  /** Datum als YYYY-MM-DD in Ortszeit */
  function isoDate(d) {
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  /** CSV-Feld sicher machen (Excel-Formel-Injection verhindern) */
  function csvField(v) {
    let s = v == null ? "" : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }

  /* ---------- Auswertung: Zoom der Diagramme ---------- */
  /*
   * Eine Ansicht ist { lo, hi }: erster und letzter sichtbarer Index
   * (einschließlich) von n Intervallen. Sichtbar sind immer mindestens
   * 2 Intervalle (sofern vorhanden) und höchstens alle.
   */

  const clamp01 = (v) => Math.min(1, Math.max(0, v));

  /** Ganzer Bereich */
  function zoomFull(n) {
    return { lo: 0, hi: Number.isInteger(n) && n > 1 ? n - 1 : 0 };
  }

  /** Ansicht in die Grenzen bringen; die Breite bleibt beim Verschieben erhalten */
  function zoomClamp(view, n) {
    const full = zoomFull(n);
    if (!isObj(view) || !Number.isFinite(view.lo) || !Number.isFinite(view.hi)) return full;
    let lo = Math.round(Math.min(view.lo, view.hi));
    const span = Math.min(full.hi, Math.max(Math.min(1, full.hi), Math.round(Math.max(view.lo, view.hi)) - lo));
    lo = Math.min(Math.max(0, lo), full.hi - span);
    return { lo, hi: lo + span };
  }

  /** Ist nur ein Teil sichtbar? */
  function isZoomed(view, n) {
    const v = zoomClamp(view, n);
    return v.hi - v.lo < zoomFull(n).hi;
  }

  /**
   * Zoomen um factor (> 1 = näher heran) um den Anker (0 = linker, 1 = rechter
   * Rand der sichtbaren Fläche, z. B. die Mausposition). Der Punkt unter dem
   * Anker bleibt an seiner Stelle; jeder Schritt ändert mindestens um 1 Intervall.
   */
  function zoomBy(view, n, factor, anchor = 0.5) {
    const v = zoomClamp(view, n);
    if (!(factor > 0) || factor === 1) return v;
    const a = Number.isFinite(anchor) ? clamp01(anchor) : 0.5;
    const span = v.hi - v.lo;
    let next = Math.round(span / factor);
    if (factor > 1 && next >= span) next = span - 1;
    if (factor < 1 && next <= span) next = span + 1;
    next = Math.min(zoomFull(n).hi, Math.max(1, next));
    if (next === span) return v;   // schon am Anschlag: nicht verrutschen
    const lo = Math.round(v.lo + a * span - a * next);
    return zoomClamp({ lo, hi: lo + next }, n);
  }

  /** Verschieben um delta Intervalle (gerundet, in den Grenzen) */
  function zoomPan(view, n, delta) {
    const v = zoomClamp(view, n);
    const d = Number.isFinite(delta) ? Math.round(delta) : 0;
    return zoomClamp({ lo: v.lo + d, hi: v.hi + d }, n);
  }

  /** Aufgezogener Bereich a…b (Anteile 0…1 der sichtbaren Fläche) → neue Ansicht; ungültig → null */
  function zoomSelect(view, n, a, b) {
    if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
    const v = zoomClamp(view, n);
    const at = (f) => v.lo + clamp01(f) * (v.hi - v.lo);
    return zoomClamp({ lo: at(Math.min(a, b)), hi: at(Math.max(a, b)) }, n);
  }

  /** Höchstens max gleichmäßig verteilte Indizes für die Beschriftung der x-Achse */
  function zoomTicks(view, max) {
    const span = view.hi - view.lo;
    const count = Math.max(1, Math.min(span + 1, max));
    if (count === 1) return [view.lo];
    return Array.from({ length: count }, (_, k) => view.lo + Math.round((k / (count - 1)) * span));
  }

  /* ---------- Anmeldung mit Benutzername ---------- */

  const DOMAIN_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
  const USER_RE = /^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?$/;
  const EMAIL_RE = /^[^\s@<>()",;:]{1,64}@[^\s@<>()",;:]{1,253}$/;

  function loginDomain(cfg) {
    const d = cfg && typeof cfg.loginDomain === "string" ? cfg.loginDomain.trim().toLowerCase() : "";
    return DOMAIN_RE.test(d) ? d : "";
  }

  /** Beim Tippen: nur Kleinbuchstaben, Ziffern, . - _ */
  function sanitizeUsername(value) {
    return String(value == null ? "" : value).toLowerCase().replace(/[^a-z0-9._-]/g, "").slice(0, 64);
  }

  /**
   * Eingabe im Login-Feld → E-Mail für Supabase oder null.
   * Mit Domain: "kasse" → "kasse@domain". Ohne Domain: vollständige E-Mail nötig.
   */
  function loginEmail(input, domain) {
    const v = String(input == null ? "" : input).trim().toLowerCase();
    if (domain) return USER_RE.test(v) ? `${v}@${domain}` : null;
    return EMAIL_RE.test(v) ? v : null;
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
    zoomFull, zoomClamp, isZoomed, zoomBy, zoomPan, zoomSelect, zoomTicks,
    previewName, storagePrefix, loginDomain, sanitizeUsername, loginEmail, sanitizeDecimal, sanitizeDigits, parseGiven, centsToInput, validDate, reportParams, reportEventOptions, reportEventLabel, autoBucket, inWindow, timelineBuckets, isoDate, csvField,
    LIMITS, cleanText, toCents, parseEuro, validateMenu, menuFromRows, validatePfandCents,
    validateCatalog, activeEvents, menuForEvent, adminOp, validateAdminOp, applyAdminOp, adminOpRequest,
    layoutOf, moveItem, moveCategory, addToLayout, removeFromLayout, slugify,
    categoriesFor, categoriesOf, categoryRows, placeCategory, toggleBeside,
    newlinesOf, itemRows, toggleNewline, placeItem,
    cleanDeviceName, computeTotals, uuid, buildSale, validateSale, validSupabaseUrl,
  };
});
