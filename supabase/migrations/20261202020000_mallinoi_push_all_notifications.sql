-- Queue every new unread notification for connected devices through the existing native push worker.
-- Do not backfill older notifications or enable the legacy notification webhook.
begin;

-- Group from the first event for 75 seconds. The window never moves when more activity arrives.
create or replace function private.enqueue_mallinoi_push_event()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  grouped_post bigint;
  batch uuid;
  arrival timestamptz;
begin
  if new.is_read or not exists (
    select from private.mallinoi_push_installations d
    where d.user_id = new.recipient_user_id and d.enabled and d.expires_at > now()
      and private.mallinoi_push_session_valid(d.user_id, d.session_id)
  ) then
    return new;
  end if;

  if new.notification_type in ('post_reaction_like', 'post_reaction_dislike', 'post_comment', 'post_participant_comment')
    and new.post_id > 0 then
    grouped_post := new.post_id;
    -- A comment can notify multiple recipients. Lock by post to keep a consistent lock order.
    perform pg_advisory_xact_lock(hashtextextended('mallinoi:push:post:' || grouped_post::text, 0));
  end if;
  arrival := clock_timestamp();

  if grouped_post is not null then
    select id into batch from private.mallinoi_push_batches
    where recipient_id = new.recipient_user_id and post_id = grouped_post and kind = new.notification_type
      and send_after > arrival and prepared_at is null
    order by send_after desc limit 1
    for update;
  end if;
  if batch is null then
    insert into private.mallinoi_push_batches (recipient_id, kind, post_id, send_after)
    values (new.recipient_user_id, new.notification_type, grouped_post,
      arrival + case when grouped_post is null then interval '0' else interval '75 seconds' end)
    returning id into batch;
  end if;
  insert into private.mallinoi_push_events (notification_id, batch_id) values (new.id, batch);
  return new;
end
$$;

create or replace function private.prepare_mallinoi_push_batch(p_batch private.mallinoi_push_batches)
returns void language plpgsql set search_path = '' as $$
declare
  newest record;
  headline text;
  preview text := '앱에서 내용을 확인해줘.';
  destination text := '/notifications.html';
begin
  select n.title, n.message, n.comment_id, n.action_url, n.item_id, count(*) over () as event_count into newest
  from private.mallinoi_push_events e
  join public.user_notifications n on n.id = e.notification_id
  where e.batch_id = p_batch.id and n.recipient_user_id = p_batch.recipient_id and not n.is_read
  order by n.id desc limit 1;

  if found then
    headline := coalesce(nullif(btrim(left(regexp_replace(newest.title, '[[:cntrl:]]+', ' ', 'g'), 120)), ''), '새 알림이 왔오이.');
    if p_batch.post_id is not null then
      destination := format('/post.html?id=%s', p_batch.post_id);
      if newest.event_count > 1 then
        headline := format(case p_batch.kind
          when 'post_reaction_like' then '내 게시물에 좋아요가 %s개 달렸오이.'
          when 'post_reaction_dislike' then '내 게시물에 참신해요가 %s개 달렸오이.'
          when 'post_participant_comment' then '참여한 게시물에 댓글·답글이 %s개 달렸오이.'
          else '내 게시물에 댓글·답글이 %s개 달렸오이.'
        end, newest.event_count);
      elsif p_batch.kind in ('post_comment', 'post_participant_comment') and newest.comment_id > 0 then
        destination := destination || '&comment=' || newest.comment_id::text;
      end if;
    elsif (p_batch.kind in ('suggestion_new', 'suggestion_reply') and
             newest.action_url ~ '^/suggestion[.]html[?]thread=[1-9][0-9]{0,18}$')
       or (p_batch.kind in ('qna_new', 'qna_reply') and
             newest.action_url ~ '^/qna[.]html[?]thread=[1-9][0-9]{0,18}$') then
      destination := newest.action_url;
    elsif p_batch.kind = 'store_new_item' then
      -- The catalog name and price are public. Never copy other notification bodies to the lock screen.
      preview := coalesce(nullif(btrim(left(regexp_replace(newest.message, '[[:cntrl:]]+', ' ', 'g'), 240)), ''), preview);
      if (newest.item_id ~ '^[A-Za-z0-9_-]{1,100}$'
          or newest.item_id = 'bgm-cucumbergirl&grilledegg-01') then
        destination := '/store-item.html?id=' || replace(newest.item_id, '&', '%26');
      end if;
    elsif p_batch.kind = 'admin_announcement' and newest.action_url = '/store.html' then
      destination := newest.action_url;
    end if;

    insert into private.mallinoi_push_deliveries (batch_id, installation_id, binding_id)
    select p_batch.id, d.id, d.binding_id from private.mallinoi_push_installations d
    where d.user_id = p_batch.recipient_id and d.enabled and d.expires_at > now()
      and private.mallinoi_push_session_valid(d.user_id, d.session_id);
  end if;

  update private.mallinoi_push_batches
  set title = headline, path = destination, body = preview, prepared_at = now()
  where id = p_batch.id;
end
$$;

commit;
