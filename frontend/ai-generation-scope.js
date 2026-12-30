// Only the creator can use an unpublished AI case. Once submitted, cases
// follow the normal review/library permissions even if the job stays private.
export function isGeneratedCase(item) {
  return item?.source === 'ai' || Number(item?.ai_job_id) > 0;
}

export function isPrivateGeneratedCase(item) {
  return isGeneratedCase(item) && (!item.status || item.status === 'draft' || item.status === 'deprecated');
}

export function ownsAIRecord(item, userID, projectID) {
  return Number(userID) > 0 && Number(projectID) > 0
    && Number(item?.created_by) === Number(userID) && Number(item?.project_id) === Number(projectID);
}

export function isMyGeneratedDraft(item, userID, projectID) {
  return isGeneratedCase(item) && (!item.status || item.status === 'draft') && ownsAIRecord(item, userID, projectID);
}

export function visibleCaseList(result, userID, projectID) {
  const cases = [];
  const steps = {};
  for (const item of result.test_cases || []) {
    if (Number(item.project_id) !== Number(projectID)) continue;
    if (isPrivateGeneratedCase(item) && !ownsAIRecord(item, userID, projectID)) continue;
    cases.push(item);
    const rows = result.steps_by_test_case?.[item.id];
    if (Array.isArray(rows)) steps[item.id] = rows;
  }
  return {cases, steps};
}
