begin;

-- Only the database owner configures the quota. Do not guess a live plan's size.
create table private.chat_capacity (
  singleton boolean primary key default true check (singleton),
  capacity_bytes bigint check (capacity_bytes > 0),
  alerted_at_percent smallint not null default 0 check (alerted_at_percent in (0,70,85,95))
);
insert into private.chat_capacity default values;
create table private.chat_daily_usage (
  day date primary key,
  sampled_at timestamptz not null,
  used_bytes bigint not null,
  chat_bytes bigint not null
);
alter table private.chat_capacity enable row level security;
alter table private.chat_daily_usage enable row level security;
revoke all on private.chat_capacity, private.chat_daily_usage from public, anon, authenticated, service_role;

-- One snapshot per Seoul day, at most thirteen months. Include indexes and TOAST
-- in the physical chat footprint. Neither message contents nor room ids are logged.
create function private.chat_storage_metrics() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  quota private.chat_capacity;
  today date := (now() at time zone 'Asia/Seoul')::date;
  used bigint;
  footprint bigint;
  percent numeric;
  threshold smallint := 0;
begin
  select * into strict quota from private.chat_capacity where singleton for update;
  used := pg_database_size(current_database());
  select coalesce(sum(pg_total_relation_size(c.oid)),0) into footprint
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'private' and c.relkind = 'r' and c.relname like 'chat\_%' escape '\';
  insert into private.chat_daily_usage values (today,now(),used,footprint)
    on conflict (day) do update set sampled_at=excluded.sampled_at,
      used_bytes=excluded.used_bytes, chat_bytes=excluded.chat_bytes;
  delete from private.chat_daily_usage where day < date_trunc('month',today::timestamp) - interval '12 months';

  percent := used::numeric * 100 / quota.capacity_bytes;
  threshold := case when percent >= 95 then 95 when percent >= 85 then 85 when percent >= 70 then 70 else 0 end;
  if threshold > quota.alerted_at_percent then
    insert into public.user_notifications
      (recipient_user_id,actor_user_id,actor_nickname,notification_type,title,message,action_url,metadata)
    select id,id,'말린오이닷컴','admin_announcement',
      '데이터베이스 사용량 ' || threshold || '% 도달',
      '현재 사용률은 ' || round(percent,1) || '%야. 저장 공간과 월별 증가량을 확인해줘.',
      '/chat.html?storage=1', jsonb_build_object('chat_capacity',threshold)
    from public.profiles where is_admin is true;
  end if;
  if quota.alerted_at_percent <> threshold then
    update private.chat_capacity set alerted_at_percent=threshold where singleton;
  end if;
  return jsonb_build_object('used_bytes',used,'chat_bytes',footprint,'threshold',threshold);
end;
$$;
revoke all on function private.chat_storage_metrics() from public, anon, authenticated, service_role;

-- This is the only admin view. The chat RPCs still require room membership.
create function public.chat_capacity_summary() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := private.chat_user();
begin
  if not exists (select from public.profiles where id = actor and is_admin is true) then
    return null;
  end if;
  return jsonb_build_object(
    'capacity_bytes', (select capacity_bytes from private.chat_capacity where singleton),
    'months', (select coalesce(jsonb_agg(to_jsonb(sample) order by sample.month desc),'[]'::jsonb) from (
      select distinct on (to_char(day,'YYYY-MM')) to_char(day,'YYYY-MM') as month,
        used_bytes, chat_bytes, sampled_at
        from private.chat_daily_usage order by to_char(day,'YYYY-MM'), day desc
    ) sample)
  );
end;
$$;
revoke all on function public.chat_capacity_summary() from public, anon, authenticated, service_role;
grant execute on function public.chat_capacity_summary() to authenticated;
commit;
