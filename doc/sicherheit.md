# Sicherheit

| Schutz | Umsetzung |
|---|---|
| Passwort | Nur als **PBKDF2-SHA256-Hash** mit zufälligem Salt (neu bei jedem Deploy) in der Seite, nie im Klartext, nicht im Repo |
| Datenbank-Zugriff | Row Level Security: Preisliste nur lesbar; Verkäufe nur von den Rollen `kasse`/`admin` eintragbar, Auswertung nur für `admin`; niemand kann über die API lesen, ändern oder löschen |
| SQL-Injection | Keine selbst gebauten SQL-Abfragen; jede Eingabe wird zusätzlich durch strenge CHECK-Constraints und einen Trigger in der Datenbank geprüft |
| Gefälschte Daten | `user_id` und `received_at` setzt der Server; Zeitstempel, Mengen, Preise und Felder werden streng geprüft |
| XSS | Alle Texte über `textContent`, nie `innerHTML`; strikte **Content-Security-Policy** mit Hashes (kein Inline-Code von außen, keine fremden Server) |
| Eingaben | Zahlenfelder nehmen schon beim Tippen nur Ziffern (und ein Komma) an; jede Eingabe wird vor dem Senden validiert und in der Datenbank als **typisierter, gebundener Parameter** verarbeitet – nie in SQL eingesetzt |
| Auswertung | Nur Rolle `admin`, Passwort serverseitig geprüft; Zugriff nur über eine Datenbank-Funktion, die die Freigabe prüft; CSV-Export gegen Formel-Injection geschützt |
| Manipulierte lokale Daten | Warteschlange, Preis-Cache und Notfall-Preise werden vor Benutzung validiert |
| Doppelte Verkäufe | Eindeutige ID je Verkauf, Datenbank ignoriert Duplikate |
| Secrets | Werden beim Deploy geprüft und sicher eingesetzt; `service_role`-Keys werden abgelehnt |
| Code-Scan | GitHub CodeQL (wöchentlich und bei jedem Push), Dependabot für Actions |

**Ehrliche Grenzen:**

- **Die PIN-Sperre läuft im Browser.** Eine statische Seite kann kein echtes Login. Der Hash steht in der Seite und lässt sich bei kurzen PINs durchprobieren: Eine 6-stellige Zahl ist für einen Angreifer schnell geknackt. Die Sperre schützt vor fremdem Herumtippen an der Kasse. Die **Daten** schützt der Supabase-Login. Für mehr Schutz ein längeres Passwort mit Buchstaben verwenden.
- Der Supabase-Login wird als Token im Browser des Geräts gespeichert. Wer das entsperrte Gerät in der Hand hat, kann Verkäufe eintragen, aber nichts lesen oder löschen.

## Live-Angriffs-Scan nach jedem Deploy

Nach jedem Deploy greift der Job **`security-scan`** die gerade veröffentlichte Seite an. Er geht dabei vor wie ein Angreifer von außen: Alle Zugangsdaten liest er nur aus der ausgelieferten Seite. So fallen auch Fehler auf, die nur live auftreten, z. B. eine falsch eingerichtete Supabase oder eine offene Registrierung.

| Ziel | Modus | Was geprüft wird |
|---|---|---|
| `main` | **passiv** – nur lesen | CSP, keine Secrets in der Seite, Passwort-Hash stark genug, keine internen Dateien erreichbar (`.git`, `supabase/`, `tools/` …), Leserechte ohne Login, Injection in Abfragen, Seite lädt fehlerfrei im Browser |
| Branch-Vorschau | passiv **+ aktiv** | zusätzlich echte Angriffsversuche gegen das **Test-Projekt**: Schreiben/Ändern/Löschen ohne Login, Registrierung, als Kasse fremde `user_id`/manipulierte Verkäufe/Rechte-Ausweitung/Auswertung, als Admin Parameter-Injection |

- **Echte Daten sind geschützt:** Aktive Angriffe laufen nie gegen das echte Projekt. Der Scan bricht sie ab, wenn eine Vorschau doch auf `SUPABASE_URL` zeigt.
- **Mit Login testen:** Optional mit Test-Benutzern aus dem **Test-Projekt**: `TEST_KASSE_USER`/`TEST_KASSE_PASSWORD` und `TEST_ADMIN_USER`/`TEST_ADMIN_PASSWORD`. Ohne sie entfallen die Tests mit Login.
- **Zusatzbericht:** Ein **OWASP ZAP Baseline**-Scan läuft mit und liefert einen Bericht unter *Actions → Lauf → Artifacts*. Er ist nur informativ, weil GitHub Pages keine eigenen HTTP-Header erlaubt und ZAP das immer bemängelt.
- **Der Scan wird selbst getestet:** `tests/tools/test_live_scanner.py` lässt ihn gegen ein sicheres Setup laufen, dort darf er nichts finden. Dann gegen 15 absichtlich verwundbare Varianten, dort muss er jede Lücke finden.

Manuell gegen eine Vorschau starten:

```sh
LIVE_URL=https://<user>.github.io/<repo>/preview/<branch>/ LIVE_ACTIVE=1 \
  PROD_SUPABASE_URL=https://<echtes-projekt>.supabase.co python -m pytest tests/live -v
```

---

[← Zurück zur Übersicht](../README.md) · [Alle Dokumente](README.md)
