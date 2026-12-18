-- Runs the espn-sync Edge Function from inside Supabase:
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
