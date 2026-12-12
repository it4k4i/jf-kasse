# Preise anpassen

Es gibt drei Wege, je nach Situation:

## A) Dauerhaft für alle Geräte – in Supabase (empfohlen)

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

> **Tipp:** Preisänderung zuerst im Test-Projekt ausprobieren und die [Branch-Vorschau](vorschauen.md) prüfen.

## B) Notfall am Stand – nur auf einem Gerät

**Preise ändern** → Kachel antippen → neuen Preis eingeben → Speichern.

- Geänderte Kacheln sind orange umrandet.
- „Alle zurücksetzen“ stellt die Preise aus Supabase bzw. `items.js` wieder her.
- Das funktioniert auch offline.
- Verkäufe werden mit dem tatsächlich verlangten Preis protokolliert.

## C) Ohne Supabase – in `items.js`

```js
{ id: "gluehwein-weiss", name: "Weißer Glühwein", price: 2.5, pfand: 1 },
```

Preis in Euro mit Punkt. Committen und pushen. Mit Supabase dient diese Liste nur als Notfall-Rückfall für Geräte, die noch nie online waren.

---

[← Zurück zur Übersicht](../README.md) · [Alle Dokumente](README.md)
