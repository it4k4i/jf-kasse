"""Gemeinsame Einstellungen für die Werkzeug-Tests."""
import pytest


@pytest.fixture(autouse=True)
def _ausgabe_abfangen(capfd):
    """Die Tests spielen absichtlich Fehlerfälle durch („main ist rot“ …). Deren
    ::warning::-Zeilen würden in GitHub Actions sonst als echte Hinweise erscheinen,
    auch wenn pytest mit -s läuft. capfd fängt auch die Ausgabe von Unterprozessen ab."""
    yield capfd
    capfd.readouterr()   # gelesen = verworfen, sonst gibt pytest -s sie am Ende doch aus
