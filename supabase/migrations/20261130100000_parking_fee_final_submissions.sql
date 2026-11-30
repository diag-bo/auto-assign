-- Tiền gửi xe: a submission is FINAL and adds to the ones before it. A place with
-- a recorded price is accepted at once; a place with none waits for a supervisor,
-- whose approval records its price. Visits already claimed (pending or approved)
-- cannot be claimed again; a rejected submission gives them back.
alter table public.parking_fee_declarations
  add column if not exists request_id uuid,
  add column if not exists decided_at timestamptz,          -- null + approved = accepted automatically
  add column if not exists decision_note text not null default '';

create or replace function public.parking_fee_keep_lines() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (new.driver_id, new.pay_month, new.lines, new.claimed_vnd) is distinct from
     (old.driver_id, old.pay_month, old.lines, old.claimed_vnd) then
    raise exception 'a parking submission is final';
  end if;
  return new;
end $$;
drop trigger if exists parking_fee_keep_lines on public.parking_fee_declarations;
create trigger parking_fee_keep_lines before update on public.parking_fee_declarations
  for each row execute function public.parking_fee_keep_lines();

-- {place_id: [arrival times]} over the saved legs: every ride's end, plus the place
-- the day's first ride starts from (no ride ends there).
create or replace function public.parking_visits(p_ids uuid[], p_from date, p_to date) returns jsonb
language sql stable set search_path = '' as $$
  with v as (
    select to_customer_id as place, arrived_ts as ts from public.tat_legs
     where driver_id = any(p_ids) and trip_date between p_from and p_to
       and to_customer_id is not null and from_customer_id is distinct from to_customer_id
    union all
    select from_customer_id, coalesce(from_arrived_ts, departed_ts) from public.tat_legs
     where driver_id = any(p_ids) and trip_date between p_from and p_to
       and seq = 1 and from_customer_id is not null
  )
  select coalesce(jsonb_object_agg(x.place, x.times), '{}'::jsonb)
    from (select v.place, jsonb_agg(v.ts order by v.ts) as times from v group by v.place) x
$$;

-- p_ids = every account of the person (DC + PT); p_visits = {place_id: count}.
create or replace function public.parking_submit(
  p_request uuid, p_driver_id text, p_ids text[], p_name text, p_month text, p_lines jsonb, p_visits jsonb
) returns jsonb language plpgsql set search_path = '' as $$
declare
  l jsonb; v_fee integer; v_used integer; v_amount integer; v_times integer; v_line jsonb;
  v_known jsonb := '[]'; v_new jsonb := '[]';
begin
  -- One submission at a time per person and period: the check and the save are one step.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('parking:' || p_driver_id || ':' || p_month, 0));
  if exists (select 1 from public.parking_fee_declarations
              where driver_id = p_driver_id and pay_month = p_month and request_id = p_request) then
    return jsonb_build_object('ok', true, 'repeat', true);
  end if;
  if jsonb_array_length(p_lines) = 0 or jsonb_array_length(p_lines) <>
     (select count(distinct x->>'place_id') from jsonb_array_elements(p_lines) x) then
    return jsonb_build_object('ok', false);
  end if;
  for l in select * from jsonb_array_elements(p_lines) loop
    v_amount := (l->>'amount_vnd')::integer;
    v_times := (l->>'times')::integer;
    -- for share: a price being recorded right now is waited for, not missed.
    select c.parking_fee_vnd into v_fee from public.master_clients c
     where c.customer_id = (l->>'place_id')::uuid and c.is_active for share;
    if not found or v_amount <= 0 or v_times <= 0 or v_amount > v_fee then
      return jsonb_build_object('ok', false);
    end if;
    select coalesce(sum((x->>'times')::integer), 0) into v_used
      from public.parking_fee_declarations d, jsonb_array_elements(d.lines) x
     where d.driver_id = any(p_ids || p_driver_id) and d.pay_month = p_month
       and d.status in ('pending', 'approved') and x->>'place_id' = l->>'place_id';
    if v_used + v_times > coalesce((p_visits->>(l->>'place_id'))::integer, 0) then
      return jsonb_build_object('ok', false);
    end if;
    v_line := jsonb_build_object('place_id', l->>'place_id', 'name', l->>'name', 'amount_vnd', v_amount,
                                 'times', v_times, 'fee_vnd', v_fee, 'claimed_vnd', v_amount * v_times);
    if v_fee is null then v_new := v_new || jsonb_build_array(v_line);
    else v_known := v_known || jsonb_build_array(v_line); end if;
  end loop;

  if jsonb_array_length(v_known) > 0 then
    insert into public.parking_fee_declarations
      (driver_id, driver_name, pay_month, lines, claimed_vnd, allowed_vnd, exceeds, status, request_id)
    select p_driver_id, p_name, p_month, v_known, t.s, t.s, false, 'approved', p_request
      from (select sum((x->>'claimed_vnd')::integer)::integer as s from jsonb_array_elements(v_known) x) t;
  end if;
  -- One row per new place: each is its own decision.
  insert into public.parking_fee_declarations
    (driver_id, driver_name, pay_month, lines, claimed_vnd, allowed_vnd, exceeds, status, request_id)
  select p_driver_id, p_name, p_month, jsonb_build_array(x), (x->>'claimed_vnd')::integer,
         (x->>'claimed_vnd')::integer, false, 'pending', p_request
    from jsonb_array_elements(v_new) x;
  return jsonb_build_object('ok', true, 'approved', jsonb_array_length(v_known), 'pending', jsonb_array_length(v_new));
