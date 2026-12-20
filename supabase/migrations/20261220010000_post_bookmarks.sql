begin;

-- 2026-12-20: 회원별 게시글 북마크. 원본 본문과 첨부파일은 복제하지 않는다.
create table if not exists public.post_bookmarks (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  post_id bigint not null references public.posts(id) on delete cascade,
  saved_at timestamptz not null default now(),
  primary key (user_id, post_id)
);

create index if not exists post_bookmarks_user_saved_at_idx
  on public.post_bookmarks (user_id, saved_at desc, post_id desc);
create index if not exists post_bookmarks_post_id_idx
  on public.post_bookmarks (post_id);

alter table public.post_bookmarks enable row level security;
revoke all on public.post_bookmarks from public, anon, authenticated;
grant select, delete on public.post_bookmarks to authenticated;
grant insert (user_id, post_id) on public.post_bookmarks to authenticated;

drop policy if exists post_bookmarks_read_own on public.post_bookmarks;
create policy post_bookmarks_read_own on public.post_bookmarks
  for select to authenticated using (user_id = (select auth.uid()));

drop policy if exists post_bookmarks_insert_public_own on public.post_bookmarks;
create policy post_bookmarks_insert_public_own on public.post_bookmarks
  for insert to authenticated with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.posts_public_list as post
      where post.id = post_bookmarks.post_id and post.is_private is false
    )
  );

drop policy if exists post_bookmarks_delete_own on public.post_bookmarks;
create policy post_bookmarks_delete_own on public.post_bookmarks
  for delete to authenticated using (user_id = (select auth.uid()));

drop policy if exists mallinoi_member_mfa on public.post_bookmarks;
create policy mallinoi_member_mfa on public.post_bookmarks
  as restrictive for all to authenticated
  using ((select public.account_mfa_legacy_access()) or (select public.account_mfa_verified(false)))
  with check ((select public.account_mfa_legacy_access()) or (select public.account_mfa_verified(false)));

notify pgrst, 'reload schema';
commit;
