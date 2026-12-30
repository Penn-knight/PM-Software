const creationDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' });
const standardPlatforms = new Set(['iOS', 'Android', 'PC']);

export function workItemCreationDates(now = new Date()) {
  const startDate = creationDay.format(now);
  const due = new Date(startDate + 'T00:00:00Z');
  due.setUTCDate(due.getUTCDate() + 7);
  return { startDate, dueDate: due.toISOString().slice(0, 10) };
}

export function followCreationStart(dueSetting, startDate) {
  if (!dueSetting?.defaultDueDate) return '';
  const dueDate = startDate > dueSetting.defaultDueDate ? startDate : dueSetting.defaultDueDate;
  dueSetting.end_at = dueDate + 'T23:59:59+08:00';
  return dueDate;
}

export function setBugCreationOptions(form) {
  for (const [name, preferred] of Object.entries({ type: '功能', priority: 'P2', severity: 'major', is_reproducible: 'true' })) {
    const select = form.elements[name];
    const enabled = Array.from(select.options).filter(option => !option.disabled && option.value !== '');
    select.value = (enabled.find(option => option.value === preferred) || enabled[0])?.value || '';
  }
  for (const input of form.querySelectorAll('input[name="platforms"]')) {
    input.checked = !input.disabled && standardPlatforms.has(input.value);
  }
}

export function defaultBugVersionID(options, listName) {
  const normalize = name => String(name || '').trim().replace(/版本$/, '').trim().toLowerCase();
  const list = normalize(listName);
  if (!list) return '0';
  const versions = Array.from(options).filter(option => Number(option.value) > 0 && !option.disabled
    && option.dataset.versionStatus !== 'archived' && normalize(option.textContent) === list);
  const rank = option => Number(['', 'active'].includes(option.dataset.versionStatus || ''));
  versions.sort((a, b) => rank(b) - rank(a) || Number(b.value) - Number(a.value));
  return versions[0]?.value || '0';
}
