package store

import "fmt"

// Events can include draft titles, comments and attachments. Authorize the
// referenced item, not the author of the event. Notifications have no project
// column, so their project filter is applied separately by the caller.
func (s *MemoryStore) testEventVisibleLocked(kind string, targetID, viewerID, projectID int64) bool {
	switch kind {
	case "ai_generation_job":
		job, ok := s.aiGenerationJobs[targetID]
		return ok && (projectID == 0 || job.ProjectID == projectID) && job.CreatedBy == viewerID
	case "test_run_result":
		result, ok := s.testRunResults[targetID]
		if !ok {
			return false
		}
		targetID = result.TestCaseID
	case "test_case":
	default:
		return true
	}
	item, ok := s.testCases[targetID]
	return ok && (projectID == 0 || item.ProjectID == projectID) && item.VisibleTo(viewerID)
}

// Apply this predicate before ORDER BY/LIMIT so private rows cannot consume
// the page, change the public cursor or suppress an older visible event.
func testEventVisibleSQL(event string, viewerID int64) string {
	scope := ""
	if event == "activity_logs" {
		scope = " AND tc.project_id=activity_logs.project_id"
	}
	return fmt.Sprintf(`((%[1]s.target_type<>'ai_generation_job' OR EXISTS(
		SELECT 1 FROM ai_generation_jobs tc WHERE tc.id=%[1]s.target_id%[2]s AND tc.created_by=%[3]d))
	AND (%[1]s.target_type<>'test_case' OR EXISTS(
		SELECT 1 FROM test_cases tc WHERE tc.id=%[1]s.target_id%[2]s AND %[4]s))
	AND (%[1]s.target_type<>'test_run_result' OR EXISTS(
		SELECT 1 FROM test_run_results tr JOIN test_cases tc ON tc.id=tr.test_case_id
		WHERE tr.id=%[1]s.target_id%[2]s AND %[4]s)))`,
		event, scope, viewerID, testCaseVisibleSQL("tc.", viewerID))
}
