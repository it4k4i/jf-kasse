"""Tests für tools/inject_config.py – Secrets dürfen nie Code einschleusen."""
import base64
import json
import pathlib
import re
import subprocess
import sys

import pytest

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
import inject_config as ic  # noqa: E402

ITEMS = (ROOT / "items.js").read_text(encoding="utf-8")
INDEX = (ROOT / "index.html").read_text(encoding="utf-8")
GOOD = {"KASSE_PASSWORD": "geheim-1234", "SUPABASE_URL": "https://abcd1234.supabase.co",
        "SUPABASE_ANON_KEY": "sb_publishable_abcdefghijklmnopqrstuvwxyz"}


def run_js_config(src: str) -> dict:
    """items.js wirklich in Node ausführen und CONFIG auslesen."""
    code = src + "\nprocess.stdout.write(JSON.stringify(window.CONFIG));"
    out = subprocess.run(["node", "-e", "globalThis.window={};" + code], capture_output=True, text=True, check=True)
    return json.loads(out.stdout)


def jwt(role: str) -> str:
    b = lambda d: base64.urlsafe_b64encode(json.dumps(d).encode()).decode().rstrip("=")
    return f"{b({'alg': 'HS256'})}.{b({'role': role})}.c2lnbmF0dXJlLXNpZ25hdHVyZQ"


def test_passwort_nie_im_klartext_und_hash_stimmt():
    out = ic.inject_items_js(ITEMS, GOOD)
    assert "geheim-1234" not in out
    cfg = run_js_config(out)
    pw = cfg["password"]
    import hashlib
    expect = hashlib.pbkdf2_hmac("sha256", b"geheim-1234", bytes.fromhex(pw["salt"]), pw["iterations"]).hex()
    assert pw["hash"] == expect
    assert pw["iterations"] >= 100_000
    assert cfg["supabaseUrl"] == GOOD["SUPABASE_URL"]


def test_salt_ist_bei_jedem_deploy_neu():
    a = run_js_config(ic.inject_items_js(ITEMS, GOOD))["password"]
    b = run_js_config(ic.inject_items_js(ITEMS, GOOD))["password"]
    assert a["salt"] != b["salt"] and a["hash"] != b["hash"]


def test_ohne_passwort_bricht_der_deploy_ab():
    with pytest.raises(ic.ConfigError):
        ic.inject_items_js(ITEMS, {})


def test_passwort_mit_sonderzeichen_kann_keinen_code_einschleusen():
    evil = '"}; window.__pwn=1; //\n</script><script>alert(1)</script>'
    out = ic.inject_items_js(ITEMS, {"KASSE_PASSWORD": evil})
    assert "__pwn" not in out and "alert" not in out
    run_js_config(out)  # bleibt gültiges JavaScript


@pytest.mark.parametrize("url", [
    'https://x.supabase.co"; alert(1); "', "http://abcd.supabase.co", "https://evil.com",
    "https://abcd.supabase.co.evil.com", "https://abcd.supabase.co/rest/v1", "javascript:alert(1)",
    "https://abcd.supabase.co 'unsafe-inline'",
])
def test_manipulierte_supabase_url_wird_abgelehnt(url):
    with pytest.raises(ic.ConfigError):
        ic.inject_items_js(ITEMS, {**GOOD, "SUPABASE_URL": url})


@pytest.mark.parametrize("key", ['abc"; alert(1);//xxxxxxxxxxxxxxx', "kurz", "a b c d e f g h i j k l m n o p"])
def test_manipulierter_key_wird_abgelehnt(key):
    with pytest.raises(ic.ConfigError):
        ic.inject_items_js(ITEMS, {**GOOD, "SUPABASE_ANON_KEY": key})


@pytest.mark.parametrize("key", ["sb_secret_abcdefghijklmnopqrstuvwxyz", jwt("service_role")])
def test_service_role_key_wird_abgelehnt(key):
    with pytest.raises(ic.ConfigError, match="GEHEIME"):
        ic.inject_items_js(ITEMS, {**GOOD, "SUPABASE_ANON_KEY": key})


def test_anon_jwt_wird_akzeptiert():
    run_js_config(ic.inject_items_js(ITEMS, {**GOOD, "SUPABASE_ANON_KEY": jwt("anon")}))


