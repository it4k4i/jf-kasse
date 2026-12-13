-- =====================================================================
--  Startdaten: aktuelle Getränkekarte + Pfand + Kassen-Benutzer
--  Nach schema.sql ausführen. Bestehende Artikel werden aktualisiert.
-- =====================================================================

insert into public.menu_items (id, category, name, note, price_cents, pfand, sort) values
  ('gluehwein-rot',   'Heißes & Warmes',   'Roter Glühwein',   null,            250,  1, 10),
  ('gluehwein-apfel', 'Heißes & Warmes',   'Apfelglühwein',    null,            250,  1, 20),
  ('kinderpunsch',    'Heißes & Warmes',   'Kinderpunsch',     null,            200,  1, 30),
  ('gluehwein-rot-schuss',   'Mit Schuss', 'Roter Glühwein + Schuss', 'Amaretto / Rum', 350, 1, 34),
  ('gluehwein-apfel-schuss', 'Mit Schuss', 'Apfelglühwein + Schuss',  'Amaretto / Rum', 350, 1, 36),
  ('kinderpunsch-schuss',    'Mit Schuss', 'Kinderpunsch + Schuss',   'Amaretto / Rum', 300, 1, 38),
  ('augustiner-hell', 'Bier',              'Augustiner Hell',  '0,33 l',        250,  1, 50),
  ('likoer',          'Liköre & Schnäpse', 'Likör / Schnaps',
     'Black Moon · Kaiserbirn · Eierlikör · Koasa Nuss · Zwetschge · Haselnuss',  200,  1, 60),
  ('brettchen',       'Liköre & Schnäpse', 'Brettchen (11er)', null,           2000, 11, 70)
on conflict (id) do update set
  category = excluded.category, name = excluded.name, note = excluded.note,
  price_cents = excluded.price_cents, pfand = excluded.pfand, sort = excluded.sort;

-- Früher gab es "+ Schuss" als einzelne Kachel. Ausblenden statt löschen,
-- damit alte Verkäufe in der Auswertung erhalten bleiben.
update public.menu_items set active = false where id = 'schuss';

-- Event für den Weihnachtsmarkt mit allen aktiven Artikeln. Eine schon
-- vorhandene Anordnung (z. B. aus dem Editor) bleibt unangetastet.
insert into public.events (id, name, subtitle) values
  ('weihnachtsmarkt', 'Jugendfeuerwehr Weihnachtsmarkt', 'Feuerwehr Eppertshausen')
on conflict (id) do nothing;
insert into public.event_items (event_id, item_id, category, sort)
  select 'weihnachtsmarkt', id, category, sort from public.menu_items where active
on conflict do nothing;

insert into public.settings (key, value) values ('pfand_cents', '100')
on conflict (key) do update set value = excluded.value;

-- Die beiden Benutzer (E-Mails klein schreiben, genauso in Supabase unter
-- Authentication → Users anlegen):
--   kasse = darf nur abrechnen
--   admin = darf abrechnen und die Auswertung sehen
insert into kasse_private.users (email, role) values
  ('kasse@example.com', 'kasse'),
  ('admin@example.com', 'admin')
on conflict (email) do update set role = excluded.role;
