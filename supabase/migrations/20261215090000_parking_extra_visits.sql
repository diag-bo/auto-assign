-- Tiền gửi xe: a visit our records missed (no completed Cartrack stop), added by an
-- admin on Lương → Gửi xe. It counts like a recorded visit, at noon of its day, so
-- the driver can then claim it on their own form. Deleting one takes it back.
create table if not exists public.parking_extra_visits (
  id bigint generated always as identity primary key,
  driver_id uuid not null,
  driver_name text not null default '',
  place_id uuid not null,
  place_name text not null default '',
  visit_date date not null,
  note text not null check (btrim(note) <> ''),
  added_by text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists parking_extra_visits_driver_day on public.parking_extra_visits (driver_id, visit_date);
alter table public.parking_extra_visits enable row level security;
revoke all on public.parking_extra_visits from anon, authenticated;

-- {place_id: [arrival times]}: every ride's end, the place the day's first ride
-- starts from (no ride ends there), and the visits an admin added.
create or replace function public.parking_visits(p_ids uuid[], p_from date, p_to date) returns jsonb
language sql stable set search_path = '' as $$
  with v as (
    select to_customer_id as place, arrived_ts as ts from public.tat_legs
     where driver_id = any(p_ids) and trip_date between p_from and p_to
       and to_customer_id is not null and from_customer_id is distinct from to_customer_id
    union all
    select from_customer_id, coalesce(from_arrived_ts, departed_ts) from public.tat_legs
     where driver_id = any(p_ids) and trip_date between p_from and p_to
       and seq = 1 and from_customer_id is not null
    union all
    select place_id::text, (visit_date + time '12:00') at time zone 'Asia/Ho_Chi_Minh' from public.parking_extra_visits
     where driver_id = any(p_ids) and visit_date between p_from and p_to
  )
  select coalesce(jsonb_object_agg(x.place, x.times), '{}'::jsonb)
    from (select v.place, jsonb_agg(v.ts order by v.ts) as times from v group by v.place) x
$$;
revoke all on function public.parking_visits(uuid[], date, date) from public, anon, authenticated;
grant execute on function public.parking_visits(uuid[], date, date) to service_role;
