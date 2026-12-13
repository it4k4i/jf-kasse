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
| Logik: Events | Katalog prüfen, Menü je Event, Admin-Änderungen offline mit „letzte gewinnt“, Layout-Editor (verschieben, aufnehmen, entfernen) | `node --test` – `tests/unit/catalog.test.mjs` |
| Datenbank | RLS-Rechte für anon/fremde/echte Kasse, SQL-Injection, Fälschungsversuche, Constraints | PostgreSQL + `tests/sql` |
| Datenbank: Events | Events und `event_items`, `sales.event_id`, Auswertung je Event (`test_events.sql`); Admin-Funktionen, Konfliktregel, Rechte (`test_admin.sql`); Startdaten wiederholbar (`test_seed.sql`) | PostgreSQL + `tests/sql` |
| Browser | Bedienung auf Handy & Tablet, Offline/Online, Token-Ablauf, Duplikate, XSS, manipulierter Speicher, CSP | Playwright (Coverage ≥ 90 %) |
| Browser: Events | Event-Name oben links, Auswahl bei mehreren Events, Wechsel, offline, Datenbank ohne Events (`test_events.py`) | Playwright |
| Datenbank-Rollen | `kasse` darf abrechnen, `admin` zusätzlich auswerten und bearbeiten, sonst niemand | PostgreSQL + `tests/sql` |
| Deploy | Secret-Injection, service_role-Erkennung, gebaute Einzeldatei, CSP-Hashes, Branch-Vorschauen | pytest |
| Live-Scan | Angriffe gegen das echte Deployment nach jedem Deploy ([Details](sicherheit.md#live-angriffs-scan-nach-jedem-deploy)); der Scanner selbst wird gegen 15 verwundbare Varianten getestet | pytest + Playwright |
| Doku | Alle Links in README und `doc/` zeigen auf existierende Ziele, jedes Dokument ist verlinkt | pytest |
| Name | App-Name und Seitentitel neutral „Kasse“ (`tests/tools/test_branding.py`) | pytest |

Mit `pytest-xdist` laufen die pytest-Tests parallel (ein Worker pro CPU-Kern); die Browser-Coverage der Worker wird am Ende zusammengeführt.

Der Coverage-Bericht liegt nach jedem Lauf in `coverage/` bzw. als Artefakt in GitHub Actions.

Einzelne Ebenen gezielt starten:

```sh
node --test tests/unit/*.test.mjs                 # Logik
tests/sql/run.sh                                  # Datenbank (nutzt $DATABASE_URL, falls gesetzt)
python3 -m pytest tests/e2e/test_events.py -q     # ein Browser-Test
python3 -m pytest tests/tools -q -n auto          # Werkzeuge und Doku, parallel
```

SQL-Tests laufen jeweils in einer Transaktion, die am Ende zurückgerollt wird. Gemeinsame Helfer (`kasse_test.fails`, `kasse_test.works`, `kasse_test.eq` …) stehen in `tests/sql/helpers.sql` und werden per `\ir helpers.sql` eingebunden. Eine neue Testdatei muss in `tests/sql/run.sh` eingetragen werden.

## Arbeitsweise: Test zuerst (TDD)

Jede Änderung am Verhalten entsteht testgetrieben:

1. **Test schreiben**, der das gewünschte Verhalten beschreibt, auf der passenden Ebene (Logik, Datenbank, Browser).
2. **Testen → rot.** Der Test muss aus dem richtigen Grund fehlschlagen.
3. **Minimaler Code**, bis der Test grün ist.
4. **Testen → grün.**
5. **Aufräumen** (Refactoring) ohne Verhaltensänderung, dann erneut **alle Tests → grün.**

Erst dann committen. Ein roter Test verhindert ohnehin jeden Deploy.

## Projektstruktur

```
index.html          Kasse: Grundgerüst + Content-Security-Policy
app.js              Kasse: Oberfläche, Event-Auswahl
sync.js             Kasse: Supabase-Login, Warteschlange, Preisliste und Events
auswertung/         Auswertung: Seite /auswertung/
report.js           Auswertung: Logik und Diagramme
core.js             Gemeinsame Logik & Validierung (auch für Tests): Verkauf,
                    Katalog/Events, Admin-Änderungen, Layout-Editor
items.js            Einstellungen + Fallback-Preisliste
theme.js            Dark Mode vor dem ersten Zeichnen
style.css           Aussehen (inkl. Dark Mode)
sw.js               Offline-Modus
supabase/           schema.sql (Tabellen, Rechte, Admin-Funktionen),
                    seed.sql (Startdaten inkl. Event „weihnachtsmarkt“)
tools/build.py      Baut alles zu EINER index.html
tools/build_site.py Baut main + alle Branch-Vorschauen (Deploy)
tools/inject_config.py  Setzt Secrets sicher ein
tests/unit/         core.test.mjs, catalog.test.mjs (Events, Admin, Layout)
tests/sql/          helpers.sql + test_security/report/events/admin/seed.sql
tests/e2e/          Browser: test_kasse, test_events, test_report, test_build …
tests/tools/        Build, Secrets, Doku-Links, Live-Scanner
tests/live/         Angriffs-Scan gegen die echte Seite
doc/                Diese Dokumentation
```

Entwickelt wird in getrennten Dateien. Beim Deploy macht `tools/build.py` daraus eine einzige `index.html`. Dadurch hat jedes Gerät immer einen zusammenpassenden Stand. Lokal testen:

```sh
KASSE_PASSWORD=test1234 python3 tools/build.py _site
python3 -m http.server -d _site 8000     # → http://localhost:8000
```

---

[← Zurück zur Übersicht](../README.md) · [Alle Dokumente](README.md)
