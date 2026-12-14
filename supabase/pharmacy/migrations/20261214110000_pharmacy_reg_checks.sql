-- What we know about a registration number beyond its own text: whether the
-- licence is still valid (Hiệu lực / Hết hiệu lực) and the declared prices from
-- dichvucong.dav.gov.vn. lib/pharmacy-decree163.ts reads the number itself; this
-- table holds what a person (or a later import) found on the government portals.
--
-- Nothing fills it on a schedule. Two free sources, both by hand:
--   * the DAV registry copy (pharmacy_dav_registry, "Cập nhật DAV" button) already
--     carries each drug's expiry + DAV's own "hết hạn" flag — the view below reads it;
--   * a recorded check (source 'manual'): a supplement, a device, a declared price.
-- A recorded check wins over the registry copy.
--
-- Run once in the pharmacy project's SQL editor (cuwzbfeneiltjxzspdtn). Safe to re-run.

create table if not exists public.pharmacy_reg_checks (
  reg_no                  text primary key,          -- normalizeRegNo(): "VD-12345-20", "893110001224", "123/2024/ĐKSP"
  category                text not null check (category in ('DRUG', 'SUPPLEMENT', 'MEDICAL_DEVICE', 'COSMETIC', 'UNKNOWN')),
  license_status          text check (license_status in ('HIEU_LUC', 'HET_HIEU_LUC')),   -- Hiệu lực / Hết hiệu lực
  license_expires         date,
  otc_listed              boolean,                   -- on DAV's thuốc không kê đơn list
  unit                    text,                      -- the unit the prices below are for (smallest unit)
  declared_wholesale_vnd  numeric(14, 2) check (declared_wholesale_vnd > 0),  -- giá bán buôn dự kiến tối đa
  declared_retail_vnd     numeric(14, 2) check (declared_retail_vnd > 0),     -- giá bán lẻ dự kiến / kê khai
  price_declared_on       date,
  tender_avg_vnd          numeric(14, 2) check (tender_avg_vnd > 0),          -- giá trúng thầu bình quân (bệnh viện công)
  source                  text not null default 'manual' check (source in ('manual', 'dav_registry', 'dav_prices', 'ydct', 'vfa', 'import')),
  source_url              text,
  note                    text not null default '',
  checked_by              text not null default '',
  checked_at              timestamptz not null default now(),
  revision                integer not null default 1
);

alter table public.pharmacy_reg_checks enable row level security;
revoke all on public.pharmacy_reg_checks from anon, authenticated;

-- One answer per number: a recorded check first, else the DAV registry copy.
-- The registry's reg_no is DAV's own spelling ("VN-17205-13"), which is already the
-- canonical one; only case and outer spaces are evened out here.
create or replace view public.pharmacy_reg_status with (security_invoker = true) as
select
  coalesce(c.reg_no, upper(btrim(d.reg_no)))                       as reg_no,
  coalesce(c.category, 'DRUG')                                     as category,
  coalesce(c.license_status,
           case when d.reg_no is null then null
                when d.expired then 'HET_HIEU_LUC'
                else 'HIEU_LUC' end)                               as license_status,
  coalesce(c.license_expires, d.expires)                           as license_expires,
  c.otc_listed,
  c.unit,
  c.declared_wholesale_vnd,
  c.declared_retail_vnd,
  c.price_declared_on,
  c.tender_avg_vnd,
  case when c.license_status is not null then c.source
       when d.reg_no is not null then 'dav_registry'
       else c.source end                                           as status_source,
  greatest(c.checked_at, d.refreshed_at)                           as as_of,
  d.product                                                        as dav_product
from public.pharmacy_reg_checks c
full join public.pharmacy_dav_registry d on upper(btrim(d.reg_no)) = c.reg_no;

revoke all on public.pharmacy_reg_status from anon, authenticated;

notify pgrst, 'reload schema';
