-- Master Setup → "Khách VIP" (lib/vip-sla.ts): per-client promises the engine checks
-- every cycle against the job lists it already holds, alerting the admin Zalo group
-- once per job per rule.
--   pickup_within_min  : booking (or the pickup window's start) → driver ARRIVES at the client
--   dropoff_within_min : sample collected (pickup completed) → driver ARRIVES at the drop-off
-- Server-only: RLS on, no policies.
create table if not exists public.vip_clients (
  customer_id text primary key check (customer_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  customer_name text not null,
  pickup_within_min integer check (pickup_within_min between 5 and 720),
  dropoff_within_min integer check (dropoff_within_min between 5 and 720),
  note text,
  updated_by text,
  updated_at timestamptz not null default now(),
  check (pickup_within_min is not null or dropoff_within_min is not null)
);
alter table public.vip_clients enable row level security;

-- One row per alert sent (job + rule), so the tab can list recent breaches.
-- Written only when an alert fires: one insert per breach.
create table if not exists public.vip_breaches (
  job_id bigint not null,
  kind text not null check (kind in ('pickup', 'dropoff')),
  customer_id text not null,
  customer_name text,
  dropoff_name text,
  limit_min integer not null,
  started_at timestamptz not null,
  deadline_at timestamptz not null,
  arrived_at timestamptz,
  minutes_over integer not null,
  driver_name text,
  alerted_at timestamptz not null default now(),
  primary key (job_id, kind)
);
alter table public.vip_breaches enable row level security;
create index if not exists vip_breaches_alerted on public.vip_breaches (alerted_at desc);
