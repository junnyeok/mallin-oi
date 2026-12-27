begin;

-- Keep the installed bell feed and its existing display rules. Apply the
-- exclusion before both the count and the page are calculated.
do $notification_list$
declare
  listing constant regprocedure := 'public.get_my_notifications_current(integer,integer,boolean)'::regprocedure;
  unread_filter constant text := '(not v_unread_only or n.is_read = false)';
  general_filter constant text := 'n.notification_type <> ''chat_message'' and ' || unread_filter;
  definition text := pg_catalog.pg_get_functiondef(listing);
begin
  if length(definition) - length(replace(definition, unread_filter, '')) <> 2 * length(unread_filter) then
    raise exception 'GENERAL_NOTIFICATION_LIST_FILTER_CHANGED';
  end if;
  execute replace(definition, unread_filter, general_filter);
end;
$notification_list$;

create index user_notifications_general_retention_idx
  on public.user_notifications (recipient_user_id, is_read, created_at desc, id desc)
  where notification_type <> 'chat_message';

-- Keep unread general alerts first, then the newest read alerts within the
-- remaining slots. More than 100 unread alerts may exceed the target.
create function private.general_notification_maintenance() returns bigint
language plpgsql set search_path = '' as $$
declare
  removed bigint;
begin
  if not pg_try_advisory_xact_lock(hashtextextended('mallinoi:general-notification-maintenance', 0)) then
    return 0;
  end if;

  with ranked as (
    select id, is_read,
      row_number() over (
        partition by recipient_user_id
        order by is_read, created_at desc, id desc
      ) as retention_position
    from public.user_notifications
    where notification_type <> 'chat_message'
  )
  delete from public.user_notifications n
  using ranked r
  where n.id = r.id and r.is_read and r.retention_position > 100
    and n.notification_type <> 'chat_message' and n.is_read;

  get diagnostics removed = row_count;
  return removed;
end;
$$;

revoke all on function private.general_notification_maintenance()
from public, anon, authenticated, service_role;

-- Run daily at 04:10 Korea time, separately from chat retention at 04:00.
do $maintenance$
begin
  if exists (select from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('mallinoi-general-notification-maintenance',
      case when current_setting('cron.timezone', true) = 'Asia/Seoul'
           then '10 4 * * *' else '10 19 * * *' end,
      'select private.general_notification_maintenance()');
  end if;
end;
$maintenance$;

notify pgrst, 'reload schema';
commit;
