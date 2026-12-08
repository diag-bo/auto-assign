-- Ngày lễ: the public holidays a driver's hours are multiplied on. Replaces the
-- hand-kept HOLIDAY_MULTIPLIER list in pay.ts, so a holiday is added from
-- Lương → "Ngày lễ" instead of by a deploy. Read by every pay reader through
-- lib/holidays.ts (10-min in-process cache); written only by /api/pay/holidays.
create table if not exists public.pay_holidays (
  holiday_date date primary key,
  name         text not null default '',
  -- Bộ luật Lao động 2019, Điều 98: at least 300% on a public holiday.
  multiplier   numeric(3,1) not null default 3 check (multiplier >= 1 and multiplier <= 5),
  created_at   timestamptz not null default now(),
  created_by   text
);

alter table public.pay_holidays enable row level security;

-- The dates the code list held, plus 01/01/2027 (fixed by law, Điều 112).
insert into public.pay_holidays (holiday_date, name, multiplier, created_by) values
  ('2026-09-01', 'Quốc khánh', 3, 'HOLIDAY_MULTIPLIER'),
  ('2026-09-02', 'Quốc khánh', 3, 'HOLIDAY_MULTIPLIER'),
  ('2026-11-24', 'Ngày Văn hoá Việt Nam', 3, 'HOLIDAY_MULTIPLIER'),
  ('2027-01-01', 'Tết Dương lịch', 3, 'migration')
on conflict (holiday_date) do nothing;
