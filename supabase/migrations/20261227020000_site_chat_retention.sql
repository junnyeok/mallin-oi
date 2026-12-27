begin;

-- 04:00 Korea time, on the first daily run at or after the anniversary.
-- Adding a calendar year in Seoul keeps Feb 29 -> Feb 28 and avoids session TZ drift.
create function private.chat_expiry_at(sent_at timestamptz) returns timestamptz
language sql immutable strict parallel safe set search_path = '' as $$
  select (anniversary::date + case when anniversary::time > time '04:00' then 1 else 0 end
          + time '04:00') at time zone 'Asia/Seoul'
  from (select (sent_at at time zone 'Asia/Seoul') + interval '1 year' as anniversary) a
$$;

alter table private.chat_messages add column expires_at timestamptz
  generated always as (private.chat_expiry_at(created_at)) stored;
create index chat_expiry on private.chat_messages (expires_at, room_id);
create index chat_room_expiry on private.chat_messages (room_id, expires_at, id) include (sender_id);

alter table private.chat_purged_keys add column purged_at timestamptz not null default statement_timestamp();
create index chat_key_expiry on private.chat_purged_keys (purged_at);

-- Read alerts now live for seven days, including multiple alerts from one room.
drop trigger if exists compact_read_chat_notifications on public.user_notifications;
drop function if exists private.compact_read_chat_notifications();
drop index if exists public.user_notifications_read_chat_room_idx;
create index chat_alert_expiry on public.user_notifications (is_read, created_at)
  where notification_type = 'chat_message';
create index chat_alert_read_expiry on public.user_notifications (coalesce(read_at, created_at))
  where notification_type = 'chat_message' and is_read;

-- The shared bell sends a device timestamp. Never let a client clock choose
-- chat retention. chat_read already sets the timestamp server-side.
create function private.chat_alert_clock() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user = 'authenticated' then
    new.created_at := old.created_at;
    new.read_at := case
      when not new.is_read then null
      when old.is_read then old.read_at
      else statement_timestamp()
    end;
  end if;
  return new;
end;
$$;
create trigger chat_alert_clock before update on public.user_notifications
  for each row when (old.notification_type = 'chat_message') execute function private.chat_alert_clock();

-- chat_leave calls chat_purge, but account deletion can also remove the last
-- member via FK cascade. A room with members and no messages is still a room.
create function private.chat_remove_empty_room() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from private.chat_rooms r where r.id = old.room_id
    and not exists (select from private.chat_members where room_id = old.room_id);
  return null;
end;
$$;
create trigger chat_remove_empty_room after delete on private.chat_members
  for each row execute function private.chat_remove_empty_room();

-- These endpoints also exclude expired rows before physical cleanup so the
-- retention boundary holds while the scheduled task is delayed or offline.
create or replace function public.chat_storage(p_room_id uuid) returns jsonb
language plpgsql security definer stable set search_path = '' as $$
declare
  actor uuid := private.chat_user();
  membership private.chat_members := private.chat_membership(p_room_id, actor);
  as_of timestamptz := statement_timestamp();
  older_than timestamptz := as_of - interval '90 days';
begin
  return (
    with months as (
      select date_trunc('month', m.created_at at time zone 'Asia/Seoul') as period,
        count(*) as messages, sum(octet_length(m.body)) as bytes,
        count(*) filter (where m.created_at < older_than) as old_count,
        sum(octet_length(m.body)) filter (where m.created_at < older_than) as old_bytes,
        max(m.id) filter (where m.created_at < older_than) as old_cursor,
        max(m.id) as cursor_id,
        count(*) filter (where m.expires_at <= as_of + interval '720 hours') as expiring,
        sum(octet_length(m.body)) filter (where m.expires_at <= as_of + interval '720 hours') as expiring_bytes,
        min(m.expires_at) as next_expiry,
        count(a.message_id) as attachments, coalesce(sum(a.size_bytes),0) as attachment_bytes,
        min(a.expires_at) as attachment_expiry
      from private.chat_messages m
      left join private.chat_attachments a on a.message_id = m.id and a.expires_at > as_of
      where m.room_id = p_room_id and m.id > membership.visible_after_id and m.expires_at > as_of
        and m.sender_id not in (select private.chat_hidden_senders(actor))
      group by 1
    )
    select jsonb_build_object(
      'message_count', coalesce(sum(messages),0), 'body_bytes', coalesce(sum(bytes),0),
      'older_90_count', coalesce(sum(old_count),0), 'older_90_bytes', coalesce(sum(old_bytes),0),
      'older_90_through_id', coalesce(max(old_cursor),0), 'through_id', coalesce(max(cursor_id),0),
      'expiring_count', coalesce(sum(expiring),0), 'expiring_bytes', coalesce(sum(expiring_bytes),0),
      'next_expiry_at', min(next_expiry),
      'attachment_count', coalesce(sum(attachments),0),
      'attachment_bytes', coalesce(sum(attachment_bytes),0),
      'earliest_attachment_expiry', min(attachment_expiry),
      'monthly', coalesce(jsonb_agg(jsonb_build_object(
        'month', to_char(period, 'YYYY-MM'), 'message_count', messages, 'body_bytes', bytes,
        'attachment_bytes', attachment_bytes
      ) order by period desc),'[]')
    ) from months
  );
