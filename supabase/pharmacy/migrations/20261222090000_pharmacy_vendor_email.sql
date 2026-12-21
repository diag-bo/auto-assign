-- The vendor's email, for "Email" on a vendor group of Thuốc mới and the Nhà cung
-- cấp tab (user, 2026-12-21). Run once in the pharmacy project's SQL editor
-- (cuwzbfeneiltjxzspdtn). Safe to run again. Until it is run the buttons work,
-- but an email typed there is not kept.
-- Several addresses are kept as one text, "a@x.vn, b@y.vn".

alter table public.pharmacy_vendors add column if not exists email text not null default '';
notify pgrst, 'reload schema';
