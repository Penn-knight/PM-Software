// Keep only display metadata; timeline snapshots do not need the full AI prompt.
export function aiActivityReference(job) {
  let input = {};
  try { input = JSON.parse(job.prompt_input || '{}') || {}; } catch { /* Legacy records may have a plain-text prompt. */ }
  const title = typeof input.requirement_title === 'string' ? input.requirement_title.trim() : '';
  const moduleName = typeof input.module_name === 'string' ? input.module_name.trim() : '';
  return {id: job.id, project_id: job.project_id, title: title || moduleName, status: job.status};
}

export function aiActivityDisplay(log, job) {
  const name = job?.title || '';
  const title = name ? `${name} · AI 生成 #${log.target_id}` : `AI 生成 #${log.target_id}（资料不可用）`;
  const statuses = {pending: '等待中', running: '生成中', completed: '已完成', failed: '失败', canceled: '已取消'};
  const rawStatus = String(log.new_value || '').trim();
  const status = statuses[rawStatus] || rawStatus || '未记录';
  const oldStatus = statuses[log.old_value] || log.old_value;
  // Each entry describes the recorded event, not the job's current status.
  const description = log.action === 'status_changed' ? (oldStatus && rawStatus
    ? `将生成状态从“${oldStatus}”改为“${status}”` : `将生成状态改为${status}`)
    : log.action === 'created' ? `发起了用例生成${name ? `：${name}` : ''}`
    : log.action === 'deleted' ? `删除了用例生成记录${name ? `：${name}` : ''}`
    : `更新了用例生成记录${name ? `：${name}` : ''}`;
  return {title, description};
}
