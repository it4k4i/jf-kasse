#!/usr/bin/env python3
"""
Baut die Kasse zu EINER einzigen HTML-Datei zusammen (plus Service Worker,
Icon und Manifest). Entwickelt wird weiter in getrennten Dateien.

  * CSS und alle Skripte werden inline eingebettet
  * Secrets werden über inject_config.py eingesetzt
  * Die Content-Security-Policy erlaubt NUR genau diese eingebetteten
    Skripte/Styles (per SHA-256-Hash) – kein 'unsafe-inline'

Aufruf:  python3 tools/build.py [_site]
"""
import base64
import hashlib
import os
import re
import shutil
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import inject_config  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
STATIC = ["icon.svg", "manifest.webmanifest"]


class BuildError(Exception):
    pass


def _csp_hash(text: str) -> str:
    return "'sha256-" + base64.b64encode(hashlib.sha256(text.encode("utf-8")).digest()).decode() + "'"


def _safe_inline(text: str, tag: str) -> str:
    # "</script" bzw. "</style" würde das Tag vorzeitig beenden
    if re.search(rf"</{tag}", text, re.I) or "<!--" in text:
        raise BuildError(f"Eingebetteter Inhalt enthält </{tag} oder <!--")
    return text


PAGES = {
    # Quelle → (Ziel, erwartete Skripte)
    "index.html": ("index.html", 5),
    "auswertung/index.html": ("auswertung/index.html", 4),
}


def build_html(env: dict, build_id: str, preview: str = "", page: str = "index.html") -> str:
    expected_js = PAGES[page][1]
    html = (ROOT / page).read_text(encoding="utf-8")
    html = inject_config.inject_index_html(html, env)
    sources = {
        "items.js": inject_config.inject_items_js((ROOT / "items.js").read_text(encoding="utf-8"), env, preview),
    }
    script_hashes, style_hashes = [], []

    def inline_script(m):
        name = m.group(1)
        code = sources.get(name) or (ROOT / name).read_text(encoding="utf-8")
        code = "\n" + _safe_inline(code, "script").strip() + "\n"
        script_hashes.append(_csp_hash(code))
        return f"<script>{code}</script>"

    def inline_style(m):
        css = "\n" + _safe_inline((ROOT / m.group(1)).read_text(encoding="utf-8"), "style").strip() + "\n"
        style_hashes.append(_csp_hash(css))
        return f"<style>{css}</style>"

    html, n_js = re.subn(r'<script src="(?:\.\./)?([a-z]+\.js)\?v=__BUILD__"></script>', inline_script, html)
    html, n_css = re.subn(r'<link rel="stylesheet" href="(?:\.\./)?([a-z]+\.css)\?v=__BUILD__">', inline_style, html)
    if n_js != expected_js or n_css != 1:
        raise BuildError(f"{page}: erwartet {expected_js} Skripte und 1 Stylesheet, gefunden {n_js} / {n_css}")
    if "__BUILD__" in html:
        raise BuildError("Nicht ersetzter __BUILD__-Platzhalter")

    csp_old = "script-src 'self'; style-src 'self';"
    if csp_old not in html:
        raise BuildError("CSP-Platzhalter nicht gefunden")
    html = html.replace(csp_old, f"script-src {' '.join(script_hashes)}; style-src {' '.join(style_hashes)};")
    html = html.replace("<html lang=\"de\">", f"<html lang=\"de\" data-build=\"{build_id}\">", 1)
    return html


def build(out_dir: str, env: dict, build_id: str, preview: str = "") -> Path:
    out = Path(out_dir)
    if out.exists():
        shutil.rmtree(out)
    out.mkdir(parents=True)
    for page, (target, _) in PAGES.items():
        dest = out / target
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(build_html(env, build_id, preview, page), encoding="utf-8")
    sw = (ROOT / "sw.js").read_text(encoding="utf-8")
    sw = sw.replace("__BUILD__", build_id).replace("__SCOPE__", preview or "main")
    (out / "sw.js").write_text(sw, encoding="utf-8")
    for f in STATIC:
        shutil.copy(ROOT / f, out / f)
    (out / ".nojekyll").write_text("")
    return out


if __name__ == "__main__":
    import argparse
    ap = argparse.ArgumentParser(description="Kasse zu einer Datei bauen")
    ap.add_argument("out", nargs="?", default="_site")
    ap.add_argument("--preview", default="", help="Name der Branch-Vorschau (leer = Hauptseite)")
    ap.add_argument("--build-id", default=os.environ.get("GITHUB_SHA", "local"))
    args = ap.parse_args()
    bid = re.sub(r"[^a-z0-9]", "", args.build_id.lower())[:8] or "local"
    try:
        path = build(args.out, dict(os.environ), bid, args.preview)
    except (BuildError, inject_config.ConfigError) as e:
        print(f"::error::{e}", file=sys.stderr)
        sys.exit(1)
    size = (path / "index.html").stat().st_size
    print(f"Gebaut: {path}/index.html ({size / 1024:.1f} KB), Build {bid}")
