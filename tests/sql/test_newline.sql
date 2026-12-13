-- =====================================================================
--  Kacheln untereinander: je Kachel im Event das Merkmal „beginnt eine
--  neue Zeile“ (newline). Ohne Merkmal fließen die Kacheln nebeneinander.
-- =====================================================================
\set ON_ERROR_STOP on
begin;
\ir helpers.sql

insert into kasse_private.users (email, role) values ('admin@test.de', 'admin');
insert into public.menu_items (id, category, name, price_cents) values
  ('a', 'x', 'A', 100), ('b', 'x', 'B', 100), ('c', 'x', 'C', 100);
insert into public.events (id, name) values ('wm', 'Weihnachtsmarkt');

select kasse_test.eq('Standard: keine neue Zeile',
  (select column_default from information_schema.columns
   where table_schema = 'public' and table_name = 'event_items' and column_name = 'newline'), 'false');

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"33333333-3333-4333-8333-333333333333","email":"admin@test.de","role":"authenticated"}', true);

select kasse_test.eq('Anordnung mit neuen Zeilen speichern',
  public.kasse_admin_save_layout('wm',
    '[{"item_id":"a","category":"X","sort":10},{"item_id":"b","category":"X","sort":20,"newline":true},{"item_id":"c","category":"X","sort":30,"newline":false}]',
    '2026-12-10 10:00+01'), true);
select kasse_test.eq('b beginnt eine neue Zeile',
  (select newline from public.event_items where event_id = 'wm' and item_id = 'b'), true);
select kasse_test.eq('a ohne Angabe: keine neue Zeile',
  (select newline from public.event_items where event_id = 'wm' and item_id = 'a'), false);
select kasse_test.eq('Katalog liefert das Merkmal',
  (select count(*)::int from jsonb_array_elements(public.kasse_admin_catalog() -> 'event_items') x
   where (x ->> 'newline')::boolean), 1);
select kasse_test.fails('newline als Text',
  $q$select public.kasse_admin_save_layout('wm', '[{"item_id":"a","category":"X","sort":1,"newline":"ja"}]', now())$q$, '22023');
select kasse_test.fails('unbekanntes Feld weiterhin verboten',
  $q$select public.kasse_admin_save_layout('wm', '[{"item_id":"a","category":"X","sort":1,"newline":true,"x":1}]', now())$q$, '22023');
reset role;

\echo 'Alle Zeilen-Tests bestanden.'
rollback;
