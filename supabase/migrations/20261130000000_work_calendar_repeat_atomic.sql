-- 2026-11-30 반복근무 덮어쓰기를 한 트랜잭션에서 처리한다.
-- 함수만 추가하며 마이그레이션 실행 시 기존 일정은 변경하지 않는다.

begin;

create or replace function public.replace_work_calendar_repeat(
  p_start_date date,
  p_end_date date,
  p_rows jsonb
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_inserted_count integer;
begin
  if v_uid is null then
    raise exception '로그인이 필요합니다.' using errcode = '42501';
  end if;

  if p_start_date is null or p_end_date is null
    or not isfinite(p_start_date) or not isfinite(p_end_date)
    or p_end_date < p_start_date then
    raise exception '반복근무 적용 기간을 확인해 주세요.' using errcode = '22023';
  end if;

  if jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception '반복 적용할 근무 목록이 필요합니다.' using errcode = '22023';
  end if;
  if jsonb_array_length(p_rows) = 0 then
    raise exception '반복 적용할 근무가 없습니다.' using errcode = '22023';
  end if;

  if exists (
    select 1
    from jsonb_to_recordset(p_rows) as r(work_date date, category_id uuid)
    left join public.work_calendar_categories c on c.id = r.category_id and c.user_id = v_uid
    where r.work_date is null or r.work_date not between p_start_date and p_end_date
      or (r.category_id is not null and c.id is null)
  ) then
    raise exception '반복근무 날짜 또는 카테고리를 다시 확인해 주세요.' using errcode = '22023';
  end if;

  -- Keep writes from interleaving with replacement, including on blank pattern days.
  lock table public.work_calendar_todos in share row exclusive mode;

  delete from public.work_calendar_todos
  where user_id = v_uid and work_date between p_start_date and p_end_date;

  insert into public.work_calendar_todos (
    user_id, work_date, work_type, category_id, work_text, memo,
    start_time, end_time, ends_next_day, has_time_override, is_done
  )
  select
    v_uid, r.work_date, r.work_type, r.category_id, r.work_text, coalesce(r.memo, ''),
    r.start_time, r.end_time, coalesce(r.ends_next_day, false), true, false
  from jsonb_to_recordset(p_rows) as r(
    work_date date, work_type text, category_id uuid, work_text text, memo text,
    start_time time without time zone, end_time time without time zone, ends_next_day boolean
  );

  get diagnostics v_inserted_count = row_count;
  if v_inserted_count <> jsonb_array_length(p_rows) then
    raise exception '반복근무를 모두 저장하지 못했습니다.';
  end if;
end;
$$;

revoke all on function public.replace_work_calendar_repeat(date, date, jsonb) from public, anon;
grant execute on function public.replace_work_calendar_repeat(date, date, jsonb) to authenticated;

commit;
