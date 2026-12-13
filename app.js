(() => {
  "use strict";

  const { CONFIG } = window;
  const Core = window.KasseCore;
  const Sync = window.KasseSync;

  const PREFIX = Core.storagePrefix(CONFIG);
  const PREVIEW = Core.previewName(CONFIG);
  const LOGIN_DOMAIN = Core.loginDomain(CONFIG);
  const PRICE_KEY = `${PREFIX}:prices:v1`;
  const UNLOCK_KEY = `${PREFIX}:unlocked`;
  const THEME_KEY = "jfw-kasse:theme"; // Dark Mode gilt überall gleich
  const CHECK_KEY = `${PREFIX}:checklist`; // Abhaken an/aus (nur dieses Gerät)
  const EVENT_KEY = `${PREFIX}:event`; // gewähltes Event (nur dieses Gerät)
  const PFAND_ID = "__pfand";
  const RETURN_ID = "__return";
  const MENU_REFRESH_MS = 5 * 60 * 1000;

  const $ = (sel) => document.querySelector(sel);
  const fmt = new Intl.NumberFormat("de-DE", { style: "currency", currency: CONFIG.currency || "EUR" });
  const money = (cents) => fmt.format(cents / 100);
  const timeFmt = new Intl.DateTimeFormat("de-DE", { hour: "2-digit", minute: "2-digit" });
  const buzz = () => navigator.vibrate && navigator.vibrate(12);

  // Alle Texte werden ausschließlich über textContent gesetzt – nie innerHTML.
  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  const storage = {
    get(key, store = localStorage) {
      try { return JSON.parse(store.getItem(key)); } catch { return null; }
    },
    set(key, value, store = localStorage) {
      try { store.setItem(key, JSON.stringify(value)); } catch { /* privater Modus o. Ä. */ }
    },
    remove(key, store = localStorage) {
      try { store.removeItem(key); } catch { /* ignorieren */ }
    },
  };

  /* ---------------- Speisekarte ---------------- */

  let menu = [];
  let items = new Map();
  let basePfand = 100;

  function setMenu(newMenu, pfandCents) {
    // Ein Event darf (noch) leer sein, die alte Preisliste nicht
    const valid = Array.isArray(newMenu) && !newMenu.length && currentEvent ? [] : Core.validateMenu(newMenu);
    if (!valid) return false;
    menu = valid;
    items = new Map();
    for (const cat of menu) {
      for (const it of cat.items) items.set(it.id, { ...it, base: Core.toCents(it.price) });
    }
    if (pfandCents != null) basePfand = pfandCents;
    // Artikel, die es nicht mehr gibt, aus dem Warenkorb nehmen
    for (const id of [...state.cart.keys()]) if (!items.has(id)) state.cart.delete(id);
    for (const id of [...state.ready.keys()]) if (!state.cart.has(id)) state.ready.delete(id);
    return true;
  }

  // Lokale Notfall-Preise (nur dieses Gerät)
  function loadOverrides() {
    const raw = storage.get(PRICE_KEY);
    const out = {};
    if (raw && typeof raw === "object") {
      for (const [k, v] of Object.entries(raw)) {
        if ((k === PFAND_ID || Core.LIMITS.idPattern.test(k)) && Number.isInteger(v) && v >= 0 && v <= Core.LIMITS.priceMaxCents) {
          out[k] = v;
        }
      }
    }
    return out;
  }
  let overrides = loadOverrides();
  const has = (obj, k) => Object.prototype.hasOwnProperty.call(obj, k);

  const priceOf = (id) => (has(overrides, id) ? overrides[id] : items.get(id).base);
  const pfandPrice = () => (has(overrides, PFAND_ID) ? overrides[PFAND_ID] : basePfand);
  const activeOverrides = () => Object.keys(overrides).filter((k) => k === PFAND_ID || items.has(k));

  // ready: Map(id → Anzahl schon fertig) – nur Anzeige, wird nicht gespeichert
  const state = { cart: new Map(), returns: 0, given: 0, ready: new Map() };
  let editMode = false;
  let adminMode = false;   // Editor für Admins (Artikel, Events, Anordnung)
  let checkMode = storage.get(CHECK_KEY) === true;

  const totals = () => Core.computeTotals(state.cart, state.returns, items, priceOf, pfandPrice());

  /* ---------------- Menü ---------------- */

  function tile(id, { name, note, price, sub, extraClass, qty }) {
    const btn = el("button", `tile${extraClass ? " " + extraClass : ""}`);
    btn.type = "button";
    btn.dataset.id = id;
    const top = el("div");
    top.append(el("div", "name", name));
    if (note) top.append(el("div", "note", note));
    const bottom = el("div");
    bottom.append(el("div", "price", price));
    if (sub) bottom.append(el("div", "pfand-hint", sub));
    btn.append(top, bottom);
    if (qty) btn.append(el("span", "badge", String(qty)));
    return btn;
  }

  function renderMenu() {
    const root = $("#menu");
    root.classList.toggle("editing", editMode);
    $("#adminBanner").hidden = !adminMode;
    if (adminMode) return renderEditor(root);
    const frag = document.createDocumentFragment();
    const beside = new Map(currentCategories().map((c) => [c.category, c.beside]));
    const newlines = catalog && currentEvent ? Core.newlinesOf(catalog, currentEvent.id) : new Set();
    let row = null;

    for (const cat of menu) {
      const sec = el("section", "cat");
      sec.dataset.category = cat.category;
      if (!row || !beside.get(cat.category)) frag.append(row = el("div", "cat-row"));
      row.append(sec);
      sec.append(el("h2", null, cat.category));
      const grid = el("div", "grid");
      for (const { id } of cat.items) {
        const it = items.get(id);
        grid.append(tile(id, {
          name: it.name,
          note: it.note,
          price: money(priceOf(id)),
          sub: it.pfand ? `+ ${money(it.pfand * pfandPrice())} Pfand` : null,
          extraClass: [has(overrides, id) ? "changed" : "", newlines.has(id) ? "newline" : ""].join(" ").trim(),
          qty: state.cart.get(id),
        }));
      }
      sec.append(grid);
    }

    const sec = el("section", "cat");
    sec.append(el("h2", null, "Pfand"));
    const grid = el("div", "grid");
    grid.append(tile(RETURN_ID, {
      name: "Rückgabe",
      note: "Becher / Glas zurück",
      price: `− ${money(pfandPrice())}`,
      extraClass: `return${has(overrides, PFAND_ID) ? " changed" : ""}`,
      qty: state.returns,
    }));
    sec.append(grid);
    frag.append(row = el("div", "cat-row"));
    row.append(sec);

    root.replaceChildren(frag);
    $("#overrideBanner").hidden = activeOverrides().length === 0;
    $("#editBanner").hidden = !editMode;
  }

  /* ---------------- Warenkorb ---------------- */

  function stepper(id, qty) {
    const wrap = el("div", "stepper");
    const dec = el("button", null, "−");
    dec.type = "button"; dec.dataset.act = "dec"; dec.dataset.id = id;
    dec.setAttribute("aria-label", "weniger");
    const inc = el("button", null, "+");
    inc.type = "button"; inc.dataset.act = "inc"; inc.dataset.id = id;
    inc.setAttribute("aria-label", "mehr");
    wrap.append(dec, el("output", null, String(qty)), inc);
    return wrap;
  }

  function line({ name, sub, qtyNode, sum, className, checkId }) {
    const li = el("li", className);
    const n = el(checkId ? "button" : "span", "l-name", name);
    if (checkId) {
      n.type = "button";
      n.dataset.check = checkId;
    }
    if (sub) n.append(el("span", "l-sub", sub));
    li.append(n, qtyNode || el("span"), el("span", "l-sum", sum));
    return li;
  }

  function renderCart() {
    const t = totals();
    const frag = document.createDocumentFragment();

    let open = 0;
    for (const [id, qty] of state.cart) {
      const it = items.get(id);
      const ready = Math.min(qty, state.ready.get(id) || 0);
      open += qty - ready;
      let sub = `je ${money(priceOf(id))}`;
      if (checkMode && ready) sub += ready >= qty ? " · fertig" : ` · ${ready}/${qty} fertig`;
      const li = line({
        name: it.name,
        sub,
        qtyNode: stepper(id, qty),
        sum: money(priceOf(id) * qty),
        className: checkMode ? `check${ready >= qty ? " done" : ready ? " partial" : ""}` : null,
        checkId: checkMode ? id : null,
      });
      if (checkMode) {
        li.firstChild.setAttribute("aria-pressed", String(ready >= qty));
        li.firstChild.setAttribute("aria-label", `${it.name}: ${ready} von ${qty} fertig – antippen zum Abhaken`);
      }
      frag.append(li);
    }
    if (checkMode && state.cart.size) {
      const hint = el("li", `check-hint${open ? "" : " all"}`,
        open ? `Noch offen: ${open} · Name antippen zum Abhaken` : "Alles fertig ✓");
      frag.prepend(hint);
    }
    if (t.cups) {
      frag.append(line({
        name: "Pfand", sub: `${t.cups} × ${money(pfandPrice())}`, sum: money(t.pfand), className: "pfand",
      }));
    }
    if (state.returns) {
      frag.append(line({
        name: "Pfand-Rückgabe",
        sub: `je ${money(pfandPrice())}`,
        qtyNode: stepper(RETURN_ID, state.returns),
        sum: `− ${money(t.refund)}`,
        className: "ret",
      }));
    }
    if (!frag.childNodes.length) frag.append(el("li", "empty", "Artikel antippen, um sie hinzuzufügen"));
    $("#cartLines").replaceChildren(frag);

    const payout = t.total < 0;
    $(".total-row").classList.toggle("payout", payout);
    $("#totalLabel").textContent = payout ? "Auszahlen" : "Zu zahlen";
    $("#total").textContent = money(Math.abs(t.total));

    $("#payBlock").hidden = t.total <= 0;
    // Feld nur überschreiben, wenn gerade nicht darin getippt wird
    const givenInput = $("#givenInput");
    if (document.activeElement !== givenInput) givenInput.value = Core.centsToInput(state.given);
    const changeRow = $(".pay-head.change");
    if (!state.given) {
      $("#changeLabel").textContent = "Rückgeld";
      $("#change").textContent = "–";
      changeRow.classList.remove("missing");
    } else if (state.given < t.total) {
      $("#changeLabel").textContent = "Fehlt noch";
      $("#change").textContent = money(t.total - state.given);
      changeRow.classList.add("missing");
    } else {
      $("#changeLabel").textContent = "Rückgeld";
      $("#change").textContent = money(state.given - t.total);
      changeRow.classList.remove("missing");
    }

    $("#mobileCount").textContent = `${t.count} Artikel${state.returns ? ` · ${state.returns} zurück` : ""}`;
    $("#mobileTotal").textContent = (payout ? "− " : "") + money(Math.abs(t.total));
  }

  function render() {
    renderMenu();
    renderCart();
  }

  function changeQty(id, delta) {
    if (id === RETURN_ID) {
      state.returns = Math.min(Core.LIMITS.returnsMax, Math.max(0, state.returns + delta));
    } else if (items.has(id)) {
      const next = Math.min(Core.LIMITS.qtyMax, (state.cart.get(id) || 0) + delta);
      if (next > 0) state.cart.set(id, next);
      else state.cart.delete(id);
      const ready = state.ready.get(id) || 0;
      if (ready > next) {
        if (next > 0) state.ready.set(id, next);
        else state.ready.delete(id);
      }
    }
    buzz();
    render();
  }

  // Pro Tippen eins mehr fertig; nach "alles fertig" wieder auf 0
  function toggleReady(id) {
    const qty = state.cart.get(id);
    if (!qty) return;
    const next = (state.ready.get(id) || 0) + 1;
    if (next > qty) state.ready.delete(id);
    else state.ready.set(id, next);
    buzz();
    renderCart();
  }

  function clearSale() {
    state.cart.clear();
    state.ready.clear();
    state.returns = 0;
    state.given = 0;
    render();
  }

  function finishSale() {
    if (state.cart.size || state.returns) {
      const sale = Core.buildSale({
        cart: state.cart,
        returns: state.returns,
        itemsById: items,
        priceOf,
        pfandCents: pfandPrice(),
        device: Sync.device().name,
        eventId: currentEvent && currentEvent.id,
      });
      Sync.record(sale);
    }
    clearSale();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  /* ---------------- Preise bearbeiten ---------------- */

  const priceDlg = $("#priceDialog");
  let editingId = null;

  function openPriceDialog(id) {
    if (id !== RETURN_ID && !items.has(id)) return;
    editingId = id === RETURN_ID ? PFAND_ID : id;
    const isPfand = editingId === PFAND_ID;
    const base = isPfand ? basePfand : items.get(id).base;
    const current = isPfand ? pfandPrice() : priceOf(id);
    $("#priceName").textContent = isPfand ? "Pfand pro Becher/Glas" : items.get(id).name;
    $("#priceBase").textContent = money(base);
    $("#priceInput").value = (current / 100).toFixed(2).replace(".", ",");
    $("#priceError").hidden = true;
    priceDlg.showModal();
    $("#priceInput").select();
  }

  // Nur Ziffern und ein Komma zulassen – schon beim Tippen
  $("#priceInput").addEventListener("input", (e) => {
    const clean = Core.sanitizeDecimal(e.target.value);
    if (clean !== e.target.value) e.target.value = clean;
  });

  $("#priceForm").addEventListener("submit", (e) => {
    const action = e.submitter ? e.submitter.value : "save";
    if (action === "cancel") return;
    if (action === "reset") {
      delete overrides[editingId];
    } else {
      const cents = Core.parseEuro($("#priceInput").value);
      if (cents == null) {
        e.preventDefault();
        $("#priceError").hidden = false;
        return;
      }
      const base = editingId === PFAND_ID ? basePfand : items.get(editingId).base;
      if (cents === base) delete overrides[editingId];
      else overrides[editingId] = cents;
    }
    storage.set(PRICE_KEY, overrides);
    render();
  });

  /* ---------------- Bedienung ---------------- */

  $("#menu").addEventListener("click", (e) => {
    if (adminMode) return editorClick(e);
    const t = e.target.closest(".tile");
    if (!t) return;
    if (editMode) openPriceDialog(t.dataset.id);
    else changeQty(t.dataset.id, +1);
  });

  $("#cartLines").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-act]");
    if (b) { changeQty(b.dataset.id, b.dataset.act === "inc" ? 1 : -1); return; }
    const c = e.target.closest("button[data-check]");
    if (c && checkMode) toggleReady(c.dataset.check);
  });

  function applyCheckMode() {
    $("#checkToggle").setAttribute("aria-pressed", String(checkMode));
    $("#cart").classList.toggle("checking", checkMode);
  }

  $("#checkToggle").addEventListener("click", () => {
    checkMode = !checkMode;
    if (!checkMode) state.ready.clear();
    storage.set(CHECK_KEY, checkMode);
    applyCheckMode();
    renderCart();
  });
  applyCheckMode();

  function renderCashButtons() {
    const frag = document.createDocumentFragment();
    for (const eur of CONFIG.cashButtons || []) {
      const cents = Core.toCents(eur);
      if (!Number.isInteger(cents) || cents <= 0) continue;
      const label = Number.isInteger(eur) ? `${eur} €` : money(cents);
      const b = el("button", null, `+${label}`);
      b.type = "button";
      b.dataset.cash = String(cents);
      frag.append(b);
    }
    const exact = el("button", "exact", "Passend");
    exact.type = "button"; exact.dataset.cash = "exact";
    const clear = el("button", null, "C");
    clear.type = "button"; clear.dataset.cash = "clear";
    clear.setAttribute("aria-label", "Gegeben zurücksetzen");
    frag.append(exact, clear);
    $("#cashButtons").replaceChildren(frag);
  }

  $("#cashButtons").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-cash]");
    if (!b) return;
    const v = b.dataset.cash;
    if (v === "clear") state.given = 0;
    else if (v === "exact") state.given = Math.max(0, totals().total);
    else state.given = Math.min(10000000, state.given + Number(v));
    buzz();
    renderCart();
  });

  // Gegebenen Betrag direkt eintippen: nur Ziffern + ein Komma
  const givenInput = $("#givenInput");
  givenInput.addEventListener("input", () => {
    const clean = Core.sanitizeDecimal(givenInput.value);
    if (clean !== givenInput.value) givenInput.value = clean;
    const cents = Core.parseGiven(clean);
    state.given = cents == null ? 0 : cents;
    renderCart();
  });
  givenInput.addEventListener("focus", () => givenInput.select());
  givenInput.addEventListener("blur", () => { givenInput.value = Core.centsToInput(state.given); });
  givenInput.addEventListener("keydown", (e) => { if (e.key === "Enter") givenInput.blur(); });

  $("#done").addEventListener("click", finishSale);

  $("#editToggle").addEventListener("click", () => {
    editMode = !editMode;
    $("#editToggle").setAttribute("aria-pressed", String(editMode));
    $("#editToggle .long").textContent = editMode ? "Fertig" : "Preise ändern";
    $("#editToggle .short").textContent = editMode ? "Fertig" : "Preise";
    renderMenu();
  });

  $("#resetPrices").addEventListener("click", () => {
    if (!confirm("Alle geänderten Preise auf Standard zurücksetzen?")) return;
    overrides = {};
    storage.remove(PRICE_KEY);
    render();
  });

  $("#mobileBar").addEventListener("click", () => {
    $("#cart").scrollIntoView({ behavior: "smooth", block: "start" });
  });

  /* ---------------- Synchronisierung ---------------- */

  const syncDlg = $("#syncDialog");

  function renderSync(s) {
    const btn = $("#syncBtn");
    btn.hidden = !s.enabled;
    const admin = s.enabled && s.loggedIn && s.role === "admin";
    $("#reportTab").hidden = !admin;
    $("#adminToggle").hidden = !admin;
    if (!admin && adminMode) setAdminMode(false);
    if (adminMode) showAdminError(s.lastError);
    if (!s.enabled) return;
    const open = s.pending + s.adminPending;   // Verkäufe + Admin-Änderungen
    let cls = "ok", label = "Alles gesendet";
    if (!s.loggedIn && autoFailed) { cls = "err"; label = "Automatische Anmeldung fehlgeschlagen – Passwort von „kasse“ in Supabase prüfen"; }
    else if (!s.loggedIn) { cls = "warn"; label = "Gerät nicht angemeldet"; }
    else if (s.syncing) { cls = "busy"; label = "Sende …"; }
    else if (open && s.lastError) { cls = "err"; label = s.lastError; }
    else if (open) { cls = "warn"; label = "Warte auf Senden"; }
    btn.dataset.state = cls;
    btn.setAttribute("aria-label", `Synchronisierung: ${label}`);
    $("#syncCount").textContent = open ? String(open) : "";

    $("#syncState").textContent = label;
    $("#syncPending").textContent = String(open);
    $("#syncLast").textContent = s.lastSync ? timeFmt.format(s.lastSync) + " Uhr" : "–";
    $("#syncMenu").textContent = s.menuFetchedAt
      ? `aus Supabase, Stand ${timeFmt.format(s.menuFetchedAt)} Uhr`
      : "lokale Liste (items.js)";
    const shown = s.email && LOGIN_DOMAIN && s.email.endsWith(`@${LOGIN_DOMAIN}`)
      ? s.email.slice(0, -LOGIN_DOMAIN.length - 1) : s.email;
    $("#syncUser").textContent = s.loggedIn ? (shown || "ja") : "nein";
    $("#loginBlock").hidden = s.loggedIn;
    $("#loginBtn").hidden = s.loggedIn;
    $("#logoutBtn").hidden = !s.loggedIn;
    $("#syncNowBtn").hidden = !s.loggedIn;
  }

  function showSyncError(msg) {
    const e = $("#syncError");
    e.textContent = msg || "";
    e.hidden = !msg;
  }

  // Mit Login-Domain: Benutzername statt E-Mail
  if (LOGIN_DOMAIN) {
    const input = $("#loginEmail");
    $("#loginEmailLabel").textContent = "Benutzername";
    input.type = "text";
    input.maxLength = 64;
    input.placeholder = "z. B. kasse";
    input.addEventListener("input", () => {
      const clean = Core.sanitizeUsername(input.value);
      if (clean !== input.value) input.value = clean;
    });
  }

  $("#syncBtn").addEventListener("click", () => {
    showSyncError(Sync.status().lastError);
    $("#deviceName").value = Sync.device().name;
    $("#loginPassword").value = "";
    syncDlg.showModal();
  });

  $("#syncForm").addEventListener("submit", async (e) => {
    const action = e.submitter ? e.submitter.value : "close";
    const name = $("#deviceName").value;
    if (name !== Sync.device().name && !Sync.setDeviceName(name)) {
      e.preventDefault();
      showSyncError("Gerätename: 1–40 Zeichen");
      return;
    }
    if (action === "logout") {
      const st = Sync.status();
      if ((st.pending || st.adminPending) && !confirm("Es gibt noch nicht gesendete Verkäufe oder Änderungen. Trotzdem abmelden? (Sie bleiben gespeichert)")) {
        e.preventDefault();
      } else {
        Sync.logout();
      }
    } else if (action === "sync") {
      e.preventDefault();
      showSyncError("");
      await Sync.flush();
      showSyncError(Sync.status().lastError);
    } else if (action === "login") {
      e.preventDefault();
      const btn = $("#loginBtn");
      btn.disabled = true;
      showSyncError("");
      try {
        const email = Core.loginEmail($("#loginEmail").value, LOGIN_DOMAIN);
        if (!email) throw new Error(LOGIN_DOMAIN ? "Benutzername: nur a–z, 0–9, . - _" : "Bitte gültige E-Mail eingeben");
        await Sync.login(email, $("#loginPassword").value);
        $("#loginPassword").value = "";
        refreshMenu();
        syncDlg.close();
      } catch (err) {
        showSyncError(err.message);
      } finally {
        btn.disabled = false;
      }
    }
  });

  /* ---------------- Automatische Anmeldung ---------------- */
  // Nach der PIN-Eingabe meldet sich die Kasse selbst als „kasse“ an.
  // Das Passwort bleibt nur im Arbeitsspeicher, bis die Anmeldung geklappt hat.

  const KASSE_EMAIL = (() => {
    const u = typeof CONFIG.kasseUser === "string" ? CONFIG.kasseUser.trim() : "";
    if (!u) return null;
    if (u.includes("@")) return Core.loginEmail(u, "");
    return LOGIN_DOMAIN ? Core.loginEmail(u, LOGIN_DOMAIN) : null;
  })();
  let autoSecret = null;
  let autoFailed = false;
  let autoRunning = false;

  async function tryAutoLogin() {
    if (!Sync.enabled || !KASSE_EMAIL || !autoSecret || autoRunning || Sync.status().loggedIn) return;
    if (navigator.onLine === false) return;
    autoRunning = true;
    try {
      await Sync.login(KASSE_EMAIL, autoSecret);
      autoSecret = null;
      autoFailed = false;
      refreshMenu();
    } catch (err) {
      if (/falsch/.test(err.message)) {   // falsches Passwort: nicht ständig wiederholen
        autoSecret = null;
        autoFailed = true;
      }
    } finally {
      autoRunning = false;
      renderSync(Sync.status());
    }
  }

  async function refreshMenu() {
    const data = await Sync.fetchMenu();
    if (!data || !applyData(data)) return;
    render();
    if (pickDlg.open) renderPickList();   // Admin-Katalog kam gerade erst an
  }

  /* ---------------- Events ---------------- */
  // Mehrere Events können gleichzeitig aktiv sein; jedes Gerät wählt eins.
  // Ohne Events (ältere Datenbank) gilt die bisherige Preisliste.

  let catalog = null;
  let currentEvent = null;

  function showTitle(title, subtitle) {
    $("#title").textContent = title || "";
    $("#subtitle").textContent = subtitle || "";
  }

  const eventChoices = () => (catalog ? Core.activeEvents(catalog) : []);

  /** Daten aus Supabase/Speicher übernehmen. false = nichts Brauchbares dabei */
  function applyData(data) {
    catalog = data.catalog || null;   // auch ohne aktive Events (für den Editor)
    const events = eventChoices();
    if (!events.length) {
      currentEvent = null;
      showTitle(CONFIG.title, CONFIG.subtitle);
      return setMenu(data.menu, data.pfandCents);
    }
    if (data.pfandCents != null) basePfand = data.pfandCents;
    const saved = storage.get(EVENT_KEY);
    const ev = events.find((e) => e.id === saved) || (events.length === 1 ? events[0] : null);
    selectEvent(ev);
    if (!ev) askEvent();
    return true;
  }

  function selectEvent(ev) {
    currentEvent = ev;
    if (!ev) { showTitle("Event wählen", ""); setMenu([], null); return; }
    storage.set(EVENT_KEY, ev.id);
    showTitle(ev.name, ev.subtitle);
    setMenu(Core.menuForEvent(catalog, ev.id) || [], null);
  }

  const eventDlg = $("#eventDialog");

  /** Auswahl zeigen – erst wenn die Kasse entsperrt ist (sonst verdeckt sie die PIN) */
  function askEvent() {
    if ($("#app").hidden || eventDlg.open) return;
    renderEventLists();
    eventDlg.showModal();
  }

  function eventButton(ev, attr, extra) {
    const b = el("button", "btn");
    b.type = "button";
    b.dataset[attr] = ev.id;
    b.append(el("strong", null, ev.name));
    const sub = [ev.subtitle, extra].filter(Boolean).join(" · ");
    if (sub) b.append(el("small", null, sub));
    return b;
  }

  function renderEventLists() {
    $("#eventList").replaceChildren(...eventChoices().map((ev) => eventButton(ev, "event")));
    $("#eventAdmin").hidden = !isAdmin();
    if (!isAdmin()) return;
    const all = catalog ? catalog.events : [];
    $("#eventAdminList").replaceChildren(...all.map((ev) => eventButton(ev, "editEvent", `✎ bearbeiten${ev.active ? "" : " · inaktiv"}`)));
  }

  $("#eventList").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-event]");
    const ev = b && eventChoices().find((x) => x.id === b.dataset.event);
    if (!ev) return;
    eventDlg.close();
    clearSale();
    selectEvent(ev);
    render();
  });

  // Ohne gewähltes Event lässt sich die Auswahl nicht wegklicken
  eventDlg.addEventListener("cancel", (e) => { if (!currentEvent && eventChoices().length) e.preventDefault(); });

  // Admin darf immer öffnen – auch bei nur einem Event, um ein neues anzulegen
  $("#brand").addEventListener("click", () => { if (eventChoices().length > 1 || (isAdmin() && catalog)) askEvent(); });

  /* ---------------- Editor (nur Admin) ----------------
   * Jede Änderung wird zu einer Admin-Änderung (Core.adminOp), sofort lokal
   * angewendet und über KasseSync gesendet – auch offline.
   */

  const isAdmin = () => {
    const s = Sync.status();
    return s.enabled && s.loggedIn && s.role === "admin";
  };
  const itemDlg = $("#itemDialog");
  let editItem = null;   // { id, isNew }

  function setAdminMode(on) {
    adminMode = on;
    if (on && editMode) $("#editToggle").click();   // nicht beides gleichzeitig
    $("#adminToggle").setAttribute("aria-pressed", String(on));   // Handy: ✎ bleibt, gedrückt = hell
    // Im Editor nicht gebraucht – so bleibt auf dem Handy Platz für den Eventnamen
    $("#checkToggle").hidden = $("#editToggle").hidden = on;
    $("#adminToggle .long").textContent = on ? "Fertig" : "Bearbeiten";
    if (on) refreshMenu();   // als Admin: auch Ausgeblendetes laden
    renderMenu();
  }

  $("#adminToggle").addEventListener("click", () => setAdminMode(!adminMode));

  const catalogItem = (id) => catalog && catalog.items.find((i) => i.id === id);
  const currentLayout = () => (catalog && currentEvent ? Core.layoutOf(catalog, currentEvent.id) : []);
  // Kategorien nebeneinander (Tablet) des aktuellen Events
  const currentCategories = () => (catalog && currentEvent ? Core.categoriesOf(catalog, currentEvent.id) : []);

  function moveButton(label, attrs, aria) {
    const b = el("button", "move", label);
    b.type = "button";
    Object.assign(b.dataset, attrs);
    b.setAttribute("aria-label", aria);
    return b;
  }

  function editorTile(entry, first) {
    const it = catalogItem(entry.item_id);
    const wrap = el("div", `tile-wrap${it.active ? "" : " hidden-item"}${entry.newline ? " newline" : ""}`);
    wrap.dataset.item = it.id;
    const t = tile(it.id, {
      name: it.name,
      note: it.active ? it.note : "ausgeblendet",
      price: money(it.price_cents),
      sub: it.pfand ? `${it.pfand} × Pfand` : null,
    });
    const moves = el("div", "moves");
    const grip = moveButton("⠿", { dragItem: it.id }, `${it.name} ziehen`);
    grip.classList.add("grip");
    moves.append(grip,
      moveButton("◀", { move: "-1", id: it.id }, `${it.name} nach vorne`),
      moveButton("▶", { move: "1", id: it.id }, `${it.name} nach hinten`));
    if (!first) moves.append(moveButton("↵", { newline: it.id }, `${it.name} in neue Zeile (untereinander)`));
    wrap.append(t, moves);
    return wrap;
  }

  function editorHeading(category, first) {
    const h = el("h2");
    const grip = moveButton("⠿", { drag: category }, `Kategorie ${category} ziehen`);
    grip.classList.add("grip");
    h.append(grip, el("span", "cat-name", category));
    if (!first) h.append(moveButton("⇆", { beside: category }, `Kategorie ${category} neben die vorherige`));
    h.append(
      moveButton("▲", { catMove: "-1", cat: category }, `Kategorie ${category} nach oben`),
      moveButton("▼", { catMove: "1", cat: category }, `Kategorie ${category} nach unten`));
    return h;
  }

  function renderEditor(root) {
    const frag = document.createDocumentFragment();
    if (!catalog) frag.append(el("p", "muted", "Die Datenbank kennt noch keine Events – bitte supabase/schema.sql in Supabase ausführen."));
    else if (!currentEvent) frag.append(el("p", "muted", "Kein Event gewählt – über „Events“ eins wählen oder anlegen."));
    const layout = currentLayout().filter((l) => catalogItem(l.item_id));
    const groups = groupLayout(layout);
    Core.categoryRows(layout, currentCategories()).forEach((cats, r) => {
      const row = el("div", "cat-row");
      cats.forEach((category, i) => {
        const sec = el("section", "cat");
        sec.dataset.category = category;
        const grid = el("div", "grid");
        groups.get(category).forEach((entry, k) => grid.append(editorTile(entry, k === 0)));
        sec.append(editorHeading(category, r === 0 && i === 0), grid);
        row.append(sec);
      });
      frag.append(row);
    });
    root.replaceChildren(frag);
    $("#newItemBtn").hidden = $("#pickItemBtn").hidden = !currentEvent;
    $("#eventsBtn").hidden = !catalog;   // ältere Datenbank: nichts zu bearbeiten
    $("#overrideBanner").hidden = true;
    $("#editBanner").hidden = true;
  }

  function groupLayout(layout) {
    const cats = new Map();
    for (const l of layout) {
      if (!cats.has(l.category)) cats.set(l.category, []);
      cats.get(l.category).push(l);
    }
    return cats;
  }

  function editorClick(e) {
    const m = e.target.closest("button[data-move]");
    if (m) return moveTile(m.dataset.id, Number(m.dataset.move));
    const c = e.target.closest("button[data-cat-move]");
    if (c) return changeLayout(Core.moveCategory(currentLayout(), c.dataset.cat, Number(c.dataset.catMove)));
    const n = e.target.closest("button[data-newline]");
    if (n) return changeLayout(Core.toggleNewline(currentLayout(), n.dataset.newline));
    const b = e.target.closest("button[data-beside]");
    if (b) return changeLayout(currentLayout(), Core.toggleBeside(currentLayout(), currentCategories(), b.dataset.beside));
    const t = e.target.closest(".tile");
    if (t) openItemDialog(t.dataset.id);
  }

  /** Kachel innerhalb ihrer Kategorie um delta Plätze verschieben */
  function moveTile(id, delta) {
    const layout = currentLayout();
    const entry = layout.find((l) => l.item_id === id);
    if (!entry) return;
    const index = layout.filter((l) => l.category === entry.category).indexOf(entry) + delta;
    if (index >= 0) changeLayout(Core.moveItem(layout, id, entry.category, index));
  }

  /** Nur speichern, wenn sich wirklich etwas geändert hat (Kacheln oder Kategorien) */
  function changeLayout(layout, categories = currentCategories()) {
    const next = JSON.stringify([layout, Core.categoriesFor(layout, categories)]);
    if (next !== JSON.stringify([currentLayout(), currentCategories()])) saveLayout(layout, categories);
  }

  /* --- Kategorien ziehen (Griff ⠿): links/rechts = in die Zeile, oben/unten = eigene Zeile --- */

  let dragging = null;

  /**
   * Ziel unter dem Finger/Zeiger: Kategorie (beim Ziehen einer Kategorie) oder
   * Kachel (beim Ziehen einer Kachel), samt Bereich links/rechts/oben/unten.
   */
  function dropTarget(x, y) {
    const hit = document.elementFromPoint(x, y);
    const sel = dragging.kind === "item" ? "#menu .tile-wrap[data-item]" : "#menu section.cat[data-category]";
    const sec = hit && hit.closest(sel);
    if (!sec) return null;
    const r = sec.getBoundingClientRect();
    const fx = (x - r.left) / r.width;
    const where = fx < 0.25 ? "left" : fx > 0.75 ? "right" : y - r.top < r.height / 2 ? "above" : "below";
    return { sec, id: sec.dataset.item || sec.dataset.category, where };
  }

  /** Markierungen entfernen – über die aktuelle Ansicht, sie kann inzwischen neu gezeichnet sein */
  function clearDragMarks() {
    for (const s of document.querySelectorAll("#menu .drop, #menu .dragging")) {
      s.classList.remove("drop", "left", "right", "above", "below", "dragging");
    }
  }

  function markDrop(target) {
    for (const s of document.querySelectorAll("#menu .drop")) s.classList.remove("drop", "left", "right", "above", "below");
    if (target && target.id !== dragging.id) target.sec.classList.add("drop", target.where);
  }

  function dragStart(e) {
    const grip = e.target.closest("button[data-drag], button[data-drag-item]");
    if (!grip || !adminMode) return;
    e.preventDefault();
    grip.setPointerCapture(e.pointerId);
    const item = grip.dataset.dragItem;
    dragging = item ? { kind: "item", id: item } : { kind: "category", id: grip.dataset.drag };
    grip.closest(item ? ".tile-wrap" : "section.cat").classList.add("dragging");
  }

  function dragMove(e) {
    if (dragging) markDrop(dropTarget(e.clientX, e.clientY));
  }

  function dragEnd(e) {
    if (!dragging) return;
    const target = e.type === "pointerup" ? dropTarget(e.clientX, e.clientY) : null;
    clearDragMarks();
    const { kind, id } = dragging;
    dragging = null;
    if (!target || target.id === id) return;
    if (kind === "item") return changeLayout(Core.placeItem(currentLayout(), id, target.id, target.where));
    const r = Core.placeCategory(currentLayout(), currentCategories(), id, target.id, target.where);
    changeLayout(r.layout, r.categories);
  }

  $("#menu").addEventListener("pointerdown", dragStart);
  $("#menu").addEventListener("pointermove", dragMove);
  $("#menu").addEventListener("pointerup", dragEnd);
  $("#menu").addEventListener("pointercancel", dragEnd);

  /* --- Artikel-Dialog --- */

  function fillCategories(selected) {
    const cats = [...groupLayout(currentLayout()).keys()];
    const opts = cats.map((c) => { const o = el("option", null, c); o.value = c; return o; });
    const add = el("option", null, "+ Neue Kategorie …");
    add.value = "";
    $("#itemCategory").replaceChildren(...opts, add);
    $("#itemCategory").value = cats.includes(selected) ? selected : cats.length ? cats[0] : "";
    $("#itemNewCat").value = "";
    toggleNewCategory();
  }

  function toggleNewCategory() {
    $("#itemNewCatField").hidden = $("#itemCategory").value !== "";
  }

  function openItemDialog(id) {
    const it = id ? catalogItem(id) : null;
    if (id && !it) return;
    const entry = it && currentLayout().find((l) => l.item_id === it.id);
    editItem = { id: it ? it.id : null };
    $("#itemTitle").textContent = it ? it.name : "Neuer Artikel";
    $("#itemName").value = it ? it.name : "";
    $("#itemNote").value = it && it.note ? it.note : "";
    $("#itemPrice").value = it ? (it.price_cents / 100).toFixed(2).replace(".", ",") : "";
    $("#itemPfand").value = String(it ? it.pfand : 0);
    $("#itemActive").checked = it ? it.active : true;
    fillCategories(entry && entry.category);
    $("#itemRemove").hidden = !entry;
    $("#itemError").hidden = true;
    itemDlg.showModal();
  }

  $("#itemCategory").addEventListener("change", toggleNewCategory);
  $("#newItemBtn").addEventListener("click", () => openItemDialog(null));

  /* --- Vorhandenen Artikel ins Event holen --- */

  const pickDlg = $("#pickDialog");

  function renderPickList() {
    const inEvent = new Set(currentLayout().map((l) => l.item_id));
    const list = catalog.items
      .filter((it) => !inEvent.has(it.id))
      .sort((a, b) => a.name.localeCompare(b.name, "de"))
      .map((it) => {
        const b = el("button", "btn");
        b.type = "button";
        b.dataset.pick = it.id;
        b.append(el("strong", null, it.name), el("small", null, `${money(it.price_cents)}${it.active ? "" : " · ausgeblendet"}`));
        return b;
      });
    if (!list.length) list.push(el("p", "muted", "Alle Artikel sind schon in diesem Event."));
    $("#pickList").replaceChildren(...list);
  }

  $("#pickItemBtn").addEventListener("click", () => {
    renderPickList();
    pickDlg.showModal();
  });

  $("#pickList").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-pick]");
    if (!b) return;
    pickDlg.close();
    openItemDialog(b.dataset.pick);
  });
  $("#itemPrice").addEventListener("input", (e) => {
    const clean = Core.sanitizeDecimal(e.target.value);
    if (clean !== e.target.value) e.target.value = clean;
  });
  $("#itemPfand").addEventListener("input", (e) => {
    const clean = Core.sanitizeDigits(e.target.value, 2);
    if (clean !== e.target.value) e.target.value = clean;
  });

  /** Eingaben prüfen → { item, category } oder { error } */
  function readItemForm() {
    const L = Core.LIMITS;
    const name = Core.cleanText($("#itemName").value, L.nameMax);
    if (!name) return { error: `Name: 1–${L.nameMax} Zeichen` };
    const note = Core.cleanText($("#itemNote").value, L.noteMax, { allowEmpty: true });
    if (note == null) return { error: `Hinweis: höchstens ${L.noteMax} Zeichen` };
    const price = Core.parseEuro($("#itemPrice").value);
    if (price == null) return { error: "Preis: gültigen Betrag eingeben, z. B. 2,50" };
    const pfandText = $("#itemPfand").value.trim();
    const pfand = /^\d{1,2}$/.test(pfandText) ? Number(pfandText) : NaN;
    if (!(pfand >= 0 && pfand <= L.pfandPerItemMax)) return { error: `Pfand: 0–${L.pfandPerItemMax} Stück` };
    const picked = $("#itemCategory").value;
    const category = Core.cleanText(picked || $("#itemNewCat").value, L.categoryMax);
    if (!category) return { error: `Kategorie: 1–${L.categoryMax} Zeichen` };
    const id = editItem.id || Core.slugify(name, catalog.items.map((i) => i.id));
    const item = { id, name, note: note || null, price_cents: price, pfand, active: $("#itemActive").checked };
    return { item, category };
  }

  const ITEM_FIELDS = ["name", "note", "price_cents", "pfand", "active"];
  const itemChanged = (old, item) => !old || ITEM_FIELDS.some((k) => old[k] !== item[k]);

  function saveItem() {
    const { item, category, error } = readItemForm();
    if (error) return error;
    if (itemChanged(catalogItem(item.id), item)) commit("item", { item });
    const layout = currentLayout();
    const entry = layout.find((l) => l.item_id === item.id);
    if (!entry) changeLayout(Core.addToLayout(layout, item.id, category));
    else if (entry.category !== category) changeLayout(Core.moveItem(layout, item.id, category, Infinity));
    return null;
  }

  $("#itemForm").addEventListener("submit", (e) => {
    const action = e.submitter ? e.submitter.value : "save";
    if (action === "cancel") return;
    const error = action === "remove" ? removeItem() : saveItem();
    if (error) {
      e.preventDefault();
      $("#itemError").textContent = error;
      $("#itemError").hidden = false;
    }
  });

  function removeItem() {
    changeLayout(Core.removeFromLayout(currentLayout(), editItem.id));
    return null;
  }

  /* --- Events verwalten --- */

  const eventEditDlg = $("#eventEditDialog");
  let editEventId = null;   // null = neues Event

  $("#eventsBtn").addEventListener("click", askEvent);
  $("#newEventBtn").addEventListener("click", () => openEventEdit(null));
  $("#eventAdminList").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-edit-event]");
    if (b) openEventEdit(b.dataset.editEvent);
  });

  function openEventEdit(id) {
    const ev = id && catalog ? catalog.events.find((x) => x.id === id) : null;
    if (id && !ev) return;
    editEventId = ev ? ev.id : null;
    $("#eventEditTitle").textContent = ev ? "Event bearbeiten" : "Neues Event";
    $("#eventName").value = ev ? ev.name : "";
    $("#eventSubtitle").value = ev && ev.subtitle ? ev.subtitle : "";
    $("#eventActive").checked = ev ? ev.active : true;
    $("#eventCopyField").hidden = Boolean(ev);
    $("#eventCopy").checked = !ev;
    $("#eventCopyLabel").textContent = currentEvent
      ? `Anordnung von „${currentEvent.name}“ übernehmen`
      : "Bisherige Preisliste als Anordnung übernehmen";
    $("#eventError").hidden = true;
    eventEditDlg.showModal();
  }

  /** Eingaben prüfen → { event } oder { error } */
  function readEventForm() {
    const L = Core.LIMITS;
    const name = Core.cleanText($("#eventName").value, L.nameMax);
    if (!name) return { error: `Name: 1–${L.nameMax} Zeichen` };
    const subtitle = Core.cleanText($("#eventSubtitle").value, L.subtitleMax, { allowEmpty: true });
    if (subtitle == null) return { error: `Untertitel: höchstens ${L.subtitleMax} Zeichen` };
    const id = editEventId || Core.slugify(name, catalog ? catalog.events.map((e) => e.id) : []);
    return { event: { id, name, subtitle: subtitle || null, active: $("#eventActive").checked } };
  }

  /** Anordnung, die ein neues Event übernimmt: aktuelles Event oder bisherige Preisliste */
  function layoutToCopy() {
    if (currentEvent) return currentLayout();
    const known = new Set(catalog.items.map((i) => i.id));
    return menu.flatMap((cat) => cat.items.map((it) => ({ id: it.id, category: cat.category })))
      .filter((x) => known.has(x.id))
      .reduce((layout, x) => Core.addToLayout(layout, x.id, x.category), []);
  }

  function saveEvent() {
    const { event, error } = readEventForm();
    if (error) return error;
    if (editEventId) {
      const old = catalog.events.find((e) => e.id === editEventId);
      if (["name", "subtitle", "active"].some((k) => old[k] !== event[k])) commit("event", { event });
      renderEventLists();
      return null;
    }
    const layout = $("#eventCopy").checked ? layoutToCopy() : [];
    if (event.active) {           // Gerät wechselt gleich aufs neue Event
      storage.set(EVENT_KEY, event.id);
      clearSale();
      eventDlg.close();
    }
    commit("event", { event });
    if (layout.length) commit("layout", { event_id: event.id, layout });
    renderEventLists();
    return null;
  }

  $("#eventEditForm").addEventListener("submit", (e) => {
    if ((e.submitter ? e.submitter.value : "save") === "cancel") return;
    const error = saveEvent();
    if (error) {
      e.preventDefault();
      $("#eventError").textContent = error;
      $("#eventError").hidden = false;
    }
  });

  /* --- Änderungen anwenden und senden --- */

  // Streng steigende Zeitstempel: zwei schnelle Änderungen dürfen sich nicht gleichen
  let lastOpAt = 0;
  function opTime() {
    lastOpAt = Math.max(Date.now(), lastOpAt + 1);
    return new Date(lastOpAt);
  }

  function commit(type, payload) {
    const data = Sync.adminChange(Core.adminOp(type, payload, opTime()));
    if (!data) {
      showAdminError("Änderung ungültig – nicht gespeichert");
      return false;
    }
    applyData(data);
    render();
    return true;
  }

  // Kategorien nebeneinander immer mitspeichern – sonst setzt jede Kachel-Bewegung sie zurück
  const saveLayout = (layout, categories = currentCategories()) =>
    commit("layout", { event_id: currentEvent.id, layout, categories: Core.categoriesFor(layout, categories) });

  function showAdminError(msg) {
    $("#adminError").textContent = msg || "";
    $("#adminError").hidden = !msg;
  }

  /* ---------------- Passwort ---------------- */
  // Reine Client-Sperre (statische Seite): hält Unbefugte vom Bedienen ab.
  // Die Datenbank ist separat über Supabase-Login + Row Level Security geschützt.

  let pin = "";
  const PW = CONFIG.password || {};
  const pwReady = /^[0-9a-f]{32}$/.test(PW.salt || "") && /^[0-9a-f]{64}$/.test(PW.hash || "") &&
    Number.isInteger(PW.iterations) && PW.iterations >= 10000;

  const hexToBytes = (hex) => new Uint8Array(hex.match(/../g).map((h) => parseInt(h, 16)));

  async function pbkdf2(text) {
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(text), "PBKDF2", false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits(
      { name: "PBKDF2", salt: hexToBytes(PW.salt), iterations: PW.iterations, hash: "SHA-256" }, key, 256);
    return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }

  // Vergleich ohne frühen Abbruch
  function sameHex(a, b) {
    if (a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return diff === 0;
  }

  function renderPin() {
    $("#pinDots").replaceChildren(...[...pin].map(() => el("span")));
  }

  let checking = false;
  async function tryUnlock() {
    if (!pin || !pwReady || checking) return;
    checking = true;
    const entered = pin;
    let ok = false;
    try { ok = sameHex(await pbkdf2(entered), PW.hash); } catch { ok = false; }
    checking = false;
    pin = "";
    if (ok) {
      storage.set(UNLOCK_KEY, PW.hash, sessionStorage);
      showApp();
      autoSecret = entered;
      tryAutoLogin();
    } else {
      const dots = $("#pinDots");
      dots.classList.remove("shake");
      void dots.offsetWidth;
      dots.classList.add("shake");
      if (navigator.vibrate) navigator.vibrate([60, 40, 60]);
      renderPin();
    }
  }

  function pinKey(k) {
    if (k === "clear") pin = "";
    else if (k === "ok") return void tryUnlock();
    else if (/^\d$/.test(k) && pin.length < 12) pin += k;
    buzz();
    renderPin();
  }

  $("#pinPad").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-k]");
    if (b) pinKey(b.dataset.k);
  });

  document.addEventListener("keydown", (e) => {
    if ($("#lock").hidden) return;
    if (/^\d$/.test(e.key)) pinKey(e.key);
    else if (e.key === "Enter") pinKey("ok");
    else if (e.key === "Backspace") { pin = pin.slice(0, -1); renderPin(); }
    else if (e.key === "Escape") pinKey("clear");
  });

  function showApp() {
    $("#lock").hidden = true;
    $("#app").hidden = false;
    requestWakeLock();
    if (eventChoices().length && !currentEvent) askEvent();
  }

  $("#lockBtn").addEventListener("click", () => {
    storage.remove(UNLOCK_KEY, sessionStorage);
    autoSecret = null;
    clearSale();
    $("#app").hidden = true;
    $("#lock").hidden = false;
    renderPin();
  });

  /* ---------------- Dark Mode ---------------- */
  // Bewusst defensiv: Ein Fehler hier darf niemals die Kasse blockieren.

  const root = document.documentElement;
  const themeBtn = $("#themeToggle");
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  const darkQuery = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;

  function savedTheme() {
    try {
      const t = localStorage.getItem(THEME_KEY);
      return t === "light" || t === "dark" ? t : null;
    } catch { return null; }
  }

  function applyTheme(theme) {
    root.dataset.theme = theme;
    if (metaTheme) metaTheme.content = theme === "dark" ? "#2a1b18" : "#3a2420";
    if (themeBtn) themeBtn.textContent = theme === "dark" ? "☀" : "☾";
  }

  if (themeBtn) {
    themeBtn.addEventListener("click", () => {
      const next = root.dataset.theme === "dark" ? "light" : "dark";
      try { localStorage.setItem(THEME_KEY, next); } catch { /* ignorieren */ }
      applyTheme(next);
    });
  }
  if (darkQuery) {
    const onSystemChange = (e) => { if (!savedTheme()) applyTheme(e.matches ? "dark" : "light"); };
    if (darkQuery.addEventListener) darkQuery.addEventListener("change", onSystemChange);
    else if (darkQuery.addListener) darkQuery.addListener(onSystemChange);
  }
  applyTheme(savedTheme() || (darkQuery && darkQuery.matches ? "dark" : "light"));

  /* ---------------- Bildschirm wach halten ---------------- */

  let wakeLock = null;
  async function requestWakeLock() {
    try {
      if ("wakeLock" in navigator && !wakeLock) {
        wakeLock = await navigator.wakeLock.request("screen");
        wakeLock.addEventListener("release", () => { wakeLock = null; });
      }
    } catch { /* nicht unterstützt oder abgelehnt */ }
  }
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && !$("#app").hidden) requestWakeLock();
  });

  /* ---------------- Start ---------------- */

  if (PREVIEW) {
    // Unübersehbar markieren, damit niemand am Markt die Testversion benutzt
    const bar = el("div", "preview-banner", `VORSCHAU · ${PREVIEW} · Testdaten`);
    bar.setAttribute("role", "status");
    document.body.prepend(bar);
    root.classList.add("is-preview");
    document.title = `[VORSCHAU ${PREVIEW}] ${document.title}`;
  }

  // 1. Sofort starten: zuletzt geladene Preisliste, sonst items.js
  const cached = Sync.cachedMenu();
  if (!(cached && applyData(cached))) {
    showTitle(CONFIG.title, CONFIG.subtitle);
    setMenu(window.MENU, Core.toCents(CONFIG.pfand));
  }
  if (cached && cached.pfandCents == null) basePfand = Core.toCents(CONFIG.pfand);

  renderCashButtons();
  render();
  Sync.subscribe(renderSync);

  // 2. Im Hintergrund aktualisieren (nur wenn Supabase eingerichtet)
  if (Sync.enabled) {
    refreshMenu();
    Sync.flush();
    if (Sync.status().loggedIn) Sync.fetchRole();
    setInterval(refreshMenu, MENU_REFRESH_MS);
    setInterval(tryAutoLogin, 60000);
    window.addEventListener("online", () => { refreshMenu(); tryAutoLogin(); });
  }

  if (!pwReady) {
    // Ohne eingerichtetes Passwort bleibt die Kasse gesperrt
    $("#lock .muted").textContent = "Kein Passwort eingerichtet (GitHub-Secret KASSE_PASSWORD fehlt)";
    $("#pinPad").hidden = true;
  } else if (storage.get(UNLOCK_KEY, sessionStorage) === PW.hash) {
    showApp();
  } else {
    renderPin();
  }

  // Nur in sicheren Kontexten (HTTPS bzw. localhost) – dort erlauben Browser Service Worker
  if ("serviceWorker" in navigator && window.isSecureContext) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }
})();
