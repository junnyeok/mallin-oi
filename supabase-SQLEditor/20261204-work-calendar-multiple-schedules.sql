-- 2026-12-04 업무 캘린더 동일 날짜 다중 일정 및 반복근무 추가/덮어쓰기
-- 기존 업무 일정과 공유 백업은 변경하지 않는다.

begin;

create index if not exists work_calendar_todos_user_date_idx
  on public.work_calendar_todos (user_id, work_date);
drop index if exists public.work_calendar_todos_user_date_uidx;

create or replace function public.update_work_calendar_todo(
  p_todo_id uuid,
  p_work_text text,
  p_memo text,
  p_work_date date,
  p_start_time time without time zone,
  p_end_time time without time zone,
  p_category_id uuid,
  p_ends_next_day boolean
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_category public.work_calendar_categories%rowtype;
  v_ends_next_day boolean := coalesce(p_ends_next_day, false);
begin
  if v_uid is null then
    raise exception '로그인이 필요합니다.' using errcode = '42501';
  end if;
  if p_work_date is null or not isfinite(p_work_date) then
    raise exception '날짜를 선택해 주세요.';
  end if;
  if p_end_time is not null and p_start_time is null then
    raise exception '종료시간을 지정하려면 시작시간이 필요합니다.';
  end if;
  if v_ends_next_day and (p_start_time is null or p_end_time is null) then
    raise exception '다음 날 종료를 지정하려면 시작시간과 종료시간이 필요합니다.';
  end if;
  if not v_ends_next_day
    and p_start_time is not null
    and p_end_time is not null
    and p_end_time < p_start_time then
    raise exception '종료시간이 시작시간보다 이르면 다음 날 종료로 지정해야 합니다.';
  end if;

  select c.*
    into v_category
  from public.work_calendar_categories c
  where c.id = p_category_id
    and c.user_id = v_uid;

  if not found then
    raise exception '사용할 수 없는 카테고리입니다.';
  end if;

  update public.work_calendar_todos
  set
    work_text = coalesce(nullif(trim(p_work_text), ''), v_category.name),
    memo = coalesce(p_memo, ''),
    work_date = p_work_date,
    start_time = p_start_time,
    end_time = p_end_time,
    ends_next_day = v_ends_next_day,
    has_time_override = true,
    category_id = v_category.id,
    work_type = v_category.slug,
    shared_group_id = null,
    shared_created_by = null,
    shared_origin_todo_id = null,
    shared_origin_user_id = null,
    is_shared_copy = false
  where id = p_todo_id
    and user_id = v_uid;

  if not found then
    raise exception '본인 소유의 일정을 찾을 수 없습니다.';
  end if;
end;
$$;

revoke all on function public.update_work_calendar_todo(
  uuid, text, text, date, time without time zone, time without time zone, uuid, boolean
) from public, anon;
grant execute on function public.update_work_calendar_todo(
  uuid, text, text, date, time without time zone, time without time zone, uuid, boolean
) to authenticated;

create or replace function public.apply_work_calendar_repeat(
  p_start_date date,
  p_end_date date,
  p_rows jsonb,
  p_overwrite boolean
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

  if p_overwrite is null then
    raise exception '반복근무 덮어쓰기 여부를 선택해 주세요.' using errcode = '22023';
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

  if p_overwrite then
    -- Keep writes from interleaving with replacement, including on blank pattern days.
    lock table public.work_calendar_todos in share row exclusive mode;

    delete from public.work_calendar_todos
    where user_id = v_uid and work_date between p_start_date and p_end_date;
  end if;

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

revoke all on function public.apply_work_calendar_repeat(date, date, jsonb, boolean) from public, anon;
grant execute on function public.apply_work_calendar_repeat(date, date, jsonb, boolean) to authenticated;

-- Group backup paste supports the same conflict choices for all calendar types.
create or replace function public.paste_group_calendar_backup_to_my_calendar(
  p_group_id uuid,
  p_calendar_type text,
  p_source_user_id uuid,
  p_schedule_conflict_action text,
  p_start_date date default null,
  p_end_date date default null,
  p_operation_id uuid default null,
  p_category_resolutions jsonb default '[]'::jsonb
)
returns table (
  success boolean,
  message text,
  inserted_count integer,
  overwritten_count integer,
  retained_count integer,
  conflict_date_count integer
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_action text := lower(trim(coalesce(p_schedule_conflict_action, '')));
  v_is_range boolean := p_start_date is not null and p_end_date is not null;
  v_previous public.calendar_paste_operations%rowtype;
  v_conflict_date_count integer := 0;
  v_existing_schedule_count integer := 0;
  v_incoming_schedule_count integer := 0;
  v_inserted_count integer := 0;
  v_overwritten_count integer := 0;
  v_retained_count integer := 0;
  v_affected_event_ranges uuid[] := '{}'::uuid[];
begin
  if v_user_id is null then
    raise exception '로그인이 필요해요.' using errcode = '42501';
  end if;
  if p_calendar_type not in ('study', 'work', 'event') then
    raise exception '지원하지 않는 캘린더 타입이에요.' using errcode = '22023';
  end if;
  if v_action not in ('reject', 'overwrite', 'merge') then
    raise exception '일정 충돌 선택 형식이 올바르지 않아요.' using errcode = '22023';
  end if;
  if p_operation_id is null then
    raise exception '붙여넣기 요청 식별자가 필요해요.' using errcode = '22023';
  end if;
  if (p_start_date is null) <> (p_end_date is null) then
    raise exception '시작일과 종료일을 모두 입력해줘.' using errcode = '22023';
  end if;
  if v_is_range and p_start_date > p_end_date then
    raise exception '시작일은 종료일보다 늦을 수 없어요.' using errcode = '22023';
  end if;
  if p_source_user_id = v_user_id then
    raise exception '다른 그룹원의 백업 일정만 복사할 수 있어요.' using errcode = '42501';
  end if;
  if not exists (
    select 1
    from public.calendar_group_members m
    where m.group_id = p_group_id
      and m.user_id = v_user_id
      and m.status = 'active'
  ) then
    raise exception '이 그룹의 참여자가 아니에요.' using errcode = '42501';
  end if;
  if not exists (
    select 1
    from public.calendar_groups g
    where g.id = p_group_id
      and case p_calendar_type
        when 'study' then g.allow_study
        when 'work' then g.allow_work
        else g.allow_event
      end
  ) then
    raise exception '이 그룹에서 사용할 수 없는 캘린더 타입이에요.' using errcode = '42501';
  end if;
  if not exists (
    select 1
    from public.calendar_group_members m
    where m.group_id = p_group_id
      and m.user_id = p_source_user_id
      and m.status = 'active'
  ) then
    raise exception '복사할 그룹원이 현재 참여 중이 아니에요.' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended('calendar-paste:' || v_user_id::text || ':' || p_calendar_type, 0)
  );
  perform pg_advisory_xact_lock(
    hashtextextended(v_user_id::text || ':' || p_operation_id::text, 0)
  );

  delete from public.calendar_paste_operations
  where completed_at < now() - interval '90 days';

  select *
  into v_previous
  from public.calendar_paste_operations o
  where o.user_id = v_user_id and o.operation_id = p_operation_id;

  if found then
    if v_previous.group_id is distinct from p_group_id
      or v_previous.calendar_type is distinct from p_calendar_type
      or v_previous.source_user_id is distinct from p_source_user_id
      or v_previous.start_date is distinct from p_start_date
      or v_previous.end_date is distinct from p_end_date
    then
      raise exception '이미 사용한 붙여넣기 요청 식별자예요.';
    end if;

    return query
    select
      true,
      '이미 완료한 붙여넣기 요청이에요.',
      v_previous.inserted_count,
      v_previous.overwritten_count,
      v_previous.retained_count,
      v_previous.conflict_date_count;
    return;
  end if;

  if p_calendar_type = 'work' then
    -- Serialize work schedule conflict detection and insertion with repeat and manual writes.
    lock table public.work_calendar_todos in share row exclusive mode;
  end if;

  select
    preview.conflict_date_count,
    preview.existing_schedule_count,
    preview.incoming_schedule_count
  into
    v_conflict_date_count,
    v_existing_schedule_count,
    v_incoming_schedule_count
  from public.get_group_calendar_paste_schedule_conflicts(
    p_group_id,
    p_calendar_type,
    p_source_user_id,
    p_start_date,
    p_end_date
  ) preview;

  if v_incoming_schedule_count <= 0 then
    raise exception '복사할 백업 일정이 없어요.';
  end if;
  if v_conflict_date_count > 0 and v_action = 'reject' then
    raise exception '일정 충돌 선택이 필요해요.' using errcode = 'P0001';
  end if;

  if v_conflict_date_count > 0 and v_action = 'merge' then
    v_retained_count := v_existing_schedule_count;
  end if;

  if v_conflict_date_count > 0 and v_action = 'overwrite' then
    if p_calendar_type = 'study' then
      delete from public.study_calendar_todos t
      where t.user_id = v_user_id
        and exists (
          select 1
          from public.calendar_group_shared_events e
          where e.group_id = p_group_id
            and e.user_id = p_source_user_id
            and e.calendar_type = 'study'
            and e.event_date = t.todo_date
            and (not v_is_range or e.event_date between p_start_date and p_end_date)
        );
      get diagnostics v_overwritten_count = row_count;
    elsif p_calendar_type = 'work' then
      delete from public.work_calendar_todos t
      where t.user_id = v_user_id
        and exists (
          select 1
          from public.calendar_group_shared_events e
          where e.group_id = p_group_id
            and e.user_id = p_source_user_id
            and e.calendar_type = 'work'
            and e.event_date = t.work_date
            and (not v_is_range or e.event_date between p_start_date and p_end_date)
        );
      get diagnostics v_overwritten_count = row_count;
    else
      select coalesce(array_agg(distinct t.event_range_id), '{}'::uuid[])
      into v_affected_event_ranges
      from public.event_calendar_todos t
      where t.user_id = v_user_id
        and t.event_range_id is not null
        and exists (
          select 1
          from public.calendar_group_shared_events e
          where e.group_id = p_group_id
            and e.user_id = p_source_user_id
            and e.calendar_type = 'event'
            and e.event_date = t.event_date
            and (not v_is_range or e.event_date between p_start_date and p_end_date)
        );

      delete from public.event_calendar_todos t
      where t.user_id = v_user_id
        and exists (
          select 1
          from public.calendar_group_shared_events e
          where e.group_id = p_group_id
            and e.user_id = p_source_user_id
            and e.calendar_type = 'event'
            and e.event_date = t.event_date
            and (not v_is_range or e.event_date between p_start_date and p_end_date)
        );
      get diagnostics v_overwritten_count = row_count;

      if cardinality(v_affected_event_ranges) > 0 then
        with ordered as (
          select
            t.id,
            t.event_range_id,
            t.event_date,
            lag(t.event_date) over (
              partition by t.event_range_id order by t.event_date, t.id
            ) as previous_date
          from public.event_calendar_todos t
          where t.user_id = v_user_id
            and t.event_range_id = any(v_affected_event_ranges)
        ), marked as (
          select
            o.*,
            case
              when o.previous_date = o.event_date - 1 then 0
              else 1
            end as starts_new_segment
          from ordered o
        ), segments as (
          select
            m.*,
            sum(m.starts_new_segment) over (
              partition by m.event_range_id order by m.event_date, m.id
            ) as segment_number
          from marked m
        ), segment_ids as (
          select
            s.event_range_id,
            s.segment_number,
            gen_random_uuid() as new_range_id
          from segments s
          group by s.event_range_id, s.segment_number
        )
        update public.event_calendar_todos t
        set event_range_id = ids.new_range_id
        from segments s
        join segment_ids ids
          on ids.event_range_id = s.event_range_id
         and ids.segment_number = s.segment_number
        where t.id = s.id and t.user_id = v_user_id;
      end if;
    end if;
  end if;

  select result.inserted_count
  into v_inserted_count
  from public.paste_group_calendar_backup_to_my_calendar(
    p_group_id,
    p_calendar_type,
    p_source_user_id,
    p_start_date,
    p_end_date,
    p_operation_id,
    p_category_resolutions
  ) result;

  if v_inserted_count is null then
    raise exception '붙여넣기 결과를 확인하지 못했어요.';
  end if;

  update public.calendar_paste_operations o
  set overwritten_count = v_overwritten_count,
      retained_count = v_retained_count,
      conflict_date_count = v_conflict_date_count,
      schedule_conflict_action = v_action
  where o.user_id = v_user_id and o.operation_id = p_operation_id;

  if not found then
    raise exception '붙여넣기 작업 영수증을 저장하지 못했어요.';
  end if;

  return query
  select
    true,
    '캘린더 붙여넣기를 완료했어요.',
    v_inserted_count,
    v_overwritten_count,
    v_retained_count,
    v_conflict_date_count;
end;
$$;

revoke all on function public.paste_group_calendar_backup_to_my_calendar(
  uuid, text, uuid, text, date, date, uuid, jsonb
) from public, anon;

grant execute on function public.paste_group_calendar_backup_to_my_calendar(
  uuid, text, uuid, text, date, date, uuid, jsonb
) to authenticated;

notify pgrst, 'reload schema';

commit;
