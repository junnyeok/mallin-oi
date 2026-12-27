begin;

-- Only the authenticated RPCs below may access conversation data. In particular
-- no room, membership or message table is exposed to PostgREST or Realtime.
create schema if not exists private;

create table private.chat_rooms (
  id uuid primary key default gen_random_uuid(),
  title text check (char_length(title) between 1 and 40),
  direct_a uuid references auth.users on delete cascade,
  direct_b uuid references auth.users on delete cascade,
  created_at timestamptz not null default clock_timestamp(),
  check ((direct_a is null and direct_b is null) or
         (direct_a is not null and direct_b is not null and direct_a < direct_b and title is null)),
  unique (direct_a, direct_b)
);

create table private.chat_members (
  room_id uuid references private.chat_rooms on delete cascade,
  user_id uuid references auth.users on delete cascade,
  visible_after_id bigint not null default 0 check (visible_after_id >= 0),
  history_version uuid not null default gen_random_uuid(),
  last_read_id bigint not null default 0 check (last_read_id >= 0),
  muted boolean not null default false,
  primary key (room_id, user_id)
);
create index chat_member_rooms on private.chat_members (user_id, room_id);

create table private.chat_messages (
  id bigint generated always as identity primary key,
  room_id uuid not null references private.chat_rooms on delete cascade,
  sender_id uuid not null references auth.users on delete cascade,
  body text not null check (char_length(body) between 1 and 2000 and body ~ '[^[:space:]]'),
  created_at timestamptz not null default clock_timestamp(),
  client_id uuid not null,
  unique (room_id, sender_id, client_id)
);
create index chat_room_history on private.chat_messages (room_id, id desc);
create index chat_sender_history on private.chat_messages (sender_id);

-- Preserve the original id on late retries after a purge. Never store a message
-- body, preview, or creation date here. Keys disappear with the room or sender.
create table private.chat_purged_keys (
  room_id uuid references private.chat_rooms on delete cascade,
  sender_id uuid references auth.users on delete cascade,
  client_id uuid,
  message_id bigint not null,
  primary key (room_id, sender_id, client_id)
);

alter table private.chat_rooms enable row level security;
alter table private.chat_members enable row level security;
alter table private.chat_messages enable row level security;
alter table private.chat_purged_keys enable row level security;
revoke all on private.chat_rooms, private.chat_members, private.chat_messages, private.chat_purged_keys
  from public, anon, authenticated, service_role;
revoke all on sequence private.chat_messages_id_seq from public, anon, authenticated, service_role;

alter table public.user_notifications drop constraint user_notifications_notification_type_check;
alter table public.user_notifications add constraint user_notifications_notification_type_check
  check (notification_type in (
    'post_comment', 'post_participant_comment', 'post_reaction_like', 'post_reaction_dislike',
    'store_new_item', 'admin_announcement', 'suggestion_new', 'suggestion_reply',
    'qna_new', 'qna_reply', 'chat_message'
  ));

create function private.chat_user() returns uuid
language plpgsql stable set search_path = '' as $$
declare
  actor uuid := auth.uid();
begin
  if actor is null then
    raise exception 'Sign-in required' using errcode = '42501';
  end if;
  perform public.require_account_mfa();
  return actor;
end;
$$;

