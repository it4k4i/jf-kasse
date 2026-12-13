# Einrichtung

## 1. Supabase (optional, für Preisliste, Verkaufsprotokoll und Auswertung)

Ohne Supabase läuft die Kasse mit der Preisliste aus `items.js` und speichert nichts.

**Zwei Benutzer, zwei Rollen:**

| Benutzer | darf |
|---|---|
| `kasse` | abrechnen |
| `admin` | abrechnen, die Auswertung sehen **und** in der Kasse Artikel, Events und Anordnung bearbeiten |

**Einrichtung:**

1. Auf [supabase.com](https://supabase.com) ein neues Projekt anlegen, Region **Central EU (Frankfurt)**.
2. **SQL Editor:** den Inhalt von [`supabase/schema.sql`](../supabase/schema.sql) einfügen und ausführen.
3. In [`supabase/seed.sql`](../supabase/seed.sql) ganz unten die beiden E-Mails anpassen (klein geschrieben), dann ebenfalls ausführen. Das legt die Artikel und das Event `weihnachtsmarkt` mit allen aktiven Artikeln an ([Events](events.md)). Name und Untertitel des Events lassen sich vorher in `seed.sql` oder später in der Kasse anpassen.
   Die Adressen brauchen kein echtes Postfach, weil Supabase ihnen nie schreibt. Am besten eine Domain nehmen, die dir gehört, z. B. `kasse@feuerwehr-beispiel.de` und `admin@feuerwehr-beispiel.de`.
4. **Authentication → Users → Add user:** beide Benutzer mit genau diesen E-Mails anlegen, jeweils mit „Auto Confirm“:
   - `kasse`: **Passwort = `KASSE_PASSWORD`**, also dasselbe wie das Sperr-Passwort der Kasse. Dann meldet sich die Kasse nach der PIN-Eingabe automatisch an.
   - `admin`: ein **eigenes, starkes** Passwort. Es steht nur in Supabase.

   Im Test-Projekt bekommt `kasse` das Passwort `KASSE_PASSWORD_PREVIEW`, sonst ebenfalls `KASSE_PASSWORD`.
5. **Authentication → Sign In / Providers:** die Selbst-Registrierung („Allow new users to sign up“) **ausschalten**.
6. **Project Settings → API Keys:** die **Project URL** und den **anon**- bzw. **publishable**-Key kopieren.
   ⚠️ Niemals den `service_role`- bzw. `secret`-Key verwenden. Der Deploy bricht ab, falls er es doch erkennt.

**Rolle ändern** (SQL Editor):

```sql
update kasse_private.users set role = 'admin' where email = 'kasse@feuerwehr-beispiel.de';
```

> Kostenloser Tarif: Supabase pausiert Projekte nach etwa einer Woche ohne Nutzung. Die Daten bleiben erhalten, du bekommst vorher eine Warn-Mail. **Am Tag vor der Veranstaltung** im Dashboard prüfen und gegebenenfalls „Resume project“ klicken. Die Kasse läuft auch bei pausiertem Projekt weiter und sendet die Verkäufe später nach.

### Bestehende Installation aktualisieren (Events)

Seit Version 3 gibt es **Events**: Die Artikel stehen weiter in `menu_items` (Preis, Pfand, Name), Überschrift und Reihenfolge der Kacheln kommen pro Event aus `event_items`. Details: [Events](events.md).

1. **SQL Editor:** [`supabase/schema.sql`](../supabase/schema.sql) **erneut komplett ausführen**. Das Skript ist wiederholbar: Vorhandene Tabellen und Daten bleiben, neu kommen die Tabellen `events`, `event_items` und `event_categories`, die Spalte `sales.event_id` und die Admin-Funktionen.
2. **Ein Event anlegen**, auf einem der beiden Wege:
   - [`supabase/seed.sql`](../supabase/seed.sql) erneut ausführen. Es legt das Event `weihnachtsmarkt` mit allen aktiven Artikeln an, eine schon vorhandene Anordnung bleibt erhalten. ⚠️ `seed.sql` setzt aber auch **Preise, Namen und Pfand** der mitgelieferten Artikel sowie den Pfandbetrag auf die Werte aus der Datei zurück. Wer Preise in Supabase geändert hat, nimmt besser den zweiten Weg.
   - Oder nur das Event anlegen und alle aktiven Artikel mit ihrer bisherigen Überschrift und Reihenfolge übernehmen:

     ```sql
     insert into public.events (id, name, subtitle)
     values ('weihnachtsmarkt', 'Jugendfeuerwehr Weihnachtsmarkt', 'Feuerwehr Beispielstadt')
     on conflict (id) do nothing;
     insert into public.event_items (event_id, item_id, category, sort)
       select 'weihnachtsmarkt', id, category, sort from public.menu_items where active
     on conflict do nothing;
     ```

3. Fertig. Die Geräte holen die Events beim nächsten Laden der Preisliste.

Ohne Schritt 2 läuft die Kasse wie bisher: Ohne Events in der Datenbank nimmt sie die Preisliste aus `menu_items` und den Titel aus `items.js`. Ältere App-Versionen funktionieren mit dem neuen Schema weiter, ihre Verkäufe haben dann kein Event.

## 2. GitHub

1. Repository anlegen und alle Dateien auf den Branch `main` pushen.
2. **Settings → Secrets and variables → Actions → New repository secret**:

   | Secret | Inhalt | Pflicht |
   |---|---|---|
   | `KASSE_PASSWORD` | PIN/Passwort für das Sperr-Pad | ja |
   | `SUPABASE_URL` | z. B. `https://abcd1234.supabase.co` | nur mit Supabase |
   | `SUPABASE_ANON_KEY` | anon- bzw. publishable-Key | nur mit Supabase |
   | `KASSE_USER` | Benutzer für die automatische Anmeldung, Standard `kasse`; leer = aus | optional |
   | `KASSE_LOGIN_DOMAIN` | z. B. `feuerwehr-beispiel.de` → Anmeldung nur mit Benutzername (`kasse`, `admin`) | optional |
   | `SUPABASE_URL_PREVIEW` | URL des **Test**-Projekts für Branch-Vorschauen | optional |
   | `SUPABASE_ANON_KEY_PREVIEW` | Key des Test-Projekts | optional |
   | `TEST_KASSE_USER` / `TEST_KASSE_PASSWORD` | Kassen-Benutzer im **Test-Projekt** für den [Live-Angriffs-Scan](sicherheit.md#live-angriffs-scan-nach-jedem-deploy) | optional |
   | `TEST_ADMIN_USER` / `TEST_ADMIN_PASSWORD` | Admin im **Test-Projekt** für den Scan | optional |
   | `KASSE_PASSWORD_PREVIEW` | eigenes Passwort für Vorschauen (sonst wie oben) | optional |

3. **Settings → Pages → Build and deployment → Source: „GitHub Actions“**.
4. Pushen (oder unter *Actions* den Workflow „Test & Deploy“ manuell starten).
   Die Adresse steht danach unter *Settings → Pages*.

Bei jedem Push passiert:

**alle Tests → Build von `main` und allen grünen Branches → Veröffentlichen → Angriffs-Scan gegen die Live-Seite.**

Schlägt ein Test fehl, geht nichts online.

## 3. Jedes Kassen-Gerät (einmalig)

1. Seite öffnen und das Passwort eingeben.
2. Oben auf den **farbigen Punkt** tippen und sich mit `kasse` anmelden (mit `KASSE_LOGIN_DOMAIN` reicht der Benutzername, sonst die volle E-Mail).
3. Einen Gerätenamen vergeben, z. B. „Tablet Theke“.
4. Optional: „Zum Startbildschirm hinzufügen“.
5. Einmal mit Internet laden. Danach läuft die Kasse auch offline.
6. Sind mehrere Events aktiv, das Event dieses Geräts wählen ([Bedienung](bedienung.md#event-wählen)).

---

[← Zurück zur Übersicht](../README.md) · [Alle Dokumente](README.md)
