#!/usr/bin/env python3
"""
Setzt beim Deploy die Werte aus den GitHub-Secrets in die gebaute Seite ein.

  KASSE_PASSWORD      Pflicht. Wird NIE im Klartext eingesetzt, sondern als
                      PBKDF2-SHA256-Hash mit zufälligem Salt (neu bei jedem Deploy).
  SUPABASE_URL        optional, z. B. https://abcd1234.supabase.co
  SUPABASE_ANON_KEY   optional, anon- bzw. publishable-Key (NIE den service_role-Key!)
  KASSE_LOGIN_DOMAIN  optional, z. B. feuerwehr-beispiel.de → Login nur mit Benutzername
  KASSE_USER          optional, Standard "kasse": automatische Anmeldung nach der PIN-Eingabe

Alle Werte werden streng geprüft und als JSON-Strings eingesetzt, damit ein
Secret niemals JavaScript-Code einschleusen kann.

Aufruf:  python3 tools/inject_config.py _site
"""
import hashlib
import json
import os
import re
import secrets
import sys
from pathlib import Path

ITERATIONS = 200_000
URL_RE = re.compile(r"^https://[a-z0-9-]+\.supabase\.co/?$")
KEY_RE = re.compile(r"^[A-Za-z0-9._-]{20,}$")
DOMAIN_RE = re.compile(r"^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$")


class ConfigError(Exception):
    pass


def password_config(password: str, salt: bytes | None = None, iterations: int = ITERATIONS) -> dict:
    if not password or len(password) < 4:
        raise ConfigError("KASSE_PASSWORD fehlt oder ist kürzer als 4 Zeichen")
    salt = salt or secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations)
    return {"salt": salt.hex(), "hash": digest.hex(), "iterations": iterations}


def check_supabase(url: str, key: str) -> tuple[str, str]:
    url, key = (url or "").strip(), (key or "").strip()
    if not url and not key:
        return "", ""
    if not URL_RE.match(url):
        raise ConfigError("SUPABASE_URL muss so aussehen: https://<projekt>.supabase.co")
    if not KEY_RE.match(key):
        raise ConfigError("SUPABASE_ANON_KEY hat ein ungültiges Format")
    if key.startswith("sb_secret_") or _jwt_role(key) == "service_role":
        raise ConfigError("Das ist der GEHEIME service_role-Key! Nur den anon/publishable Key verwenden.")
    return url.rstrip("/"), key


def check_domain(domain: str) -> str:
    d = (domain or "").strip().lower()
    if d and not DOMAIN_RE.match(d):
        raise ConfigError("KASSE_LOGIN_DOMAIN muss eine Domain sein, z. B. feuerwehr-beispiel.de")
    return d


USER_RE = re.compile(r"^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?(?:@[a-z0-9.-]+\.[a-z]{2,63})?$")


def check_kasse_user(user: str) -> str:
    u = (user or "").strip().lower()
    if u and not USER_RE.match(u):
        raise ConfigError("KASSE_USER muss ein Benutzername (z. B. kasse) oder eine E-Mail sein")
    return u


def password_warnings(pw: str) -> list[str]:
    """Mit Auto-Login ist das Kassen-Passwort auch das Supabase-Passwort – Hinweis bei schwachen Passwörtern."""
    out = []
    if len(pw) < 10:
        out.append("KASSE_PASSWORD ist kürzer als 10 Zeichen – mit Auto-Login ist es auch das Supabase-Passwort von 'kasse'.")
    if pw.isdigit():
        out.append("KASSE_PASSWORD besteht nur aus Ziffern – lässt sich aus dem Hash in der Seite schnell erraten.")
    return out


def _jwt_role(key: str) -> str | None:
    import base64
    parts = key.split(".")
    if len(parts) != 3:
        return None
    try:
        pad = parts[1] + "=" * (-len(parts[1]) % 4)
        return json.loads(base64.urlsafe_b64decode(pad)).get("role")
    except Exception:
        return None


def _replace_once(src: str, pattern: str, value: str, label: str) -> str:
    new, n = re.subn(pattern, lambda m: m.group(1) + value, src, count=1)
    if n != 1:
        raise ConfigError(f"Platzhalter für {label} nicht gefunden")
    return new


SLUG_RE = re.compile(r"^[a-z0-9-]{1,40}$")


def preview_slug(branch: str) -> str:
    """Branch-Name → sicherer Verzeichnis-/Speichername, z. B. "feature/Neue Preise" → "feature-neue-preise"."""
    slug = re.sub(r"[^a-z0-9]+", "-", (branch or "").lower()).strip("-")[:40].strip("-")
    if not SLUG_RE.match(slug):
        raise ConfigError(f"Ungültiger Branch-Name für Vorschau: {branch!r}")
    return slug


def inject_items_js(src: str, env: dict, preview: str = "") -> str:
    pw = password_config(env.get("KASSE_PASSWORD", ""))
    url, key = check_supabase(env.get("SUPABASE_URL", ""), env.get("SUPABASE_ANON_KEY", ""))
    src = _replace_once(src, r"(password:\s*)\{[^}]*\}", json.dumps(pw), "password")
    src = _replace_once(src, r'(supabaseUrl:\s*)""', json.dumps(url), "supabaseUrl")
    src = _replace_once(src, r'(supabaseAnonKey:\s*)""', json.dumps(key), "supabaseAnonKey")
    domain = check_domain(env.get("KASSE_LOGIN_DOMAIN", ""))
    src = _replace_once(src, r'(loginDomain:\s*)""', json.dumps(domain), "loginDomain")
    kasse_user = check_kasse_user(env.get("KASSE_USER", "kasse"))
    src = _replace_once(src, r'(kasseUser:\s*)"[^"]*"', json.dumps(kasse_user), "kasseUser")
    if url and (domain or "@" in kasse_user):
        for _ in password_warnings(env.get("KASSE_PASSWORD", "")):
            print("::warning::Passwortanforderungen nicht erfüllt.", file=sys.stderr)
    if preview:
        if not SLUG_RE.match(preview):
            raise ConfigError("Ungültiger Vorschau-Name")
        src = _replace_once(src, r'(preview:\s*)""', json.dumps(preview), "preview")
    return src


def inject_index_html(src: str, env: dict) -> str:
    url, _ = check_supabase(env.get("SUPABASE_URL", ""), env.get("SUPABASE_ANON_KEY", ""))
    # CSP auf genau das eigene Supabase-Projekt einschränken (oder ganz sperren)
    target = url if url else ""
    new = src.replace("connect-src 'self' https://*.supabase.co", f"connect-src 'self' {target}".rstrip())
    if new == src:
        raise ConfigError("CSP-Platzhalter in index.html nicht gefunden")
    return new


def main(site_dir: str) -> None:
    site = Path(site_dir)
    env = dict(os.environ)
    items = site / "items.js"
    index = site / "index.html"
    items.write_text(inject_items_js(items.read_text(encoding="utf-8"), env), encoding="utf-8")
    index.write_text(inject_index_html(index.read_text(encoding="utf-8"), env), encoding="utf-8")
    print("Passwort-Hash eingesetzt (PBKDF2, neues Salt).")
    print("Supabase:", "aktiv" if env.get("SUPABASE_URL") else "nicht eingerichtet")


if __name__ == "__main__":
    try:
        main(sys.argv[1] if len(sys.argv) > 1 else "_site")
    except ConfigError as e:
        print(f"::error::{e}", file=sys.stderr)
        sys.exit(1)
