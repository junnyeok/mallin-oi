-- Resolve public previews when leasing each delivery, including retries.
-- Keep title/comment text out of the stored batch so a later privacy change is respected.
begin;

create or replace function private.mallinoi_push_post_preview(p_batch private.mallinoi_push_batches)
returns text language sql stable set search_path = '' as $$
  with source as (
    select case
      when p_batch.kind in ('post_reaction_like', 'post_reaction_dislike') then p.title
      when p_batch.kind in ('post_comment', 'post_participant_comment') then
        regexp_replace(c.body, '\[emo:[a-z0-9-]+\]', '[이모티콘]', 'gi')
    end as value
    from public.posts p
    left join lateral (
      select n.comment_id, n.actor_user_id
      from private.mallinoi_push_events e
      join public.user_notifications n on n.id = e.notification_id
      where e.batch_id = p_batch.id and n.recipient_user_id = p_batch.recipient_id
        and n.post_id = p.id and n.notification_type = p_batch.kind and not n.is_read
        and p_batch.kind in ('post_comment', 'post_participant_comment')
      order by n.id desc
      limit 1
    ) newest on true
    left join public.post_comments c on c.id = newest.comment_id
      and c.post_id = p.id and c.author_id = newest.actor_user_id
    where p.id = p_batch.post_id and p.is_private is false
      and p_batch.kind in ('post_reaction_like', 'post_reaction_dislike', 'post_comment', 'post_participant_comment')
  ), normalized as (
    select nullif(btrim(regexp_replace(value, '[[:space:][:cntrl:]]+', ' ', 'g')), '') as value
    from source
  )
  select case when char_length(value) > 80
    then rtrim(left(value, 77)) || '...'
    else value
  end from normalized
$$;

revoke all on function private.mallinoi_push_post_preview(private.mallinoi_push_batches)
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
    select q.id
    from private.mallinoi_push_deliveries q
    join private.mallinoi_push_batches b on b.id = q.batch_id
    join private.mallinoi_push_installations d on d.id = q.installation_id and d.binding_id = q.binding_id
    where q.finished_at is null and q.next_attempt_at <= now()
      and q.attempts < 5 and (q.lease_until is null or q.lease_until <= now())
      and d.user_id = b.recipient_id and d.enabled and d.expires_at > now()
      and private.mallinoi_push_session_valid(d.user_id, d.session_id)
    order by q.next_attempt_at, q.id
    limit batch_limit for update of q skip locked
  ),
  leased as (
    update private.mallinoi_push_deliveries q
    set lease_id = gen_random_uuid(), lease_until = now() + interval '2 minutes', attempts = q.attempts + 1
    from candidates c where q.id = c.id
    returning q.*
  )
  select q.id, q.lease_id, d.platform, d.token, d.environment, b.title,
    coalesce(private.mallinoi_push_post_preview(b), b.body), b.path, b.id
  from leased q
  join private.mallinoi_push_batches b on b.id = q.batch_id
  join private.mallinoi_push_installations d on d.id = q.installation_id and d.binding_id = q.binding_id;
end
$$;

commit;
