-- The shifts a holiday offers (Lương → Ngày lễ): [{name, start, end}], times on
-- the half hour. When a holiday has any, a driver signing up in Thu Nhập picks
-- from them instead of typing hours; [] keeps the free-hours form. Sign-ups still
-- store plain windows, so ones made before this column existed stay valid.
alter table public.pay_holidays
  add column if not exists shifts jsonb not null default '[]'::jsonb;
do $$ begin
  alter table public.pay_holidays add constraint pay_holidays_shifts_array check (jsonb_typeof(shifts) = 'array');
exception when duplicate_object then null; end $$;
