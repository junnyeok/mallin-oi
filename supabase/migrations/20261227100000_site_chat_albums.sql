begin;

-- A message (not each image) owns the caption, receipt, client retry key and
-- notifications. Position zero preserves existing rows and single-file clients.
-- Per-file R2 retirement triggers and message deletion cascades remain in place.
alter table private.chat_attachments
  add column item_index smallint not null default 0 check (item_index between 0 and 9),
  drop constraint chat_attachments_pkey,
  add primary key (message_id, item_index);

create function private.chat_bind_media(
  p_room_id uuid, p_body text, p_client_id uuid, p_files jsonb, p_album boolean
) returns bigint language plpgsql set search_path = '' as $$
declare
  actor uuid := private.chat_user();
  target_id bigint;
  item jsonb;
  filename text;
  ext text;
  mime text;
begin
  perform private.chat_lock(p_room_id, actor);
  select id into target_id from private.chat_messages
    where room_id = p_room_id and sender_id = actor and client_id = p_client_id;
  if found then return target_id; end if;
  select message_id into target_id from private.chat_purged_keys
    where room_id = p_room_id and sender_id = actor and client_id = p_client_id;
  if found then return target_id; end if;

  if p_client_id is null or jsonb_typeof(p_files) is distinct from 'array'
      or (p_album and jsonb_array_length(p_files) not between 2 and 10)
      or (not p_album and jsonb_array_length(p_files) <> 1) then
    raise exception 'Invalid media selection' using errcode = '22023';
  end if;

  -- Claim only verified, unbound uploads from this sender and conversation.
  -- Repeated paths fail the second claim. Any rejection rolls back all claims
  -- before a message or notification can be delivered.
  for item in select value from jsonb_array_elements(p_files) loop
    if jsonb_typeof(item->'path') is distinct from 'string'
       or jsonb_typeof(item->'name') is distinct from 'string' then
      raise exception 'Invalid media item' using errcode = '22023';
    end if;
    update private.community_media_objects set retire_at = null
      where path = item->>'path' and owner_id = actor and scope = 'chat' and room_id = p_room_id
        and retire_at > clock_timestamp() and claimed_until is null
      returning mime_type into mime;
    if not found then
      raise exception 'Attachment unavailable' using errcode = '42501';
    end if;
    filename := item->>'name';
    ext := lower(substring(filename from '[.]([a-zA-Z0-9]+)$'));
    if ext is null or char_length(filename) not between 1 and 200
        or filename ~ '[[:cntrl:]/:\\]' or filename ~ U&'[\202A-\202E\2066-\2069]'
        or (right(item->>'path', length(ext)+1) <> '.' || ext and not (ext = 'jpeg' and mime = 'image/jpeg'))
        or (p_album and mime not like 'image/%' and mime not like 'video/%') then
      raise exception 'Invalid attachment name or type' using errcode = '22023';
    end if;
  end loop;

  target_id := public.chat_send(p_room_id, coalesce(nullif(btrim(p_body), ''), '첨부파일'), p_client_id);
  update private.chat_messages set has_attachment = true where id = target_id;
  insert into private.chat_attachments(message_id, item_index, name, mime_type, media_path, size_bytes, expires_at)
    select m.id, f.ord - 1, f.value->>'name', o.mime_type, o.path, o.size_bytes, m.created_at + interval '720 hours'
      from jsonb_array_elements(p_files) with ordinality f(value, ord)
      join private.community_media_objects o on o.path = f.value->>'path'
      join private.chat_messages m on m.id = target_id;
  return target_id;
end;
$$;

create or replace function public.chat_send_media(
  p_room_id uuid, p_body text, p_client_id uuid, p_name text, p_path text
) returns bigint language sql security definer set search_path = '' as $$
  select private.chat_bind_media(p_room_id, p_body, p_client_id,
    jsonb_build_array(jsonb_build_object('name',p_name,'path',p_path)), false)
$$;

create function public.chat_send_album(
  p_room_id uuid, p_body text, p_client_id uuid, p_files jsonb
) returns bigint language sql security definer set search_path = '' as $$
  select private.chat_bind_media(p_room_id, p_body, p_client_id, p_files, true)
$$;

-- One result per message. The first item stays at the top level for older
-- clients. Storage keys never appear in metadata or message previews.
create or replace function public.chat_attachments(p_room_id uuid, p_message_ids bigint[])
returns jsonb language plpgsql security definer stable set search_path = '' as $$
declare
  actor uuid := private.chat_user();
  membership private.chat_members := private.chat_membership(p_room_id, actor);
