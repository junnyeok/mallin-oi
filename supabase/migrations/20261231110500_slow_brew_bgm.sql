-- 2026-12-31 (KST): Slow Brew BGM을 641피클에 등록한다.
-- 기존 구매 함수의 상품 분기만 추가하며 BGM 인벤토리와 대표 BGM 소유권을 공유한다.
begin;

do $slow_brew_bgm$
declare
  target_item_id constant text := 'bgm-avocado-02';
  purchase_function constant regprocedure := to_regprocedure('public.purchase_store_item(text)');
  featured_function constant regprocedure := to_regprocedure('public.set_my_profile_featured_bgm(text)');
  purchase_anchors constant text[] := array[
    $price$  elsif p_item_id = 'bgm-eggplant-02' then
    v_price := 527;
    v_name := 'Stay a Little';
    v_category := 'bgm';$price$,
    $balance$    if p_item_id = 'bgm-eggplant-02' then
      v_can_bypass_store_balance := false;
    end if;$balance$,
    $topup$      if p_item_id = 'bgm-eggplant-02' then
        v_is_auto_topup_admin := false;
      end if;$topup$,
    $inventory$  elsif p_item_id = 'bgm-eggplant-02' then
    null;$inventory$,
    $message$      when p_item_id = 'bgm-eggplant-02'
        then 'Stay a Little 구매가 완료됐어. 527피클이 차감됐고 내프로필 BGM 인벤토리에서 선택할 수 있어.'$message$
  ];
  purchase_additions constant text[] := array[
    $price$  elsif p_item_id = 'bgm-avocado-02' then
    v_price := 641;
    v_name := 'Slow Brew';
    v_category := 'bgm';

$price$,
    $balance$    if p_item_id = 'bgm-avocado-02' then
      v_can_bypass_store_balance := false;
    end if;

$balance$,
    $topup$      if p_item_id = 'bgm-avocado-02' then
        v_is_auto_topup_admin := false;
      end if;

$topup$,
    $inventory$  elsif p_item_id = 'bgm-avocado-02' then
    null;

$inventory$,
    $message$      when p_item_id = 'bgm-avocado-02'
        then 'Slow Brew 구매가 완료됐어. 641피클이 차감됐고 내프로필 BGM 인벤토리에서 선택할 수 있어.'
$message$
  ];
  definition_before text;
  definition_after text;
  featured_definition text;
  purchase_security_before text[];
  purchase_security_after text[];
  anchor text;
  branch_index integer;
begin
  if purchase_function is null or featured_function is null
     or to_regclass('public.profiles') is null or to_regclass('public.user_store_items') is null
     or to_regclass('public.pickle_ledger') is null then
    raise exception 'SLOW_BREW_BGM_DEPENDENCY_MISSING';
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.user_store_items'::regclass and contype = 'u'
      and pg_get_constraintdef(oid) = 'UNIQUE (user_id, item_id)'
  ) then
    raise exception 'SLOW_BREW_BGM_UNIQUE_CONSTRAINT_MISSING';
  end if;

  featured_definition := pg_get_functiondef(featured_function);
  if position('usi.user_id = v_user_id' in featured_definition) = 0
     or position('usi.item_id = v_item_id' in featured_definition) = 0
     or position($category$usi.item_category = 'bgm'$category$ in featured_definition) = 0
     or position('profile_featured_bgm_item_id = v_item_id' in featured_definition) = 0
     or has_function_privilege('anon', featured_function, 'execute')
     or not has_function_privilege('authenticated', featured_function, 'execute') then
    raise exception 'SLOW_BREW_BGM_FEATURED_BGM_MISMATCH';
  end if;

  if exists (
    select 1 from public.user_store_items
    where item_id = target_item_id
      and (item_name is distinct from 'Slow Brew'
        or item_category is distinct from 'bgm'
        or purchase_price is distinct from 641)
  ) then
    raise exception 'SLOW_BREW_BGM_ITEM_ID_CONFLICT';
  end if;

  select pg_get_functiondef(oid), array[proowner::text, proacl::text, prosecdef::text, proconfig::text]
  into definition_before, purchase_security_before
  from pg_proc where oid = purchase_function;
  definition_after := definition_before;

  if position(target_item_id in definition_before) = 0 then
    for branch_index in 1..array_length(purchase_anchors, 1) loop
      anchor := purchase_anchors[branch_index];
      if (length(definition_after) - length(replace(definition_after, anchor, ''))) / length(anchor) <> 1 then
        raise exception 'SLOW_BREW_BGM_PURCHASE_ANCHOR_MISMATCH: %', branch_index;
      end if;
      definition_after := replace(definition_after, anchor, purchase_additions[branch_index] || anchor);
    end loop;
  end if;

  foreach anchor in array purchase_additions loop
    if position(anchor in definition_after) = 0 then
      raise exception 'SLOW_BREW_BGM_PURCHASE_BRANCH_MISMATCH';
    end if;
  end loop;

  if position('for update' in lower(definition_after)) = 0
     or position('if v_exists then' in definition_after) = 0
     or position('set pickles = coalesce(pickles, 0) - v_price' in definition_after) = 0
     or position('and coalesce(pickles, 0) >= v_price' in definition_after) = 0
     or position('v_charged_amount := v_price' in definition_after) = 0
     or position('insert into public.user_store_items' in definition_after) = 0
     or position('insert into public.pickle_ledger' in definition_after) = 0
     or position('-v_charged_amount' in definition_after) = 0
     or position($reason$'store_purchase'$reason$ in definition_after) = 0 then
    raise exception 'SLOW_BREW_BGM_PURCHASE_VERIFY_FAILED';
  end if;

  if definition_after is distinct from definition_before then
    execute definition_after;
  end if;

  select array[proowner::text, proacl::text, prosecdef::text, proconfig::text]
  into purchase_security_after
  from pg_proc where oid = purchase_function;
  if purchase_security_after is distinct from purchase_security_before
     or pg_get_function_result(purchase_function) <> 'TABLE(success boolean, message text, balance integer)'
     or not exists (
       select 1 from pg_proc where oid = purchase_function and prosecdef
         and 'search_path=public' = any(proconfig)
     )
     or has_function_privilege('anon', purchase_function, 'execute')
     or not has_function_privilege('authenticated', purchase_function, 'execute') then
    raise exception 'SLOW_BREW_BGM_SECURITY_MISMATCH';
  end if;
end;
$slow_brew_bgm$;

commit;
