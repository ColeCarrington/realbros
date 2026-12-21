-- Posts the weekly best and worst lineups (Edge Function week-awards) once a week is final. Checks every hour.
select cron.unschedule(jobid) from cron.job where jobname = 'week-awards';
select cron.schedule('week-awards', '17 * * * *', $$
  select net.http_post(
    url := 'https://bdvbmebwexfeifczrtdg.supabase.co/functions/v1/week-awards',
    headers := '{"Content-Type":"application/json"}'::jsonb,
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  );
  $$);
