begin;

-- A direct chat has one room per pair. Hide it for a departing member while
-- retaining their cutoff and keeping the other person's history available.
alter table private.chat_members add column direct_hidden boolean not null default false;

create or replace function private.chat_membership(p_room_id uuid, actor uuid)
returns private.chat_members language plpgsql stable set search_path = '' as $$
declare
  membership private.chat_members;
begin
  select m.* into membership
    from private.chat_members m join private.chat_rooms r on r.id = m.room_id
    where m.room_id = p_room_id and m.user_id = actor and not m.direct_hidden
      and (r.direct_a is null or not private.chat_blocked(r.direct_a, r.direct_b));
  if not found then
    raise exception 'Chat unavailable' using errcode = '42501';
  end if;
  return membership;
end;
$$;

create or replace function public.chat_create(p_member_ids uuid[], p_title text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := private.chat_user();
  target_room uuid;
  other uuid;
begin
  perform private.chat_check_invite(array[actor], p_member_ids);
  if cardinality(p_member_ids) = 1 then
    other := p_member_ids[array_lower(p_member_ids, 1)];
    insert into private.chat_rooms (direct_a, direct_b)
      values (least(actor, other), greatest(actor, other))
      on conflict (direct_a, direct_b) do nothing returning id into target_room;
    if not found then
      select r.id into strict target_room from private.chat_rooms r
        where r.direct_a = least(actor, other) and r.direct_b = greatest(actor, other)
        for update;
      update private.chat_members set direct_hidden = false
        where room_id = target_room and user_id = actor and direct_hidden;
      return target_room;
    end if;
  else
    insert into private.chat_rooms (title) values (nullif(btrim(p_title), ''))
      returning id into target_room;
  end if;
  insert into private.chat_members (room_id, user_id)
    select target_room, member_id from unnest(array[actor] || p_member_ids) member_id;
  return target_room;
end;
$$;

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
      set direct_hidden = true,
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

-- Only a successful new insert brings the room back for its recipient. This
-- includes media messages and excludes retries that return an existing id.
create function private.chat_reopen_direct_on_message() returns trigger
language plpgsql set search_path = '' as $$
begin
  update private.chat_members set direct_hidden = false
    where room_id = new.room_id and user_id <> new.sender_id and direct_hidden;
  return null;
end;
$$;
revoke all on function private.chat_reopen_direct_on_message() from public, anon, authenticated, service_role;
create trigger chat_reopen_direct_on_message after insert on private.chat_messages
  for each row execute function private.chat_reopen_direct_on_message();

create or replace function public.chat_list() returns jsonb
language plpgsql security definer stable set search_path = '' as $$
declare
  actor uuid := private.chat_user();
begin
  return (
    select coalesce(jsonb_agg(
      jsonb_build_object(
        'id', r.id, 'kind', case when r.direct_a is null then 'group' else 'direct' end,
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
