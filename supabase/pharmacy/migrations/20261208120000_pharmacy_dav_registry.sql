-- A copy of the DAV (Cục Quản lý Dược) drug registry, for the add-drug form's
-- searchable "Tên thuốc" box. Filled by /pharmacy's "Cập nhật DAV" button
-- (/api/pharmacy/dav-registry/refresh), page by page; nothing refreshes it on a
-- schedule. ~20k rows, a few tens of MB at most. Run once in the pharmacy
-- project's SQL editor (cuwzbfeneiltjxzspdtn).

create table if not exists public.pharmacy_dav_registry (
  reg_no       text primary key,               -- số đăng ký, "VN-17205-13"
  product      text not null,                  -- tên thuốc as DAV writes it
  ingredient   text not null default '',
  strength     text not null default '',
  dosage_form  text not null default '',
  packaging    text not null default '',
  company      text not null default '',       -- manufacturer
  country      text not null default '',
  expires      date,                           -- registration expiry
  expired      boolean not null default false,
  search       text not null,                  -- folded product + reg_no + ingredient, for ILIKE
  refreshed_at timestamptz not null default now()
);

alter table public.pharmacy_dav_registry enable row level security;
revoke all on public.pharmacy_dav_registry from anon, authenticated;
