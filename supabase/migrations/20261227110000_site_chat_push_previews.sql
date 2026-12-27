begin;

-- Resolve chat previews at delivery time, including retries. Keep private text
-- and attachment information out of the shared notification and batch rows.
create function private.mallinoi_push_chat_preview(p_batch private.mallinoi_push_batches)
returns table (title text, body text, room_id uuid)
language sql stable set search_path = '' as $$
  with unread as (
    select m.id, m.room_id, m.body, m.has_attachment, profile.nickname
    from private.mallinoi_push_events e
    join public.user_notifications n on n.id = e.notification_id
    join private.chat_messages m on m.id = case
      when jsonb_typeof(n.metadata->'chat_message_id') = 'number'
        and n.metadata->>'chat_message_id' ~ '^[1-9][0-9]{0,18}$'
      then case when (n.metadata->>'chat_message_id')::numeric <= 9223372036854775807
        then (n.metadata->>'chat_message_id')::bigint end
    end
    join private.chat_members member on member.room_id = m.room_id
      and member.user_id = p_batch.recipient_id
    left join public.public_profiles profile on profile.id = m.sender_id
    where p_batch.kind = 'chat_message' and e.batch_id = p_batch.id
      and n.recipient_user_id = p_batch.recipient_id and n.notification_type = p_batch.kind
      and n.actor_user_id = m.sender_id and n.action_url = '/chat.html?room=' || m.room_id
      and m.sender_id <> member.user_id and not n.is_read
      and not member.muted and not member.direct_hidden
      and m.id > greatest(member.visible_after_id, member.last_read_id)
      and not private.chat_blocked(member.user_id, m.sender_id)
      and m.expires_at > statement_timestamp()
    order by n.id desc
    limit 1
  ), content as (
    select u.room_id, coalesce(
      nullif(left(btrim(regexp_replace(u.nickname,
        U&'[[:space:][:cntrl:]\061C\200E\200F\202A-\202E\2066-\2069]+', ' ', 'g')), 60), ''),
      '새 메시지가 도착했어.'
    ) as sender,
    case
      when files.total = 0 then null
      when files.total = 1 and files.photos = 1 then '사진'
      when files.total = 1 and files.videos = 1 then '동영상'
      when files.total = 1 then '파일'
      when files.photos = files.total then format('사진 %s장', files.total)
      when files.videos = files.total then format('동영상 %s개', files.total)
      when files.photos + files.videos = files.total then format('사진·동영상 %s개', files.total)
      else format('파일 %s개', files.total)
    end as attachment_label,
    case
      when u.has_attachment and u.body = '첨부파일' then null
      when u.body ~* '^\[emo:[a-z0-9-]+\]$' then '이모티콘'
      else nullif(btrim(regexp_replace(
        regexp_replace(u.body, '\[emo:[a-z0-9-]+\]', '[이모티콘]', 'gi'),
        U&'[[:space:][:cntrl:]\061C\200E\200F\202A-\202E\2066-\2069]+', ' ', 'g'
      )), '')
    end as message_text
    from unread u
    cross join lateral (
      select count(*) as total,
        count(*) filter (where a.mime_type like 'image/%') as photos,
        count(*) filter (where a.mime_type like 'video/%') as videos
      from private.chat_attachments a
      where a.message_id = u.id and a.expires_at > statement_timestamp()
    ) files
  ), preview as (
    select sender, concat_ws(' · ', attachment_label, message_text) as message, content.room_id
    from content
  )
  select sender, case when char_length(message) > 80
    then rtrim(left(message, 77)) || '...'
    else message
  end, preview.room_id
  from preview
  where message <> ''
$$;

revoke all on function private.mallinoi_push_chat_preview(private.mallinoi_push_batches)
from public, anon, authenticated, service_role;

create or replace function public.claim_mallinoi_push_deliveries(p_limit integer default 100)
returns table (delivery_id uuid, lease_id uuid, platform text, token text, environment text,
  title text, body text, path text, group_id uuid)
language plpgsql security definer set search_path = '' as $$
declare
  batch private.mallinoi_push_batches;
  batch_limit integer := least(greatest(coalesce(p_limit, 100), 1), 200);
begin
  -- Expire retries and old single-use codes without putting maintenance on the notification trigger.
  delete from private.mallinoi_push_batches b where b.id in (
    select old.id from private.mallinoi_push_batches old
    where old.send_after < now() - interval '2 days'
    limit 500 for update skip locked
  );
  delete from private.mallinoi_push_pairings p where p.code in (
    select old.code from private.mallinoi_push_pairings old
    where old.expires_at < now() - interval '1 day'
    limit 500 for update skip locked
  );
  delete from private.mallinoi_push_installations d where d.id in (
    select old.id from private.mallinoi_push_installations old
    where (
      ((old.user_id is null or old.session_id is null) and old.updated_at < now() - interval '1 day')
      or (old.expires_at <= now() and old.updated_at < now() - interval '30 days')
    ) and not exists (
      select from private.mallinoi_push_pairings p where p.installation_id = old.id and p.expires_at > now()
    )
    limit 500 for update skip locked
  );

  for batch in select b.* from private.mallinoi_push_batches b
    where b.prepared_at is null and b.send_after <= now()
    order by b.send_after, b.id limit batch_limit for update skip locked
  loop
    perform private.prepare_mallinoi_push_batch(batch);
  end loop;

  return query
  with candidates as materialized (
    select q.id, b.id as batch_id
    from private.mallinoi_push_deliveries q
    join private.mallinoi_push_batches b on b.id = q.batch_id
    join private.mallinoi_push_installations d on d.id = q.installation_id and d.binding_id = q.binding_id
    where q.finished_at is null and q.next_attempt_at <= now()
      and q.attempts < 5 and (q.lease_until is null or q.lease_until <= now())
      and d.user_id = b.recipient_id and d.enabled and d.expires_at > now()
      and private.mallinoi_push_session_valid(d.user_id, d.session_id)
    order by q.next_attempt_at, q.id
    limit batch_limit for update of q skip locked
  ), previews as materialized (
    select c.id,
      chat.title as chat_title,
      chat.body as chat_body,
      chat.room_id as chat_room_id,
      b.kind <> 'chat_message' or chat.title is not null as sendable
    from candidates c join private.mallinoi_push_batches b on b.id = c.batch_id
    left join lateral private.mallinoi_push_chat_preview(b) chat on b.kind = 'chat_message'
  ), discarded as (
    update private.mallinoi_push_deliveries q
    set lease_id = null, lease_until = null, finished_at = now(), outcome = 'drop'
    from previews p where q.id = p.id and not p.sendable
  ), leased as (
    update private.mallinoi_push_deliveries q
    set lease_id = gen_random_uuid(), lease_until = now() + interval '2 minutes', attempts = q.attempts + 1
    from previews p where q.id = p.id and p.sendable
    returning q.*
  )
  select q.id, q.lease_id, d.platform, d.token, d.environment,
    case when b.kind = 'chat_message' then p.chat_title else b.title end,
    case when b.kind = 'chat_message' then p.chat_body else coalesce(private.mallinoi_push_post_preview(b), b.body) end,
    case when b.kind = 'chat_message' then '/notifications.html?chatRoom=' || p.chat_room_id else b.path end,
    b.id
  from leased q
  join previews p on p.id = q.id
  join private.mallinoi_push_batches b on b.id = q.batch_id
  join private.mallinoi_push_installations d on d.id = q.installation_id and d.binding_id = q.binding_id;
end
$$;

commit;
