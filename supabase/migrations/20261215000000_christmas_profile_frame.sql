-- BF-04 크리스마스가 왔오이. 기존 구매 함수와 장착 검사의 상품 범위만 확장한다.
begin;
set local lock_timeout = '5s';

do $christmas$
declare
  purchase constant regprocedure := 'public.purchase_store_item(text)'::regprocedure;
  guard constant regprocedure := 'public.enforce_equipped_profile_frame_ownership()'::regprocedure;
  purchase_sql text := pg_get_functiondef(purchase);
  guard_sql text := pg_get_functiondef(guard);
  old_ids constant text := $ids$usi.item_id in ('BF-01', 'BF-02', 'BF-03')$ids$;
  new_ids constant text := $ids$usi.item_id in ('BF-01', 'BF-02', 'BF-03', 'BF-04')$ids$;
  anchors constant text[] := array[
    $a$  elsif p_item_id = 'BF-03' then
    v_price := 421;$a$,
    $a$    if p_item_id = 'BF-03' then
      v_can_bypass_store_balance := false;$a$,
    $a$      if p_item_id = 'BF-03' then
        v_is_auto_topup_admin := false;$a$,
    $a$  elsif p_item_id = 'BF-03' then
    -- 프로필테두리는$a$,
    $a$      when p_item_id = 'BF-03'$a$
  ];
  additions constant text[] := array[
    $b$  elsif p_item_id = 'BF-04' then
    v_price := 627;
    v_name := '크리스마스가 왔오이';
    v_category := 'profile';

$b$,
    $b$    if p_item_id = 'BF-04' then
      v_can_bypass_store_balance := false;
    end if;

$b$,
    $b$      if p_item_id = 'BF-04' then
        v_is_auto_topup_admin := false;
      end if;

$b$,
    $b$  elsif p_item_id = 'BF-04' then
    -- 프로필테두리는 user_store_items 보유 기록을 사용한다.
    null;

$b$,
    $b$      when p_item_id = 'BF-04'
        then '크리스마스가 왔오이 구매가 완료됐어. 627피클이 차감됐고 프로필테두리 인벤토리에서 장착할 수 있어.'
$b$
  ];
begin
  if exists (select 1 from public.user_store_items where item_id = 'BF-04'
    and (item_name is distinct from '크리스마스가 왔오이' or item_category is distinct from 'profile'
         or purchase_price is distinct from 627)) then
    raise exception 'BF04_ITEM_ID_CONFLICT';
  end if;

  if position('BF-04' in purchase_sql) = 0 then
    for i in 1..array_length(anchors, 1) loop
      if array_length(string_to_array(purchase_sql, anchors[i]), 1) <> 2 then
        raise exception 'BF04_PURCHASE_ANCHOR_MISMATCH: %', i;
      end if;
      purchase_sql := replace(purchase_sql, anchors[i], additions[i] || anchors[i]);
    end loop;
    execute purchase_sql;
  end if;

  if position('BF-04' in guard_sql) = 0 then
    if array_length(string_to_array(guard_sql, old_ids), 1) <> 2 then
      raise exception 'BF04_GUARD_ANCHOR_MISMATCH';
    end if;
    execute replace(guard_sql, old_ids, new_ids);
  end if;

  purchase_sql := pg_get_functiondef(purchase);
  guard_sql := pg_get_functiondef(guard);
  for i in 1..array_length(additions, 1) loop
    if position(additions[i] in purchase_sql) = 0 then
      raise exception 'BF04_PURCHASE_VERIFY_FAILED: %', i;
    end if;
  end loop;
  if position(new_ids in guard_sql) = 0
     or position('usi.user_id = new.id' in guard_sql) = 0
     or position('usi.item_id = new.equipped_profile_frame_item_id' in guard_sql) = 0
     or not exists (select 1 from pg_trigger where tgrelid = 'public.profiles'::regclass
       and tgfoid = guard and tgenabled in ('O', 'A') and not tgisinternal)
     or not exists (select 1 from pg_constraint where conrelid = 'public.user_store_items'::regclass
       and contype = 'u' and pg_get_constraintdef(oid) = 'UNIQUE (user_id, item_id)')
     or position('for update' in lower(purchase_sql)) = 0
     or position('if v_exists then' in purchase_sql) = 0
     or position('set pickles = coalesce(pickles, 0) - v_price' in purchase_sql) = 0
     or position('and coalesce(pickles, 0) >= v_price' in purchase_sql) = 0
     or position('insert into public.user_store_items' in purchase_sql) = 0
     or position('insert into public.pickle_ledger' in purchase_sql) = 0
     or position('-v_charged_amount' in purchase_sql) = 0
     or position('''store_purchase''' in purchase_sql) = 0 then
    raise exception 'BF04_OWNERSHIP_OR_LEDGER_MISMATCH';
  end if;
  if has_function_privilege('anon', purchase, 'execute')
     or not has_function_privilege('authenticated', purchase, 'execute')
     or exists (select 1 from pg_proc where oid in (purchase, guard)
       and (not prosecdef or not coalesce('search_path=public' = any(proconfig), false))) then
    raise exception 'BF04_PERMISSIONS_MISMATCH';
  end if;
end;
$christmas$;

commit;
