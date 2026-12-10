-- traffic_reports: "Báo kẹt xe" — a driver stuck in traffic taps one button mid-trip
-- (driver app, POST /api/traffic-report), so a TAT miss on that leg can be explained.
-- One row per driver per leg per day: the leg is keyed by where it started
-- (from_key = from_stop_id, 0 before the first stop), and a repeat tap on the same leg
-- updates the row (taps + 1, newest position). Coordinates are stored so the map can
-- be drawn when someone looks, from OpenStreetMap / a Google Maps link — no billed
-- map request per tap. The traffic picture itself is the driver's own screenshot of
-- Google Maps on their phone (photo_urls). Written and read only by the server (service role).
create table if not exists public.traffic_reports (
  id                bigint generated always as identity primary key,
  report_date       date not null,
  driver_id         uuid not null,
  driver_name       text,
  reported_at       timestamptz not null default now(),  -- first tap on this leg
  last_reported_at  timestamptz not null default now(),  -- latest tap
  taps              integer not null default 1 check (taps >= 1),
  from_stop_id      bigint,
  from_key          bigint generated always as (coalesce(from_stop_id, 0)) stored,
  from_job_id       bigint,
  from_name         text,
  from_lat          double precision,
  from_lon          double precision,
  from_at           timestamptz,                         -- when the driver reached / left it
  to_stop_id        bigint,
  to_job_id         bigint,
  to_name           text,
  to_lat            double precision,
  to_lon            double precision,
  driver_lat        double precision,                    -- Cartrack app's last fix at the tap
  driver_lon        double precision,
  position_age_s    integer,                             -- how old that fix was
  -- Screenshots the driver took of Google Maps on their own phone (live traffic),
  -- stored as public Cartrack proof links (lib/cartrack-files.ts). At most 6.
  photo_urls        text[] not null default '{}',
  created_at        timestamptz not null default now()
);
create unique index if not exists traffic_reports_leg_idx
  on public.traffic_reports (driver_id, report_date, from_key);
create index if not exists traffic_reports_date_idx on public.traffic_reports (report_date);
alter table public.traffic_reports enable row level security;
