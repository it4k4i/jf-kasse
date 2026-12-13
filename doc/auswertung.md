# Auswertung

**Adresse:** `https://<user>.github.io/<repo>/auswertung/`

Anmelden kann sich hier nur der **Admin**. Ist in der Kasse auf demselben Gerät schon ein Admin angemeldet, gibt es dort den Reiter **Auswertung**, und die Anmeldung wird übernommen. Supabase prüft das Passwort auf dem Server. Das ist ein echter Zugriffsschutz, anders als die PIN der Kasse.

- **Getrennte Rechte:** Der Benutzer `kasse` sieht keine Auswertung.
- **Nur dieser Tab:** Die Anmeldung gilt nur im aktuellen Browser-Tab. Wird er geschlossen, muss man sich neu anmelden.

**Filter:**

| Filter | Beispiel |
|---|---|
| Event | Alle Events oder nur eines, z. B. nur **Weihnachtsmarkt** ([Events](events.md)) |
| Schnellwahl | Heute, Gestern, Letzte 7 Tage, Letzte 30 Tage |
| Ein Tag | Von = Bis = 12.12. |
| Mehrere Tage | 11.12. – 14.12. |
| Uhrzeit an Tag X | 12.12., 17:00 – 20:30 |
| Uhrzeit an jedem Tag | 11.–14.12., jeweils 18:00 – 20:00 |
| Über Mitternacht | 22:00 – 02:00 |

Der Event-Filter wirkt auf alle Zahlen und Diagramme der Seite. Verkäufe aus älteren App-Versionen haben kein Event: Sie zählen bei „alle Events“ mit, aber bei keinem einzelnen Event.

`00:00 – 00:00` bedeutet ganzer Tag. Die Startzeit zählt mit, die Endzeit nicht (17:00–20:00 = 17:00 bis 19:59). Es gilt die Ortszeit (Berlin).

**Verlauf über die Zeit (Liniendiagramm):**

| Einstellung | Möglichkeiten |
|---|---|
| Artikel | Beliebige Artikel antippen, um sie ein- oder auszublenden, z. B. nur **Glühwein** oder Glühwein gegen Kinderpunsch. „Alle zusammen“ zeigt die Summe |
| Wert | **Stück** oder **Umsatz** |
| Intervall | Automatisch, 15 Minuten, 30 Minuten, 1 Stunde, Tag |
| Aufsummiert | zeigt den laufenden Gesamtstand statt der Werte pro Intervall |

„Automatisch“ wählt das feinste Intervall mit gut lesbarem Diagramm: 1 Tag → 15 Min, 2–3 Tage → 30 Min, bis 8 Tage → 1 Stunde, länger → Tag. Höchstens 2000 Intervalle pro Abfrage, z. B. 15 Minuten für bis zu 20 Tage. Das Uhrzeit-Fenster gilt auch hier: Bei „jeden Tag 17–20 Uhr“ fehlen die Nachtstunden im Diagramm. Punkte antippen bzw. mit der Maus darüberfahren zeigt den genauen Wert.

**Zoomen (Verlauf und Uhrzeit):**

| Gerät | Hineinzoomen | Verschieben (gezoomt) | Alles zeigen |
|---|---|---|---|
| Knöpfe | **+** / **−** über dem Diagramm | – | **Zurücksetzen** |
| Maus | Mausrad über der gewünschten Stelle oder Bereich mit gedrückter Taste aufziehen | Ziehen, waagrechtes Mausrad | Doppelklick |
| Tablet/Handy | zwei Finger auseinander | ein Finger waagrecht | Doppeltipp |
| Tastatur (Diagramm angewählt) | `+` / `-` | `←` / `→` | `0` |

Neben den Knöpfen steht der sichtbare Bereich, z. B. `17:00 – 20:00`. Achsen, Tooltips und die Höhe der y-Achse passen sich an. Mindestens 2 Intervalle bleiben sichtbar. Gezoomt wird nur in den schon geladenen Daten, also ohne neue Abfrage. Feiner als das gewählte Intervall geht es nicht: Für Viertelstunden „15 Minuten“ wählen. Neue Filter oder ein neues Intervall zeigen wieder alles. Ungezoomt scrollt die Seite mit einem Finger bzw. dem Mausrad ganz normal.

**Angezeigt werden außerdem:**

- **Kennzahlen:** Kasse gesamt, Warenumsatz, Pfand mit „raus“, „zurück“, „offen“ und netto
- **Artikel:** Stück und Umsatz als Balken und Tabelle, auch als **CSV** für Excel
- **Uhrzeit:** verkaufte Artikel je Stunde
- **Tage und Geräte:** Verkäufe und Kasse
- **Events:** Verkäufe und Kasse je Event, z. B. wenn Weihnachtsmarkt und Kinderpunsch-Stand parallel laufen. Verkäufe ohne Event (ältere App-Versionen) stehen in einer eigenen Zeile

Für eigene Abfragen gibt es zusätzlich im Supabase **SQL Editor**:

```sql
select * from kasse_umsatz_pro_artikel;
select * from kasse_umsatz_pro_stunde;
select * from kasse_verkaufte_artikel;

-- Umsatz je Event
select event_id, count(*) as verkaeufe, sum(total_cents) / 100.0 as euro
from sales group by event_id;
```

---

[← Zurück zur Übersicht](../README.md) · [Alle Dokumente](README.md)
