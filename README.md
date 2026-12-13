# Kasse – Jugendfeuerwehr

Touch-Kasse für Tablet und Handy auf **GitHub Pages**, optional mit **Supabase** für Preisliste, Verkaufsprotokoll und Auswertung. Funktioniert auch ohne Internet. Entstanden für den Weihnachtsmarkt, nutzbar für jede Veranstaltung: Sommerfest, Tag der offenen Tür, mehrere Stände gleichzeitig.

- Artikel antippen, Pfand automatisch, Pfand-Rückgabe, Rückgeld
- Notfall-Preise direkt am Gerät, Dark Mode, als App installierbar
- Verkäufe werden lokal gepuffert und automatisch nachgesendet
- **Events:** eigene Kachel-Anordnung je Veranstaltung, mehrere Events parallel, jedes Gerät wählt seins
- Zwei Rollen: **`kasse`** rechnet ab, **`admin`** sieht zusätzlich die Auswertung und bearbeitet Artikel, Events und Anordnung direkt in der Kasse, auch offline
- Jeder Branch ist vor dem Merge online testbar

## Schnellstart

1. **Supabase** (optional): Projekt anlegen, `supabase/schema.sql` und `supabase/seed.sql` ausführen, Benutzer `kasse` und `admin` anlegen → [Einrichtung](doc/einrichtung.md#1-supabase-optional-für-preisliste-verkaufsprotokoll-und-auswertung)
2. **GitHub Secrets** setzen: `KASSE_PASSWORD` (Pflicht), `SUPABASE_URL`, `SUPABASE_ANON_KEY`, optional `KASSE_LOGIN_DOMAIN` → [Secrets](doc/einrichtung.md#2-github)
3. **Settings → Pages → Source: „GitHub Actions“** und pushen.
4. Auf jedem Gerät: Seite öffnen, Passwort eingeben, oben auf den Punkt tippen, als `kasse` anmelden. Sind mehrere [Events](doc/events.md) aktiv, das Event des Geräts wählen.

Bestehende Installation? → [Update auf Events](doc/einrichtung.md#bestehende-installation-aktualisieren-events)

Bei jedem Push gilt: alle Tests → Build → Veröffentlichen → [Angriffs-Scan gegen die Live-Seite](doc/sicherheit.md#live-angriffs-scan-nach-jedem-deploy). Bei einem roten Test geht nichts online.

| Adresse | |
|---|---|
| `https://<user>.github.io/<repo>/` | Kasse |
| `…/auswertung/` | Auswertung (nur `admin`) |
| `…/preview/<branch>/` | Branch-Vorschau |

## Dokumentation

| | |
|---|---|
| [Einrichtung](doc/einrichtung.md) | Supabase, Benutzer, Secrets, Geräte, Update auf Events |
| [Bedienung](doc/bedienung.md) | Kasse, Event wählen, Sync-Anzeige, ohne Internet |
| [Events](doc/events.md) | Mehrere Veranstaltungen, Anordnung je Event, offline bearbeiten |
| [Preise anpassen](doc/preise.md) | in der Kasse (admin), zentral, im Notfall, ohne Supabase |
| [Auswertung](doc/auswertung.md) | Filter nach Event, Tag und Uhrzeit, CSV |
| [Branch-Vorschauen](doc/vorschauen.md) | Testen vor dem Merge |
| [Sicherheit](doc/sicherheit.md) | Schutz und Grenzen |
| [Entwicklung & Tests](doc/entwicklung.md) | Struktur, Build, Tests, Coverage |
