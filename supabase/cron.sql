-- Runs the espn-sync Edge Function from inside Supabase:
--   every 20 seconds while an NFL game is on (bottom of this file)
--   every minute on game days (Thursday, Saturday, Sunday, Monday, Toronto time)
--   every 15 minutes the rest of the week.
-- Run once in Supabase: SQL Editor -> New query -> paste -> Run. Safe to run again.
-- Deploy the espn-sync function first (supabase/functions/espn-sync/index.ts).
-- pg_cron uses UTC. Toronto is UTC-5 in winter, so a Toronto game day is
-- 05:00-23:59 UTC that day plus 00:00-04:59 UTC the next day.

create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.unschedule(jobid) from cron.job where jobname in ('espn-sync','espn-sync-live-day','espn-sync-live-night');

-- Every 15 minutes, all week.
select cron.schedule('espn-sync', '*/15 * * * *', $$
  select net.http_post(
    url := 'https://bdvbmebwexfeifczrtdg.supabase.co/functions/v1/espn-sync',
    headers := '{"Content-Type":"application/json"}'::jsonb,
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  );
  $$);

-- Every minute, Thu/Sat/Sun/Mon 00:00-18:59 Toronto (05:00-23:59 UTC same day).
-- Skips :00/:15/:30/:45, which the job above already covers.
select cron.schedule('espn-sync-live-day', '1-14,16-29,31-44,46-59 5-23 * * 4,6,0,1', $$
  select net.http_post(
    url := 'https://bdvbmebwexfeifczrtdg.supabase.co/functions/v1/espn-sync',
    headers := '{"Content-Type":"application/json"}'::jsonb,
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  );
  $$);

-- Every minute, Thu/Sat/Sun/Mon 19:00-23:59 Toronto (00:00-04:59 UTC the next day: Fri/Sun/Mon/Tue).
select cron.schedule('espn-sync-live-night', '1-14,16-29,31-44,46-59 0-4 * * 5,0,1,2', $$
  select net.http_post(
    url := 'https://bdvbmebwexfeifczrtdg.supabase.co/functions/v1/espn-sync',
    headers := '{"Content-Type":"application/json"}'::jsonb,
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  );
  $$);

-- Check it's working:
--   select jobname, schedule, active from cron.job;
--   select status, return_message, start_time from cron.job_run_details order by start_time desc limit 10;
-- Back to every 15 minutes only:
--   select cron.unschedule('espn-sync-live-day'); select cron.unschedule('espn-sync-live-night');

-- Every 20 seconds while any NFL game is in progress (kickoff to kickoff + 4 hours, from the
-- kickoff times the sync stores in league_data 'logs'). Outside games it does nothing.
create or replace function public.rb_game_on() returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from league_data l, jsonb_each(l.data->'cur') c
    where l.id = 'logs'
      and (c.value->>2)::bigint > 0
      and now() >= to_timestamp((c.value->>2)::bigint / 1000.0)
      and now() <  to_timestamp((c.value->>2)::bigint / 1000.0) + interval '4 hours'
  );
$$;
revoke all on function public.rb_game_on() from public, anon, authenticated;

select cron.unschedule(jobid) from cron.job where jobname = 'espn-sync-live-games';
select cron.schedule('espn-sync-live-games', '20 seconds', $$
  select net.http_post(
    url := 'https://bdvbmebwexfeifczrtdg.supabase.co/functions/v1/espn-sync',
    headers := '{"Content-Type":"application/json"}'::jsonb,
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  ) where public.rb_game_on();
$$);
