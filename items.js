/*
 * ============================================================
 *  Getränkekarte & Einstellungen
 * ============================================================
 *  Ist Supabase eingerichtet, kommt die Preisliste aus der Datenbank
 *  (Tabelle menu_items). Diese Liste hier ist dann nur der Notfall-
 *  Fallback, falls ein Gerät noch nie online war.
 * ------------------------------------------------------------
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

  // Kassen-Passwort: wird beim Deploy aus dem GitHub-Secret KASSE_PASSWORD
  // als PBKDF2-Hash (mit zufälligem Salt) eingesetzt. Im Repo bleibt es leer.
  password: { salt: "", hash: "", iterations: 0 },

  // Supabase – leer lassen = ohne Backend.
  // Werden beim Deploy aus den GitHub-Secrets SUPABASE_URL und
  // SUPABASE_ANON_KEY eingesetzt. Der anon/publishable Key ist dafür gedacht,
  // im Browser zu stehen; geschützt wird über Row Level Security.
  supabaseUrl: "",
  supabaseAnonKey: "",

  // Login-Domain (optional, GitHub-Secret KASSE_LOGIN_DOMAIN): Ist sie gesetzt,
  // tippt man beim Anmelden nur "kasse" statt "kasse@domain.de".
  loginDomain: "",

  // Benutzer für die automatische Anmeldung nach der PIN-Eingabe
  // (Supabase-Passwort dieses Benutzers = Kassen-Passwort). Leer = aus.
  kasseUser: "kasse",

  // Wird nur beim Bauen einer Branch-Vorschau gesetzt – nicht von Hand ändern.
  preview: "",
};

window.MENU = [
  {
    category: "Heißes & Warmes",
    items: [
      { id: "gluehwein-rot",   name: "Roter Glühwein", price: 2.5, pfand: 1 },
      { id: "gluehwein-apfel", name: "Apfelglühwein",  price: 2.5, pfand: 1 },
      { id: "kinderpunsch",    name: "Kinderpunsch",   price: 2.0, pfand: 1 },
    ],
  },
  {
    category: "Mit Schuss",
    items: [
      { id: "gluehwein-rot-schuss",   name: "Roter Glühwein + Schuss", price: 3.5, pfand: 1, note: "Amaretto / Rum" },
      { id: "gluehwein-apfel-schuss", name: "Apfelglühwein + Schuss",  price: 3.5, pfand: 1, note: "Amaretto / Rum" },
      { id: "kinderpunsch-schuss",    name: "Kinderpunsch + Schuss",   price: 3.0, pfand: 1, note: "Amaretto / Rum" },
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
