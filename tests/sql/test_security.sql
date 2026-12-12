-- =====================================================================
--  Sicherheitstests für supabase/schema.sql
--  Läuft komplett in einer Transaktion und wird am Ende zurückgerollt.
--  Bricht beim ersten fehlgeschlagenen Test mit Fehlermeldung ab.
-- =====================================================================
\set ON_ERROR_STOP on
begin;

-- ---------- Test-Helfer ----------
create schema kasse_test;
grant usage on schema kasse_test to anon, authenticated;

-- Erwartet, dass das SQL mit dem angegebenen SQLSTATE fehlschlägt
create function kasse_test.fails(label text, stmt text, expected text) returns void
language plpgsql as $$
begin
  begin
    execute stmt;
  exception when others then
    if sqlstate <> expected then
      raise exception 'FAIL [%]: erwartet SQLSTATE %, bekommen % (%)', label, expected, sqlstate, sqlerrm;
    end if;
    raise notice 'ok   %', label;
    return;
  end;
  raise exception 'FAIL [%]: hätte fehlschlagen müssen', label;
end $$;

-- Erwartet, dass das SQL funktioniert
create function kasse_test.works(label text, stmt text) returns void
language plpgsql as $$
begin
  execute stmt;
  raise notice 'ok   %', label;
exception when others then
  raise exception 'FAIL [%]: % (%)', label, sqlerrm, sqlstate;
end $$;

-- Erwartet ein bestimmtes Zählergebnis
create function kasse_test.count_is(label text, stmt text, expected bigint) returns void
language plpgsql as $$
declare n bigint;
begin
  execute stmt into n;
  if n is distinct from expected then
    raise exception 'FAIL [%]: erwartet %, bekommen %', label, expected, n;
  end if;
  raise notice 'ok   %', label;
end $$;

grant execute on all functions in schema kasse_test to anon, authenticated;

-- Gültiger Verkauf als SQL-Vorlage; %s wird ersetzt
create function kasse_test.sale(
  p_id uuid default gen_random_uuid(),
  p_items text default '[{"item_id":"gluehwein-rot","name":"Roter Glühwein","qty":2,"price_cents":250}]',
  p_device text default 'Tablet 1',
  p_sold_at text default 'now()',
  p_returns int default 0,
  p_total int default 700
) returns text language sql as $$
  select format(
    'insert into public.sales (id, sold_at, device, items, pfand_count, returns_count, pfand_cents, total_cents) values (%L, %s, %L, %L::jsonb, 2, %s, 100, %s)',
    p_id, p_sold_at, p_device, p_items, p_returns, p_total)
$$;
grant execute on function kasse_test.sale to anon, authenticated;

-- ---------- Testdaten (als Admin) ----------
insert into public.menu_items (id, category, name, price_cents, pfand, sort) values
  ('gluehwein-rot', 'Heißes', 'Roter Glühwein', 250, 1, 1),
  ('kinderpunsch',  'Heißes', 'Kinderpunsch',   200, 1, 2),
  ('geheim',        'Heißes', 'Ausgeblendet',   999, 0, 3);
update public.menu_items set active = false where id = 'geheim';
insert into public.settings (key, value) values ('pfand_cents', '100'), ('intern', '"geheim"');
insert into kasse_private.users (email, role) values ('kasse@test.de', 'kasse');

-- Admin-Seite: Constraints auf der Preisliste
select kasse_test.fails('Benutzer: unbekannte Rolle',
  $q$insert into kasse_private.users values ('x@test.de', 'superuser')$q$, '23514');
select kasse_test.fails('Benutzer: E-Mail groß geschrieben',
  $q$insert into kasse_private.users values ('X@test.de', 'kasse')$q$, '23514');
select kasse_test.fails('menu: id mit SQL-Zeichen',
  $q$insert into public.menu_items (id, category, name, price_cents) values ('x''; drop table sales;--', 'a', 'b', 1)$q$, '23514');
select kasse_test.fails('menu: negativer Preis',
  $q$insert into public.menu_items (id, category, name, price_cents) values ('neg', 'a', 'b', -1)$q$, '23514');
select kasse_test.fails('menu: Name zu lang',
  $q$insert into public.menu_items (id, category, name, price_cents) values ('lang', 'a', repeat('x', 61), 1)$q$, '23514');

-- =====================================================================
--  Rolle: anon (jeder im Internet mit dem öffentlichen Key)
-- =====================================================================
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);

