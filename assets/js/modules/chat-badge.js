import { getCurrentUser } from './auth-store.js';
import { supabase } from './supabase-client.js';

// The bottom bar survives PJAX navigation. Never reuse a previous account's count.
let initialized = false;
let revision = 0;
function show(count) {
  const badge = document.getElementById('chatNavBadge');
  if (!badge) return;
  badge.hidden = !count;
  badge.textContent = count ? (count > 99 ? '99+' : String(count)) : '';
  badge.parentElement
    .closest('a')
    .setAttribute('aria-label', count ? `채팅, 안 읽은 메시지 ${count}개` : '채팅');
}

async function refresh(event) {
  if (document.hidden || !document.getElementById('chatNavBadge')) return;
  const request = ++revision;
  try {
    const user = await getCurrentUser();
    if (revision !== request) return;
    if (!user) return show(0);
    if (event?.detail?.userId === user.id) return show(event.detail.count);
    if (event && document.getElementById('chatApp')?.dataset.ready) return;
    const { data, error } = await supabase.rpc('chat_unread');
    if (!error && revision === request) show(Number(data));
  } catch {
    // Keep the last known count during a temporary network interruption.
  }
}

export function initChatBadge() {
  if (!initialized) {
    initialized = true;
    for (const event of ['focus', 'auth-changed', 'mallin:chat-notified', 'mallin:chat-count']) {
      window.addEventListener(event, refresh);
    }
    document.addEventListener('visibilitychange', refresh);
    supabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT' || event === 'SIGNED_IN') {
        ++revision;
        show(0);
        setTimeout(refresh, 0);
      }
    });
    setInterval(() => {
      if (!document.getElementById('chatApp')) void refresh();
    }, 30000);
  }
  void refresh();
}
