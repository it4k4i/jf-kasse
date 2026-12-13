# Bedienung

| Aktion | So geht's |
|---|---|
| Artikel buchen | Kachel antippen (mehrfach = Menge) |
| Menge korrigieren | − / + im Warenkorb |
| Pfand zurück | Kachel **Rückgabe**. Ist die Summe negativ, zeigt die Kasse **Auszahlen** |
| Bezahlen | Betrag ins Feld **Gegeben** tippen (z. B. `50` oder `20,50`) **oder** Geld-Tasten (+0,50 € … +50 €), die auf den Betrag aufaddieren; „Passend“, „C“ zum Zurücksetzen. Das Rückgeld erscheint sofort |
| Abschließen | **Nächster Kunde** – der Verkauf wird protokolliert |
| Notfall-Preis | **Preise ändern** → Kachel antippen. Gilt nur auf diesem Gerät |
| Sperren | **Sperren** oben rechts |
| Event wechseln | Oben links auf den Event-Namen tippen ([Event wählen](#event-wählen)) |
| Auswertung | Ist ein **Admin** angemeldet (Punkt oben → als `admin` anmelden), erscheint oben der Reiter **Auswertung** (auf dem Handy 📊). Die Auswertung öffnet sich ohne zweite Anmeldung |
| Artikel, Events, Anordnung bearbeiten | Nur als **Admin**: im **Bearbeitungsmodus (nur admin)** direkt in der Kasse, auch offline ([Events](events.md)) |

**Der Punkt oben zeigt den Sync-Status:**

| Farbe | Bedeutung |
|---|---|
| 🟢 Grün | Alles gesendet |
| 🟠 Orange | Verkäufe warten aufs Senden, oder das Gerät ist nicht angemeldet |
| 🔴 Rot | Fehler, die Zahl zeigt die offenen Verkäufe |
| 🔵 Blinkt | Sendet gerade |

## Event wählen

Oben links steht der Name des Events, z. B. „Jugendfeuerwehr Weihnachtsmarkt“. Was ein Event ist: [Events](events.md).

| Situation | So geht's |
|---|---|
| Ein Event aktiv | Nichts zu tun, die Kasse nimmt es automatisch |
| Mehrere Events aktiv | Nach dem Entsperren fragt die Kasse „Welches Event?“ → Event antippen. Ohne Wahl lässt sich die Frage nicht schließen |
| Event wechseln | Oben links auf den Namen tippen und ein anderes Event wählen. Ein angefangener Verkauf wird dabei verworfen |
| Wahl merken | Die Wahl gilt nur für **dieses Gerät** und bleibt gespeichert, auch nach Neustart und offline |
| Gar kein Event in der Datenbank | Die Kasse zeigt den Titel aus `items.js` und funktioniert wie bisher |

Jeder Verkauf wird mit dem gewählten Event protokolliert. So lässt sich die Auswertung nach Event filtern.

## Ohne Internet

| Situation | Was passiert |
|---|---|
| Seite geladen, dann Internet weg | Alles läuft weiter: Verkaufen, Pfand, Rückgeld, Notfall-Preise. Verkäufe werden auf dem Gerät gespeichert, der Punkt oben zeigt die Anzahl |
| Ohne Internet neu laden oder App neu öffnen | Die Seite kommt aus dem Offline-Speicher. Voraussetzung: Sie war auf dem Gerät mindestens einmal mit Internet geöffnet |
| Internet wieder da | Offene Verkäufe werden automatisch gesendet, ohne doppelte Einträge |
| Preise in Supabase geändert, Gerät offline | Das Gerät nutzt die zuletzt geladene Preisliste und holt die neue, sobald es wieder online ist |
| Event wählen / wechseln | geht offline mit den zuletzt geladenen Events |
| Admin bearbeitet offline | Änderungen gelten sofort auf dem Gerät und werden später in der richtigen Reihenfolge gesendet. Die zuletzt gemachte Änderung gewinnt ([Details](events.md#offline-und-gleichzeitige-änderungen)) |
| Gerät noch nie angemeldet | Verkäufe werden trotzdem gespeichert und nach der Anmeldung gesendet. Die Anmeldung selbst braucht Internet |
| Auswertung | braucht Internet |

> Verkäufe liegen bis zum Senden nur auf dem Gerät. Browser-Daten des Geräts deshalb nicht löschen, solange der Punkt oben eine Zahl zeigt.

---

[← Zurück zur Übersicht](../README.md) · [Alle Dokumente](README.md)
