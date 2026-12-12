"""
Nachbau von „GitHub Pages + Supabase“ für die Tests des Live-Scanners.
Verhält sich wie das sichere Setup – oder, über VULNS, absichtlich verwundbar,
um zu prüfen, dass der Scanner die Lücke auch wirklich findet.
"""
import http.server
import json
import re
import threading
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

ROWS = [
    {"id": "gluehwein-rot", "category": "Heiß", "name": "Roter Glühwein", "note": None, "price_cents": 250, "pfand": 1, "sort": 1, "active": True},
    {"id": "geheim", "category": "Heiß", "name": "Ausgeblendet", "note": None, "price_cents": 999, "pfand": 0, "sort": 2, "active": False},
]
USERS = {"kasse@test.de": ("kasse-pw", "tok-kasse", "kasse"), "admin@test.de": ("admin-pw", "tok-admin", "admin")}
SALE_KEYS = {"id", "sold_at", "device", "items", "pfand_count", "returns_count", "pfand_cents", "total_cents"}


class Mock:
    def __init__(self, site_dir: Path, vulns=()):
        self.site = Path(site_dir)
        self.vulns = set(vulns)
        self.rows = [dict(r) for r in ROWS]
        self.sales = []

    # ---------------- Supabase ----------------
    def role(self, headers):
        auth = headers.get("Authorization", "")
        tok = auth.removeprefix("Bearer ")
        for _, (_, t, role) in USERS.items():
            if tok == t:
                return role
        return "anon"

    def supabase(self, method, path, query, headers, body):
        role = self.role(headers)
        q = parse_qs(query, keep_blank_values=True)
        profile = headers.get("Accept-Profile") or headers.get("Content-Profile")
        if profile and profile != "public":
            if "expose_private_schema" in self.vulns:
                return 200, [{"email": "admin@test.de", "role": "admin"}]
            return 406, {"code": "PGRST106", "message": "schema must be public"}

        if path == "/auth/v1/signup":
            return (200, {"id": "neu"}) if "signup_enabled" in self.vulns else (422, {"msg": "Signups not allowed"})
        if path == "/auth/v1/token":
            data = json.loads(body or b"{}")
            u = USERS.get(data.get("email"))
            if u and data.get("password") == u[0]:
                return 200, {"access_token": u[1], "refresh_token": "r", "expires_in": 3600}
            return 400, {"error": "invalid_grant"}

        if path == "/rest/v1/menu_items":
            if method == "GET":
                sel = q.get("select", [""])[0]
                if "(" in sel:
                    return 400, {"message": "Could not find a relationship"}
                visible = self.rows if "leak_inactive" in self.vulns else [r for r in self.rows if r["active"]]
                if q.get("active") == ["is.false"]:
                    visible = [r for r in visible if not r["active"]]
                if "id" in q:
                    want = q["id"][0]
                    visible = [r for r in visible if want == f"eq.{r['id']}" or want.startswith("neq.")]
                return 200, visible
            if role == "anon" and "anon_can_write_menu" not in self.vulns:
                return 401, {"message": "permission denied for table menu_items"}
            if role == "kasse" and "anon_can_write_menu" not in self.vulns:
                return 403, {"message": "permission denied for table menu_items"}
            if method == "PATCH":
                for r in self.rows:
                    r.update(json.loads(body))
                return 200, self.rows
            if method == "DELETE":
                gone, self.rows = self.rows, []
                return 200, gone
            return 201, {}

        if path == "/rest/v1/settings":
            rows = [{"key": "pfand_cents", "value": 100}]
            if "leak_settings" in self.vulns:
                rows.append({"key": "intern", "value": "geheim"})
            return 200, rows

        if path in ("/rest/v1/sales", "/rest/v1/kasse_verkaufte_artikel", "/rest/v1/kasse_umsatz_pro_artikel",
                    "/rest/v1/kasse_umsatz_pro_stunde"):
            if method == "GET":
                if "leak_sales" in self.vulns:
                    return 200, [{"id": "x", "total_cents": 100, "items": []}]
                return (401 if role == "anon" else 403), {"message": "permission denied"}
            if method in ("PATCH", "DELETE"):
                return (401 if role == "anon" else 403), {"message": "permission denied"}
            if role == "anon" and "anon_can_insert" not in self.vulns:
                return 401, {"message": "permission denied for table sales"}
            for s in json.loads(body):
                if "no_validation" in self.vulns:
                    continue
                if set(s) - SALE_KEYS:
                    return 403, {"message": "permission denied for column"}
                items = s.get("items") or []
                bad = (not items and not s.get("returns_count")) or s.get("sold_at", "").startswith("2999") or any(
                    not isinstance(i.get("qty"), int) or i["qty"] < 1 or i.get("price_cents", 0) < 0
                    or set(i) != {"item_id", "name", "qty", "price_cents"} or not re.fullmatch(r"[a-z0-9-]{1,40}", i["item_id"])
                    for i in items)
                if bad:
                    return 400, {"code": "23514", "message": "check constraint"}
            self.sales.extend(json.loads(body))
            return 201, None

        if path == "/rest/v1/rpc/kasse_report":
            if role == "anon":
                return 401, {"message": "permission denied for function"}
            if role != "admin" and "report_for_everyone" not in self.vulns:
                return 403, {"code": "42501", "message": "not allowed"}
            p = json.loads(body)
            if not all(re.fullmatch(r"\d{4}-\d{2}-\d{2}", p.get(k, "")) for k in ("p_from", "p_to")):
                return 400, {"code": "22007"}
            if p["p_to"] < p["p_from"] or int(p["p_to"][:4]) - int(p["p_from"][:4]) > 1:
                return 400, {"code": "22023"}
            if not re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", p.get("p_time_from", "00:00")):
                return 400, {"code": "22008"}
            # wie die Datenbank: Intervall erlaubt und höchstens 2000 Intervalle
            from datetime import date
            m = p.get("p_bucket_minutes", 60)
            days = (date.fromisoformat(p["p_to"]) - date.fromisoformat(p["p_from"])).days + 1
            if m not in (15, 30, 60, 1440) or days * 1440 / m > 2000:
                return 400, {"code": "22023", "message": "invalid interval"}
            return 200, {"summary": {"sales": len(self.sales)}}

        return 404, {"message": "not found"}

    # ---------------- Server ----------------
    def serve(self):
        mock = self

        class H(http.server.BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def _send(self, status, payload, ctype="application/json"):
                data = b"" if payload is None else (payload if isinstance(payload, bytes) else json.dumps(payload).encode())
                self.send_response(status)
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def _handle(self):
                u = urlparse(self.path)
                body = self.rfile.read(int(self.headers.get("Content-Length") or 0)) or None
                if u.path.startswith("/sb/"):
                    status, payload = mock.supabase(self.command, u.path[3:], u.query, dict(self.headers), body)
                    return self._send(status, payload)
                if u.path.startswith("/site/") and self.command == "GET":
                    rel = unquote(u.path[len("/site/"):])
                    f = (mock.site / rel).resolve()
                    if f.is_dir():
                        f = f / "index.html"
                    if mock.site.resolve() in f.parents or f == mock.site.resolve():
                        if f.is_file():
                            ctype = "text/html; charset=utf-8" if f.suffix == ".html" else "text/plain"
                            return self._send(200, f.read_bytes(), ctype)
                return self._send(404, b"Not Found", "text/plain")

            do_GET = do_POST = do_PATCH = do_DELETE = _handle

        srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        return srv, f"http://127.0.0.1:{srv.server_address[1]}"
