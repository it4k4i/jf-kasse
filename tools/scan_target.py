#!/usr/bin/env python3
"""
Bestimmt das Ziel des Live-Scans für den aktuellen Push (Ausgabe für $GITHUB_OUTPUT).
Branch-Name kommt als Umgebungsvariable – nie direkt in ein Shell-Skript eingesetzt.

  main     → Hauptseite, nur PASSIVE Prüfungen (echte Daten!)
  Branch   → /preview/<branch>/, auch AKTIVE Angriffe (Test-Projekt)
"""
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from inject_config import ConfigError, preview_slug  # noqa: E402

branch = os.environ.get("BRANCH", "")
base = os.environ.get("PAGE_URL", "").rstrip("/") + "/"
main = os.environ.get("MAIN_BRANCH", "main")

if branch == main:
    print(f"url={base}\nactive=0\nskip=0")
elif branch.startswith(("dependabot/", "gh-pages")):
    print("url=\nactive=0\nskip=1")
else:
    try:
        print(f"url={base}preview/{preview_slug(branch)}/\nactive=1\nskip=0")
    except ConfigError:
        print("url=\nactive=0\nskip=1")
