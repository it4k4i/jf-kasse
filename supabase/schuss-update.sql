-- Einmal im Supabase SQL-Editor ausführen.
-- Legt die drei "+ Schuss"-Kacheln an und blendet die alte Einzel-Kachel aus.
-- Andere Artikel und Preise bleiben unverändert.

insert into public.menu_items (id, category, name, note, price_cents, pfand, sort) values
  ('gluehwein-rot-schuss',   'Mit Schuss', 'Roter Glühwein + Schuss', 'Amaretto / Rum', 350, 1, 34),
  ('gluehwein-apfel-schuss', 'Mit Schuss', 'Apfelglühwein + Schuss',  'Amaretto / Rum', 350, 1, 36),
  ('kinderpunsch-schuss',    'Mit Schuss', 'Kinderpunsch + Schuss',   'Amaretto / Rum', 300, 1, 38)
on conflict (id) do update set
  category = excluded.category, name = excluded.name, note = excluded.note,
  price_cents = excluded.price_cents, pfand = excluded.pfand, sort = excluded.sort, active = true;

update public.menu_items set active = false where id = 'schuss';
