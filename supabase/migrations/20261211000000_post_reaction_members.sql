create or replace function public.get_post_reaction_members(
  p_post_id bigint,
  p_secret_password text default null,
  p_reaction_type text default null,
  p_offset integer default 0,
  p_limit integer default 50
)
returns table (
  id uuid,
  nickname text,
  profile_image_url text,
  equipped_character_image_url text,
  equipped_character_effect_item_id text,
  equipped_profile_background_item_id text,
  equipped_profile_frame_item_id text,
  reaction_type text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  viewer_id uuid := auth.uid();
begin
  if p_reaction_type not in ('like', 'dislike')
     or p_offset is null or p_offset < 0
     or p_limit is null or p_limit not between 1 and 100 then
    raise exception 'Invalid reaction list parameters' using errcode = '22023';
  end if;

  if not exists (
    select 1
    from public.get_post_detail(p_post_id, p_secret_password) as post
    where post.is_unlocked
      and not exists (
        select 1 from public.community_member_blocks as block
        where block.member_id = viewer_id and block.blocked_id = post.author_id
      )
  ) then
    raise exception 'Post unavailable' using errcode = '42501';
  end if;

  return query
    select profile.id, profile.nickname::text, profile.profile_image_url::text,
           profile.equipped_character_image_url::text, profile.equipped_character_effect_item_id::text,
           profile.equipped_profile_background_item_id::text, profile.equipped_profile_frame_item_id::text,
           reaction.reaction_type::text
    from public.post_reactions as reaction
    join public.public_profiles as profile on profile.id = reaction.user_id
    where reaction.post_id = p_post_id
      and (p_reaction_type is null or reaction.reaction_type = p_reaction_type)
      and not exists (
        select 1 from public.community_member_blocks as block
        where block.member_id = viewer_id and block.blocked_id = reaction.user_id
      )
    order by reaction.updated_at desc, reaction.id desc
    limit p_limit offset p_offset;
end;
$$;

revoke all on function public.get_post_reaction_members(bigint, text, text, integer, integer) from public;
grant execute on function public.get_post_reaction_members(bigint, text, text, integer, integer) to anon, authenticated;
