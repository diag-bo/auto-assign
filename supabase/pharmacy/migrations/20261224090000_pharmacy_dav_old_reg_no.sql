-- DAV registry copy: "SĐK cũ" (user, 2026-12-24).
--
-- DAV lists a renewed licence under its NEW number only and gives the old one beside
-- it (Lipanthyl supra 160mg: 300110035826, SĐK cũ VN-15514-12). Boxes on the shelf
-- still carry the old number, so searching it in our copy found nothing and
-- "Kiểm tra SĐK" said "Không có trên DAV".
--
-- Run once in the pharmacy project's SQL editor (cuwzbfeneiltjxzspdtn), then press
-- "Cập nhật DAV" once to fill it. Safe to re-run.

alter table public.pharmacy_dav_registry
  add column if not exists old_reg_no text not null default '';   -- DAV soDangKyCu; '' = none

create index if not exists pharmacy_dav_registry_old_reg_no_idx
  on public.pharmacy_dav_registry (old_reg_no) where old_reg_no <> '';

notify pgrst, 'reload schema';
