-- Native push derives from the same transactional notifications shown in the site.
begin;

create schema if not exists private;

create table private.mallinoi_push_installations (
  id uuid primary key,
  secret_hash bytea not null,
  platform text not null check (platform in ('ios', 'android')),
  token text,
  environment text check (environment in ('production', 'sandbox')),
  user_id uuid references auth.users(id) on delete set null,
  session_id uuid references auth.sessions(id) on delete set null,
  binding_id uuid not null default gen_random_uuid(),
  enabled boolean not null default false,
  current_pair_code uuid,
  expires_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (platform, environment, token)
);

create index mallinoi_push_installation_recipient_idx
  on private.mallinoi_push_installations (user_id, expires_at)
  where enabled;

create table private.mallinoi_push_pairings (
  code uuid primary key,
  installation_id uuid not null references private.mallinoi_push_installations(id) on delete cascade,
  token text not null,
  environment text not null check (environment in ('production', 'sandbox')),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  staged_user_id uuid references auth.users(id) on delete set null,
  staged_session_id uuid references auth.sessions(id) on delete set null,
  claim_proof uuid
);

create index mallinoi_push_pairing_expiry_idx on private.mallinoi_push_pairings (expires_at);

create table private.mallinoi_push_batches (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references auth.users(id) on delete cascade,
  kind text not null,
  post_id bigint,
  send_after timestamptz not null,
  prepared_at timestamptz,
  title text,
  body text,
  path text
);

create index mallinoi_push_batch_ready_idx
  on private.mallinoi_push_batches (send_after)
  where prepared_at is null;

create index mallinoi_push_batch_group_idx
  on private.mallinoi_push_batches (recipient_id, post_id, kind, send_after)
  where prepared_at is null and post_id is not null;

create table private.mallinoi_push_events (
  notification_id bigint primary key references public.user_notifications(id) on delete cascade,
  batch_id uuid not null references private.mallinoi_push_batches(id) on delete cascade
);
create index mallinoi_push_event_batch_idx on private.mallinoi_push_events (batch_id);

create table private.mallinoi_push_deliveries (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references private.mallinoi_push_batches(id) on delete cascade,
  installation_id uuid not null references private.mallinoi_push_installations(id) on delete cascade,
  binding_id uuid not null,
  next_attempt_at timestamptz not null default now(),
  attempts smallint not null default 0,
  lease_id uuid,
  lease_until timestamptz,
  finished_at timestamptz,
  outcome text,
  unique (batch_id, installation_id)
);

create index mallinoi_push_delivery_ready_idx on private.mallinoi_push_deliveries (next_attempt_at)
  where finished_at is null;

alter table private.mallinoi_push_installations enable row level security;
alter table private.mallinoi_push_pairings enable row level security;
alter table private.mallinoi_push_batches enable row level security;
alter table private.mallinoi_push_events enable row level security;
alter table private.mallinoi_push_deliveries enable row level security;

revoke all on private.mallinoi_push_installations, private.mallinoi_push_pairings,
  private.mallinoi_push_batches, private.mallinoi_push_events, private.mallinoi_push_deliveries
from public, anon, authenticated, service_role;

create function private.mallinoi_push_token_valid(p_platform text, p_token text)
returns boolean language sql immutable strict set search_path = '' as $$
  select case p_platform
    when 'ios' then length(p_token) between 32 and 512 and length(p_token) % 2 = 0 and p_token ~ '^[[:xdigit:]]+$'
    when 'android' then length(p_token) between 20 and 1024 and p_token ~ '^[A-Za-z0-9_:.=-]+$'
    else false
  end
$$;

create function private.mallinoi_push_session_valid(p_user uuid, p_session uuid)
returns boolean language sql stable set search_path = '' as $$
  select exists (
    select from auth.sessions s
    where s.id = p_session and s.user_id = p_user
      and (s.not_after is null or s.not_after > now())
  )
$$;

create function private.mallinoi_push_installation_secret(p_secret text)
returns bytea language sql immutable strict set search_path = '' as $$
  select case when p_secret ~ '^[A-Za-z0-9_-]{32,128}$'
    then sha256(convert_to(p_secret, 'UTF8')) end
$$;

create function private.lock_mallinoi_push_installation(p_id uuid, p_secret text)
returns private.mallinoi_push_installations language plpgsql set search_path = '' as $$
declare
  device private.mallinoi_push_installations;
