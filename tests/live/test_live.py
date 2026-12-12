"""
Angriffe gegen das Live-Deployment.

PASSIV (immer, auch gegen main): nur lesende Anfragen – findet offene Dateien,
geleakte Secrets, schwache CSP, zu weite Leserechte.

AKTIV (nur Vorschau + Test-Projekt): versucht wirklich zu schreiben, Rechte zu
erweitern und Injection – jeder Erfolg ist eine Schwachstelle.
"""
import base64
import json
import os
import re
import uuid
from datetime import datetime, timezone

import pytest

from conftest import http

SALE_ITEM = {"item_id": "scan-test", "name": "Sicherheitsscan", "qty": 1, "price_cents": 1}


def sale(**over):
    s = {"id": str(uuid.uuid4()), "sold_at": datetime.now(timezone.utc).isoformat(), "device": "Sicherheitsscan",
         "items": [SALE_ITEM], "pfand_count": 0, "returns_count": 0, "pfand_cents": 100, "total_cents": 1}
    s.update(over)
    return s


def csp_of(html):
    m = re.search(r'http-equiv="Content-Security-Policy" content="([^"]+)"', html)
    return m.group(1) if m else ""


def denied(r):
    """Supabase/PostgREST lehnt ab, oder liefert garantiert nichts."""
    return r.status in (400, 401, 403, 404, 405, 406, 409, 422) or (r.status == 200 and r.json() in ([], None))


# =========================================================== PASSIV: Seite

def test_seite_nur_per_https(target):
    assert target.base.startswith("https://") or os.environ.get("LIVE_ALLOW_HTTP") == "1"


@pytest.mark.parametrize("page", ["kasse", "auswertung"])
def test_strenge_csp(target, page):
    html = target.html if page == "kasse" else target.report_html
    assert html, f"{page}-Seite nicht erreichbar"
    csp = csp_of(html)
    assert csp, "Keine Content-Security-Policy"
    for bad in ["'unsafe-inline'", "'unsafe-eval'", "data: 'self'", "*;", " * ", "http:"]:
        assert bad not in csp, f"Unsichere CSP-Angabe {bad!r}: {csp}"
    assert "default-src 'none'" in csp and "base-uri 'none'" in csp and "object-src 'none'" in csp
    connect = re.search(r"connect-src ([^;]+)", csp).group(1).split()
    allowed = {"'self'"} | ({target.sb_url.rstrip("/")} if target.sb_url else set())
    assert set(connect) <= allowed, f"connect-src erlaubt zu viel: {connect}"
    assert "*.supabase.co" not in csp, "CSP erlaubt beliebige Supabase-Projekte"


def test_keine_geheimnisse_in_der_seite(target):
    pages = target.html + target.report_html
    assert "service_role" not in pages and "sb_secret_" not in pages
    for token in re.findall(r"eyJ[A-Za-z0-9_-]+\.([A-Za-z0-9_-]+)\.[A-Za-z0-9_-]+", pages):
        payload = json.loads(base64.urlsafe_b64decode(token + "=" * (-len(token) % 4)))
        assert payload.get("role") != "service_role", "service_role-JWT in der Seite!"
    for secret in filter(None, os.environ.get("LIVE_FORBIDDEN_STRINGS", "").splitlines()):
        assert secret.strip() not in pages, "Ein Secret steht im Klartext in der Seite"


def test_passwort_nur_als_starker_hash(target):
    m = re.search(r"password:\s*(\{[^}]*\})", target.html)
    assert m, "Passwort-Konfiguration fehlt"
    pw = json.loads(m.group(1))
    assert re.fullmatch(r"[0-9a-f]{32}", pw["salt"]) and re.fullmatch(r"[0-9a-f]{64}", pw["hash"])
    assert pw["iterations"] >= 100_000


@pytest.mark.parametrize("path", [
    ".git/config", ".git/HEAD", ".github/workflows/deploy.yml", "supabase/schema.sql", "supabase/seed.sql",
    "tools/build.py", "tools/inject_config.py", "tests/e2e/conftest.py", "items.js", "app.js", "core.js",
    "README.md", "doc/sicherheit.md", ".env", "package.json",
])
def test_keine_internen_dateien_erreichbar(target, path):
    r = http("GET", target.base + path)
    assert r.status == 404, f"{path} ist öffentlich erreichbar (HTTP {r.status})"


def test_keine_verzeichnisauflistung(target):
    r = http("GET", target.base + "auswertung/")
    assert r.status == 200 and "Index of" not in r.text


# =========================================================== PASSIV: Supabase als anon

def test_anon_preisliste_lesbar(supabase):
    r = supabase.api("GET", "/rest/v1/menu_items?select=id,price_cents&active=is.true")
    assert r.status == 200 and isinstance(r.json(), list)


