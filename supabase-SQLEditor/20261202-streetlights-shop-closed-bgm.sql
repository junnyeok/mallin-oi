-- 2026-12-02 (KST): Where the Streetlights Quit(532피클), Shop's Closed(578피클) BGM을 등록한다.
-- 현재 구매 함수에 두 상품 분기만 추가한다. 트랙의 소유권은 기존 BGM 인벤토리와 대표 BGM에서 공유한다.
begin;

do $streetlights_shop_closed_bgm$
declare
  purchase_function constant regprocedure := to_regprocedure('public.purchase_store_item(text)');
  featured_function constant regprocedure := to_regprocedure('public.set_my_profile_featured_bgm(text)');
  purchase_anchors constant text[] := array[
    $price$  elsif p_item_id = 'bgm-boygroup-01' then
    v_price := 655;$price$,
    $balance$    if p_item_id = 'bgm-cucumbergirl&grilledegg-01' then
      v_can_bypass_store_balance := false;$balance$,
    $topup$      if p_item_id = 'bgm-cucumbergirl&grilledegg-01' then
        v_is_auto_topup_admin := false;$topup$,
    $inventory$  elsif p_item_id = 'bgm-boygroup-01' then
    null;$inventory$,
    $message$      when p_item_id = 'bgm-boygroup-01'
        then '네가 머문 자리 구매가 완료됐어. 655피클이 차감됐고 내프로필 BGM 인벤토리에서 선택할 수 있어.'$message$
  ];
  purchase_additions constant text[] := array[
    $price$  elsif p_item_id = 'bgm-eggplant-01' then
    v_price := 532;
    v_name := 'Where the Streetlights Quit';
    v_category := 'bgm';

  elsif p_item_id = 'bgm-paprikegirl-01' then
    v_price := 578;
    v_name := 'Shop''s Closed';
    v_category := 'bgm';

$price$,
    $balance$    if p_item_id in ('bgm-eggplant-01', 'bgm-paprikegirl-01') then
      v_can_bypass_store_balance := false;
    end if;

$balance$,
    $topup$      if p_item_id in ('bgm-eggplant-01', 'bgm-paprikegirl-01') then
        v_is_auto_topup_admin := false;
      end if;

$topup$,
    $inventory$  elsif p_item_id = 'bgm-eggplant-01' then
    null;

  elsif p_item_id = 'bgm-paprikegirl-01' then
    null;

$inventory$,
    $message$      when p_item_id = 'bgm-eggplant-01'
        then 'Where the Streetlights Quit 구매가 완료됐어. 532피클이 차감됐고 내프로필 BGM 인벤토리에서 선택할 수 있어.'
      when p_item_id = 'bgm-paprikegirl-01'
        then 'Shop''s Closed 구매가 완료됐어. 578피클이 차감됐고 내프로필 BGM 인벤토리에서 선택할 수 있어.'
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
    raise exception 'STREETLIGHTS_SHOP_CLOSED_DEPENDENCY_MISSING';
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.user_store_items'::regclass and contype = 'u'
      and pg_get_constraintdef(oid) = 'UNIQUE (user_id, item_id)'
  ) then
    raise exception 'STREETLIGHTS_SHOP_CLOSED_UNIQUE_CONSTRAINT_MISSING';
  end if;

  featured_definition := pg_get_functiondef(featured_function);
  if position('usi.item_id = v_item_id' in featured_definition) = 0
     or position($category$usi.item_category = 'bgm'$category$ in featured_definition) = 0 then
    raise exception 'STREETLIGHTS_SHOP_CLOSED_FEATURED_BGM_MISMATCH';
  end if;

  if exists (
    select 1 from public.user_store_items inventory
    join (values
      ('bgm-eggplant-01', 'Where the Streetlights Quit', 532),
      ('bgm-paprikegirl-01', 'Shop''s Closed', 578)
    ) as requested(item_id, item_name, price) on requested.item_id = inventory.item_id
    where inventory.item_name is distinct from requested.item_name
       or inventory.item_category is distinct from 'bgm'
       or inventory.purchase_price is distinct from requested.price
  ) then
    raise exception 'STREETLIGHTS_SHOP_CLOSED_ITEM_ID_CONFLICT';
  end if;

  select pg_get_functiondef(oid), array[proowner::text, proacl::text, prosecdef::text, proconfig::text]
  into definition_before, purchase_security_before
  from pg_proc where oid = purchase_function;
  definition_after := definition_before;

  if position('bgm-eggplant-01' in definition_before) = 0
     and position('bgm-paprikegirl-01' in definition_before) = 0 then
    for branch_index in 1..array_length(purchase_anchors, 1) loop
      anchor := purchase_anchors[branch_index];
      if (length(definition_after) - length(replace(definition_after, anchor, ''))) / length(anchor) <> 1 then
        raise exception 'STREETLIGHTS_SHOP_CLOSED_PURCHASE_ANCHOR_MISMATCH: %', branch_index;
      end if;
      definition_after := replace(definition_after, anchor, purchase_additions[branch_index] || anchor);
    end loop;
  end if;

  foreach anchor in array purchase_additions loop
    if position(anchor in definition_after) = 0 then
      raise exception 'STREETLIGHTS_SHOP_CLOSED_PURCHASE_BRANCH_MISMATCH';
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
    raise exception 'STREETLIGHTS_SHOP_CLOSED_PURCHASE_VERIFY_FAILED';
  end if;

  if definition_after is distinct from definition_before then
    execute definition_after;
  end if;

  select array[proowner::text, proacl::text, prosecdef::text, proconfig::text]
  into purchase_security_after
  from pg_proc where oid = purchase_function;
  if purchase_security_after is distinct from purchase_security_before then
    raise exception 'STREETLIGHTS_SHOP_CLOSED_SECURITY_MISMATCH';
  end if;
end;
$streetlights_shop_closed_bgm$;

commit;
