-- DAV registry rows we have looked up (/pharmacy → "Tra Cục Quản lý Dược").
-- Filled ON DEMAND only: each row a search brings back is kept, so the next search
-- for it is answered here — instant, accent-blind, by ingredient or maker as well
-- as name. The registry is never bulk-downloaded (an unpublished endpoint, and
-- storage we do not need): a few KB per drug anyone has searched for.
create table if not exists public.pharmacy_dav_products (
  reg_no       text primary key,              -- số đăng ký, upper case: "VN-17205-13"
  product      text not null default '',      -- tên thuốc
  ingredient   text not null default '',
  strength     text not null default '',
  dosage_form  text not null default '',      -- dạng bào chế, as DAV writes it
  packaging    text not null default '',      -- quy cách đóng gói
  company      text not null default '',      -- công ty sản xuất
  country      text not null default '',      -- nước sản xuất
  expires      date,                          -- SĐK hết hạn
  expired      boolean not null default false,
  search_text  text not null default '',      -- lower case, no accents: product ingredient strength reg_no company
  fetched_at   timestamptz not null default now()
);
create index if not exists pharmacy_dav_products_fetched on public.pharmacy_dav_products (fetched_at desc);

-- Server-only, like every pharmacy table: the service key bypasses RLS, and with
-- no policy nothing else can read it.
alter table public.pharmacy_dav_products enable row level security;
