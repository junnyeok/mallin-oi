begin;

-- The scheduler keeps only this function name, never the worker credential.
create function private.request_chat_media_cleanup() returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  credential text;
begin
  select decrypted_secret into strict credential from vault.decrypted_secrets
    where name = 'mallinoi_chat_cleanup';
  return net.http_post(
    url := 'https://tfztkeihdqkfzwpilyky.supabase.co/functions/v1/community-media',
    body := jsonb_build_object('action', 'cleanup'),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-media-cleanup', credential),
    timeout_milliseconds := 55000
  );
end;
$$;
revoke all on function private.request_chat_media_cleanup() from public, anon, authenticated, service_role;

do $$
begin
  if exists (select from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('mallinoi-chat-file-cleanup', '*/15 * * * *',
      'select private.request_chat_media_cleanup()');
  end if;
end;
$$;

notify pgrst, 'reload schema';
commit;
