-- Lịch ca năm: the full-time drivers' PLANNED weekly shift, the source of the
-- monthly "Bảng phân ca tổng hợp" file imported into MISA. MISA stays the truth
-- for what is worked: nothing here is ever written into driver_shifts. Kept apart
-- from driver_shift_patterns on purpose — the MISA sync expands EVERY active row of
-- that table into Lịch ca, and a full-time row there would compete with MISA.
--
-- One row = one version of a person's week, in force from active_from to active_to
-- (blank = until a newer version starts). days[0..6] = Sunday..Saturday, each null
-- (day off) or {"start":"HH:MM","end":"HH:MM"}. A holiday (pay_holidays) is blank
-- whatever the week says.
create table if not exists public.ft_shift_plans (
  id           bigserial primary key,
  driver_id    uuid,
  employee_code text not null,
  full_name    text not null default '',
  unit         text not null default '',
  position     text not null default '',
  labor_type   text not null default '',
  days         jsonb not null check (jsonb_typeof(days) = 'array' and jsonb_array_length(days) = 7),
  active_from  date not null,
  active_to    date check (active_to is null or active_to >= active_from),
  active       boolean not null default true,
  note         text not null default '',
  revision     integer not null default 0,
  updated_at   timestamptz not null default now(),
  updated_by   text
);
create index if not exists ft_shift_plans_code_idx on public.ft_shift_plans (employee_code, active_from) where active;

-- The last comparison of the plan with MISA's shifts (one row, replaced by the
-- morning sync and every manual MISA re-sync). Read by /api/morning-issues.
create table if not exists public.ft_plan_check (
  id         integer primary key default 1 check (id = 1),
  checked_at timestamptz not null default now(),
  range_from date,
  range_to   date,
  findings   jsonb not null default '[]'
);

alter table public.ft_shift_plans enable row level security;
alter table public.ft_plan_check enable row level security;
revoke all on public.ft_shift_plans, public.ft_plan_check from anon, authenticated;
grant all on public.ft_shift_plans, public.ft_plan_check to service_role;
grant usage, select on sequence public.ft_shift_plans_id_seq to service_role;

/*
 * Set a person's week FROM a date, atomically:
 *   - every active version of that person starting on/after the date is switched off;
 *   - the version running across the date ends the day before;
 *   - the new version starts on the date, open-ended.
 * data.days null = no new version (the person's plan just ENDS the day before).
 * data.expected = [[id, revision], …] of the person's active versions as the screen
 * loaded them; anything else refuses ("stale"), so two admins never overwrite each
 * other. data.handoff (optional) = a second person whose plan ends the day before
 * in the same transaction, with its own expected set — "B takes A's shift".
 */
create or replace function public.ft_plan_write(data jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  d date := (data->>'from')::date;
  people jsonb := jsonb_build_array(jsonb_build_object('code', data->>'employee_code', 'expected', coalesce(data->'expected','[]'::jsonb)));
  p jsonb; have jsonb; inserted bigint := null;
begin
  if d is null or coalesce(data->>'employee_code','') = '' then raise exception 'Thiếu mã nhân viên hoặc ngày áp dụng'; end if;
  if data ? 'handoff' and data->'handoff' is not null and jsonb_typeof(data->'handoff') = 'object' then
    if data->'handoff'->>'employee_code' = data->>'employee_code' then raise exception 'Hai tài xế trùng nhau'; end if;
    people := people || jsonb_build_array(jsonb_build_object('code', data->'handoff'->>'employee_code', 'expected', coalesce(data->'handoff'->'expected','[]'::jsonb)));
  end if;
  for p in select * from jsonb_array_elements(people) loop
    perform 1 from ft_shift_plans where employee_code = p->>'code' and active for update;
    select coalesce(jsonb_agg(jsonb_build_array(id, revision) order by id), '[]'::jsonb) into have
      from ft_shift_plans where employee_code = p->>'code' and active;
    if have <> (select coalesce(jsonb_agg(x order by (x->>0)::bigint), '[]'::jsonb) from jsonb_array_elements(p->'expected') x) then
      raise exception 'stale: lịch ca của % vừa được sửa ở nơi khác — tải lại', p->>'code';
    end if;
    update ft_shift_plans set active = false, revision = revision + 1, updated_at = now(), updated_by = data->>'by'
      where employee_code = p->>'code' and active and active_from >= d;
    update ft_shift_plans set active_to = d - 1, revision = revision + 1, updated_at = now(), updated_by = data->>'by'
      where employee_code = p->>'code' and active and active_from < d and (active_to is null or active_to >= d);
  end loop;
  if data->'days' is not null and jsonb_typeof(data->'days') = 'array' then
    insert into ft_shift_plans (driver_id, employee_code, full_name, unit, position, labor_type, days, active_from, note, updated_by)
    values (nullif(data->>'driver_id','')::uuid, data->>'employee_code', coalesce(data->>'full_name',''), coalesce(data->>'unit',''),
            coalesce(data->>'position',''), coalesce(data->>'labor_type',''), data->'days', d, coalesce(data->>'note',''), data->>'by')
    returning id into inserted;
  end if;
  return jsonb_build_object('id', inserted);
end $$;
revoke all on function public.ft_plan_write(jsonb) from public, anon, authenticated;
grant execute on function public.ft_plan_write(jsonb) to service_role;