select kasse_test.count_is('anon: sieht nur aktive Artikel', 'select count(*) from public.menu_items', 2);
select kasse_test.count_is('anon: sieht nur erlaubte Settings', 'select count(*) from public.settings', 1);
select kasse_test.fails('anon: Artikel anlegen',  $q$insert into public.menu_items (id, category, name, price_cents) values ('hack', 'a', 'b', 1)$q$, '42501');
select kasse_test.fails('anon: Preis ändern',     $q$update public.menu_items set price_cents = 0$q$, '42501');
select kasse_test.fails('anon: Artikel löschen',  $q$delete from public.menu_items$q$, '42501');
select kasse_test.fails('anon: Settings ändern',  $q$update public.settings set value = '0'$q$, '42501');
select kasse_test.fails('anon: Verkauf eintragen', kasse_test.sale(), '42501');
select kasse_test.fails('anon: Verkäufe lesen',   $q$select * from public.sales$q$, '42501');
select kasse_test.fails('anon: Allowlist lesen',  $q$select * from kasse_private.users$q$, '42501');
select kasse_test.fails('anon: is_allowed()',     $q$select kasse_private.is_allowed()$q$, '42501');
select kasse_test.fails('anon: Auswertung lesen', $q$select * from public.kasse_umsatz_pro_artikel$q$, '42501');
select kasse_test.fails('anon: Auswertung Stunde', $q$select * from public.kasse_umsatz_pro_stunde$q$, '42501');
reset role;

-- =====================================================================
--  Rolle: authenticated, aber NICHT freigeschaltet (fremder Account)
-- =====================================================================
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"22222222-2222-4222-8222-222222222222","email":"angreifer@evil.test","role":"authenticated"}', true);

select kasse_test.fails('fremder Account: Verkauf eintragen', kasse_test.sale(), '42501');
select kasse_test.fails('fremder Account: doppelt mit ON CONFLICT',
  kasse_test.sale() || ' on conflict (id) do nothing', '42501');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select kasse_test.fails('authenticated ohne sub', kasse_test.sale(), '42501');
reset role;

-- =====================================================================
--  Rolle: authenticated + freigeschaltet (die echte Kasse)
-- =====================================================================
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"11111111-1111-4111-8111-111111111111","email":"KASSE@test.de","role":"authenticated"}', true);

select kasse_test.works('Kasse: gültigen Verkauf eintragen',
  kasse_test.sale('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'));
select kasse_test.works('Kasse: nur Pfand-Rückgabe (ohne Artikel)',
  kasse_test.sale(p_items => '[]', p_returns => 3, p_total => -300));
select kasse_test.works('Kasse: Offline-Verkauf von vor 2 Tagen',
  kasse_test.sale(p_sold_at => $$now() - interval '2 days'$$));

-- Doppelt senden (Netzabbruch) → still ignorieren
select kasse_test.works('Kasse: doppelter Verkauf mit ON CONFLICT DO NOTHING',
  kasse_test.sale('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') || ' on conflict (id) do nothing');