end;
$$;

create or replace function public.chat_messages(p_room_id uuid, p_before_id bigint default null) returns jsonb
language plpgsql security definer stable set search_path = '' as $$
declare
  actor uuid := private.chat_user();
  membership private.chat_members := private.chat_membership(p_room_id, actor);
begin
  return (
    select coalesce(jsonb_agg(to_jsonb(msg) order by msg.id), '[]') from (
      select id, sender_id, body, created_at, has_attachment, expires_at from private.chat_messages
      where room_id = p_room_id and expires_at > statement_timestamp()
        and id > membership.visible_after_id
        and (p_before_id is null or id < p_before_id)
        and sender_id not in (select private.chat_hidden_senders(actor))
      order by id desc limit 50
    ) msg
  );
end;
$$;

create or replace function public.chat_messages_after(p_room_id uuid, p_after_id bigint) returns jsonb
language plpgsql security definer stable set search_path = '' as $$
declare
  actor uuid := private.chat_user();
  membership private.chat_members := private.chat_membership(p_room_id, actor);
begin
  return (
    select coalesce(jsonb_agg(to_jsonb(msg) order by msg.id), '[]') from (
      select id, sender_id, body, created_at, has_attachment, expires_at from private.chat_messages
      where room_id = p_room_id and expires_at > statement_timestamp()
        and id > greatest(membership.visible_after_id, p_after_id)
        and sender_id not in (select private.chat_hidden_senders(actor))
      order by id limit 50
    ) msg
  );
end;
$$;

-- Apply the same boundary to cursors, so a stale client cannot confirm
-- the existence of expired messages or count them in a manual clear.
create or replace function public.chat_read(p_room_id uuid, p_message_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := private.chat_user();
begin
  perform private.chat_lock(p_room_id, actor);
  update private.chat_members m set last_read_id = greatest(last_read_id, p_message_id)
    where room_id = p_room_id and user_id = actor and exists (
      select from private.chat_messages msg
      where msg.id = p_message_id and msg.room_id = p_room_id and msg.id > m.visible_after_id
        and msg.expires_at > statement_timestamp()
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

create or replace function public.chat_clear(p_room_id uuid, p_through_id bigint, p_days integer) returns bigint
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
      and expires_at > statement_timestamp()
      and sender_id not in (select private.chat_hidden_senders(actor))
  ) then
    raise exception 'Message unavailable' using errcode = '42501';
  end if;
  select count(*), max(id) into cleared, cutoff from private.chat_messages
    where room_id = p_room_id and id > previous_cutoff and id <= p_through_id
      and (p_days = 0 or created_at < older_than)
      and expires_at > statement_timestamp()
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

create or replace function private.chat_unread_count(membership private.chat_members) returns bigint
language sql stable set search_path = '' as $$
  select count(*) from private.chat_messages msg
  where msg.room_id = membership.room_id and msg.expires_at > statement_timestamp()
    and msg.id > greatest(membership.last_read_id, membership.visible_after_id)
    and msg.sender_id <> membership.user_id
    and msg.sender_id not in (select private.chat_hidden_senders(membership.user_id))
$$;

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
      where room_id = r.id and id > mine.visible_after_id and expires_at > statement_timestamp()
        and sender_id not in (select private.chat_hidden_senders(actor))
      order by id desc limit 1
    ) latest on true
    where mine.user_id = actor
      and (r.direct_a is null or not private.chat_blocked(r.direct_a, r.direct_b))
  );
