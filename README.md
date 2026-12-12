# Kasse – Jugendfeuerwehr Weihnachtsmarkt

Touch-Kasse für Tablet und Handy. Läuft auf **GitHub Pages**, speichert Verkäufe optional in **Supabase** und funktioniert **auch ohne Internet** weiter.

- Artikel antippen, Pfand wird automatisch berechnet, Pfand-Rückgabe, Rückgeld
- Preise im Notfall direkt auf dem Gerät ändern
- Passwortsperre (PIN-Pad), Dark Mode, Bildschirm bleibt an, als App installierbar
- Mit Supabase: zentrale Preisliste und Protokoll jedes Verkaufs (Uhrzeit, Artikel, Menge)
- Offline-fähig: Verkäufe werden lokal gepuffert und automatisch nachgesendet
- **Branch-Vorschauen:** jeder Branch ist vor dem Merge online testbar, mit eigener Test-Datenbank

---

## Inhalt

1. [Einrichtung](#einrichtung)
2. [Bedienung](#bedienung)
3. [Preise anpassen](#preise-anpassen)
4. [Auswertung](#auswertung)
5. [Branch-Vorschauen](#branch-vorschauen)
6. [Sicherheit](#sicherheit)
7. [Tests & Coverage](#tests--coverage)
8. [Projektstruktur & Entwicklung](#projektstruktur--entwicklung)

---

## Einrichtung

### 1. Supabase (optional, für Preisliste + Verkaufsprotokoll)

Ohne Supabase läuft die Kasse mit der Preisliste aus `items.js` und speichert nichts.

1. Auf [supabase.com](https://supabase.com) ein neues Projekt anlegen, Region **Central EU (Frankfurt)**.
2. **SQL Editor** öffnen, den Inhalt von [`supabase/schema.sql`](supabase/schema.sql) einfügen und ausführen.
3. In [`supabase/seed.sql`](supabase/seed.sql) ganz unten `kasse@example.com` durch die E-Mail des Kassen-Benutzers ersetzen (klein geschrieben). Dann ebenfalls ausführen.
4. **Authentication → Users → Add user**: einen Benutzer mit genau dieser E-Mail und einem **starken Passwort** anlegen („Auto Confirm“ aktivieren).
5. **Authentication → Sign In / Providers**: die Selbst-Registrierung („Allow new users to sign up“) **ausschalten**.
6. **Project Settings → API Keys**: die **Project URL** und den **anon**- bzw. **publishable**-Key kopieren.
   ⚠️ Niemals den `service_role`- bzw. `secret`-Key verwenden. Der Deploy bricht ab, falls er es doch erkennt.

> Kostenloser Tarif: Supabase pausiert Projekte nach etwa einer Woche ohne Nutzung. Die Daten bleiben erhalten, du bekommst vorher eine Warn-Mail. **Am Tag vor dem Markt** im Dashboard prüfen und gegebenenfalls „Resume project“ klicken. Die Kasse läuft auch bei pausiertem Projekt weiter und sendet die Verkäufe später nach.

### 2. GitHub

1. Repository anlegen und alle Dateien auf den Branch `main` pushen.
2. **Settings → Secrets and variables → Actions → New repository secret**:

   | Secret | Inhalt | Pflicht |
   |---|---|---|
   | `KASSE_PASSWORD` | PIN/Passwort für das Sperr-Pad | ja |
   | `SUPABASE_URL` | z. B. `https://abcd1234.supabase.co` | nur mit Supabase |
   | `SUPABASE_ANON_KEY` | anon- bzw. publishable-Key | nur mit Supabase |
   | `SUPABASE_URL_PREVIEW` | URL des **Test**-Projekts für Branch-Vorschauen | optional |
   | `SUPABASE_ANON_KEY_PREVIEW` | Key des Test-Projekts | optional |
   | `KASSE_PASSWORD_PREVIEW` | eigenes Passwort für Vorschauen (sonst wie oben) | optional |

3. **Settings → Pages → Build and deployment → Source: „GitHub Actions“**.
4. Pushen (oder unter *Actions* den Workflow „Test & Deploy“ manuell starten).
   Die Adresse steht danach unter *Settings → Pages*.

Bei jedem Push passiert:

**alle Tests → Build von `main` und allen grünen Branches → Veröffentlichen.**

Schlägt ein Test fehl, geht nichts online.

### 3. Jedes Kassen-Gerät (einmalig)

1. Seite öffnen und das Passwort eingeben.
2. Oben auf den **farbigen Punkt** tippen und sich mit dem Supabase-Kassen-Benutzer anmelden.
3. Einen Gerätenamen vergeben, z. B. „Tablet Theke“.
4. Optional: „Zum Startbildschirm hinzufügen“.
5. Einmal mit Internet laden. Danach läuft die Kasse auch offline.

---

## Bedienung

| Aktion | So geht's |
|---|---|
| Artikel buchen | Kachel antippen (mehrfach = Menge) |
| Menge korrigieren | − / + im Warenkorb |
| Pfand zurück | Kachel **Rückgabe**. Ist die Summe negativ, zeigt die Kasse **Auszahlen** |
| Bezahlen | Geld-Tasten (+0,50 € … +50 €), „Passend“, „C“ zum Zurücksetzen |
| Abschließen | **Nächster Kunde** – der Verkauf wird protokolliert |
| Notfall-Preis | **Preise ändern** → Kachel antippen. Gilt nur auf diesem Gerät |
| Sperren | **Sperren** oben rechts |

**Der Punkt oben zeigt den Sync-Status:**

| Farbe | Bedeutung |
|---|---|
| 🟢 Grün | Alles gesendet |
| 🟠 Orange | Verkäufe warten aufs Senden, oder das Gerät ist nicht angemeldet |
| 🔴 Rot | Fehler, die Zahl zeigt die offenen Verkäufe |
| 🔵 Blinkt | Sendet gerade |

---

## Preise anpassen

Es gibt drei Wege, je nach Situation:

### A) Dauerhaft für alle Geräte – in Supabase (empfohlen)

1. Supabase-Dashboard → **Table Editor** → Tabelle **`menu_items`**
2. Wert in der Zelle ändern und speichern:

   | Spalte | Bedeutung | Beispiel |
   |---|---|---|
   | `price_cents` | Preis **in Cent** | `250` = 2,50 € |
   | `pfand` | Anzahl Becher/Gläser mit Pfand | `1`, Brettchen `11` |
   | `name` / `note` | Anzeigename / kleine Zusatzzeile | `Roter Glühwein` |
   | `category` | Überschrift, unter der die Kachel steht | `Heißes & Warmes` |
   | `sort` | Reihenfolge (kleiner = weiter vorne) | `10`, `20`, … |
   | `active` | `false` = ausblenden statt löschen | |

3. **Neuer Artikel:** „Insert row“. Die `id` muss eindeutig sein und darf nur aus Kleinbuchstaben, Zahlen und `-` bestehen, z. B. `gluehwein-weiss`.
4. **Pfandbetrag** ändern: Tabelle **`settings`** → `pfand_cents` (z. B. `100` = 1 €).

Die Geräte übernehmen die neuen Preise beim nächsten Start, alle 5 Minuten und sobald sie wieder online sind. Offline gilt die zuletzt geladene Liste. Ungültige Werte (z. B. negative Preise) lehnt die Datenbank ab.

> **Tipp:** Preisänderung zuerst im Test-Projekt ausprobieren und die [Branch-Vorschau](#branch-vorschauen) prüfen.

### B) Notfall am Stand – nur auf einem Gerät

**Preise ändern** → Kachel antippen → neuen Preis eingeben → Speichern.

- Geänderte Kacheln sind orange umrandet.
- „Alle zurücksetzen“ stellt die Preise aus Supabase bzw. `items.js` wieder her.
- Das funktioniert auch offline.
- Verkäufe werden mit dem tatsächlich verlangten Preis protokolliert.

### C) Ohne Supabase – in `items.js`

```js
{ id: "gluehwein-weiss", name: "Weißer Glühwein", price: 2.5, pfand: 1 },
```

Preis in Euro mit Punkt. Committen und pushen. Mit Supabase dient diese Liste nur als Notfall-Rückfall für Geräte, die noch nie online waren.

---

## Auswertung

Im Supabase **SQL Editor**:

```sql
select * from kasse_umsatz_pro_artikel;   -- Stück & Umsatz je Artikel
select * from kasse_umsatz_pro_stunde;    -- Verkäufe, Kasse, Pfand je Stunde
select * from kasse_verkaufte_artikel;    -- jede einzelne Position mit Uhrzeit
```

---

## Branch-Vorschauen

Jeder Branch wird nach bestandenen Tests automatisch veröffentlicht. Du kannst eine Änderung komplett im Browser testen, bevor sie nach `main` kommt.

| Branch | Adresse |
|---|---|
| `main` | `https://<user>.github.io/<repo>/` – **die echte Kasse** |
| `feature/neue-preise` | `https://<user>.github.io/<repo>/preview/feature-neue-preise/` |
| Übersicht | `https://<user>.github.io/<repo>/preview/` |

**Ablauf:**

1. Branch anlegen und pushen:

   ```sh
   git checkout -b feature/neue-preise
   git push -u origin feature/neue-preise
   ```

2. Warten, bis der Workflow grün ist, dann die Vorschau-Adresse öffnen und testen.
3. Pull Request nach `main` erstellen und mergen. Danach ist die Änderung auf der echten Kasse.
4. Branch löschen. Die Vorschau verschwindet beim nächsten Deploy.

**Was Vorschauen von der echten Kasse trennt:**

- **Datenbank:**
  - Vorschauen bekommen **nie** die echten Supabase-Zugangsdaten.
  - Mit den `*_PREVIEW`-Secrets nutzen sie ein eigenes Test-Projekt. Das ist ein zweites Supabase-Projekt mit demselben `schema.sql` und `seed.sql`, und der kostenlose Tarif erlaubt zwei Projekte.
  - Ohne diese Secrets laufen Vorschauen ganz ohne Datenbank.
  - Trägt man aus Versehen das echte Projekt ein, bricht der Deploy ab.
- **Browser-Speicher und Offline-Cache:** getrennt pro Vorschau. Warteschlange, Anmeldung und Notfall-Preise vermischen sich nicht mit der echten Kasse.
- **Banner:** gelb-schwarz „VORSCHAU“ oben auf jeder Seite.
- **Passwort:** Auf Wunsch eigenes Passwort (`KASSE_PASSWORD_PREVIEW`).
- **Nur grüne Branches:** Nur Branches mit grünen Tests werden veröffentlicht. Ist `main` rot, bleibt die alte Seite online.
- **Ausnahme:** `dependabot/*`-Branches werden nicht veröffentlicht.

> Alle Vorschauen sind öffentlich erreichbar wie die Hauptseite. Wer in das Repo pushen darf, kann über den Workflow auch die Secrets nutzen. Gib Schreibrechte also nur Leuten, denen du vertraust.

---

## Sicherheit

| Schutz | Umsetzung |
|---|---|
| Passwort | Nur als **PBKDF2-SHA256-Hash** mit zufälligem Salt (neu bei jedem Deploy) in der Seite, nie im Klartext, nicht im Repo |
| Datenbank-Zugriff | Row Level Security: Preisliste nur lesbar; Verkäufe nur von **freigeschalteten** Benutzern eintragbar; niemand kann über die API lesen, ändern oder löschen |
| SQL-Injection | Keine selbst gebauten SQL-Abfragen; jede Eingabe wird zusätzlich durch strenge CHECK-Constraints und einen Trigger in der Datenbank geprüft |
| Gefälschte Daten | `user_id` und `received_at` setzt der Server; Zeitstempel, Mengen, Preise und Felder werden streng geprüft |
| XSS | Alle Texte über `textContent`, nie `innerHTML`; strikte **Content-Security-Policy** mit Hashes (kein Inline-Code von außen, keine fremden Server) |
| Manipulierte lokale Daten | Warteschlange, Preis-Cache und Notfall-Preise werden vor Benutzung validiert |
| Doppelte Verkäufe | Eindeutige ID je Verkauf, Datenbank ignoriert Duplikate |
| Secrets | Werden beim Deploy geprüft und sicher eingesetzt; `service_role`-Keys werden abgelehnt |
| Code-Scan | GitHub CodeQL (wöchentlich und bei jedem Push), Dependabot für Actions |

**Ehrliche Grenzen:**

- **Die PIN-Sperre läuft im Browser.** Eine statische Seite kann kein echtes Login. Der Hash steht in der Seite und lässt sich bei kurzen PINs durchprobieren: Eine 6-stellige Zahl ist für einen Angreifer schnell geknackt. Die Sperre schützt vor fremdem Herumtippen an der Kasse. Die **Daten** schützt der Supabase-Login. Für mehr Schutz ein längeres Passwort mit Buchstaben verwenden.
- Der Supabase-Login wird als Token im Browser des Geräts gespeichert. Wer das entsperrte Gerät in der Hand hat, kann Verkäufe eintragen, aber nichts lesen oder löschen.

---

## Tests & Coverage

Alle Tests lokal ausführen:

```sh
pip install pytest playwright && python -m playwright install chromium
tools/test.sh
```

| Ebene | Was | Werkzeug |
|---|---|---|
| Logik | Rechnen, Validierung, Injection-Eingaben, statische Sicherheitsprüfungen | `node --test` (Coverage ≥ 95 %) |
| Datenbank | RLS-Rechte für anon/fremde/echte Kasse, SQL-Injection, Fälschungsversuche, Constraints | PostgreSQL + `tests/sql` |
| Browser | Bedienung auf Handy & Tablet, Offline/Online, Token-Ablauf, Duplikate, XSS, manipulierter Speicher, CSP | Playwright (Coverage ≥ 90 %) |
| Deploy | Secret-Injection, service_role-Erkennung, gebaute Einzeldatei, CSP-Hashes | pytest |

Der Coverage-Bericht liegt nach jedem Lauf in `coverage/` bzw. als Artefakt in GitHub Actions.

---

## Projektstruktur & Entwicklung

```
index.html          Grundgerüst + Content-Security-Policy
style.css           Aussehen (inkl. Dark Mode)
theme.js            Dark Mode vor dem ersten Zeichnen
items.js            Einstellungen + Fallback-Preisliste
core.js             Reine Logik & Validierung (auch für Tests)
sync.js             Supabase: Login, Warteschlange, Preisliste
app.js              Oberfläche
sw.js               Offline-Modus
supabase/           schema.sql (Tabellen, Rechte), seed.sql (Startdaten)
tools/build.py      Baut alles zu EINER index.html
tools/build_site.py Baut main + alle Branch-Vorschauen (Deploy)
tools/inject_config.py  Setzt Secrets sicher ein
tests/              unit/, sql/, e2e/, tools/
```

Entwickelt wird in getrennten Dateien. Beim Deploy macht `tools/build.py` daraus eine einzige `index.html`. Dadurch hat jedes Gerät immer einen zusammenpassenden Stand. Lokal testen:

```sh
KASSE_PASSWORD=test1234 python3 tools/build.py _site
python3 -m http.server -d _site 8000     # → http://localhost:8000
```
