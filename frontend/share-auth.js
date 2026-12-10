// Carry only the work-item identity through authentication, never an arbitrary redirect.
export function sharedWorkItemPath(href) {
  const url = new URL(href, 'http://local.invalid');
  for (const kind of ['task', 'bug']) {
    const id = url.searchParams.get(kind);
    if (id && /^\d+$/.test(id) && Number.isSafeInteger(Number(id)) && Number(id) > 0) {
      return `/?${kind}=${Number(id)}`;
    }
  }
  return '/';
}

export function shareRegistrationPath(href) {
  return `/join-enterprise.html${sharedWorkItemPath(href).slice(1)}`;
}

export function enterpriseInvitationToken(value) {
  const text = String(value || '').trim();
  if (/^https?:\/\//i.test(text)) {
    try { return new URL(text).hash.slice(1); }
    catch { return ''; }
  }
  return text.replace(/^#/, '');
}
