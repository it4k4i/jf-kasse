/*
 * Auswertungsseite: nur für Benutzer mit Rolle admin (serverseitig geprüft),
 * Filter nach Tag/Zeitraum/Uhrzeit, Diagramme, CSV-Export.
 *
 * Sicherheit:
 *  - Daten kommen nur über die DB-Funktion kasse_report, die prüft, ob der
 *    Benutzer die Rolle admin hat. Filter werden als JSON-Parameter
 *    gesendet und in der Datenbank typisiert gebunden (kein SQL-Zusammenbau).
 *  - Alle Texte werden über textContent ausgegeben, nie als HTML.
 *  - Die Anmeldung gilt nur für diesen Browser-Tab (sessionStorage).
 */
(() => {
  "use strict";

  const Core = window.KasseCore;
  const C = window.CONFIG || {};
  const BASE = Core.validSupabaseUrl(C.supabaseUrl);
  const KEY = typeof C.supabaseAnonKey === "string" && /^[A-Za-z0-9._-]{20,}$/.test(C.supabaseAnonKey)
    ? C.supabaseAnonKey : "";
  const SESSION_KEY = `${Core.storagePrefix(C)}:report-session`;
  const KASSE_SESSION_KEY = `${Core.storagePrefix(C)}:sb-session`;   // Anmeldung der Kasse
  const LOGIN_DOMAIN = Core.loginDomain(C);
  const THEME_KEY = "jfw-kasse:theme";

  const $ = (s) => document.querySelector(s);
  const fmt = new Intl.NumberFormat("de-DE", { style: "currency", currency: C.currency || "EUR" });
  const money = (cents) => fmt.format((Number(cents) || 0) / 100);
  const int = (v) => (Number.isFinite(Number(v)) ? Math.trunc(Number(v)) : 0);
  const dateFmt = new Intl.DateTimeFormat("de-DE", { weekday: "short", day: "2-digit", month: "2-digit", year: "numeric" });

  function el(tag, className, text) {
    const n = document.createElement(tag);
    if (className) n.className = className;
    if (text != null) n.textContent = String(text);
    return n;
  }

  /* ---------------- Sitzung ---------------- */

  function loadSession() {
    try {
      const s = JSON.parse(sessionStorage.getItem(SESSION_KEY));
      if (s && typeof s.token === "string" && Number.isFinite(s.exp) && s.exp > Date.now() / 1000 + 30) return s;
    } catch { /* egal */ }
    return null;
  }
  let session = BASE && KEY ? loadSession() : null;

  function setSession(s) {
    session = s;
    try {
      if (s) sessionStorage.setItem(SESSION_KEY, JSON.stringify(s));
      else sessionStorage.removeItem(SESSION_KEY);
    } catch { /* egal */ }
  }

  async function api(path, { body, token } = {}) {
    const headers = { apikey: KEY, Accept: "application/json", "Content-Type": "application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;
    else if (KEY.startsWith("eyJ")) headers.Authorization = `Bearer ${KEY}`;
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 15000);
    try {
      return await fetch(BASE + path, {
        method: "POST", headers, body: JSON.stringify(body), signal: ctrl.signal,
        cache: "no-store", credentials: "omit", redirect: "error", referrerPolicy: "no-referrer",
      });
    } finally {
      clearTimeout(t);
    }
  }

  /* Ist in der Kasse (gleicher Browser) ein Admin angemeldet, wird diese
     Anmeldung übernommen – kein zweites Login nötig. Die Datenbank prüft die
     Rolle bei jeder Abfrage trotzdem selbst. */
  async function adoptKasseSession() {
    let ks;
    try { ks = JSON.parse(localStorage.getItem(KASSE_SESSION_KEY)); } catch { ks = null; }
    if (!ks || ks.role !== "admin" || typeof ks.access_token !== "string" || typeof ks.refresh_token !== "string") return false;
    let { access_token: token, expires_at: exp } = ks;
    if (!(Number.isFinite(exp) && exp > Date.now() / 1000 + 60)) {
      let res;
      try {
        res = await api("/auth/v1/token?grant_type=refresh_token", { body: { refresh_token: ks.refresh_token } });
      } catch { return false; }
      if (!res.ok) return false;
      const d = await res.json();
      if (typeof d.access_token !== "string" || typeof d.refresh_token !== "string") return false;
      exp = Number.isFinite(d.expires_at) ? d.expires_at : Math.floor(Date.now() / 1000) + int(d.expires_in || 3600);
      token = d.access_token;
      // Erneuerte Anmeldung zurückschreiben, damit die Kasse angemeldet bleibt
      try { localStorage.setItem(KASSE_SESSION_KEY, JSON.stringify({ ...ks, access_token: token, refresh_token: d.refresh_token, expires_at: exp })); } catch { /* egal */ }
    }
    const email = typeof ks.email === "string" ? ks.email : "";
    const shown = LOGIN_DOMAIN && email.endsWith(`@${LOGIN_DOMAIN}`) ? email.slice(0, -LOGIN_DOMAIN.length - 1) : email;
    setSession({ token, exp, email: shown, shared: true });
    return true;
  }

  async function login(input, password) {
    const email = Core.loginEmail(input, LOGIN_DOMAIN);
    if (!email) throw new Error(LOGIN_DOMAIN ? "Benutzername: nur a–z, 0–9, . - _" : "Bitte gültige E-Mail eingeben");
    let res;
    try {
      res = await api("/auth/v1/token?grant_type=password", { body: { email, password } });
    } catch {
      throw new Error("Server nicht erreichbar");
    }
    if (!res.ok) throw new Error(res.status === 400 ? "E-Mail oder Passwort falsch" : `Anmeldung fehlgeschlagen (${res.status})`);
    const d = await res.json();
    if (typeof d.access_token !== "string") throw new Error("Ungültige Antwort vom Server");
    const exp = Number.isFinite(d.expires_at) ? d.expires_at : Math.floor(Date.now() / 1000) + int(d.expires_in || 3600);
    const shown = LOGIN_DOMAIN ? email.slice(0, -LOGIN_DOMAIN.length - 1) : email;
    setSession({ token: d.access_token, exp, email: shown });
  }

  function logout() {
    const s = session;
    setSession(null);
    // Übernommene Kassen-Anmeldung nicht serverseitig beenden – die Kasse bleibt angemeldet
    if (s && !s.shared) api("/auth/v1/logout", { body: {}, token: s.token }).catch(() => {});
    showLogin();
  }

  /* ---------------- Ansichten ---------------- */

  function showLogin(message) {
    $("#reportView").hidden = true;
    $("#loginView").hidden = false;
    $("#logoutBtn").hidden = true;
    $("#password").value = "";
    const e = $("#loginError");
    e.textContent = message || "";
    e.hidden = !message;
  }

  function showReport() {
    $("#loginView").hidden = true;
    $("#reportView").hidden = false;
    $("#logoutBtn").hidden = false;
    $("#subtitle").textContent = session ? session.email : "";
    if (session) loadEventCatalog();
  }

  /* ---------------- Filter ---------------- */

  function setRange(fromOffset, toOffset) {
    const today = new Date();
    const d = (off) => Core.isoDate(new Date(today.getFullYear(), today.getMonth(), today.getDate() + off));
    $("#fromDate").value = d(fromOffset);
    $("#toDate").value = d(toOffset);
    $("#timeFrom").value = "00:00";
    $("#timeTo").value = "00:00";
  }

  const PRESETS = { today: [0, 0], yesterday: [-1, -1], "7days": [-6, 0], "30days": [-29, 0] };

  $("#presets").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-preset]");
    if (!b || !Object.prototype.hasOwnProperty.call(PRESETS, b.dataset.preset)) return;
    setRange(...PRESETS[b.dataset.preset]);
    load();
  });

  function readFilters() {
    return Core.reportParams({
      from: $("#fromDate").value,
      to: $("#toDate").value,
      timeFrom: ($("#timeFrom").value || "").slice(0, 5),
      timeTo: ($("#timeTo").value || "").slice(0, 5),
      bucket: $("#tlBucket").value,
      event: $("#eventFilter").value,
    });
  }

  /* Event-Auswahl: alle Events (auch inaktive/vergangene) aus dem Admin-Katalog,
     ergänzt um die Events, die in Berichten vorkommen. Fehlt der Katalog
     (älteres Schema), reichen die Events aus den Berichten. */
  let catalogEvents = [];
  let reportEvents = [];

  async function loadEventCatalog() {
    try {
      const res = await api("/rest/v1/rpc/kasse_admin_catalog", { body: {}, token: session.token });
      if (!res.ok) return;
      const d = await res.json();
      catalogEvents = Array.isArray(d && d.events) ? d.events : [];
      renderEventFilter();
    } catch { /* ohne Katalog: Events aus dem Bericht */ }
  }

  function renderEventFilter() {
    const select = $("#eventFilter");
    const current = select.value;
    const opts = [el("option", null, "Alle Events")];
    opts[0].value = "";
    for (const ev of Core.reportEventOptions(catalogEvents, reportEvents)) {
      const o = el("option", null, ev.name);
      o.value = ev.id;
      opts.push(o);
    }
    select.replaceChildren(...opts);
    select.value = opts.some((o) => o.value === current) ? current : "";
  }

  /* ---------------- Laden ---------------- */

  let lastData = null;
  let lastParams = null;
  let loading = false;

  async function load() {
    if (loading) return;
    const f = readFilters();
    const err = $("#filterError");
    err.hidden = f.ok;
    err.textContent = f.ok ? "" : f.error;
    if (!f.ok) return;
    if (!session || session.exp < Date.now() / 1000 + 30) {
      const shared = session && session.shared;
      setSession(null);
      if (!(shared && await adoptKasseSession())) {
        showLogin("Anmeldung abgelaufen – bitte neu anmelden");
        return;
      }
    }
    loading = true;
    $("#showBtn").disabled = true;
    $("#status").textContent = "Lade …";
    try {
      const res = await api("/rest/v1/rpc/kasse_report", { body: f.params, token: session.token });
      if (res.status === 401) {
        setSession(null);
        showLogin("Anmeldung abgelaufen – bitte neu anmelden");
        return;
      }
      if (res.status === 403) {
        $("#status").textContent = "Kein Zugriff: Die Auswertung ist nur für Admins.";
        $("#results").hidden = true;
        return;
      }
      if (!res.ok) {
        $("#status").textContent = `Fehler beim Laden (HTTP ${res.status})`;
        return;
      }
      lastData = await res.json();
      lastParams = f.params;
      $("#status").textContent = "";
      render(lastData, f.params);
    } catch {
      $("#status").textContent = "Server nicht erreichbar";
    } finally {
      loading = false;
      $("#showBtn").disabled = false;
    }
  }

  /* ---------------- Darstellung ---------------- */

  function kpi(label, value, sub) {
    const box = el("div", "kpi");
    box.append(el("span", "kpi-label", label), el("strong", "kpi-value", value));
    if (sub) box.append(el("span", "kpi-sub", sub));
    return box;
  }

  function row(cells) {
    const tr = el("tr");
    for (const [text, cls] of cells) tr.append(el("td", cls, text));
    return tr;
  }

  function render(d, params) {
    const s = (d && d.summary) || {};
    const goods = (d && d.goods) || {};
    const items = Array.isArray(d && d.items) ? d.items : [];
    const hours = Array.isArray(d && d.hours) ? d.hours : [];
    const days = Array.isArray(d && d.days) ? d.days : [];
    const devices = Array.isArray(d && d.devices) ? d.devices : [];
    const events = Array.isArray(d && d.events) ? d.events : [];

    $("#results").hidden = false;
    const openCups = int(s.pfand_out) - int(s.pfand_back);
    $("#kpis").replaceChildren(
      kpi("Kasse gesamt", money(s.total_cents), `${int(s.sales)} Verkäufe`),
      kpi("Warenumsatz", money(goods.cents), `${int(goods.qty)} Artikel`),
      kpi("Pfand", `${int(s.pfand_out)} raus · ${int(s.pfand_back)} zurück`,
        `${openCups} offen · netto ${money(int(s.pfand_in_cents) - int(s.pfand_back_cents))}`),
    );

    if (!int(s.sales)) {
      $("#status").textContent = "Keine Verkäufe im gewählten Zeitraum.";
    }

    // Artikel: Balken + Tabelle
    const maxQty = Math.max(1, ...items.map((i) => int(i.qty)));
    const bars = document.createDocumentFragment();
    const tbody = document.createDocumentFragment();
    for (const it of items) {
      const line = el("div", "hbar");
      const fill = el("div", "hbar-fill");
      fill.style.width = `${(int(it.qty) / maxQty) * 100}%`;
      const label = el("span", "hbar-label", String(it.name ?? ""));
      line.append(fill, label, el("span", "hbar-value", String(int(it.qty))));
      bars.append(line);
      tbody.append(row([[it.name ?? "", ""], [int(it.qty), "num"], [money(it.cents), "num"]]));
    }
    $("#itemBars").replaceChildren(bars);
    $("#itemTable tbody").replaceChildren(tbody);

    // Stunden 0–23 (neue Daten: ganzer Tag)
    hourRows = new Map(hours.map((h) => [int(h.hour), h]));
    hourZoom.reset();
    renderHours();

    // Tage
    const dayFrag = document.createDocumentFragment();
    for (const dy of days) {
      const date = typeof dy.day === "string" && Core.validDate(dy.day) ? dateFmt.format(new Date(`${dy.day}T12:00:00`)) : "?";
      dayFrag.append(row([[date, ""], [int(dy.sales), "num"], [int(dy.qty), "num"], [money(dy.total_cents), "num"]]));
    }
    $("#dayTable tbody").replaceChildren(dayFrag);

    // Geräte
    const devFrag = document.createDocumentFragment();
    for (const dv of devices) {
      devFrag.append(row([[dv.device ?? "", ""], [int(dv.sales), "num"], [money(dv.total_cents), "num"]]));
    }
    $("#deviceTable tbody").replaceChildren(devFrag);

    // Events
    const evFrag = document.createDocumentFragment();
    for (const ev of events) {
      evFrag.append(row([[Core.reportEventLabel(ev), ""], [int(ev.sales), "num"], [money(ev.total_cents), "num"]]));
    }
    $("#eventTable tbody").replaceChildren(evFrag);
    reportEvents = Core.reportEventOptions(reportEvents, events);   // gemerkt, auch wenn später gefiltert
    renderEventFilter();

    $("#csvBtn").dataset.range = [params.p_from, params.p_to, params.p_event].filter(Boolean).join("_");
    tl.autoPick = true;   // nach neuem Laden: falls nichts gewählt, Topseller zeigen
    tlZoom.reset();
    renderTimeline();
  }

  /* ---------------- Zoom (Verlauf und Uhrzeit) ---------------- */

  /*
   * Macht ein Diagramm entlang der x-Achse zoombar. Gezoomt wird nur in den
   * schon geladenen Daten (keine neue Abfrage). Die Rechnung steckt in
   * Core.zoom*; hier nur Ereignisse:
   *  - Knöpfe + / − / Zurücksetzen, Tasten + - 0 ← →
   *  - Mausrad um den Zeiger (am Anschlag scrollt die Seite normal weiter)
   *  - Maus ziehen: ungezoomt Bereich aufziehen, gezoomt verschieben
   *  - Touch: zwei Finger zoomen, ein Finger verschiebt (nur gezoomt –
   *    sonst scrollt die Seite, siehe touch-action: pan-y im CSS)
   *  - Doppelklick / Doppeltipp: alles zeigen
   * draw() zeichnet neu und ruft dabei fit(n) mit der Anzahl der Intervalle;
   * plot() liefert die Zeichenfläche (Bildschirm-x von Index lo bis hi).
   */
  const ZOOM_STEP = 1.5;
  const TAP_SLOP = 8;          // px: weniger Bewegung = Tippen/Klick, kein Ziehen
  const DOUBLE_TAP_MS = 350;

  function zoomable(box, bar, { draw, plot, label }) {
    const z = { n: 0, view: Core.zoomFull(0) };
    const pointers = new Map();   // pointerId → { x, x0 }
    let gesture = null;
    let lastTap = 0;
    const button = (k) => bar.querySelector(`[data-zoom="${k}"]`);
    const span = () => z.view.hi - z.view.lo;
    const frac = (x) => {
      const p = plot();
      return p.width > 0 ? (x - p.left) / p.width : 0.5;
    };

    /** Nach dem Zeichnen: Anzahl Intervalle übernehmen, Knöpfe und Anzeige aktualisieren */
    let showAll = true;
    z.fit = (n) => {
      z.n = n;
      z.view = showAll ? Core.zoomFull(n) : Core.zoomClamp(z.view, n);
      showAll = false;
      const zoomed = Core.isZoomed(z.view, n);
      box.classList.toggle("is-zoomed", zoomed);
      box.dataset.lo = z.view.lo;
      box.dataset.hi = z.view.hi;
      button("in").disabled = span() <= 1;
      button("out").disabled = !zoomed;
      button("reset").disabled = !zoomed;
      bar.querySelector(".zoom-range").textContent = n > 1 ? label(z.view) : "";
      return z.view;
    };
    /** Neue Daten: wieder alles zeigen (zeichnet nicht selbst) */
    z.reset = () => { showAll = true; };

    const canZoom = () => z.n > 2;
    function set(view) {
      const next = Core.zoomClamp(view, z.n);
      if (next.lo === z.view.lo && next.hi === z.view.hi) return false;
      z.view = next;
      draw();
      return true;
    }
    const zoomIn = (anchor) => set(Core.zoomBy(z.view, z.n, ZOOM_STEP, anchor));
    const zoomOut = (anchor) => set(Core.zoomBy(z.view, z.n, 1 / ZOOM_STEP, anchor));
    const resetView = () => set(Core.zoomFull(z.n));
    const panBy = (buckets) => set(Core.zoomPan(z.view, z.n, buckets));

    bar.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-zoom]");
      if (!b) return;
      ({ in: zoomIn, out: zoomOut, reset: resetView })[b.dataset.zoom]?.();
    });

    box.addEventListener("keydown", (e) => {
      const step = Math.max(1, Math.round(span() / 4));
      const actions = { "+": zoomIn, "=": zoomIn, "-": zoomOut, "0": resetView,
        ArrowLeft: () => panBy(-step), ArrowRight: () => panBy(step) };
      if (!canZoom() || !Object.prototype.hasOwnProperty.call(actions, e.key)) return;
      actions[e.key]();
      e.preventDefault();
    });

    // Mausrad / Trackpad. Nur wenn sich etwas ändert, wird das Scrollen der Seite verhindert.
    box.addEventListener("wheel", (e) => {
      if (!canZoom()) return;
      const px = e.deltaMode === 1 ? 16 : 1;   // Zeilen → Pixel
      const changed = Math.abs(e.deltaX) > Math.abs(e.deltaY)
        ? panBy((e.deltaX * px / Math.max(1, plot().width)) * span())
        : set(Core.zoomBy(z.view, z.n, Math.exp(-e.deltaY * px * 0.0025), frac(e.clientX)));
      if (changed) e.preventDefault();
    }, { passive: false });

    box.addEventListener("dblclick", resetView);

    /* Zeiger (Maus, Finger, Stift) */
    /** Geste (neu) beginnen. Maus: ungezoomt oder mit Umschalt Bereich aufziehen, sonst verschieben */
    function begin(mouse, shift) {
      const xs = [...pointers.values()].map((p) => p.x);
      const view = z.view;
      if (xs.length >= 2) {
        gesture = { type: "pinch", view, dist: Math.max(1, Math.abs(xs[0] - xs[1])), anchor: frac((xs[0] + xs[1]) / 2) };
      } else if (Core.isZoomed(view, z.n) && !shift) {
        gesture = { type: "pan", view, x: xs[0] };
      } else if (mouse) {
        gesture = { type: "select", x: xs[0] };
      } else {
        gesture = null;   // ein Finger ohne Zoom: die Seite scrollt
      }
    }

    function selection(x0, x1) {
      let s = box.querySelector(".zoom-select");
      if (!s) box.append(s = el("div", "zoom-select"));
      const r = box.getBoundingClientRect();
      s.style.left = `${Math.min(x0, x1) - r.left}px`;
      s.style.width = `${Math.abs(x1 - x0)}px`;
    }

    box.addEventListener("pointerdown", (e) => {
      if (!canZoom() || (e.pointerType === "mouse" && e.button !== 0)) return;
      pointers.set(e.pointerId, { x: e.clientX, x0: e.clientX });
      try { box.setPointerCapture(e.pointerId); } catch { /* künstliche Ereignisse */ }
      begin(e.pointerType === "mouse", e.shiftKey);
    });

    box.addEventListener("pointermove", (e) => {
      const p = pointers.get(e.pointerId);
      if (!p || !gesture) return;
      p.x = e.clientX;
      if (gesture.type === "pinch" && pointers.size >= 2) {
        const [a, b] = [...pointers.values()].map((q) => q.x);
        const scale = Math.max(1, Math.abs(a - b)) / gesture.dist;
        if (Math.abs(Math.log(scale)) > 0.03) set(Core.zoomBy(gesture.view, z.n, scale, gesture.anchor));
      } else if (gesture.type === "pan") {
        const v = gesture.view;
        set(Core.zoomPan(v, z.n, -((p.x - gesture.x) / Math.max(1, plot().width)) * (v.hi - v.lo)));
      } else if (gesture.type === "select" && Math.abs(p.x - gesture.x) >= TAP_SLOP) {
        selection(gesture.x, p.x);
      }
    });

    function end(e) {
      const p = pointers.get(e.pointerId);
      if (!p) return;
      pointers.delete(e.pointerId);
      const g = gesture;
      const tap = Math.abs(e.clientX - p.x0) < TAP_SLOP;
      box.querySelector(".zoom-select")?.remove();
      if (e.type === "pointerup" && g && g.type === "select" && !tap) {
        set(Core.zoomSelect(z.view, z.n, frac(g.x), frac(e.clientX)));
      }
      if (e.type === "pointerup" && e.pointerType !== "mouse" && tap && !pointers.size && g?.type !== "pinch") {
        if (e.timeStamp - lastTap < DOUBLE_TAP_MS) { resetView(); lastTap = 0; } else lastTap = e.timeStamp;
      }
      if (pointers.size) begin(false, false);   // z. B. ein Finger von zweien gehoben → weiter verschieben
      else gesture = null;
    }
    box.addEventListener("pointerup", end);
    box.addEventListener("pointercancel", end);

    return z;
  }

  /* ---------------- Uhrzeit (Balken je Stunde) ---------------- */

  let hourRows = new Map();
  const hourBox = $("#hourChart");
  const hourZoom = zoomable(hourBox, $("#hourZoom"), {
    draw: renderHours,
    // Mitte des ersten bis Mitte des letzten sichtbaren Balkens
    plot: () => {
      const r = hourBox.getBoundingClientRect();
      const w = r.width / (hourZoom.view.hi - hourZoom.view.lo + 1);
      return { left: r.left + w / 2, width: r.width - w };
    },
    label: (v) => `${v.lo}–${v.hi + 1} Uhr`,
  });

  function renderHours() {
    const { lo, hi } = hourZoom.fit(24);
    const qty = (h) => (hourRows.has(h) ? int(hourRows.get(h).qty) : 0);
    let maxH = 1;
    for (let h = lo; h <= hi; h++) maxH = Math.max(maxH, qty(h));
    const frag = document.createDocumentFragment();
    for (let h = lo; h <= hi; h++) {
      const v = qty(h);
      const col = el("div", "vbar");
      col.title = `${h}–${h + 1} Uhr: ${v} Artikel, ${money(hourRows.get(h)?.cents)}`;
      const fill = el("div", "vbar-fill");
      fill.style.height = `${(v / maxH) * 100}%`;
      col.append(el("span", "vbar-value", v ? String(v) : ""), fill, el("span", "vbar-label", String(h)));
      frag.append(col);
    }
    hourBox.style.gridTemplateColumns = `repeat(${hi - lo + 1}, 1fr)`;
    hourBox.classList.toggle("dense", hi - lo + 1 > 12);   // Handy: dann nur jede 2. Beschriftung
    hourBox.replaceChildren(frag);
  }

  /* ---------------- Verlauf (Liniendiagramm) ---------------- */

  const SVG = "http://www.w3.org/2000/svg";
  const COLORS = ["#c0392b", "#2e86de", "#27ae60", "#f39c12", "#8e44ad", "#16a085", "#d35400", "#e84393", "#7f8c8d", "#2c3e50"];
  const TOTAL = "__total";
  const tl = { selected: new Set(), metric: "qty", cumulative: false, autoPick: true, buckets: [], geom: null };
  const TL_MARGIN = Object.freeze({ l: 44, r: 12, t: 12, b: 34 });

  function svg(tag, attrs, text) {
    const n = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs || {})) n.setAttribute(k, String(v));
    if (text != null) n.textContent = String(text);
    return n;
  }

  function niceMax(v) {
    if (v <= 0) return 1;
    const p = 10 ** Math.floor(Math.log10(v));
    return [1, 2, 2.5, 5, 10].map((f) => f * p).find((x) => x >= v);
  }

  function xLabel(key, minutes, singleDay) {
    const [d, t] = key.split("T");
    const [, mo, dd] = d.split("-");
    if (minutes === 1440) return `${dd}.${mo}.`;
    return singleDay ? t : `${dd}.${mo}. ${t}`;
  }

  function renderTimeline() {
    if (!lastData || !lastParams) return;
    const items = Array.isArray(lastData.items) ? lastData.items : [];
    const rows = Array.isArray(lastData.timeline) ? lastData.timeline : [];

    // Auswahl: nur existierende Artikel; anfangs der meistverkaufte
    const ids = new Set(items.map((i) => String(i.item_id)));
    for (const id of [...tl.selected]) if (id !== TOTAL && !ids.has(id)) tl.selected.delete(id);
    if (tl.autoPick && !tl.selected.size && items.length) tl.selected.add(String(items[0].item_id));
    tl.autoPick = false;

    const colorOf = new Map([[TOTAL, "#9b8a84"]]);
    items.forEach((it, i) => colorOf.set(String(it.item_id), COLORS[i % COLORS.length]));

    // Chips
    const chips = document.createDocumentFragment();
    for (const [id, name] of [[TOTAL, "Alle zusammen"], ...items.map((i) => [String(i.item_id), String(i.name ?? "")])]) {
      const b = el("button", "chip");
      b.type = "button";
      b.dataset.item = id;
      b.setAttribute("aria-pressed", String(tl.selected.has(id)));
      const sw = el("span", "swatch");
      if (tl.selected.has(id)) sw.style.background = colorOf.get(id);
      b.append(sw, el("span", null, name));
      chips.append(b);
    }
    $("#tlItems").replaceChildren(chips);

    // Daten je Intervall
    const buckets = Core.timelineBuckets(lastParams);
    const index = new Map(buckets.map((b, i) => [b, i]));
    const series = [];
    const names = new Map(items.map((i) => [String(i.item_id), String(i.name ?? "")]));
    for (const id of tl.selected) {
      const values = new Array(buckets.length).fill(0);
      for (const r of rows) {
        const i = index.get(String(r.t ?? "").slice(0, 16));
        if (i === undefined || (id !== TOTAL && String(r.item_id) !== id)) continue;
        values[i] += tl.metric === "cents" ? int(r.cents) / 100 : int(r.qty);
      }
      if (tl.cumulative) for (let i = 1; i < values.length; i++) values[i] += values[i - 1];
      series.push({ id, name: id === TOTAL ? "Alle zusammen" : names.get(id), color: colorOf.get(id), values });
    }

    const box = $("#tlChart");
    tl.buckets = buckets;
    if (!series.length || !buckets.length) {
      tlZoom.fit(0);
      box.replaceChildren(el("p", "tl-empty", items.length ? "Artikel auswählen" : "Keine Verkäufe im Zeitraum"));
      return;
    }

    // Zeichnen: nur der sichtbare (gezoomte) Bereich lo…hi, y-Achse passend dazu
    const { lo, hi } = tlZoom.fit(buckets.length);
    const visible = series.map((s) => ({ ...s, values: s.values.slice(lo, hi + 1) }));
    const W = Math.max(280, Math.round(box.clientWidth || 600));
    const H = W < 500 ? 220 : 280;
    const m = TL_MARGIN;
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    tl.geom = { W, iw };
    const max = niceMax(Math.max(0, ...visible.flatMap((s) => s.values)));
    const x = (i) => m.l + (hi === lo ? iw / 2 : ((i - lo) / (hi - lo)) * iw);
    const y = (v) => m.t + ih - (v / max) * ih;
    const fmtY = (v) => (tl.metric === "cents" ? money(Math.round(v * 100)).replace(",00", "") : String(Math.round(v * 10) / 10));
    const minutes = lastParams.p_bucket_minutes;

    const root = svg("svg", { viewBox: `0 0 ${W} ${H}`, role: "img",
      "aria-label": `Verlauf ${tl.metric === "cents" ? "Umsatz" : "Stück"}` });
    for (let k = 0; k <= 4; k++) {
      const v = (max / 4) * k;
      root.append(svg("line", { class: k ? "grid" : "axis", x1: m.l, x2: W - m.r, y1: y(v), y2: y(v) }));
      root.append(svg("text", { x: m.l - 6, y: y(v) + 4, "text-anchor": "end" }, fmtY(v)));
    }
    const singleDay = lastParams.p_from === lastParams.p_to;
    const ticks = Core.zoomTicks({ lo, hi }, W < 500 ? 4 : 7);
    ticks.forEach((i, k) => {
      let anchor = "middle";
      if (k === 0) anchor = "start";
      else if (k === ticks.length - 1) anchor = "end";
      root.append(svg("text", { x: x(i), y: H - 10, "text-anchor": anchor }, xLabel(buckets[i], minutes, singleDay)));
    });
    for (const s of visible) {
      const pts = s.values.map((v, k) => `${x(lo + k).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
      root.append(svg("polyline", { class: "line", points: pts, stroke: s.color, "data-item": s.id }));
      if (s.values.length > 120) continue;
      s.values.forEach((v, k) => {
        if (!v && !tl.cumulative) return;
        const c = svg("circle", { cx: x(lo + k), cy: y(v), r: 3.5, fill: s.color });
        c.append(svg("title", null, `${s.name} · ${xLabel(buckets[lo + k], minutes, false)}: ${fmtY(v)}`));
        root.append(c);
      });
    }
    box.replaceChildren(root);
  }

  const tlBox = $("#tlChart");
  const tlZoom = zoomable(tlBox, $("#tlZoom"), {
    draw: renderTimeline,
    // Zeichenfläche des SVG in Bildschirm-Pixeln (viewBox ist skaliert)
    plot: () => {
      const svgEl = tlBox.querySelector("svg");
      const r = (svgEl || tlBox).getBoundingClientRect();
      if (!svgEl || !tl.geom) return { left: r.left, width: r.width };
      const s = r.width / tl.geom.W;
      return { left: r.left + TL_MARGIN.l * s, width: tl.geom.iw * s };
    },
    label: (v) => {
      const single = lastParams.p_from === lastParams.p_to;
      const f = (i) => xLabel(tl.buckets[i], lastParams.p_bucket_minutes, single);
      return `${f(v.lo)} – ${f(v.hi)}`;
    },
  });

  $("#tlItems").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-item]");
    if (!b) return;
    const id = b.dataset.item;
    if (tl.selected.has(id)) tl.selected.delete(id);
    else tl.selected.add(id);
    renderTimeline();
  });
  $("#tlMetric").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-metric]");
    if (!b || (b.dataset.metric !== "qty" && b.dataset.metric !== "cents")) return;
    tl.metric = b.dataset.metric;
    for (const x of $("#tlMetric").querySelectorAll("button")) x.setAttribute("aria-pressed", String(x === b));
    renderTimeline();
  });
  $("#tlCumulative").addEventListener("change", (e) => { tl.cumulative = e.target.checked; renderTimeline(); });
  $("#tlBucket").addEventListener("change", () => load());
  let resizeTimer;
  window.addEventListener("resize", () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(renderTimeline, 150); });

  /* ---------------- CSV ---------------- */

  $("#csvBtn").addEventListener("click", () => {
    if (!lastData) return;
    const items = Array.isArray(lastData.items) ? lastData.items : [];
    const lines = [["Artikel", "ID", "Stück", "Umsatz (EUR)"].map(Core.csvField).join(";")];
    for (const it of items) {
      lines.push([it.name, it.item_id, int(it.qty), (int(it.cents) / 100).toFixed(2).replace(".", ",")]
        .map(Core.csvField).join(";"));
    }
    const blob = new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = el("a");
    a.href = URL.createObjectURL(blob);
    a.download = `auswertung_${(($("#csvBtn").dataset.range) || "export").replace(/[^a-z0-9_-]/g, "")}.csv`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });

  /* ---------------- Events ---------------- */

  $("#loginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = $("#loginForm button[type=submit]");
    btn.disabled = true;
    $("#loginError").hidden = true;
    try {
      await login($("#email").value, $("#password").value);
      $("#password").value = "";
      showReport();
      load();
    } catch (err) {
      showLogin(err.message);
    } finally {
      btn.disabled = false;
    }
  });

  $("#filterForm").addEventListener("submit", (e) => {
    e.preventDefault();
    load();
  });

  $("#logoutBtn").addEventListener("click", logout);

  // Dark Mode (gleiche Einstellung wie die Kasse)
  const themeBtn = $("#themeToggle");
  const applyTheme = (t) => {
    document.documentElement.dataset.theme = t;
    themeBtn.textContent = t === "dark" ? "☀" : "☾";
  };
  themeBtn.addEventListener("click", () => {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    try { localStorage.setItem(THEME_KEY, next); } catch { /* egal */ }
    applyTheme(next);
  });
  applyTheme(document.documentElement.dataset.theme === "dark" ? "dark" : "light");

  /* ---------------- Start ---------------- */

  setRange(0, 0);
  if (LOGIN_DOMAIN) {
    const input = $("#email");
    $("#emailLabel").textContent = "Benutzername";
    input.type = "text";
    input.maxLength = 64;
    input.placeholder = "z. B. admin";
    input.addEventListener("input", () => {
      const clean = Core.sanitizeUsername(input.value);
      if (clean !== input.value) input.value = clean;
    });
  }
  if (Core.previewName(C)) {
    document.body.prepend(el("div", "preview-banner", `VORSCHAU · ${Core.previewName(C)} · Testdaten`));
    document.documentElement.classList.add("is-preview");
  }
  if (!BASE || !KEY) {
    $("#loginForm").hidden = true;
    $("#notConfigured").hidden = false;
  } else if (session) {
    showReport();
    load();
  } else {
    adoptKasseSession().then((ok) => {
      if (ok) { showReport(); load(); } else showLogin();
    });
  }
})();
