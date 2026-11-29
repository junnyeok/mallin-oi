-- Supabase Vault: mallinoi_site_push_worker_url, mallinoi_site_push_worker_secret.
-- URL points to the project's deployed mallinoi-site-push Edge Function. The
-- secret must match MALLINOI_SITE_PUSH_WORKER_SECRET on that function.
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

select cron.schedule(
  'mallinoi-site-push-worker',
  '* * * * *',
  $cron$
  select net.http_post(
    url := endpoint.decrypted_secret,
    body := '{}'::jsonb,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-mallinoi-push-secret', credential.decrypted_secret
    ),
    timeout_milliseconds := 60000
  )
  from vault.decrypted_secrets as endpoint
  cross join vault.decrypted_secrets as credential
  where endpoint.name = 'mallinoi_site_push_worker_url'
    and endpoint.decrypted_secret ~ '^https://[a-z0-9]+\.supabase\.co/functions/v1/mallinoi-site-push$'
    and credential.name = 'mallinoi_site_push_worker_secret'
    and length(credential.decrypted_secret) >= 32;
  $cron$
);
