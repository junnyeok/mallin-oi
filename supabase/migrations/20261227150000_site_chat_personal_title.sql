begin;
set local lock_timeout = '3s';

-- A member's name for a room never changes the shared title or another member's inbox.
alter table private.chat_members add column personal_title text
  check (char_length(personal_title) between 1 and 40);

create function public.chat_set_title(p_room_id uuid, p_title text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := private.chat_user();
  new_title text := nullif(btrim(p_title), '');
begin
  perform private.chat_lock(p_room_id, actor);
  if char_length(new_title) > 40 or new_title ~ '[[:cntrl:]]' then
    raise exception 'Invalid chat title' using errcode = '22023';
  end if;
  update private.chat_members set personal_title = new_title
    where room_id = p_room_id and user_id = actor;
end;
$$;
revoke all on function public.chat_set_title(uuid, text) from public, anon;
grant execute on function public.chat_set_title(uuid, text) to authenticated;

-- Leaving a direct/self room keeps the visibility cutoff but clears the personal title.
create or replace function public.chat_leave(p_room_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := private.chat_user();
  room private.chat_rooms := private.chat_lock(p_room_id, actor);
begin
  if room.direct_a is null then
    delete from private.chat_members where room_id = p_room_id and user_id = actor;
  else
    update private.chat_members
      set direct_hidden = true, personal_title = null,
        visible_after_id = greatest(visible_after_id, (
          select max(id) from private.chat_messages where room_id = p_room_id
        )),
        history_version = gen_random_uuid()
      where room_id = p_room_id and user_id = actor;
  end if;
  delete from public.user_notifications
    where recipient_user_id = actor and notification_type = 'chat_message'
      and action_url = '/chat.html?room=' || p_room_id;
  perform private.chat_purge(p_room_id);
end;
$$;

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
        'title', r.title, 'personal_title', mine.personal_title, 'created_at', r.created_at, 'muted', mine.muted,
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
      ) order by latest.created_at desc nulls last, latest.id desc nulls last, r.created_at desc, r.id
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
