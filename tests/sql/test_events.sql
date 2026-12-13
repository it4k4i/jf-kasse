-- =====================================================================
--  Tests für Events: ein Artikel kann in mehreren Events vorkommen,
--  mehrere Events können gleichzeitig aktiv sein.
-- =====================================================================
\set ON_ERROR_STOP on
begin;
\ir helpers.sql

insert into public.menu_items (id, category, name, price_cents, pfand, sort) values
  ('gluehwein-rot', 'Heißes', 'Roter Glühwein', 250, 1, 1),
  ('bratwurst',     'Essen',  'Bratwurst',      300, 0, 2);
insert into kasse_private.users (email, role) values ('kasse@test.de', 'kasse');

-- ---------- Admin-Seite: Anlegen und Constraints ----------
select kasse_test.works('Event anlegen',
  $q$insert into public.events (id, name, subtitle) values
       ('weihnachtsmarkt', 'Weihnachtsmarkt', 'Feuerwehr Eppertshausen'),
       ('sommerfest', 'Sommerfest', null),
       ('alt', 'Altes Fest', null)$q$);
select kasse_test.works('Event deaktivieren',
  $q$update public.events set active = false where id = 'alt'$q$);
select kasse_test.works('Ein Artikel in mehreren Events',
  $q$insert into public.event_items (event_id, item_id, category, sort) values
       ('weihnachtsmarkt', 'gluehwein-rot', 'Heißes & Warmes', 10),
       ('sommerfest',      'gluehwein-rot', 'Getränke', 20),
       ('sommerfest',      'bratwurst',     'Essen', 10),
       ('alt',             'bratwurst',     'Essen', 10)$q$);
select kasse_test.fails('Artikel doppelt im selben Event',
  $q$insert into public.event_items (event_id, item_id, category) values ('sommerfest', 'bratwurst', 'x')$q$, '23505');
select kasse_test.fails('Zuordnung zu unbekanntem Event',
  $q$insert into public.event_items (event_id, item_id, category) values ('gibtsnicht', 'bratwurst', 'x')$q$, '23503');
select kasse_test.fails('Zuordnung zu unbekanntem Artikel',
  $q$insert into public.event_items (event_id, item_id, category) values ('sommerfest', 'gibtsnicht', 'x')$q$, '23503');
select kasse_test.fails('Event-ID mit SQL-Zeichen',
  $q$insert into public.events (id, name) values ('x''; drop table sales;--', 'x')$q$, '23514');
select kasse_test.fails('Event-Name leer',
  $q$insert into public.events (id, name) values ('leer', '   ')$q$, '23514');
select kasse_test.fails('Event-Name zu lang',
  $q$insert into public.events (id, name) values ('lang', repeat('x', 61))$q$, '23514');
select kasse_test.fails('Event-Untertitel zu lang',
  $q$insert into public.events (id, name, subtitle) values ('lang', 'x', repeat('x', 81))$q$, '23514');
select kasse_test.fails('Kategorie leer',
  $q$insert into public.event_items (event_id, item_id, category) values ('weihnachtsmarkt', 'bratwurst', ' ')$q$, '23514');
delete from public.events where id = 'alt';
select kasse_test.count_is('Event löschen entfernt seine Zuordnungen',
  $q$select count(*) from public.event_items where event_id = 'alt'$q$, 0);
insert into public.events (id, name, active) values ('alt', 'Altes Fest', false);
insert into public.event_items (event_id, item_id, category) values ('alt', 'bratwurst', 'Essen');

-- ---------- anon: nur aktive Events lesen, nichts schreiben ----------
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select kasse_test.count_is('anon: sieht beide aktiven Events', 'select count(*) from public.events', 2);
select kasse_test.count_is('anon: sieht Zuordnungen nur aktiver Events', 'select count(*) from public.event_items', 3);
select kasse_test.fails('anon: Event anlegen', $q$insert into public.events (id, name) values ('hack', 'x')$q$, '42501');
select kasse_test.fails('anon: Event umbenennen', $q$update public.events set name = 'x'$q$, '42501');
select kasse_test.fails('anon: Event löschen', $q$delete from public.events$q$, '42501');
select kasse_test.fails('anon: Zuordnung anlegen',
  $q$insert into public.event_items (event_id, item_id, category) values ('sommerfest', 'gluehwein-rot', 'x')$q$, '42501');
