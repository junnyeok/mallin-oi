-- Local profile and inventory columns present in the full site.
alter table public.profiles add column is_admin boolean not null default false;
create table public.user_store_items (
  user_id uuid references auth.users,
  item_id text not null,
  purchase_price integer not null,
  primary key(user_id, item_id)
);
create table public.user_emoticons (
  user_id uuid references auth.users,
  item_id text not null,
  emoticon_code text not null,
  is_equipped boolean not null,
  primary key(user_id, item_id, emoticon_code)
);
