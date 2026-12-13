"""
Gemeinsame Test-Hilfen: lokaler Webserver für die Seite und ein
nachgebautes Supabase (Auth + REST), das jede Anfrage prüft.
"""
import functools
import os
import http.server
import json
import pathlib
import re
import sys
import threading
from urllib.parse import urlparse, parse_qs

import pytest

ROOT = pathlib.Path(__file__).resolve().parents[2]
SB = "https://kasse-test.supabase.co"
ANON_KEY = "sb_publishable_testkey_1234567890abcdef"
PIN = "112112"
UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$")

DEFAULT_ROWS = [
    {"id": "gluehwein-rot", "category": "Heißes & Warmes", "name": "Roter Glühwein", "note": None, "price_cents": 300, "pfand": 1, "sort": 1},
    {"id": "kinderpunsch", "category": "Heißes & Warmes", "name": "Kinderpunsch", "note": None, "price_cents": 200, "pfand": 1, "sort": 2},
    {"id": "brettchen", "category": "Liköre", "name": "Brettchen (11er)", "note": None, "price_cents": 2000, "pfand": 11, "sort": 3},
]


class _Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def _serve(directory):
    handler = functools.partial(_Quiet, directory=str(directory))
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, f"http://127.0.0.1:{srv.server_address[1]}"


@pytest.fixture(scope="session")
def base_url():
    srv, url = _serve(ROOT)
    yield url
    srv.shutdown()


@pytest.fixture(scope="session")
def built_url(tmp_path_factory):
    """Die echte Deploy-Ausgabe (eine Datei), gebaut mit Test-Secrets."""
    import build
    out = tmp_path_factory.mktemp("site")
    build.build(str(out), {"KASSE_PASSWORD": PIN, "SUPABASE_URL": SB, "SUPABASE_ANON_KEY": ANON_KEY}, "test1234")
    srv, url = _serve(out)
    yield url
    srv.shutdown()


