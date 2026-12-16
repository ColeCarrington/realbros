-- Runs the espn-sync Edge Function every 15 minutes from inside Supabase.
-- Run once in Supabase: SQL Editor -> New query -> paste -> Run.
-- Deploy the espn-sync function first (supabase/functions/espn-sync/index.ts).

create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.unschedule(jobid) from cron.job where jobname = 'espn-sync';

select cron.schedule(
  'espn-sync',
  '*/15 * * * *',
  $$
  select net.http_post(
    url := 'https://bdvbmebwexfeifczrtdg.supabase.co/functions/v1/espn-sync',
    headers := '{"Content-Type":"application/json"}'::jsonb,
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  );
  $$
);

-- Check it's working (after 15 minutes):
--   select status, return_message, start_time from cron.job_run_details order by start_time desc limit 5;
-- Stop it:
--   select cron.unschedule('espn-sync');
