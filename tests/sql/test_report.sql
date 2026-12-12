-- =====================================================================
--  Tests für die Auswertungs-Funktion kasse_report
-- =====================================================================
\set ON_ERROR_STOP on
begin;

create schema kasse_test;
grant usage on schema kasse_test to anon, authenticated;
create function kasse_test.fails(label text, stmt text, expected text) returns void language plpgsql as $$
begin
  begin execute stmt;
  exception when others then
    if sqlstate <> expected then
      raise exception 'FAIL [%]: erwartet %, bekommen % (%)', label, expected, sqlstate, sqlerrm;
    end if;
    raise notice 'ok   %', label; return;
  end;
  raise exception 'FAIL [%]: hätte fehlschlagen müssen', label;
end $$;
create function kasse_test.eq(label text, actual anyelement, expected anyelement) returns void language plpgsql as $$
begin
  if actual is distinct from expected then
    raise exception 'FAIL [%]: erwartet %, bekommen %', label, expected, actual;
  end if;
  raise notice 'ok   %', label;
end $$;
create function kasse_test.works(label text, stmt text) returns void language plpgsql as $f$
begin execute stmt; raise notice 'ok   %', label;
exception when others then raise exception 'FAIL [%]: % (%)', label, sqlerrm, sqlstate; end $f$;
grant execute on all functions in schema kasse_test to anon, authenticated;

insert into kasse_private.users values ('kasse@test.de', 'kasse'), ('admin@test.de', 'admin');

-- Testverkäufe (Ortszeit Berlin, Dezember = UTC+1). Trigger kurz aus, damit die
-- Tests nicht vom heutigen Datum abhängen (nur in dieser Transaktion).
alter table public.sales disable trigger sales_before_insert;
insert into public.sales (id, sold_at, user_id, device, items, pfand_count, returns_count, pfand_cents, total_cents) values
  ('00000000-0000-4000-8000-000000000001', '2026-12-11 18:30+01', gen_random_uuid(), 'Tablet 1',
   '[{"item_id":"gluehwein-rot","name":"Roter Glühwein","qty":2,"price_cents":250}]', 2, 0, 100, 700),
  ('00000000-0000-4000-8000-000000000002', '2026-12-12 17:15+01', gen_random_uuid(), 'Tablet 1',
   '[{"item_id":"gluehwein-rot","name":"Roter Glühwein","qty":1,"price_cents":250},{"item_id":"kinderpunsch","name":"Kinderpunsch","qty":3,"price_cents":200}]', 4, 1, 100, 1150),
  ('00000000-0000-4000-8000-000000000003', '2026-12-12 19:45+01', gen_random_uuid(), 'Handy 2',
   '[{"item_id":"brettchen","name":"<script>alert(1)</script>","qty":1,"price_cents":2000}]', 11, 0, 100, 3100),
  ('00000000-0000-4000-8000-000000000004', '2026-12-12 23:30+01', gen_random_uuid(), 'Handy 2',
   '[{"item_id":"kinderpunsch","name":"Kinderpunsch","qty":1,"price_cents":200}]', 1, 0, 100, 300),
  ('00000000-0000-4000-8000-000000000005', '2026-12-13 00:30+01', gen_random_uuid(), 'Handy 2',
   '[]', 0, 5, 100, -500);
alter table public.sales enable trigger sales_before_insert;

-- ---------- Rolle ----------
set local role anon;
select kasse_test.fails('anon: Rolle abfragen', $q$select public.kasse_role()$q$, '42501');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-111111111111","email":"kasse@test.de"}', true);
select kasse_test.eq('Rolle: kasse', public.kasse_role(), 'kasse');
select set_config('request.jwt.claims', '{"sub":"33333333-3333-4333-8333-333333333333","email":"ADMIN@test.de"}', true);
select kasse_test.eq('Rolle: admin (Groß/Klein egal)', public.kasse_role(), 'admin');
select set_config('request.jwt.claims', '{"sub":"44444444-4444-4444-8444-444444444444","email":"fremd@test.de"}', true);
select kasse_test.eq('Rolle: fremd = keine', public.kasse_role(), null::text);
reset role;

-- ---------- Zugriff ----------
set local role anon;
select kasse_test.fails('anon: Auswertung', $q$select public.kasse_report('2026-12-01', '2026-12-31')$q$, '42501');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-111111111111","email":"kasse@test.de"}', true);
select kasse_test.fails('Kassen-Benutzer: keine Auswertung', $q$select public.kasse_report('2026-12-01', '2026-12-31')$q$, '42501');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"33333333-3333-4333-8333-333333333333","email":"admin@test.de"}', true);
select kasse_test.works('Admin: darf auch abrechnen',
  $q$insert into public.sales (id, sold_at, device, items, pfand_cents, total_cents)
     values ('00000000-0000-4000-8000-0000000000ad', now(), 'Admin-Handy', '[{"item_id":"a","name":"a","qty":1,"price_cents":1}]', 100, 1)$q$);
