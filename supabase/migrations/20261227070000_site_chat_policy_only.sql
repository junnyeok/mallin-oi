begin;

-- The scheduled retention policy manages conversation history for members.
-- Keep the owner functions for compatibility with earlier migrations.
revoke all on function public.chat_storage(uuid), public.chat_clear(uuid, bigint, integer)
from public, anon, authenticated, service_role;

notify pgrst, 'reload schema';
commit;
