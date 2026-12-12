(() => {
  "use strict";

  const { CONFIG, MENU } = window;
  const PRICE_KEY = "jfw-kasse:prices:v1";
  const UNLOCK_KEY = "jfw-kasse:unlocked";
  const PFAND_ID = "__pfand";
  const RETURN_ID = "__return";

  const $ = (sel) => document.querySelector(sel);
  const toCents = (eur) => Math.round(Number(eur) * 100);
  const fmt = new Intl.NumberFormat("de-DE", { style: "currency", currency: CONFIG.currency || "EUR" });
  const money = (cents) => fmt.format(cents / 100);
  const buzz = () => navigator.vibrate && navigator.vibrate(12);

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  /* ---------------- Daten ---------------- */

  const items = new Map();
  for (const cat of MENU) {
    for (const it of cat.items) {
      if (items.has(it.id)) console.warn(`Doppelte Artikel-ID: "${it.id}"`);
      items.set(it.id, { ...it, base: toCents(it.price), pfand: it.pfand || 0 });
    }
  }
  const basePfand = toCents(CONFIG.pfand);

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

  // Preis-Overrides (nur auf diesem Gerät, im Browser gespeichert)
  let overrides = storage.get(PRICE_KEY) || {};
  for (const id of Object.keys(overrides)) {
    if (id !== PFAND_ID && !items.has(id)) delete overrides[id]; // entfernte Artikel aufräumen
  }

  const priceOf = (id) => overrides[id] ?? items.get(id).base;
  const pfandPrice = () => overrides[PFAND_ID] ?? basePfand;
  const isOverridden = (id) => Object.prototype.hasOwnProperty.call(overrides, id);

  const state = { cart: new Map(), returns: 0, given: 0 };
  let editMode = false;

  /* ---------------- Berechnung ---------------- */

  function totals() {
    let goods = 0, cups = 0, count = 0;
    for (const [id, qty] of state.cart) {
      const it = items.get(id);
      goods += priceOf(id) * qty;
      cups += it.pfand * qty;
      count += qty;
    }
    const pfand = cups * pfandPrice();
    const refund = state.returns * pfandPrice();
    return { goods, cups, count, pfand, refund, total: goods + pfand - refund };
  }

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
    const menu = $("#menu");
    menu.classList.toggle("editing", editMode);
    const frag = document.createDocumentFragment();

    for (const cat of MENU) {
      const sec = el("section", "cat");
      sec.append(el("h2", null, cat.category));
      const grid = el("div", "grid");
      for (const { id } of cat.items) {
        const it = items.get(id);
        grid.append(tile(id, {
          name: it.name,
          note: it.note,
          price: money(priceOf(id)),
          sub: it.pfand ? `+ ${money(it.pfand * pfandPrice())} Pfand` : null,
          extraClass: isOverridden(id) ? "changed" : "",
          qty: state.cart.get(id),
        }));
      }
      sec.append(grid);
      frag.append(sec);
    }

    const sec = el("section", "cat");
    sec.append(el("h2", null, "Pfand"));
    const grid = el("div", "grid");
    grid.append(tile(RETURN_ID, {
      name: "Rückgabe",
      note: "Becher / Glas zurück",
      price: `− ${money(pfandPrice())}`,
      extraClass: `return${isOverridden(PFAND_ID) ? " changed" : ""}`,
      qty: state.returns,
    }));
    sec.append(grid);
    frag.append(sec);

    menu.replaceChildren(frag);
    $("#overrideBanner").hidden = Object.keys(overrides).length === 0;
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

  function line({ name, sub, qtyNode, sum, className }) {
    const li = el("li", className);
    const n = el("span", "l-name", name);
    if (sub) n.append(el("span", "l-sub", sub));
    li.append(n, qtyNode || el("span"), el("span", "l-sum", sum));
    return li;
  }

  function renderCart() {
    const t = totals();
    const list = $("#cartLines");
    const frag = document.createDocumentFragment();

    for (const [id, qty] of state.cart) {
      const it = items.get(id);
      frag.append(line({
        name: it.name,
        sub: `je ${money(priceOf(id))}`,
        qtyNode: stepper(id, qty),
        sum: money(priceOf(id) * qty),
      }));
    }
    if (t.cups) {
      frag.append(line({
        name: "Pfand",
        sub: `${t.cups} × ${money(pfandPrice())}`,
        sum: money(t.pfand),
        className: "pfand",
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
    if (!frag.childNodes.length) {
      frag.append(el("li", "empty", "Artikel antippen, um sie hinzuzufügen"));
    }
    list.replaceChildren(frag);

    // Summe
    const payout = t.total < 0;
    $(".total-row").classList.toggle("payout", payout);
    $("#totalLabel").textContent = payout ? "Auszahlen" : "Zu zahlen";
    $("#total").textContent = money(Math.abs(t.total));

    // Bezahlung / Rückgeld
    $("#payBlock").hidden = t.total <= 0;
    $("#given").textContent = state.given ? money(state.given) : "–";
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

    // Mobile-Leiste
    $("#mobileCount").textContent = `${t.count} Artikel${state.returns ? ` · ${state.returns} zurück` : ""}`;
    $("#mobileTotal").textContent = (payout ? "− " : "") + money(Math.abs(t.total));
  }

  function render() {
    renderMenu();
    renderCart();
  }

  function changeQty(id, delta) {
    if (id === RETURN_ID) {
      state.returns = Math.max(0, state.returns + delta);
    } else {
      const next = (state.cart.get(id) || 0) + delta;
      if (next > 0) state.cart.set(id, next);
      else state.cart.delete(id);
    }
    buzz();
    render();
  }

  function resetSale() {
    state.cart.clear();
    state.returns = 0;
    state.given = 0;
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  /* ---------------- Preise bearbeiten ---------------- */

  const dlg = $("#priceDialog");
  let editingId = null;

  function openPriceDialog(id) {
    editingId = id === RETURN_ID ? PFAND_ID : id;
    const isPfand = editingId === PFAND_ID;
    const base = isPfand ? basePfand : items.get(id).base;
    const current = isPfand ? pfandPrice() : priceOf(id);
    $("#priceName").textContent = isPfand ? "Pfand pro Becher/Glas" : items.get(id).name;
    $("#priceBase").textContent = money(base);
    $("#priceInput").value = (current / 100).toFixed(2).replace(".", ",");
    $("#priceError").hidden = true;
    dlg.showModal();
    $("#priceInput").select();
  }

  function parseEuro(str) {
    const s = String(str).trim().replace(/\s|€/g, "").replace(",", ".");
    if (!/^\d{1,4}(\.\d{1,2})?$/.test(s)) return null;
    return toCents(s);
  }

  $("#priceForm").addEventListener("submit", (e) => {
    const action = e.submitter ? e.submitter.value : "save";
    if (action === "cancel") return;
    if (action === "reset") {
      delete overrides[editingId];
    } else {
      const cents = parseEuro($("#priceInput").value);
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

  /* ---------------- Events ---------------- */

  $("#menu").addEventListener("click", (e) => {
    const t = e.target.closest(".tile");
    if (!t) return;
    if (editMode) openPriceDialog(t.dataset.id);
    else changeQty(t.dataset.id, +1);
  });

  $("#cartLines").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-act]");
    if (b) changeQty(b.dataset.id, b.dataset.act === "inc" ? 1 : -1);
  });

  function renderCashButtons() {
    const wrap = $("#cashButtons");
    const frag = document.createDocumentFragment();
    for (const eur of CONFIG.cashButtons) {
      const label = Number.isInteger(eur) ? `${eur} €` : money(toCents(eur));
      const b = el("button", null, `+${label}`);
      b.type = "button";
      b.dataset.cash = String(toCents(eur));
      frag.append(b);
    }
    const exact = el("button", "exact", "Passend");
    exact.type = "button"; exact.dataset.cash = "exact";
    const clear = el("button", null, "C");
    clear.type = "button"; clear.dataset.cash = "clear";
    clear.setAttribute("aria-label", "Gegeben zurücksetzen");
    frag.append(exact, clear);
    wrap.replaceChildren(frag);
  }

  $("#cashButtons").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-cash]");
    if (!b) return;
    const v = b.dataset.cash;
    if (v === "clear") state.given = 0;
    else if (v === "exact") state.given = Math.max(0, totals().total);
    else state.given += Number(v);
    buzz();
    renderCart();
  });

  $("#done").addEventListener("click", resetSale);

  $("#editToggle").addEventListener("click", () => {
    editMode = !editMode;
    $("#editToggle").setAttribute("aria-pressed", String(editMode));
    $("#editToggle").textContent = editMode ? "Fertig" : "Preise ändern";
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

  /* ---------------- Passwort ---------------- */
  // Hinweis: reine Client-Sperre (statische Seite). Hält Unbefugte vom
  // Bedienen ab, ist aber kein Schutz für geheime Daten.

  let pin = "";

  async function sha256(text) {
    const data = new TextEncoder().encode(text);
    const hash = await crypto.subtle.digest("SHA-256", data);
    return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }

  function renderPin() {
    $("#pinDots").replaceChildren(...[...pin].map(() => el("span")));
  }

  async function tryUnlock() {
    if (!pin) return;
    const ok = (await sha256(pin)) === CONFIG.passwordHash;
    pin = "";
    if (ok) {
      storage.set(UNLOCK_KEY, CONFIG.passwordHash, sessionStorage);
      showApp();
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
    else if (pin.length < 12) pin += k;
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
  }

  function lock() {
    storage.remove(UNLOCK_KEY, sessionStorage);
    resetSale();
    $("#app").hidden = true;
    $("#lock").hidden = false;
    renderPin();
  }

  $("#lockBtn").addEventListener("click", lock);

  /* ---------------- Dark Mode ---------------- */
  // Bewusst defensiv: Ein Fehler hier darf niemals die Kasse blockieren.

  const THEME_KEY = "jfw-kasse:theme";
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

  // Systemwechsel übernehmen, solange nicht manuell gewählt wurde
  if (darkQuery) {
    const onSystemChange = (e) => { if (!savedTheme()) applyTheme(e.matches ? "dark" : "light"); };
    if (darkQuery.addEventListener) darkQuery.addEventListener("change", onSystemChange);
    else if (darkQuery.addListener) darkQuery.addListener(onSystemChange); // ältere iPhones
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

  $("#title").textContent = CONFIG.title;
  $("#subtitle").textContent = CONFIG.subtitle;
  renderCashButtons();
  render();

  if (storage.get(UNLOCK_KEY, sessionStorage) === CONFIG.passwordHash) showApp();
  else renderPin();

  if ("serviceWorker" in navigator && location.protocol === "https:") {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }
})();
