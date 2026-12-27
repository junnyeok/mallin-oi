begin;

-- Only the signing service can register a completed, size-checked R2 upload.
-- A deletion record must survive account/room deletion and a failed R2 request.
-- Unattached objects get a day to be linked. Live links have retire_at NULL.
create table private.community_media_objects (
  path text primary key,
  owner_id uuid not null,
  scope text not null check (scope in ('chat','private-post')),
  room_id uuid,
  mime_type text not null,
  size_bytes integer not null check (size_bytes between 1 and 1073741824),
  retire_at timestamptz default (statement_timestamp() + interval '24 hours'),
  claimed_until timestamptz,
  check ((scope = 'chat') = (room_id is not null)),
  check (claimed_until is null or retire_at is not null)
);
create index community_media_retirement on private.community_media_objects(retire_at)
  where retire_at is not null;

create table private.community_media_budget (
  hour_start timestamptz not null,
  owner_id uuid not null,
  reserved_bytes bigint not null,
  reserved_count integer not null,
  primary key (hour_start, owner_id)
);
alter table private.community_media_objects enable row level security;
alter table private.community_media_budget enable row level security;
revoke all on private.community_media_objects, private.community_media_budget
  from public, anon, authenticated, service_role;

-- Preserve the small legacy payloads and the existing storage/expiry queries.
-- New objects never store the file body in PostgreSQL.
alter table private.chat_attachments
  alter column payload drop not null,
  alter column size_bytes drop expression,
  add column media_path text unique references private.community_media_objects(path);
alter table private.chat_attachments alter column size_bytes set not null,
  add constraint chat_attachment_storage check (
    (media_path is null and payload is not null and size_bytes = octet_length(payload))
    or (media_path is not null and payload is null and size_bytes between 1 and 1073741824)
  );

create function private.chat_legacy_size() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.size_bytes := octet_length(new.payload);
  return new;
end;
$$;
create trigger chat_legacy_size before insert or update of payload on private.chat_attachments
  for each row when (new.payload is not null) execute function private.chat_legacy_size();

-- Covers normal expiry, group deletion, account closure and manual purging.
create function private.chat_retire_media() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update private.community_media_objects set retire_at = statement_timestamp()
    where path = old.media_path and scope = 'chat';
  return null;
end;
$$;
create trigger chat_retire_media after delete on private.chat_attachments
  for each row when (old.media_path is not null) execute function private.chat_retire_media();

-- The hourly budget is shared by all three direct-upload paths. The legacy
-- public post uploader retains its independent limits.
create function public.community_media_reserve(p_scope text, p_room_id uuid, p_size bigint)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := private.chat_user();
  period timestamptz := date_trunc('hour', statement_timestamp());
  accepted boolean;
begin
  if p_scope is null or p_scope not in ('chat', 'private-post', 'post')
      or (p_scope = 'chat') <> (p_room_id is not null)
      or p_size is null or p_size not between 1 and 1073741824 then
    return false;
  end if;
  if p_scope = 'chat' then
    perform private.chat_membership(p_room_id, actor);
  end if;
  insert into private.community_media_budget as budget
    values(period, actor, p_size, 1)
    on conflict (hour_start, owner_id) do update set
      reserved_bytes = budget.reserved_bytes + excluded.reserved_bytes,
      reserved_count = budget.reserved_count + 1
    where budget.reserved_bytes + excluded.reserved_bytes <= 2147483648
      and budget.reserved_count < 40;
  accepted := found;
  delete from private.community_media_budget where hour_start < period - interval '1 day';
  return accepted;
end;
$$;

create function public.community_media_register(
  p_owner uuid, p_scope text, p_room_id uuid, p_path text, p_type text, p_size bigint
) returns boolean language plpgsql security definer set search_path = '' as $$
declare
  ext text;
  prefix text := p_scope || '/' || p_owner::text || '/';
  cap bigint := case when p_type like 'video/%' then 1073741824
                     when p_type like 'image/%' then 20971520
                     else 52428800 end;
