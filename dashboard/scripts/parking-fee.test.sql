-- Tiền gửi xe: the database rules. Run AFTER 20261130100000_parking_fee_final_submissions.sql.
-- Everything is undone by the final exception; success reads ALL-CHECKS-PASSED.
do $t$
declare
  r jsonb; v_known text; v_new text; v_fee integer; v_id bigint; n integer;
begin
  select customer_id::text, parking_fee_vnd into v_known, v_fee from public.master_clients
   where is_active and parking_fee_vnd > 1 order by customer_id limit 1;
  select customer_id::text into v_new from public.master_clients
   where is_active and parking_fee_vnd is null order by customer_id limit 1;

  -- 3 visits: three single claims pass, the 4th (from the other account) does not.
  for n in 1..3 loop
    r := public.parking_submit(gen_random_uuid(), 'ft', array['ft','pt'], 'T', '2000-01', jsonb_build_array(
      jsonb_build_object('place_id', v_known, 'name', 'K', 'amount_vnd', v_fee, 'times', 1)), jsonb_build_object(v_known, 3));
    assert (r->>'ok')::boolean, 'claim ' || n;
  end loop;
  r := public.parking_submit(gen_random_uuid(), 'pt', array['pt','ft'], 'T', '2000-01', jsonb_build_array(
    jsonb_build_object('place_id', v_known, 'name', 'K', 'amount_vnd', v_fee, 'times', 1)), jsonb_build_object(v_known, 3));
  assert not (r->>'ok')::boolean, '4th claim';
  r := public.parking_submit(gen_random_uuid(), 'x', array['x'], 'T', '2000-01', jsonb_build_array(
    jsonb_build_object('place_id', v_known, 'name', 'K', 'amount_vnd', v_fee + 1, 'times', 1)), jsonb_build_object(v_known, 3));
  assert not (r->>'ok')::boolean, 'over the price';

  -- Mixed: the known place is accepted, the new one waits. The same form is saved once.
  for n in 1..2 loop
    r := public.parking_submit('00000000-0000-0000-0000-000000000002', 'x', array['x'], 'T', '2000-01', jsonb_build_array(
      jsonb_build_object('place_id', v_known, 'name', 'K', 'amount_vnd', 1, 'times', 2),
      jsonb_build_object('place_id', v_new, 'name', 'N', 'amount_vnd', 7000, 'times', 1)), jsonb_build_object(v_known, 3, v_new, 1));
    assert (r->>'ok')::boolean and (r ? 'repeat') = (n = 2), 'mixed ' || n;
  end loop;
  assert (select count(*) from public.parking_fee_declarations where driver_id = 'x' and pay_month = '2000-01') = 2, 'two rows';
  r := public.parking_submit(gen_random_uuid(), 'x', array['x'], 'T', '2000-01', jsonb_build_array(
    jsonb_build_object('place_id', v_new, 'name', 'N', 'amount_vnd', 7000, 'times', 1)), jsonb_build_object(v_new, 1));
  assert not (r->>'ok')::boolean, 'a waiting claim uses its visits';

  perform public.parking_submit(gen_random_uuid(), 'y', array['y'], 'T', '2000-01', jsonb_build_array(
    jsonb_build_object('place_id', v_new, 'name', 'N', 'amount_vnd', 6000, 'times', 1)), jsonb_build_object(v_new, 1));
  perform public.parking_submit(gen_random_uuid(), 'z', array['z'], 'T', '2000-01', jsonb_build_array(
    jsonb_build_object('place_id', v_new, 'name', 'N', 'amount_vnd', 9000, 'times', 1)), jsonb_build_object(v_new, 1));

  -- A saved submission cannot be edited.
  select id into v_id from public.parking_fee_declarations where driver_id = 'x' and status = 'pending';
  begin
    update public.parking_fee_declarations set claimed_vnd = 1 where id = v_id;
    assert false, 'edited a saved submission';
  exception when raise_exception then null;
  end;

  -- Approving records the price and takes the other claims within it; not the dearer one.
  assert public.parking_decide(v_id, 'approve', '', 6000)->>'reason' = 'price', 'price under the claim';
  r := public.parking_decide(v_id, 'approve', '', 7000);
  assert (r->>'ok')::boolean and (r->>'others')::integer = 1, 'approve';
  assert (select parking_fee_vnd from public.master_clients where customer_id = v_new::uuid) = 7000, 'price recorded';
  assert public.parking_decide(v_id, 'approve', '', 7000)->>'reason' = 'stale', 'approved twice';
  select id into v_id from public.parking_fee_declarations where driver_id = 'z' and pay_month = '2000-01';
  assert public.parking_decide(v_id, 'approve', '', 9000)->>'reason' = 'price', 'dearer than the recorded price';
  assert public.parking_decide(v_id, 'reject', ' ', null)->>'reason' = 'note', 'a rejection needs its reason';

  -- Rejecting gives the visits back.
  select id into v_id from public.parking_fee_declarations where driver_id = 'ft' and pay_month = '2000-01' limit 1;
  assert (public.parking_decide(v_id, 'reject', 'sai', null)->>'ok')::boolean, 'reject';
  r := public.parking_submit(gen_random_uuid(), 'ft', array['ft','pt'], 'T', '2000-01', jsonb_build_array(
    jsonb_build_object('place_id', v_known, 'name', 'K', 'amount_vnd', v_fee, 'times', 1)), jsonb_build_object(v_known, 3));
  assert (r->>'ok')::boolean, 'visits given back';

  raise exception 'ALL-CHECKS-PASSED';
end $t$;
