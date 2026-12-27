begin;

-- An equal pair is a private room for one account. The existing unique pair
-- constraint keeps create calls idempotent and the direct-room rules forbid invites.
alter table private.chat_rooms drop constraint chat_rooms_check;
alter table private.chat_rooms add constraint chat_rooms_check
  check ((direct_a is null and direct_b is null) or
    (direct_a is not null and direct_b is not null and direct_a <= direct_b and title is null));

create function public.chat_create_self() returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := private.chat_user();
  target_room uuid;
begin
  insert into private.chat_rooms (direct_a, direct_b) values (actor, actor)
    on conflict (direct_a, direct_b) do nothing returning id into target_room;
  if not found then
    select id into strict target_room from private.chat_rooms
      where direct_a = actor and direct_b = actor for update;
    update private.chat_members set direct_hidden = false
      where room_id = target_room and user_id = actor and direct_hidden;
  else
    insert into private.chat_members (room_id, user_id) values (target_room, actor);
  end if;
  return target_room;
end;
$$;

revoke all on function public.chat_create_self() from public, anon, authenticated, service_role;
grant execute on function public.chat_create_self() to authenticated;

create or replace function public.chat_list() returns jsonb
language plpgsql security definer stable set search_path = '' as $$
declare
  actor uuid := private.chat_user();
begin
  return (
    select coalesce(jsonb_agg(
      jsonb_build_object(
        'id', r.id, 'kind', case
          when r.direct_a = r.direct_b then 'self'
          when r.direct_a is null then 'group' else 'direct'
        end,
        'title', r.title, 'created_at', r.created_at, 'muted', mine.muted,
        'history_version', mine.history_version, 'as_of', statement_timestamp(),
        'expiring_count', (
          select count(*) from private.chat_messages msg
          where msg.room_id = mine.room_id and msg.id > mine.visible_after_id
            and msg.expires_at > statement_timestamp()
            and msg.expires_at <= statement_timestamp() + interval '720 hours'
            and msg.sender_id not in (select private.chat_hidden_senders(actor))
        ),
        'next_expiry_at', (
          select msg.expires_at from private.chat_messages msg
          where msg.room_id = mine.room_id and msg.id > mine.visible_after_id
            and msg.expires_at > statement_timestamp()
            and msg.sender_id not in (select private.chat_hidden_senders(actor))
          order by msg.expires_at, msg.id limit 1
        ),
        'unread_count', private.chat_unread_count(mine), 'last_message', to_jsonb(latest),
        'members', (
          select jsonb_agg(jsonb_build_object(
            'id', m.user_id, 'nickname', p.nickname, 'profile_image_url', p.profile_image_url,
            -- Do not expose receipts from before the caller's visible history.
            'last_read_id', case when m.last_read_id <= mine.visible_after_id
              or private.chat_blocked(actor, m.user_id) then 0 else m.last_read_id end
          ) order by p.nickname, m.user_id)
          from private.chat_members m join public.public_profiles p on p.id = m.user_id
          where m.room_id = r.id
        )
      ) order by coalesce(latest.created_at, r.created_at) desc, latest.id desc nulls last, r.id
    ), '[]')
    from private.chat_members mine join private.chat_rooms r on r.id = mine.room_id
    left join lateral (
      select id, sender_id, left(body, 120) as body, created_at from private.chat_messages
      where room_id = r.id and id > mine.visible_after_id and expires_at > statement_timestamp()
        and sender_id not in (select private.chat_hidden_senders(actor))
      order by id desc limit 1
    ) latest on true
    where mine.user_id = actor and not mine.direct_hidden
      and (r.direct_a is null or not private.chat_blocked(r.direct_a, r.direct_b))
  );
end;
$$;

notify pgrst, 'reload schema';
commit;
