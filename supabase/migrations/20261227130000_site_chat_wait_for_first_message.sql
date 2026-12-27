begin;

-- Keep existing rooms visible. Once a room has been used, it stays open to
-- new invitees even after retention has removed all of its messages.
alter table private.chat_rooms add column has_sent_message boolean not null default true;
alter table private.chat_rooms alter column has_sent_message set default false;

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
      -- The other participant can independently start the same conversation.
      update private.chat_members set direct_hidden = false
        where room_id = target_room and user_id = actor and direct_hidden;
      return target_room;
    end if;
  else
    insert into private.chat_rooms (title) values (nullif(btrim(p_title), ''))
      returning id into target_room;
  end if;
  insert into private.chat_members (room_id, user_id, direct_hidden)
    select target_room, member_id, member_id <> actor
    from unnest(array[actor] || p_member_ids) member_id;
  return target_room;
end;
$$;

create or replace function public.chat_invite(p_room_id uuid, p_member_ids uuid[]) returns void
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
  insert into private.chat_members (room_id, user_id, visible_after_id, direct_hidden)
    select p_room_id, member_id, cutoff, not room.has_sent_message from unnest(p_member_ids) member_id;
end;
$$;

-- All message types insert here inside the send transaction. A failed or
-- duplicate send leaves the room and inboxes as they were.
create or replace function private.chat_reopen_direct_on_message() returns trigger
language plpgsql set search_path = '' as $$
begin
  update private.chat_rooms set has_sent_message = true
    where id = new.room_id and not has_sent_message;
  update private.chat_members m set direct_hidden = false
    where m.room_id = new.room_id and m.user_id <> new.sender_id and m.direct_hidden
      and not private.chat_blocked(new.sender_id, m.user_id);
  return null;
end;
$$;

create or replace function public.chat_unread() returns bigint
language plpgsql security definer stable set search_path = '' as $$
declare
  actor uuid := private.chat_user();
begin
  return (
    select coalesce(sum(private.chat_unread_count(m)), 0)::bigint
      from private.chat_members m join private.chat_rooms r on r.id = m.room_id
      where m.user_id = actor and not m.direct_hidden
        and (r.direct_a is null or not private.chat_blocked(r.direct_a, r.direct_b))
  );
end;
$$;

-- If a group is abandoned before anyone sends a message, its remaining
-- hidden invitees have no room to return to once the last visible member leaves.
create or replace function private.chat_remove_empty_room() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from private.chat_rooms r where r.id = old.room_id
    and not exists (
      select from private.chat_members m where m.room_id = r.id
        and (r.direct_a is not null or r.has_sent_message or not m.direct_hidden)
    );
  return null;
end;
$$;

notify pgrst, 'reload schema';
commit;
