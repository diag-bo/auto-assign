-- "Gửi qua Grab": the office phone places waiting requests by itself (scripts/grab-phone/).
-- The phone talks to these functions directly, not to the site, so its polling costs no
-- Vercel CPU. It holds the publishable key plus its own token; only the token's hash is here.

alter table public.grab_requests
  add column if not exists job_id bigint,                    -- the Cartrack job it was filled from
  add column if not exists pickup_lat double precision,
  add column if not exists pickup_lng double precision,
  add column if not exists dropoff_lat double precision,
  add column if not exists dropoff_lng double precision,
  add column if not exists queued_at timestamptz,            -- last put in "waiting"; the phone ignores old ones
  add column if not exists claimed_at timestamptz;           -- the phone started placing it

-- "placing": the phone has it, so nobody else may order it.
alter table public.grab_requests drop constraint if exists grab_requests_status_check;
alter table public.grab_requests add constraint grab_requests_status_check
  check (status in ('waiting', 'placing', 'booked', 'done', 'failed', 'cancelled'));
drop index if exists public.grab_requests_open;
create index grab_requests_open on public.grab_requests (status) where status in ('waiting', 'placing', 'booked', 'failed');
-- One live order per job: a double click must not buy two rides.
create unique index if not exists grab_requests_one_per_job on public.grab_requests (job_id)
  where job_id is not null and status in ('waiting', 'placing', 'booked');

create table if not exists public.grab_phone (
  id           smallint primary key default 1 check (id = 1),
  token_hash   text,                                         -- sha256 hex; null = no phone set up
  enabled      boolean not null default false,
  last_seen_at timestamptz,
  changed_by   text,
  changed_at   timestamptz
);
alter table public.grab_phone enable row level security;
insert into public.grab_phone (id) values (1) on conflict do nothing;

-- Plain ASCII on one line: Android can only type ASCII into another app.
create or replace function public.grab_ascii(v text) returns text
language sql immutable set search_path = '' as $$
  select trim(regexp_replace(regexp_replace(
    translate(regexp_replace(normalize(coalesce(v, ''), NFD), '[\u0300-\u036f]', '', 'g'), 'đĐ–', 'dD-'),
    '[^A-Za-z0-9 ,./()-]', ' ', 'g'), ' +', ' ', 'g'));
$$;

create or replace function public.grab_phone_ok(p_token text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.grab_phone
    where length(p_token) >= 32 and token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex'));
$$;

-- The phone asks for work. Answers key=value lines; state = off | idle | order.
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
  if not is_on then return 'state=off'; end if;
  if exists (select 1 from public.grab_requests where status = 'placing') then return 'state=idle'; end if;
  update public.grab_requests set status = 'placing', claimed_at = now(), updated_by = 'Điện thoại', updated_at = now(), status_note = null
    where id = (select id from public.grab_requests
      where status = 'waiting' and queued_at > now() - interval '30 minutes'
      order by queued_at limit 1 for update skip locked)
    returning * into r;
  if r.id is null then return 'state=idle'; end if;
  return concat_ws(E'\n', 'state=order', 'id=' || r.id,
    'pickup_name=' || public.grab_ascii(r.pickup_name), 'pickup_address=' || public.grab_ascii(r.pickup_address),
    'pickup_gps=' || coalesce(r.pickup_lat || ',' || r.pickup_lng, ''),
    'pickup_contact=' || public.grab_ascii(r.pickup_contact), 'pickup_phone=' || r.pickup_phone,
    'dropoff_name=' || public.grab_ascii(r.dropoff_name), 'dropoff_address=' || public.grab_ascii(r.dropoff_address),
    'dropoff_gps=' || coalesce(r.dropoff_lat || ',' || r.dropoff_lng, ''),
    'dropoff_contact=' || public.grab_ascii(r.dropoff_contact), 'dropoff_phone=' || r.dropoff_phone,
    'note=' || public.grab_ascii(r.note));
end $$;

-- The phone says what happened: booked (order code and fare), or failed (why). A second
-- "booked" for the same order adds the driver once Grab has found one.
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
  else raise exception 'bad status' using errcode = '22023';
  end if;
  get diagnostics n = row_count;
  return case when n = 1 then 'ok' else 'ignored' end;
end $$;

revoke all on function public.grab_ascii(text), public.grab_phone_ok(text), public.grab_phone_claim(text),
  public.grab_phone_report(text, bigint, text, text, integer, text, text, text) from public, anon, authenticated;
grant execute on function public.grab_phone_claim(text),
  public.grab_phone_report(text, bigint, text, text, integer, text, text, text) to anon;
