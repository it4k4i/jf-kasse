-- =====================================================================
--  Kasse – Supabase-Schema
--  Einmal komplett im Supabase SQL-Editor ausführen.
--  Kann gefahrlos erneut ausgeführt werden (idempotent).
--
--  Sicherheitsprinzip:
--   * Preisliste:  jeder darf LESEN (Preise sind nicht geheim), niemand schreiben
--   * Verkäufe:    nur freigeschaltete Kassen-Benutzer dürfen EINTRAGEN,
--                  niemand (außer Dashboard/Admin) darf lesen, ändern, löschen
--   * Jede Eingabe wird in der Datenbank selbst geprüft (CHECK + Trigger),
--     unabhängig davon, was der Browser schickt.
-- =====================================================================

create schema if not exists kasse_private;
revoke all on schema kasse_private from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Benutzer & Rollen (zusätzlich zu "Signups deaktiviert")
--   kasse = darf nur abrechnen
--   admin = darf abrechnen UND die Auswertung sehen
-- ---------------------------------------------------------------------
create table if not exists kasse_private.users (
  email text primary key check (email = lower(email)),
  role  text not null check (role in ('kasse', 'admin'))
);
revoke all on kasse_private.users from public, anon, authenticated;

-- Übernahme aus einer älteren Version mit zwei getrennten Listen
do $$
begin
  if to_regclass('kasse_private.allowed_users') is not null then
    insert into kasse_private.users (email, role)
      select email, 'kasse' from kasse_private.allowed_users on conflict do nothing;
    drop table kasse_private.allowed_users;
  end if;
  if to_regclass('kasse_private.report_users') is not null then
    insert into kasse_private.users (email, role)
      select email, 'admin' from kasse_private.report_users
      on conflict (email) do update set role = 'admin';
    drop table kasse_private.report_users cascade;
  end if;
end
$$;

create or replace function kasse_private.current_role()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select u.role from kasse_private.users u
  where u.email = lower(coalesce(auth.jwt() ->> 'email', ''))
$$;

-- Darf abrechnen: kasse und admin
create or replace function kasse_private.is_allowed()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(kasse_private.current_role() in ('kasse', 'admin'), false)
$$;

-- Darf auswerten: nur admin
create or replace function kasse_private.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(kasse_private.current_role() = 'admin', false)
$$;

revoke all on function kasse_private.current_role(), kasse_private.is_allowed(), kasse_private.is_admin() from public, anon;
grant usage on schema kasse_private to authenticated;
grant execute on function kasse_private.current_role(), kasse_private.is_allowed(), kasse_private.is_admin() to authenticated;

-- Eigene Rolle abfragen (für den Reiter „Auswertung“ in der Kasse)
create or replace function public.kasse_role()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select kasse_private.current_role()
$$;
revoke all on function public.kasse_role() from public, anon;
grant execute on function public.kasse_role() to authenticated;

-- ---------------------------------------------------------------------
-- Preisliste
-- ---------------------------------------------------------------------
create table if not exists public.menu_items (
  id          text primary key check (id ~ '^[a-z0-9-]{1,40}$'),
  category    text not null check (char_length(btrim(category)) between 1 and 40),
  name        text not null check (char_length(btrim(name)) between 1 and 60),
  note        text check (note is null or char_length(note) <= 120),
  price_cents integer not null check (price_cents between 0 and 100000),
  pfand       smallint not null default 0 check (pfand between 0 and 50),
  sort        integer not null default 0,
  active      boolean not null default true
);

-- ---------------------------------------------------------------------
-- Events: Ein Artikel kann in mehreren Events vorkommen (event_items),
-- jedes Event hat seine eigene Anordnung (Kategorie + Reihenfolge).
-- Mehrere Events dürfen gleichzeitig aktiv sein; jedes Gerät wählt eins.
-- ---------------------------------------------------------------------
create table if not exists public.events (
  id       text primary key check (id ~ '^[a-z0-9-]{1,40}$'),
  name     text not null check (char_length(btrim(name)) between 1 and 60),
  subtitle text check (subtitle is null or char_length(subtitle) <= 80),
  active   boolean not null default true
);

create table if not exists public.event_items (
  event_id text not null references public.events (id) on delete cascade,
  item_id  text not null references public.menu_items (id) on delete cascade,
  category text not null check (char_length(btrim(category)) between 1 and 40),
  sort     integer not null default 0,
  primary key (event_id, item_id)
);
-- Kachel beginnt eine neue Zeile (sonst fließt sie neben die vorherige)
alter table public.event_items add column if not exists newline boolean not null default false;