begin
  select * into device from private.mallinoi_push_installations where id = p_id for update;
  if device.id is null or device.secret_hash is distinct from private.mallinoi_push_installation_secret(p_secret) then
    raise exception using errcode = '42501', message = 'PUSH_INSTALLATION_NOT_AUTHORIZED';
  end if;
  return device;
end
$$;

create function private.mallinoi_push_clear_stale_token(
  p_id uuid, p_platform text, p_environment text, p_token text
)
returns void language sql set search_path = '' as $$
  update private.mallinoi_push_installations d
  set token = null, enabled = false, binding_id = gen_random_uuid()
  where d.id <> p_id and d.platform = p_platform and d.environment = p_environment
    and d.token = p_token
    and (d.expires_at <= now() or not private.mallinoi_push_session_valid(d.user_id, d.session_id))
$$;

create function public.begin_mallinoi_push_pairing(
  p_installation_id uuid, p_installation_secret text, p_pair_code uuid,
  p_platform text, p_token text, p_environment text
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  digest bytea := private.mallinoi_push_installation_secret(p_installation_secret);
  device private.mallinoi_push_installations;
  existing_pair private.mallinoi_push_pairings;
  provider_token text := case when p_platform = 'ios' then lower(p_token) else p_token end;
begin
  if digest is null or p_installation_id is null or p_pair_code is null
    or coalesce(p_environment not in ('production', 'sandbox'), true)
    or (p_platform = 'android' and p_environment <> 'production')
    or not coalesce(private.mallinoi_push_token_valid(p_platform, provider_token), false) then
    raise exception using errcode = '22023', message = 'INVALID_PUSH_PAIRING';
  end if;

  insert into private.mallinoi_push_installations (id, secret_hash, platform)
  values (p_installation_id, digest, p_platform)
  on conflict (id) do nothing;
  device := private.lock_mallinoi_push_installation(p_installation_id, p_installation_secret);
  if device.platform <> p_platform then
    raise exception using errcode = '22023', message = 'INVALID_PUSH_PLATFORM';
  end if;

  -- A retry cannot extend the validity, make an old code current, or replay a consumed code.
  select * into existing_pair from private.mallinoi_push_pairings where code = p_pair_code;
  if existing_pair.code is not null then
    if existing_pair.installation_id <> p_installation_id or existing_pair.token <> provider_token
      or existing_pair.environment <> p_environment or device.current_pair_code is distinct from p_pair_code
      or existing_pair.consumed_at is not null or existing_pair.expires_at <= now() then
      raise exception using errcode = '42501', message = 'PUSH_PAIRING_UNAVAILABLE';
    end if;
    return;
  end if;

  if exists (
    select from private.mallinoi_push_installations d
    where d.id <> p_installation_id and d.platform = p_platform and d.environment = p_environment
      and d.token = provider_token and d.expires_at > now()
      and private.mallinoi_push_session_valid(d.user_id, d.session_id)
  ) then
    raise exception using errcode = '42501', message = 'PUSH_TOKEN_ALREADY_BOUND';
  end if;

  insert into private.mallinoi_push_pairings (code, installation_id, token, environment, expires_at)
  values (p_pair_code, p_installation_id, provider_token, p_environment, now() + interval '5 minutes');
  update private.mallinoi_push_installations
  set current_pair_code = p_pair_code, updated_at = now() where id = p_installation_id;
exception when unique_violation then
  raise exception using errcode = '42501', message = 'PUSH_PAIRING_UNAVAILABLE';
end
$$;

create function private.lock_mallinoi_push_pairing(p_code uuid, p_platform text)
returns private.mallinoi_push_pairings language plpgsql set search_path = '' as $$
declare
  device private.mallinoi_push_installations;
  pairing private.mallinoi_push_pairings;
begin
  select d.* into device
  from private.mallinoi_push_installations d
  join private.mallinoi_push_pairings p on p.installation_id = d.id
  where p.code = p_code for update of d;

  select * into pairing from private.mallinoi_push_pairings where code = p_code for update;
  if pairing.code is null or device.id is null or device.platform <> p_platform
    or device.current_pair_code is distinct from pairing.code
    or pairing.consumed_at is not null or pairing.expires_at <= now() then
    raise exception using errcode = '42501', message = 'PUSH_PAIRING_UNAVAILABLE';
  end if;
  return pairing;
end
$$;

create function private.bind_mallinoi_push_pairing(
  p_pairing private.mallinoi_push_pairings, p_user uuid, p_session uuid
)
returns uuid language plpgsql set search_path = '' as $$
declare
  device_platform text;
begin
  if not private.mallinoi_push_session_valid(p_user, p_session) then
    raise exception using errcode = '42501', message = 'PUSH_PAIRING_SESSION_EXPIRED';
  end if;
  select platform into strict device_platform from private.mallinoi_push_installations
  where id = p_pairing.installation_id;
  perform private.mallinoi_push_clear_stale_token(
    p_pairing.installation_id, device_platform, p_pairing.environment, p_pairing.token
  );

  update private.mallinoi_push_installations
  set user_id = p_user, session_id = p_session, token = p_pairing.token,
      environment = p_pairing.environment, enabled = true, current_pair_code = null,
      binding_id = case
        when user_id is not distinct from p_user and session_id is not distinct from p_session
          and token = p_pairing.token and environment = p_pairing.environment and enabled then binding_id
        else gen_random_uuid()
      end,
      expires_at = now() + interval '120 days', updated_at = now()
  where id = p_pairing.installation_id;

  update private.mallinoi_push_pairings set consumed_at = now() where code = p_pairing.code;
  return p_pairing.installation_id;
exception when unique_violation then
  raise exception using errcode = '42501', message = 'PUSH_TOKEN_ALREADY_BOUND';
end
$$;

create function public.claim_mallinoi_push_device(p_pair_code uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  pairing private.mallinoi_push_pairings;
begin
  perform public.require_account_mfa();
  pairing := private.lock_mallinoi_push_pairing(p_pair_code, 'ios');
  return private.bind_mallinoi_push_pairing(pairing, auth.uid(), (auth.jwt()->>'session_id')::uuid);
end
$$;

create function public.stage_android_mallinoi_push_pairing(p_pair_code uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  recipient uuid := auth.uid();
  caller_session uuid := (auth.jwt()->>'session_id')::uuid;
  pairing private.mallinoi_push_pairings;
  proof uuid;
begin
  perform public.require_account_mfa();
  if not private.mallinoi_push_session_valid(recipient, caller_session) then
    raise exception using errcode = '42501', message = 'PUSH_PAIRING_SESSION_EXPIRED';
  end if;

  pairing := private.lock_mallinoi_push_pairing(p_pair_code, 'android');
  if pairing.claim_proof is not null and (pairing.staged_user_id is distinct from recipient
    or pairing.staged_session_id is distinct from caller_session) then
    raise exception using errcode = '42501', message = 'PUSH_PAIRING_ALREADY_STAGED';
  end if;
  proof := coalesce(pairing.claim_proof, gen_random_uuid());
  update private.mallinoi_push_pairings
  set staged_user_id = recipient, staged_session_id = caller_session, claim_proof = proof
  where code = p_pair_code;
  return jsonb_build_object('installation_id', pairing.installation_id, 'claim_proof', proof);
end
$$;

create function public.complete_android_mallinoi_push_pairing(
  p_installation_id uuid, p_installation_secret text, p_pair_code uuid, p_claim_proof uuid
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  authorized_device private.mallinoi_push_installations;
  pairing private.mallinoi_push_pairings;
begin
  authorized_device := private.lock_mallinoi_push_installation(p_installation_id, p_installation_secret);
  -- Check the owned installation before another row can be locked.
  if authorized_device.current_pair_code is distinct from p_pair_code then
    raise exception using errcode = '42501', message = 'PUSH_PAIRING_UNAVAILABLE';
  end if;
  pairing := private.lock_mallinoi_push_pairing(p_pair_code, 'android');
  if p_claim_proof is null or p_claim_proof is distinct from pairing.claim_proof then
    raise exception using errcode = '42501', message = 'PUSH_PAIRING_UNAVAILABLE';
  end if;
  return private.bind_mallinoi_push_pairing(pairing, pairing.staged_user_id, pairing.staged_session_id);
end
$$;

create function public.unregister_mallinoi_push_device(p_installation_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_account_mfa();
  update private.mallinoi_push_installations
  set user_id = null, session_id = null, enabled = false, token = null, expires_at = null,
      current_pair_code = null, binding_id = gen_random_uuid(), updated_at = now()
  where id = p_installation_id and user_id = auth.uid();
end
$$;

create function public.is_mallinoi_push_device_linked(p_installation_id uuid)
returns boolean language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_account_mfa();
  return exists (
    select from private.mallinoi_push_installations d
    where d.id = p_installation_id and d.user_id = auth.uid()
      and d.session_id = (auth.jwt()->>'session_id')::uuid
      and d.token is not null and d.enabled and d.expires_at > now()
      and private.mallinoi_push_session_valid(d.user_id, d.session_id)
  );
end
$$;

create function public.disable_mallinoi_push_installation(p_installation_id uuid, p_installation_secret text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.lock_mallinoi_push_installation(p_installation_id, p_installation_secret);
  update private.mallinoi_push_installations
  set enabled = false, current_pair_code = null,
      binding_id = case when enabled then gen_random_uuid() else binding_id end,
      updated_at = now()
  where id = p_installation_id;
end
$$;

create function public.refresh_mallinoi_push_token(p_installation_id uuid, p_installation_secret text, p_token text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  device private.mallinoi_push_installations;
  provider_token text;
begin
  device := private.lock_mallinoi_push_installation(p_installation_id, p_installation_secret);
  provider_token := case when device.platform = 'ios' then lower(p_token) else p_token end;
  if not coalesce(private.mallinoi_push_token_valid(device.platform, provider_token), false)
    or device.environment is null or device.expires_at is null or device.expires_at <= now()
    or not private.mallinoi_push_session_valid(device.user_id, device.session_id) then
    raise exception using errcode = '42501', message = 'PUSH_PAIRING_REQUIRED';
  end if;

  perform private.mallinoi_push_clear_stale_token(p_installation_id, device.platform, device.environment, provider_token);
  update private.mallinoi_push_installations
  set binding_id = case when enabled and token = provider_token then binding_id else gen_random_uuid() end,
      token = provider_token, enabled = true, expires_at = now() + interval '120 days', updated_at = now()
  where id = p_installation_id;
exception when unique_violation then
  raise exception using errcode = '42501', message = 'PUSH_TOKEN_ALREADY_BOUND';
end
$$;

-- Group from the first event for 75 seconds. The window never moves when more activity arrives.
create function private.enqueue_mallinoi_push_event()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  grouped_post bigint;
  batch uuid;
  arrival timestamptz;
begin
  if new.notification_type not in (
    'post_reaction_like', 'post_reaction_dislike', 'post_comment', 'post_participant_comment',
    'suggestion_new', 'suggestion_reply', 'qna_new', 'qna_reply'
  ) or new.is_read or not exists (
    select from private.mallinoi_push_installations d
    where d.user_id = new.recipient_user_id and d.enabled and d.expires_at > now()
      and private.mallinoi_push_session_valid(d.user_id, d.session_id)
  ) then
    return new;
  end if;

  if new.notification_type in ('post_reaction_like', 'post_reaction_dislike', 'post_comment', 'post_participant_comment')
    and new.post_id > 0 then
    grouped_post := new.post_id;
    -- A comment can notify multiple recipients. Lock by post to keep a consistent lock order.
    perform pg_advisory_xact_lock(hashtextextended('mallinoi:push:post:' || grouped_post::text, 0));
  end if;
  arrival := clock_timestamp();

  if grouped_post is not null then
    select id into batch from private.mallinoi_push_batches
    where recipient_id = new.recipient_user_id and post_id = grouped_post and kind = new.notification_type
      and send_after > arrival and prepared_at is null
    order by send_after desc limit 1
    for update;
  end if;
  if batch is null then
    insert into private.mallinoi_push_batches (recipient_id, kind, post_id, send_after)
    values (new.recipient_user_id, new.notification_type, grouped_post,
      arrival + case when grouped_post is null then interval '0' else interval '75 seconds' end)
    returning id into batch;
  end if;
  insert into private.mallinoi_push_events (notification_id, batch_id) values (new.id, batch);
  return new;
end
$$;

create trigger mallinoi_native_push_event
after insert on public.user_notifications for each row
execute function private.enqueue_mallinoi_push_event();

create function private.prepare_mallinoi_push_batch(p_batch private.mallinoi_push_batches)
returns void language plpgsql set search_path = '' as $$
declare
  newest record;
  headline text;
  destination text := '/notifications.html';
begin
  select n.title, n.comment_id, n.action_url, count(*) over () as event_count into newest
  from private.mallinoi_push_events e
  join public.user_notifications n on n.id = e.notification_id
  where e.batch_id = p_batch.id and n.recipient_user_id = p_batch.recipient_id and not n.is_read
  order by n.id desc limit 1;

  if found then
    headline := coalesce(nullif(btrim(left(regexp_replace(newest.title, '[[:cntrl:]]+', ' ', 'g'), 120)), ''), '새 알림이 왔오이.');
    if p_batch.post_id is not null then
      destination := format('/post.html?id=%s', p_batch.post_id);
      if newest.event_count > 1 then
        headline := format(case p_batch.kind
          when 'post_reaction_like' then '내 게시물에 좋아요가 %s개 달렸오이.'
          when 'post_reaction_dislike' then '내 게시물에 참신해요가 %s개 달렸오이.'
          when 'post_participant_comment' then '참여한 게시물에 댓글·답글이 %s개 달렸오이.'
          else '내 게시물에 댓글·답글이 %s개 달렸오이.'
        end, newest.event_count);
      elsif p_batch.kind in ('post_comment', 'post_participant_comment') and newest.comment_id > 0 then
        destination := destination || '&comment=' || newest.comment_id::text;
      end if;
    elsif (p_batch.kind in ('suggestion_new', 'suggestion_reply') and
             newest.action_url ~ '^/suggestion[.]html[?]thread=[1-9][0-9]{0,18}$')
       or (p_batch.kind in ('qna_new', 'qna_reply') and
             newest.action_url ~ '^/qna[.]html[?]thread=[1-9][0-9]{0,18}$') then
      destination := newest.action_url;
    end if;

    insert into private.mallinoi_push_deliveries (batch_id, installation_id, binding_id)
    select p_batch.id, d.id, d.binding_id from private.mallinoi_push_installations d
    where d.user_id = p_batch.recipient_id and d.enabled and d.expires_at > now()
      and private.mallinoi_push_session_valid(d.user_id, d.session_id);
  end if;

  update private.mallinoi_push_batches
  set title = headline, path = destination, body = '앱에서 내용을 확인해줘.', prepared_at = now()
  where id = p_batch.id;
end
$$;

create function public.claim_mallinoi_push_deliveries(p_limit integer default 100)
returns table (delivery_id uuid, lease_id uuid, platform text, token text, environment text,
  title text, body text, path text, group_id uuid)
language plpgsql security definer set search_path = '' as $$
declare
  batch private.mallinoi_push_batches;
  batch_limit integer := least(greatest(coalesce(p_limit, 100), 1), 200);
begin
  -- Expire retries and old single-use codes without putting maintenance on the notification trigger.
  delete from private.mallinoi_push_batches b where b.id in (
    select old.id from private.mallinoi_push_batches old
    where old.send_after < now() - interval '2 days'
    limit 500 for update skip locked
  );
  delete from private.mallinoi_push_pairings p where p.code in (
    select old.code from private.mallinoi_push_pairings old
    where old.expires_at < now() - interval '1 day'
    limit 500 for update skip locked
  );
  delete from private.mallinoi_push_installations d where d.id in (
    select old.id from private.mallinoi_push_installations old
    where (
      ((old.user_id is null or old.session_id is null) and old.updated_at < now() - interval '1 day')
      or (old.expires_at <= now() and old.updated_at < now() - interval '30 days')
    ) and not exists (
      select from private.mallinoi_push_pairings p where p.installation_id = old.id and p.expires_at > now()
    )
    limit 500 for update skip locked
  );

  for batch in select b.* from private.mallinoi_push_batches b
    where b.prepared_at is null and b.send_after <= now()
    order by b.send_after, b.id limit batch_limit for update skip locked
  loop
    perform private.prepare_mallinoi_push_batch(batch);
  end loop;

  return query
  with candidates as materialized (
    select q.id
    from private.mallinoi_push_deliveries q
    join private.mallinoi_push_batches b on b.id = q.batch_id
    join private.mallinoi_push_installations d on d.id = q.installation_id and d.binding_id = q.binding_id
    where q.finished_at is null and q.next_attempt_at <= now()
      and q.attempts < 5 and (q.lease_until is null or q.lease_until <= now())
      and d.user_id = b.recipient_id and d.enabled and d.expires_at > now()
      and private.mallinoi_push_session_valid(d.user_id, d.session_id)
    order by q.next_attempt_at, q.id
    limit batch_limit for update of q skip locked
  ),
  leased as (
    update private.mallinoi_push_deliveries q
    set lease_id = gen_random_uuid(), lease_until = now() + interval '2 minutes', attempts = q.attempts + 1
    from candidates c where q.id = c.id
    returning q.*
  )
  select q.id, q.lease_id, d.platform, d.token, d.environment, b.title, b.body, b.path, b.id
  from leased q
  join private.mallinoi_push_batches b on b.id = q.batch_id
  join private.mallinoi_push_installations d on d.id = q.installation_id and d.binding_id = q.binding_id;
end
$$;

create function public.finish_mallinoi_push_delivery(p_delivery_id uuid, p_lease_id uuid, p_outcome text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  delivery private.mallinoi_push_deliveries;
begin
  if p_outcome is null or p_outcome not in ('sent', 'retry', 'invalid', 'drop') then
    raise exception using errcode = '22023', message = 'INVALID_PUSH_DELIVERY_OUTCOME';
  end if;

  update private.mallinoi_push_deliveries q
  set lease_id = null, lease_until = null,
      next_attempt_at = now() + make_interval(mins => 1 << greatest(q.attempts - 1, 0)),
      finished_at = case when p_outcome <> 'retry' or q.attempts >= 5 then now() end,
      outcome = case when p_outcome = 'retry' and q.attempts >= 5 then 'drop' else p_outcome end
  where q.id = p_delivery_id and q.lease_id = p_lease_id and q.finished_at is null
  returning q.* into delivery;
  if not found then return false; end if;

  if p_outcome = 'invalid' then
    update private.mallinoi_push_installations d
    set enabled = false, token = null, binding_id = gen_random_uuid()
    where d.id = delivery.installation_id and d.binding_id = delivery.binding_id;
  end if;
  return true;
end
$$;

revoke all on function
  private.mallinoi_push_token_valid(text, text),
  private.mallinoi_push_session_valid(uuid, uuid),
  private.mallinoi_push_installation_secret(text),
  private.lock_mallinoi_push_installation(uuid, text),
  private.mallinoi_push_clear_stale_token(uuid, text, text, text),
  private.lock_mallinoi_push_pairing(uuid, text),
  private.bind_mallinoi_push_pairing(private.mallinoi_push_pairings, uuid, uuid),
  private.enqueue_mallinoi_push_event(),
  private.prepare_mallinoi_push_batch(private.mallinoi_push_batches),
  public.begin_mallinoi_push_pairing(uuid, text, uuid, text, text, text),
  public.claim_mallinoi_push_device(uuid),
  public.stage_android_mallinoi_push_pairing(uuid),
  public.complete_android_mallinoi_push_pairing(uuid, text, uuid, uuid),
  public.unregister_mallinoi_push_device(uuid),
  public.is_mallinoi_push_device_linked(uuid),
  public.disable_mallinoi_push_installation(uuid, text),
  public.refresh_mallinoi_push_token(uuid, text, text),
  public.claim_mallinoi_push_deliveries(integer),
  public.finish_mallinoi_push_delivery(uuid, uuid, text)
from public, anon, authenticated, service_role;

grant execute on function
  public.begin_mallinoi_push_pairing(uuid, text, uuid, text, text, text),
  public.complete_android_mallinoi_push_pairing(uuid, text, uuid, uuid),
  public.disable_mallinoi_push_installation(uuid, text),
  public.refresh_mallinoi_push_token(uuid, text, text)
to anon;

grant execute on function
  public.claim_mallinoi_push_device(uuid),
  public.stage_android_mallinoi_push_pairing(uuid),
  public.unregister_mallinoi_push_device(uuid),
  public.is_mallinoi_push_device_linked(uuid)
to authenticated;

grant execute on function
  public.claim_mallinoi_push_deliveries(integer),
  public.finish_mallinoi_push_delivery(uuid, uuid, text)
to service_role;

notify pgrst, 'reload schema';
commit;
