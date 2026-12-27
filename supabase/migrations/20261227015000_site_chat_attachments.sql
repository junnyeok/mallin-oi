begin;

-- One private payload per message. Only the flag remains after file expiry;
-- neither the original name nor the bytes are copied to previews/notifications.
alter table private.chat_messages add column has_attachment boolean not null default false;
create table private.chat_attachments (
  message_id bigint primary key references private.chat_messages(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 200),
  mime_type text not null,
  payload bytea not null check (octet_length(payload) between 1 and 5242880),
  size_bytes integer generated always as (octet_length(payload)) stored,
  expires_at timestamptz not null
);
create index chat_file_expiry on private.chat_attachments(expires_at, message_id);
alter table private.chat_attachments enable row level security;
revoke all on private.chat_attachments from public, anon, authenticated, service_role;

-- These checks match the file picker. A matching prefix is not a guarantee of
-- file safety. The client downloads bytes rather than executing them inline.
create function private.chat_file_matches(filename text, mime text, bytes bytea)
returns boolean language plpgsql immutable strict set search_path = '' as $$
declare
  ext text := lower(substring(filename from '[.]([a-zA-Z0-9]+)$'));
begin
  if ext is null or char_length(filename) not between 1 and 200
     or filename ~ '[[:cntrl:]/:\\]' or filename ~ U&'[\202A-\202E\2066-\2069]'
     or octet_length(bytes) not between 1 and 5242880 then
    return false;
  end if;
  return case mime
    when 'image/jpeg' then ext in ('jpg','jpeg') and substring(bytes,1,3) = '\xffd8ff'
    when 'image/png' then ext = 'png' and substring(bytes,1,8) = '\x89504e470d0a1a0a'
    when 'image/webp' then ext = 'webp' and substring(bytes,1,4) = 'RIFF' and substring(bytes,9,4) = 'WEBP'
    when 'image/gif' then ext = 'gif' and substring(bytes,1,6) in ('GIF87a','GIF89a')
    when 'video/mp4' then ext = 'mp4' and substring(bytes,5,4) = 'ftyp'
    when 'video/quicktime' then ext = 'mov' and substring(bytes,5,4) in ('ftyp','moov','wide','mdat')
    when 'video/webm' then ext = 'webm' and substring(bytes,1,4) = '\x1a45dfa3'
    when 'application/pdf' then ext = 'pdf' and substring(bytes,1,5) = '%PDF-'
    when 'text/plain' then ext = 'txt' and convert_from(bytes, 'UTF8') is not null
    else false
  end;
exception when character_not_in_repertoire or untranslatable_character then
  return false;
end;
$$;

create function public.chat_send_attachment(
  p_room_id uuid, p_body text, p_client_id uuid, p_name text, p_type text, p_base64 text
) returns bigint language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := private.chat_user();
  attachment_id bigint;
  content bytea;
begin
  -- The room lock serializes this check with normal sends, cleanup and leave.
  -- A repeated request cannot replace a text-only message or revive a file.
  perform private.chat_lock(p_room_id, actor);
  select id into attachment_id from private.chat_messages
    where room_id = p_room_id and sender_id = actor and client_id = p_client_id;
  if found then return attachment_id; end if;
  select message_id into attachment_id from private.chat_purged_keys
    where room_id = p_room_id and sender_id = actor and client_id = p_client_id;
  if found then return attachment_id; end if;

  if p_client_id is null or p_base64 is null or octet_length(p_base64) not between 4 and 6990508 then
    raise exception 'Invalid attachment size or identifier' using errcode = '22023';
  end if;
  content := decode(p_base64, 'base64');
  if private.chat_file_matches(p_name, p_type, content) is not true then
    raise exception 'Invalid attachment name, size or type' using errcode = '22023';
  end if;

  -- Reuse the existing message and notification transaction. Server time,
  -- not a client clock or upload retry, determines the end of the 30 days.
  attachment_id := public.chat_send(p_room_id, coalesce(nullif(btrim(p_body), ''), '첨부파일'), p_client_id);
  update private.chat_messages set has_attachment = true where id = attachment_id;
  insert into private.chat_attachments(message_id, name, mime_type, payload, expires_at)
    select id, p_name, p_type, content, created_at + interval '720 hours'
    from private.chat_messages where id = attachment_id;
  return attachment_id;
