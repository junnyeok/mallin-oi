begin;

-- Only the sender receives a count. Histories hidden by joining or clearing,
-- accounts that left the room, and blocked pairs cannot see those messages.
create function public.chat_receipt_counts(p_room_id uuid, p_message_ids bigint[])
returns jsonb language plpgsql security definer stable set search_path = '' as $$
declare
  actor uuid := private.chat_user();
  membership private.chat_members := private.chat_membership(p_room_id, actor);
begin
  if p_message_ids is null or cardinality(p_message_ids) > 150 or array_ndims(p_message_ids) > 1 then
    raise exception 'Invalid receipt page' using errcode = '22023';
  end if;

  return (
    with recipients as materialized (
      select greatest(m.last_read_id, m.visible_after_id) as read_or_hidden_through
      from private.chat_members m
      where m.room_id = p_room_id and m.user_id <> actor
        and m.user_id not in (select private.chat_hidden_senders(actor))
    )
    select coalesce(jsonb_object_agg(msg.id::text, (
      select count(*) from recipients
      where msg.id > read_or_hidden_through
    )), '{}'::jsonb)
    from private.chat_messages msg
    where msg.room_id = p_room_id and msg.sender_id = actor and msg.id = any(p_message_ids)
      and msg.id > membership.visible_after_id and msg.expires_at > statement_timestamp()
  );
end;
$$;

revoke all on function public.chat_receipt_counts(uuid, bigint[])
from public, anon, authenticated, service_role;
grant execute on function public.chat_receipt_counts(uuid, bigint[]) to authenticated;

notify pgrst, 'reload schema';
commit;
