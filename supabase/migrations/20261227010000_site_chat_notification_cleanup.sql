begin;

-- Leave every new alert in place for the bell, Realtime and native push.
-- Once read, only the most recent alert for each recipient/room is useful.
create index user_notifications_read_chat_room_idx
  on public.user_notifications (recipient_user_id, action_url, id desc)
  where notification_type = 'chat_message' and is_read;

create function private.compact_read_chat_notifications()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  room record;
  locked_recipient uuid;
begin
  -- One pass per affected room, even for the bell's "read all" operation.
  for room in
    select distinct n.recipient_user_id, n.action_url
    from updated_alerts n join previous_alerts p using (id, recipient_user_id, notification_type, action_url)
    where n.notification_type = 'chat_message' and n.is_read and not p.is_read
      and n.action_url ~ '^/chat[.]html[?]room=[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    order by n.recipient_user_id, n.action_url
  loop
    -- Parallel reads on two devices can mark different alerts in the same room.
    if locked_recipient is distinct from room.recipient_user_id then
      locked_recipient := room.recipient_user_id;
      perform pg_advisory_xact_lock(hashtextextended('chat:alerts:' || locked_recipient::text, 0));
    end if;
    delete from public.user_notifications n
      where n.notification_type = 'chat_message' and n.is_read
        and n.recipient_user_id = room.recipient_user_id and n.action_url = room.action_url
        and n.id < (
          select max(id) from public.user_notifications
          where notification_type = 'chat_message' and is_read
            and recipient_user_id = room.recipient_user_id and action_url = room.action_url
        );
  end loop;
  return null;
end;
$$;
revoke all on function private.compact_read_chat_notifications() from public, anon, authenticated, service_role;

create trigger compact_read_chat_notifications
  after update on public.user_notifications
  referencing old table as previous_alerts new table as updated_alerts
  for each statement execute function private.compact_read_chat_notifications();

-- Existing read history from before this migration, if any.
delete from public.user_notifications n
where n.notification_type = 'chat_message' and n.is_read
  and n.action_url ~ '^/chat[.]html[?]room=[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
  and exists (
    select from public.user_notifications newer
    where newer.notification_type = 'chat_message' and newer.is_read
      and newer.recipient_user_id = n.recipient_user_id and newer.action_url = n.action_url
      and newer.id > n.id
  );

commit;
