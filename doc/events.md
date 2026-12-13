# Events

Die Kasse ist nicht auf den Weihnachtsmarkt festgelegt. Jede Veranstaltung, z. B. Weihnachtsmarkt, Sommerfest oder Tag der offenen Tür, ist ein **Event** mit eigener Kachel-Anordnung. Die Artikel mit Preis und Pfand gibt es dagegen nur einmal für alle Events.

| Tabelle | Inhalt |
|---|---|
| `menu_items` | **Artikel-Katalog** für alle Events: Name, Zusatzzeile, Preis, Pfand, aktiv |
| `events` | Events: `id`, `name` (oben links in der Kasse), `subtitle`, `active` |
| `event_items` | Welcher Artikel in welchem Event steht, unter welcher Überschrift (`category`), an welcher Stelle (`sort`) und ob die Kachel eine neue Zeile beginnt (`newline`) |
| `event_categories` | Welche Überschrift auf dem Tablet **neben** der vorherigen steht (`beside`). Kein Eintrag = eigene Zeile |
| `sales` | Jeder Verkauf merkt sich sein Event (`event_id`) |

- **Ein Artikel, mehrere Events:** Der Glühwein kann im Weihnachtsmarkt unter „Heißes & Warmes“ ganz vorne stehen und im Sommerfest fehlen oder woanders stehen. Ändert man den Preis, gilt er in allen Events.
- **Ohne Events** in der Datenbank (oder ohne Supabase) läuft die Kasse genau wie früher: Preisliste aus `menu_items` bzw. `items.js`, Titel aus `items.js`.
- `seed.sql` legt das Event `weihnachtsmarkt` mit allen aktiven Artikeln an. Eine schon vorhandene Anordnung bleibt dabei unangetastet.
- Die alten Spalten `menu_items.category` und `menu_items.sort` nutzen nur noch ältere App-Versionen.

## Welches Event zeigt ein Gerät?

| Situation | Was passiert |
|---|---|
| Genau ein Event aktiv | Die Kasse nimmt es automatisch |
| Mehrere Events aktiv | Beim ersten Start fragt die Kasse „Welches Event?“. Die Wahl gilt nur für dieses Gerät und bleibt gespeichert |
| Event wechseln | Oben links auf den Event-Namen tippen (nur wenn mehrere Events aktiv sind) |
| Gewähltes Event wird deaktiviert | Beim nächsten Laden der Preisliste nimmt die Kasse das einzige noch aktive Event oder fragt neu |
| Kein Event aktiv | Kasse wie früher, ohne Events |

So können **mehrere Events gleichzeitig** laufen, z. B. Weihnachtsmarkt am Glühweinstand und Kinderpunsch-Stand mit eigener, kleinerer Karte. Jedes Gerät wählt sein Event, die Auswertung kann nach Event filtern ([Auswertung](auswertung.md)).

## Zweites Event anlegen, z. B. Sommerfest

**Weg 1 – in der Kasse (Admin):** Als `admin` anmelden (Punkt oben → `admin`). Oben erscheint dann der Knopf **Bearbeiten** (auf dem Handy **✎**), nur für `admin`:

