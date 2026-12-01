-- Master Client Info shows the opening hours sales keep in location_hours.
-- The view as it stood, plus one trailing column.
create or replace view public.master_clients_read with (security_invoker=true) as
select c.customer_id, c.cartrack, c.client_code, c.new_ward, c.nearest_psc_id, c.nearest_psc_km,
    c.labcenter_location_id, c.synced_at, c.customer_name, c.address_line_1, c.address_line_2,
    c.client_reference, c.contact_code, c.contact_number, c.country_id, c.create_ts, c.email,
    c.is_address_locked, c.latitude, c.longitude, c.postal_code, c.subuser_id, c.update_ts, c.user_id,
    c.detail_synced_at, c.account_id, c.geo_calculated_at, c.geo_dataset_version, c.is_active,
    coalesce(public.master_uuid_or_null(p.drop_id), c.default_dropoff_id) as default_dropoff_id,
    case when p.lc_location_id is not null then p.eta_mins else c.eta_minutes end as eta_minutes,
    a.sales_name, a.sales_email, a.supervisor_name, a.supervisor_email,
    n.customer_name as nearest_psc_name,
    coalesce(d.customer_name, p.drop_name) as default_dropoff_name,
    h.hours as opening_hours
  from public.master_clients c
  left join public.master_accounts a on a.id = c.account_id
  left join public.master_clients n on n.customer_id = c.nearest_psc_id
  left join public.pickup_setup p on p.lc_location_id = c.labcenter_location_id
  left join public.master_clients d on d.customer_id = coalesce(public.master_uuid_or_null(p.drop_id), c.default_dropoff_id)
  left join public.location_hours h on h.lc_location_id = c.labcenter_location_id;
