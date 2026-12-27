-- Minimal baseline inbox for exercising the production migration and local preview.
create function public.get_my_notifications_current(
  p_offset integer default 0,
  p_limit integer default 10,
  p_unread_only boolean default false
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_limit integer := least(greatest(coalesce(p_limit, 10), 1), 100);
  v_unread_only boolean := coalesce(p_unread_only, false);
  v_total_count bigint;
  v_items jsonb;
begin
  select count(*) into v_total_count
  from public.user_notifications n
  where n.recipient_user_id = v_user_id
    and (not v_unread_only or n.is_read = false);

  with source_rows as (
    select n.id, n.post_id, n.comment_id, n.notification_type, n.title, n.message, n.action_url,
      n.item_id, n.is_read, n.created_at, coalesce(p.nickname, n.actor_nickname) as actor_nickname
    from public.user_notifications n
    left join public.profiles p on p.id = n.actor_user_id
    where n.recipient_user_id = v_user_id
      and (not v_unread_only or n.is_read = false)
    order by n.created_at desc, n.id desc
    offset v_offset
    limit v_limit
  )
  select coalesce(jsonb_agg(to_jsonb(source_rows) order by created_at desc, id desc), '[]'::jsonb)
    into v_items
  from source_rows;

  return jsonb_build_object('count', v_total_count, 'items', v_items);
end
$$;

revoke all on function public.get_my_notifications_current(integer, integer, boolean) from public, anon;
grant execute on function public.get_my_notifications_current(integer, integer, boolean) to authenticated;
