# Kasse – Jugendfeuerwehr Weihnachtsmarkt

Touch-Kasse als statische Onepage für GitHub Pages. Keine Datenbank, kein Server, kein Build-Tool.

## Funktionen

- Artikel per Antippen buchen, Menge im Warenkorb mit − / + ändern
- Pfand wird automatisch pro Becher/Glas berechnet
- **Pfand-Rückgabe** als eigene Kachel, wird verrechnet; ist die Summe negativ, zeigt die Kasse den Betrag zum **Auszahlen**
- Gegebenes Geld per Schnelltasten (+5, +10, +20, +50 €, Passend), Rückgeld wird berechnet
- **Preise im Notfall ändern**: „Preise ändern“ → Kachel antippen. Gilt nur auf diesem Gerät (im Browser gespeichert), geänderte Kacheln sind orange umrandet
- Passwortsperre mit PIN-Pad (Standard: `112112`)
- Bildschirm bleibt an, funktioniert nach dem ersten Laden auch offline
- Als App auf den Homescreen legbar

## Dateien

| Datei | Zweck |
|---|---|
| `items.js` | **Getränkekarte & Einstellungen** – hier wird alles angepasst |
| `index.html`, `style.css`, `app.js` | Oberfläche und Logik |
| `sw.js`, `manifest.webmanifest`, `icon.svg` | Offline-Modus & Homescreen-App |
| `.github/workflows/deploy.yml` | Automatisches Deployment bei jedem Push auf `main` |

## Neuen Artikel hinzufügen

In `items.js` eine Zeile in der passenden Kategorie ergänzen:

```js
{ id: "gluehwein-weiss", name: "Weißer Glühwein", price: 2.5, pfand: 1 },
```

- `id` eindeutig, nur Kleinbuchstaben/Zahlen/Bindestrich
- `price` in Euro mit **Punkt** (`2.5`, nicht `2,5`)
- `pfand` = Anzahl Becher/Gläser mit Pfand (0 = kein Pfand)
- `note` optional für eine Zusatzzeile

Committen und pushen – die Seite ist nach ca. 1 Minute aktualisiert.

## Einrichtung (einmalig)

1. Neues Repository auf GitHub anlegen und alle Dateien hochladen (Branch `main`).
2. **Settings → Pages → Build and deployment → Source: „GitHub Actions“** wählen.
3. Pushen (oder unter *Actions* den Workflow manuell starten).
4. Die URL steht danach unter *Settings → Pages*, z. B. `https://<user>.github.io/<repo>/`.

## Passwort ändern

Variante A – im Repo: Hash erzeugen und in `items.js` bei `passwordHash` eintragen:

```sh
echo -n "NEUESPASSWORT" | sha256sum
```

Variante B – ohne Passwort im Repo: unter *Settings → Secrets and variables → Actions* ein Secret
`KASSE_PASSWORD` anlegen. Der Deploy-Workflow setzt den Hash dann automatisch.

> Die Sperre läuft im Browser (statische Seite). Sie hält Unbefugte vom Bedienen ab,
> ist aber kein echter Zugriffsschutz – der Quellcode der Seite ist öffentlich abrufbar.

## Lokal testen

```sh
python3 -m http.server 8000
# → http://localhost:8000
```
