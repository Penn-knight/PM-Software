package store

import (
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"project-management-system/backend/internal/domain"
)

type CaseExecutionInput struct {
	ID     int64  `json:"id"`
	Result string `json:"result"`
}

// Return only the changed IDs and timestamps. The shared actual result can
// be quite long and must not be repeated thousands of times in the response.
type CaseExecutionReceipt struct {
	ID          int64     `json:"id"`
	CompletedAt time.Time `json:"completed_at"`
}

func validateCaseExecutions(items []CaseExecutionInput, actualResult string) error {
	// Match the byte limit of test_cases.actual_result (MySQL TEXT).
	if len(actualResult) > 65535 || len(items) == 0 || len(items) > 10000 {
		return ErrInvalidState
	}
	ids := make([]int64, len(items))
	for i, item := range items {
		if item.Result != "passed" && item.Result != "failed" {
			return ErrInvalidState
		}
		ids[i] = item.ID
	}
	return validateLibraryCaseIDs(ids)
}

func (s *MemoryStore) CompleteTestCaseExecutions(projectID int64, items []CaseExecutionInput, actualResult string, actor domain.User) ([]CaseExecutionReceipt, error) {
	actualResult = strings.TrimSpace(actualResult)
	if err := validateCaseExecutions(items, actualResult); err != nil {
		return nil, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.hasProjectPermissionLocked(actor, projectID, "testcase:execute") {
		return nil, ErrUnauthorized
	}
	now := time.Now().UTC()
	receipts := make([]CaseExecutionReceipt, 0, len(items))
	for _, input := range items {
		item, ok := s.testCases[input.ID]
		if !ok || item.ProjectID != projectID || item.AssigneeID != actor.ID || item.SourceCaseID <= 0 {
			continue
		}
		if item.Status == executionPending {
			item = s.completeExecutionLocked(item, input.Result, actualResult, actor, now)
		} else if item.Status != executionCompleted || item.UpdatedBy != actor.ID || item.ExecutionResult != input.Result || item.ActualResult != actualResult || item.CompletedAt == nil {
			continue
		}
		receipts = append(receipts, CaseExecutionReceipt{item.ID, *item.CompletedAt})
	}
	return receipts, nil
}

func (s *MySQLCLIStore) CompleteTestCaseExecutions(projectID int64, items []CaseExecutionInput, actualResult string, actor domain.User) ([]CaseExecutionReceipt, error) {
	actualResult = strings.TrimSpace(actualResult)
	if err := validateCaseExecutions(items, actualResult); err != nil {
		return nil, err
	}
	if !s.ProjectPermissionDirectory(actor.ID, []int64{projectID})[projectID]["testcase:execute"] {
		return nil, ErrUnauthorized
	}
	// Lock eligible copies in ID order. Echo an identical retry after a lost
	// response, but never overwrite a completed result or log it twice.
	selection, err := json.Marshal(items)
	if err != nil {
		return nil, err
	}
	rows, err := s.queryRows(fmt.Sprintf(`CREATE TEMPORARY TABLE case_completion (
  id BIGINT PRIMARY KEY, seq INT NOT NULL, result VARCHAR(16) NOT NULL, pending BOOLEAN NOT NULL
);
START TRANSACTION;
SET @project=%d, @actor=%d, @actual=%s;
INSERT INTO case_completion(id,seq,result,pending)
SELECT t.id,sel.seq,sel.result,t.status='execution_pending'
FROM JSON_TABLE(%s, '$[*]' COLUMNS(seq FOR ORDINALITY, id BIGINT PATH '$.id', result VARCHAR(16) PATH '$.result')) sel
JOIN test_cases t ON t.id=sel.id
WHERE t.project_id=@project AND t.deleted_at IS NULL AND t.assignee_id=@actor AND t.source_case_id>0
AND (t.status='execution_pending' OR (t.status='execution_completed' AND t.updated_by=@actor
  AND t.completed_at IS NOT NULL AND CAST(t.execution_result AS BINARY)=CAST(sel.result AS BINARY)
  AND CAST(t.actual_result AS BINARY)=CAST(@actual AS BINARY)))
ORDER BY t.id FOR UPDATE OF t;
UPDATE case_completion c JOIN test_cases t ON t.id=c.id
SET t.status='execution_completed', t.execution_result=c.result, t.actual_result=@actual,
    t.completed_at=UTC_TIMESTAMP(), t.updated_by=@actor
WHERE c.pending;
INSERT INTO activity_logs(project_id,actor_id,target_type,target_id,action,old_value,new_value)
SELECT @project,@actor,'test_case',id,'execution_completed','execution_pending',result
FROM case_completion WHERE pending ORDER BY seq;
SELECT t.id,t.completed_at FROM case_completion c JOIN test_cases t ON t.id=c.id ORDER BY c.seq;
COMMIT;`, projectID, actor.ID, sqlString(actualResult), sqlString(string(selection))))
	if err != nil {
		return nil, normalizeMySQLError(err)
	}
	receipts := make([]CaseExecutionReceipt, 0, len(rows))
	for _, row := range rows {
		receipts = append(receipts, CaseExecutionReceipt{toInt64(row["id"]), parseTime(row["completed_at"])})
	}
	return receipts, nil
}
