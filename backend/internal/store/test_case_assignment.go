package store

import (
	"encoding/json"
	"fmt"

	"project-management-system/backend/internal/domain"
)

func (s *MemoryStore) AssignTestCases(projectID int64, ids []int64, assigneeID int64, actor domain.User) ([]domain.TestCase, [][]domain.TestCaseStep, error) {
	if assigneeID <= 0 || validateLibraryCaseIDs(ids) != nil {
		return nil, nil, ErrInvalidState
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.hasProjectPermissionLocked(actor, projectID, "testcase:assign") || !s.canAssignProjectUserLocked(projectID, assigneeID) {
		return nil, nil, ErrUnauthorized
	}

	// Validate every original before creating the first execution copy.
	index := make(map[int64]int, len(ids))
	steps := make([][]domain.TestCaseStep, len(ids))
	for i, id := range ids {
		item, ok := s.testCases[id]
		if !ok || item.ProjectID != projectID || item.SourceCaseID != 0 || item.Status != domain.TestCaseStatusInLibrary {
			return nil, nil, ErrInvalidState
		}
		index[id] = i
		steps[i] = []domain.TestCaseStep{}
	}
	for _, step := range s.testCaseSteps {
		if i, ok := index[step.TestCaseID]; ok {
			steps[i] = append(steps[i], step)
		}
	}
	cases := make([]domain.TestCase, len(ids))
	for i, id := range ids {
		sortTestCaseSteps(steps[i])
		cases[i] = s.copyTestCaseForExecutionLocked(s.testCases[id], steps[i], assigneeID, actor)
	}
	return cases, steps, nil
}

func (s *MySQLCLIStore) AssignTestCases(projectID int64, ids []int64, assigneeID int64, actor domain.User) ([]domain.TestCase, [][]domain.TestCaseStep, error) {
	if assigneeID <= 0 || validateLibraryCaseIDs(ids) != nil {
		return nil, nil, ErrInvalidState
	}
	// The directory reads the active account, membership and grants together.
	// It contains only visible projects, so self-assignment needs one lookup.
	project := []int64{projectID}
	if !s.ProjectPermissionDirectory(actor.ID, project)[projectID]["testcase:assign"] {
		return nil, nil, ErrUnauthorized
	}
	if assigneeID != actor.ID && s.ProjectPermissionDirectory(assigneeID, project)[projectID] == nil {
		return nil, nil, ErrUnauthorized
	}
	rows, err := s.queryRows(buildCaseAssignmentSQL(projectID, ids, assigneeID, actor.ID))
	if err != nil {
		return nil, nil, normalizeMySQLError(err)
	}
	cases, steps := testCaseBatchFromRows(rows, len(ids))
	if len(cases) != len(ids) {
		return nil, nil, ErrInvalidState
	}
	return cases, steps, nil
}

// Both assignment paths lock the original before copying it. LAST_INSERT_ID()
// provides a lower bound, not a sequence: concurrent inserts may interleave.
// Match the new IDs by locked source ID, then use that mapping for every write.
func buildCaseAssignmentSQL(projectID int64, ids []int64, assigneeID, actorID int64) string {
	selection, _ := json.Marshal(ids)
	return fmt.Sprintf(`CREATE TEMPORARY TABLE case_assignment (
  source_id BIGINT PRIMARY KEY, seq INT NOT NULL, execution_id BIGINT UNIQUE
);
START TRANSACTION;
SET @project=%d, @assignee=%d, @actor=%d;
INSERT INTO case_assignment (source_id,seq)
SELECT t.id,sel.seq FROM JSON_TABLE('%s', '$[*]' COLUMNS(seq FOR ORDINALITY, id BIGINT PATH '$')) sel
JOIN test_cases t ON t.id=sel.id
WHERE t.project_id=@project AND t.deleted_at IS NULL AND t.source_case_id=0 AND t.status='in_library'
ORDER BY t.id FOR UPDATE OF t;
SET @valid=(ROW_COUNT()=%d);

INSERT INTO test_cases (project_id,module_id,import_module,import_feature,version_id,source_task_id,title,precondition,
 priority,case_type,remark,status,source,ai_job_id,assignee_id,created_by,updated_by,source_case_id,assigned_by,
 reviewed_by,reviewed_at,reject_reason,library_at,version_no)
SELECT t.project_id,t.module_id,t.import_module,t.import_feature,t.version_id,t.source_task_id,t.title,t.precondition,
 t.priority,t.case_type,t.remark,'execution_pending',t.source,t.ai_job_id,@assignee,t.created_by,@actor,t.id,@actor,
 t.reviewed_by,t.reviewed_at,t.reject_reason,t.library_at,t.version_no
FROM case_assignment a JOIN test_cases t ON t.id=a.source_id WHERE @valid ORDER BY a.seq;
SET @first_copy=IF(@valid,LAST_INSERT_ID(),NULL);
UPDATE case_assignment a JOIN test_cases t ON t.source_case_id=a.source_id
SET a.execution_id=t.id
WHERE t.id>=@first_copy AND t.project_id=@project AND t.assigned_by=@actor AND t.assignee_id=@assignee;

INSERT INTO test_case_steps (test_case_id,step_order,action,expected_result)
SELECT a.execution_id,s.step_order,s.action,s.expected_result
FROM case_assignment a JOIN test_case_steps s ON s.test_case_id=a.source_id
WHERE @valid ORDER BY a.seq,s.step_order,s.id;
INSERT INTO activity_logs (project_id,actor_id,target_type,target_id,action,old_value,new_value)
SELECT @project,@actor,'test_case',execution_id,'assignee_changed','0',@assignee
FROM case_assignment WHERE @valid ORDER BY seq;

INSERT INTO notifications (receiver_id,title,content,target_type,target_id,actor_id)
SELECT @assignee,'用例指派',n.content,'test_case',MIN(n.id),@actor FROM (
  SELECT t.id, CONCAT('你被分配测试用例：',COALESCE(NULLIF(TRIM(t.import_feature),''),
    NULLIF(TRIM(JSON_UNQUOTE(JSON_EXTRACT(IF(JSON_VALID(j.prompt_input),j.prompt_input,'{}'),'$.feature_name'))),''),
    NULLIF(TRIM(t.import_module),''),TRIM(t.title))) COLLATE utf8mb4_unicode_ci AS content
  FROM case_assignment a JOIN test_cases t ON t.id=a.execution_id
  LEFT JOIN ai_generation_jobs j ON j.id=t.ai_job_id
) n WHERE NOT EXISTS (
  SELECT 1 FROM notifications prev WHERE prev.receiver_id=@assignee AND prev.actor_id=@actor
  AND prev.title='用例指派' AND prev.target_type='test_case' AND prev.content=n.content
  AND prev.read_at IS NULL AND prev.created_at>=DATE_SUB(UTC_TIMESTAMP(),INTERVAL 60 SECOND)
) GROUP BY n.content;
INSERT INTO task_desktop_reminders (task_id,receiver_id,kind,actor_id,event_at)
SELECT @first_copy,@assignee,'case_assigned',@actor,UTC_TIMESTAMP() FROM DUAL
WHERE @valid AND NOT EXISTS (
  SELECT 1 FROM task_desktop_reminders r JOIN test_cases t ON t.id=r.task_id
  WHERE r.receiver_id=@assignee AND r.actor_id=@actor AND r.kind='case_assigned'
  AND r.displayed_at IS NULL AND t.project_id=@project
);

SELECT %s,s.id AS step_id,s.step_order,s.action,s.expected_result,s.created_at AS step_created_at,s.updated_at AS step_updated_at
FROM case_assignment a JOIN test_cases t ON t.id=a.execution_id LEFT JOIN test_case_steps s ON s.test_case_id=t.id
ORDER BY a.seq,s.step_order,s.id;
COMMIT;`, projectID, assigneeID, actorID, selection, len(ids), testCaseProjection("t."))
}
