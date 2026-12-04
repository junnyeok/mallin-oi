-- 2026-12-04 (KST): 브로콜리 알바생 편의점 스킨을 558피클에 등록한다.
-- 운영 구매 함수의 해당 상품 분기만 추가하고 기존 데이터와 권한을 보존한다.
begin;

do $broccoli_convenience_skin$
declare
  item_id constant text := 'skin-broccoli-convenience-01';
  purchase_function constant regprocedure := to_regprocedure('public.purchase_store_item(text)');
  purchase_anchors constant text[] := array[
    $price$  elsif p_item_id = 'skin-paprikagirl-01' then
    v_price := 544;$price$,
    $balance$    if p_item_id = 'skin-paprikagirl-01' then
      v_can_bypass_store_balance := false;$balance$,
    $topup$      if p_item_id = 'skin-paprikagirl-01' then
        v_is_auto_topup_admin := false;$topup$,
    $inventory$  elsif p_item_id = 'skin-paprikagirl-01' then
    insert into public.user_character_skins ($inventory$,
    $message$      when p_item_id = 'skin-paprikagirl-01'
        then '치어리더 파프리카걸 구매가 완료됐어.$message$
  ];
  purchase_additions constant text[] := array[
    $price$  elsif p_item_id = 'skin-broccoli-convenience-01' then
    v_price := 558;
    v_name := '브로콜리 알바생 편의점 스킨';
    v_category := 'skin';
    v_required_character_code := 'char-brocolli';
    v_required_character_name := '브로콜리 알바생';

$price$,
    $balance$    if p_item_id = 'skin-broccoli-convenience-01' then
      v_can_bypass_store_balance := false;
    end if;

$balance$,
    $topup$      if p_item_id = 'skin-broccoli-convenience-01' then
        v_is_auto_topup_admin := false;
      end if;

$topup$,
    $inventory$  elsif p_item_id = 'skin-broccoli-convenience-01' then
    insert into public.user_character_skins (
      user_id, character_code, skin_code, skin_name, image_path, display_order, acquired_reason
    )
    values (
      v_user_id,
      'char-brocolli',
      'char-brocolli-convenience',
      '브로콜리 알바생 편의점 스킨',
      './images/skins/broccoli-convenience-store.png',
      802,
      'store_purchase'
    )
    on conflict (user_id, skin_code) do nothing;

$inventory$,
    $message$      when p_item_id = 'skin-broccoli-convenience-01'
        then '브로콜리 알바생 편의점 스킨 구매가 완료됐어. 558피클이 차감됐고 브로콜리 알바생 스킨 인벤토리에서 착용할 수 있어.'
$message$
  ];
  definition_before text;
  definition_after text;
  purchase_security_before text[];
  purchase_security_after text[];
  anchor text;
  branch_index integer;
begin
  if purchase_function is null or to_regprocedure('public.enforce_equipped_character_ownership()') is null
     or to_regclass('public.profiles') is null or to_regclass('public.user_characters') is null
     or to_regclass('public.user_store_items') is null or to_regclass('public.user_character_skins') is null
     or to_regclass('public.pickle_ledger') is null then
    raise exception 'BROCCOLI_CONVENIENCE_DEPENDENCY_MISSING';
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.user_store_items'::regclass and contype = 'u'
      and pg_get_constraintdef(oid) = 'UNIQUE (user_id, item_id)'
  ) or not exists (
    select 1 from pg_constraint
    where conrelid = 'public.user_character_skins'::regclass and contype = 'u'
      and pg_get_constraintdef(oid) = 'UNIQUE (user_id, skin_code)'
  ) then
    raise exception 'BROCCOLI_CONVENIENCE_UNIQUE_CONSTRAINT_MISSING';
  end if;

  if not exists (
    select 1 from pg_trigger
    where tgrelid = 'public.profiles'::regclass
      and tgname = 'trg_enforce_equipped_character_ownership'
      and tgfoid = 'public.enforce_equipped_character_ownership()'::regprocedure
      and tgenabled <> 'D' and not tgisinternal
  ) or position('join public.user_characters c' in pg_get_functiondef(
    'public.enforce_equipped_character_ownership()'::regprocedure)) = 0
     or position('c.character_code = s.character_code' in pg_get_functiondef(
    'public.enforce_equipped_character_ownership()'::regprocedure)) = 0
     or position('s.image_path = new.equipped_character_image_url' in pg_get_functiondef(
    'public.enforce_equipped_character_ownership()'::regprocedure)) = 0 then
    raise exception 'BROCCOLI_CONVENIENCE_EQUIP_TRIGGER_MISMATCH';
  end if;

  if exists (
    select 1 from public.user_store_items usi
    where usi.item_id = 'skin-broccoli-convenience-01'
      and (usi.item_name is distinct from '브로콜리 알바생 편의점 스킨'
        or usi.item_category is distinct from 'skin' or usi.purchase_price is distinct from 558)
  ) or exists (
    select 1 from public.user_character_skins s
    where s.skin_code = 'char-brocolli-convenience'
      and (s.character_code is distinct from 'char-brocolli'
        or s.skin_name is distinct from '브로콜리 알바생 편의점 스킨'
        or s.image_path is distinct from './images/skins/broccoli-convenience-store.png'
        or s.display_order is distinct from 802)
  ) then
    raise exception 'BROCCOLI_CONVENIENCE_ID_CONFLICT';
  end if;

  select pg_get_functiondef(oid), array[proowner::text, proacl::text, prosecdef::text, proconfig::text]
  into definition_before, purchase_security_before
  from pg_proc where oid = purchase_function;
  definition_after := definition_before;

  if position(item_id in definition_before) = 0 then
    for branch_index in 1..array_length(purchase_anchors, 1) loop
      anchor := purchase_anchors[branch_index];
      if (length(definition_after) - length(replace(definition_after, anchor, ''))) / length(anchor) <> 1 then
        raise exception 'BROCCOLI_CONVENIENCE_PURCHASE_ANCHOR_MISMATCH: %', branch_index;
      end if;
      definition_after := replace(definition_after, anchor, purchase_additions[branch_index] || anchor);
    end loop;
  end if;

  foreach anchor in array purchase_additions loop
    if position(anchor in definition_after) = 0 then
      raise exception 'BROCCOLI_CONVENIENCE_PURCHASE_BRANCH_MISMATCH';
    end if;
  end loop;

  if position('for update' in lower(definition_after)) = 0
     or position('if v_exists then' in definition_after) = 0
     or position('and character_code = v_required_character_code' in definition_after) = 0
     or position('set pickles = coalesce(pickles, 0) - v_price' in definition_after) = 0
     or position('and coalesce(pickles, 0) >= v_price' in definition_after) = 0
     or position('v_charged_amount := v_price' in definition_after) = 0
     or position('insert into public.pickle_ledger' in definition_after) = 0
     or position('-v_charged_amount' in definition_after) = 0
     or position($reason$'store_purchase'$reason$ in definition_after) = 0 then
    raise exception 'BROCCOLI_CONVENIENCE_PURCHASE_VERIFY_FAILED';
  end if;

  if definition_after is distinct from definition_before then
    execute definition_after;
  end if;

  select array[proowner::text, proacl::text, prosecdef::text, proconfig::text]
  into purchase_security_after
  from pg_proc where oid = purchase_function;
  if purchase_security_after is distinct from purchase_security_before then
    raise exception 'BROCCOLI_CONVENIENCE_SECURITY_MISMATCH';
  end if;
end;
$broccoli_convenience_skin$;

commit;
