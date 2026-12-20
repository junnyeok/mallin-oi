begin;

-- Existing public videos can have a lightweight first-frame image without rewriting their posts.
create table if not exists public.post_video_previews (
  post_id bigint not null references public.posts(id) on delete cascade,
  video_url text not null check (
    video_url ~ '^https://media[.]mallin-oi[.]com/post-video/[0-9a-f-]{36}/[0-9a-f-]{36}[.](mp4|mov|webm|m4v)$'
  ),
  poster_data_url text not null check (
    char_length(poster_data_url) <= 64000
    and poster_data_url ~ '^data:image/jpeg;base64,/9j/[A-Za-z0-9+/]*={0,2}$'
    and (char_length(poster_data_url) - char_length('data:image/jpeg;base64,')) % 4 = 0
  ),
  primary key (post_id, video_url)
);

alter table public.post_video_previews enable row level security;
revoke all on public.post_video_previews from public, anon, authenticated;

create or replace function public.get_post_video_previews(p_post_id bigint)
returns table (video_url text, poster_data_url text)
language sql
stable
security definer
set search_path = ''
as $$
  select preview.video_url, preview.poster_data_url
  from public.post_video_previews as preview
  join public.posts as post on post.id = preview.post_id
  where preview.post_id = p_post_id
    and post.is_private is false
    and post.media_items @> pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('type', 'video', 'url', preview.video_url)
    );
$$;

revoke all on function public.get_post_video_previews(bigint) from public, anon, authenticated;
grant execute on function public.get_post_video_previews(bigint) to anon, authenticated;

notify pgrst, 'reload schema';
commit;
