-- /pharmacy → "Chụp hộp" (user, 2026-12-23): photos of medicine boxes, to read the
-- số đăng ký off them. Pharmacy project (cuwzbfeneiltjxzspdtn). Safe to re-run.
-- A PRIVATE bucket only, no table: the object name holds the product code and the
-- time (lib/pharmacy-box-photos.ts). JPEG, 3 MB a photo; the phone shrinks it first
-- (about 0.5 MB), so all 42 products take well under 0.2 GB of the free 1 GB.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('pharmacy-box-photos', 'pharmacy-box-photos', false, 3145728, array['image/jpeg'])
on conflict (id) do nothing;
