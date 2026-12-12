# Branch-Vorschauen

Jeder Branch wird nach bestandenen Tests automatisch veröffentlicht. Du kannst eine Änderung komplett im Browser testen, bevor sie nach `main` kommt.

| Branch | Adresse |
|---|---|
| `main` | `https://<user>.github.io/<repo>/` – **die echte Kasse** |
| `feature/neue-preise` | `https://<user>.github.io/<repo>/preview/feature-neue-preise/` |
| Übersicht | `https://<user>.github.io/<repo>/preview/` |

**Ablauf:**

1. Branch anlegen und pushen:

   ```sh
   git checkout -b feature/neue-preise
   git push -u origin feature/neue-preise
   ```

2. Warten, bis der Workflow grün ist, dann die Vorschau-Adresse öffnen und testen.
3. Pull Request nach `main` erstellen und mergen. Danach ist die Änderung auf der echten Kasse.
4. Branch löschen. Die Vorschau verschwindet beim nächsten Deploy.

**Was Vorschauen von der echten Kasse trennt:**

- **Datenbank:**
  - Vorschauen bekommen **nie** die echten Supabase-Zugangsdaten.
  - Mit den `*_PREVIEW`-Secrets nutzen sie ein eigenes Test-Projekt. Das ist ein zweites Supabase-Projekt mit demselben `schema.sql` und `seed.sql`, und der kostenlose Tarif erlaubt zwei Projekte.
  - Ohne diese Secrets laufen Vorschauen ganz ohne Datenbank.
  - Trägt man aus Versehen das echte Projekt ein, bricht der Deploy ab.
- **Browser-Speicher und Offline-Cache:** getrennt pro Vorschau. Warteschlange, Anmeldung und Notfall-Preise vermischen sich nicht mit der echten Kasse.
- **Banner:** gelb-schwarz „VORSCHAU“ oben auf jeder Seite.
- **Passwort:** Auf Wunsch eigenes Passwort (`KASSE_PASSWORD_PREVIEW`).
- **Nur grüne Branches:** Nur Branches mit grünen Tests werden veröffentlicht. Ist der neueste `main`-Stand rot, wird automatisch der letzte grüne `main`-Stand veröffentlicht. Gibt es noch gar keinen grünen Stand, steht auf der Hauptseite ein Hinweis, und die Vorschauen gehen trotzdem online.
- **Ausnahme:** `dependabot/*`-Branches werden nicht veröffentlicht.

> Alle Vorschauen sind öffentlich erreichbar wie die Hauptseite. Wer in das Repo pushen darf, kann über den Workflow auch die Secrets nutzen. Gib Schreibrechte also nur Leuten, denen du vertraust.

---

[← Zurück zur Übersicht](../README.md) · [Alle Dokumente](README.md)
