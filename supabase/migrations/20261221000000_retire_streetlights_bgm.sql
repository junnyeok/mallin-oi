-- 2026-12-21 (KST): 가지소년 BGM 판매 및 사용 종료, 구매자에게 532피클 보상.
begin;

-- 구매 RPC와 동일한 순서로 잠금을 확보하여 정산 중 신규 구매를 막는다.
set local lock_timeout = '8s';
lock table public.profiles in exclusive mode;
lock table public.user_store_items in share row exclusive mode;

do $block_streetlights_purchase$
declare
  purchase_function constant regprocedure := to_regprocedure('public.purchase_store_item(text)');
  price_branch constant text := $anchor$  if p_item_id = 'emo-basic-01' then$anchor$;
  retired_guard constant text := $guard$  if p_item_id = 'bgm-eggplant-01' then
    return query
    select false, '판매가 종료된 상품이야.',
      coalesce((select p.pickles from public.profiles p where p.id = v_user_id), 0);
    return;
  end if;

$guard$;
  definition_before text;
  security_before text[];
  security_after text[];
begin
  if purchase_function is null then
    raise exception 'STORE_PURCHASE_FUNCTION_MISSING';
  end if;

  select pg_get_functiondef(oid), array[proowner::text, proacl::text, prosecdef::text, proconfig::text]
  into definition_before, security_before
  from pg_proc where oid = purchase_function;

  if position(retired_guard in definition_before) = 0 then
    if (length(definition_before) - length(replace(definition_before, price_branch, '')))
       / length(price_branch) <> 2 then
      raise exception 'STORE_PURCHASE_PRICE_BRANCH_MISMATCH';
    end if;

    -- 첫 번째 분기는 가격 결정이며 두 번째 분기는 이모티콘 지급 분기다.
    execute overlay(definition_before placing retired_guard
      from position(price_branch in definition_before) for 0);
  end if;

  select array[proowner::text, proacl::text, prosecdef::text, proconfig::text]
  into security_after
  from pg_proc where oid = purchase_function;

  if position(retired_guard || price_branch in pg_get_functiondef(purchase_function)) = 0
     or security_after is distinct from security_before
     or pg_get_function_result(purchase_function) <> 'TABLE(success boolean, message text, balance integer)'
     or not (select prosecdef from pg_proc where oid = purchase_function)
     or has_function_privilege('anon', purchase_function, 'execute')
     or not has_function_privilege('authenticated', purchase_function, 'execute') then
    raise exception 'STORE_PURCHASE_RETIREMENT_VERIFY_FAILED';
  end if;
end;
$block_streetlights_purchase$;

-- 보유 기록을 삭제하기 전에 운영 기록으로 보관한다.
-- 같은 계정에 같은 상품 보상을 두 번 지급하지 않는다.
create schema if not exists private;
create table if not exists private.retired_store_bgm_settlements (
  user_id uuid not null references auth.users(id) on delete cascade,
  item_id text not null,
  item_name text not null,
  awarded_pickles integer not null check (awarded_pickles >= 0),
  store_row jsonb not null,
  previous_selected_track_ids jsonb,
  previous_current_track_id text,
  previous_featured_bgm_item_id text,
  settled_at timestamptz not null default now(),
  primary key (user_id, item_id)
);
alter table private.retired_store_bgm_settlements enable row level security;
revoke all on table private.retired_store_bgm_settlements from public, anon, authenticated;

do $validate_streetlights_owners$
begin
  if exists (
    select 1
    from public.user_store_items s
    left join public.profiles p on p.id = s.user_id
    where s.item_id = 'bgm-eggplant-01'
      and (s.item_name is distinct from 'Where the Streetlights Quit'
        or s.item_category is distinct from 'bgm'
        or s.purchase_price is distinct from 532
        or p.id is null)
  ) then
    raise exception 'STREETLIGHTS_PURCHASE_RECORD_MISMATCH';
  end if;
end;
$validate_streetlights_owners$;

create temporary table retired_streetlights_new_settlements on commit drop as
select s.user_id, s.item_id, s.item_name, s.purchase_price as awarded_pickles,
  to_jsonb(s) as store_row, p.bgm_selected_track_ids as previous_selected_track_ids,
  p.bgm_current_track_id as previous_current_track_id,
  p.profile_featured_bgm_item_id as previous_featured_bgm_item_id
from public.user_store_items s
join public.profiles p on p.id = s.user_id
where s.item_id = 'bgm-eggplant-01'
  and not exists (
    select 1 from private.retired_store_bgm_settlements archived
    where archived.user_id = s.user_id and archived.item_id = s.item_id
  );

insert into private.retired_store_bgm_settlements (
  user_id, item_id, item_name, awarded_pickles, store_row, previous_selected_track_ids,
  previous_current_track_id, previous_featured_bgm_item_id
)
select user_id, item_id, item_name, awarded_pickles, store_row, previous_selected_track_ids,
  previous_current_track_id, previous_featured_bgm_item_id
from pg_temp.retired_streetlights_new_settlements;

update public.profiles p
set pickles = coalesce(p.pickles, 0) + s.awarded_pickles, updated_at = now()
from pg_temp.retired_streetlights_new_settlements s
where p.id = s.user_id;

insert into public.pickle_ledger (user_id, amount, reason_code, reason_label, description, awarded_on)
select user_id, awarded_pickles, 'event_grant', 'BGM 판매 종료 보상',
  item_name || ' 판매 종료로 피클을 지급했어요.', public.seoul_today()
