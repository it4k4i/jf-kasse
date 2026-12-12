"""
Testet tools/build_site.py mit einem echten Git-Repo samt Remote und mehreren Branches.
"""
import os
import pathlib
import re
import shutil
import subprocess
import sys

import pytest

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
import build_site  # noqa: E402
import inject_config  # noqa: E402

PROD = "https://echtesprojekt.supabase.co"
TEST = "https://testprojekt.supabase.co"
KEY = "sb_publishable_abcdefghijklmnopqrstuvwxyz"
IGNORE = shutil.ignore_patterns(".git", "_site", "coverage", "__pycache__", ".pytest_cache", "tests")


def sh(cwd, *args):
    return subprocess.run(args, cwd=cwd, check=True, capture_output=True, text=True).stdout


@pytest.fixture
def repo(tmp_path, monkeypatch):
    """Bare-Remote + Klon mit main, einem Feature-Branch, einem Dependabot-Branch."""
    env = {"GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@t", "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@t"}
    for k, v in env.items():
        monkeypatch.setenv(k, v)
    remote, work = tmp_path / "remote.git", tmp_path / "work"
    sh(tmp_path, "git", "init", "-q", "--bare", "-b", "main", str(remote))
    shutil.copytree(ROOT, work, ignore=IGNORE)
    sh(work, "git", "init", "-q", "-b", "main")
    sh(work, "git", "add", "-A")
    sh(work, "git", "commit", "-qm", "main")
    sh(work, "git", "remote", "add", "origin", str(remote))
    sh(work, "git", "push", "-q", "origin", "main")

    sh(work, "git", "checkout", "-qb", "feature/Neue-Preise")
    items = (work / "items.js").read_text().replace('name: "Kinderpunsch"', 'name: "Kinderpunsch NEU"')
    (work / "items.js").write_text(items)
    sh(work, "git", "commit", "-qam", "feature")
    sh(work, "git", "push", "-q", "origin", "feature/Neue-Preise")

    sh(work, "git", "checkout", "-qb", "dependabot/actions/x", "main")
    sh(work, "git", "push", "-q", "origin", "dependabot/actions/x")
    sh(work, "git", "checkout", "-q", "main")
    sh(work, "git", "fetch", "-q", "origin")

    monkeypatch.chdir(work)
    monkeypatch.setenv("SKIP_CHECKS", "1")
    monkeypatch.setenv("KASSE_PASSWORD", "echtes-pw")
    monkeypatch.setenv("SUPABASE_URL", PROD)
    monkeypatch.setenv("SUPABASE_ANON_KEY", KEY)
    monkeypatch.setenv("KASSE_PASSWORD_PREVIEW", "test-pw")
    monkeypatch.setenv("SUPABASE_URL_PREVIEW", TEST)
    monkeypatch.setenv("SUPABASE_ANON_KEY_PREVIEW", KEY)
    return work


def read(p):
    return pathlib.Path(p).read_text(encoding="utf-8")


def test_main_und_vorschau_werden_getrennt_gebaut(repo):
    build_site.main("_site")
    main_html = read(repo / "_site/index.html")
    prev_html = read(repo / "_site/preview/feature-neue-preise/index.html")

    # main: echtes Projekt, keine Vorschau
    assert f"connect-src 'self' {PROD};" in main_html
    assert 'preview: ""' in main_html
    assert "Kinderpunsch NEU" not in main_html

    # Vorschau: eigener Code, Test-Projekt, NIE das echte Projekt
    assert "Kinderpunsch NEU" in prev_html
    assert f"connect-src 'self' {TEST};" in prev_html
    assert PROD not in prev_html
    assert 'preview: "feature-neue-preise"' in prev_html
    assert "jfw-kasse-feature-neue-preise-" in read(repo / "_site/preview/feature-neue-preise/sw.js")
    assert "jfw-kasse-main-" in read(repo / "_site/sw.js")

    # Dependabot wird nicht veröffentlicht, Übersicht ist vorhanden
    assert not (repo / "_site/preview/dependabot-actions-x").exists()
    index = read(repo / "_site/preview/index.html")
    assert "feature/Neue-Preise" in index and "./feature-neue-preise/" in index
    assert "dependabot" not in index
    # Arbeitskopien werden aufgeräumt
    assert sh(repo, "git", "worktree", "list").count("\n") == 1


