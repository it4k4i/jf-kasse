# Preise anpassen

Es gibt vier Wege, je nach Situation:

## A) Dauerhaft für alle Geräte – als Admin in der Kasse

Als `admin` anmelden (Punkt oben → `admin`) und oben **Bearbeiten** (✎) antippen. Kachel antippen öffnet den Artikel, **+ Artikel** legt einen neuen an. Dort lassen sich Artikel anlegen und ändern (Name, Zusatzzeile, Preis, Pfand) und ausblenden. Gelöscht wird nichts, damit alte Verkäufe in der Auswertung erhalten bleiben; Ausgeblendetes lässt sich wieder einblenden. Im selben Modus ordnet man die Kacheln des gewählten Events an ([Events](events.md)).

- Funktioniert **auch offline**: Die Änderung gilt sofort auf dem Gerät und wird gesendet, sobald Internet da ist. Die zuletzt gemachte Änderung gewinnt ([Konfliktregel](events.md#offline-und-gleichzeitige-änderungen)).
- Die anderen Geräte übernehmen die Änderung beim nächsten Laden der Preisliste.
- Ein Preis gilt **in allen Events**, in denen der Artikel steht.

## B) Dauerhaft für alle Geräte – im Supabase Table Editor

1. Supabase-Dashboard → **Table Editor** → Tabelle **`menu_items`** (der Artikel-Katalog für alle Events)
2. Wert in der Zelle ändern und speichern:

   | Spalte | Bedeutung | Beispiel |
   |---|---|---|
   | `price_cents` | Preis **in Cent** | `250` = 2,50 € |
   | `pfand` | Anzahl Becher/Gläser mit Pfand | `1`, Brettchen `11` |
   | `name` / `note` | Anzeigename / kleine Zusatzzeile | `Roter Glühwein` |
   | `active` | `false` = ausblenden statt löschen | |
   | `category` / `sort` | Überschrift und Reihenfolge **ohne Events** bzw. für ältere App-Versionen | `Heißes & Warmes`, `10` |

3. **Neuer Artikel:** „Insert row“. Die `id` muss eindeutig sein und darf nur aus Kleinbuchstaben, Zahlen und `-` bestehen, z. B. `gluehwein-weiss`. Damit er in einem Event erscheint, zusätzlich eine Zeile in **`event_items`** anlegen.
4. **Anordnung je Event:** Tabelle **`event_items`**:

   | Spalte | Bedeutung | Beispiel |
   |---|---|---|
   | `event_id` | Event, z. B. aus Tabelle `events` | `weihnachtsmarkt` |
   | `item_id` | Artikel aus `menu_items` | `gluehwein-weiss` |
   | `category` | Überschrift, unter der die Kachel in **diesem** Event steht | `Heißes & Warmes` |
   | `sort` | Reihenfolge in diesem Event (kleiner = weiter vorne) | `10`, `20`, … |

5. **Pfandbetrag** ändern: Tabelle **`settings`** → `pfand_cents` (z. B. `100` = 1 €).

Die Geräte übernehmen die neuen Preise beim nächsten Start, alle 5 Minuten und sobald sie wieder online sind. Offline gilt die zuletzt geladene Liste. Ungültige Werte (z. B. negative Preise) lehnt die Datenbank ab.

> Änderungen im Table Editor und in der Kasse lassen sich mischen. Die Konfliktregel „letzte Änderung gewinnt“ gilt aber nur für Änderungen aus der Kasse; was man im Table Editor ändert, gilt sofort und kann von einer später gesendeten Kassen-Änderung überschrieben werden.

> **Tipp:** Preisänderung zuerst im Test-Projekt ausprobieren und die [Branch-Vorschau](vorschauen.md) prüfen.

## C) Notfall am Stand – nur auf einem Gerät

**Preise ändern** → Kachel antippen → neuen Preis eingeben → Speichern.

- Geänderte Kacheln sind orange umrandet.
- „Alle zurücksetzen“ stellt die Preise aus Supabase bzw. `items.js` wieder her.
- Das funktioniert auch offline.
- Verkäufe werden mit dem tatsächlich verlangten Preis protokolliert.

## D) Ohne Supabase – in `items.js`

```js
{ id: "gluehwein-weiss", name: "Weißer Glühwein", price: 2.5, pfand: 1 },
```

Preis in Euro mit Punkt. Committen und pushen. Mit Supabase dient diese Liste nur als Notfall-Rückfall für Geräte, die noch nie online waren.

---

[← Zurück zur Übersicht](../README.md) · [Alle Dokumente](README.md)
