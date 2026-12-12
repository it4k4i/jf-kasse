# Einrichtung

## 1. Supabase (optional, für Preisliste, Verkaufsprotokoll und Auswertung)

Ohne Supabase läuft die Kasse mit der Preisliste aus `items.js` und speichert nichts.

**Zwei Benutzer, zwei Rollen:**

| Benutzer | darf |
|---|---|
| `kasse` | abrechnen |
| `admin` | abrechnen **und** die Auswertung sehen |

**Einrichtung:**

1. Auf [supabase.com](https://supabase.com) ein neues Projekt anlegen, Region **Central EU (Frankfurt)**.
2. **SQL Editor:** den Inhalt von [`supabase/schema.sql`](../supabase/schema.sql) einfügen und ausführen.
3. In [`supabase/seed.sql`](../supabase/seed.sql) ganz unten die beiden E-Mails anpassen (klein geschrieben), dann ebenfalls ausführen.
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

> Kostenloser Tarif: Supabase pausiert Projekte nach etwa einer Woche ohne Nutzung. Die Daten bleiben erhalten, du bekommst vorher eine Warn-Mail. **Am Tag vor dem Markt** im Dashboard prüfen und gegebenenfalls „Resume project“ klicken. Die Kasse läuft auch bei pausiertem Projekt weiter und sendet die Verkäufe später nach.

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

---

[← Zurück zur Übersicht](../README.md) · [Alle Dokumente](README.md)
