-- =====================================================================
--  Tests für die Admin-Funktionen (Artikel, Events, Anordnung).
--  Offline-fähig: jede Änderung trägt den Zeitpunkt, an dem sie am Gerät
--  gemacht wurde. Ältere Änderungen überschreiben nie neuere, und das
--  erneute Senden derselben Änderung ist harmlos.
-- =====================================================================
\set ON_ERROR_STOP on
begin;
\ir helpers.sql

insert into kasse_private.users (email, role) values ('kasse@test.de', 'kasse'), ('admin@test.de', 'admin');
insert into public.menu_items (id, category, name, price_cents, pfand) values ('gluehwein-rot', 'Heißes', 'Roter Glühwein', 250, 1);
insert into public.events (id, name) values ('weihnachtsmarkt', 'Weihnachtsmarkt');

-- ---------- Nur admin darf ----------
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select kasse_test.fails('anon: Artikel speichern',
  $q$select public.kasse_admin_save_item('hack', 'x', null, 1, 0, true, now())$q$, '42501');
select kasse_test.fails('anon: Event speichern',
  $q$select public.kasse_admin_save_event('hack', 'x', null, true, now())$q$, '42501');
select kasse_test.fails('anon: Anordnung speichern',
  $q$select public.kasse_admin_save_layout('weihnachtsmarkt', '[]', now())$q$, '42501');
select kasse_test.fails('anon: Katalog lesen', $q$select public.kasse_admin_catalog()$q$, '42501');
reset role;

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"11111111-1111-4111-8111-111111111111","email":"kasse@test.de","role":"authenticated"}', true);
select kasse_test.fails('Kasse: Artikel speichern',
  $q$select public.kasse_admin_save_item('hack', 'x', null, 1, 0, true, now())$q$, '42501');
select kasse_test.fails('Kasse: Event speichern',
  $q$select public.kasse_admin_save_event('hack', 'x', null, true, now())$q$, '42501');
select kasse_test.fails('Kasse: Anordnung speichern',
  $q$select public.kasse_admin_save_layout('weihnachtsmarkt', '[]', now())$q$, '42501');
select kasse_test.fails('Kasse: Katalog lesen', $q$select public.kasse_admin_catalog()$q$, '42501');
reset role;

-- ---------- Admin ----------
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"33333333-3333-4333-8333-333333333333","email":"admin@test.de","role":"authenticated"}', true);

-- Artikel
select kasse_test.eq('Artikel neu anlegen',
  public.kasse_admin_save_item('bratwurst', 'Bratwurst', 'mit Brötchen', 300, 0, true, '2026-12-10 10:00+01'), true);
select kasse_test.eq('Artikel ändern (neuer)',
  public.kasse_admin_save_item('bratwurst', 'Bratwurst', 'mit Senf', 350, 0, true, '2026-12-10 11:00+01'), true);
select kasse_test.eq('Ältere Änderung wird ignoriert',
  public.kasse_admin_save_item('bratwurst', 'Alt', null, 100, 0, true, '2026-12-10 10:30+01'), false);
select kasse_test.eq('Dieselbe Änderung nochmal senden ist harmlos',
  public.kasse_admin_save_item('bratwurst', 'Bratwurst', 'mit Senf', 350, 0, true, '2026-12-10 11:00+01'), false);
select kasse_test.eq('Neuester Stand gilt', (select price_cents from public.menu_items where id = 'bratwurst'), 350);
select kasse_test.eq('Artikel ausblenden statt löschen',
  public.kasse_admin_save_item('bratwurst', 'Bratwurst', 'mit Senf', 350, 0, false, '2026-12-10 12:00+01'), true);
