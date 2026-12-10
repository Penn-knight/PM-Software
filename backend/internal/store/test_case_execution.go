package store

import (
	"encoding/json"
	"fmt"
	"project-management-system/backend/internal/domain"
	"strings"
	"time"
)

const executionPending = "execution_pending"
const executionCompleted = "execution_completed"
const testCaseSelectColumns = "id, case_code, project_id, module_id, import_module, import_feature, version_id, source_task_id, title, precondition, priority, case_type, status, source, ai_job_id, assignee_id, created_by, updated_by, created_at, updated_at, reviewed_by, reviewed_at, reject_reason, library_at, version_no, source_case_id, assigned_by, execution_result, actual_result, completed_at"

func resolveTestCaseFeatureLabel(importFeature, promptInput, importModule, title string) string {
	if feature := strings.TrimSpace(importFeature); feature != "" {
		return feature
	}
	if strings.TrimSpace(promptInput) != "" {
		var meta struct {
			FeatureName string `json:"feature_name"`
		}
		if json.Unmarshal([]byte(promptInput), &meta) == nil {
			if feature := strings.TrimSpace(meta.FeatureName); feature != "" {
				return feature
			}
		}
	}
	if module := strings.TrimSpace(importModule); module != "" {
		return module
	}
	return strings.TrimSpace(title)
}

func (store *MemoryStore) testCaseFeatureLabelLocked(tc domain.TestCase) string {
	promptInput := ""
	if tc.AIJobID > 0 {
		if job, ok := store.aiGenerationJobs[tc.AIJobID]; ok {
			promptInput = job.PromptInput
		}
	}
	return resolveTestCaseFeatureLabel(tc.ImportFeature, promptInput, tc.ImportModule, tc.Title)
}

func (store *MemoryStore) appendCaseAssignNotificationLocked(receiverID int64, tc domain.TestCase, actorID int64) {
	label := store.testCaseFeatureLabelLocked(tc)
	content := "你被分配测试用例：" + label
	cutoff := time.Now().UTC().Add(-60 * time.Second)
	for _, n := range store.notifications {
		if n.ReceiverID == receiverID && n.ActorID == actorID && n.Title == "用例指派" &&
			n.TargetType == "test_case" && n.Content == content && n.ReadAt == nil && !n.CreatedAt.Before(cutoff) {
			return
		}
	}
	store.appendNotificationLocked(receiverID, "用例指派", content, "test_case", tc.ID, actorID)
}

func (store *MySQLCLIStore) testCaseFeatureLabel(tc domain.TestCase) string {
	promptInput := ""
	if tc.AIJobID > 0 {
		if job, ok := store.AIGenerationJobByID(tc.AIJobID); ok {
			promptInput = job.PromptInput
		}
	}
	return resolveTestCaseFeatureLabel(tc.ImportFeature, promptInput, tc.ImportModule, tc.Title)
}

func (store *MySQLCLIStore) appendCaseAssignNotification(receiverID int64, tc domain.TestCase, actorID int64) {
	label := store.testCaseFeatureLabel(tc)
	content := "你被分配测试用例：" + label
	_ = store.execOnly(fmt.Sprintf(`INSERT INTO notifications (receiver_id, title, content, target_type, target_id, actor_id)
SELECT %d, '用例指派', %s, 'test_case', %d, %d FROM DUAL
WHERE NOT EXISTS (
  SELECT 1 FROM notifications
  WHERE receiver_id=%d AND actor_id=%d AND title='用例指派' AND target_type='test_case'
    AND content=%s AND read_at IS NULL AND created_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 60 SECOND)
)`, receiverID, sqlString(content), tc.ID, actorID, receiverID, actorID, sqlString(content)))
	store.enqueueDesktopNotification(receiverID, tc.ID, actorID, "test_case", "用例指派")
}

// JSON quoting distinguishes an empty remark from a legacy NULL in CLI results.
func testCaseProjection(prefix string) string {
	return prefix + strings.ReplaceAll(testCaseSelectColumns, ", ", ", "+prefix) + ", JSON_QUOTE(" + prefix + "remark) AS remark_json"
}

// Assignment snapshots the library case; execution never edits its source.
func (store *MemoryStore) copyTestCaseForExecutionLocked(source domain.TestCase, assigneeID int64, actor domain.User) (domain.TestCase, error) {
	now := time.Now().UTC()
	item := source
	item.ID = store.nextTestCaseID
	store.nextTestCaseID++
	item.CaseCode = ""
	item.SourceCaseID, item.AssignedBy, item.AssigneeID = source.ID, actor.ID, assigneeID
	item.Status, item.ExecutionResult, item.ActualResult = executionPending, "", ""
	item.CompletedAt = nil
	item.CreatedAt, item.UpdatedAt, item.UpdatedBy = now, now, actor.ID
	store.testCases[item.ID] = item
	for _, step := range store.listTestCaseStepsLocked(source.ID) {
		step.ID = store.nextTestCaseStepID
		store.nextTestCaseStepID++
		step.TestCaseID, step.CreatedAt, step.UpdatedAt = item.ID, now, now
		store.testCaseSteps[step.ID] = step
	}
	store.appendActivityLocked(item.ProjectID, actor.ID, "test_case", item.ID, "assignee_changed", "0", formatID(assigneeID))
	store.appendCaseAssignNotificationLocked(assigneeID, item, actor.ID)
	return item, nil
}

