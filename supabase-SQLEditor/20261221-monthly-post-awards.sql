-- 2026-12-21 (KST): 모든 공개 게시글을 매달 베스트 게시글 시상 대상으로 통합한다.
-- 새 글은 일반 분류로 저장하고, 기존 분류 값과 시상·원장은 그대로 유지한다.
-- 기존 RPC 이름과 순위, 지급 금액, 월말 12시(KST) 실행 일정 및 중복 지급 방지 키를 유지한다.
begin;

alter table public.posts
  drop constraint if exists posts_category_check;

alter table public.posts
  add constraint posts_category_check
  check (category in ('study', 'work', 'event', 'career', 'general'));

alter table public.posts
  alter column category set default 'general';

create or replace function public.get_career_monthly_best(
  p_award_month date default null,
  p_limit integer default 5
)
returns table (
  rank_no integer,
  post_id bigint,
  author_id uuid,
  author_nickname text,
  post_title text,
  created_at timestamptz,
  media_items jsonb,
  views integer,
  likes_count bigint,
  fresh_count bigint,
  comment_count bigint,
  score bigint
)
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  with month_bounds as (
    select
      date_trunc(
        'month',
        coalesce(p_award_month, timezone('Asia/Seoul', now())::date)
      )::date as award_month
  ),
  reaction_counts as (
    select
      reaction.post_id,
      count(*) filter (where reaction.reaction_type = 'like')::bigint
        as likes_count,
      count(*) filter (where reaction.reaction_type = 'dislike')::bigint
        as fresh_count
    from public.post_reactions reaction
    group by reaction.post_id
  ),
  comment_counts as (
    select
      comment.post_id,
      count(*)::bigint as comment_count
    from public.post_comments comment
    group by comment.post_id
  ),
  scored as (
    select
      post.id as post_id,
      post.author_id,
      post.author_nickname,
      post.title as post_title,
      post.created_at,
      post.media_items,
      greatest(coalesce(post.views, 0), 0)::integer as views,
      coalesce(reaction.likes_count, 0)::bigint as likes_count,
      coalesce(reaction.fresh_count, 0)::bigint as fresh_count,
      coalesce(comment.comment_count, 0)::bigint as comment_count
    from public.posts post
    join public.profiles profile
      on profile.id = post.author_id
    cross join month_bounds bounds
    left join reaction_counts reaction
      on reaction.post_id = post.id
    left join comment_counts comment
      on comment.post_id = post.id
    where not coalesce(post.is_private, false)
      and post.created_at >= (
        bounds.award_month::timestamp at time zone 'Asia/Seoul'
      )
      and post.created_at < (
        (bounds.award_month + interval '1 month')::timestamp
          at time zone 'Asia/Seoul'
      )
  ),
  ranked as (
    select
      scored.*,
      (
        scored.views
        + scored.likes_count
        + scored.fresh_count
        + scored.comment_count
      )::bigint as score
    from scored
  )
  select
    (
      row_number() over (
        order by
          ranked.score desc,
          ranked.views desc,
          ranked.likes_count desc,
          ranked.fresh_count desc,
          ranked.comment_count desc,
          ranked.created_at desc,
          ranked.post_id desc
      )
    )::integer as rank_no,
    ranked.post_id,
    ranked.author_id,
    ranked.author_nickname,
    ranked.post_title,
    ranked.created_at,
    ranked.media_items,
    ranked.views,
    ranked.likes_count,
    ranked.fresh_count,
    ranked.comment_count,
    ranked.score
  from ranked
  order by
    ranked.score desc,
    ranked.views desc,
    ranked.likes_count desc,
    ranked.fresh_count desc,
    ranked.comment_count desc,
    ranked.created_at desc,
    ranked.post_id desc
  limit greatest(0, least(coalesce(p_limit, 5), 100));
$$;

revoke all on function public.get_career_monthly_best(date, integer)
  from public;
grant execute on function public.get_career_monthly_best(date, integer)
  to anon, authenticated;

create or replace function public.execute_career_monthly_awards(
  p_award_month date
)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_award_month date := date_trunc('month', p_award_month)::date;
  v_awarded_on date;
  v_existing_count integer;
  v_award_count integer := 0;
  v_reward_amount integer;
  v_winner record;
begin
  if p_award_month is null then
    raise exception '시상 연월이 필요해.';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'career-monthly-awards:' || v_award_month::text,
      0
    )
  );

  select run.award_count
    into v_existing_count
  from public.career_monthly_award_runs run
  where run.award_month = v_award_month;

  if found then
    return v_existing_count;
  end if;

  if exists (
    select 1
    from public.career_monthly_awards award
    where award.award_month = v_award_month
  ) or exists (
    select 1
    from public.pickle_ledger ledger
    where ledger.reason_code = 'career_monthly_award'
      and ledger.award_month = v_award_month
  ) then
    raise exception 'CAREER_MONTHLY_AWARD_PARTIAL_STATE month=%',
      v_award_month;
  end if;

  v_awarded_on := (
    v_award_month + interval '1 month - 1 day'
  )::date;

  for v_winner in
    select *
    from public.get_career_monthly_best(v_award_month, 3)
    order by rank_no
  loop
    v_reward_amount := case v_winner.rank_no
      when 1 then 1000
      when 2 then 500
      when 3 then 250
    end;

    insert into public.career_monthly_awards (
      award_month,
      rank_no,
      post_id,
      user_id,
      author_nickname,
      post_title,
      score,
      views,
      likes_count,
      fresh_count,
      comment_count,
      reward_amount
    )
    values (
      v_award_month,
      v_winner.rank_no,
      v_winner.post_id,
      v_winner.author_id,
      v_winner.author_nickname,
      v_winner.post_title,
      v_winner.score,
      v_winner.views,
      v_winner.likes_count,
      v_winner.fresh_count,
      v_winner.comment_count,
      v_reward_amount
    );

    update public.profiles profile
    set
      pickles = coalesce(profile.pickles, 0) + v_reward_amount,
      updated_at = clock_timestamp()
    where profile.id = v_winner.author_id;

    if not found then
      raise exception 'CAREER_MONTHLY_AWARD_PROFILE_MISSING user=%',
        v_winner.author_id;
    end if;

    insert into public.pickle_ledger (
      user_id,
      amount,
      reason_code,
      reason_label,
      description,
      source_post_id,
      source_comment_id,
      awarded_on,
      award_month,
      award_rank
    )
    values (
      v_winner.author_id,
      v_reward_amount,
      'career_monthly_award',
      '매달 베스트 게시글 시상',
      format(
        '%s년 %s월 매달 베스트 게시글 %s위 시상',
        extract(year from v_award_month)::integer,
        extract(month from v_award_month)::integer,
        v_winner.rank_no
      ),
      v_winner.post_id,
      null,
      v_awarded_on,
      v_award_month,
      v_winner.rank_no
    );

    v_award_count := v_award_count + 1;
  end loop;

  insert into public.career_monthly_award_runs (
    award_month,
    award_count,
    completed_at
  )
  values (
    v_award_month,
    v_award_count,
    clock_timestamp()
  );

  return v_award_count;
end;
$$;

revoke all on function public.execute_career_monthly_awards(date)
  from public, anon, authenticated, service_role;

commit;
