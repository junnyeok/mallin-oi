// assets/js/modules/pickle-status.js

const PICKLE_LOAD_TIMEOUT_MS = 8000;
let panelRevision = 0;

function $(id) {
  return document.getElementById(id);
}

function getSeoulDateKey() {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });

  return formatter.format(new Date());
}

function formatPickleAmount(value) {
  return `${Number(value || 0)} 🥒`;
}

function getTodayPicklePopupStats(entries = []) {
  const todayKey = getSeoulDateKey();

  const todayEntries = (entries || []).filter(
    (entry) => String(entry?.awarded_on || '') === todayKey,
  );

  const attendanceDone = todayEntries.some(
    (entry) =>
      entry?.reason_code === 'attendance' && Number(entry?.amount || 0) > 0,
  );

  const postCount = todayEntries.filter(
    (entry) =>
      entry?.reason_code === 'post_create' && Number(entry?.amount || 0) > 0,
  ).length;

  return {
    attendanceDone,
    postCount,
  };
}

async function loadMyPickleStatus(userId) {
  const { supabase } = await import('./supabase-client.js');
  const [
    { data: profileRow, error: profileError },
    { data: ledgerRows, error: ledgerError },
  ] = await Promise.all([
    supabase
      .from('profiles')
      .select('id, pickles')
      .eq('id', userId)
      .maybeSingle(),
    supabase
      .from('pickle_ledger')
      .select('amount, reason_code, awarded_on, created_at, id')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false }),
  ]);

  if (profileError) throw profileError;
  if (ledgerError) throw ledgerError;

  return {
    balance: Number(profileRow?.pickles || 0),
    entries: ledgerRows || [],
  };
}

async function loadCurrentPickleStatus() {
  const { getCurrentUser, showLoginRequiredPopup } = await import('./auth-store.js');
  const user = await getCurrentUser();
  return {
    status: user?.id ? await loadMyPickleStatus(user.id) : null,
    showLoginRequiredPopup,
  };
}

function closePicklePanel() {
  panelRevision += 1;
  const btn = $('pickleBtn');
  const panel = $('picklePanel');

  if (!btn || !panel) return;

  panel.hidden = true;
  btn.setAttribute('aria-expanded', 'false');
}

function openPicklePanel() {
  const btn = $('pickleBtn');
  const panel = $('picklePanel');

  if (!btn || !panel) return;

  panel.hidden = false;
  btn.setAttribute('aria-expanded', 'true');
}

function renderPickleStatus({ balance = 0, entries = [] } = {}) {
  const balanceEl = $('pickleBalanceValue');
  const attendanceEl = $('pickleAttendanceStatus');
  const postEl = $('picklePostStatus');
  const commentEl = $('pickleCommentStatus');

  const { attendanceDone, postCount } = getTodayPicklePopupStats(entries);

  if (balanceEl) {
    balanceEl.textContent = formatPickleAmount(balance);
  }

  if (attendanceEl) {
    attendanceEl.textContent = attendanceDone ? '완료 ✅' : '미완료 ❌';
  }

  if (postEl) {
    postEl.textContent = `${Math.min(postCount, 3)} / 3`;
  }

  if (commentEl) {
    commentEl.textContent = '게시물당 1회';
  }
}

function renderLoggedOutState() {
  renderPickleStatus({
    balance: 0,
    entries: [],
  });
  closePicklePanel();
}

let initialized = false;
let panelBound = false;

function bindGlobalPanelEvents() {
  if (panelBound) return;
  panelBound = true;

  const menu = $('pickleMenu');
  const panel = $('picklePanel');
  const closeBtn = $('pickleCloseBtn');

  closeBtn?.addEventListener('click', () => {
    closePicklePanel();
  });

  panel?.addEventListener('click', (event) => {
    if (event.target.closest?.('a[href]')) closePicklePanel();
  });

  window.addEventListener('mallin:before-pjax-swap', closePicklePanel);

  document.addEventListener('click', (event) => {
    if (!panel || panel.hidden) return;
    if (menu?.contains(event.target)) return;
    closePicklePanel();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      closePicklePanel();
    }
  });
}

async function refreshPickleStatus() {
  const revision = panelRevision;
  const { status } = await loadCurrentPickleStatus();
  if (revision !== panelRevision) return;

  if (!status) {
    renderLoggedOutState();
    return;
  }

  renderPickleStatus(status);
}

export function initPickleStatus() {
  const menu = $('pickleMenu');
  const btn = $('pickleBtn');
  const panel = $('picklePanel');

  if (!menu || !btn || !panel) return;

  menu.hidden = false;
  bindGlobalPanelEvents();

  if (initialized) return;

  initialized = true;

  btn.addEventListener('click', async (event) => {
    event.preventDefault();

    if (!panel.hidden) {
      closePicklePanel();
      return;
    }
    if (btn.disabled) return;

    const revision = panelRevision;
    btn.disabled = true;
    let timeout;
    try {
      const { status, showLoginRequiredPopup } = await Promise.race([
        loadCurrentPickleStatus(),
        new Promise((_, reject) => {
          timeout = window.setTimeout(() => reject(new Error('Pickle load timed out')), PICKLE_LOAD_TIMEOUT_MS);
        }),
      ]);
      if (revision !== panelRevision) return;
      if (!status) {
        renderLoggedOutState();
        showLoginRequiredPopup({
          title: '로그인이 필요해',
          message: '피클 현황은 로그인 후 확인할 수 있어.',
        });
        return;
      }
      renderPickleStatus(status);
      openPicklePanel();
    } catch (error) {
      if (revision !== panelRevision) return;
      console.error('[pickle-status] open failed:', error);
      window.alert('피클 현황을 불러오지 못했어요. 잠시 후 다시 눌러 주세요.');
    } finally {
      window.clearTimeout(timeout);
      btn.disabled = false;
    }
  });

  function refreshOpenPanel() {
    if (panel.hidden) return;
    void refreshPickleStatus().catch((error) => {
      console.error('[pickle-status] refresh failed:', error);
    });
  }

  window.addEventListener('focus', refreshOpenPanel);
  window.addEventListener('auth-changed', () => {
    panelRevision += 1;
    refreshOpenPanel();
  });
  window.addEventListener('pickle-balance-changed', refreshOpenPanel);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refreshOpenPanel();
  });
}