def test_verschiedene_passwoerter_fuer_main_und_vorschau(repo):
    build_site.main("_site")
    import hashlib, json
    def pw(path):
        m = re.search(r"password: (\{.*?\})", read(path))
        return json.loads(m.group(1))
    def ok(cfg, plain):
        return hashlib.pbkdf2_hmac("sha256", plain.encode(), bytes.fromhex(cfg["salt"]), cfg["iterations"]).hex() == cfg["hash"]
    assert ok(pw(repo / "_site/index.html"), "echtes-pw")
    assert ok(pw(repo / "_site/preview/feature-neue-preise/index.html"), "test-pw")


def test_vorschau_ohne_test_secrets_laeuft_ohne_datenbank(repo, monkeypatch):
    monkeypatch.delenv("SUPABASE_URL_PREVIEW")
    monkeypatch.delenv("SUPABASE_ANON_KEY_PREVIEW")
    build_site.main("_site")
    prev = read(repo / "_site/preview/feature-neue-preise/index.html")
    assert PROD not in prev and 'supabaseUrl: ""' in prev
    assert "connect-src 'self';" in prev


def test_echtes_projekt_als_vorschau_wird_verweigert(repo, monkeypatch):
    monkeypatch.setenv("SUPABASE_URL_PREVIEW", PROD + "/")
    with pytest.raises(inject_config.ConfigError, match="NICHT das echte"):
        build_site.main("_site")


def test_rote_branches_werden_nicht_veroeffentlicht(repo, monkeypatch):
    feature_sha = sh(repo, "git", "rev-parse", "origin/feature/Neue-Preise").strip()
    monkeypatch.setattr(build_site, "tests_green", lambda sha: sha != feature_sha)
    build_site.main("_site")
    assert (repo / "_site/index.html").exists()
    assert not (repo / "_site/preview/feature-neue-preise").exists()


def test_ohne_gruenen_main_hinweisseite_und_trotzdem_vorschauen(repo, monkeypatch):
    feature_sha = sh(repo, "git", "rev-parse", "origin/feature/Neue-Preise").strip()
    monkeypatch.setattr(build_site, "tests_green", lambda sha: sha == feature_sha)
    build_site.main("_site")
    assert "noch nicht freigegeben" in read(repo / "_site/index.html")
    assert "Kinderpunsch NEU" in read(repo / "_site/preview/feature-neue-preise/index.html")


def test_roter_main_nimmt_letzten_gruenen_stand(repo, monkeypatch):
    green = sh(repo, "git", "rev-parse", "main").strip()
    (repo / "items.js").write_text((repo / "items.js").read_text().replace('name: "Apfelglühwein"', 'name: "KAPUTT"'))
    sh(repo, "git", "commit", "-qam", "roter commit")
    sh(repo, "git", "push", "-q", "origin", "main")
    sh(repo, "git", "fetch", "-q", "origin")
    red = sh(repo, "git", "rev-parse", "main").strip()
    monkeypatch.setattr(build_site, "tests_green", lambda sha: sha != red)
    build_site.main("_site")
    html = read(repo / "_site/index.html")
    assert "KAPUTT" not in html and "Apfelglühwein" in html
    assert f'data-build="{green[:8]}"' in html


def test_vorschau_build_bekommt_keine_echten_secrets(monkeypatch):
    for k, v in {"KASSE_PASSWORD": "echt", "SUPABASE_URL": PROD, "SUPABASE_ANON_KEY": "echter-key-xxxxxxxxxxxxxxxx",
                 "GH_TOKEN": "ghs_geheim", "SUPABASE_URL_PREVIEW": "", "KASSE_PASSWORD_PREVIEW": ""}.items():
        monkeypatch.setenv(k, v)
    env = build_site.env_for("preview")
    assert "GH_TOKEN" not in env
    assert env["SUPABASE_URL"] == "" and env["SUPABASE_ANON_KEY"] == ""
    assert "echter-key" not in str(env)


@pytest.mark.parametrize("branch,slug", [
    ("feature/Neue-Preise", "feature-neue-preise"),
    ("Feature/Neue Preise", "feature-neue-preise"),
    ("fix/Glühwein", "fix-gl-hwein"),
    ("../../etc/passwd", "etc-passwd"),
    ('x"><script>', "x-script"),
])
def test_branch_namen_werden_sicher(branch, slug):
    assert inject_config.preview_slug(branch) == slug


@pytest.mark.parametrize("branch", ["", "///", "ü"])
def test_unbrauchbare_branch_namen(branch):
    with pytest.raises(inject_config.ConfigError):
        inject_config.preview_slug(branch)


def test_branch_name_mit_html_in_uebersicht_escaped(tmp_path):
    build_site.write_index(tmp_path, [('x"><img src=x onerror=alert(1)>', "x-img", "a" * 40)])
    page = read(tmp_path / "preview/index.html")
    assert "<img" not in page and "&lt;img" in page
