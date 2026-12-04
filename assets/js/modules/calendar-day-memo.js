export function appendCalendarDayMemo(root, schedules) {
  if (schedules.length !== 1) return;

  const [schedule] = schedules;
  const memo = String(schedule.memo || schedule.note || '').trim();
  if (!memo) return;

  const preview = root.ownerDocument.createElement('span');
  preview.className = 'calendar-day-memo';
  preview.textContent = memo;
  preview.title = memo;
  root.append(preview);
}
