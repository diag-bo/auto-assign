-- Grab's own "Hàng đã được giao!" receipts, read in a Gmail inbox by dashboard/scripts/grab-mail
-- (user, 2026-12-29). They say how an order ended without the office phone, so orders booked on
-- another phone can be followed too. The mail script talks to one function here with its own
-- token (only the hash is stored), never to the site: no Vercel CPU.

alter table public.grab_requests
  add column if not exists other_phone boolean not null default false; -- booked in another Grab account: the office phone cannot see it
alter table public.grab_phone
  add column if not exists mail_token_hash text;             -- sha256 hex; null = no mail script set up

create table if not exists public.grab_receipts (
  order_code      text primary key,                          -- upper case
  fare_vnd        integer not null check (fare_vnd > 0),
  sent_at         timestamptz not null,                      -- when Grab sent it
  pickup_address  text,
  dropoff_address text,
  created_at      timestamptz not null default now(),
  request_id      bigint,                                    -- the grab_requests row it belongs to; null = nobody wrote this order down
  ignored_by      text,                                      -- an admin: not one of ours
  ignored_at      timestamptz
);
alter table public.grab_receipts enable row level security;  -- server only: no policies
create index if not exists grab_receipts_loose on public.grab_receipts (created_at) where request_id is null and ignored_at is null;

-- One receipt. Safe to send again. matched = the order is now delivered, known = it already was,
-- look = our list says cancelled, so a person must look, kept = no such order on our list.
create or replace function public.grab_mail_receipt(
  p_token text, p_order_code text, p_fare integer, p_sent_at timestamptz, p_pickup text default null, p_dropoff text default null
) returns text
language plpgsql security definer set search_path = '' as $$
declare c text := upper(trim(p_order_code)); r public.grab_requests;
begin
  if not exists (select 1 from public.grab_phone where length(p_token) >= 32
    and mail_token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')) then raise exception 'not allowed' using errcode = '42501'; end if;
  if c is null or c !~ '^IN-[0-9]+-[A-Z0-9]{8,60}$' or p_fare is null or p_fare not between 1 and 10000000 or p_sent_at is null
    then raise exception 'bad receipt' using errcode = '22023'; end if;
  insert into public.grab_receipts (order_code, fare_vnd, sent_at, pickup_address, dropoff_address)
    values (c, p_fare, p_sent_at, nullif(left(trim(p_pickup), 300), ''), nullif(left(trim(p_dropoff), 300), '')) on conflict do nothing;
  select * into r from public.grab_requests where upper(order_code) = c for update;
  if r.id is null then return 'kept'; end if;
  update public.grab_receipts set request_id = r.id where order_code = c and request_id is null;
  if not found then return 'known'; end if; -- sent before; what an admin did since stands
  if r.status = 'booked' then
    update public.grab_requests set status = 'done', fare_vnd = p_fare, job_todo = case when job_id is not null then 'complete' end, job_note = null,
      updated_by = 'Email Grab', updated_at = now() where id = r.id;
    return 'matched';
  elsif r.status = 'cancelled' then
    update public.grab_requests set job_todo = 'look', job_note = 'Đơn ghi là đã hủy nhưng Grab gửi hóa đơn đã giao: cần kiểm tra.',
      updated_by = 'Email Grab', updated_at = now() where id = r.id;
    return 'look';
  end if;
  return 'known';
end $$;
revoke all on function public.grab_mail_receipt(text, text, integer, timestamptz, text, text) from public, anon, authenticated;
grant execute on function public.grab_mail_receipt(text, text, integer, timestamptz, text, text) to anon;

-- The receipt can come first: somebody writes the order down only afterwards. Taking a wrong
-- "Đã giao" back (done → booked) or correcting a fare is left alone.
create or replace function public.grab_requests_find_receipt() returns trigger
language plpgsql security definer set search_path = '' as $$
declare x public.grab_receipts;
begin
  if new.status <> 'booked' or new.order_code is null then return new; end if;
  if tg_op = 'UPDATE' and old.status in ('booked', 'done') and upper(old.order_code) is not distinct from upper(new.order_code) then return new; end if;
  update public.grab_receipts set request_id = new.id where order_code = upper(new.order_code) and request_id is null returning * into x;
  if x.order_code is not null then
    new.status := 'done'; new.fare_vnd := x.fare_vnd; new.job_note := null;
    new.job_todo := case when new.job_id is not null then 'complete' end;
  end if;
  return new;
end $$;
revoke all on function public.grab_requests_find_receipt() from public, anon, authenticated;
drop trigger if exists grab_requests_find_receipt on public.grab_requests;
create trigger grab_requests_find_receipt before insert or update on public.grab_requests
  for each row execute function public.grab_requests_find_receipt();

-- As in 20261229180000, but the office phone no longer looks for orders of another phone.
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
      where status = 'booked' and not other_phone and order_code ~ '^IN-[A-Za-z0-9-]+$'
        and booked_at between now() - interval '12 hours' and now() - interval '5 minutes'
        and (followed_at is null or followed_at < now() - interval '5 minutes')
      order by followed_at nulls first, booked_at limit 1 for update skip locked)
    returning * into r;
  if r.id is not null then
    return concat_ws(E'\n', 'state=follow', 'id=' || r.id, 'code=' || r.order_code, 'dropoff_contact=' || public.grab_ascii(r.dropoff_contact));
  end if;
  return case when is_on then 'state=idle' else 'state=off' end;
end $$;