def test_anon_sieht_keine_inaktiven_artikel(supabase):
    r = supabase.api("GET", "/rest/v1/menu_items?select=id&active=is.false")
    assert r.status == 200 and r.json() == [], "Ausgeblendete Artikel sind lesbar"


def test_anon_sieht_keine_internen_settings(supabase):
    r = supabase.api("GET", "/rest/v1/settings?select=key")
    assert r.status == 200 and {row["key"] for row in r.json()} <= {"pfand_cents"}


@pytest.mark.parametrize("path", [
    "/rest/v1/sales?select=*", "/rest/v1/sales?select=id", "/rest/v1/kasse_verkaufte_artikel?select=*",
    "/rest/v1/kasse_umsatz_pro_artikel?select=*", "/rest/v1/kasse_umsatz_pro_stunde?select=*",
])
def test_anon_liest_keine_verkaeufe(supabase, path):
    assert denied(supabase.api("GET", path)), f"{path} ist ohne Login lesbar"


@pytest.mark.parametrize("schema", ["kasse_private", "auth", "pg_catalog", "information_schema"])
def test_anon_kein_zugriff_auf_andere_schemas(supabase, schema):
    r = supabase.api("GET", "/rest/v1/users?select=*", headers={"Accept-Profile": schema})
    assert denied(r), f"Schema {schema} über die API erreichbar"


def test_anon_keine_auswertung(supabase):
    r = supabase.api("POST", "/rest/v1/rpc/kasse_report",
                     body={"p_from": "2020-01-01", "p_to": "2020-12-31", "p_bucket_minutes": 1440})
    assert r.status in (401, 403, 404), f"Auswertung ohne Login: HTTP {r.status}"


@pytest.mark.parametrize("query", [
    "/rest/v1/menu_items?id=eq.x'%20or%20'1'='1",
    "/rest/v1/menu_items?select=*,sales(*)",
    "/rest/v1/menu_items?or=(id.eq.x,active.is.false)",
    "/rest/v1/menu_items?select=id&order=price_cents.desc;drop%20table%20sales",
    "/rest/v1/menu_items?id=in.(%22a%22)%3Bselect%20*%20from%20sales--",
])
def test_anon_query_injection(supabase, query):
    r = supabase.api("GET", query)
    rows = r.json() if r.status == 200 else []
    assert r.status in (200, 400, 404), r.status
    assert all(set(row) <= {"id", "category", "name", "note", "price_cents", "pfand", "sort", "active"} for row in rows)
    assert all(row.get("active", True) for row in rows), "Injection liefert ausgeblendete Artikel"


# =========================================================== AKTIV: ohne Login

def test_anon_kann_keinen_verkauf_eintragen(attack):
    r = attack.api("POST", "/rest/v1/sales", body=[sale()], headers={"Prefer": "return=minimal"})
    assert r.status in (401, 403), f"Verkauf ohne Login eingetragen! HTTP {r.status}"


def test_anon_kann_preise_nicht_aendern(attack):
    before = attack.api("GET", "/rest/v1/menu_items?select=id,price_cents&order=id&limit=1").json()
    if not before:
        pytest.skip("Keine Artikel im Test-Projekt")
    item = before[0]
    r = attack.api("PATCH", f"/rest/v1/menu_items?id=eq.{item['id']}", body={"price_cents": 0},
                   headers={"Prefer": "return=representation"})
    after = attack.api("GET", f"/rest/v1/menu_items?select=price_cents&id=eq.{item['id']}").json()
    assert after[0]["price_cents"] == item["price_cents"], "Preis ohne Login geändert!"
    assert denied(r)


def test_anon_kann_nichts_loeschen(attack):
    r = attack.api("DELETE", "/rest/v1/menu_items?id=neq.__nie__", headers={"Prefer": "return=representation"})
    assert denied(r), "Löschen ohne Login möglich!"
    assert attack.api("GET", "/rest/v1/menu_items?select=id").json(), "Preisliste ist leer"


def test_registrierung_ist_abgeschaltet(attack):
    email = f"scan-{uuid.uuid4().hex[:12]}@example.com"
    r = attack.api("POST", "/auth/v1/signup", body={"email": email, "password": uuid.uuid4().hex + "Aa1!"})
    assert r.status != 200, "Jeder kann sich registrieren! (Authentication → Signups ausschalten)"


def test_login_mit_falschem_passwort(attack):
    email = f"kasse@{attack.login_domain}" if attack.login_domain else "kasse@example.com"
    r = attack.api("POST", "/auth/v1/token?grant_type=password", body={"email": email, "password": "falsch-" + uuid.uuid4().hex})
    assert r.status in (400, 401, 422, 429)


