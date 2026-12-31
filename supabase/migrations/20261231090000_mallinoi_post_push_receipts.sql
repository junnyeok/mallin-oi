begin;

-- A system alert can be tapped after its delivery batch has been pruned.
-- Retain this link for exactly as long as the associated inbox notification.
create table private.mallinoi_post_push_receipts (
  notification_id bigint primary key references public.user_notifications(id) on delete cascade,
  batch_id uuid not null
);

create index mallinoi_post_push_receipts_batch_idx
  on private.mallinoi_post_push_receipts (batch_id, notification_id);

alter table private.mallinoi_post_push_receipts enable row level security;
revoke all on private.mallinoi_post_push_receipts from public, anon, authenticated, service_role;

create function private.record_mallinoi_post_push_receipt()
returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into private.mallinoi_post_push_receipts (notification_id, batch_id)
  select n.id, b.id
  from private.mallinoi_push_batches b
  join public.user_notifications n
    on n.recipient_user_id = b.recipient_id and n.notification_type = b.kind
    and n.post_id = b.post_id
  where b.id = new.batch_id and n.id = new.notification_id
    and b.post_id > 0
    and b.kind in ('post_comment', 'post_participant_comment', 'post_reaction_like', 'post_reaction_dislike')
  on conflict (notification_id) do nothing;

  return new;
end
$$;

revoke all on function private.record_mallinoi_post_push_receipt()
from public, anon, authenticated, service_role;

create trigger record_mallinoi_post_push_receipt
  after insert on private.mallinoi_push_events for each row
  execute function private.record_mallinoi_post_push_receipt();

insert into private.mallinoi_post_push_receipts (notification_id, batch_id)
select e.notification_id, e.batch_id
from private.mallinoi_push_events e
join private.mallinoi_push_batches b on b.id = e.batch_id
join public.user_notifications n on n.id = e.notification_id
  and n.recipient_user_id = b.recipient_id and n.notification_type = b.kind
  and n.post_id = b.post_id
where b.post_id > 0
  and b.kind in ('post_comment', 'post_participant_comment', 'post_reaction_like', 'post_reaction_dislike')
on conflict (notification_id) do nothing;

create function public.open_mallinoi_post_push(p_batch_id uuid)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  recipient uuid := auth.uid();
  destination jsonb;
begin
  if recipient is null or p_batch_id is null then
    return null;
  end if;
  perform public.require_account_mfa();

  with owned as materialized (
    select n.id, n.post_id, n.notification_type, n.comment_id
    from private.mallinoi_post_push_receipts r
    join public.user_notifications n on n.id = r.notification_id
    where r.batch_id = p_batch_id and n.recipient_user_id = recipient
      and n.post_id > 0
      and n.notification_type in
        ('post_comment', 'post_participant_comment', 'post_reaction_like', 'post_reaction_dislike')
  ), target as (
    select o.post_id, o.notification_type
    from owned o
    order by o.id desc
    limit 1
  ), marked as (
    update public.user_notifications n
    set is_read = true, read_at = statement_timestamp()
    from owned o join target t
      on t.post_id = o.post_id and t.notification_type = o.notification_type
    where n.id = o.id and n.recipient_user_id = recipient
      and n.post_id = o.post_id and n.notification_type = o.notification_type
      and not n.is_read
  )
  select jsonb_build_object(
    'kind', case t.notification_type
      when 'post_reaction_like' then 'like'
      when 'post_reaction_dislike' then 'dislike'
      else 'comment'
    end,
    'post_id', t.post_id::text,
    'comment_id', (
      select c.id::text
      from owned o
      join public.post_comments c on c.id = o.comment_id and c.post_id = o.post_id
      where o.post_id = t.post_id and o.notification_type = t.notification_type
        and t.notification_type in ('post_comment', 'post_participant_comment')
      order by o.id desc
      limit 1
    )
  ) into destination
  from target t;

  return destination;
end
$$;

revoke all on function public.open_mallinoi_post_push(uuid) from public, anon, authenticated, service_role;
grant execute on function public.open_mallinoi_post_push(uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
