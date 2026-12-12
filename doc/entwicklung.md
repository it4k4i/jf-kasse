# Entwicklung & Tests

## Tests & Coverage

Alle Tests lokal ausführen:

```sh
pip install pytest pytest-xdist playwright && python -m playwright install chromium
tools/test.sh
```

| Ebene | Was | Werkzeug |
|---|---|---|
| Logik | Rechnen, Validierung, Injection-Eingaben, statische Sicherheitsprüfungen | `node --test` (Coverage ≥ 95 %) |
| Datenbank | RLS-Rechte für anon/fremde/echte Kasse, SQL-Injection, Fälschungsversuche, Constraints | PostgreSQL + `tests/sql` |
| Browser | Bedienung auf Handy & Tablet, Offline/Online, Token-Ablauf, Duplikate, XSS, manipulierter Speicher, CSP | Playwright (Coverage ≥ 90 %) |
| Datenbank-Rollen | `kasse` darf abrechnen, `admin` zusätzlich auswerten, sonst niemand | PostgreSQL + `tests/sql` |
| Deploy | Secret-Injection, service_role-Erkennung, gebaute Einzeldatei, CSP-Hashes, Branch-Vorschauen | pytest |
| Live-Scan | Angriffe gegen das echte Deployment nach jedem Deploy ([Details](sicherheit.md#live-angriffs-scan-nach-jedem-deploy)); der Scanner selbst wird gegen 15 verwundbare Varianten getestet | pytest + Playwright |
| Doku | Alle Links in README und `doc/` zeigen auf existierende Ziele | pytest |

Mit `pytest-xdist` laufen die pytest-Tests parallel (ein Worker pro CPU-Kern); die Browser-Coverage der Worker wird am Ende zusammengeführt.

Der Coverage-Bericht liegt nach jedem Lauf in `coverage/` bzw. als Artefakt in GitHub Actions.

## Projektstruktur

```
index.html          Kasse: Grundgerüst + Content-Security-Policy
app.js              Kasse: Oberfläche
sync.js             Kasse: Supabase-Login, Warteschlange, Preisliste
auswertung/         Auswertung: Seite /auswertung/
report.js           Auswertung: Logik und Diagramme
core.js             Gemeinsame Logik & Validierung (auch für Tests)
items.js            Einstellungen + Fallback-Preisliste
theme.js            Dark Mode vor dem ersten Zeichnen
style.css           Aussehen (inkl. Dark Mode)
sw.js               Offline-Modus
supabase/           schema.sql (Tabellen, Rechte), seed.sql (Startdaten)
tools/build.py      Baut alles zu EINER index.html
tools/build_site.py Baut main + alle Branch-Vorschauen (Deploy)
tools/inject_config.py  Setzt Secrets sicher ein
tests/              unit/, sql/, e2e/, tools/, live/ (Angriffs-Scan)
doc/                Diese Dokumentation
```

Entwickelt wird in getrennten Dateien. Beim Deploy macht `tools/build.py` daraus eine einzige `index.html`. Dadurch hat jedes Gerät immer einen zusammenpassenden Stand. Lokal testen:

```sh
KASSE_PASSWORD=test1234 python3 tools/build.py _site
python3 -m http.server -d _site 8000     # → http://localhost:8000
```

---

[← Zurück zur Übersicht](../README.md) · [Alle Dokumente](README.md)
