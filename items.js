/*
 * ============================================================
 *  Getränkekarte & Einstellungen
 * ============================================================
 *  Neuen Artikel hinzufügen: eine Zeile in die passende Kategorie kopieren
 *  und anpassen. Neue Kategorie: einen weiteren { category, items } Block.
 *
 *  Felder pro Artikel:
 *    id     eindeutiger Kurzname (nur a-z, 0-9, "-"), NICHT doppelt vergeben
 *    name   Anzeigename auf der Kachel
 *    price  Preis in Euro (Punkt statt Komma: 2.50)
 *    pfand  Anzahl Becher/Gläser mit Pfand, die mit dem Artikel rausgehen
 *           (0 = kein Pfand)
 *    note   optional, kleine Zusatzzeile auf der Kachel
 * ============================================================
 */

window.CONFIG = {
  title: "Jugendfeuerwehr Weihnachtsmarkt",
  subtitle: "Feuerwehr Eppertshausen",
  currency: "EUR",

  // Pfand pro Becher/Glas in Euro
  pfand: 1.0,

  // Schnellwahl-Buttons für das gegebene Geld (Euro)
  cashButtons: [0.5, 1, 2, 5, 10, 20, 50],

  // SHA-256-Hash des Passworts (Standard: 112112).
  // Neuen Hash erzeugen:  echo -n "NEUESPASSWORT" | sha256sum
  // Alternativ das GitHub-Secret KASSE_PASSWORD setzen – dann ersetzt der
  // Deploy-Workflow diesen Wert automatisch.
  passwordHash: "c899ed0bd28dd27b2db3326cdba134627a4f32ee642ce52a03e3b71a62b4b029",
};

window.MENU = [
  {
    category: "Heißes & Warmes",
    items: [
      { id: "gluehwein-rot",   name: "Roter Glühwein", price: 2.5, pfand: 1 },
      { id: "gluehwein-apfel", name: "Apfelglühwein",  price: 2.5, pfand: 1 },
      { id: "kinderpunsch",    name: "Kinderpunsch",   price: 2.0, pfand: 1 },
      { id: "schuss",          name: "+ Schuss",       price: 1.0, pfand: 0, note: "Amaretto, Rum" },
    ],
  },
  {
    category: "Bier",
    items: [
      { id: "augustiner-hell", name: "Augustiner Hell", price: 2.5, pfand: 1, note: "0,33 l" },
    ],
  },
  {
    category: "Liköre & Schnäpse",
    items: [
      { id: "likoer",    name: "Likör / Schnaps", price: 2.0,  pfand: 1, note: "Black Moon · Kaiserbirn · Eierlikör · Koasa Nuss · Zwetschge · Haselnuss" },
      { id: "brettchen", name: "Brettchen (11er)", price: 20.0, pfand: 11 },
    ],
  },
];
