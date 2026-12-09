-- ERP import batches for /pharmacy (user, 2026-12-09). Run once in the pharmacy
-- project's SQL editor (cuwzbfeneiltjxzspdtn), AFTER 20261208120000.
--
-- 1. pharmacy_dav_registry.active: DAV's raw "Hoạt chất chính" (ingredients WITH
--    amounts, "Rosuvastatin 20mg, Ezetimibe 10mg"), which the ERP display name uses.
-- 2. pharmacy_vendors: the vendor list offered on each row. A vendor added from the
--    page has no code yet; the page lists it as a to-do and no row naming it can be
--    submitted until someone types the code.
-- 3. pharmacy_import_batches: every submission, with the exact CSV that was
--    downloaded, so it can be downloaded again.

alter table public.pharmacy_dav_registry add column if not exists active text not null default '';

create table if not exists public.pharmacy_vendors (
  id         bigint generated always as identity primary key,
  code       text unique,                       -- "V001210"; null until someone fills it
  name       text not null unique,
  created_by text not null default '',
  created_at timestamptz not null default now()
);

insert into public.pharmacy_vendors (code, name) values
  ('V001210', 'Công ty Cổ phần Dược phẩm Liviat'),
  ('V001209', 'CNCT CP XNK Y TE DOMESCO'),
  ('V001208', 'Công ty TNHH Dược Phẩm Đô Thành'),
  ('V001187', 'Công ty TNHH Pharma Sài Gòn'),
  ('V001155', 'CÔNG TY TNHH TRUNG SƠN ALPHA'),
  ('V001141', 'CÔNG TY CỔ PHẦN HỒNG DANH'),
  ('V001140', 'CÔNG TY TNHH THƯƠNG MẠI THÀNH AN KHANG'),
  ('V001139', 'CÔNG TY TNHH SẢN XUẤT THƯƠNG MẠI THÀNH PHÚ KHANG'),
  ('V001130', 'CÔNG TY CỔ PHẦN DƯỢC PHẨM KHƯƠNG DUY'),
  ('V001129', 'CHI NHÁNH CÔNG TY CỔ PHẦN DƯỢC HẬU GIANG'),
  ('V001099', 'CÔNG TY TNHH DƯỢC PHẨM GIGAMED'),
  ('V000227', 'Công ty Cổ phần Dược Liệu Trung Ương 2 (Phytopharma)')
on conflict do nothing;

create table if not exists public.pharmacy_import_batches (
  id         bigint generated always as identity primary key,
  name       text not null,                      -- "ERP Pharmacy Import 09.12.26"
  row_count  integer not null,
  rows       jsonb not null,                     -- what was submitted, per row
  csv        text not null,                      -- the file exactly as downloaded
  created_by text not null default '',
  created_at timestamptz not null default now()
);

alter table public.pharmacy_vendors        enable row level security;
alter table public.pharmacy_import_batches enable row level security;
revoke all on public.pharmacy_vendors, public.pharmacy_import_batches from anon, authenticated;
