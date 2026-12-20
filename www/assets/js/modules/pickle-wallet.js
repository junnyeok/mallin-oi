const SEOUL_DATE_FORMAT = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Seoul',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const SEOUL_DAY_MS = 24 * 60 * 60 * 1000;
const LEDGER_PAGE_SIZE = 500;

export function getSeoulDateKey(value = new Date()) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const parts = Object.fromEntries(SEOUL_DATE_FORMAT.formatToParts(date).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function getSeoulDayRange(value = new Date()) {
  const dateKey = getSeoulDateKey(value);
  const start = new Date(`${dateKey}T00:00:00+09:00`);
  return { dateKey, start: start.toISOString(), end: new Date(start.getTime() + SEOUL_DAY_MS).toISOString() };
}

export function formatPickleNumber(value) {
  if (value === null || value === undefined) return '—';
  const number = Number(value);
  return Number.isFinite(number) ? number.toLocaleString('ko-KR') : '—';
}

export function formatPickleChange(value) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
  const number = Number(value);
  if (number === 0) return '0';
  return `${number > 0 ? '+' : '−'}${formatPickleNumber(Math.abs(number))}`;
}

export function summarizeTodayPickles(entries, dateKey) {
  let earned = 0;
  let spent = 0;
  let attendanceDone = false;
  let postCount = 0;

  for (const entry of entries) {
    const amount = Number(entry.amount);
    if (!Number.isFinite(amount)) continue;
    if (amount > 0) {
      earned += amount;
      if (entry.awarded_on === dateKey) {
        if (entry.reason_code === 'attendance') attendanceDone = true;
        if (entry.reason_code === 'post_create') postCount += 1;
      }
    } else if (amount < 0) {
      spent -= amount;
    }
  }

  return { earned, spent, attendanceDone, postCount: Math.min(postCount, 3) };
}

async function loadTodayPickleEntries(client, userId, { start, end }) {
  const entries = [];
  for (let offset = 0; ; offset += LEDGER_PAGE_SIZE) {
    const { data, error } = await client
      .from('pickle_ledger')
      .select('id, amount, reason_code, awarded_on')
      .eq('user_id', userId)
      .gte('created_at', start)
      .lt('created_at', end)
      .order('id', { ascending: true })
      .range(offset, offset + LEDGER_PAGE_SIZE - 1);
    if (error) throw error;
    const rows = data || [];
    entries.push(...rows);
    if (rows.length < LEDGER_PAGE_SIZE) return entries;
  }
}

export async function loadPickleWallet(client, userId, now = new Date()) {
  const range = getSeoulDayRange(now);
  const [profile, entries] = await Promise.all([
    client.from('profiles').select('pickles').eq('id', userId).maybeSingle(),
    loadTodayPickleEntries(client, userId, range).catch((error) => {
      console.warn('[pickle-wallet] daily ledger unavailable:', error);
      return null;
    }),
  ]);
  if (profile.error) throw profile.error;

  return {
    balance: profile.data?.pickles ?? null,
    today: entries ? summarizeTodayPickles(entries, range.dateKey) : null,
  };
}