begin
  if p_message_ids is null or cardinality(p_message_ids) > 150 or array_ndims(p_message_ids) > 1 then
    raise exception 'Invalid attachment page' using errcode = '22023';
  end if;
  return (
    select coalesce(jsonb_agg((items->0) ||
      case when jsonb_array_length(items) > 1 then jsonb_build_object('items', items) else '{}'::jsonb end
      order by message_id), '[]')
    from (
      select a.message_id, jsonb_agg(jsonb_build_object(
          'message_id', a.message_id, 'name', a.name, 'type', a.mime_type, 'size_bytes', a.size_bytes,
          'expires_at', a.expires_at
        ) || case when a.media_path is null then '{}'::jsonb else '{"storage":"r2"}'::jsonb end
        order by a.item_index) as items
      from private.chat_attachments a join private.chat_messages m on m.id = a.message_id
      where m.room_id = p_room_id and m.id = any(p_message_ids)
        and m.id > membership.visible_after_id and m.sender_id not in (select private.chat_hidden_senders(actor))
        and m.expires_at > statement_timestamp() and a.expires_at > statement_timestamp()
      group by a.message_id
    ) files
  );
end;
$$;

-- Resolve a single item per signed URL. Omitting the index still returns the
-- first item, including for older clients and previously sent photos.
drop function public.community_media_access(uuid,bigint,text,text);
create function public.community_media_access(
  p_room_id uuid, p_message_id bigint, p_path text, p_secret_password text default null, p_index integer default 0
) returns jsonb language plpgsql security definer stable set search_path = '' as $$
declare
  actor uuid := private.chat_user();
  membership private.chat_members;
begin
  if p_room_id is not null and p_message_id is not null and p_path is null then
    membership := private.chat_membership(p_room_id, actor);
    return (
      select jsonb_build_object('path', a.media_path, 'type', a.mime_type, 'expires_at', a.expires_at)
      from private.chat_attachments a join private.chat_messages m on m.id = a.message_id
      where m.room_id = p_room_id and m.id = p_message_id and a.item_index = p_index and a.media_path is not null
        and m.id > membership.visible_after_id and not private.chat_blocked(actor, m.sender_id)
        and m.expires_at > statement_timestamp() and a.expires_at > statement_timestamp()
    );
  elsif p_room_id is null and p_message_id is null and p_path is not null and p_index = 0 then
    return (
      select jsonb_build_object('path', o.path, 'type', o.mime_type, 'expires_at', o.retire_at)
      from private.community_media_objects o
      where o.path = p_path and o.scope = 'private-post' and o.claimed_until is null
        and (o.retire_at is null or o.retire_at > statement_timestamp())
        and (o.owner_id = actor or (
          o.retire_at is null and not private.chat_blocked(actor, o.owner_id)
          and exists (
            select from public.posts p where p.author_id = o.owner_id
              and p.media_items @> jsonb_build_array(jsonb_build_object('type', 'video', 'path', o.path))
              and exists (
                select from public.get_post_detail(p.id, p_secret_password) d where d.is_unlocked
              )
          )
        ))
    );
  end if;
  return null;
end;
$$;

-- Only legacy, database-backed attachments have a downloadable byte payload.
create or replace function public.chat_download(p_room_id uuid, p_message_id bigint)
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
    and a.payload is not null and m.expires_at > statement_timestamp() and a.expires_at > statement_timestamp();
  if not found then
    raise exception 'Attachment unavailable' using errcode = '42501';
  end if;
  return result;
end;
$$;

-- Keep the owner-only diagnostic accurate without multiplying message sizes.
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
        sum(a.files) as attachments, coalesce(sum(a.size_bytes),0) as attachment_bytes,
        min(a.expires_at) as attachment_expiry
      from private.chat_messages m
      cross join lateral (
        select count(*) as files, sum(size_bytes) as size_bytes, min(expires_at) as expires_at
        from private.chat_attachments where message_id = m.id and expires_at > as_of
      ) a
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

revoke all on function private.chat_bind_media(uuid,text,uuid,jsonb,boolean),
  public.chat_send_album(uuid,text,uuid,jsonb),
  public.community_media_access(uuid,bigint,text,text,integer)
  from public, anon, authenticated, service_role;
grant execute on function public.chat_send_album(uuid,text,uuid,jsonb),
  public.community_media_access(uuid,bigint,text,text,integer)
  to authenticated;

notify pgrst, 'reload schema';
commit;