select kasse_test.fails('Admin: Tabelle nicht direkt lesbar', $q$select total_cents from public.sales$q$, '42501');
select kasse_test.fails('Admin: Benutzer nicht änderbar', $q$update kasse_private.users set role = 'admin'$q$, '42501');

-- ---------- Ungültige / bösartige Parameter (gebunden & typisiert) ----------
select kasse_test.fails('bis vor von',          $q$select public.kasse_report('2026-12-12', '2026-12-01')$q$, '22023');
select kasse_test.fails('Zeitraum > 1 Jahr',    $q$select public.kasse_report('2020-01-01', '2026-12-01')$q$, '22023');
select kasse_test.fails('NULL-Datum',           $q$select public.kasse_report(null, '2026-12-01')$q$, '22023');
select kasse_test.fails('Text statt Datum',     $q$select public.kasse_report('heute', '2026-12-01')$q$, '22007');
select kasse_test.fails('SQL statt Datum',      $q$select public.kasse_report($$2026-12-01'); drop table public.sales; --$$, '2026-12-01')$q$, '22007');
select kasse_test.fails('Uhrzeit 25:00',        $q$select public.kasse_report('2026-12-01', '2026-12-31', '25:00', '00:00')$q$, '22008');

-- ---------- Ergebnisse ----------
-- Ganzer Zeitraum
-- Den Admin-Testverkauf (heute) wieder entfernen, damit die Zahlen stimmen
reset role;
delete from public.sales where id = '00000000-0000-4000-8000-0000000000ad';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"33333333-3333-4333-8333-333333333333","email":"admin@test.de"}', true);
select kasse_test.eq('alles: 5 Verkäufe',
  (public.kasse_report('2026-12-01', '2026-12-31') -> 'summary' ->> 'sales')::int, 5);
select kasse_test.eq('alles: Kasse 47,50 €',
  (public.kasse_report('2026-12-01', '2026-12-31') -> 'summary' ->> 'total_cents')::int, 700 + 1150 + 3100 + 300 - 500);
select kasse_test.eq('alles: Waren 35,50 €',
  (public.kasse_report('2026-12-01', '2026-12-31') -> 'goods' ->> 'cents')::int, 500 + 250 + 600 + 2000 + 200);
select kasse_test.eq('alles: Pfand raus 18',
  (public.kasse_report('2026-12-01', '2026-12-31') -> 'summary' ->> 'pfand_out')::int, 18);
select kasse_test.eq('alles: Pfand zurück 6',
  (public.kasse_report('2026-12-01', '2026-12-31') -> 'summary' ->> 'pfand_back')::int, 6);
select kasse_test.eq('alles: Glühwein 3 Stück',
  (select (e ->> 'qty')::int from jsonb_array_elements(public.kasse_report('2026-12-01', '2026-12-31') -> 'items') e
   where e ->> 'item_id' = 'gluehwein-rot'), 3);
select kasse_test.eq('HTML im Namen bleibt unverändert Text',
  (select e ->> 'name' from jsonb_array_elements(public.kasse_report('2026-12-01', '2026-12-31') -> 'items') e
   where e ->> 'item_id' = 'brettchen'), '<script>alert(1)</script>');

-- Ein Tag
select kasse_test.eq('Tag 12.12.: 3 Verkäufe',
  (public.kasse_report('2026-12-12', '2026-12-12') -> 'summary' ->> 'sales')::int, 3);
select kasse_test.eq('Tag 12.12.: genau 1 Tag in der Liste',
  jsonb_array_length(public.kasse_report('2026-12-12', '2026-12-12') -> 'days'), 1);

-- Mehrere Tage
select kasse_test.eq('11.–13.12.: 3 Tage',
  jsonb_array_length(public.kasse_report('2026-12-11', '2026-12-13') -> 'days'), 3);

-- Uhrzeit-Fenster an einem Tag
select kasse_test.eq('12.12. 17–20 Uhr: 2 Verkäufe',
  (public.kasse_report('2026-12-12', '2026-12-12', '17:00', '20:00') -> 'summary' ->> 'sales')::int, 2);
select kasse_test.eq('12.12. 18–19 Uhr: 0 Verkäufe',
  (public.kasse_report('2026-12-12', '2026-12-12', '18:00', '19:00') -> 'summary' ->> 'sales')::int, 0);
select kasse_test.eq('Grenze: 17:15 bis 17:15 = ganzer Tag',
  (public.kasse_report('2026-12-12', '2026-12-12', '17:15', '17:15') -> 'summary' ->> 'sales')::int, 3);
select kasse_test.eq('Grenze: von inklusive, bis exklusive',
  (public.kasse_report('2026-12-12', '2026-12-12', '17:15', '19:45') -> 'summary' ->> 'sales')::int, 1);

-- Uhrzeit-Fenster über mehrere Tage (jeden Tag 18–20 Uhr)
select kasse_test.eq('11.–12.12. täglich 18–20 Uhr: 2 Verkäufe',
  (public.kasse_report('2026-12-11', '2026-12-12', '18:00', '20:00') -> 'summary' ->> 'sales')::int, 2);

-- Über Mitternacht
select kasse_test.eq('12.–13.12. 22–02 Uhr: 2 Verkäufe',
  (public.kasse_report('2026-12-12', '2026-12-13', '22:00', '02:00') -> 'summary' ->> 'sales')::int, 2);
select kasse_test.eq('18 Uhr bis Mitternacht (00:00)',
  (public.kasse_report('2026-12-12', '2026-12-12', '18:00', '00:00') -> 'summary' ->> 'sales')::int, 2);

-- Stunden & Geräte
select kasse_test.eq('Stunden: 17 Uhr hat 4 Stück',
  (select (e ->> 'qty')::int from jsonb_array_elements(public.kasse_report('2026-12-12', '2026-12-12') -> 'hours') e
   where (e ->> 'hour')::int = 17), 4);
select kasse_test.eq('Geräte: 2',
  jsonb_array_length(public.kasse_report('2026-12-01', '2026-12-31') -> 'devices'), 2);

-- Zeitverlauf
select kasse_test.eq('Verlauf: Glühwein 12.12. 17-Uhr-Intervall = 1',
  (select (e ->> 'qty')::int from jsonb_array_elements(
     public.kasse_report('2026-12-12', '2026-12-12', '00:00', '00:00', 60) -> 'timeline') e
   where e ->> 'item_id' = 'gluehwein-rot' and e ->> 't' = '2026-12-12T17:00:00'), 1);
select kasse_test.eq('Verlauf: 15 Min → 17:15-Intervall',
  (select count(*)::int from jsonb_array_elements(
     public.kasse_report('2026-12-12', '2026-12-12', '00:00', '00:00', 15) -> 'timeline') e
   where e ->> 't' = '2026-12-12T17:15:00'), 2);
select kasse_test.eq('Verlauf: Tage → Kinderpunsch am 12.12. = 4',
  (select (e ->> 'qty')::int from jsonb_array_elements(
     public.kasse_report('2026-12-11', '2026-12-13', '00:00', '00:00', 1440) -> 'timeline') e
   where e ->> 'item_id' = 'kinderpunsch' and e ->> 't' = '2026-12-12T00:00:00'), 4);
select kasse_test.eq('Verlauf: Umsatz in Cent',
  (select sum((e ->> 'cents')::int)::int from jsonb_array_elements(
     public.kasse_report('2026-12-01', '2026-12-31', '00:00', '00:00', 1440) -> 'timeline') e), 3550);
select kasse_test.fails('Intervall 7 Minuten', $q$select public.kasse_report('2026-12-12', '2026-12-12', '00:00', '00:00', 7)$q$, '22023');
select kasse_test.fails('Intervall zu fein für Zeitraum (15 Min, 30 Tage)', $q$select public.kasse_report('2026-12-01', '2026-12-30', '00:00', '00:00', 15)$q$, '22023');
select kasse_test.fails('Intervall NULL', $q$select public.kasse_report('2026-12-12', '2026-12-12', '00:00', '00:00', null)$q$, '22023');
select kasse_test.fails('Intervall als Text', $q$select public.kasse_report('2026-12-12', '2026-12-12', '00:00', '00:00', 'sechzig')$q$, '22P02');

-- Leerer Zeitraum
select kasse_test.eq('leer: 0 Verkäufe',
  (public.kasse_report('2025-01-01', '2025-01-02') -> 'summary' ->> 'sales')::int, 0);
select kasse_test.eq('leer: Artikel-Liste leer',
  jsonb_array_length(public.kasse_report('2025-01-01', '2025-01-02') -> 'items'), 0);
reset role;

\echo 'Alle Auswertungs-Tests bestanden.'
rollback;
