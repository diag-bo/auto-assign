-- DAV registry copy: renewals and the non-prescription (OTC) list (user, 2026-12-16).
--
-- 1. DAV's lookup page shows "Được tiếp tục sử dụng GĐKLH" (a tick) on a number whose
--    date has passed but whose renewal was filed: such a drug may still be sold
--    (Luật Dược 44/2024, Điều 56 khoản 8 điểm c), and DAV labels it "Hiệu lực".
--    Our copy only kept the date + "hết hạn", so Kiểm tra SĐK flagged those drugs as
--    expired (Cegaric 80, VD-35087-21, renewal 127195/TT90 received 23/08/2026).
-- 2. DAV's "Danh mục thuốc không kê đơn" (~5,200 rows) is the same endpoint filtered
--    by drug type. "Cập nhật DAV" now reads it after the registry and marks `otc`, so
--    the batch table's Kê đơn box is filled for old VD-/VN- numbers too.
--
-- Run once in the pharmacy project's SQL editor (cuwzbfeneiltjxzspdtn), then press
-- "Cập nhật DAV" once. Safe to re-run.

alter table public.pharmacy_dav_registry
  add column if not exists continued        boolean not null default false,  -- DAV isDuocPhep: được tiếp tục sử dụng
  add column if not exists renewal_no       text    not null default '',     -- mã hồ sơ gia hạn
  add column if not exists renewal_received date,                            -- ngày tiếp nhận hồ sơ gia hạn
  add column if not exists withdrawn        boolean not null default false,  -- DAV isDaRutSoDangKy: số đã bị rút
  add column if not exists otc              boolean;                         -- on DAV's thuốc không kê đơn list (null = not seen there)

-- Same columns, same order as 20261214110000 (Postgres only lets a view grow at the
-- end); license_status now counts a renewal as valid and a withdrawal as not, and
-- otc_listed falls back to the DAV copy.
create or replace view public.pharmacy_reg_status with (security_invoker = true) as
select
  coalesce(c.reg_no, upper(btrim(d.reg_no)))                       as reg_no,
  coalesce(c.category, 'DRUG')                                     as category,
  coalesce(c.license_status,
           case when d.reg_no is null then null
                when d.withdrawn then 'HET_HIEU_LUC'
                when d.expired and not d.continued then 'HET_HIEU_LUC'
                else 'HIEU_LUC' end)                               as license_status,
  coalesce(c.license_expires, d.expires)                           as license_expires,
  coalesce(c.otc_listed, d.otc)                                    as otc_listed,
  c.unit,
  c.declared_wholesale_vnd,
  c.declared_retail_vnd,
  c.price_declared_on,
  c.tender_avg_vnd,
  case when c.license_status is not null then c.source
       when d.reg_no is not null then 'dav_registry'
       else c.source end                                           as status_source,
  greatest(c.checked_at, d.refreshed_at)                           as as_of,
  d.product                                                        as dav_product,
  coalesce(d.continued and d.expired, false)                       as renewing,
  nullif(d.renewal_no, '')                                         as renewal_no,
  d.renewal_received                                               as renewal_received
from public.pharmacy_reg_checks c
full join public.pharmacy_dav_registry d on upper(btrim(d.reg_no)) = c.reg_no;

revoke all on public.pharmacy_reg_status from anon, authenticated;

notify pgrst, 'reload schema';