create function private.chat_blocked(a uuid, b uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists (
    select from public.community_member_blocks
    where (member_id = a and blocked_id = b) or (member_id = b and blocked_id = a)
  )
$$;

-- Bulk history scans build this non-null id set once, including people who
-- have since left a group. Avoid a pair of block lookups for every old message.
create index if not exists chat_blocks_by_target on public.community_member_blocks (blocked_id, member_id);
create function private.chat_hidden_senders(actor uuid) returns setof uuid
language sql stable set search_path = '' as $$
  select blocked_id from public.community_member_blocks where member_id = actor
  union all
  select member_id from public.community_member_blocks where blocked_id = actor
$$;

-- Blocked direct rooms disappear for both users. In groups the other
-- participants can continue, but blocked pairs cannot see one another's messages.
create function private.chat_membership(p_room_id uuid, actor uuid)
returns private.chat_members language plpgsql stable set search_path = '' as $$
declare
  membership private.chat_members;
begin
  select m.* into membership
    from private.chat_members m join private.chat_rooms r on r.id = m.room_id
    where m.room_id = p_room_id and m.user_id = actor
      and (r.direct_a is null or not private.chat_blocked(r.direct_a, r.direct_b));
  if not found then
    raise exception 'Chat unavailable' using errcode = '42501';
  end if;
  return membership;
end;
$$;

-- Serialize sends and membership changes per room. A new member's history
-- boundary, the next message id and the notification recipients then agree.
create function private.chat_lock(p_room_id uuid, actor uuid) returns private.chat_rooms
language plpgsql set search_path = '' as $$
declare
  room private.chat_rooms;
begin
  select r.* into room from private.chat_rooms r
    join private.chat_members m on m.room_id = r.id
    where r.id = p_room_id and m.user_id = actor for update of r;
  if not found then
    raise exception 'Chat unavailable' using errcode = '42501';
  end if;
  perform private.chat_membership(p_room_id, actor);
  return room;
end;
$$;

create function private.chat_check_invite(current_ids uuid[], new_ids uuid[]) returns void
language plpgsql stable set search_path = '' as $$
declare
  together uuid[] := current_ids || new_ids;
begin
  if coalesce(cardinality(new_ids), 0) = 0 or array_ndims(new_ids) <> 1 or cardinality(together) > 30
     or (select count(*) from public.public_profiles where id = any(together)) <> cardinality(together)
     or exists (
       select from public.community_member_blocks
       where member_id = any(together) and blocked_id = any(together)
         and (member_id = any(new_ids) or blocked_id = any(new_ids))
     ) then
    raise exception 'Invalid chat participants' using errcode = '22023';
  end if;
end;
$$;

create function public.chat_people(p_query text default '') returns jsonb
language plpgsql security definer stable set search_path = '' as $$
declare
  actor uuid := private.chat_user();
begin
  return (
    select coalesce(jsonb_agg(to_jsonb(profile) order by profile.nickname, profile.id), '[]')
    from (
      select p.id, p.nickname, p.profile_image_url from public.public_profiles p
      where p.id <> actor and p.id not in (select private.chat_hidden_senders(actor))
        and strpos(lower(p.nickname), lower(btrim(coalesce(p_query, '')))) > 0
      order by p.nickname, p.id limit 50
    ) profile
  );
end;
$$;

create function public.chat_create(p_member_ids uuid[], p_title text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := private.chat_user();
  room_id uuid;
  other uuid;
begin
  perform private.chat_check_invite(array[actor], p_member_ids);
  if cardinality(p_member_ids) = 1 then
    other := p_member_ids[array_lower(p_member_ids, 1)];
    insert into private.chat_rooms (direct_a, direct_b)
      values (least(actor, other), greatest(actor, other))
      on conflict (direct_a, direct_b) do nothing returning id into room_id;
    if not found then
      return (select r.id from private.chat_rooms r
              where r.direct_a = least(actor, other) and r.direct_b = greatest(actor, other));
    end if;
  else
    insert into private.chat_rooms (title) values (nullif(btrim(p_title), ''))
      returning id into room_id;
  end if;
  insert into private.chat_members (room_id, user_id)
    select room_id, member_id from unnest(array[actor] || p_member_ids) member_id;
  return room_id;
end;
$$;

create function public.chat_invite(p_room_id uuid, p_member_ids uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := private.chat_user();
  room private.chat_rooms := private.chat_lock(p_room_id, actor);
  cutoff bigint;
begin
  if room.direct_a is not null then
    raise exception 'Direct chats cannot be expanded' using errcode = '22023';
  end if;
  perform private.chat_check_invite(
    array(select user_id from private.chat_members where room_id = p_room_id), p_member_ids
  );
  select coalesce(max(id), 0) into cutoff from private.chat_messages where room_id = p_room_id;
  insert into private.chat_members (room_id, user_id, visible_after_id)
    select p_room_id, member_id, cutoff from unnest(p_member_ids) member_id;
end;
$$;

-- Called only while holding the room lock. A block, a mute or a read receipt
-- never permits deletion. Even a temporarily blocked participant retains access
-- on unblocking unless that member has also cleared the history or left.
create function private.chat_purge(p_room_id uuid) returns void
language plpgsql set search_path = '' as $$
declare
  cutoff bigint;
begin
  select min(visible_after_id) into cutoff from private.chat_members where room_id = p_room_id;
  if cutoff is null then
    delete from private.chat_rooms where id = p_room_id;
  elsif cutoff > 0 then
    with removed as (
      delete from private.chat_messages where room_id = p_room_id and id <= cutoff
        returning room_id, sender_id, client_id, id
    )
    insert into private.chat_purged_keys (room_id, sender_id, client_id, message_id)
      select room_id, sender_id, client_id, id from removed;
  end if;
end;
$$;

create function public.chat_leave(p_room_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := private.chat_user();
  room private.chat_rooms := private.chat_lock(p_room_id, actor);
begin
  if room.direct_a is not null then
    raise exception 'Only group chats can be left' using errcode = '22023';
  end if;
  delete from private.chat_members where room_id = p_room_id and user_id = actor;
  delete from public.user_notifications
    where recipient_user_id = actor and notification_type = 'chat_message'
      and action_url = '/chat.html?room=' || p_room_id;
  perform private.chat_purge(p_room_id);
end;
$$;

create function public.chat_mute(p_room_id uuid, p_muted boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := private.chat_user();
begin
  perform private.chat_lock(p_room_id, actor);
  update private.chat_members set muted = p_muted where room_id = p_room_id and user_id = actor;
end;
$$;

create function public.chat_send(p_room_id uuid, p_body text, p_client_id uuid) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := private.chat_user();
  message_id bigint;
begin
  perform private.chat_lock(p_room_id, actor);
  select k.message_id into message_id from private.chat_purged_keys k
    where k.room_id = p_room_id and k.sender_id = actor and k.client_id = p_client_id;
  if found then return message_id; end if;
  insert into private.chat_messages (room_id, sender_id, body, client_id)
    values (p_room_id, actor, btrim(p_body), p_client_id)
    on conflict (room_id, sender_id, client_id) do nothing returning id into message_id;
  if not found then
    return (select id from private.chat_messages
      where room_id = p_room_id and sender_id = actor and client_id = p_client_id);
  end if;

  -- Existing notifications feed both the in-app bell and native push. Keep
  -- conversation names, member identities and message bodies off the lock screen.
  insert into public.user_notifications
    (recipient_user_id, actor_user_id, notification_type, title, message, action_url, metadata)
    select m.user_id, actor, 'chat_message', '새 메시지가 도착했어.', '채팅에서 확인해줘.',
      '/chat.html?room=' || p_room_id, jsonb_build_object('chat_message_id', message_id)
    from private.chat_members m
    where m.room_id = p_room_id and m.user_id <> actor and not m.muted
      and not private.chat_blocked(actor, m.user_id);
  return message_id;
end;
$$;

create function public.chat_read(p_room_id uuid, p_message_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := private.chat_user();
begin
  perform private.chat_lock(p_room_id, actor);
  update private.chat_members m set last_read_id = greatest(last_read_id, p_message_id)
    where room_id = p_room_id and user_id = actor and exists (
      select from private.chat_messages msg
      where msg.id = p_message_id and msg.room_id = p_room_id and msg.id > m.visible_after_id
        and not private.chat_blocked(msg.sender_id, actor)
    );
  if not found then
    raise exception 'Message unavailable' using errcode = '42501';
  end if;

  update public.user_notifications set is_read = true, read_at = now()
    where recipient_user_id = actor and not is_read and notification_type = 'chat_message'
      and action_url = '/chat.html?room=' || p_room_id
      and metadata->'chat_message_id' <= to_jsonb(p_message_id);
end;
$$;

create function public.chat_messages(p_room_id uuid, p_before_id bigint default null) returns jsonb
language plpgsql security definer stable set search_path = '' as $$
declare
  actor uuid := private.chat_user();
  membership private.chat_members := private.chat_membership(p_room_id, actor);
begin
  return (
    select coalesce(jsonb_agg(to_jsonb(msg) order by msg.id), '[]') from (
      select id, sender_id, body, created_at from private.chat_messages
      where room_id = p_room_id and id > membership.visible_after_id
        and (p_before_id is null or id < p_before_id)
        and sender_id not in (select private.chat_hidden_senders(actor))
      order by id desc limit 50
    ) msg
  );
end;
$$;

create function public.chat_messages_after(p_room_id uuid, p_after_id bigint) returns jsonb
language plpgsql security definer stable set search_path = '' as $$
declare
  actor uuid := private.chat_user();
  membership private.chat_members := private.chat_membership(p_room_id, actor);
begin
  return (
    select coalesce(jsonb_agg(to_jsonb(msg) order by msg.id), '[]') from (
      select id, sender_id, body, created_at from private.chat_messages
      where room_id = p_room_id and id > greatest(membership.visible_after_id, p_after_id)
        and sender_id not in (select private.chat_hidden_senders(actor))
      order by id limit 50
    ) msg
  );
end;
$$;

-- An explicit, on-demand preview. Bytes count UTF-8 message bodies visible to
-- this member, not database disk space or the size of another member's inbox.
create function public.chat_storage(p_room_id uuid) returns jsonb
language plpgsql security definer stable set search_path = '' as $$
declare
  actor uuid := private.chat_user();
  membership private.chat_members := private.chat_membership(p_room_id, actor);
  older_than timestamptz := statement_timestamp() - interval '90 days';
begin
  return (
    select jsonb_build_object(
      'message_count', count(*),
      'body_bytes', coalesce(sum(octet_length(body)), 0),
      'older_90_count', count(*) filter (where created_at < older_than),
      'older_90_bytes', coalesce(sum(octet_length(body)) filter (where created_at < older_than), 0),
      -- Freeze the exact preview even if a message passes the 90-day mark
      -- while the confirmation dialog is open.
      'older_90_through_id', coalesce(max(id) filter (where created_at < older_than), 0),
      'through_id', coalesce(max(id), 0)
    )
    from private.chat_messages
    where room_id = p_room_id and id > membership.visible_after_id
      and sender_id not in (select private.chat_hidden_senders(actor))
  );
end;
$$;

create function public.chat_clear(p_room_id uuid, p_through_id bigint, p_days integer) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := private.chat_user();
  previous_cutoff bigint;
  cutoff bigint;
  cleared bigint;
  older_than timestamptz := statement_timestamp() - interval '90 days';
begin
  perform private.chat_lock(p_room_id, actor);
  if p_days is null or p_days not in (0, 90) or p_through_id is null or p_through_id < 0 then
    raise exception 'Invalid chat cleanup' using errcode = '22023';
  end if;
  select visible_after_id into previous_cutoff from private.chat_members
    where room_id = p_room_id and user_id = actor;
  if p_through_id = 0 or p_through_id = previous_cutoff then return 0; end if;

  -- Require an actual visible cursor. A future id must never hide new arrivals.
  if not exists (
    select from private.chat_messages
    where room_id = p_room_id and id = p_through_id and id > previous_cutoff
      and sender_id not in (select private.chat_hidden_senders(actor))
  ) then
    raise exception 'Message unavailable' using errcode = '42501';
  end if;
  select count(*), max(id) into cleared, cutoff from private.chat_messages
    where room_id = p_room_id and id > previous_cutoff and id <= p_through_id
      and (p_days = 0 or created_at < older_than)
      and sender_id not in (select private.chat_hidden_senders(actor));
  if cleared = 0 then return 0; end if;

  -- Sends are serialized and server-timestamped. Fail closed on an out-of-order
  -- import or clock correction rather than deleting a more recent message.
  if p_days = 90 and exists (
    select from private.chat_messages where room_id = p_room_id
      and id > previous_cutoff and id <= cutoff and created_at >= older_than
  ) then
    raise exception 'Inconsistent chat timestamps' using errcode = '22023';
  end if;
  update private.chat_members set visible_after_id = cutoff, history_version = gen_random_uuid()
    where room_id = p_room_id and user_id = actor;
  delete from public.user_notifications
    where recipient_user_id = actor and notification_type = 'chat_message'
      and action_url = '/chat.html?room=' || p_room_id
      and metadata->'chat_message_id' <= to_jsonb(cutoff);
  perform private.chat_purge(p_room_id);
  return cleared;
end;
$$;

create function private.chat_unread_count(membership private.chat_members) returns bigint
language sql stable set search_path = '' as $$
  select count(*) from private.chat_messages msg
  where msg.room_id = membership.room_id
    and msg.id > greatest(membership.last_read_id, membership.visible_after_id)
    and msg.sender_id <> membership.user_id
    and msg.sender_id not in (select private.chat_hidden_senders(membership.user_id))
$$;

create function public.chat_unread() returns bigint
language plpgsql security definer stable set search_path = '' as $$
declare
  actor uuid := private.chat_user();
begin
  return (
    select coalesce(sum(private.chat_unread_count(m)), 0)::bigint
      from private.chat_members m join private.chat_rooms r on r.id = m.room_id
      where m.user_id = actor
        and (r.direct_a is null or not private.chat_blocked(r.direct_a, r.direct_b))
  );
end;
$$;

create function public.chat_list() returns jsonb
language plpgsql security definer stable set search_path = '' as $$
declare
  actor uuid := private.chat_user();
begin
  return (
    select coalesce(jsonb_agg(
      jsonb_build_object(
        'id', r.id, 'kind', case when r.direct_a is null then 'group' else 'direct' end,
        'title', r.title, 'created_at', r.created_at, 'muted', mine.muted,
        'history_version', mine.history_version,
        'unread_count', private.chat_unread_count(mine), 'last_message', to_jsonb(latest),
        'members', (
          select jsonb_agg(jsonb_build_object(
            'id', m.user_id, 'nickname', p.nickname, 'profile_image_url', p.profile_image_url,
            -- A join cutoff is not a read receipt. Never expose receipts from
            -- before the requesting member joined, even on an empty timeline.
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
      where room_id = r.id and id > mine.visible_after_id
        and sender_id not in (select private.chat_hidden_senders(actor))
      order by id desc limit 1
    ) latest on true
    where mine.user_id = actor
      and (r.direct_a is null or not private.chat_blocked(r.direct_a, r.direct_b))
  );
end;
$$;

revoke all on function
  private.chat_user(), private.chat_blocked(uuid, uuid), private.chat_membership(uuid, uuid),
  private.chat_lock(uuid, uuid), private.chat_check_invite(uuid[], uuid[]),
  private.chat_unread_count(private.chat_members), private.chat_purge(uuid), private.chat_hidden_senders(uuid)
from public, anon, authenticated, service_role;

revoke all on function
  public.chat_people(text), public.chat_create(uuid[], text), public.chat_invite(uuid, uuid[]),
  public.chat_leave(uuid), public.chat_mute(uuid, boolean), public.chat_send(uuid, text, uuid),
  public.chat_storage(uuid), public.chat_clear(uuid, bigint, integer), public.chat_messages_after(uuid, bigint),
  public.chat_read(uuid, bigint), public.chat_messages(uuid, bigint), public.chat_unread(), public.chat_list()
from public, anon, authenticated, service_role;
grant execute on function
  public.chat_people(text), public.chat_create(uuid[], text), public.chat_invite(uuid, uuid[]),
  public.chat_leave(uuid), public.chat_mute(uuid, boolean), public.chat_send(uuid, text, uuid),
  public.chat_storage(uuid), public.chat_clear(uuid, bigint, integer), public.chat_messages_after(uuid, bigint),
  public.chat_read(uuid, bigint), public.chat_messages(uuid, bigint), public.chat_unread(), public.chat_list()
to authenticated;

notify pgrst, 'reload schema';
commit;