class FakeSupabase:
    """Verhält sich wie die relevanten Supabase-Endpunkte und protokolliert alles."""

    def __init__(self):
        self.rows = [dict(r) for r in DEFAULT_ROWS]
        self.pfand_cents = 100
        self.events = []           # leer = keine Events → Kasse wie bisher
        self.event_items = []
        self.event_categories = []      # Kategorien nebeneinander (Tablet)
        self.categories_missing = False # Schema ohne Tabelle event_categories
        self.layout_without_categories = False  # save_layout kennt p_categories noch nicht
        self.admin_functions_missing = False    # Schema ganz ohne Admin-Funktionen
        self.admin_calls_missing = []
        self.events_missing = False     # altes Schema ohne Tabelle events
        self.sales = {}            # id → Verkauf (wie DB mit Primärschlüssel)
        self.requests = []         # (method, path, headers, body)
        self.offline = False
        self.fail_sales_status = None   # z. B. 500
        self.store_then_fail = False    # speichert, Antwort geht "verloren"
        self.unauthorized_once = False
        self.valid_tokens = set()
        self.report_tokens = set()
        self.password = "richtig"
        self.report_password = "admin-pw"
        self.report_calls = []
        self.login_emails = []
        self.refresh_roles = {}
        self.admin_calls = []           # (Funktion, Parameter) der Admin-Änderungen
        self.admin_fail_status = None   # z. B. 400 (ungültig) oder 500
        self.admin_unauthorized_once = False
        self.report_data = {
            "summary": {"sales": 3, "total_cents": 4250, "pfand_in_cents": 1500, "pfand_back_cents": 200,
                        "pfand_out": 15, "pfand_back": 2},
            "goods": {"qty": 6, "cents": 2950},
            "items": [{"item_id": "brettchen", "name": "Brettchen (11er)", "qty": 1, "cents": 2000},
                      {"item_id": "gluehwein-rot", "name": "Roter Glühwein", "qty": 5, "cents": 950}],
            "hours": [{"hour": 17, "sales": 1, "qty": 2, "cents": 500}, {"hour": 19, "sales": 2, "qty": 4, "cents": 2450}],
            "days": [{"day": "2026-12-12", "sales": 3, "qty": 6, "total_cents": 4250}],
            "devices": [{"device": "Tablet 1", "sales": 3, "total_cents": 4250}],
            "timeline": [
                {"t": "2026-12-12T17:00:00", "item_id": "gluehwein-rot", "qty": 2, "cents": 380},
                {"t": "2026-12-12T18:00:00", "item_id": "gluehwein-rot", "qty": 3, "cents": 570},
                {"t": "2026-12-12T19:00:00", "item_id": "brettchen", "qty": 1, "cents": 2000},
            ],
        }

    # --- Hilfen ---
    def _json(self, route, status, data):
        route.fulfill(status=status, content_type="application/json",
                      headers=self._cors(), body=json.dumps(data))

    @staticmethod
    def _cors():
        return {
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Headers": "*",
            "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        }

    def _issue(self, n, admin=False):
        tok, ref = f"access-{n}", f"refresh-{n}"
        self.valid_tokens.add(tok)
        if admin:
            self.report_tokens.add(tok)
        self.refresh_roles[ref] = admin
        return {"access_token": tok, "refresh_token": ref, "expires_in": 3600, "user": {"email": "kasse@test.de"}}

    # --- Router ---
    def handle(self, route):
        req = route.request
        url = urlparse(req.url)
        if req.method == "OPTIONS":
            return route.fulfill(status=204, headers=self._cors())
        if self.offline:
            return route.abort("internetdisconnected")
        body = req.post_data
        self.requests.append((req.method, url.path + ("?" + url.query if url.query else ""), dict(req.headers), body))

        # Jede Anfrage muss den öffentlichen Key tragen
        assert req.headers.get("apikey") == ANON_KEY, "apikey-Header fehlt"
        q = parse_qs(url.query)

        if url.path == "/auth/v1/token":
            data = json.loads(body)
            if q.get("grant_type") == ["password"]:
                self.login_emails.append(data.get("email"))
                if data.get("email") == "admin@test.de" and data.get("password") == self.report_password:
                    return self._json(route, 200, self._issue(len(self.valid_tokens) + 1, admin=True))
                if data.get("password") == self.password:
                    return self._json(route, 200, self._issue(len(self.valid_tokens) + 1))
                return self._json(route, 400, {"error": "invalid_grant"})
            if q.get("grant_type") == ["refresh_token"]:
                ref = data.get("refresh_token")
                if ref not in self.refresh_roles:
                    return self._json(route, 400, {"error": "invalid_grant"})
                admin = self.refresh_roles.pop(ref)          # Refresh-Token sind Einmal-Tokens
                return self._json(route, 200, self._issue(len(self.valid_tokens) + 1, admin=admin))
        if url.path == "/auth/v1/logout":
            return route.fulfill(status=204, headers=self._cors())

        if url.path == "/rest/v1/menu_items" and req.method == "GET":
            cols = ("id", "category", "name", "note", "price_cents", "pfand", "sort")
            return self._json(route, 200, [{k: r[k] for k in cols if k in r} for r in self.rows if r.get("active", True)])
        if url.path in ("/rest/v1/events", "/rest/v1/event_items") and req.method == "GET":
            if self.events_missing:
                return self._json(route, 404, {"code": "42P01", "message": "relation does not exist"})
            if url.path == "/rest/v1/events":
                cols = ("id", "name", "subtitle", "active")
                return self._json(route, 200, [{k: e[k] for k in cols} for e in self.events if e.get("active", True)])
            active = {e["id"] for e in self.events if e.get("active", True)}
            return self._json(route, 200, [x for x in self.event_items if x["event_id"] in active])
        if url.path == "/rest/v1/event_categories" and req.method == "GET":
            if self.events_missing or self.categories_missing:
                return self._json(route, 404, {"code": "42P01", "message": "relation does not exist"})
            active = {e["id"] for e in self.events if e.get("active", True)}
            return self._json(route, 200, [x for x in self.event_categories if x["event_id"] in active])
        if url.path == "/rest/v1/settings" and req.method == "GET":
            return self._json(route, 200, [{"key": "pfand_cents", "value": self.pfand_cents}])

        if url.path == "/rest/v1/rpc/kasse_role" and req.method == "POST":
            tok = req.headers.get("authorization", "").removeprefix("Bearer ")
            if tok not in self.valid_tokens:
                return self._json(route, 401, {"message": "JWT expired"})
            return self._json(route, 200, "admin" if tok in self.report_tokens else "kasse")

        if url.path == "/rest/v1/rpc/kasse_report" and req.method == "POST":
            tok = req.headers.get("authorization", "").removeprefix("Bearer ")
            if tok not in self.valid_tokens:
                return self._json(route, 401, {"message": "JWT expired"})
            if tok not in self.report_tokens:
                return self._json(route, 403, {"code": "42501", "message": "not allowed"})
            params = json.loads(body)
            # Nur genau die gebundenen Parameter, im erwarteten Format (p_event optional)
            assert set(params) - {"p_event"} == {"p_from", "p_to", "p_time_from", "p_time_to", "p_bucket_minutes"}, params
            event = params.get("p_event")
            assert event is None or re.fullmatch(r"[a-z0-9-]{1,40}", event), params
            assert params["p_bucket_minutes"] in (15, 30, 60, 1440)
            assert re.fullmatch(r"\d{4}-\d{2}-\d{2}", params["p_from"]) and re.fullmatch(r"\d{4}-\d{2}-\d{2}", params["p_to"])
            assert re.fullmatch(r"\d{2}:\d{2}", params["p_time_from"]) and re.fullmatch(r"\d{2}:\d{2}", params["p_time_to"])
            self.report_calls.append(params)
            data = self.report_data
            if event is not None and "events" in data:
                data = {**data, "events": [e for e in data["events"] if e.get("event_id") == event]}
            return self._json(route, 200, data)

        if url.path.startswith("/rest/v1/rpc/kasse_admin_") and req.method == "POST":
            return self._admin(route, url.path.removeprefix("/rest/v1/rpc/kasse_admin_"), req, body)

        if url.path == "/rest/v1/sales" and req.method == "POST":
            auth = req.headers.get("authorization", "")
            tok = auth.removeprefix("Bearer ")
            if self.unauthorized_once:
                self.unauthorized_once = False
                self.valid_tokens.discard(tok)
                return self._json(route, 401, {"message": "JWT expired"})
            if tok not in self.valid_tokens:
                return self._json(route, 401, {"message": "invalid token"})
            assert q.get("on_conflict") == ["id"]
            assert "resolution=ignore-duplicates" in req.headers.get("prefer", "")
            batch = json.loads(body)
            assert isinstance(batch, list)
            for s in batch:
                assert set(s) - {"event_id"} == {"id", "sold_at", "device", "items", "pfand_count", "returns_count", "pfand_cents", "total_cents"}
                assert UUID_RE.match(s["id"])
            if self.fail_sales_status and not self.store_then_fail:
                return self._json(route, self.fail_sales_status, {"message": "kaputt"})
            for s in batch:
                self.sales.setdefault(s["id"], s)    # ON CONFLICT DO NOTHING
            if self.store_then_fail:
                self.store_then_fail = False
                return self._json(route, 502, {"message": "gateway"})
            return route.fulfill(status=201, headers=self._cors())

        raise AssertionError(f"Unerwartete Anfrage: {req.method} {req.url}")

    # --- Admin-Funktionen (wie in supabase/schema.sql) ---
    ADMIN_PARAMS = {
        "save_item": {"p_id": str, "p_name": str, "p_note": (str, type(None)), "p_price_cents": int,
                      "p_pfand": int, "p_active": bool, "p_changed_at": str},
        "save_event": {"p_id": str, "p_name": str, "p_subtitle": (str, type(None)), "p_active": bool, "p_changed_at": str},
        "save_layout": {"p_event_id": str, "p_layout": list, "p_changed_at": str},
        "catalog": {},
    }
    ADMIN_OPTIONAL = {"save_layout": {"p_categories": list}}   # ältere Geräte senden es nicht

    def _admin(self, route, name, req, body):
        tok = req.headers.get("authorization", "").removeprefix("Bearer ")
        if self.admin_unauthorized_once:
            self.admin_unauthorized_once = False
            self.valid_tokens.discard(tok)
        if tok not in self.valid_tokens:
            return self._json(route, 401, {"message": "JWT expired"})
        if tok not in self.report_tokens:
            return self._json(route, 403, {"code": "42501", "message": "not allowed"})
        assert name in self.ADMIN_PARAMS, name
        params = json.loads(body)
        # Nur genau die gebundenen Parameter, mit dem richtigen Typ
        spec = self.ADMIN_PARAMS[name]
        optional = {k: t for k, t in self.ADMIN_OPTIONAL.get(name, {}).items() if k in params}
        assert set(params) == set(spec) | set(optional), params
        spec = {**spec, **optional}
        for k, typ in spec.items():
            assert isinstance(params[k], typ) and not (typ is int and isinstance(params[k], bool)), (k, params[k])
        if name == "catalog":
            if self.events_missing:
                return self._json(route, 404, {"code": "PGRST202", "message": "function not found"})
            return self._json(route, 200, {
                "items": [{"active": True, **r} for r in self.rows],
                "events": self.events, "event_items": self.event_items, "event_categories": self.event_categories})
        # PostgREST: Funktion mit diesen Parametern gibt es (noch) nicht → 404 PGRST202
        if self.admin_functions_missing or (name == "save_layout" and "p_categories" in params and self.layout_without_categories):
            self.admin_calls_missing.append((name, params))
            return self._json(route, 404, {"code": "PGRST202", "message": "Could not find the function"})
        assert re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z", params["p_changed_at"]), params
        self.admin_calls.append((name, params))
        if self.admin_fail_status:
            return self._json(route, self.admin_fail_status, {"code": "22023", "message": "invalid"})
        return self._json(route, 200, getattr(self, f"_{name}")(params))

    @staticmethod
    def _upsert(rows, key, row, changed_at):
        old = next((r for r in rows if r[key] == row[key]), None)
        if old is None:
            rows.append({**row, "changed_at": changed_at})
            return True
        if old.get("changed_at", "") >= changed_at:
            return False
        old.update(row, changed_at=changed_at)
        return True

    def _save_item(self, p):
        assert re.fullmatch(r"[a-z0-9-]{1,40}", p["p_id"])
        old = next((r for r in self.rows if r["id"] == p["p_id"]), None)
        row = {"id": p["p_id"], "name": p["p_name"], "note": p["p_note"], "price_cents": p["p_price_cents"],
               "pfand": p["p_pfand"], "active": p["p_active"]}
        if old is None:
            row.update(category="Sonstiges", sort=999)
        return self._upsert(self.rows, "id", row, p["p_changed_at"])

    def _save_event(self, p):
        assert re.fullmatch(r"[a-z0-9-]{1,40}", p["p_id"])
        row = {"id": p["p_id"], "name": p["p_name"], "subtitle": p["p_subtitle"], "active": p["p_active"]}
        return self._upsert(self.events, "id", row, p["p_changed_at"])

    def _save_layout(self, p):
        ev = next(e for e in self.events if e["id"] == p["p_event_id"])
        if ev.get("layout_changed_at", "") >= p["p_changed_at"]:
            return False
        for entry in p["p_layout"]:
            assert set(entry) - {"newline"} == {"item_id", "category", "sort"}, entry   # newline optional
            assert isinstance(entry.get("newline", False), bool), entry
            assert any(r["id"] == entry["item_id"] for r in self.rows), entry
        self.event_items = [x for x in self.event_items if x["event_id"] != ev["id"]] + [
            {"event_id": ev["id"], **entry} for entry in p["p_layout"]]
        for c in p.get("p_categories", []):
            assert set(c) == {"category", "beside"} and isinstance(c["beside"], bool), c
        self.event_categories = [x for x in self.event_categories if x["event_id"] != ev["id"]] + [
            {"event_id": ev["id"], **c} for c in p.get("p_categories", [])]
        ev["layout_changed_at"] = p["p_changed_at"]
        return True


@pytest.fixture
def sb():
    return FakeSupabase()


sys.path.insert(0, str(ROOT / "tools"))
import inject_config  # noqa: E402  – dasselbe Skript wie beim echten Deploy


def _env(with_supabase: bool, domain: str = "") -> dict:
    env = {"KASSE_PASSWORD": PIN, "KASSE_LOGIN_DOMAIN": domain}
    if with_supabase:
        env.update(SUPABASE_URL=SB, SUPABASE_ANON_KEY=ANON_KEY)
    return env


# Zwischengespeichert: inject_config hasht die PIN mit 200.000 PBKDF2-Runden (~0,2 s).
# Das Ergebnis ist pro Variante gleich – neu berechnen bei jedem open_kasse kostet nur Zeit.
@functools.lru_cache(maxsize=None)
def _items_js(with_supabase: bool, domain: str = "") -> str:
    src = (ROOT / "items.js").read_text(encoding="utf-8")
    return inject_config.inject_items_js(src, _env(with_supabase, domain))


@functools.lru_cache(maxsize=None)
def _index_html(with_supabase: bool, path: str = "index.html") -> str:
    src = (ROOT / path).read_text(encoding="utf-8")
    return inject_config.inject_index_html(src, _env(with_supabase))


def open_kasse(page, base_url, sb=None, unlock=True, before=None, path="index.html", domain=""):
    """Öffnet die Kasse. Mit sb → Supabase aktiv (gemockt)."""
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    items_js, index_html = _items_js(sb is not None, domain), _index_html(sb is not None, path)
    page.route("**/items.js*", lambda r: r.fulfill(content_type="text/javascript", body=items_js))
    page.route(f"**/{path}", lambda r: r.fulfill(content_type="text/html", body=index_html))
    if sb is not None:
        page.route(f"{SB}/**", sb.handle)
    # Jeder andere fremde Host ist ein Fehler
    foreign = []
    page.route(re.compile(r"^https?://(?!127\.0\.0\.1|kasse-test\.supabase\.co).*"),
               lambda r: (foreign.append(r.request.url), r.abort()))
    if before:
        page.add_init_script(before)
    page.goto(f"{base_url}/{path}")
    if unlock:
        enter_pin(page, PIN)
        page.wait_for_selector("#app:not([hidden])")
    page.errors = errors
    page.foreign = foreign
    return page


def enter_pin(page, pin):
    for k in pin:
        page.click(f'[data-k="{k}"]')
    page.click('[data-k="ok"]')


def reject_pin(page, pin):
    """Falsche PIN eingeben und warten, bis die Kasse sie abgelehnt hat (Wackeln).
    Eine feste Wartezeit reicht nicht: PBKDF2 dauert unter Last (parallele Tests) länger,
    und was während der Prüfung getippt wird, verwirft die Kasse danach."""
    from playwright.sync_api import expect
    enter_pin(page, pin)
    expect(page.locator("#pinDots")).to_have_class(re.compile(r"\bshake\b"))


def login(page, password="richtig", user="kasse@test.de"):
    page.click("#syncBtn")
    page.fill("#loginEmail", user)
    page.fill("#loginPassword", password)
    page.click("#loginBtn")


def tap(page, item_id, times=1):
    for _ in range(times):
        page.click(f'[data-id="{item_id}"]')


@pytest.fixture(params=[{"width": 390, "height": 844}, {"width": 1180, "height": 820}], ids=["handy", "tablet"])
def page(browser, request):
    """Kasse auf Handy- und Tablet-Größe, mit Coverage und Prüfung auf JS-Fehler/fremde Hosts."""
    ctx = browser.new_context(viewport=request.param, has_touch=True, locale="de-DE", service_workers="block")
    p = ctx.new_page()
    cdp = start_coverage(ctx, p)
    yield p
    collect_coverage(cdp)
    assert not getattr(p, "errors", []), f"JavaScript-Fehler: {p.errors}"
    assert not getattr(p, "foreign", []), f"Anfrage an fremden Host: {p.foreign}"
    ctx.close()


@pytest.fixture(scope="session")
def browser():
    from playwright.sync_api import sync_playwright
    with sync_playwright() as p:
        b = p.chromium.launch()
        yield b
        b.close()


# ------------------------------------------------------------------ Browser-Coverage
# Misst per Chrome DevTools Protocol, welche Zeilen von app.js / sync.js / core.js
# während der Browser-Tests ausgeführt wurden.

COVERED_FILES = ["app.js", "sync.js", "core.js", "theme.js", "report.js"]
_coverage = {}   # Datei → bytearray (1 = ausgeführt)


def start_coverage(context, page):
    cdp = context.new_cdp_session(page)
    cdp.send("Profiler.enable")
    cdp.send("Profiler.startPreciseCoverage", {"callCount": True, "detailed": True})
    return cdp


def collect_coverage(cdp):
    try:
        result = cdp.send("Profiler.takePreciseCoverage")["result"]
    except Exception:
        return
    for script in result:
        name = urlparse(script["url"]).path.rsplit("/", 1)[-1]
        if name not in COVERED_FILES:
            continue
        src = (ROOT / name).read_text(encoding="utf-8")
        hit = _coverage.setdefault(name, bytearray(len(src)))
        state = [None] * len(src)
        ranges = [r for fn in script["functions"] for r in fn["ranges"]]
        ranges.sort(key=lambda r: (r["startOffset"], -r["endOffset"]))
        for r in ranges:
            for i in range(r["startOffset"], min(r["endOffset"], len(src))):
                state[i] = r["count"] > 0
        for i, v in enumerate(state):
            if v:
                hit[i] = 1


def _line_report():
    rows = []
    for name in COVERED_FILES:
        src = (ROOT / name).read_text(encoding="utf-8")
        hit = _coverage.get(name, bytearray(len(src)))
        total = covered = 0
        missing = []
        pos = 0
        for no, line in enumerate(src.split("\n"), 1):
            start, pos = pos, pos + len(line) + 1
            code = line.strip()
            if not code or code.startswith(("//", "/*", "*", "*/")) or code in ("}", "});", "})();", "};", "]);", ")"):
                continue
            idx = [start + i for i, ch in enumerate(line) if not ch.isspace()]
            total += 1
            if any(hit[i] for i in idx if i < len(hit)):
                covered += 1
            else:
                missing.append(no)
        rows.append((name, covered, total, missing))
    return rows


_report_cache = {}


def _coverage_result():
    if "r" not in _report_cache:
        rows = _line_report()
        lines = ["Browser-Coverage (Zeilen):"]
        tot_c = tot_t = 0
        for name, c, t, missing in rows:
            tot_c, tot_t = tot_c + c, tot_t + t
            miss = ",".join(map(str, missing[:25])) + (" …" if len(missing) > 25 else "")
            lines.append(f"  {name:10s} {100 * c / max(t, 1):6.1f} %  ({c}/{t})  fehlt: {miss}")
        pct = 100 * tot_c / max(tot_t, 1)
        lines.append(f"  {'gesamt':10s} {pct:6.1f} %")
        _report_cache["r"] = ("\n".join(lines), pct)
    return _report_cache["r"]


@pytest.hookimpl(optionalhook=True)
def pytest_testnodedown(node, error):
    """pytest-xdist: Coverage eines Workers in die des Hauptprozesses übernehmen."""
    for name, hits in getattr(node, "workeroutput", {}).get("browser_coverage", {}).items():
        merged = _coverage.setdefault(name, bytearray(len(hits)))
        for i, v in enumerate(hits):
            if v:
                merged[i] = 1


def pytest_sessionfinish(session, exitstatus):
    if hasattr(session.config, "workerinput"):
        # Parallel-Lauf: Worker liefert nur seine Daten, den Bericht schreibt der Hauptprozess
        session.config.workeroutput["browser_coverage"] = {k: bytes(v) for k, v in _coverage.items()}
        return
    if not _coverage:
        return
    report, pct = _coverage_result()
    out = ROOT / "coverage"
    out.mkdir(exist_ok=True)
    (out / "browser-coverage.txt").write_text(report + "\n", encoding="utf-8")
    minimum = float(os.environ.get("COVERAGE_MIN", "0"))
    if pct < minimum:
        session.exitstatus = 1


def pytest_terminal_summary(terminalreporter):
    # Erscheint auch ohne -s in der Ausgabe
    if not _coverage:
        return
    report, pct = _coverage_result()
    for line in report.splitlines():
        terminalreporter.write_line(line)
    minimum = float(os.environ.get("COVERAGE_MIN", "0"))
    if pct < minimum:
        terminalreporter.write_line(f"Coverage {pct:.1f} % liegt unter dem Minimum {minimum} %", red=True)
