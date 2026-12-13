-- =====================================================================
--  Gemeinsame Test-Helfer für alle SQL-Testdateien (per \ir einbinden,
--  innerhalb der Transaktion – wird mit ihr zurückgerollt).
-- =====================================================================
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

-- Erwartet einen bestimmten Wert
create function kasse_test.eq(label text, actual anyelement, expected anyelement) returns void
language plpgsql as $$
begin
  if actual is distinct from expected then
    raise exception 'FAIL [%]: erwartet %, bekommen %', label, expected, actual;
  end if;
  raise notice 'ok   %', label;
end $$;

grant execute on all functions in schema kasse_test to anon, authenticated;