begin
  if p_owner is null or p_scope is null or p_scope not in ('chat','private-post')
      or (p_scope = 'chat') <> (p_room_id is not null)
      or p_path is null or p_type is null or p_size is null or p_size not between 1 and cap
      or (p_scope = 'private-post' and p_type not like 'video/%') then
    return false;
  end if;
  ext := case p_type
    when 'video/mp4' then 'mp4'
    when 'video/quicktime' then 'mov'
    when 'video/webm' then 'webm'
    when 'video/x-m4v' then 'm4v'
    when 'image/jpeg' then 'jpg'
    when 'image/png' then 'png'
    when 'image/gif' then 'gif'
    when 'image/webp' then 'webp'
    when 'application/pdf' then 'pdf'
    when 'text/plain' then 'txt'
    when 'application/zip' then 'zip'
    when 'application/msword' then 'doc'
    when 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' then 'docx'
    when 'application/x-hwp' then 'hwp'
    when 'application/vnd.ms-excel' then 'xls'
    when 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' then 'xlsx'
    when 'application/vnd.ms-powerpoint' then 'ppt'
    when 'application/vnd.openxmlformats-officedocument.presentationml.presentation' then 'pptx'
  end;
  if ext is null or p_path !~ ('^' || prefix || '[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}[.]' || ext || '$') then
    return false;
  end if;
  insert into private.community_media_objects(path, owner_id, scope, room_id, mime_type, size_bytes)
    values(p_path,p_owner,p_scope,p_room_id,p_type,p_size)
    on conflict (path) do nothing;
  -- Network retries must never extend an object's lifetime or change its owner.
  return exists (
    select from private.community_media_objects
    where path = p_path and owner_id = p_owner and scope = p_scope
      and room_id is not distinct from p_room_id and mime_type = p_type and size_bytes = p_size
      and claimed_until is null and (retire_at is null or retire_at > clock_timestamp())
  );
end;
$$;

create function public.chat_send_media(
  p_room_id uuid, p_body text, p_client_id uuid, p_name text, p_path text
) returns bigint language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := private.chat_user();
  uploaded private.community_media_objects;
  original_id bigint;
  ext text := lower(substring(p_name from '[.]([a-zA-Z0-9]+)$'));
begin
  perform private.chat_lock(p_room_id, actor);
  select id into original_id from private.chat_messages
    where room_id = p_room_id and sender_id = actor and client_id = p_client_id;
  if found then return original_id; end if;
  select message_id into original_id from private.chat_purged_keys
    where room_id = p_room_id and sender_id = actor and client_id = p_client_id;
  if found then return original_id; end if;
  select * into uploaded from private.community_media_objects
    where path = p_path and owner_id = actor and scope = 'chat' and room_id = p_room_id
      and retire_at > clock_timestamp() and claimed_until is null
    for update;
  if not found then
    raise exception 'Attachment unavailable' using errcode = '42501';
  end if;
  if p_client_id is null or ext is null or char_length(p_name) not between 1 and 200
      or p_name ~ '[[:cntrl:]/:\\]' or p_name ~ U&'[\202A-\202E\2066-\2069]'
      or (right(p_path, length(ext)+1) <> '.' || ext and not (ext = 'jpeg' and uploaded.mime_type = 'image/jpeg')) then
    raise exception 'Invalid attachment name or identifier' using errcode = '22023';
  end if;
  original_id := public.chat_send(p_room_id, coalesce(nullif(btrim(p_body), ''), '첨부파일'), p_client_id);
  update private.chat_messages set has_attachment = true where id = original_id;
  insert into private.chat_attachments(message_id, name, mime_type, media_path, size_bytes, expires_at)
    select id, p_name, uploaded.mime_type, uploaded.path, uploaded.size_bytes, created_at + interval '720 hours'
      from private.chat_messages where id = original_id;
  update private.community_media_objects set retire_at = null where path = uploaded.path;
  return original_id;
end;
$$;


-- The chat feed sees metadata, never bucket paths or a reusable public URL.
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
    select coalesce(jsonb_agg(jsonb_build_object(
        'message_id', a.message_id, 'name', a.name, 'type', a.mime_type, 'size_bytes', a.size_bytes,
        'expires_at', a.expires_at
      ) || case when a.media_path is null then '{}'::jsonb else '{"storage":"r2"}'::jsonb end
      order by a.message_id), '[]')
    from private.chat_attachments a join private.chat_messages m on m.id = a.message_id
    where m.room_id = p_room_id and m.id = any(p_message_ids)
      and m.id > membership.visible_after_id and m.sender_id not in (select private.chat_hidden_senders(actor))
      and a.expires_at > statement_timestamp()
  );
end;
$$;

