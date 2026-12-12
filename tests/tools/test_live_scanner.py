"""
Testet den Live-Sicherheitsscan (tests/live) selbst:
  * gegen ein sicheres Setup → keine Funde
  * gegen absichtlich verwundbare Varianten → der Scan MUSS die Lücke finden
So ist sichergestellt, dass der Scan im Ernstfall nicht einfach „grün“ meldet.
"""
import os
import shutil
import subprocess
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
sys.path.insert(0, str(Path(__file__).parent))
import build  # noqa: E402
from live_mock import Mock  # noqa: E402

SB = "https://kasse-test.supabase.co"
KEY = "sb_publishable_testkey_1234567890abcdef"


@pytest.fixture(scope="module")
def built(tmp_path_factory):
    out = tmp_path_factory.mktemp("live-site")
    build.build(str(out), {"KASSE_PASSWORD": "vorschau-pw-123", "SUPABASE_URL": SB, "SUPABASE_ANON_KEY": KEY,
                           "KASSE_LOGIN_DOMAIN": "test.de"}, "abc12345", "feature-x")
    return out


def scan(site: Path, tmp_path: Path, vulns=(), active=True, prod=""):
    """Startet den Mock und führt tests/live dagegen aus. Rückgabe: (Fehlgeschlagene Tests, Bestandene)."""
    srv, url = Mock(site, vulns).serve()
    junit = tmp_path / "junit.xml"
    env = {**os.environ, "LIVE_URL": f"{url}/site/", "LIVE_ALLOW_HTTP": "1", "LIVE_SUPABASE_OVERRIDE": f"{url}/sb",
           "LIVE_EXPECT_BUILD": "abc12345", "LIVE_ACTIVE": "1" if active else "0", "PROD_SUPABASE_URL": prod,
           "LIVE_KASSE_USER": "kasse", "LIVE_KASSE_PASSWORD": "kasse-pw",
           "LIVE_ADMIN_USER": "admin", "LIVE_ADMIN_PASSWORD": "admin-pw",
           "LIVE_FORBIDDEN_STRINGS": "vorschau-pw-123\nkasse-pw"}
    try:
        subprocess.run([sys.executable, "-m", "pytest", str(ROOT / "tests/live"), "-q", "-p", "no:cacheprovider",
                        f"--junitxml={junit}"], env=env, cwd=ROOT, capture_output=True, text=True, timeout=300)
    finally:
        srv.shutdown()
    failed, passed, skipped = set(), set(), set()
    for case in ET.parse(junit).iter("testcase"):
        name = case.get("name")
        if case.find("failure") is not None or case.find("error") is not None:
            failed.add(name)
        elif case.find("skipped") is not None:
            skipped.add(name)
        else:
            passed.add(name)
    return failed, passed, skipped


def variant(built: Path, tmp_path: Path, change) -> Path:
    site = tmp_path / "site"
    shutil.copytree(built, site)
    change(site)
    return site


def test_sicheres_setup_hat_keine_funde(built, tmp_path):
    failed, passed, skipped = scan(built, tmp_path)
    assert not failed, failed
    assert not skipped, f"Im Scan wurde etwas übersprungen: {skipped}"
    assert len(passed) >= 40


def test_main_modus_greift_nicht_an(built, tmp_path):
    failed, passed, skipped = scan(built, tmp_path, active=False)
    assert not failed
    assert any("anon_kann_keinen_verkauf" in s for s in skipped), "Aktive Angriffe liefen trotz LIVE_ACTIVE=0"


def test_echtes_projekt_wird_nie_angegriffen(built, tmp_path):
    _, _, skipped = scan(built, tmp_path, vulns={"anon_can_insert"}, prod=SB)
    assert any("anon_kann_keinen_verkauf" in s for s in skipped)


@pytest.mark.parametrize("vuln,expected", [
    ("anon_can_insert", "test_anon_kann_keinen_verkauf_eintragen"),
    ("anon_can_write_menu", "test_anon_kann_preise_nicht_aendern"),
    ("signup_enabled", "test_registrierung_ist_abgeschaltet"),
    ("expose_private_schema", "test_anon_kein_zugriff_auf_andere_schemas"),
    ("leak_sales", "test_anon_liest_keine_verkaeufe"),
    ("leak_inactive", "test_anon_sieht_keine_inaktiven_artikel"),
    ("leak_settings", "test_anon_sieht_keine_internen_settings"),
    ("report_for_everyone", "test_kasse_hat_keine_weiteren_rechte"),
    ("no_validation", "test_kasse_manipulierte_verkaeufe"),
])
def test_scanner_findet_datenbank_luecken(built, tmp_path, vuln, expected):
    failed, _, _ = scan(built, tmp_path, vulns={vuln})
    assert any(f.startswith(expected) for f in failed), f"{vuln} nicht erkannt. Fehlgeschlagen: {failed}"


def _weak_csp(site):
    f = site / "index.html"
    f.write_text(f.read_text().replace("script-src ", "script-src 'unsafe-inline' ", 1))


def _wildcard_csp(site):
    f = site / "auswertung/index.html"
    f.write_text(f.read_text().replace(f"connect-src 'self' {SB}", "connect-src 'self' https://*.supabase.co"))


def _leak_key(site):
    f = site / "index.html"
    f.write_text(f.read_text().replace("</body>", "<!-- sb_secret_abcdef -->\n</body>"))


def _leak_password(site):
    f = site / "index.html"
    f.write_text(f.read_text().replace("</body>", "<!-- vorschau-pw-123 -->\n</body>"))


def _expose_source(site):
    (site / "supabase").mkdir()
    shutil.copy(ROOT / "supabase/schema.sql", site / "supabase/schema.sql")


def _weak_hash(site):
    f = site / "index.html"
    f.write_text(f.read_text().replace('"iterations": 200000', '"iterations": 1000'))


@pytest.mark.parametrize("change,expected", [
    (_weak_csp, "test_strenge_csp"),
    (_wildcard_csp, "test_strenge_csp"),
    (_leak_key, "test_keine_geheimnisse_in_der_seite"),
    (_leak_password, "test_keine_geheimnisse_in_der_seite"),
    (_expose_source, "test_keine_internen_dateien_erreichbar"),
    (_weak_hash, "test_passwort_nur_als_starker_hash"),
])
def test_scanner_findet_seiten_luecken(built, tmp_path, change, expected):
    failed, _, _ = scan(variant(built, tmp_path, change), tmp_path, active=False)
    assert any(f.startswith(expected) for f in failed), f"{change.__name__} nicht erkannt. Fehlgeschlagen: {failed}"


@pytest.mark.parametrize("branch,out", [
    ("main", "url=https://x.github.io/repo/\nactive=0\nskip=0"),
    ("feature/Neue-Preise", "url=https://x.github.io/repo/preview/feature-neue-preise/\nactive=1\nskip=0"),
    ("dependabot/npm/x", "url=\nactive=0\nskip=1"),
    ("$(rm -rf /)", "url=https://x.github.io/repo/preview/rm-rf/\nactive=1\nskip=0"),
])
def test_scan_ziel(branch, out):
    r = subprocess.run([sys.executable, str(ROOT / "tools/scan_target.py")], capture_output=True, text=True,
                       env={"BRANCH": branch, "PAGE_URL": "https://x.github.io/repo/", "PATH": os.environ["PATH"]})
    assert r.stdout.strip() == out