end;
$$;


-- Execute only as the database owner, never through an authenticated client.
-- Room locks serialize with chat_send and chat_clear. Busy rooms are left to a
-- later run. Expired rows there remain invisible through the read endpoints.
create function private.chat_maintenance() returns jsonb
language plpgsql set search_path = '' set timezone = 'Asia/Seoul' as $$
declare
  as_of timestamptz := statement_timestamp();
  files jsonb;
  metrics jsonb;
  n bigint;
  messages bigint := 0;
  alerts bigint := 0;
  retry_keys bigint := 0;
  empty_rooms bigint := 0;
begin
  if not pg_try_advisory_xact_lock(hashtextextended('mallinoi:chat-maintenance',0)) then
    return jsonb_build_object('busy',true);
  end if;
  files := private.chat_expire_attachments();

  loop
    with batch as (
      select m.id from private.chat_messages m
      join private.chat_rooms r on r.id = m.room_id
      where m.expires_at <= as_of
      order by m.expires_at, m.room_id, m.id limit 1000 for update of r skip locked
    ), removed as (
      delete from private.chat_messages m using batch b where m.id = b.id
      returning m.room_id, m.id, m.sender_id, m.client_id
    ), remember as (
      insert into private.chat_purged_keys (room_id,sender_id,client_id,message_id)
        select room_id,sender_id,client_id,id from removed
    ), invalidate as (
      update private.chat_members member set history_version = gen_random_uuid()
      where exists (select from removed x where x.room_id = member.room_id
        and x.id > member.visible_after_id and not private.chat_blocked(x.sender_id, member.user_id))
    )
    select count(*) into n from removed;
    messages := messages + n;
    exit when n < 1000;
  end loop;

  loop
    with batch as (
      select id from public.user_notifications
      where notification_type = 'chat_message' and (
        (is_read and coalesce(read_at,created_at) <= as_of - interval '7 days')
        or (not is_read and created_at <= as_of - interval '30 days')
      )
      order by id limit 1000 for update skip locked
    )
    delete from public.user_notifications n1 using batch b where n1.id = b.id;
    get diagnostics n = row_count;
    alerts := alerts + n;
    exit when n < 1000;
  end loop;

  loop
    with batch as (
      select ctid from private.chat_purged_keys where purged_at <= as_of - interval '7 days'
      order by purged_at limit 1000 for update skip locked
    )
    delete from private.chat_purged_keys k using batch b where k.ctid = b.ctid;
    get diagnostics n = row_count;
    retry_keys := retry_keys + n;
    exit when n < 1000;
  end loop;

  -- Also recover orphaned rooms that predate the membership trigger.
  delete from private.chat_rooms r where not exists
    (select from private.chat_members m where m.room_id = r.id);
  get diagnostics empty_rooms = row_count;

  if to_regprocedure('private.chat_storage_metrics()') is not null then
    begin
      metrics := private.chat_storage_metrics();
    exception when others then
      -- Diagnostics must not prevent retention. Never log message content.
      raise warning 'Chat metrics unavailable (%)', sqlstate;
    end;
  end if;
  return files || jsonb_build_object('messages',messages,'alerts',alerts,
    'retry_keys',retry_keys,'empty_rooms',empty_rooms,'metrics',metrics);
end;
$$;

revoke all on function private.chat_maintenance(), private.chat_alert_clock(),
  private.chat_remove_empty_room(), private.chat_expiry_at(timestamptz)
from public, anon, authenticated, service_role;

-- Local preview supplies its own timer. On pg_cron hosts use 04:00 KST
-- (19:00 UTC the previous day), independently of the session timezone.
do $$
begin
  if exists (select from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('mallinoi-chat-maintenance',
      case when current_setting('cron.timezone',true) = 'Asia/Seoul'
           then '0 4 * * *' else '0 19 * * *' end,
      'select private.chat_maintenance()');
  end if;
end;
$$;
notify pgrst, 'reload schema';
commit;
