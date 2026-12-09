-- The shifts a holiday offers (Lương → Ngày lễ): [{name, start, end}], usually
-- one per site ("Q1" 07:00–15:00, "D003" 07:00–12:00), times on the half hour.
-- When a holiday has any, a driver signing up in Thu Nhập picks from them instead
-- of typing hours; [] keeps the free-hours form.
alter table public.pay_holidays
  add column if not exists shifts jsonb not null default '[]'::jsonb;
do $$ begin
  alter table public.pay_holidays add constraint pay_holidays_shifts_array check (jsonb_typeof(shifts) = 'array');
exception when duplicate_object then null; end $$;

-- The shifts a sign-up picked, copied whole so a later edit of the holiday's list
-- never relabels it. `windows` stays the hours that go into Lịch ca; sign-ups made
-- with typed hours keep [] here.
alter table public.holiday_signups
  add column if not exists shifts jsonb not null default '[]'::jsonb;
