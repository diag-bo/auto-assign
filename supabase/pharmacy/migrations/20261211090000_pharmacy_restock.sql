-- Restock ("Đặt hàng" tab on /pharmacy, 2026-12-11). Run in the pharmacy
-- project's SQL editor (cuwzbfeneiltjxzspdtn), AFTER 20261209090000. Safe to run
-- again: every step checks first, and the vendor fill touches only drugs with none.
--
-- 1. pharmacy_drugs.vendor_id: the drug's usual vendor, picked once on the tab.
-- 2. pharmacy_orders.vendor_id + three columns on order lines, so an order can be
--    downloaded again exactly as it was sent (SKU, box size, boxes, box word),
--    and the PO number Procurement gives each vendor's order (column "MÃ").
-- 3. pharmacy_restock: one row per drug with the last 8 weeks of prescriptions,
--    stock and what is on its way. The 8 weeks END on the last day prescriptions
--    were synced, not today, so a morning sync that missed a few days lowers no
--    suggestion. The suggestion itself is worked out in lib/pharmacy-restock.ts.
-- 4. A first usual vendor for 220 KiotViet codes, from Procurement's order file
--    "Order thuoc final - request.xlsx" (every sheet to 11.12.2026; the latest
--    order of a code wins). Only drugs with no vendor yet; vendors matched by code,
--    Hoàng Đức and YTECO by name. Running this again changes nothing already set.
-- 5. The order already requested on 11.12.2026 (that day's sheet of the same
--    file: BARUD-001 Barudon Susp., 10 hộp of 20 gói, Pharma Sài Gòn, no PO yet),
--    as an open order, so the tab starts from it. Added once.

alter table public.pharmacy_drugs add column if not exists vendor_id bigint references public.pharmacy_vendors(id) on delete set null;
alter table public.pharmacy_orders add column if not exists vendor_id bigint references public.pharmacy_vendors(id);
alter table public.pharmacy_orders add column if not exists created_by text not null default '';
alter table public.pharmacy_order_lines add column if not exists sku_code text not null default '';
alter table public.pharmacy_order_lines add column if not exists per_box numeric;
alter table public.pharmacy_order_lines add column if not exists boxes numeric;
alter table public.pharmacy_order_lines add column if not exists box_word text not null default '';
-- What a line was expected to cost (KiotViet's latest purchase price per unit at
-- order time), and a line the vendor could not supply ("Hết hàng"): it stops
-- counting as coming, so the drug is suggested again, for another vendor.
alter table public.pharmacy_order_lines add column if not exists unit_cost numeric;
alter table public.pharmacy_order_lines add column if not exists line_status text not null default '';
alter table public.pharmacy_order_lines drop constraint if exists pharmacy_order_lines_line_status_check;
alter table public.pharmacy_order_lines add constraint pharmacy_order_lines_line_status_check check (line_status in ('', 'stock_out'));
alter table public.pharmacy_orders add column if not exists po_number text not null default '';
create index if not exists pharmacy_orders_status on public.pharmacy_orders (status);

