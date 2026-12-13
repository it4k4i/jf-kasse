/*
 * Supabase-Anbindung ohne Bibliothek (nur fetch):
 *  - Anmeldung des Geräts (E-Mail/Passwort → Token, Passwort wird nie gespeichert)
 *  - Warteschlange (Outbox) für Verkäufe: erst lokal, dann senden sobald online
 *  - Preisliste laden und lokal zwischenspeichern
 * Ist Supabase nicht konfiguriert, ist alles hier ein No-Op.
 */
(() => {
  "use strict";

  const Core = window.KasseCore;
  const C = window.CONFIG || {};
  const BASE = Core.validSupabaseUrl(C.supabaseUrl);
  const KEY = typeof C.supabaseAnonKey === "string" && /^[A-Za-z0-9._-]{20,}$/.test(C.supabaseAnonKey)
    ? C.supabaseAnonKey : "";
  const enabled = Boolean(BASE && KEY);

  const P = Core.storagePrefix(C);
  const K = {
    session: `${P}:sb-session`,
    outbox: `${P}:outbox`,
    admin: `${P}:admin-outbox`,
    menu: `${P}:menu-cache`,
    device: `${P}:device`,
  };
  const TIMEOUT_MS = 8000;
  const BATCH = 50;

  const ls = {
    get(key) { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } },
    set(key, v) { try { localStorage.setItem(key, JSON.stringify(v)); return true; } catch { return false; } },
    remove(key) { try { localStorage.removeItem(key); } catch { /* egal */ } },
  };

  const status = {
    enabled,
    syncing: false,
    lastSync: null,
    lastError: null,
    menuFetchedAt: null,
  };

  const listeners = new Set();
  function emit() {
    const snap = snapshot();
    for (const fn of listeners) { try { fn(snap); } catch (e) { console.error(e); } }
  }
  function snapshot() {
    return {
      ...status,
      pending: outbox().length,
      adminPending: adminOutbox().length,
      loggedIn: Boolean(session),
      email: session ? session.email : null,
      role: session && (session.role === "admin" || session.role === "kasse") ? session.role : null,
      device: device().name,
      online: navigator.onLine !== false,
    };
  }

  /* ---------- Gerät ---------- */

  function device() {
    let d = ls.get(K.device);
    if (!d || typeof d !== "object" || !Core.cleanDeviceName(d.name)) {
      d = { name: `Kasse ${Core.uuid().slice(0, 4).toUpperCase()}` };
      ls.set(K.device, d);
    }
    return d;
  }
  function setDeviceName(name) {
    const clean = Core.cleanDeviceName(name);
    if (!clean) return false;
    ls.set(K.device, { name: clean });
    emit();
    return true;
  }

  /* ---------- HTTP ---------- */

  async function request(path, { method = "GET", body, token, prefer } = {}) {
    const headers = { apikey: KEY, Accept: "application/json" };
    // Alte anon-Keys sind JWTs und gehen zusätzlich als Bearer mit,
    // neue "publishable" Keys nur als apikey.
    if (token) headers.Authorization = `Bearer ${token}`;
    else if (KEY.startsWith("eyJ")) headers.Authorization = `Bearer ${KEY}`;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (prefer) headers.Prefer = prefer;

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      return await fetch(BASE + path, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: ctrl.signal,
        cache: "no-store",
        credentials: "omit",
        redirect: "error",
        referrerPolicy: "no-referrer",
      });
    } finally {
      clearTimeout(timer);
    }
  }

  /* ---------- Anmeldung ---------- */

  function loadSession() {
    const s = ls.get(K.session);
    if (s && typeof s.access_token === "string" && typeof s.refresh_token === "string" &&
        Number.isFinite(s.expires_at)) return s;
    return null;
  }
  let session = enabled ? loadSession() : null;

  function saveSession(d, email) {
    if (!d || typeof d.access_token !== "string" || typeof d.refresh_token !== "string") {
      throw new Error("Ungültige Antwort vom Server");
    }
    const expiresAt = Number.isFinite(d.expires_at)
      ? d.expires_at
      : Math.floor(Date.now() / 1000) + (Number.isFinite(d.expires_in) ? d.expires_in : 3600);
    session = {
      access_token: d.access_token,
      refresh_token: d.refresh_token,
      expires_at: expiresAt,
      email: email || (d.user && d.user.email) || (session && session.email) || null,
      role: session && !email ? session.role || null : null,
    };
    ls.set(K.session, session);
  }

  /** Rolle (kasse/admin) beim Server erfragen – steuert den Reiter „Auswertung“ */
  async function fetchRole() {
    try {
      const token = await accessToken();
      if (!token) return;
      const res = await request("/rest/v1/rpc/kasse_role", { method: "POST", token, body: {} });
      if (!res.ok || !session) return;
      const role = await res.json();
      session.role = role === "admin" || role === "kasse" ? role : null;
      ls.set(K.session, session);
      emit();
      if (session.role === "admin" && adminOutbox().length) flush();
    } catch { /* offline – später erneut */ }
  }

  async function login(email, password) {
    if (!enabled) throw new Error("Supabase ist nicht eingerichtet");
    if (typeof email !== "string" || typeof password !== "string" || !email || !password) {
      throw new Error("E-Mail und Passwort eingeben");
    }
    let res;
    try {
      res = await request("/auth/v1/token?grant_type=password", {
        method: "POST", body: { email: email.trim(), password },
      });
    } catch {
      throw new Error("Server nicht erreichbar");
    }
    if (!res.ok) {
      throw new Error(res.status === 400 ? "E-Mail oder Passwort falsch" : `Anmeldung fehlgeschlagen (${res.status})`);
    }
    saveSession(await res.json(), email.trim());
    status.lastError = null;
    emit();
    flush();
    fetchRole();
  }

  function logout() {
    const s = session;
    session = null;
    ls.remove(K.session);
    emit();
    if (s) request("/auth/v1/logout", { method: "POST", token: s.access_token }).catch(() => {});
  }

  let refreshing = null;
  async function accessToken(force = false) {
    if (!session) return null;
    // Ein anderer Tab (z. B. die Auswertung) kann die Anmeldung schon erneuert haben
    const stored = loadSession();
    if (stored && stored.refresh_token !== session.refresh_token) session = { ...stored, role: stored.role ?? session.role };
    if (!force && session.expires_at - 60 > Date.now() / 1000) return session.access_token;
    if (!refreshing) {
      refreshing = (async () => {
        const res = await request("/auth/v1/token?grant_type=refresh_token", {
          method: "POST", body: { refresh_token: session.refresh_token },
        });
        if (res.ok) {
          saveSession(await res.json());
          return session.access_token;
        }
        if (res.status === 400 || res.status === 401) {
          session = null;
          ls.remove(K.session);
          status.lastError = "Anmeldung abgelaufen – bitte neu anmelden";
        }
        return null;
      })().finally(() => { refreshing = null; });
    }
    return refreshing;
  }

  /* ---------- Outbox ---------- */

  function outbox() {
    const box = ls.get(K.outbox);
    return Array.isArray(box) ? box : [];
  }

  /** Verkauf merken. Gibt false zurück, wenn lokal nicht gespeichert werden konnte. */
  function record(sale) {
    if (!enabled) return true;
    if (!Core.validateSale(sale)) {
      console.warn("Ungültiger Verkauf verworfen", sale);
      return false;
    }
    const box = outbox();
    box.push(sale);
    const ok = ls.set(K.outbox, box);
    emit();
    flush();
    return ok;
  }

  /* ---------- Admin-Warteschlange ----------
   * Änderungen an Artikeln, Events und Anordnung: sofort lokal anwenden,
   * dann der Reihe nach an die Datenbank senden (vor den Verkäufen).
   */

  function adminOutbox() {
    const box = ls.get(K.admin);
    return Array.isArray(box) ? box : [];
  }

  /** Änderung merken und lokal anwenden. Rückgabe: neue Daten (wie cachedMenu) oder null */
  function adminChange(op) {
    if (!enabled || !Core.validateAdminOp(op)) return null;
    const cached = cachedMenu();
    if (!cached || !cached.catalog) return null;
    const data = { ...cached, catalog: Core.applyAdminOp(cached.catalog, op) };
    ls.set(K.admin, [...adminOutbox(), op]);
    ls.set(K.menu, data);
    emit();
    flush();
    return data;
  }

  /** Manipulierte oder kaputte Änderungen nie senden */
  function validAdminOutbox() {
    const box = adminOutbox();
    const valid = box.filter(Core.validateAdminOp);
    if (valid.length !== box.length) {
      console.warn(`${box.length - valid.length} ungültige Änderungen aus der Warteschlange entfernt`);
      ls.set(K.admin, valid);
    }
    return valid;
  }

  const dropAdminOp = (op) => ls.set(K.admin, adminOutbox().filter((o) => o.id !== op.id));
  // Vorübergehende Fehler: später erneut. Andere 4xx (ungültig, kein Admin) blockieren sonst ewig.
  const retryLater = (status) => status >= 500 || status === 401 || status === 408 || status === 429;

  /**
   * Admin-Änderungen der Reihe nach senden. Antwort false (ältere Änderung)
   * zählt als erledigt. Rückgabe: Fehlermeldung oder null.
   */
  const SCHEMA_OLD = "Datenbank veraltet – bitte supabase/schema.sql in Supabase erneut ausführen";

  async function flushAdmin(token) {
    let error = null;
    for (const op of validAdminOutbox()) {
      const { path, body } = Core.adminOpRequest(op);
      const send = (t, b = body) => request(path, { method: "POST", token: t, body: b });
      let res = await send(token);
      if (res.status === 401) {
        token = await accessToken(true);
        if (!token) return status.lastError;
        res = await send(token);
      }
      // 404 = Funktion mit diesen Parametern fehlt (Schema älter als die App).
      // Ohne „Kategorien nebeneinander“ speichern, statt die Anordnung zu verlieren.
      if (res.status === 404 && body.p_categories) {
        const { p_categories: _ignored, ...plain } = body;
        res = await send(token, plain);
        if (res.ok) error = `Kategorien nebeneinander nicht gespeichert. ${SCHEMA_OLD}`;
      }
      // Funktion fehlt ganz: Änderung behalten, bis die Datenbank aktualisiert ist
      if (res.status === 404) return SCHEMA_OLD;
      if (!res.ok && retryLater(res.status)) return `Änderung nicht gesendet (HTTP ${res.status})`;
      if (!res.ok) error = `Änderung vom Server abgelehnt (HTTP ${res.status})`;
      dropAdminOp(op);
    }
    return error;
  }

  /** Einen Stapel Verkäufe senden. Rückgabe: true = es liegen noch mehr an */
  async function flushSales(box, adminError) {
    let token = await accessToken();
    if (!token) return false;
    const batch = box.slice(0, BATCH);
    const send = (t) => request("/rest/v1/sales?on_conflict=id", {
      method: "POST", token: t, body: batch, prefer: "resolution=ignore-duplicates,return=minimal",
    });
    let res = await send(token);
    if (res.status === 401) {
      token = await accessToken(true);
      if (token) res = await send(token);
    }
    if (!res.ok) {
      status.lastError = `Senden fehlgeschlagen (HTTP ${res.status})`;
      return false;
    }
    const sent = new Set(batch.map((s) => s.id));
    ls.set(K.outbox, outbox().filter((s) => !sent.has(s.id)));
    status.lastSync = Date.now();
    status.lastError = adminError;
    return outbox().length > 0;
  }

  let flushing = false;
  let flushQueued = false;
  let retryTimer = null;

  async function flush() {
    if (!enabled) return;
    if (flushing) { flushQueued = true; return; }  // nach laufendem Versuch erneut
    flushQueued = false;
    let box = outbox();
    // Manipulierte oder kaputte Einträge nie senden
    const valid = box.filter(Core.validateSale);
    if (valid.length !== box.length) {
      console.warn(`${box.length - valid.length} ungültige Einträge aus der Warteschlange entfernt`);
      ls.set(K.outbox, valid);
      box = valid;
    }
    const admin = session && session.role === "admin" ? validAdminOutbox() : [];
    if ((!box.length && !admin.length) || !session) { emit(); return; }

    flushing = true;
    status.syncing = true;
    emit();
    let again = false;
    try {
      const token = await accessToken();
      if (!token) return;
      // Erst die Admin-Änderungen (neue Artikel/Events), dann die Verkäufe
      status.lastError = admin.length ? await flushAdmin(token) : null;
      if (box.length) again = await flushSales(box, status.lastError);
    } catch {
      status.lastError = navigator.onLine === false ? "Offline – wird später gesendet" : "Server nicht erreichbar";
    } finally {
      flushing = false;
      status.syncing = false;
      emit();
    }
    if (again || flushQueued) flush();
  }

  /* ---------- Preisliste ---------- */

  function cachedMenu() {
    if (!enabled) return null;
    const c = ls.get(K.menu);
    if (!c || typeof c !== "object") return null;
    const menu = Core.validateMenu(c.menu);
    if (!menu) return null;
    status.menuFetchedAt = Number.isFinite(c.fetchedAt) ? c.fetchedAt : null;
    const catalog = c.catalog == null ? null : Core.validateCatalog(c.catalog);
    return { menu, pfandCents: Core.validatePfandCents(c.pfandCents), catalog, fetchedAt: status.menuFetchedAt };
  }

  /** Admin: alles laden, auch Ausgeblendetes. Sonst/Fehler → null */
  async function fetchAdminCatalog() {
    if (!session || session.role !== "admin") return null;
    try {
      const token = await accessToken();
      if (!token) return null;
      const res = await request("/rest/v1/rpc/kasse_admin_catalog", { method: "POST", token, body: {} });
      if (!res.ok) return null;
      const c = await res.json();
      return Core.validateCatalog(isPlain(c) ? { items: c.items, events: c.events, eventItems: c.event_items, eventCategories: c.event_categories } : null);
    } catch {
      return null;
    }
  }

  const isPlain = (v) => v != null && typeof v === "object" && !Array.isArray(v);

  /** Noch nicht gesendete Änderungen auf frische Serverdaten legen, damit sie sichtbar bleiben */
  function withPendingChanges(catalog) {
    return catalog && adminOutbox().filter(Core.validateAdminOp).reduce(Core.applyAdminOp, catalog);
  }

  async function fetchMenu() {
    if (!enabled) return null;
    try {
      const [r1, r2, r3, r4, r5] = await Promise.all([
        request("/rest/v1/menu_items?select=id,category,name,note,price_cents,pfand,sort&active=is.true&order=sort.asc,name.asc"),
        request("/rest/v1/settings?select=key,value&key=eq.pfand_cents"),
        request("/rest/v1/events?select=id,name,subtitle,active"),
        request("/rest/v1/event_items?select=*"),   // * = auch ohne Spalte newline (älteres Schema)
        request("/rest/v1/event_categories?select=event_id,category,beside"),
      ]);
      if (!r1.ok) throw new Error(`HTTP ${r1.status}`);
      const rows = await r1.json();
      const menu = Core.menuFromRows(rows);
      if (!menu) return null; // leere/ungültige Liste → lokale behalten
      // Ältere Datenbank ohne Events → Kasse wie bisher (catalog = null)
      const publicCatalog = r3.ok && r4.ok && Array.isArray(rows)
        ? Core.validateCatalog({
          items: rows, events: await r3.json(), eventItems: await r4.json(),
          // Ohne Tabelle event_categories (Schema nicht aktuell) steht alles untereinander
          eventCategories: r5.ok ? await r5.json() : [],
        })
        : null;
      const catalog = withPendingChanges((await fetchAdminCatalog()) || publicCatalog);
      let pfandCents = null;
      if (r2.ok) {
        const rows = await r2.json();
        const row = Array.isArray(rows) ? rows.find((r) => r && r.key === "pfand_cents") : null;
        if (row) pfandCents = Core.validatePfandCents(row.value);
      }
      const data = { menu, pfandCents, catalog, fetchedAt: Date.now() };
      ls.set(K.menu, data);
      status.menuFetchedAt = data.fetchedAt;
      emit();
      return data;
    } catch {
      return null;
    }
  }

  /* ---------- Automatik ---------- */

  if (enabled) {
    window.addEventListener("online", () => { flush(); });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") flush();
    });
    retryTimer = setInterval(() => { if (outbox().length || adminOutbox().length) flush(); }, 30000);
  }

  window.KasseSync = Object.freeze({
    enabled,
    status: snapshot,
    subscribe(fn) { listeners.add(fn); fn(snapshot()); return () => listeners.delete(fn); },
    record, adminChange, flush, login, logout, fetchMenu, fetchRole, cachedMenu, device, setDeviceName,
    _stop() { clearInterval(retryTimer); },
  });
})();
