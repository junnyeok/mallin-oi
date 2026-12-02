create schema if not exists private;

create table if not exists private.post_video_upload_budget (
  hour_start timestamptz not null,
  owner_id uuid not null,
  reserved_bytes bigint not null,
  reserved_count integer not null,
  primary key (hour_start, owner_id)
);

alter table private.post_video_upload_budget enable row level security;
revoke all on private.post_video_upload_budget from public, anon, authenticated;

create or replace function public.reserve_post_video_upload(p_owner uuid, p_bytes integer)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hour timestamptz := date_trunc('hour', statement_timestamp());
  v_reserved boolean;
begin
  if p_owner is null or p_bytes is null or p_bytes not between 1 and 104857600 then
    return false;
  end if;

  insert into private.post_video_upload_budget as budget
    (hour_start, owner_id, reserved_bytes, reserved_count)
  values (v_hour, p_owner, p_bytes, 1)
  on conflict (hour_start, owner_id) do update
    set reserved_bytes = budget.reserved_bytes + excluded.reserved_bytes,
        reserved_count = budget.reserved_count + 1
    where budget.reserved_bytes + excluded.reserved_bytes <= 524288000
      and budget.reserved_count < 20;

  v_reserved := found;
  delete from private.post_video_upload_budget where hour_start < v_hour - interval '1 day';
  return v_reserved;
end;
$$;

revoke execute on function public.reserve_post_video_upload(uuid, integer) from public, anon, authenticated;
grant execute on function public.reserve_post_video_upload(uuid, integer) to service_role;

create or replace function public.post_video_is_referenced(p_path text, p_url text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when nullif(p_path, '') is null or nullif(p_url, '') is null then true
    else exists (
      select 1
      from public.posts as post
      where post.media_items @> jsonb_build_array(jsonb_build_object('path', p_path))
         or post.media_items @> jsonb_build_array(jsonb_build_object('url', p_url))
         or post.media_items @> jsonb_build_array(jsonb_build_object('originalUrl', p_url))
         or strpos(post.body, split_part(p_path, '/', 3)) > 0
    )
  end;
$$;

revoke execute on function public.post_video_is_referenced(text, text) from public, anon, authenticated;
grant execute on function public.post_video_is_referenced(text, text) to service_role;