select kasse_test.fails('Kasse: doppelte ID ohne ON CONFLICT',
  kasse_test.sale('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), '23505');

-- SQL-Injection-Versuche in Textfeldern werden als harmloser Text gespeichert
select kasse_test.works('Injection: Gerätename mit SQL wird nur Text',
  kasse_test.sale('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', p_device => $$'); drop table public.sales; --$$));
select kasse_test.works('Injection: Artikelname mit SQL/HTML wird nur Text',
  kasse_test.sale(p_items => $j$[{"item_id":"likoer","name":"<script>alert(1)</script>'; drop table x;--","qty":1,"price_cents":200}]$j$));

-- Lesen, Ändern, Löschen ist der Kasse verboten
select kasse_test.fails('Kasse: Verkäufe komplett lesen', $q$select * from public.sales$q$, '42501');
select kasse_test.count_is('Kasse: sieht nur IDs eigener Verkäufe', 'select count(id) from public.sales', 5);
select kasse_test.fails('Kasse: Summen lesen verboten', $q$select total_cents from public.sales$q$, '42501');
select kasse_test.fails('Kasse: Artikel lesen verboten', $q$select items from public.sales$q$, '42501');
select kasse_test.fails('Kasse: Verkauf ändern',  $q$update public.sales set total_cents = 0$q$, '42501');
select kasse_test.fails('Kasse: Verkauf löschen', $q$delete from public.sales$q$, '42501');
select kasse_test.fails('Kasse: Preisliste ändern', $q$update public.menu_items set price_cents = 1$q$, '42501');
select kasse_test.fails('Kasse: Auswertung lesen', $q$select * from public.kasse_verkaufte_artikel$q$, '42501');
select kasse_test.fails('Kasse: kann sich nicht zum Admin machen',
  $q$insert into kasse_private.users values ('neu@evil.test', 'admin')$q$, '42501');

-- Server-Felder dürfen nicht gefälscht werden
select kasse_test.fails('Fälschung: user_id setzen',
  $q$insert into public.sales (id, sold_at, device, items, pfand_cents, total_cents, user_id)
     values (gen_random_uuid(), now(), 'x', '[{"item_id":"a","name":"a","qty":1,"price_cents":1}]', 100, 1,
             '22222222-2222-4222-8222-222222222222')$q$, '42501');
select kasse_test.fails('Fälschung: received_at setzen',
  $q$insert into public.sales (id, sold_at, device, items, pfand_cents, total_cents, received_at)
     values (gen_random_uuid(), now(), 'x', '[{"item_id":"a","name":"a","qty":1,"price_cents":1}]', 100, 1, now())$q$, '42501');
select kasse_test.fails('Zeit: Verkauf in der Zukunft', kasse_test.sale(p_sold_at => $$now() + interval '3 days'$$), '23514');
select kasse_test.fails('Zeit: Verkauf uralt',          kasse_test.sale(p_sold_at => $$now() - interval '400 days'$$), '23514');

-- Strikte Prüfung der Artikelzeilen
select kasse_test.fails('Items: kein Array',
  kasse_test.sale(p_items => '{"item_id":"a"}'), '23514');
select kasse_test.fails('Items: zusätzliches Feld',
  kasse_test.sale(p_items => '[{"item_id":"a","name":"a","qty":1,"price_cents":1,"admin":true}]'), '23514');
select kasse_test.fails('Items: fehlendes Feld',
  kasse_test.sale(p_items => '[{"item_id":"a","name":"a","qty":1}]'), '23514');
select kasse_test.fails('Items: Menge 0',
  kasse_test.sale(p_items => '[{"item_id":"a","name":"a","qty":0,"price_cents":1}]'), '23514');
select kasse_test.fails('Items: negative Menge',
  kasse_test.sale(p_items => '[{"item_id":"a","name":"a","qty":-5,"price_cents":1}]'), '23514');
select kasse_test.fails('Items: Kommazahl als Menge',
  kasse_test.sale(p_items => '[{"item_id":"a","name":"a","qty":1.5,"price_cents":1}]'), '23514');
select kasse_test.fails('Items: Menge als Text',
  kasse_test.sale(p_items => '[{"item_id":"a","name":"a","qty":"1","price_cents":1}]'), '23514');
select kasse_test.fails('Items: Menge 1000',
  kasse_test.sale(p_items => '[{"item_id":"a","name":"a","qty":1000,"price_cents":1}]'), '23514');
select kasse_test.fails('Items: negativer Preis',
  kasse_test.sale(p_items => '[{"item_id":"a","name":"a","qty":1,"price_cents":-100}]'), '23514');
select kasse_test.fails('Items: absurder Preis',
  kasse_test.sale(p_items => '[{"item_id":"a","name":"a","qty":1,"price_cents":99999999}]'), '23514');
select kasse_test.fails('Items: Exponent-Schreibweise (1e3 = 1000)',
  kasse_test.sale(p_items => '[{"item_id":"a","name":"a","qty":1e3,"price_cents":1}]'), '23514');
select kasse_test.fails('Items: Menge 1.0',
  kasse_test.sale(p_items => '[{"item_id":"a","name":"a","qty":1.0,"price_cents":1}]'), '23514');
select kasse_test.fails('Items: SQL in item_id',
  kasse_test.sale(p_items => $j$[{"item_id":"a'; drop table public.sales;--","name":"a","qty":1,"price_cents":1}]$j$), '23514');
select kasse_test.fails('Items: leerer Name',
  kasse_test.sale(p_items => '[{"item_id":"a","name":"","qty":1,"price_cents":1}]'), '23514');
select kasse_test.fails('Items: Name zu lang',
  kasse_test.sale(p_items => format('[{"item_id":"a","name":"%s","qty":1,"price_cents":1}]', repeat('x', 61))), '23514');
select kasse_test.fails('Items: verschachteltes Objekt',
  kasse_test.sale(p_items => '[{"item_id":{"x":1},"name":"a","qty":1,"price_cents":1}]'), '23514');
select kasse_test.fails('Items: mehr als 50 Zeilen',
  kasse_test.sale(p_items => (select jsonb_agg(jsonb_build_object('item_id','a','name','a','qty',1,'price_cents',1))::text
                              from generate_series(1, 51))), '23514');
select kasse_test.fails('Verkauf: leer (keine Artikel, keine Rückgabe)',
  kasse_test.sale(p_items => '[]'), '23514');
select kasse_test.fails('Verkauf: Gerätename leer', kasse_test.sale(p_device => '   '), '23514');
select kasse_test.fails('Verkauf: Gerätename zu lang', kasse_test.sale(p_device => repeat('x', 41)), '23514');
select kasse_test.fails('Verkauf: Summe absurd', kasse_test.sale(p_total => 2000000000), '23514');
reset role;

-- =====================================================================
--  Kontrolle als Admin
-- =====================================================================
select kasse_test.count_is('Admin: 5 Verkäufe gespeichert', 'select count(*) from public.sales', 5);
select kasse_test.count_is('Admin: user_id kommt aus dem Token',
  $q$select count(*) from public.sales where user_id = '11111111-1111-4111-8111-111111111111'$q$, 5);
select kasse_test.count_is('Admin: Injection-Text unverändert gespeichert',
  $q$select count(*) from public.sales where device = $$'); drop table public.sales; --$$$q$, 1);
select kasse_test.count_is('Admin: Auswertung funktioniert',
  $q$select stueck from public.kasse_umsatz_pro_artikel where item_id = 'gluehwein-rot'$q$, 6);

\echo 'Alle SQL-Sicherheitstests bestanden.'
rollback;