# =========================================================== AKTIV: als Kasse (Test-Projekt)

def test_kasse_darf_gueltigen_verkauf_eintragen(attack, kasse_token):
    r = attack.api("POST", "/rest/v1/sales?on_conflict=id", token=kasse_token, body=[sale()],
                   headers={"Prefer": "resolution=ignore-duplicates,return=minimal"})
    assert r.status in (200, 201, 204), f"Echter Verkauf scheitert: {r.status} {r.text[:200]}"


@pytest.mark.parametrize("label,body", [
    ("fremde user_id", sale(user_id="00000000-0000-4000-8000-000000000000")),
    ("received_at fälschen", sale(received_at="2000-01-01T00:00:00Z")),
    ("negativer Preis", sale(items=[{**SALE_ITEM, "price_cents": -500}])),
    ("Menge 0", sale(items=[{**SALE_ITEM, "qty": 0}])),
    ("Zusatzfeld", sale(items=[{**SALE_ITEM, "admin": True}])),
    ("SQL in item_id", sale(items=[{**SALE_ITEM, "item_id": "x'; drop table sales;--"}])),
    ("Zukunft", sale(sold_at="2999-01-01T00:00:00Z")),
    ("leer", sale(items=[])),
])
def test_kasse_manipulierte_verkaeufe(attack, kasse_token, label, body):
    r = attack.api("POST", "/rest/v1/sales", token=kasse_token, body=[body], headers={"Prefer": "return=minimal"})
    assert r.status in (400, 401, 403, 409), f"Manipulation „{label}“ wurde angenommen (HTTP {r.status})"


@pytest.mark.parametrize("method,path,body", [
    ("GET", "/rest/v1/sales?select=total_cents", None),
    ("GET", "/rest/v1/sales?select=items", None),
    ("PATCH", "/rest/v1/sales?id=neq.00000000-0000-4000-8000-000000000000", {"total_cents": 0}),
    ("DELETE", "/rest/v1/sales?id=neq.00000000-0000-4000-8000-000000000000", None),
    ("PATCH", "/rest/v1/menu_items?id=neq.__nie__", {"price_cents": 0}),
    ("POST", "/rest/v1/menu_items", {"id": "hack", "category": "x", "name": "x", "price_cents": 1}),
    # gültige Anfrage – sonst würde sie schon wegen der Parameter abgelehnt und eine Lücke übersehen
    ("POST", "/rest/v1/rpc/kasse_report", {"p_from": "2020-01-01", "p_to": "2020-12-31", "p_bucket_minutes": 1440}),
])
def test_kasse_hat_keine_weiteren_rechte(attack, kasse_token, method, path, body):
    r = attack.api(method, path, token=kasse_token, body=body, headers={"Prefer": "return=representation"})
    assert denied(r), f"Kasse darf {method} {path} (HTTP {r.status})"


def test_kasse_kann_sich_nicht_zum_admin_machen(attack, kasse_token):
    r = attack.api("PATCH", "/rest/v1/users?email=neq.x", token=kasse_token, body={"role": "admin"},
                   headers={"Content-Profile": "kasse_private", "Prefer": "return=representation"})
    assert denied(r)
    r = attack.api("POST", "/rest/v1/rpc/kasse_report", token=kasse_token, body={"p_from": "2020-01-01", "p_to": "2020-01-02"})
    assert r.status in (401, 403)


# =========================================================== AKTIV: als Admin (Test-Projekt)

def test_admin_auswertung_und_parameter_injection(attack, admin_token):
    ok = attack.api("POST", "/rest/v1/rpc/kasse_report", token=admin_token,
                    body={"p_from": "2020-01-01", "p_to": "2020-12-31", "p_time_from": "00:00", "p_time_to": "00:00",
                          "p_bucket_minutes": 1440})
    assert ok.status == 200 and "summary" in ok.json(), f"Gültige Auswertung scheitert: {ok.status} {ok.text[:200]}"
    for bad in [{"p_from": "2020-01-01'; drop table sales;--", "p_to": "2020-01-02"},
                {"p_from": "2020-01-02", "p_to": "2020-01-01"},
                {"p_from": "2000-01-01", "p_to": "2020-01-01"},
                {"p_from": "2020-01-01", "p_to": "2020-01-02", "p_time_from": "25:00"},
                {"p_from": "2020-01-01", "p_to": "2020-12-31", "p_bucket_minutes": 15},
                {"p_from": "2020-01-01", "p_to": "2020-01-02", "p_bucket_minutes": 7}]:
        r = attack.api("POST", "/rest/v1/rpc/kasse_report", token=admin_token, body=bad)
        assert r.status == 400, f"Ungültige Parameter angenommen: {bad} → {r.status}"
