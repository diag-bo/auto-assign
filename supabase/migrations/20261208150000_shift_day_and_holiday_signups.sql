-- 1. write_shift_day: set ONE driver-day in Lịch ca by hand (Bảng ca's cell
--    editor, and an approved holiday sign-up). The day's rows — every slot, any
--    source — are replaced by `manual` ones, which the MISA refresh and a later
--    weekly shift both leave alone. p_windows: [{start,end}, …] (1–2 shifts; the
--    second is "Ca 2"), [] = a day off, null = clear the day so the caller can
--    hand it back to the weekly shift (applyPtPlan).
create or replace function public.write_shift_day(p_driver uuid, p_code text, p_name text, p_day date, p_windows jsonb)
returns integer language plpgsql security invoker set search_path = '' as $$
declare n integer := 0; w jsonb;
begin
  if p_day < public.cartrack_history_cutoff() then raise exception 'Date before payroll cutoff'; end if;
  if p_windows is not null and (jsonb_typeof(p_windows) <> 'array' or jsonb_array_length(p_windows) > 2) then
    raise exception 'Tối đa 2 ca một ngày';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_code || p_day::text, 0));
  delete from public.driver_shifts where shift_date = p_day and (driver_id = p_driver or employee_code = p_code);
  if p_windows is null then return 0; end if;
  if jsonb_array_length(p_windows) = 0 then
    insert into public.driver_shifts(employee_code, full_name, shift_date, slot, day_type, driver_id, source)
    values (p_code, p_name, p_day, 1, 'off', p_driver, 'manual');
    return 1;
  end if;
  for w in select value from jsonb_array_elements(p_windows) loop
    n := n + 1;
    insert into public.driver_shifts(employee_code, full_name, shift_date, slot, day_type, start_time, end_time, driver_id, source)
    values (p_code, p_name, p_day, n, 'working', w->>'start', w->>'end', p_driver, 'manual');
  end loop;
  return n;
end $$;

-- 2. holiday_signups: a PT driver offers to work a public holiday (pay_holidays)
--    from Thu Nhập; điều phối approves on Lương → Ngày lễ, which writes the hours
--    into Lịch ca through write_shift_day. One open (pending/approved) sign-up per
--    driver per holiday; sending again replaces a pending one.
create table if not exists public.holiday_signups (
  id            bigint generated always as identity primary key,
  holiday_date  date not null,
  driver_id     uuid not null,
  driver_name   text,
  -- [{start,end}] — one shift, or two with an unpaid break between.
  windows       jsonb not null check (jsonb_typeof(windows) = 'array' and jsonb_array_length(windows) between 1 and 2),
  note          text not null default '',
  status        text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'withdrawn')),
  decided_by    text,
  decided_at    timestamptz,
  decision_note text not null default '',
  created_at    timestamptz not null default now()
);
create unique index if not exists holiday_signups_open_idx
  on public.holiday_signups (holiday_date, driver_id) where status in ('pending', 'approved');
create index if not exists holiday_signups_date_idx on public.holiday_signups (holiday_date);
alter table public.holiday_signups enable row level security;
