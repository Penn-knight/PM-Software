// Work items use the Shanghai calendar. A date alone remains valid through
// that entire day. A timestamp is due at the specified instant.
const dayFormat = new Intl.DateTimeFormat('sv-SE', {timeZone: 'Asia/Shanghai'});
const dateOnly = /^\d{4}-\d{2}-\d{2}$/;
const timestamp = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/i;

export function deadlineTime(value) {
  const match = timestamp.exec(value);
  if (!match) return NaN;
  return Date.parse(value.replace(' ', 'T') + (match[1] ? '' : '+08:00'));
}

export function deadlineDay(value) {
  if (!value) return '';
  if (dateOnly.test(value)) return value;
  const time = deadlineTime(value);
  return Number.isFinite(time) ? dayFormat.format(time) : '';
}

export function deadlineBucket(value, now = Date.now(), today = dayFormat.format(now)) {
  if (!value) return 'undated';
  if (dateOnly.test(value)) {
    if (value < today) return 'overdue';
    return value === today ? 'today' : 'future';
  }
  const time = deadlineTime(value);
  if (!Number.isFinite(time)) return 'undated';
  if (time < now) return 'overdue';
  return dayFormat.format(time) === today ? 'today' : 'future';
}