select kasse_test.fails('anon: Anordnung ändern', $q$update public.event_items set sort = 0$q$, '42501');
reset role;

-- ---------- Kasse: darf lesen, aber nicht schreiben ----------
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"11111111-1111-4111-8111-111111111111","email":"kasse@test.de","role":"authenticated"}', true);
select kasse_test.count_is('Kasse: sieht aktive Events', 'select count(*) from public.events', 2);
select kasse_test.fails('Kasse: Event anlegen', $q$insert into public.events (id, name) values ('hack', 'x')$q$, '42501');
select kasse_test.fails('Kasse: Anordnung ändern', $q$update public.event_items set sort = 0$q$, '42501');
select kasse_test.fails('Kasse: Zuordnung löschen', $q$delete from public.event_items$q$, '42501');

-- ---------- Verkäufe tragen das Event, an dem verkauft wurde ----------
create function pg_temp.sale(p_event text, p_total int default 250) returns text language sql as $$
  select format(
    'insert into public.sales (id, sold_at, device, items, pfand_cents, total_cents, event_id) values (gen_random_uuid(), now(), %L, %L::jsonb, 100, %s, %L)',
    'Tablet 1', '[{"item_id":"gluehwein-rot","name":"Roter Glühwein","qty":1,"price_cents":250}]', p_total, p_event)
$$;
select kasse_test.works('Kasse: Verkauf mit Event', pg_temp.sale('weihnachtsmarkt'));
select kasse_test.works('Kasse: Verkauf im zweiten aktiven Event', pg_temp.sale('sommerfest', 300));
select kasse_test.works('Kasse: Verkauf ohne Event (Gerät mit alter Version)', pg_temp.sale(null, 400));
select kasse_test.works('Kasse: Event noch nicht synchronisiert (offline angelegt)', pg_temp.sale('neu-offline', 500));
select kasse_test.fails('Kasse: Event-ID mit SQL-Zeichen', pg_temp.sale($$x'); drop table public.sales;--$$), '23514');
select kasse_test.fails('Kasse: Event-ID zu lang', pg_temp.sale(repeat('a', 41)), '23514');
reset role;

-- ---------- Auswertung pro Event ----------
insert into kasse_private.users (email, role) values ('admin@test.de', 'admin');
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"33333333-3333-4333-8333-333333333333","email":"admin@test.de","role":"authenticated"}', true);
select kasse_test.eq('Auswertung ohne Filter: alle 4 Verkäufe',
  (public.kasse_report(current_date, current_date) -> 'summary' ->> 'sales')::int, 4);
select kasse_test.eq('Auswertung nur Weihnachtsmarkt',
  (public.kasse_report(current_date, current_date, p_event => 'weihnachtsmarkt') -> 'summary' ->> 'total_cents')::int, 250);
select kasse_test.eq('Auswertung nur Sommerfest',
  (public.kasse_report(current_date, current_date, p_event => 'sommerfest') -> 'summary' ->> 'sales')::int, 1);
select kasse_test.eq('Auswertung: Aufteilung nach Event (inkl. ohne Event)',
  jsonb_array_length(public.kasse_report(current_date, current_date) -> 'events'), 4);
select kasse_test.eq('Auswertung: Event-Name in der Aufteilung',
  (select e ->> 'name' from jsonb_array_elements(public.kasse_report(current_date, current_date) -> 'events') e
   where e ->> 'event_id' = 'sommerfest'), 'Sommerfest');
reset role;

\echo 'Alle Event-Tests bestanden.'
rollback;
