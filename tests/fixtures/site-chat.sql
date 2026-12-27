-- Minimal application dependencies for a fresh in-memory PostgreSQL instance.
create role anon;
create role authenticated;
create role service_role;
create schema auth;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
create function public.require_account_mfa() returns void language plpgsql stable as $$
begin
  if current_setting('test.mfa', true) = 'false' then
    raise exception 'MFA_REQUIRED' using errcode = '42501';
  end if;
end
$$;

create table public.profiles (
  id uuid primary key references auth.users on delete cascade,
  nickname text not null,
  profile_image_url text
);
create view public.public_profiles as select id, nickname, profile_image_url from public.profiles;
create table public.community_member_blocks (
  member_id uuid default auth.uid() references auth.users on delete cascade,
  blocked_id uuid references auth.users on delete cascade,
  primary key (member_id, blocked_id),
  check (member_id <> blocked_id)
);
create table public.user_notifications (
  id bigint generated always as identity primary key,
  recipient_user_id uuid not null references auth.users on delete cascade,
  actor_user_id uuid not null references auth.users on delete cascade,
  actor_nickname text not null default '익명',
  notification_type text not null check (notification_type in ('post_comment', 'qna_new')),
  title text not null,
  message text not null default '',
  metadata jsonb not null default '{}',
  action_url text,
  post_id bigint,
  comment_id bigint,
  item_id text,
  is_read boolean not null default false,
  created_at timestamptz not null default now(),
  read_at timestamptz
);

-- Match the site's recipient-only visibility for the shared bell feed.
grant usage on schema auth to authenticated;
grant select on public.user_notifications to authenticated;
alter table public.user_notifications enable row level security;
create policy own_notifications on public.user_notifications for select to authenticated
  using (recipient_user_id = auth.uid());
