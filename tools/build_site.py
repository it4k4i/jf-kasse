#!/usr/bin/env python3
"""
Baut die komplette GitHub-Pages-Seite aus ALLEN Branches:

  /                     → Branch main: echte Kasse, echte Supabase
  /preview/<branch>/    → jeder andere Branch: Test-Supabase, getrennter Speicher
  /preview/             → Übersicht aller Vorschauen

Sicherheitsregeln:
  * Ein Branch wird nur veröffentlicht, wenn seine Tests grün sind.
  * Ist der neueste main-Commit nicht grün, wird der letzte GRÜNE main-Commit
    veröffentlicht. Gibt es noch keinen, steht dort eine Hinweisseite.
  * Vorschauen bekommen NIE die echten Supabase-Zugangsdaten. Ohne eigene
    Test-Secrets laufen sie ganz ohne Datenbank.
  * Jeder Branch wird mit seinem EIGENEN Code gebaut (git worktree) und bekommt
    nur die Secrets, die er braucht.

Aufruf (in GitHub Actions):  python tools/build_site.py _site
Lokal ohne GitHub-API:       SKIP_CHECKS=1 python tools/build_site.py _site
"""
import html
import json
import os
import shutil
import subprocess
import sys
import tempfile
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from inject_config import ConfigError, preview_slug  # noqa: E402

MAIN = os.environ.get("MAIN_BRANCH", "main")
SKIP_PREFIXES = ("dependabot/", "gh-pages")


def git(*args: str) -> str:
    return subprocess.run(["git", *args], check=True, capture_output=True, text=True).stdout


def list_branches() -> dict[str, str]:
    """Remote-Branches → Commit-SHA"""
    out = git("for-each-ref", "--format=%(refname:lstrip=3) %(objectname)", "refs/remotes/origin")
    result = {}
    for line in out.splitlines():
        name, sha = line.rsplit(" ", 1)
        if name and name != "HEAD":
            result[name] = sha
    return result


def tests_green(sha: str) -> bool:
    """Prüft über die GitHub-API, ob der Job „test“ für diesen Commit erfolgreich war."""
    if os.environ.get("SKIP_CHECKS") == "1":
        return True
    repo, token = os.environ["GITHUB_REPOSITORY"], os.environ["GH_TOKEN"]
    req = urllib.request.Request(
        f"https://api.github.com/repos/{repo}/commits/{sha}/check-runs?check_name=test&per_page=50",
        headers={"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json",
                 "X-GitHub-Api-Version": "2022-11-28"},
    )
    with urllib.request.urlopen(req, timeout=20) as r:
        runs = json.load(r).get("check_runs", [])
    return any(run.get("conclusion") == "success" for run in runs)


MAIN_LOOKBACK = 30


def last_green(branch_ref: str) -> str | None:
    """Neuester Commit des Branches mit grünen Tests (höchstens MAIN_LOOKBACK zurück)."""
    for sha in git("rev-list", f"--max-count={MAIN_LOOKBACK}", branch_ref).split():
        if tests_green(sha):
            return sha
    return None


def write_placeholder(out: Path) -> None:
    out.mkdir(parents=True, exist_ok=True)
    (out / "index.html").write_text("""<!doctype html>
<html lang="de">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'">
  <meta name="robots" content="noindex, nofollow">
  <title>Kasse – noch nicht freigegeben</title>
</head>
<body>
  <h1>Kasse noch nicht freigegeben</h1>
  <p>Auf dem Branch main gibt es noch keinen Stand mit bestandenen Tests.</p>
  <p><a href="./preview/">Zu den Branch-Vorschauen</a></p>
</body>
</html>
""", encoding="utf-8")
    (out / ".nojekyll").write_text("")


def env_for(kind: str) -> dict:
    """Minimale Umgebung für den Build – nur die Secrets, die dieser Build braucht."""
    base = {"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "HOME": os.environ.get("HOME", "/tmp"),
            "KASSE_LOGIN_DOMAIN": os.environ.get("KASSE_LOGIN_DOMAIN", ""),
            "KASSE_USER": os.environ.get("KASSE_USER", "kasse")}
    e = os.environ
    if kind == "main":
        return {**base, "KASSE_PASSWORD": e.get("KASSE_PASSWORD", ""),
                "SUPABASE_URL": e.get("SUPABASE_URL", ""), "SUPABASE_ANON_KEY": e.get("SUPABASE_ANON_KEY", "")}
    url = e.get("SUPABASE_URL_PREVIEW", "").strip()
    if url and url.rstrip("/") == e.get("SUPABASE_URL", "").strip().rstrip("/"):
        raise ConfigError("SUPABASE_URL_PREVIEW darf NICHT das echte Projekt sein")
    return {**base,
            "KASSE_PASSWORD": e.get("KASSE_PASSWORD_PREVIEW") or e.get("KASSE_PASSWORD", ""),
            "SUPABASE_URL": url, "SUPABASE_ANON_KEY": e.get("SUPABASE_ANON_KEY_PREVIEW", "") if url else ""}


