-- grab_requests: Điều chỉnh job → "Gửi qua Grab" on the điều phối dashboard — an admin writes down a Grab
-- Express delivery (from, to, contacts), someone places it in the Grab app, and the
-- status, order code, fare and driver are recorded here (POST/PATCH /api/admin/grab).
--
-- Not ride_hail_trips: that table is one row per CARTRACK job, written when the job is
-- handed to a ride-hail app and completed. A request here has no Cartrack job, exists
-- before anything is booked, and can fail or be cancelled (with a fee).
-- Server-only: RLS on, no policies.
create table if not exists public.grab_requests (
  id               bigint generated always as identity primary key,
  created_at       timestamptz not null default now(),
  created_by       text not null,
  pickup_name      text not null,
  pickup_address   text not null,
  pickup_contact   text not null,
  pickup_phone     text not null,
  dropoff_name     text not null,
  dropoff_address  text not null,
  dropoff_contact  text not null,
  dropoff_phone    text not null,
  note             text,
  status           text not null default 'waiting' check (status in ('waiting', 'booked', 'done', 'failed', 'cancelled')),
  order_code       text,
  fare_vnd         integer check (fare_vnd > 0),
  driver_name      text,
  plate            text,
  cancel_fee_vnd   integer check (cancel_fee_vnd >= 0),
  status_note      text,                 -- why it failed or was cancelled
  booked_at        timestamptz,
  updated_by       text,
  updated_at       timestamptz not null default now(),
  -- A booked trip always says which order and how much: that is what gets paid.
  constraint grab_requests_booked_has_order check (status not in ('booked', 'done') or (order_code is not null and fare_vnd is not null))
);
alter table public.grab_requests enable row level security;
create index if not exists grab_requests_created on public.grab_requests (created_at desc);
create index if not exists grab_requests_open on public.grab_requests (status) where status in ('waiting', 'booked', 'failed');
-- The same Grab order recorded on two requests is a copied code, so the fare is wrong too.
create unique index if not exists grab_requests_order_code on public.grab_requests (upper(order_code)) where order_code is not null;
