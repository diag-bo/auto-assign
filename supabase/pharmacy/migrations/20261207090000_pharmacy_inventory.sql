-- Diag Pharmacy inventory. Goal: at least 80% of prescription LINES find their drug
-- in stock (on hand >= quantity prescribed) on the day they are written.
--
-- A DRUG is active ingredient + strength + form, never a brand (Lipanthyl NT 145 and
-- a generic fenofibrate 145 are one drug). KiotViet SKUs and prescription lines both
-- point at it. Rules carried over from the Sep–Nov buy reports:
--   * every Labcenter prescription vendor (diag-pharmacy AND internal) is demand for
--     Diag Pharmacy, and the full prescribed quantity counts, whatever the status;
--   * KiotViet category is no guide to what is a drug (real ones sit under "Dụng cụ y tế").

create table if not exists public.pharmacy_drugs (
  id            bigint generated always as identity primary key,
  drug_key      text not null unique,          -- canonical "ingredient|strengths|form", from the grouping script
  ingredient    text not null,                 -- as people write it: "Fenofibrate"
  strength      text not null default '',      -- "145mg"
  form          text not null default '',      -- "oral solid", "sachet", ...
  -- stock     = keep it on the shelf
  -- on_demand = prescribed too rarely to hold; bought when a prescription comes in
  -- candidate = prescribed, not in KiotViet yet: potential new stock
  -- not_stocking = decided against
  stock_policy  text not null default 'stock'
                check (stock_policy in ('stock', 'on_demand', 'candidate', 'not_stocking')),
  proposed_product    text,                    -- for a candidate: the product to add
  proposed_unit_price numeric,                 -- đồng per prescribed unit
  price_source        text,                    -- Buymed / DAV declared / DAV median / KiotViet
  note          text not null default '',
  created_at    timestamptz not null default now()
);

-- KiotViet products, refreshed each morning. drug_id is ours and survives the refresh.
create table if not exists public.pharmacy_skus (
  kiotviet_id    bigint primary key,
  code           text not null unique,          -- LIPAN-001 = Labcenter's vendor_sku
  name           text not null,
  unit           text not null default '',
  category       text not null default '',
  active_element text not null default '',
  content        text not null default '',
  packaging      text not null default '',
  drug_id        bigint references public.pharmacy_drugs(id),
  on_hand        numeric not null default 0,
  cost           numeric,                       -- KiotViet Cost (= latest purchase price; ~1.4x retail on some SKUs)
  base_price     numeric,                       -- sale price
  is_active      boolean not null default true,
  synced_at      timestamptz not null default now()
);
create index if not exists pharmacy_skus_drug on public.pharmacy_skus (drug_id);

-- On hand per SKU at the start of each day (taken before the pharmacy opens).
create table if not exists public.pharmacy_stock_daily (
  day          date not null,
  kiotviet_id  bigint not null references public.pharmacy_skus(kiotviet_id),
  on_hand      numeric not null,
  primary key (day, kiotviet_id)
);

-- How a line AS WRITTEN (name | ingredient | dosage, spaces collapsed, lower case,
-- NFC) maps to a drug. Lines whose vendor_sku names a KiotViet SKU need no row here.
-- status: mapped (drug_id set) / review (nobody has decided yet) / ignore (not a drug).
create table if not exists public.pharmacy_rx_map (
  written_key  text primary key,
  name         text not null default '',
  ingredient   text not null default '',
  dosage       text not null default '',
  drug_id      bigint references public.pharmacy_drugs(id),
  status       text not null default 'review' check (status in ('mapped', 'review', 'ignore')),
  note         text not null default '',
  check (status <> 'mapped' or drug_id is not null)
);

-- Prescription lines from Labcenter. No patient or doctor data is kept.
create table if not exists public.pharmacy_rx_lines (
  rx_id         bigint not null,               -- Labcenter prescription-request id
  line_no       int not null,
  prescribed_at timestamptz not null,          -- the request's created_at
  rx_status     text not null default '',      -- waiting / ready / completed (all count as demand)
  vendor        text not null default '',
  name          text not null default '',
  ingredient    text not null default '',
  dosage        text not null default '',
  unit          text not null default '',
  vendor_sku    text not null default '',
  quantity      numeric not null default 0,
  written_key   text not null,
  primary key (rx_id, line_no)
);
create index if not exists pharmacy_rx_lines_at on public.pharmacy_rx_lines (prescribed_at);

-- Orders to suppliers. Quantities are in prescribed units (viên, gói...), like demand.
create table if not exists public.pharmacy_orders (
  id           bigint generated always as identity primary key,
  supplier     text not null,
  status       text not null default 'ordered' check (status in ('ordered', 'received', 'cancelled')),
  ordered_on   date not null default (now() at time zone 'Asia/Ho_Chi_Minh')::date,
  expected_on  date,
  received_on  date,
  note         text not null default '',
  created_at   timestamptz not null default now()
);
create table if not exists public.pharmacy_order_lines (
  id           bigint generated always as identity primary key,
  order_id     bigint not null references public.pharmacy_orders(id) on delete cascade,
  drug_id      bigint not null references public.pharmacy_drugs(id),
  product      text not null default '',       -- brand / pack actually bought
  quantity     numeric not null check (quantity > 0),
  unit_price   numeric,
  received_qty numeric not null default 0
);
create index if not exists pharmacy_order_lines_drug on public.pharmacy_order_lines (drug_id);

