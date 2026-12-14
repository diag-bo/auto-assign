-- /pharmacy state shared by everyone (user, 2026-12-14: "share everything"). Run
-- once in the pharmacy project's SQL editor (cuwzbfeneiltjxzspdtn). Safe to run
-- again.
--
-- What each browser used to keep for itself — the Đặt hàng draft and the DAV
-- copy's resume point — is one value per key here, saved by the page a moment
-- after a change and only if `revision` is still what that page last read
-- (/api/pharmacy/shared). Until this is run the page keeps its per-browser copy.
-- The Thuốc mới table has its own table (20261214090000_pharmacy_import_draft).

create table if not exists public.pharmacy_shared_state (
  key        text primary key,
  value      jsonb,
  revision   bigint not null default 0,
  updated_at timestamptz,
  updated_by text not null default ''
);

-- one row per key the page uses (SHARED_KEYS in dashboard/src/lib/pharmacy-shared.ts)
insert into public.pharmacy_shared_state (key, value) values
  ('restock-draft', '{"added": [], "typed": {}, "sku": {}}'::jsonb),
  ('dav-refresh',   null)
on conflict do nothing;

alter table public.pharmacy_shared_state enable row level security;
revoke all on public.pharmacy_shared_state from anon, authenticated;
