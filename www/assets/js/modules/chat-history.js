// The server uses exclusive id cursors. Keep at most three pages in the DOM,
// even if the visitor browses years of messages in both directions.
const PAGE = 50;
const LIMIT = 3 * PAGE;

export function addPage(view, batch, direction) {
  const prior = view.messages;
  if (direction === 'earlier') {
    const all = batch.concat(prior);
    view.more = batch.length === PAGE;
    if (all.length > LIMIT) view.newer = true;
    view.messages = all.slice(0, LIMIT);
  } else if (direction === 'later') {
    const all = prior.concat(batch);
    if (all.length > LIMIT) view.more = true;
    view.messages = all.slice(-LIMIT);
    view.newer = batch.length === PAGE && view.messages.at(-1)?.id !== view.room.last_message?.id;
  } else {
    const overlap = prior.findIndex((m) => m.id === batch[0]?.id);
    const all = overlap > 0 ? prior.slice(0, overlap).concat(batch) : batch;
    if (overlap <= 0) view.more = batch.length === PAGE;
    if (all.length > LIMIT) view.more = true;
    view.messages = all.slice(-LIMIT);
    view.newer = false;
  }
}

export function formatBytes(bytes) {
  const size = Number(bytes);
  if (size < 1024) return `${size} B`;
  if (size < 1024 ** 2) return `${(size / 1024).toFixed(1)} KB`;
  if (size >= 1024 ** 3) return `${(size / 1024 ** 3).toFixed(1)} GB`;
  return `${(size / 1024 ** 2).toFixed(1)} MB`;
}

const expiryFormat = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});
export const seoulTime = (value) => expiryFormat.format(new Date(value));

// The room's server timestamp is authoritative even when the device clock is off.
// Physical cleanup may be waiting on a busy room while a user reads an old page.
export function discardExpired(view, asOf) {
  const now = Date.parse(asOf);
  if (!Number.isFinite(now)) return false;
  let changed = false;
  view.messages = view.messages.filter((m) => {
    if (Date.parse(m.expires_at) <= now) {
      changed = true;
      return false;
    }
    if (m.attachment && Date.parse(m.attachment.expires_at) <= now) {
      delete m.attachment;
      changed = true;
    }
    return true;
  });
  if (changed && !view.messages.length) {
    view.more = view.newer = false;
    view.loaded = false;
  }
  return changed;
}