-- Link private-post videos atomically with the site's existing post write.
-- Only registered paths belonging to that author can be bound. The row lock
-- prevents a draft being deleted by a simultaneous cleanup claim.
create function private.community_post_media_links() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  key text;
begin
  if tg_op <> 'DELETE' then
    for key in
      select distinct item->>'path' from jsonb_array_elements(
        case when jsonb_typeof(new.media_items) = 'array' then new.media_items else '[]'::jsonb end
      ) item where item->>'type' = 'video' and item->>'path' like 'private-post/%'
      order by 1
    loop
      update private.community_media_objects set retire_at = null
        where path = key and scope = 'private-post' and owner_id = new.author_id
          and claimed_until is null and (retire_at is null or retire_at > clock_timestamp());
      if not found then
        raise exception 'Post video unavailable' using errcode = '42501';
      end if;
    end loop;
  end if;
  if tg_op <> 'INSERT' then
    for key in
      select distinct item->>'path' from jsonb_array_elements(
        case when jsonb_typeof(old.media_items) = 'array' then old.media_items else '[]'::jsonb end
      ) item where item->>'type' = 'video' and item->>'path' like 'private-post/%'
      order by 1
    loop
      perform 1 from private.community_media_objects where path = key for update;
      update private.community_media_objects o set retire_at = statement_timestamp()
        where o.path = key and o.owner_id = old.author_id and not exists (
          select from public.posts p where p.author_id = o.owner_id
            and p.media_items @> jsonb_build_array(jsonb_build_object('type', 'video', 'path', key))
        );
    end loop;
  end if;
  return null;
end;
$$;
create trigger community_post_media_links
  after insert or update of media_items, author_id or delete on public.posts
  for each row execute function private.community_post_media_links();

-- Check current account, block status and admission/clear history on every
-- download. The signing function caps a link's TTL at the returned expiry.
create function public.community_media_access(
  p_room_id uuid, p_message_id bigint, p_path text, p_secret_password text default null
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
      where m.room_id = p_room_id and m.id = p_message_id and a.media_path is not null
        and m.id > membership.visible_after_id and not private.chat_blocked(actor, m.sender_id)
        and a.expires_at > statement_timestamp()
    );
  elsif p_room_id is null and p_message_id is null and p_path is not null then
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

-- A leased object cannot be registered again, linked or accessed. If the
-- worker goes down, an unacknowledged key becomes eligible on the next run.
create function public.community_media_pending() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  pending jsonb;
begin
  perform private.chat_expire_attachments();
    with batch as (
      select o.path from private.community_media_objects o
      where o.retire_at <= statement_timestamp()
        and (o.claimed_until is null or o.claimed_until <= statement_timestamp())
        and not exists (select from private.chat_attachments a where a.media_path = o.path)
        and (o.scope <> 'private-post' or not exists (
          select from public.posts p where p.author_id = o.owner_id
            and p.media_items @> jsonb_build_array(jsonb_build_object('type', 'video', 'path', o.path))
        ))
      order by o.retire_at, o.path limit 200 for update of o skip locked
    ), leased as (
      update private.community_media_objects o set claimed_until = statement_timestamp() + interval '10 minutes'
        from batch where batch.path = o.path returning o.path
    )
    select coalesce(jsonb_agg(path order by path), '[]'::jsonb) into pending from leased;
  return pending;
end;
$$;

create function public.community_media_removed(p_paths text[]) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  removed integer;
begin
  if p_paths is null or cardinality(p_paths) > 200 or array_ndims(p_paths) > 1 then
    raise exception 'Invalid cleanup acknowledgment' using errcode = '22023';
  end if;
  delete from private.community_media_objects where path = any(p_paths) and claimed_until is not null;
  get diagnostics removed = row_count;
  return removed;
end;
$$;

revoke all on function
  -- Keep legacy downloads, but route all new attachments through the upload budget.
  public.chat_send_attachment(uuid,text,uuid,text,text,text),
  private.chat_legacy_size(), private.chat_retire_media(), private.community_post_media_links(),
  public.community_media_reserve(text,uuid,bigint),
  public.community_media_register(uuid,text,uuid,text,text,bigint),
  public.chat_send_media(uuid,text,uuid,text,text),
  public.community_media_access(uuid,bigint,text,text),
  public.community_media_pending(), public.community_media_removed(text[])
  from public, anon, authenticated, service_role;
grant execute on function
  public.community_media_reserve(text,uuid,bigint),
  public.chat_send_media(uuid,text,uuid,text,text),
  public.community_media_access(uuid,bigint,text,text)
  to authenticated;
grant execute on function
  public.community_media_register(uuid,text,uuid,text,text,bigint),
  public.community_media_pending(), public.community_media_removed(text[])
  to service_role;

notify pgrst, 'reload schema';
commit;