from pg_temp.retired_streetlights_new_settlements;

-- 기존 알림 트리거를 통해 구매자 계정의 알림 및 등록 기기 푸시에 전달한다.
insert into public.user_notifications (
  recipient_user_id, actor_user_id, actor_nickname, notification_type, title, message, action_url, metadata
)
select user_id, user_id, '말린오이 상점', 'admin_announcement',
  item_name || ' 판매 종료 · 532피클 지급',
  item_name || ' BGM의 판매와 사용이 종료됐어요. 인벤토리에서 상품을 회수하고 구매 금액 532피클을 돌려줬어요.',
  '/profile-history.html',
  jsonb_build_object('event', 'store_bgm_retirement_20261221',
    'item_id', item_id, 'awarded_pickles', awarded_pickles)
from pg_temp.retired_streetlights_new_settlements;

-- 재생목록은 카탈로그의 트랙 ID를, 대표 BGM은 상점 상품 ID를 저장한다.
-- 기존 앱이 낡은 설정을 동기화하더라도 판매 종료 트랙만 제외하며 나머지 순서를 유지한다.
create or replace function private.remove_retired_streetlights_bgm_preferences()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if jsonb_typeof(new.bgm_selected_track_ids) = 'array' then
    new.bgm_selected_track_ids := new.bgm_selected_track_ids - array['mallin-oi-eggplant-01', 'bgm-eggplant-01'];
  elsif new.bgm_selected_track_ids in ('"mallin-oi-eggplant-01"'::jsonb, '"bgm-eggplant-01"'::jsonb) then
    new.bgm_selected_track_ids := '[]'::jsonb;
  end if;

  if new.bgm_current_track_id in ('mallin-oi-eggplant-01', 'bgm-eggplant-01') then
    new.bgm_current_track_id := case
      when jsonb_typeof(new.bgm_selected_track_ids) = 'array'
        then nullif(btrim(new.bgm_selected_track_ids ->> 0), '')
      when jsonb_typeof(new.bgm_selected_track_ids) = 'string'
        then nullif(btrim(new.bgm_selected_track_ids #>> '{}'), '')
      else null
    end;
  end if;

  return new;
end;
$$;
revoke all on function private.remove_retired_streetlights_bgm_preferences()
from public, anon, authenticated;

drop trigger if exists remove_retired_streetlights_bgm_preferences on public.profiles;
create trigger remove_retired_streetlights_bgm_preferences
before insert or update of bgm_selected_track_ids, bgm_current_track_id on public.profiles
for each row execute function private.remove_retired_streetlights_bgm_preferences();

update public.profiles
set bgm_selected_track_ids = bgm_selected_track_ids,
  bgm_current_track_id = bgm_current_track_id, updated_at = now()
where (jsonb_typeof(bgm_selected_track_ids) = 'array'
        and bgm_selected_track_ids ?| array['mallin-oi-eggplant-01', 'bgm-eggplant-01'])
  or bgm_selected_track_ids in ('"mallin-oi-eggplant-01"'::jsonb, '"bgm-eggplant-01"'::jsonb)
  or bgm_current_track_id in ('mallin-oi-eggplant-01', 'bgm-eggplant-01');

update public.profiles
set profile_featured_bgm_item_id = null, updated_at = now()
where profile_featured_bgm_item_id = 'bgm-eggplant-01';

-- 보관 없이 구매 기록을 삭제하지 않으며 이전 구매 피클 내역은 그대로 둔다.
do $require_archived_streetlights_owners$
begin
  if exists (
    select 1 from public.user_store_items s
    where s.item_id = 'bgm-eggplant-01'
      and not exists (
        select 1 from private.retired_store_bgm_settlements archived
        where archived.user_id = s.user_id and archived.item_id = s.item_id
      )
  ) then
    raise exception 'STREETLIGHTS_PURCHASE_ARCHIVE_MISSING';
  end if;
end;
$require_archived_streetlights_owners$;

delete from public.user_store_items where item_id = 'bgm-eggplant-01';

-- 이전 구매 함수나 대표 BGM RPC가 이미 실행 중이더라도 커밋 이후 재지급하지 못한다.
alter table public.user_store_items drop constraint if exists user_store_items_no_streetlights_bgm;
alter table public.user_store_items add constraint user_store_items_no_streetlights_bgm
check (item_id <> 'bgm-eggplant-01');

alter table public.profiles drop constraint if exists profiles_no_streetlights_featured_bgm;
alter table public.profiles add constraint profiles_no_streetlights_featured_bgm
check (profile_featured_bgm_item_id is distinct from 'bgm-eggplant-01');

alter table public.profiles drop constraint if exists profiles_no_streetlights_bgm_preferences;
alter table public.profiles add constraint profiles_no_streetlights_bgm_preferences
check (
  bgm_current_track_id is distinct from 'mallin-oi-eggplant-01'
  and bgm_current_track_id is distinct from 'bgm-eggplant-01'
  and bgm_selected_track_ids is distinct from '"mallin-oi-eggplant-01"'::jsonb
  and bgm_selected_track_ids is distinct from '"bgm-eggplant-01"'::jsonb
  and not (jsonb_typeof(bgm_selected_track_ids) = 'array'
    and bgm_selected_track_ids ?| array['mallin-oi-eggplant-01', 'bgm-eggplant-01'])
);

commit;
