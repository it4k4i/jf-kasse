"""Alle Links in README.md und doc/ müssen auf existierende Dateien und Überschriften zeigen."""
import pathlib
import re

import pytest

ROOT = pathlib.Path(__file__).resolve().parents[2]
FILES = [ROOT / "README.md", *sorted((ROOT / "doc").glob("*.md"))]
LINK = re.compile(r"\]\(([^)\s]+)\)")


def anchors(md: pathlib.Path) -> set[str]:
    """GitHub-Anker aus Überschriften erzeugen."""
    out = set()
    for line in md.read_text(encoding="utf-8").splitlines():
        m = re.match(r"^#{1,6}\s+(.*)", line)
        if m:
            text = re.sub(r"[`*_]", "", m.group(1)).strip().lower()
            text = re.sub(r"[^\w\- ]", "", text)
            out.add(text.replace(" ", "-"))
    return out


@pytest.mark.parametrize("md", FILES, ids=lambda p: str(p.relative_to(ROOT)))
def test_links_zeigen_auf_existierende_ziele(md):
    for target in LINK.findall(md.read_text(encoding="utf-8")):
        if target.startswith(("http://", "https://", "mailto:")):
            continue
        path, _, anchor = target.partition("#")
        dest = (md.parent / path).resolve() if path else md
        assert dest.exists(), f"{md.name}: Link auf fehlende Datei {target}"
        if anchor and dest.suffix == ".md":
            assert anchor in anchors(dest), f"{md.name}: Anker #{anchor} fehlt in {dest.name}"


def test_jedes_doc_ist_verlinkt():
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    index = (ROOT / "doc/README.md").read_text(encoding="utf-8")
    for doc in (ROOT / "doc").glob("*.md"):
        if doc.name == "README.md":
            continue
        assert f"doc/{doc.name}" in readme, f"{doc.name} fehlt im README"
        assert f"({doc.name})" in index, f"{doc.name} fehlt in doc/README.md"