create or replace view public.pharmacy_restock with (security_invoker = true) as
with last_rx as (
  select max((prescribed_at at time zone 'Asia/Ho_Chi_Minh')::date) as day,
         min((prescribed_at at time zone 'Asia/Ho_Chi_Minh')::date) as first_day
    from public.pharmacy_rx_lines
), win as (
  -- The last 56 days of prescriptions; days = how many of them hold any history.
  select greatest(last_rx.day - 55, last_rx.first_day) as start, last_rx.day as stop,
         greatest(last_rx.day - greatest(last_rx.day - 55, last_rx.first_day) + 1, 0) as days
    from last_rx
), stock_day as (
  select max(day) as day from public.pharmacy_stock_daily
), demand as (
  select f.drug_id, sum(f.quantity) as qty_56d, count(*) as lines_56d,
         count(*) filter (where f.filled = false) as short_56d,
         count(distinct date_trunc('week', f.rx_day)) as weeks_with_rx
    from public.pharmacy_rx_fill f, win
   where f.map_state = 'mapped' and f.quantity > 0 and f.rx_day between win.start and win.stop
   group by 1
), held as (
  select drug_id, sum(greatest(on_hand, 0)) as on_hand,
         jsonb_agg(jsonb_build_object('code', code, 'name', name, 'unit', unit, 'packaging', packaging,
                                      'active', active_element, 'content', content,
                                      'on_hand', greatest(on_hand, 0), 'cost', cost) order by on_hand desc, code) as skus
    from public.pharmacy_skus where drug_id is not null and is_active group by 1
), coming as (
  -- An order marked received after this morning's stock count is not in the
  -- count yet: it still counts as coming until the next morning sync.
  select ol.drug_id, sum(greatest(ol.quantity - ol.received_qty, 0)) as on_order
    from public.pharmacy_order_lines ol join public.pharmacy_orders o on o.id = ol.order_id, stock_day
   where ol.line_status <> 'stock_out'
     and (o.status = 'ordered' or (o.status = 'received' and o.received_on >= stock_day.day))
   group by 1
)
select d.id as drug_id, d.ingredient, d.strength, d.form, d.stock_policy, d.vendor_id, d.proposed_product,
       coalesce(held.on_hand, 0) as on_hand, coalesce(coming.on_order, 0) as on_order,
       coalesce(demand.qty_56d, 0) as qty_56d, coalesce(demand.lines_56d, 0) as lines_56d,
       coalesce(demand.short_56d, 0) as short_56d, coalesce(demand.weeks_with_rx, 0) as weeks_with_rx,
       coalesce(held.skus, '[]'::jsonb) as skus,
       (select day from last_rx) as rx_until, (select day from stock_day) as stock_day,
       (select start from win) as rx_from, coalesce((select days from win), 0) as rx_days
  from public.pharmacy_drugs d
  left join held on held.drug_id = d.id
  left join coming on coming.drug_id = d.id
  left join demand on demand.drug_id = d.id;

revoke all on public.pharmacy_restock from anon, authenticated;