def build_ref(sha: str, out: Path, env: dict, preview: str = "") -> None:
    wt = Path(tempfile.mkdtemp(prefix="kasse-wt-"))
    shutil.rmtree(wt)
    git("worktree", "add", "--detach", str(wt), sha)
    try:
        cmd = [sys.executable, str(wt / "tools" / "build.py"), str(out), "--build-id", sha]
        if preview:
            cmd += ["--preview", preview]
        subprocess.run(cmd, env=env, check=True, cwd=wt)
    finally:
        git("worktree", "remove", "--force", str(wt))


def write_index(out: Path, previews: list[tuple[str, str, str]]) -> None:
    rows = "\n".join(
        f'    <li><a href="./{html.escape(slug)}/">{html.escape(branch)}</a> '
        f'<small>({html.escape(sha[:8])})</small></li>'
        for branch, slug, sha in previews
    ) or "    <li>Keine Vorschauen vorhanden.</li>"
    page = f"""<!doctype html>
<html lang="de">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'">
  <meta name="robots" content="noindex, nofollow">
  <title>Kasse – Branch-Vorschauen</title>
</head>
<body>
  <h1>Branch-Vorschauen</h1>
  <p>Nur zum Testen – Verkäufe landen in der Test-Datenbank. <a href="../">Zur echten Kasse</a></p>
  <ul>
{rows}
  </ul>
</body>
</html>
"""
    (out / "preview").mkdir(parents=True, exist_ok=True)
    (out / "preview" / "index.html").write_text(page, encoding="utf-8")


def main(out_dir: str) -> int:
    out = Path(out_dir).resolve()
    if out.exists():
        shutil.rmtree(out)
    branches = list_branches()
    if MAIN not in branches:
        raise ConfigError(f"Branch {MAIN} nicht gefunden")

    # 1. Hauptseite – nur ein grüner Stand
    head = branches.pop(MAIN)
    main_sha = head if tests_green(head) else last_green(f"origin/{MAIN}")
    if main_sha is None:
        print(f"::warning::Auf {MAIN} gibt es noch keinen grünen Stand – Hinweisseite statt Kasse")
        write_placeholder(out)
    else:
        if main_sha != head:
            print(f"::warning::{MAIN} ({head[:8]}) ist nicht grün – veröffentliche letzten grünen Stand {main_sha[:8]}")
        build_ref(main_sha, out, env_for("main"))
        print(f"✔ {MAIN} ({main_sha[:8]}) → /")

    # 2. Vorschauen
    preview_env = env_for("preview")
    published, used = [], set()
    for branch, sha in sorted(branches.items()):
        if branch.startswith(SKIP_PREFIXES):
            continue
        try:
            slug = preview_slug(branch)
        except ConfigError as e:
            print(f"::warning::{e}")
            continue
        if slug in used:
            print(f"::warning::Branch {branch} übersprungen: Name kollidiert mit anderer Vorschau ({slug})")
            continue
        if not tests_green(sha):
            print(f"::warning::Branch {branch} übersprungen: Tests nicht grün ({sha[:8]})")
            continue
        try:
            build_ref(sha, out / "preview" / slug, preview_env, slug)
        except subprocess.CalledProcessError:
            print(f"::warning::Branch {branch} konnte nicht gebaut werden (zu alt für Vorschauen?)")
            continue
        used.add(slug)
        published.append((branch, slug, sha))
        print(f"✔ {branch} → /preview/{slug}/")

    write_index(out, published)
    print(f"Supabase in Vorschauen: {'Test-Projekt' if preview_env['SUPABASE_URL'] else 'aus (keine Test-Secrets)'}")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv[1] if len(sys.argv) > 1 else "_site"))
    except ConfigError as e:
        print(f"::error::{e}", file=sys.stderr)
        sys.exit(1)
