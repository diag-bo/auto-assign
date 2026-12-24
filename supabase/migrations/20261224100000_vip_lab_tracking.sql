-- Khách VIP, second half (lib/vip-lab.ts): the samples after the first drop-off.
--   psc_leave_within_min : dropped at the PSC -> the bag leaves it
--   lab_within_min       : booking (or the pickup window's start) -> scanned at the lab
-- Both blank = not followed, so applying this changes nothing by itself.
alter table public.vip_clients
  add column if not exists psc_leave_within_min integer check (psc_leave_within_min between 5 and 720),
  add column if not exists lab_within_min integer check (lab_within_min between 5 and 720);
alter table public.vip_clients drop constraint if exists vip_clients_check;
alter table public.vip_clients add constraint vip_clients_check
  check (num_nonnulls(pickup_within_min, dropoff_within_min, psc_leave_within_min, lab_within_min) > 0);

alter table public.vip_breaches drop constraint if exists vip_breaches_kind_check;
alter table public.vip_breaches add constraint vip_breaches_kind_check check (kind in ('pickup', 'dropoff', 'psc', 'lab'));

-- One row per followed trip, written once when all its samples are at the lab: tells
-- every engine instance to stop asking, and gives the tab its on-time share.
create table if not exists public.vip_lab_trips (
  job_id bigint primary key,
  customer_id text not null,
  psc text not null,
  requested_at timestamptz not null,
  collected_at timestamptz,
  dropped_at timestamptz,
  left_psc_at timestamptz,
  lab_at timestamptz not null,
  lab_within_min integer
);
alter table public.vip_lab_trips enable row level security;
create index if not exists vip_lab_trips_requested on public.vip_lab_trips (requested_at desc);
