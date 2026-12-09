-- Vendor tab of /pharmacy (user, 2026-12-10). Run once in the pharmacy project's
-- SQL editor (cuwzbfeneiltjxzspdtn), AFTER 20261209090000.
--
-- 1. pharmacy_vendors.zalo_group: the vendor's Zalo group (a zalo.me/g/… link or its name).
-- 2. pharmacy_vendor_docs: the documents a vendor must provide, by slot
--    (lib/pharmacy-vendor-docs.ts: company registration, legal-rep authorisation,
--    pharmacy business licence, GDP, drug circulation registration / import licence).
--    A slot can hold several files. The file itself is in Storage.
-- 3. Storage bucket pharmacy-vendor-docs: PRIVATE (read through short signed links
--    made by the server), PDF / JPEG / PNG only, 10 MB a file. The free plan holds
--    1 GB of files in all — about a hundred 10 MB scans, many more ordinary PDFs.

alter table public.pharmacy_vendors add column if not exists zalo_group text not null default '';

create table if not exists public.pharmacy_vendor_docs (
  id          bigint generated always as identity primary key,
  vendor_id   bigint not null references public.pharmacy_vendors(id),
  doc_type    text not null,
  file_name   text not null,
  path        text not null unique,             -- the object's path in the bucket
  size_bytes  integer not null,
  uploaded_by text not null default '',
  uploaded_at timestamptz not null default now()
);
create index if not exists pharmacy_vendor_docs_vendor on public.pharmacy_vendor_docs (vendor_id);

alter table public.pharmacy_vendor_docs enable row level security;
revoke all on public.pharmacy_vendor_docs from anon, authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('pharmacy-vendor-docs', 'pharmacy-vendor-docs', false, 10485760, array['application/pdf', 'image/jpeg', 'image/png'])
on conflict (id) do nothing;
