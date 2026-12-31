begin;

create schema if not exists private;

-- Receipts survive a lost purchase response so retries return the same reward.
create table if not exists private.winter_box_receipts (
  user_id uuid not null references public.profiles(id) on delete cascade,
  request_id uuid not null,
  reward_code text not null,
  primary key (user_id, request_id)
);

alter table private.winter_box_receipts enable row level security;
revoke all on private.winter_box_receipts from public, anon, authenticated, service_role;

create or replace function private.winter_box_rewards()
returns table(skin_code text, character_code text, skin_name text, display_order integer)
language sql
immutable
set search_path = ''
as $rewards$
  values
    ('paprikagirl-winter-coat', 'char-paprika-girl', '파프리카걸 · 겨울 코트', 1101),
    ('broccoli-winter-blue-puffer', 'char-brocolli', '브로콜리 알바생 · 파란 패딩', 1102),
    ('cucumbergirl-winter-cape', 'char-cucumber-girl', '오이소녀 · 눈꽃 케이프', 1103),
    ('cucumberboy-winter-anorak', 'char-cucumber-boy', '오이소년 · 겨울 아노락', 1104),
    ('cucumber-winter-knit', 'char-cucumber', '기본오이 · 포근한 니트', 1105),
    ('eggplant-boy-winter-duffle', 'char-eggplant', '가지소년 · 더플코트', 1106),
    ('avocado-winter-cafe', 'char-fat-avocado', '아보카도 · 겨울 카페룩', 1107),
    ('grilled-egg-winter-training', 'char-grilled-egg', '구운계란 형님 · 겨울 트레이닝복', 1108),
    ('potato-professor-winter-coat', 'char-egg-potato', '알감자 교수님 · 겨울 코트', 1109),
    ('teto-carrot-winter-rocker', 'char-teto-carrot', '테토당근 · 겨울 로커룩', 1110),
    ('tomatorito-winter-wool-jacket', 'char-tomato', '방울토마토리토 · 울 재킷', 1111);
$rewards$;

revoke all on function private.winter_box_rewards()
  from public, anon, authenticated, service_role;

create or replace function public.get_winter_box_status()
returns table(balance integer, owned_codes text[])
language plpgsql
stable
security definer
set search_path = ''
as $status$
declare
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null then
    raise exception 'AUTH_REQUIRED';
  end if;
  perform public.require_account_mfa();

  return query
  select coalesce(profile.pickles, 0), array(
    select reward.skin_code
    from private.winter_box_rewards() reward
    join public.user_character_skins owned
      on owned.user_id = profile.id and owned.skin_code = reward.skin_code
    order by reward.display_order
  )
  from public.profiles profile
  where profile.id = v_user_id;

  if not found then
    raise exception 'PROFILE_NOT_FOUND';
  end if;
end;
$status$;

create or replace function public.purchase_winter_box(p_request_id uuid)
returns table(balance integer, owned_codes text[], reward_code text)
language plpgsql
security definer
set search_path = ''
as $purchase$
declare
  v_user_id uuid := auth.uid();
  v_price constant integer := 1000;
  v_balance integer;
  v_reward_code text;
  v_reward record;
begin
  if v_user_id is null then
    raise exception 'AUTH_REQUIRED';
  end if;
  perform public.require_account_mfa();

  if p_request_id is null then
    raise exception 'REQUEST_ID_REQUIRED';
  end if;

  -- Standard store purchases lock this same row before spending.
  select coalesce(profile.pickles, 0)
  into v_balance
  from public.profiles profile
  where profile.id = v_user_id
  for update;
  if not found then
    raise exception 'PROFILE_NOT_FOUND';
  end if;

  select receipt.reward_code
  into v_reward_code
  from private.winter_box_receipts receipt
  where receipt.user_id = v_user_id and receipt.request_id = p_request_id;

  if not found then
    select reward.*
    into v_reward
    from private.winter_box_rewards() reward
    where not exists (
      select 1
      from public.user_character_skins owned
      where owned.user_id = v_user_id and owned.skin_code = reward.skin_code
    )
    order by pg_catalog.random()
    limit 1;
    if not found then
      raise exception 'ALL_COLLECTED';
    end if;
    if v_balance < v_price then
      raise exception 'NOT_ENOUGH_PICKLES';
    end if;

    v_reward_code := v_reward.skin_code;
    update public.profiles
    set pickles = v_balance - v_price
    where id = v_user_id;

    insert into public.user_character_skins (
      user_id, character_code, skin_code, skin_name, image_path, display_order, acquired_reason
    ) values (
      v_user_id, v_reward.character_code, v_reward_code, v_reward.skin_name,
      './images/skins/' || v_reward_code || '.png', v_reward.display_order, 'store_purchase'
    );

    insert into public.pickle_ledger (
      user_id, amount, reason_code, reason_label, description, awarded_on
    ) values (
      v_user_id, -v_price, 'store_purchase', '상점 구매',
      '겨울 에디션 랜덤 박스 구매 · ' || v_reward.skin_name, public.seoul_today()
    );

    insert into private.winter_box_receipts (user_id, request_id, reward_code)
    values (v_user_id, p_request_id, v_reward_code);
  end if;

  return query
  select status.balance, status.owned_codes, v_reward_code
  from public.get_winter_box_status() status;
end;
$purchase$;

revoke all on function public.get_winter_box_status()
  from public, anon, authenticated, service_role;
revoke all on function public.purchase_winter_box(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.get_winter_box_status(), public.purchase_winter_box(uuid)
  to authenticated;

notify pgrst, 'reload schema';
commit;
