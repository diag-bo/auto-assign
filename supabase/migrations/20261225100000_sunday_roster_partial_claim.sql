-- "Nhận ca" for PART of an open Sunday line. The line is cut into up to three:
-- the hours before, the hours the claimer takes, the hours after. What is left
-- keeps whoever was on it (nobody, or the driver who is away), so it stays open.
--
-- The caller works out the hours (takePart in sunday-roster-post.ts). They
-- cannot go stale: every roster save and every claim mints new ids, so a line
-- found by id still has the hours the caller read.
--
-- Claims without the new arguments behave exactly as before, so the app version
-- already running keeps working. The old signature is dropped because keeping
-- both would make a three-argument call ambiguous.

-- One person can now hold two separate parts of the same area.
alter table public.master_sunday_roster drop constraint master_sunday_roster_work_date_area_driver_id_key;
alter table public.master_sunday_roster add constraint master_sunday_roster_one_shift_each unique (work_date, area, driver_id, shift);

drop function public.master_claim_sunday_slot(bigint, uuid, uuid);
create function public.master_claim_sunday_slot(
  line_id bigint, expected_driver uuid, claimer uuid,
  part_shift text default null, before_shift text default null, after_shift text default null)
returns bigint
language plpgsql
set search_path to ''
as $$
declare r public.master_sunday_roster; new_id bigint;
begin
  perform pg_advisory_xact_lock(873652906);
  select * into r from public.master_sunday_roster where id = line_id;
  if not found or r.driver_id is distinct from expected_driver or (expected_driver is null and r.raw_name is not null) then
    raise exception 'Slot already taken';
  end if;
  if part_shift is null and (before_shift is not null or after_shift is not null) then
    raise exception 'Invalid part';
  end if;
  delete from public.master_sunday_roster where id = line_id;
  -- Same sort for all three; readers break the tie by id, so insert in time order.
  if before_shift is not null then
    insert into public.master_sunday_roster(work_date, area, driver_id, raw_name, shift, note, sort)
    values (r.work_date, r.area, r.driver_id, r.raw_name, before_shift, r.note, r.sort);
  end if;
  insert into public.master_sunday_roster(work_date, area, driver_id, raw_name, shift, note, sort)
  values (r.work_date, r.area, claimer, null, coalesce(part_shift, r.shift), r.note, r.sort)
  returning id into new_id;
  if after_shift is not null then
    insert into public.master_sunday_roster(work_date, area, driver_id, raw_name, shift, note, sort)
    values (r.work_date, r.area, r.driver_id, r.raw_name, after_shift, r.note, r.sort);
  end if;
  insert into public.master_action_logs(action, occurred_at, driver_id, details)
  values ('Sunday roster claim', now(), claimer, jsonb_build_object('work_date', r.work_date, 'line_id', new_id, 'before', to_jsonb(r))
    || case when part_shift is null then '{}'::jsonb else jsonb_build_object('part', part_shift) end);
  return new_id;
end $$;
revoke all on function public.master_claim_sunday_slot(bigint, uuid, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.master_claim_sunday_slot(bigint, uuid, uuid, text, text, text) to service_role;