end;
$$;

create function public.chat_attachments(p_room_id uuid, p_message_ids bigint[])
returns jsonb language plpgsql security definer stable set search_path = '' as $$
declare
  actor uuid := private.chat_user();
  membership private.chat_members := private.chat_membership(p_room_id, actor);
begin
  if p_message_ids is null or cardinality(p_message_ids) > 150 or array_ndims(p_message_ids) > 1 then
    raise exception 'Invalid attachment page' using errcode = '22023';
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'message_id', a.message_id, 'name', a.name, 'type', a.mime_type, 'size_bytes', a.size_bytes,
      'expires_at', a.expires_at
    ) order by a.message_id), '[]')
    from private.chat_attachments a join private.chat_messages m on m.id = a.message_id
    where m.room_id = p_room_id and m.id = any(p_message_ids)
      and m.id > membership.visible_after_id and m.sender_id not in (select private.chat_hidden_senders(actor))
      and a.expires_at > statement_timestamp()
  );
end;
$$;

create function public.chat_download(p_room_id uuid, p_message_id bigint)
returns jsonb language plpgsql security definer stable set search_path = '' as $$
declare
  actor uuid := private.chat_user();
  membership private.chat_members := private.chat_membership(p_room_id, actor);
  result jsonb;
begin
  select jsonb_build_object(
    'message_id', a.message_id, 'name', a.name, 'type', a.mime_type,
    'size_bytes', a.size_bytes, 'expires_at', a.expires_at,
    'base64', replace(encode(a.payload, 'base64'), E'\n', '')
  ) into result
  from private.chat_attachments a join private.chat_messages m on m.id = a.message_id
  where m.room_id = p_room_id and m.id = p_message_id
    and m.id > membership.visible_after_id and not private.chat_blocked(actor, m.sender_id)
    and a.expires_at > statement_timestamp();
  if not found then
    raise exception 'Attachment unavailable' using errcode = '42501';
  end if;
  return result;
end;
$$;

-- Expired files are already invisible to both RPCs. Purge their bytes and
-- invalidate open views on the scheduled run, sharing the message room lock.
create function private.chat_expire_attachments() returns jsonb
language plpgsql set search_path = '' as $$
declare
  total bigint := 0;
  total_bytes bigint := 0;
  removed_count bigint;
  removed_bytes bigint;
begin
  loop
    with batch as (
      select a.message_id, m.room_id, m.sender_id
      from private.chat_attachments a
      join private.chat_messages m on m.id = a.message_id
      join private.chat_rooms r on r.id = m.room_id
      where a.expires_at <= statement_timestamp()
      order by a.expires_at, a.message_id limit 100 for update of r skip locked
    ), removed as (
      delete from private.chat_attachments a using batch b
      where a.message_id = b.message_id
      returning a.size_bytes, b.room_id, b.sender_id, b.message_id
    ), invalidate as (
      update private.chat_members member set history_version = gen_random_uuid()
      where exists (select from removed x where x.room_id = member.room_id
        and x.message_id > member.visible_after_id and not private.chat_blocked(x.sender_id, member.user_id))
    )
    select count(*), coalesce(sum(size_bytes), 0) into removed_count, removed_bytes from removed;
    total := total + removed_count;
    total_bytes := total_bytes + removed_bytes;
    exit when removed_count < 100;
  end loop;
  return jsonb_build_object('attachments', total, 'attachment_bytes', total_bytes);
end;
$$;

revoke all on function private.chat_file_matches(text,text,bytea), private.chat_expire_attachments(),
  public.chat_send_attachment(uuid,text,uuid,text,text,text), public.chat_attachments(uuid,bigint[]),
  public.chat_download(uuid,bigint)
from public, anon, authenticated, service_role;
grant execute on function public.chat_send_attachment(uuid,text,uuid,text,text,text),
  public.chat_attachments(uuid,bigint[]), public.chat_download(uuid,bigint)
to authenticated;

notify pgrst, 'reload schema';
commit;