func (store *MemoryStore) CompleteTestCaseExecution(id int64, result, actualResult string, actor domain.User) (domain.TestCase, error) {
	store.mu.Lock()
	defer store.mu.Unlock()
	item, ok := store.testCases[id]
	if !ok {
		return domain.TestCase{}, ErrNotFound
	}
	if item.AssigneeID != actor.ID || !store.hasProjectPermissionLocked(actor, item.ProjectID, "testcase:execute") {
		return domain.TestCase{}, ErrUnauthorized
	}
	if item.SourceCaseID == 0 || item.Status != executionPending || (result != "passed" && result != "failed") {
		return domain.TestCase{}, ErrInvalidState
	}
	now := time.Now().UTC()
	item.Status, item.ExecutionResult, item.ActualResult = executionCompleted, result, strings.TrimSpace(actualResult)
	item.CompletedAt, item.UpdatedAt, item.UpdatedBy = &now, now, actor.ID
	store.testCases[id] = item
	store.appendActivityLocked(item.ProjectID, actor.ID, "test_case", id, "execution_completed", executionPending, result)
	return item, nil
}

func (store *MySQLCLIStore) copyTestCaseForExecution(source domain.TestCase, assigneeID int64, actor domain.User) (domain.TestCase, error) {
	// One transaction keeps the snapshot and all its steps together.
	id, err := store.execInsert(fmt.Sprintf(`START TRANSACTION;
 SELECT id INTO @source_id FROM test_cases WHERE id = %d AND deleted_at IS NULL FOR UPDATE;
 INSERT INTO test_cases (project_id,module_id,import_module,import_feature,version_id,source_task_id,title,precondition,priority,case_type,remark,status,source,ai_job_id,assignee_id,created_by,updated_by,source_case_id,assigned_by,reviewed_by,reviewed_at,reject_reason,library_at,version_no)
 SELECT project_id,module_id,import_module,import_feature,version_id,source_task_id,title,precondition,priority,case_type,remark,'execution_pending',source,ai_job_id,%d,created_by,%d,id,%d,reviewed_by,reviewed_at,reject_reason,library_at,version_no FROM test_cases WHERE id=%d AND deleted_at IS NULL AND status='in_library' AND source_case_id=0;
 SET @execution_id = IF(ROW_COUNT() = 1, LAST_INSERT_ID(), 0);
 INSERT INTO test_case_steps (test_case_id,step_order,action,expected_result)
 SELECT @execution_id,step_order,action,expected_result FROM test_case_steps WHERE test_case_id=%d AND @execution_id>0;
 COMMIT;
 SELECT @execution_id AS id;`, source.ID, assigneeID, actor.ID, actor.ID, source.ID, source.ID))
	if err != nil {
		return domain.TestCase{}, err
	}
	if id == 0 {
		return domain.TestCase{}, ErrInvalidState
	}
	item, ok := store.TestCaseByID(id)
	if !ok {
		return domain.TestCase{}, ErrNotFound
	}
	store.appendActivity(item.ProjectID, actor.ID, "test_case", item.ID, "assignee_changed", "0", formatID(assigneeID))
	store.appendCaseAssignNotification(assigneeID, item, actor.ID)
	return item, nil
}

func (store *MySQLCLIStore) CompleteTestCaseExecution(id int64, result, actualResult string, actor domain.User) (domain.TestCase, error) {
	item, ok := store.TestCaseByID(id)
	if !ok {
		return domain.TestCase{}, ErrNotFound
	}
	if item.AssigneeID != actor.ID || !store.HasProjectPermission(actor, item.ProjectID, "testcase:execute") {
		return domain.TestCase{}, ErrUnauthorized
	}
	if item.SourceCaseID == 0 || item.Status != executionPending || (result != "passed" && result != "failed") {
		return domain.TestCase{}, ErrInvalidState
	}
	affected, err := store.execInsert(fmt.Sprintf("UPDATE test_cases SET status='execution_completed', execution_result=%s, actual_result=%s, completed_at=UTC_TIMESTAMP(), updated_by=%d WHERE id=%d AND assignee_id=%d AND status='execution_pending' AND deleted_at IS NULL; SELECT ROW_COUNT() AS id;", sqlString(result), sqlString(strings.TrimSpace(actualResult)), actor.ID, id, actor.ID))
	if err != nil {
		return domain.TestCase{}, err
	}
	if affected != 1 {
		return domain.TestCase{}, ErrInvalidState
	}
	store.appendActivity(item.ProjectID, actor.ID, "test_case", id, "execution_completed", executionPending, result)
	item, _ = store.TestCaseByID(id)
	return item, nil
}