def test_nur_url_ohne_key_wird_abgelehnt():
    with pytest.raises(ic.ConfigError):
        ic.inject_items_js(ITEMS, {"KASSE_PASSWORD": "x" * 8, "SUPABASE_URL": GOOD["SUPABASE_URL"]})


def test_csp_wird_auf_eigenes_projekt_eingeschraenkt():
    html = ic.inject_index_html(INDEX, GOOD)
    csp = re.search(r'Content-Security-Policy" content="([^"]+)"', html).group(1)
    assert "connect-src 'self' https://abcd1234.supabase.co;" in csp
    assert "*.supabase.co" not in csp


def test_csp_ohne_supabase_nur_self():
    html = ic.inject_index_html(INDEX, {"KASSE_PASSWORD": "x" * 8})
    assert "connect-src 'self';" in html


def test_cli_schreibt_dateien(tmp_path):
    (tmp_path / "items.js").write_text(ITEMS, encoding="utf-8")
    (tmp_path / "index.html").write_text(INDEX, encoding="utf-8")
    r = subprocess.run([sys.executable, str(ROOT / "tools/inject_config.py"), str(tmp_path)],
                       env={"KASSE_PASSWORD": "geheim-1234", "PATH": "/usr/bin:/bin"}, capture_output=True, text=True)
    assert r.returncode == 0, r.stderr
    assert "geheim-1234" not in (tmp_path / "items.js").read_text()
    r = subprocess.run([sys.executable, str(ROOT / "tools/inject_config.py"), str(tmp_path)],
                       env={"PATH": "/usr/bin:/bin"}, capture_output=True, text=True)
    assert r.returncode == 1 and "KASSE_PASSWORD" in r.stderr



def test_login_domain_wird_eingesetzt():
    cfg = run_js_config(ic.inject_items_js(ITEMS, {**GOOD, "KASSE_LOGIN_DOMAIN": "Feuerwehr-Beispiel.de"}))
    assert cfg["loginDomain"] == "feuerwehr-beispiel.de"
    assert run_js_config(ic.inject_items_js(ITEMS, GOOD))["loginDomain"] == ""


@pytest.mark.parametrize("domain", ['x.de"; alert(1)//', "localhost", "evil.de/x", "a b.de", "-x.de", "x." * 130 + "de"])
def test_ungueltige_login_domain_bricht_ab(domain):
    with pytest.raises(ic.ConfigError, match="KASSE_LOGIN_DOMAIN"):
        ic.inject_items_js(ITEMS, {**GOOD, "KASSE_LOGIN_DOMAIN": domain})


def test_kasse_user_standard_und_ungueltig():
    assert run_js_config(ic.inject_items_js(ITEMS, GOOD))["kasseUser"] == "kasse"
    assert run_js_config(ic.inject_items_js(ITEMS, {**GOOD, "KASSE_USER": "Theke@Feuerwehr.de"}))["kasseUser"] == "theke@feuerwehr.de"
    assert run_js_config(ic.inject_items_js(ITEMS, {**GOOD, "KASSE_USER": ""}))["kasseUser"] == ""
    for bad in ['kasse"; alert(1)//', "a b", "<x>"]:
        with pytest.raises(ic.ConfigError, match="KASSE_USER"):
            ic.inject_items_js(ITEMS, {**GOOD, "KASSE_USER": bad})


def test_warnung_bei_schwachem_passwort_mit_auto_login(capfd):
    out = ic.inject_items_js(ITEMS, {**GOOD, "KASSE_PASSWORD": "112233", "KASSE_LOGIN_DOMAIN": "x.de"})
    assert run_js_config(out)["kasseUser"] == "kasse"           # nur Warnung: Build läuft weiter, kein Abbruch
    err = capfd.readouterr().err
    assert err.count("::warning::") == 1 and "kürzer als 10" in err
    ic.inject_items_js(ITEMS, {**GOOD, "KASSE_PASSWORD": "1234567890", "KASSE_LOGIN_DOMAIN": "x.de"})
    assert capfd.readouterr().err == ""                         # nur Ziffern, aber lang genug: keine Warnung
    ic.inject_items_js(ITEMS, {**GOOD, "KASSE_PASSWORD": "Gluehwein-am-Stand-7", "KASSE_LOGIN_DOMAIN": "x.de"})
    assert capfd.readouterr().err == ""
    ic.inject_items_js(ITEMS, {"KASSE_PASSWORD": "1234"})      # ohne Supabase: kein Auto-Login, keine Warnung
    assert capfd.readouterr().err == ""
