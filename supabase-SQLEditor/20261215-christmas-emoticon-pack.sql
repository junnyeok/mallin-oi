-- 2026-12-15 (KST): 크리스마스가 왔오이 이모티콘팩을 698피클에 등록하고 11종을 장착 상태로 지급한다.
begin;

do $christmas_emoticon_pack$
declare
  purchase_function constant regprocedure := to_regprocedure('public.purchase_store_item(text)');
  purchase_anchors constant text[] := array[
    $price$  elsif p_item_id = 'emo-sportsday-01' then
    v_price := 521;$price$,
    $balance$    if p_item_id = 'emo-sportsday-01' then
      v_can_bypass_store_balance := false;
    end if;$balance$,
    $topup$      if p_item_id = 'emo-sportsday-01' then
        v_is_auto_topup_admin := false;
      end if;$topup$,
    $inventory$  elsif p_item_id = 'emo-sportsday-01' then
    insert into public.user_emoticons ($inventory$,
    $message$      when p_item_id = 'emo-sportsday-01'
        then '말오닷 운동회 이모티콘팩 구매가 완료됐어. 521피클이 차감됐고 바로 사용할 수 있어.'$message$
  ];
  purchase_additions constant text[] := array[
    $price$  elsif p_item_id = 'emo-cristmas-01' then
    v_price := 698;
    v_name := '크리스마스가 왔오이 이모티콘팩';
    v_category := 'emoticon';

$price$,
    $balance$    if p_item_id = 'emo-cristmas-01' then
      v_can_bypass_store_balance := false;
    end if;

$balance$,
    $topup$      if p_item_id = 'emo-cristmas-01' then
        v_is_auto_topup_admin := false;
      end if;

$topup$,
    $inventory$  elsif p_item_id = 'emo-cristmas-01' then
    insert into public.user_emoticons (
      user_id, item_id, emoticon_code, emoticon_label, image_path, display_order, is_equipped
    )
    values
      (v_user_id, 'emo-cristmas-01', 'christmas-01', '기본오이 · 선물 도착!', './images/emoticons/christmas-pack/christmas-01-cucumber.png', 1401, true),
      (v_user_id, 'emo-cristmas-01', 'christmas-02', '오이소녀 · 하트 뿅', './images/emoticons/christmas-pack/christmas-02-cucumber-girl.png', 1402, true),
      (v_user_id, 'emo-cristmas-01', 'christmas-03', '테토당근 · 록 캐럴', './images/emoticons/christmas-pack/christmas-03-teto-carrot.png', 1403, true),
      (v_user_id, 'emo-cristmas-01', 'christmas-04', '아보카도 · 따뜻한 한 잔', './images/emoticons/christmas-pack/christmas-04-avocado.png', 1404, true),
      (v_user_id, 'emo-cristmas-01', 'christmas-05', '구운계란 · 힘내!', './images/emoticons/christmas-pack/christmas-05-grilled-egg.png', 1405, true),
      (v_user_id, 'emo-cristmas-01', 'christmas-06', '오이소년 · 캐럴 한 소절', './images/emoticons/christmas-pack/christmas-06-cucumber-boy.png', 1406, true),
      (v_user_id, 'emo-cristmas-01', 'christmas-07', '알감자 · 참 잘했어요', './images/emoticons/christmas-pack/christmas-07-egg-potato.png', 1407, true),
      (v_user_id, 'emo-cristmas-01', 'christmas-08', '방울토마토리토 · 둠칫둠칫', './images/emoticons/christmas-pack/christmas-08-tomato.png', 1408, true),
      (v_user_id, 'emo-cristmas-01', 'christmas-09', '브로콜리 알바생 · 야간 근무 중', './images/emoticons/christmas-pack/christmas-09-broccoli.png', 1409, true),
      (v_user_id, 'emo-cristmas-01', 'christmas-10', '파프리카걸 · 응원할게!', './images/emoticons/christmas-pack/christmas-10-paprika-girl.png', 1410, true),
      (v_user_id, 'emo-cristmas-01', 'christmas-11', '가지소년 · 이불 밖은 추워', './images/emoticons/christmas-pack/christmas-11-eggplant.png', 1411, true);

$inventory$,
    $message$      when p_item_id = 'emo-cristmas-01'
        then '크리스마스가 왔오이 이모티콘팩 구매가 완료됐어. 698피클이 차감됐고 바로 사용할 수 있어.'
$message$
  ];
  purchase_before text;
  purchase_sql text;
  purchase_owner oid;
  purchase_acl aclitem[];
  anchor text;
  index_no integer;
begin
  if purchase_function is null
     or to_regclass('public.profiles') is null
     or to_regclass('public.user_store_items') is null
     or to_regclass('public.user_emoticons') is null
     or to_regclass('public.pickle_ledger') is null then
    raise exception 'CHRISTMAS_PURCHASE_DEPENDENCY_MISSING';
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.user_store_items'::regclass and contype = 'u'
      and pg_get_constraintdef(oid) = 'UNIQUE (user_id, item_id)'
  ) or not exists (
    select 1 from pg_constraint
    where conrelid = 'public.user_emoticons'::regclass and contype = 'u'
      and pg_get_constraintdef(oid) = 'UNIQUE (user_id, emoticon_code)'
  ) or not exists (
    select 1 from pg_attribute
    where attrelid = 'public.user_emoticons'::regclass and attname = 'is_equipped'
      and atttypid = 'boolean'::regtype and not attisdropped
  ) or not (
    select relrowsecurity from pg_class where oid = 'public.user_emoticons'::regclass
  ) or not has_table_privilege('authenticated', 'public.user_emoticons', 'SELECT')
     or not has_column_privilege('authenticated', 'public.user_emoticons', 'is_equipped', 'UPDATE') then
    raise exception 'CHRISTMAS_INVENTORY_SCHEMA_MISMATCH';
  end if;

  if exists (
    select 1 from public.user_store_items where item_id = 'emo-cristmas-01'
      and (item_name is distinct from '크리스마스가 왔오이 이모티콘팩'
        or item_category is distinct from 'emoticon'
        or purchase_price is distinct from 698)
  ) or exists (
    select 1 from public.user_emoticons
    where (emoticon_code like 'christmas-%' or display_order between 1401 and 1411)
      and item_id is distinct from 'emo-cristmas-01'
  ) then
    raise exception 'CHRISTMAS_ITEM_CODE_CONFLICT';
  end if;

  select pg_get_functiondef(oid), proowner, proacl
  into purchase_before, purchase_owner, purchase_acl
  from pg_proc where oid = purchase_function;
  purchase_sql := purchase_before;

  if position('emo-cristmas-01' in purchase_sql) = 0 then
    for index_no in 1..array_length(purchase_anchors, 1) loop
      anchor := purchase_anchors[index_no];
      if (length(purchase_sql) - length(replace(purchase_sql, anchor, '')))
         / length(anchor) <> 1 then
        raise exception 'CHRISTMAS_PURCHASE_ANCHOR_MISMATCH: %', index_no;
      end if;
      purchase_sql := replace(purchase_sql, anchor, purchase_additions[index_no] || anchor);
    end loop;
  end if;

  for index_no in 1..array_length(purchase_additions, 1) loop
    if position(purchase_additions[index_no] in purchase_sql) = 0 then
      raise exception 'CHRISTMAS_PURCHASE_BRANCH_MISMATCH: %', index_no;
    end if;
  end loop;

  if position('for update' in lower(purchase_sql)) = 0
     or position('if v_exists then' in purchase_sql) = 0
     or position('set pickles = coalesce(pickles, 0) - v_price' in purchase_sql) = 0
     or position('and coalesce(pickles, 0) >= v_price' in purchase_sql) = 0
     or position('insert into public.user_store_items' in purchase_sql) = 0
     or position('insert into public.pickle_ledger' in purchase_sql) = 0
     or position('-v_charged_amount' in purchase_sql) = 0
     or position($reason$'store_purchase'$reason$ in purchase_sql) = 0 then
    raise exception 'CHRISTMAS_PURCHASE_VERIFY_FAILED';
  end if;

  if purchase_sql <> purchase_before then
    execute purchase_sql;
  end if;

  if pg_get_function_result(purchase_function) <> 'TABLE(success boolean, message text, balance integer)'
     or not (
       select prosecdef and proowner = purchase_owner and proacl is not distinct from purchase_acl
         and 'search_path=public' = any(proconfig)
       from pg_proc where oid = purchase_function
     ) or has_function_privilege('anon', purchase_function, 'execute')
       or not has_function_privilege('authenticated', purchase_function, 'execute') then
    raise exception 'CHRISTMAS_PURCHASE_SECURITY_MISMATCH';
  end if;
end;
$christmas_emoticon_pack$;

commit;
