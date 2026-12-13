-- =====================================================================
--  Kategorien nebeneinander (Tablet): je Event und Kategorie das Merkmal
--  „steht neben der vorherigen“. Wird mit der Anordnung gespeichert.
-- =====================================================================
\set ON_ERROR_STOP on
begin;
\ir helpers.sql

insert into kasse_private.users (email, role) values ('kasse@test.de', 'kasse'), ('admin@test.de', 'admin');
insert into public.menu_items (id, category, name, price_cents) values
  ('gluehwein', 'x', 'Glühwein', 250), ('bier', 'x', 'Bier', 250), ('likoer', 'x', 'Likör', 200);
insert into public.events (id, name) values ('wm', 'Weihnachtsmarkt'), ('alt', 'Alt');
update public.events set active = false where id = 'alt';
insert into public.event_categories (event_id, category, beside) values ('alt', 'Bier', true);

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"33333333-3333-4333-8333-333333333333","email":"admin@test.de","role":"authenticated"}', true);

select kasse_test.eq('Anordnung mit Kategorien speichern',
  public.kasse_admin_save_layout('wm',
    '[{"item_id":"gluehwein","category":"Heißes","sort":10},{"item_id":"bier","category":"Bier","sort":20},{"item_id":"likoer","category":"Schnaps","sort":30}]',
    '2026-12-10 10:00+01',
    '[{"category":"Heißes","beside":false},{"category":"Bier","beside":true}]'), true);
select kasse_test.eq('Bier steht neben Heißes',
  (select beside from public.event_categories where event_id = 'wm' and category = 'Bier'), true);
select kasse_test.eq('Neue Anordnung ersetzt die Kategorien',
  public.kasse_admin_save_layout('wm', '[{"item_id":"bier","category":"Bier","sort":10}]', '2026-12-10 11:00+01',
    '[{"category":"Bier","beside":false}]'), true);
select kasse_test.eq('Nur noch eine Kategorie gespeichert',
  (select count(*)::int from public.event_categories where event_id = 'wm'), 1);
select kasse_test.eq('Ohne Kategorien (ältere Warteschlange) = alles untereinander',
  public.kasse_admin_save_layout('wm', '[{"item_id":"bier","category":"Bier","sort":10}]', '2026-12-10 12:00+01'), true);
select kasse_test.eq('Keine Kategorie-Einträge mehr',
  (select count(*)::int from public.event_categories where event_id = 'wm'), 0);
select kasse_test.eq('Ältere Änderung ändert die Kategorien nicht',
  public.kasse_admin_save_layout('wm', '[]', '2026-12-10 09:00+01', '[{"category":"Bier","beside":true}]'), false);
select kasse_test.eq('… weiterhin keine',
  (select count(*)::int from public.event_categories where event_id = 'wm'), 0);
select kasse_test.fails('Kategorien: kein Array',
  $q$select public.kasse_admin_save_layout('wm', '[]', now(), '{"category":"x"}')$q$, '22023');
select kasse_test.fails('Kategorien: zusätzliches Feld',
  $q$select public.kasse_admin_save_layout('wm', '[]', now(), '[{"category":"x","beside":true,"width":3}]')$q$, '22023');
select kasse_test.fails('Kategorien: beside als Text',
  $q$select public.kasse_admin_save_layout('wm', '[]', now(), '[{"category":"x","beside":"ja"}]')$q$, '22023');
select kasse_test.fails('Kategorien: doppelt',
  $q$select public.kasse_admin_save_layout('wm', '[]', now(), '[{"category":"x","beside":true},{"category":"x","beside":false}]')$q$, '23505');
select kasse_test.fails('Kategorien: Name leer',
  $q$select public.kasse_admin_save_layout('wm', '[]', now(), '[{"category":" ","beside":true}]')$q$, '23514');
select kasse_test.eq('Katalog enthält die Kategorien',
  jsonb_array_length(public.kasse_admin_catalog() -> 'event_categories'), 1);
reset role;

-- Lesen: nur Kategorien aktiver Events, schreiben niemand direkt
reset role;
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select kasse_test.count_is('anon: sieht keine Kategorien inaktiver Events',
  $q$select count(*) from public.event_categories where event_id = 'alt'$q$, 0);
select kasse_test.fails('anon: Kategorie anlegen',
  $q$insert into public.event_categories (event_id, category, beside) values ('wm', 'x', true)$q$, '42501');
reset role;
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"11111111-1111-4111-8111-111111111111","email":"kasse@test.de","role":"authenticated"}', true);
select kasse_test.fails('Kasse: Kategorie ändern', $q$update public.event_categories set beside = false$q$, '42501');
select kasse_test.fails('Kasse: Anordnung mit Kategorien speichern',
  $q$select public.kasse_admin_save_layout('wm', '[]', now(), '[]')$q$, '42501');
reset role;

\echo 'Alle Kategorie-Tests bestanden.'
rollback;
