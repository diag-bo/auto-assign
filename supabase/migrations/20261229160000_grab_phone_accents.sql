-- The phone can paste, so the driver's note keeps its Vietnamese accents: place names and addresses
-- now reach the phone as written. Everything it still types (contacts, note) stays plain ASCII.

-- As written, on one line, each letter and its accent as one character; no quotes or backslashes.
create or replace function public.grab_line(v text) returns text
language sql immutable set search_path = '' as $$
  select trim(regexp_replace(translate(normalize(coalesce(v, ''), NFC), '"\', '  '), '[[:cntrl:][:space:]]+', ' ', 'g'));
$$;
revoke all on function public.grab_line(text) from public, anon, authenticated;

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
    'pickup_name=' || public.grab_line(r.pickup_name), 'pickup_address=' || public.grab_line(r.pickup_address),
    'pickup_gps=' || coalesce(r.pickup_lat || ',' || r.pickup_lng, ''),
    'pickup_contact=' || public.grab_ascii(r.pickup_contact), 'pickup_phone=' || r.pickup_phone,
    'dropoff_name=' || public.grab_line(r.dropoff_name), 'dropoff_address=' || public.grab_line(r.dropoff_address),
    'dropoff_gps=' || coalesce(r.dropoff_lat || ',' || r.dropoff_lng, ''),
    'dropoff_contact=' || public.grab_ascii(r.dropoff_contact), 'dropoff_phone=' || r.dropoff_phone,
    'note=' || public.grab_ascii(r.note));
end $$;
