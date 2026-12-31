-- The ingest-tick cron job still runs every minute, but calls Vercel only when
-- a job is due. Before this, an empty queue cost about 43,000 requests a month.
--
-- Keep the condition the same as claim_ingest_job (0018): a job that function
-- would claim but this doesn't see waits for the daily Vercel cron.
--
-- The secret stays in Vault (ingest_cron_secret); only its name is here.
-- To undo: schedule 'ingest-tick' again without the "where exists" part.
do $do$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron')
     and exists (select 1 from pg_extension where extname = 'pg_net') then
    -- Same name, so this replaces the existing job.
    perform cron.schedule('ingest-tick', '* * * * *', $job$
  select net.http_post(
    url := 'https://lorebook.joanathan.in/api/ingest/tick?background=1',
    headers := jsonb_build_object('Authorization',
      'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'ingest_cron_secret'))
  )
  where exists (
    select 1 from public.ingest_jobs q
    where (q.status = 'queued' and q.run_after <= now())
       or (q.status = 'running' and q.locked_at < now() - interval '10 minutes')
  );
$job$);
  end if;
end
$do$;