| Was | Wie |
|---|---|
| Kachel verschieben | **◀ ▶** auf der Kachel |
| Überschrift verschieben | **▲ ▼** an der Überschrift |
| Kacheln nebeneinander oder untereinander | Kachel am Griff **⠿** packen und auf eine andere Kachel ziehen: linker/rechter Rand = daneben, oben/unten = eigene Zeile davor/danach (auch in eine andere Überschrift). Ohne Ziehen: **↵** setzt die Kachel in eine neue Zeile (nochmal = wieder daneben). Bekommen alle Kacheln einer Überschrift ↵, stehen sie als Spalte untereinander. |
| Kategorien nebeneinander (Tablet) | Am Griff **⠿** packen und auf eine andere Kategorie ziehen: linker/rechter Rand = daneben, oben/unten = eigene Zeile davor/danach. Ohne Ziehen: **⇆** stellt sie neben die vorherige (nochmal = wieder darunter). Auf dem Handy stehen Kategorien immer untereinander. |
| Artikel ändern, in andere Überschrift, ausblenden | Kachel antippen → Dialog (Name, Zusatzzeile, Preis, Pfand, Überschrift inkl. **+ Neue Kategorie …**, sichtbar) |
| Artikel aus dem Event nehmen | Kachel antippen → **Aus Event entfernen** |
| Neuer Artikel | **+ Artikel** |
| Vorhandenen Artikel ins Event holen (auch ausgeblendete) | **+ Vorhandener** |
| Event anlegen, umbenennen, (de)aktivieren | **Events** oder Event-Namen oben links antippen → **+ Neues Event** (wahlweise mit der Anordnung des aktuellen Events) |

Das klappt auch offline (siehe unten). Nicht gesendete Änderungen zählen im Sync-Punkt mit.

**Weg 2 – im Supabase SQL Editor:**

```sql
-- Event anlegen (id: nur a-z, 0-9 und "-")
insert into public.events (id, name, subtitle)
values ('sommerfest', 'Sommerfest', 'Feuerwehr Beispielstadt');

-- Artikel ins Event aufnehmen: Überschrift und Reihenfolge nur für dieses Event
insert into public.event_items (event_id, item_id, category, sort) values
  ('sommerfest', 'kinderpunsch', 'Getränke', 10),
  ('sommerfest', 'gluehwein-rot', 'Getränke', 20);

-- Weihnachtsmarkt vorübergehend ausblenden (Daten bleiben erhalten)
update public.events set active = false where id = 'weihnachtsmarkt';
```

Neue Artikel kommen zuerst in `menu_items` ([Preise anpassen](preise.md)) und dann über `event_items` ins Event. Die Geräte holen die Änderungen beim nächsten Start, alle 5 Minuten und sobald sie wieder online sind.

> **Tipp:** Ein Event nach der Saison nicht löschen, sondern `active = false` setzen. Dann bleiben Name und Anordnung fürs nächste Jahr erhalten, und die Auswertung zeigt den Namen weiter an.

## Offline und gleichzeitige Änderungen

Admin-Änderungen in der Kasse funktionieren wie Verkäufe auch ohne Internet:

1. Die Änderung gilt **sofort** auf dem Gerät.
2. Sie kommt in die Warteschlange des Geräts und wird später **in der richtigen Reihenfolge** gesendet.
3. Jede Änderung trägt den **Zeitpunkt, an dem sie am Gerät gemacht wurde** (`changed_at`).

**Konfliktregel: Die zuletzt gemachte Änderung gewinnt.** Ändern zwei Admins denselben Artikel, dasselbe Event oder die Anordnung desselben Events, bleibt die Änderung mit dem späteren Zeitpunkt, egal welches Gerät zuerst online ist. Ältere oder doppelt gesendete Änderungen ignoriert die Datenbank. Erneutes Senden schadet deshalb nicht.

- Die **Uhrzeit der Geräte** sollte stimmen, sonst gewinnt die falsche Änderung. Zeitpunkte mehr als einen Tag in der Zukunft lehnt die Datenbank ab.
- Eine Anordnung wird immer **als Ganzes** gespeichert: Die letzte Anordnung eines Events ersetzt die vorige komplett.
- Verkäufe hängen nicht von Admin-Änderungen ab. Ein Verkauf für ein offline angelegtes Event wird auch dann gespeichert, wenn das Event noch nicht in der Datenbank angekommen ist.
- Artikel werden **ausgeblendet, nicht gelöscht**, damit alte Verkäufe in der Auswertung erhalten bleiben.

---

[← Zurück zur Übersicht](../README.md) · [Alle Dokumente](README.md)