alter table public.pharmacy_drugs       enable row level security;
alter table public.pharmacy_skus        enable row level security;
alter table public.pharmacy_stock_daily enable row level security;
alter table public.pharmacy_rx_map      enable row level security;
alter table public.pharmacy_rx_lines    enable row level security;
alter table public.pharmacy_orders      enable row level security;
alter table public.pharmacy_order_lines enable row level security;

-- Every line with its drug and whether it was filled. A Labcenter vendor_sku link wins
-- over the written-name map. filled is null where nothing could be measured: no stock
-- snapshot that day, or the line is not mapped to a drug.
-- ponytail: on hand and quantity are compared as plain numbers. Nearly every SKU is
-- kept in the prescribed unit (Viên); a SKU kept in boxes needs a conversion column.
create or replace view public.pharmacy_rx_fill with (security_invoker = true) as
with lines as (
  select l.*, (l.prescribed_at at time zone 'Asia/Ho_Chi_Minh')::date as rx_day,
         coalesce(s.drug_id, m.drug_id) as drug_id,
         case when coalesce(s.drug_id, m.drug_id) is not null then 'mapped'
              when m.status = 'ignore' then 'ignore'
              else 'unmapped' end as map_state
    from public.pharmacy_rx_lines l
    left join public.pharmacy_skus s on s.code = nullif(l.vendor_sku, '')
    left join public.pharmacy_rx_map m on m.written_key = l.written_key
), days as (
  select distinct day from public.pharmacy_stock_daily
), stock as (
  select d.day, s.drug_id, sum(greatest(d.on_hand, 0)) as on_hand
    from public.pharmacy_stock_daily d join public.pharmacy_skus s using (kiotviet_id)
   where s.drug_id is not null
   group by 1, 2
)
select lines.*, (days.day is not null) as measured,
       case when days.day is not null and lines.map_state = 'mapped' then coalesce(stock.on_hand, 0) end as on_hand_at_rx,
       case when days.day is not null and lines.map_state = 'mapped' then coalesce(stock.on_hand, 0) >= lines.quantity end as filled
  from lines
  left join days on days.day = lines.rx_day
  left join stock on stock.day = lines.rx_day and stock.drug_id = lines.drug_id;

-- THE number. pct = filled / every measured line, unmapped lines counted as NOT
-- filled: a drug nobody has identified is a drug nobody will stock.
create or replace view public.pharmacy_fill_rate_monthly with (security_invoker = true) as
select date_trunc('month', rx_day)::date as month,
       count(*)                                     as lines,
       count(*) filter (where filled)               as filled,
       count(*) filter (where filled = false)       as short,
       count(*) filter (where map_state = 'unmapped') as unmapped,
       round(100.0 * count(*) filter (where filled) / nullif(count(*), 0), 1) as pct_filled
  from public.pharmacy_rx_fill
 where measured and map_state <> 'ignore' and quantity > 0
 group by 1;

create or replace view public.pharmacy_fill_rate_daily with (security_invoker = true) as
select rx_day as day,
       count(*)                                     as lines,
       count(*) filter (where filled)               as filled,
       count(*) filter (where filled = false)       as short,
       count(*) filter (where map_state = 'unmapped') as unmapped,
       round(100.0 * count(*) filter (where filled) / nullif(count(*), 0), 1) as pct_filled
  from public.pharmacy_rx_fill
 where measured and map_state <> 'ignore' and quantity > 0
 group by 1;

-- One row per drug: stock now, open orders, last 90 days of demand.
create or replace view public.pharmacy_drug_status with (security_invoker = true) as
with demand as (
  select drug_id, count(*) as rx_lines_90d, sum(quantity) as qty_90d,
         count(distinct date_trunc('week', rx_day)) as weeks_with_rx_90d
    from public.pharmacy_rx_fill
   where map_state = 'mapped' and rx_day > (now() at time zone 'Asia/Ho_Chi_Minh')::date - 90
   group by 1
), held as (
  select drug_id, sum(greatest(on_hand, 0)) as on_hand, string_agg(code, ', ' order by cost nulls last) as skus
    from public.pharmacy_skus where drug_id is not null and is_active group by 1
), open_orders as (
  select ol.drug_id, sum(greatest(ol.quantity - ol.received_qty, 0)) as on_order, min(o.expected_on) as next_expected
    from public.pharmacy_order_lines ol join public.pharmacy_orders o on o.id = ol.order_id
   where o.status = 'ordered' group by 1
)
select d.id as drug_id, d.ingredient, d.strength, d.form, d.stock_policy, held.skus,
       coalesce(held.on_hand, 0) as on_hand, coalesce(open_orders.on_order, 0) as on_order, open_orders.next_expected,
       coalesce(demand.rx_lines_90d, 0) as rx_lines_90d, coalesce(demand.qty_90d, 0) as qty_90d,
       coalesce(demand.weeks_with_rx_90d, 0) as weeks_with_rx_90d,
       round(coalesce(demand.qty_90d, 0) / 3.0, 1) as avg_month,
       round(coalesce(held.on_hand, 0) / nullif(demand.qty_90d / 3.0, 0), 2) as months_on_hand,
       d.proposed_product, d.proposed_unit_price, d.price_source, d.note
  from public.pharmacy_drugs d
  left join held on held.drug_id = d.id
  left join open_orders on open_orders.drug_id = d.id
  left join demand on demand.drug_id = d.id;

revoke all on public.pharmacy_rx_fill, public.pharmacy_fill_rate_monthly, public.pharmacy_fill_rate_daily,
              public.pharmacy_drug_status from anon, authenticated;
