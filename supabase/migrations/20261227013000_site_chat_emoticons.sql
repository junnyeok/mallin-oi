begin;

-- A chat sticker requires both a paid receipt and the corresponding inventory
-- row. The equipped flag belongs to post/comment preferences, not the chat tray.
create function private.chat_paid_emoticons(account_id uuid)
returns table (item_id text, emoticon_code text)
language sql stable set search_path = '' as $$
  select e.item_id, e.emoticon_code
  from public.user_emoticons e
  join public.user_store_items s using (user_id, item_id)
  where e.user_id = account_id and s.purchase_price > 0
    and e.item_id <> 'emo-basic-01' and e.emoticon_code !~* '^free-'
$$;

create function public.chat_emoticons() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := private.chat_user();
begin
  return (
    select coalesce(jsonb_agg(to_jsonb(e) order by e.item_id, e.emoticon_code), '[]'::jsonb)
    from private.chat_paid_emoticons(actor) e
  );
end;
$$;

-- Only newly inserted messages are checked, including attachment captions.
-- Retries of already accepted messages and previously received text stay valid.
create function private.check_chat_emoticons() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (
    select lower(token[1] collate "C")
    from regexp_matches(new.body collate "C", '\[emo:([a-z0-9-]+)\]', 'gi') as tokens(token)
    except
    select e.emoticon_code from private.chat_paid_emoticons(new.sender_id) e
  ) then
    raise exception 'Chat emoticon unavailable' using errcode = '42501';
  end if;
  return null;
end;
$$;

revoke all on function private.chat_paid_emoticons(uuid), private.check_chat_emoticons(),
  public.chat_emoticons() from public, anon, authenticated, service_role;
grant execute on function public.chat_emoticons() to authenticated;

create trigger check_chat_emoticons
  after insert on private.chat_messages
  for each row when (new.body ~* '\[emo:')
  execute function private.check_chat_emoticons();

commit;
