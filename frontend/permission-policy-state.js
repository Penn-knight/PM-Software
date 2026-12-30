// Match the server's permission columns for display only. Keep the
// enterprise identity separate from each project's membership.
export function projectPermissionRole(user, membership) {
  if (['super_admin', 'admin'].includes(user.company_role)) return user.company_role;
  if (membership?.role === 'owner') return 'admin';
  if (membership?.role === 'observer' || user.company_role === 'guest') return 'guest';
  return user.company_role === 'project_admin' ? 'project_admin' : 'member';
}

// Compatibility for permission responses/cached snapshots predating policy_states.
// These display states mirror fixed backend rules; they never grant access.
export function permissionPolicyState(code, role, editor) {
  const supplied = editor?.policy_states?.[code]?.[role];
  if (['granted', 'denied', 'conditional'].includes(supplied)) return supplied;
  if (!['super_admin', 'admin', 'project_admin', 'member', 'guest'].includes(role)) return 'unknown';
  const elevated = role === 'super_admin' || role === 'admin';
  const dependent = (grant, granted = 'conditional') => {
    const value = editor?.matrix?.grants?.[role]?.[grant];
    return value === true ? granted : value === false ? 'denied' : 'unknown';
  };
  switch (code) {
    case 'policy:project-create':
    case 'policy:account-manage':
    case 'policy:calendar':
      return role === 'super_admin' ? 'granted' : 'denied';
    case 'policy:project-members':
    case 'policy:testcase-delete':
      return elevated ? 'granted' : 'denied';
    case 'policy:project-view':
      return 'granted';
    case 'policy:deadline':
      return role === 'guest' ? 'denied' : elevated ? 'granted' : 'conditional';
    case 'policy:task-list-delete':
      return dependent('task:create');
    case 'policy:bug-list-delete':
      return dependent('bug:create');
    case 'policy:bug-delete':
    case 'policy:testcase-manage':
      return elevated ? 'granted' : 'conditional';
    case 'policy:document-manage':
      return 'conditional';
    case 'policy:document-upload':
      return dependent('task:create', elevated ? 'granted' : 'conditional');
    default:
      return 'unknown';
  }
}
