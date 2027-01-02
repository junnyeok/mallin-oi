begin;

-- The activity page can hide an entry without changing the accounting ledger.
create schema if not exists private;

create table if not exists private.pickle_activity_hidden (
  user_id uuid not null references auth.users(id) on delete cascade,
  ledger_id bigint not null references public.pickle_ledger(id) on delete cascade,
  primary key (user_id, ledger_id)
);

create index if not exists pickle_activity_hidden_ledger_id_idx
  on private.pickle_activity_hidden (ledger_id);

alter table private.pickle_activity_hidden enable row level security;
revoke all on private.pickle_activity_hidden from public, anon, authenticated;

create or replace function public.get_pickle_activity_history()
returns setof public.pickle_ledger
language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
begin
  if actor is null then
    raise exception 'AUTH_REQUIRED' using errcode = '42501';
  end if;
  perform public.require_account_mfa();

  return query
    select entry.*
    from public.pickle_ledger as entry
    where entry.user_id = actor
      and not exists (
        select 1 from private.pickle_activity_hidden as hidden
        where hidden.user_id = actor and hidden.ledger_id = entry.id
      );
end;
$$;

create or replace function public.hide_pickle_activity_entries(p_ledger_ids bigint[])
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  owned_ids bigint[];
  requested_count integer;
begin
  if actor is null then
    raise exception 'AUTH_REQUIRED' using errcode = '42501';
  end if;
  perform public.require_account_mfa();

  select count(*) into requested_count
  from (select distinct unnest(p_ledger_ids)) as requested;

  if requested_count = 0 then
    return 0;
  end if;

  -- Keep ledger ownership stable until the visibility records have been written.
  select array_agg(owned.id order by owned.id) into owned_ids
  from (
    select entry.id
    from public.pickle_ledger as entry
    where entry.user_id = actor and entry.id = any(p_ledger_ids)
    order by entry.id
    for share
  ) as owned;

  if coalesce(cardinality(owned_ids), 0) <> requested_count then
    raise exception 'PICKLE_ACTIVITY_ENTRY_UNAVAILABLE' using errcode = '42501';
  end if;

  insert into private.pickle_activity_hidden (user_id, ledger_id)
  select actor, owned.id from unnest(owned_ids) as owned(id)
  order by owned.id
  on conflict (user_id, ledger_id) do nothing;

  return requested_count;
end;
$$;

revoke all on function public.get_pickle_activity_history() from public, anon, authenticated, service_role;
revoke all on function public.hide_pickle_activity_entries(bigint[]) from public, anon, authenticated, service_role;
grant execute on function public.get_pickle_activity_history() to authenticated;
grant execute on function public.hide_pickle_activity_entries(bigint[]) to authenticated;

notify pgrst, 'reload schema';
commit;
