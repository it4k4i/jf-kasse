-- =====================================================================
--  Startdaten: alle Artikel landen im Event „Weihnachtsmarkt“,
--  erneutes Ausführen ändert nichts.
-- =====================================================================
\set ON_ERROR_STOP on
begin;
\ir helpers.sql
\ir ../../supabase/seed.sql
\ir ../../supabase/seed.sql

select kasse_test.eq('Seed: Event Weihnachtsmarkt aktiv',
  (select active from public.events where id = 'weihnachtsmarkt'), true);
select kasse_test.eq('Seed: alle aktiven Artikel im Event',
  (select count(*)::int from public.event_items where event_id = 'weihnachtsmarkt'),
  (select count(*)::int from public.menu_items where active));
select kasse_test.eq('Seed: Kategorie und Reihenfolge übernommen',
  (select category || '/' || sort from public.event_items where item_id = 'brettchen'), 'Liköre & Schnäpse/70');

\echo 'Startdaten-Tests bestanden.'
rollback;
