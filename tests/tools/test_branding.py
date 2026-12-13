"""Neutraler App-Name: Die Kasse ist nicht nur für den Weihnachtsmarkt.

Der Name des Events steht in der Kasse oben links (aus der Datenbank bzw.
CONFIG.title als Rückfall); App-Name, Tab-Titel und Manifest heißen „Kasse“.
"""
import json
import pathlib
import re

ROOT = pathlib.Path(__file__).resolve().parents[2]


def test_manifest_heisst_kasse():
    manifest = json.loads((ROOT / "manifest.webmanifest").read_text(encoding="utf-8"))
    assert manifest["name"] == "Kasse"
    assert manifest["short_name"] == "Kasse"


def test_seitentitel_heisst_kasse():
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    assert re.findall(r"<title>(.*?)</title>", html) == ["Kasse"]

