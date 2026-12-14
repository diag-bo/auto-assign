-- The shared "Thuốc mới" table on /pharmacy (user, 2026-12-14). Run once in the
-- pharmacy project's SQL editor (cuwzbfeneiltjxzspdtn).
--
-- Until now the batch table lived in each browser, so rows typed on one computer
-- never showed on another. It is now ONE row here, saved by the page a moment
-- after typing stops and only if `revision` is still what that page last read
-- (/api/pharmacy/import-draft); a page that lost the race merges and saves again.
-- Until this is run, the page keeps the old per-browser table and says so.

create table if not exists public.pharmacy_import_draft (
  id         smallint primary key check (id = 1),   -- there is exactly one table
  rows       jsonb not null default '[]'::jsonb,
  groups     jsonb not null default '[]'::jsonb,    -- vendor group order, 0 = no vendor yet
  revision   bigint not null default 0,
  updated_at timestamptz,
  updated_by text not null default ''
);

insert into public.pharmacy_import_draft (id) values (1) on conflict do nothing;

alter table public.pharmacy_import_draft enable row level security;
revoke all on public.pharmacy_import_draft from anon, authenticated;
