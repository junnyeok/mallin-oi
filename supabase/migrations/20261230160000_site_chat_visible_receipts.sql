begin;

-- Any member can see aggregate counts for the messages in their own history.
-- Apply block rules to both the viewer and the sender of each message.
create or replace function public.chat_receipt_counts(p_room_id uuid, p_message_ids bigint[])
returns jsonb language plpgsql security definer stable set search_path = '' as $$
declare
  actor uuid := private.chat_user();
  membership private.chat_members := private.chat_membership(p_room_id, actor);
begin
  if p_message_ids is null or cardinality(p_message_ids) > 150 or array_ndims(p_message_ids) > 1 then
    raise exception 'Invalid receipt page' using errcode = '22023';
  end if;

  return (
    with hidden_to_viewer as materialized (
      select private.chat_hidden_senders(actor) as user_id
    ), visible_messages as materialized (
      select msg.id, msg.sender_id
      from private.chat_messages msg
      where msg.room_id = p_room_id and msg.id = any(p_message_ids)
        and msg.id > membership.visible_after_id and msg.expires_at > statement_timestamp()
        and msg.sender_id not in (select user_id from hidden_to_viewer)
    ), recipients as materialized (
      select m.user_id, greatest(m.last_read_id, m.visible_after_id) as read_or_hidden_through
      from private.chat_members m
      where m.room_id = p_room_id and not m.direct_hidden
        and m.user_id not in (select user_id from hidden_to_viewer)
    )
    select coalesce(jsonb_object_agg(msg.id::text, (
      select count(*) from recipients
      where user_id <> msg.sender_id and msg.id > read_or_hidden_through
        and not private.chat_blocked(msg.sender_id, user_id)
    )), '{}'::jsonb)
    from visible_messages msg
  );
end;
$$;

revoke all on function public.chat_receipt_counts(uuid, bigint[])
from public, anon, authenticated, service_role;
grant execute on function public.chat_receipt_counts(uuid, bigint[]) to authenticated;

notify pgrst, 'reload schema';
commit;
