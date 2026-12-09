-- Re-measure lib/psc-wait.ts RIDE_CURVE and WAIT_STOP_MINS from our own tat_legs (read-only).
-- 2026-12-09: rides 5.0 min @0.6 km, 10.8 @1.9, 20.5 @4.0, 31.1 @7.35, 43.5 @12.5 (~26k legs); stop median 1.3 min (p80 5.7).
with l as (
  select extract(epoch from (arrived_ts - departed_ts))/60.0 as ride,
         2*6371*asin(sqrt(power(sin(radians(to_lat-from_lat)/2),2)
           + cos(radians(from_lat))*cos(radians(to_lat))*power(sin(radians(to_lng-from_lng)/2),2))) as sk
  from tat_legs
  where trip_date >= current_date - 30 and departed_ts is not null and arrived_ts is not null
    and from_lat is not null and to_lat is not null and not coalesce(long_gap,false)
)
select case when sk < 1 then '<1' when sk < 3 then '1-3' when sk < 6 then '3-6' when sk < 10 then '6-10' else '10+' end band,
  count(*), percentile_cont(0.5) within group (order by sk) km_p50,
  percentile_cont(0.5) within group (order by ride) ride_p50
from l where ride between 0 and 180 group by 1 order by 1;

select percentile_cont(0.5) within group (order by d) from (
  select extract(epoch from (departed_ts - from_arrived_ts))/60.0 d from tat_legs
  where trip_date >= current_date - 30 and from_arrived_ts is not null and departed_ts is not null) x
where d between 0 and 60;