-- Tablet: Kategorie steht neben der vorherigen (statt darunter). Fehlt ein
-- Eintrag, steht die Kategorie in einer neuen Zeile.
create table if not exists public.event_categories (
  event_id text not null references public.events (id) on delete cascade,
  category text not null check (char_length(btrim(category)) between 1 and 40),
  beside   boolean not null default false,
  primary key (event_id, category)
);

create table if not exists public.settings (
  key   text primary key check (key ~ '^[a-z_]{1,40}$'),
  value jsonb not null
);

-- Ist e ein JSON-Objekt mit genau diesen Feldern (alphabetisch angegeben)?
create or replace function kasse_private.exact_keys(e jsonb, keys text[])
returns boolean
language sql
immutable
set search_path = ''
as $$
  select jsonb_typeof(e) = 'object'
     and (select array_agg(k order by k) from jsonb_object_keys(e) k) is not distinct from keys
$$;
revoke all on function kasse_private.exact_keys(jsonb, text[]) from public, anon;
grant execute on function kasse_private.exact_keys(jsonb, text[]) to authenticated;

-- ---------------------------------------------------------------------
-- Prüfung der Artikelzeilen eines Verkaufs (strikt, reihenfolgesicher)
-- ---------------------------------------------------------------------
create or replace function kasse_private.valid_sale_items(items jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  e jsonb;
begin
  if items is null or jsonb_typeof(items) <> 'array' then return false; end if;
  if jsonb_array_length(items) > 50 then return false; end if;
  for e in select value from jsonb_array_elements(items) loop
    -- genau diese vier Felder, nichts anderes
    if not kasse_private.exact_keys(e, array['item_id','name','price_cents','qty']) then return false; end if;
    if jsonb_typeof(e->'item_id') <> 'string' or (e->>'item_id') !~ '^[a-z0-9-]{1,40}$' then return false; end if;
    if jsonb_typeof(e->'name') <> 'string' or char_length(e->>'name') not between 1 and 60 then return false; end if;
    if jsonb_typeof(e->'qty') <> 'number' or (e->>'qty') !~ '^[0-9]{1,3}$' then return false; end if;
    if (e->>'qty')::int < 1 then return false; end if;
    if jsonb_typeof(e->'price_cents') <> 'number' or (e->>'price_cents') !~ '^[0-9]{1,6}$' then return false; end if;
    if (e->>'price_cents')::int > 100000 then return false; end if;
  end loop;
  return true;
end
$$;
revoke all on function kasse_private.valid_sale_items(jsonb) from public, anon;
grant execute on function kasse_private.valid_sale_items(jsonb) to authenticated;

-- ---------------------------------------------------------------------
-- Verkäufe
-- ---------------------------------------------------------------------
create table if not exists public.sales (
  id            uuid primary key,
  sold_at       timestamptz not null,
  received_at   timestamptz not null default now(),
  user_id       uuid not null default auth.uid(),
  device        text not null check (char_length(btrim(device)) between 1 and 40),
  items         jsonb not null check (kasse_private.valid_sale_items(items)),
  pfand_count   integer not null default 0 check (pfand_count between 0 and 2500),
  returns_count integer not null default 0 check (returns_count between 0 and 999),
  pfand_cents   integer not null check (pfand_cents between 0 and 10000),
  total_cents   integer not null check (total_cents between -1000000 and 10000000),
  constraint sale_not_empty check (
    case when jsonb_typeof(items) = 'array'
         then jsonb_array_length(items) > 0 or returns_count > 0
         else false end)
);
create index if not exists sales_sold_at_idx on public.sales (sold_at);

-- Event, an dem verkauft wurde. Bewusst ohne Fremdschlüssel: ein offline
-- angelegtes Event darf die Warteschlange nicht blockieren. null = alte Version.
alter table public.sales add column if not exists event_id text
  check (event_id is null or event_id ~ '^[a-z0-9-]{1,40}$');

-- Serverseitig festgelegte Felder: Client kann sie nicht fälschen.
create or replace function kasse_private.sales_before_insert()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.received_at := now();
  new.user_id := auth.uid();
  if new.user_id is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  -- Offline-Puffer erlaubt, aber keine Fantasie-Zeitstempel
  if new.sold_at > now() + interval '1 day' or new.sold_at < now() - interval '60 days' then
    raise exception 'sold_at out of range' using errcode = '23514';
  end if;
  return new;
end
$$;
revoke all on function kasse_private.sales_before_insert() from public, anon;
grant execute on function kasse_private.sales_before_insert() to authenticated;

drop trigger if exists sales_before_insert on public.sales;
create trigger sales_before_insert
  before insert on public.sales
  for each row execute function kasse_private.sales_before_insert();

-- ---------------------------------------------------------------------
-- Rechte & Row Level Security
-- ---------------------------------------------------------------------
alter table public.menu_items enable row level security;
alter table public.settings   enable row level security;
alter table public.events      enable row level security;
alter table public.event_items enable row level security;
alter table public.event_categories enable row level security;
alter table public.sales      enable row level security;

revoke all on public.menu_items, public.settings, public.sales, public.events, public.event_items,
  public.event_categories from public, anon, authenticated;

grant select on public.menu_items, public.settings, public.events, public.event_items, public.event_categories
  to anon, authenticated;
-- Nur diese Spalten darf der Client setzen (user_id/received_at nicht)
grant insert (id, sold_at, device, items, pfand_count, returns_count, pfand_cents, total_cents, event_id)
  on public.sales to authenticated;
-- Für "ON CONFLICT (id) DO NOTHING" (doppelt gesendete Verkäufe) nötig
grant select (id) on public.sales to authenticated;

drop policy if exists "menu: aktive Artikel lesen" on public.menu_items;
create policy "menu: aktive Artikel lesen" on public.menu_items
  for select to anon, authenticated using (active);

drop policy if exists "events: aktive Events lesen" on public.events;
create policy "events: aktive Events lesen" on public.events
  for select to anon, authenticated using (active);

drop policy if exists "event_items: Anordnung aktiver Events lesen" on public.event_items;
create policy "event_items: Anordnung aktiver Events lesen" on public.event_items
  for select to anon, authenticated
  using (exists (select 1 from public.events e where e.id = event_id and e.active));

drop policy if exists "event_categories: aktiver Events lesen" on public.event_categories;
create policy "event_categories: aktiver Events lesen" on public.event_categories
  for select to anon, authenticated
  using (exists (select 1 from public.events e where e.id = event_id and e.active));

drop policy if exists "settings: lesen" on public.settings;
create policy "settings: lesen" on public.settings
  for select to anon, authenticated using (key in ('pfand_cents'));

drop policy if exists "sales: Kasse darf eintragen" on public.sales;
create policy "sales: Kasse darf eintragen" on public.sales
  for insert to authenticated
  with check (kasse_private.is_allowed() and user_id = auth.uid());

-- ON CONFLICT braucht Leserecht auf die Konflikt-Spalte. Die Kasse sieht daher
-- ausschließlich die IDs ihrer EIGENEN Verkäufe (Spaltenrecht nur auf id).
drop policy if exists "sales: eigene IDs fuer Duplikat-Pruefung" on public.sales;
create policy "sales: eigene IDs fuer Duplikat-Pruefung" on public.sales
  for select to authenticated
  using (kasse_private.is_allowed() and user_id = auth.uid());

-- Keine UPDATE/DELETE-Policies auf sales → für Clients gesperrt.

-- =====================================================================
--  Admin: Artikel, Events und Anordnung bearbeiten (nur Rolle admin,
--  nur über diese Funktionen). Offline-fähig: jede Änderung trägt den
--  Zeitpunkt p_changed_at, an dem sie am Gerät gemacht wurde. Die letzte
--  Änderung gewinnt; ältere oder doppelt gesendete werden ignoriert
--  (Rückgabe false), damit die Warteschlange gefahrlos wiederholen kann.
-- =====================================================================
alter table public.menu_items add column if not exists changed_at timestamptz not null default '-infinity';
alter table public.events add column if not exists changed_at timestamptz not null default '-infinity';
alter table public.events add column if not exists layout_changed_at timestamptz not null default '-infinity';

create or replace function kasse_private.check_admin_change(p_changed_at timestamptz)
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if not kasse_private.is_admin() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_changed_at is null or p_changed_at > now() + interval '1 day' then
    raise exception 'invalid changed_at' using errcode = '22023';
  end if;
end
$$;
revoke all on function kasse_private.check_admin_change(timestamptz) from public, anon;
grant execute on function kasse_private.check_admin_change(timestamptz) to authenticated;

create or replace function public.kasse_admin_save_item(
  p_id text, p_name text, p_note text, p_price_cents int, p_pfand int, p_active boolean, p_changed_at timestamptz)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  applied boolean;
begin
  perform kasse_private.check_admin_change(p_changed_at);
  insert into public.menu_items as m (id, category, name, note, price_cents, pfand, active, changed_at)
  values (p_id, 'Sonstiges', btrim(p_name), nullif(btrim(p_note), ''), p_price_cents, p_pfand, p_active, p_changed_at)
  on conflict (id) do update
    set name = excluded.name, note = excluded.note, price_cents = excluded.price_cents,
        pfand = excluded.pfand, active = excluded.active, changed_at = excluded.changed_at
    where m.changed_at < excluded.changed_at
  returning true into applied;
  return coalesce(applied, false);
end
$$;

create or replace function public.kasse_admin_save_event(
  p_id text, p_name text, p_subtitle text, p_active boolean, p_changed_at timestamptz)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  applied boolean;
begin
  perform kasse_private.check_admin_change(p_changed_at);
  insert into public.events as e (id, name, subtitle, active, changed_at)
  values (p_id, btrim(p_name), nullif(btrim(p_subtitle), ''), p_active, p_changed_at)
  on conflict (id) do update
    set name = excluded.name, subtitle = excluded.subtitle, active = excluded.active,
        changed_at = excluded.changed_at
    where e.changed_at < excluded.changed_at
  returning true into applied;
  return coalesce(applied, false);
end
$$;

-- Strikte Prüfung einer Anordnung: [{"item_id", "category", "sort", "newline"?}, …]
create or replace function kasse_private.valid_layout(layout jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  e jsonb;
begin
  if layout is null or jsonb_typeof(layout) <> 'array' or jsonb_array_length(layout) > 500 then
    return false;
  end if;
  for e in select value from jsonb_array_elements(layout) loop
    -- "newline" ist optional (ältere Geräte senden es nicht)
    if not (kasse_private.exact_keys(e, array['category','item_id','sort'])
            or kasse_private.exact_keys(e, array['category','item_id','newline','sort'])) then
      return false;
    end if;
    if e ? 'newline' and jsonb_typeof(e->'newline') <> 'boolean' then return false; end if;
    if jsonb_typeof(e->'item_id') <> 'string' or jsonb_typeof(e->'category') <> 'string' then return false; end if;
    if jsonb_typeof(e->'sort') <> 'number' or (e->>'sort') !~ '^[0-9]{1,6}$' then return false; end if;
  end loop;
  return true;
end
$$;
revoke all on function kasse_private.valid_layout(jsonb) from public, anon;
grant execute on function kasse_private.valid_layout(jsonb) to authenticated;

-- Strikte Prüfung der Kategorie-Anordnung: [{"category", "beside"}, …]
create or replace function kasse_private.valid_categories(categories jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  e jsonb;
begin
  if categories is null or jsonb_typeof(categories) <> 'array' or jsonb_array_length(categories) > 100 then
    return false;
  end if;
  for e in select value from jsonb_array_elements(categories) loop
    if not kasse_private.exact_keys(e, array['beside','category']) then return false; end if;
    if jsonb_typeof(e->'category') <> 'string' or jsonb_typeof(e->'beside') <> 'boolean' then return false; end if;
  end loop;
  return true;
end
$$;
revoke all on function kasse_private.valid_categories(jsonb) from public, anon;
grant execute on function kasse_private.valid_categories(jsonb) to authenticated;

-- p_layout: [{"item_id": text, "category": text, "sort": int}, …] – ersetzt die
-- komplette Anordnung des Events.
-- p_categories: [{"category": text, "beside": bool}, …] – Kategorien nebeneinander
-- (Tablet). Fehlt es (ältere Geräte), steht alles untereinander.
drop function if exists public.kasse_admin_save_layout(text, jsonb, timestamptz);
create or replace function public.kasse_admin_save_layout(
  p_event_id text, p_layout jsonb, p_changed_at timestamptz, p_categories jsonb default '[]')
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  last_change timestamptz;
begin
  perform kasse_private.check_admin_change(p_changed_at);
  select ev.layout_changed_at into last_change from public.events ev where ev.id = p_event_id for update;
  if not found then
    raise exception 'unknown event' using errcode = '23503';
  end if;
  if not kasse_private.valid_layout(p_layout) or not kasse_private.valid_categories(p_categories) then
    raise exception 'invalid layout' using errcode = '22023';
  end if;
  if last_change >= p_changed_at then
    return false;
  end if;

  delete from public.event_items where event_id = p_event_id;
  insert into public.event_items (event_id, item_id, category, sort, newline)
    select p_event_id, l.item_id, btrim(l.category), l.sort, coalesce(l.newline, false)
    from jsonb_to_recordset(p_layout) as l(item_id text, category text, sort int, newline boolean);
  delete from public.event_categories where event_id = p_event_id;
  insert into public.event_categories (event_id, category, beside)
    select p_event_id, btrim(c.category), c.beside
    from jsonb_to_recordset(p_categories) as c(category text, beside boolean);
  update public.events set layout_changed_at = p_changed_at where id = p_event_id;
  return true;
end
$$;

-- Alles, auch Ausgeblendetes – damit der Admin es wieder einblenden kann
create or replace function public.kasse_admin_catalog()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not kasse_private.is_admin() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'items', coalesce((select jsonb_agg(to_jsonb(m) order by m.sort, m.name) from public.menu_items m), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(to_jsonb(e) order by e.name) from public.events e), '[]'::jsonb),
    'event_items', coalesce((select jsonb_agg(to_jsonb(x) order by x.event_id, x.sort) from public.event_items x), '[]'::jsonb),
    'event_categories', coalesce((select jsonb_agg(to_jsonb(c) order by c.event_id, c.category) from public.event_categories c), '[]'::jsonb));
end
$$;

revoke all on function
  public.kasse_admin_save_item(text, text, text, int, int, boolean, timestamptz),
  public.kasse_admin_save_event(text, text, text, boolean, timestamptz),
  public.kasse_admin_save_layout(text, jsonb, timestamptz, jsonb),
  public.kasse_admin_catalog()
  from public, anon;
grant execute on function
  public.kasse_admin_save_item(text, text, text, int, int, boolean, timestamptz),
  public.kasse_admin_save_event(text, text, text, boolean, timestamptz),
  public.kasse_admin_save_layout(text, jsonb, timestamptz, jsonb),
  public.kasse_admin_catalog()
  to authenticated;

-- ---------------------------------------------------------------------
-- Auswertungen (nur im Dashboard / SQL-Editor sichtbar)
-- ---------------------------------------------------------------------
create or replace view public.kasse_verkaufte_artikel
with (security_invoker = true) as
select s.id as sale_id,
       s.sold_at,
       s.device,
       l.item_id,
       l.name,
       l.qty,
       l.price_cents,
       l.qty * l.price_cents as summe_cents
from public.sales s
cross join lateral jsonb_to_recordset(s.items)
  as l(item_id text, name text, qty int, price_cents int);

create or replace view public.kasse_umsatz_pro_artikel
with (security_invoker = true) as
select item_id,
       max(name)                as name,
       sum(qty)                 as stueck,
       sum(summe_cents) / 100.0 as umsatz_eur
from public.kasse_verkaufte_artikel
group by item_id
order by stueck desc;

create or replace view public.kasse_umsatz_pro_stunde
with (security_invoker = true) as
select date_trunc('hour', sold_at at time zone 'Europe/Berlin') as stunde,
       count(*)                                                as verkaeufe,
       sum(total_cents) / 100.0                                as kasse_eur,
       sum(pfand_count)                                        as pfand_raus,
       sum(returns_count)                                      as pfand_zurueck
from public.sales
group by 1
order by 1;

revoke all on public.kasse_verkaufte_artikel, public.kasse_umsatz_pro_artikel, public.kasse_umsatz_pro_stunde
  from public, anon, authenticated;

-- =====================================================================
--  Auswertung (nur Rolle admin, nur lesend, nur über diese Funktion)
-- =====================================================================
drop function if exists kasse_private.is_report_user();

-- Ältere Version ohne Intervall-Parameter entfernen (sonst wäre der Aufruf mehrdeutig)
drop function if exists public.kasse_report(date, date, time, time);
drop function if exists public.kasse_report(date, date, time, time, int);

-- Alle Parameter sind typisiert (date/time/int) und werden von PostgREST gebunden –
-- es wird kein SQL aus Eingaben zusammengesetzt.
--   p_from / p_to          Datumsbereich (inklusive), Ortszeit Europe/Berlin
--   p_time_from / p_time_to Uhrzeit-Fenster pro Tag; gleich = ganzer Tag,
--                           von > bis = über Mitternacht (z. B. 22:00–02:00)
--   p_bucket_minutes       Intervall für den Zeitverlauf: 15, 30, 60 oder 1440 (Tag);
--                           höchstens 2000 Intervalle pro Abfrage
--   p_event                nur dieses Event (null = alle)
create or replace function public.kasse_report(
  p_from date,
  p_to date,
  p_time_from time default '00:00',
  p_time_to time default '00:00',
  p_bucket_minutes int default 60,
  p_event text default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  result jsonb;
begin
  if not kasse_private.is_admin() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_time_from is null or p_time_to is null
     or p_to < p_from or p_to - p_from > 366 then
    raise exception 'invalid range' using errcode = '22023';
  end if;
  if p_bucket_minutes is null or p_bucket_minutes not in (15, 30, 60, 1440)
     or (p_to - p_from + 1) * 1440 / p_bucket_minutes > 2000 then
    raise exception 'invalid interval' using errcode = '22023';
  end if;

  with s as (
    select x.*,
           (x.sold_at at time zone 'Europe/Berlin') as local_ts
    from public.sales x
    where (x.sold_at at time zone 'Europe/Berlin')::date between p_from and p_to
      and (p_event is null or x.event_id = p_event)
  ), f as (
    select * from s
    where p_time_from = p_time_to
       or (p_time_from < p_time_to and local_ts::time >= p_time_from and local_ts::time < p_time_to)
       or (p_time_from > p_time_to and (local_ts::time >= p_time_from or local_ts::time < p_time_to))
  ), l as (
    select f.id, f.local_ts, f.device, i.item_id, i.name, i.qty, i.price_cents
    from f cross join lateral jsonb_to_recordset(f.items)
      as i(item_id text, name text, qty int, price_cents int)
  )
  select jsonb_build_object(
    'summary', (select jsonb_build_object(
        'sales',            count(*),
        'total_cents',      coalesce(sum(total_cents), 0),
        'pfand_in_cents',   coalesce(sum(pfand_count * pfand_cents), 0),
        'pfand_back_cents', coalesce(sum(returns_count * pfand_cents), 0),
        'pfand_out',        coalesce(sum(pfand_count), 0),
        'pfand_back',       coalesce(sum(returns_count), 0),
        'first',            min(local_ts),
        'last',             max(local_ts)) from f),
    'goods', (select jsonb_build_object(
        'qty',   coalesce(sum(qty), 0),
        'cents', coalesce(sum(qty * price_cents), 0)) from l),
    'items', coalesce((select jsonb_agg(t order by t.qty desc, t.name) from (
        select item_id, max(name) as name, sum(qty)::int as qty, sum(qty * price_cents)::int as cents
        from l group by item_id) t), '[]'::jsonb),
    'hours', coalesce((select jsonb_agg(t order by t.hour) from (
        select extract(hour from local_ts)::int as hour, count(distinct id)::int as sales,
               sum(qty)::int as qty, sum(qty * price_cents)::int as cents
        from l group by 1) t), '[]'::jsonb),
    'days', coalesce((select jsonb_agg(t order by t.day) from (
        select d.day, d.sales, d.total_cents, coalesce(q.qty, 0) as qty
        from (select local_ts::date as day, count(*)::int as sales, sum(total_cents)::int as total_cents
              from f group by 1) d
        left join (select local_ts::date as day, sum(qty)::int as qty from l group by 1) q using (day)
      ) t), '[]'::jsonb),
    'timeline', coalesce((select jsonb_agg(b order by b.t, b.item_id) from (
        select date_bin(make_interval(mins => p_bucket_minutes), local_ts, timestamp '2000-01-01') as t,
               item_id, sum(qty)::int as qty, sum(qty * price_cents)::int as cents
        from l group by 1, 2) b), '[]'::jsonb),
    'devices', coalesce((select jsonb_agg(t order by t.device) from (
        select device, count(*)::int as sales, sum(total_cents)::int as total_cents
        from f group by device) t), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(t order by t.name nulls last, t.event_id) from (
        select f.event_id, max(e.name) as name, count(*)::int as sales, sum(f.total_cents)::int as total_cents
        from f left join public.events e on e.id = f.event_id
        group by f.event_id) t), '[]'::jsonb)
  ) into result;
  return result;
end
$$;
revoke all on function public.kasse_report(date, date, time, time, int, text) from public, anon;
grant execute on function public.kasse_report(date, date, time, time, int, text) to authenticated;
