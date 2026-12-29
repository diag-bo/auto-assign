-- The phone also follows orders until Grab says how they ended (user, 2026-12-29):
--   Grab says delivered → the Cartrack job is completed;
--   Grab says cancelled → if the Cartrack job still needs doing, Grab is booked again.
-- The phone has no Cartrack login: it only writes down what Grab says. The site does the
-- rest on the engine's own ping (dashboard/src/lib/grab-settle.ts).
-- Contact names now reach the phone with their accents too: it pastes them.

alter table public.grab_requests
  add column if not exists followed_at timestamptz,          -- the phone last looked this order up in Grab
  add column if not exists job_todo text check (job_todo in ('complete', 'rebook', 'look')), -- look = needs a person
  add column if not exists job_note text,                    -- what came of it
  add column if not exists attempt smallint not null default 1,
  add column if not exists rebook_of bigint references public.grab_requests (id);
-- A cancelled order is booked again once, however often the step is retried.
create unique index if not exists grab_requests_rebook_of on public.grab_requests (rebook_of) where rebook_of is not null;

create or replace function public.grab_phone_claim(p_token text) returns text
language plpgsql security definer set search_path = '' as $$
declare r public.grab_requests; is_on boolean;
begin
  if not public.grab_phone_ok(p_token) then raise exception 'not allowed' using errcode = '42501'; end if;
  update public.grab_phone set last_seen_at = now() where id = 1 returning enabled into is_on;
  -- Started long ago and never reported: it may or may not have been ordered. A person looks.
  update public.grab_requests set status = 'failed', updated_by = 'Điện thoại', updated_at = now(),
    status_note = 'Không rõ đã đặt hay chưa: kiểm tra app Grab trước khi đặt lại.'
    where status = 'placing' and claimed_at < now() - interval '10 minutes';
  if exists (select 1 from public.grab_requests where status = 'placing') then return case when is_on then 'state=idle' else 'state=off' end; end if;
  if is_on then
    update public.grab_requests set status = 'placing', claimed_at = now(), updated_by = 'Điện thoại', updated_at = now(), status_note = null
      where id = (select id from public.grab_requests
        where status = 'waiting' and queued_at > now() - interval '30 minutes'
        order by queued_at limit 1 for update skip locked)
      returning * into r;
    if r.id is not null then
      return concat_ws(E'\n', 'state=order', 'id=' || r.id,
        'pickup_name=' || public.grab_line(r.pickup_name), 'pickup_address=' || public.grab_line(r.pickup_address),
        'pickup_gps=' || coalesce(r.pickup_lat || ',' || r.pickup_lng, ''),
        'pickup_contact=' || public.grab_line(r.pickup_contact), 'pickup_phone=' || r.pickup_phone,
        'dropoff_name=' || public.grab_line(r.dropoff_name), 'dropoff_address=' || public.grab_line(r.dropoff_address),
        'dropoff_gps=' || coalesce(r.dropoff_lat || ',' || r.dropoff_lng, ''),
        'dropoff_contact=' || public.grab_line(r.dropoff_contact), 'dropoff_phone=' || r.dropoff_phone,
        'note=' || public.grab_ascii(r.note));
    end if;
  end if;
  -- Nothing to order: look up one that is on its way, each every 5 minutes for 12 hours. Also with
  -- the switch off, which is about ordering.
  update public.grab_requests set followed_at = now()
    where id = (select id from public.grab_requests
      where status = 'booked' and order_code ~ '^IN-[A-Za-z0-9-]+$'
        and booked_at between now() - interval '12 hours' and now() - interval '5 minutes'
        and (followed_at is null or followed_at < now() - interval '5 minutes')
      order by followed_at nulls first, booked_at limit 1 for update skip locked)
    returning * into r;
  if r.id is not null then
    return concat_ws(E'\n', 'state=follow', 'id=' || r.id, 'code=' || r.order_code, 'dropoff_contact=' || public.grab_ascii(r.dropoff_contact));
  end if;
  return case when is_on then 'state=idle' else 'state=off' end;
end $$;

-- booked and failed as before; delivered and cancelled are what Grab says about an order that is
-- still "booked" under exactly this code, with what Grab charged for it.
create or replace function public.grab_phone_report(
  p_token text, p_id bigint, p_status text, p_order_code text default null, p_fare integer default null,
  p_driver text default null, p_plate text default null, p_note text default null
) returns text
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  if not public.grab_phone_ok(p_token) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_status = 'booked' then
    -- Also from "failed": an order that was given up as unclear and then did turn up.
    update public.grab_requests set status = 'booked', order_code = left(p_order_code, 80), fare_vnd = p_fare,
      driver_name = coalesce(nullif(left(p_driver, 80), ''), driver_name), plate = coalesce(nullif(left(p_plate, 20), ''), plate),
      booked_at = coalesce(booked_at, now()), status_note = null, updated_by = 'Điện thoại', updated_at = now()
      where id = p_id and claimed_at is not null
        and (status = 'placing' or (status = 'failed' and updated_by = 'Điện thoại') or (status = 'booked' and order_code = left(p_order_code, 80)));
  elsif p_status = 'failed' then
    update public.grab_requests set status = 'failed', status_note = left(coalesce(nullif(p_note, ''), 'Không rõ lý do'), 300),
      updated_by = 'Điện thoại', updated_at = now()
      where id = p_id and status = 'placing';
  elsif p_status = 'delivered' then
    update public.grab_requests set status = 'done', fare_vnd = coalesce(nullif(p_fare, 0), fare_vnd),
      job_todo = case when job_id is not null then 'complete' end, job_note = null,
      updated_by = 'Điện thoại', updated_at = now()
      where id = p_id and status = 'booked' and order_code = p_order_code;
  elsif p_status = 'cancelled' then
    update public.grab_requests set status = 'cancelled', cancel_fee_vnd = greatest(coalesce(p_fare, 0), 0), status_note = 'Grab báo đơn đã hủy.',
      job_todo = case when job_id is not null then 'rebook' else 'look' end,
      job_note = case when job_id is null then 'Không gắn với job nào nên không tự đặt lại.' end,
      updated_by = 'Điện thoại', updated_at = now()
      where id = p_id and status = 'booked' and order_code = p_order_code;
  else raise exception 'bad status' using errcode = '22023';
  end if;
  get diagnostics n = row_count;
  return case when n = 1 then 'ok' else 'ignored' end;
end $$;