with past(vendor_code, vendor_name, codes) as (values
  ('V001130', null, array['ACYCL-002','ACYCL-003','AMLOD-001','ASPIR-001','ASTHM-001','AZOLT-001','BISOP-001','BISOS-001','CAPTO-001','CELEC-001','CETIR-001','CLOPI-001','DILTI-001','DIOSM-001','EPERI-001','EZECE-001','FENOS-001','FENOS-002','FLUCO-001','GEMFI-001','LIPIS-001','LIPIS-002','LORAS-001','LOSTA-001','LOSTA-002','METFO-001','METFO-002','METFO-003','PRACE-001','PREDS-001','ROSUV-001','ROSUV-002','RUTIN-001','STACY-001','STADM-001','STADN-001','STADO-001','STEBA-001','TELMI-001','TRIME-001','TRIME-002']),
  ('V001129', null, array['BETAH-001','BOFIT-001','CLABA-001','CLORP-001','DAVIT-001','ELTIU-001','EXPAS-001','HAFIX-001','HAGIF-001','HAGIM-001','HAPAC-001','HAPAC-002','KLAME-001','KLAME-002','LEVOC-001','LEVOD-001','LEVOD-002','MEDLO-001','MEDLO-002','METRO-001','MOLOX-001','OSTIG-001','ZINC0-001']),
  ('V001140', null, array['EBLAM-001','TAFSA-001','URSAC-001']),
  ('V001139', null, array['FORVI-001','NEWBU-001']),
  ('V001155', null, array['ACEMU-002','ALPHA-001','ALPHA-002','ALTHA-001','AMEBI-001','AMEFL-001','AUGME-003','AUGME-004','AVODA-002','CALCI-003','DEWOR-001','DOMIT-001','DOXYC-001','EFFER-002','ENAT0-001','FERRO-001','FLUOM-002','GYNOF-002','GYNOF-003','HARNA-001','KIM00-001','LEVOT-003','LEVOT-004','LIVER-001','LIVOL-001','MAGNE-002','MAGNE-003','MEDRO-003','MEDRO-004','METEO-001','MIMOS-001','MYONA-002','NABIF-001','NEO-P-001','NEXIU-002','OPEDU-001','OVUMI-002','PANTO-002','PANTO-003','PIZAR-001','POLYG-001','PROPR-001','PROPR-002','SADAP-001','SORED-001','TARDY-002','TARDY-003','TELFA-003','TETRA-001','TRYMO-001','TWYNS-003','URUSO-001','XYZAL-001','Β-SOL-001']),
  ('V001187', null, array['BARUD-001','EMANE-001','SITAM-001','SITAM-002','URITA-001','VIHAC-001','ZINEC-001']),
  ('V001141', null, array['FLOTR-001']),
  ('V001099', null, array['ACEMU-001','BIOFL-001','BIOFL-002','BISOL-001','BUSCO-001','CALCI-001','CALSO-001','CANDI-001','CANDI-002','CATAF-001','CONCO-001','COZAA-001','DEBRI-001','EFFER-001','FLUOM-001','FUGAC-001','GAVIS-001','GLUCO-001','GLUCO-002','GLUCO-003','GLUCO-004','GLUCO-005','GYNOF-001','IMODI-001','JARDI-001','JARDI-002','LEVOT-001','LEVOT-002','MAGNE-001','MEDRO-001','MEDRO-002','METHY-001','MICAR-001','MINIR-001','MOTIL-001','MUCOS-001','MYONA-001','NO-SP-001','ORGAM-001','PANAD-001','PANAD-002','PHOSP-001','SINGU-001','SPORA-001','STUGE-001','TANGA-001','TARDY-001','TELFA-001','TELFA-002','THYRO-001','THYRO-002','TWYNS-001','TWYNS-002','ULTRA-001']),
  (null, 'hoàng đức', array['ENTER-001','FEXOR-001','FEXOR-002','GASMO-001','MIRGY-001','NEXIU-001','PARIE-001','PLAVI-001','SILYG-001','SMECT-001','TADAL-002','TANAK-001','TAVAN-001','URSOD-001','XATRA-001']),
  ('V000227', null, array['AUGME-001','AUGME-002','BETAL-001','BILAX-001','CREST-001','CREST-002','DIAMI-001','DUPHA-001','EXFOR-002','KETOS-001','KETOS-002','LIPAN-001','LIPIT-001','LYPST-001','LYPST-002','TRANS-001','VASTA-001']),
  ('V001210', null, array['GEFBI-001']),
  ('V001208', null, array['CEGAR-001']),
  (null, 'yteco', array['VITAM-003'])
), pick as (
  select distinct on (s.drug_id) s.drug_id, v.id as vendor_id
    from past
    cross join lateral unnest(past.codes) as c(code)
    join public.pharmacy_skus s on s.code = c.code and s.drug_id is not null
    join public.pharmacy_vendors v on (past.vendor_code is not null and v.code = past.vendor_code)
      or (past.vendor_name = 'yteco' and v.name ilike '%yteco%')
      or (past.vendor_name = 'hoàng đức' and (v.name ilike '%hoàng đức%' or v.name ilike '%HOÀNG ĐỨC%' or v.name ilike '%Hoàng Đức%'))
   order by s.drug_id, v.id
)
update public.pharmacy_drugs d set vendor_id = pick.vendor_id
  from pick where d.id = pick.drug_id and d.vendor_id is null;

-- 5. The 11.12.2026 sheet: one line, still waiting for its PO.
with v as (
  select id, name from public.pharmacy_vendors where code = 'V001187' order by id limit 1
), s as (
  select drug_id, cost from public.pharmacy_skus where code = 'BARUD-001' and drug_id is not null
), o as (
  insert into public.pharmacy_orders (supplier, vendor_id, status, ordered_on, created_by, note)
  select v.name, v.id, 'ordered', date '2026-12-11', 'Order thuoc 11.12.2026', 'Từ file Order thuoc final - request.xlsx'
    from v, s
   where not exists (select 1 from public.pharmacy_orders x where x.ordered_on = date '2026-12-11' and x.vendor_id = v.id)
  returning id
)
insert into public.pharmacy_order_lines (order_id, drug_id, sku_code, product, boxes, per_box, box_word, unit_cost, quantity)
select o.id, s.drug_id, 'BARUD-001', 'Barudon Susp.', 10, 20, 'hộp', s.cost, 200 from o, s;
