create or replace function public.is_public_post_video(p_key text, p_author uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.posts p
    where p.author_id = p_author
      and p.is_private is false
      and nullif(p.secret_password_hash, '') is null
      and p.media_items @> pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object(
          'type', 'video', 'path', p_key,
          'url', 'https://media.mallin-oi.com/post-video/' || pg_catalog.substr(p_key, 7)
        )
      )
  );
$$;

revoke all on function public.is_public_post_video(text, uuid) from public;
grant execute on function public.is_public_post_video(text, uuid) to anon, authenticated;