end $$;

-- approve: records the place's price (p_fee) if it has none, then accepts this
-- submission and every other waiting one for that place within the price.
-- reject: also cancels an accepted submission. Refusals return {ok:false, reason}.
create or replace function public.parking_decide(p_id bigint, p_action text, p_note text, p_fee integer)
returns jsonb language plpgsql set search_path = '' as $$
declare
  d public.parking_fee_declarations; v_place text; v_fee integer; v_rows integer;
begin
  select * into d from public.parking_fee_declarations where id = p_id;
  if not found then return jsonb_build_object('ok', false, 'reason', 'stale'); end if;
  if p_action = 'reject' then
    if btrim(coalesce(p_note, '')) = '' then return jsonb_build_object('ok', false, 'reason', 'note'); end if;
    update public.parking_fee_declarations
       set status = 'rejected', decision_note = btrim(p_note), decided_at = now()
     where id = p_id and status in ('pending', 'approved');
    get diagnostics v_rows = row_count;
    if v_rows = 0 then return jsonb_build_object('ok', false, 'reason', 'stale'); end if;
    return jsonb_build_object('ok', true);
  end if;
  if p_action <> 'approve' or coalesce(p_fee, 0) <= 0 then
    return jsonb_build_object('ok', false, 'reason', 'fee');
  end if;
  v_place := d.lines->0->>'place_id';
  select c.parking_fee_vnd into v_fee from public.master_clients c where c.customer_id = v_place::uuid for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'stale'); end if;
  v_fee := coalesce(v_fee, p_fee);
  if (d.lines->0->>'amount_vnd')::integer > v_fee then
    return jsonb_build_object('ok', false, 'reason', 'price', 'fee', v_fee);
  end if;
  update public.parking_fee_declarations
     set status = 'approved', decided_at = now(), decision_note = btrim(coalesce(p_note, ''))
   where id = p_id and status = 'pending';
  get diagnostics v_rows = row_count;
  if v_rows = 0 then return jsonb_build_object('ok', false, 'reason', 'stale'); end if;
  update public.master_clients set parking_fee_vnd = v_fee
   where customer_id = v_place::uuid and parking_fee_vnd is null;
  update public.parking_fee_declarations set status = 'approved', decided_at = now()
   where status = 'pending' and lines->0->>'place_id' = v_place and (lines->0->>'amount_vnd')::integer <= v_fee;
  get diagnostics v_rows = row_count;
  return jsonb_build_object('ok', true, 'fee', v_fee, 'others', v_rows);
end $$;

revoke all on function public.parking_fee_keep_lines() from public, anon, authenticated;
revoke all on function public.parking_visits(uuid[], date, date) from public, anon, authenticated;
revoke all on function public.parking_submit(uuid, text, text[], text, text, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.parking_decide(bigint, text, text, integer) from public, anon, authenticated;
grant execute on function public.parking_visits(uuid[], date, date) to service_role;
grant execute on function public.parking_submit(uuid, text, text[], text, text, jsonb, jsonb) to service_role;
grant execute on function public.parking_decide(bigint, text, text, integer) to service_role;
