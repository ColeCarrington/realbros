-- Refreshes the record book's lineup data (Edge Function recbook-sync) every 6 hours.
select cron.unschedule(jobid) from cron.job where jobname = 'recbook-sync';
select cron.schedule('recbook-sync', '7 */6 * * *', $$
  select net.http_post(
    url := 'https://bdvbmebwexfeifczrtdg.supabase.co/functions/v1/recbook-sync',
    headers := '{"Content-Type":"application/json"}'::jsonb,
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  );
  $$);
