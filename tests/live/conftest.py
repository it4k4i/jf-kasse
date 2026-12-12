"""
Live-Sicherheitsscan gegen die VERÖFFENTLICHTE Seite und das echte Supabase-Projekt.
Liest – wie ein Angreifer – alle Zugangsdaten aus der ausgelieferten Seite.

Umgebungsvariablen:
  LIVE_URL              Basis-Adresse, z. B. https://user.github.io/repo/preview/feature-x/   (Pflicht)
  LIVE_EXPECT_BUILD     erwartete Build-ID (erste 8 Zeichen des Commits) – wartet, bis sie live ist
  LIVE_ACTIVE=1         aktive Angriffe (Schreibversuche). NUR für Vorschauen mit Test-Projekt!
  PROD_SUPABASE_URL     echtes Projekt – aktive Angriffe dagegen werden verweigert
  LIVE_KASSE_USER / LIVE_KASSE_PASSWORD   optional: Kassen-Benutzer des TEST-Projekts
  LIVE_ADMIN_USER / LIVE_ADMIN_PASSWORD   optional: Admin des TEST-Projekts
  LIVE_FORBIDDEN_STRINGS  optional, Zeilen mit Werten, die nie in der Seite stehen dürfen
                          (z. B. die Klartext-Passwörter)

Nur für die Tests des Scanners selbst:
  LIVE_ALLOW_HTTP=1, LIVE_SUPABASE_OVERRIDE=http://127.0.0.1:…
"""
import json
import os
import re
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, field

import pytest

UA = "kasse-live-security-scan"


@dataclass
class Resp:
    status: int
    body: bytes
    headers: dict = field(default_factory=dict)

    def json(self):
        try:
            return json.loads(self.body or b"null")
        except ValueError:
            return None

    @property
    def text(self):
        return self.body.decode("utf-8", "replace")


def http(method, url, *, body=None, headers=None, timeout=20) -> Resp:
    data = None if body is None else (body if isinstance(body, bytes) else json.dumps(body).encode())
    req = urllib.request.Request(url, data=data, method=method, headers={"User-Agent": UA, **(headers or {})})
    if data is not None and "Content-Type" not in req.headers:
        req.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return Resp(r.status, r.read(), dict(r.headers))
    except urllib.error.HTTPError as e:
        return Resp(e.code, e.read(), dict(e.headers or {}))


@dataclass
class Target:
    base: str                 # Seite, endet mit /
    html: str                 # ausgelieferte index.html
    report_html: str          # ausgelieferte auswertung/index.html
    sb_url: str               # Supabase-URL aus der Seite
    sb_api: str               # tatsächliche API-Adresse (Override nur für Scanner-Tests)
    key: str                  # öffentlicher Key aus der Seite
    login_domain: str
    preview: str
    active: bool

    def api(self, method, path, *, token=None, body=None, headers=None) -> Resp:
        h = {"apikey": self.key, "Accept": "application/json"}
        h["Authorization"] = f"Bearer {token or self.key}" if (token or self.key.startswith("eyJ")) else None
        h = {k: v for k, v in h.items() if v is not None}
        h.update(headers or {})
        return http(method, self.sb_api + path, body=body, headers=h)

    def login(self, user, password) -> str:
        email = user if "@" in user or not self.login_domain else f"{user}@{self.login_domain}"
        r = self.api("POST", "/auth/v1/token?grant_type=password", body={"email": email, "password": password})
        assert r.status == 200, f"Login {email} fehlgeschlagen: {r.status} {r.text[:200]}"
        return r.json()["access_token"]


def _config_value(html, name):
    m = re.search(rf'\b{name}:\s*("(?:[^"\\]|\\.)*")', html)
    return json.loads(m.group(1)) if m else ""


@pytest.fixture(scope="session")
def target() -> Target:
    base = os.environ.get("LIVE_URL", "").strip()
    if not base:
        pytest.skip("LIVE_URL nicht gesetzt")
    if not base.endswith("/"):
        base += "/"
    if not base.startswith("https://") and os.environ.get("LIVE_ALLOW_HTTP") != "1":
        pytest.fail("LIVE_URL muss https sein")

    expect = os.environ.get("LIVE_EXPECT_BUILD", "").strip()
    deadline = time.time() + 300
    while True:   # GitHub Pages braucht nach dem Deploy oft einige Sekunden bis Minuten
        r = http("GET", base + f"?scan={int(time.time())}", headers={"Cache-Control": "no-cache"})
        build = re.search(r'data-build="([a-z0-9]+)"', r.text)
        if r.status == 200 and (not expect or (build and build.group(1) == expect[:8])):
            break
        if time.time() > deadline:
            pytest.fail(f"Build {expect} nicht live unter {base} (Status {r.status}, Build {build and build.group(1)})")
        time.sleep(10)

    report = http("GET", base + "auswertung/")
    sb_url = _config_value(r.text, "supabaseUrl")
    active = os.environ.get("LIVE_ACTIVE") == "1"
    prod = os.environ.get("PROD_SUPABASE_URL", "").strip().rstrip("/")
    if active and (not sb_url or (prod and sb_url.rstrip("/") == prod)):
        active = False   # niemals gegen das echte Projekt oder ohne Datenbank angreifen
    return Target(
        base=base, html=r.text, report_html=report.text if report.status == 200 else "",
        sb_url=sb_url, sb_api=(os.environ.get("LIVE_SUPABASE_OVERRIDE") or sb_url).rstrip("/"),
        key=_config_value(r.text, "supabaseAnonKey"), login_domain=_config_value(r.text, "loginDomain"),
        preview=_config_value(r.text, "preview"), active=active,
    )


@pytest.fixture
def supabase(target):
    if not target.sb_url or not target.key:
        pytest.skip("Seite ohne Supabase")
    return target


@pytest.fixture
def attack(supabase):
    if not supabase.active:
        pytest.skip("Aktive Angriffe nur gegen Vorschauen mit Test-Projekt (LIVE_ACTIVE=1)")
    return supabase


@pytest.fixture
def kasse_token(attack):
    u, p = os.environ.get("LIVE_KASSE_USER"), os.environ.get("LIVE_KASSE_PASSWORD")
    if not (u and p):
        pytest.skip("LIVE_KASSE_USER/LIVE_KASSE_PASSWORD nicht gesetzt")
    return attack.login(u, p)


@pytest.fixture
def admin_token(attack):
    u, p = os.environ.get("LIVE_ADMIN_USER"), os.environ.get("LIVE_ADMIN_PASSWORD")
    if not (u and p):
        pytest.skip("LIVE_ADMIN_USER/LIVE_ADMIN_PASSWORD nicht gesetzt")
    return attack.login(u, p)