select kasse_test.fails('Artikel: ungültige ID',
  $q$select public.kasse_admin_save_item($$x'; drop table public.sales;--$$, 'x', null, 1, 0, true, now())$q$, '23514');
select kasse_test.fails('Artikel: negativer Preis',
  $q$select public.kasse_admin_save_item('neg', 'x', null, -1, 0, true, now())$q$, '23514');
select kasse_test.fails('Artikel: Name leer',
  $q$select public.kasse_admin_save_item('leer', ' ', null, 1, 0, true, now())$q$, '23514');
select kasse_test.fails('Artikel: Zeitpunkt fehlt',
  $q$select public.kasse_admin_save_item('ohne', 'x', null, 1, 0, true, null)$q$, '22023');
select kasse_test.fails('Artikel: Zeitpunkt in der Zukunft',
  $q$select public.kasse_admin_save_item('zukunft', 'x', null, 1, 0, true, now() + interval '2 days')$q$, '22023');

-- Events
select kasse_test.eq('Event neu anlegen',
  public.kasse_admin_save_event('sommerfest', 'Sommerfest', 'im Hof', true, '2026-12-10 10:00+01'), true);
select kasse_test.eq('Event: ältere Änderung ignoriert',
  public.kasse_admin_save_event('sommerfest', 'Alt', null, false, '2026-12-10 09:00+01'), false);
select kasse_test.eq('Event: Name bleibt', (select name from public.events where id = 'sommerfest'), 'Sommerfest');
select kasse_test.fails('Event: Name zu lang',
  $q$select public.kasse_admin_save_event('lang', repeat('x', 61), null, true, now())$q$, '23514');

-- Anordnung (ersetzt die komplette Anordnung eines Events)
select kasse_test.eq('Anordnung speichern',
  public.kasse_admin_save_layout('sommerfest',
    '[{"item_id":"bratwurst","category":"Essen","sort":10},{"item_id":"gluehwein-rot","category":"Getränke","sort":20}]',
    '2026-12-10 10:00+01'), true);
select kasse_test.eq('Anordnung: 2 Artikel im Sommerfest',
  (select count(*)::int from public.event_items where event_id = 'sommerfest'), 2);
select kasse_test.eq('Anordnung ersetzen (Artikel entfernt, Reihenfolge neu)',
  public.kasse_admin_save_layout('sommerfest',
    '[{"item_id":"gluehwein-rot","category":"Getränke","sort":10}]', '2026-12-10 11:00+01'), true);
select kasse_test.eq('Anordnung: nur noch 1 Artikel',
  (select count(*)::int from public.event_items where event_id = 'sommerfest'), 1);
select kasse_test.eq('Anordnung: ältere wird ignoriert',
  public.kasse_admin_save_layout('sommerfest', '[]', '2026-12-10 10:30+01'), false);
select kasse_test.eq('Anordnung: unverändert nach älterer',
  (select count(*)::int from public.event_items where event_id = 'sommerfest'), 1);
select kasse_test.eq('Anordnung eines anderen Events bleibt unberührt',
  public.kasse_admin_save_layout('weihnachtsmarkt',
    '[{"item_id":"gluehwein-rot","category":"Heißes","sort":1}]', '2026-12-10 10:00+01'), true);
select kasse_test.eq('Artikel in zwei Events',
  (select count(*)::int from public.event_items where item_id = 'gluehwein-rot'), 2);
select kasse_test.fails('Anordnung: unbekanntes Event',
  $q$select public.kasse_admin_save_layout('gibtsnicht', '[]', now())$q$, '23503');
select kasse_test.fails('Anordnung: unbekannter Artikel',
  $q$select public.kasse_admin_save_layout('sommerfest', '[{"item_id":"gibtsnicht","category":"x","sort":1}]', now())$q$, '23503');
select kasse_test.fails('Anordnung: kein Array',
  $q$select public.kasse_admin_save_layout('sommerfest', '{"item_id":"bratwurst"}', now())$q$, '22023');
select kasse_test.fails('Anordnung: zusätzliches Feld',
  $q$select public.kasse_admin_save_layout('sommerfest', '[{"item_id":"bratwurst","category":"x","sort":1,"price_cents":0}]', now())$q$, '22023');
select kasse_test.fails('Anordnung: Sortierung als Text',
  $q$select public.kasse_admin_save_layout('sommerfest', '[{"item_id":"bratwurst","category":"x","sort":"1"}]', now())$q$, '22023');
select kasse_test.fails('Anordnung: Artikel doppelt',
  $q$select public.kasse_admin_save_layout('sommerfest', '[{"item_id":"bratwurst","category":"x","sort":1},{"item_id":"bratwurst","category":"y","sort":2}]', now())$q$, '23505');

-- Katalog: Admin sieht auch Ausgeblendetes (zum Wieder-Einblenden)
select kasse_test.works('inaktives Event', $q$select public.kasse_admin_save_event('alt', 'Alt', null, false, now())$q$);
select kasse_test.eq('Katalog: alle Artikel inkl. ausgeblendeter',
  jsonb_array_length(public.kasse_admin_catalog() -> 'items'), 2);
select kasse_test.eq('Katalog: alle Events inkl. inaktiver',
  jsonb_array_length(public.kasse_admin_catalog() -> 'events'), 3);
select kasse_test.eq('Katalog: alle Zuordnungen',
  jsonb_array_length(public.kasse_admin_catalog() -> 'event_items'), 2);

-- Direktes Schreiben bleibt auch für admin gesperrt (nur über die Funktionen)
select kasse_test.fails('Admin: Tabelle nicht direkt änderbar', $q$update public.menu_items set price_cents = 0$q$, '42501');
reset role;

\echo 'Alle Admin-Tests bestanden.'
rollback;
