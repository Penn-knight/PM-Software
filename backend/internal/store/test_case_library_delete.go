package store

import (
	"fmt"
	"project-management-system/backend/internal/domain"
	"strings"
	"time"
)

func validateLibraryCaseIDs(ids []int64) error {
	if len(ids) == 0 || len(ids) > 10000 {
		return ErrInvalidState
	}
	seen := make(map[int64]bool, len(ids))
	for _, id := range ids {
		if id <= 0 || seen[id] {
			return ErrInvalidState
		}
		seen[id] = true
	}
	return nil
}

func (store *MemoryStore) DeleteTestCaseBatch(projectID int64, ids []int64, actor domain.User, generated bool) ([]domain.TestCase, error) {
	if err := validateLibraryCaseIDs(ids); err != nil {
		return nil, err
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	if (generated && !store.canManageTestCasesLocked(actor, projectID)) || (!generated && !store.hasProjectPermissionLocked(actor, projectID, "policy:testcase-delete")) {
		return nil, ErrUnauthorized
	}
	// Validate the entire selection before changing any case.
	for _, id := range ids {
		item, ok := store.testCases[id]
		if !ok || item.ProjectID != projectID || !item.VisibleTo(actor.ID) {
			return nil, ErrNotFound
		}
		allowedStatus := domain.TestCaseStatusInLibrary
		if generated {
			if !item.PrivateGeneration() {
				return nil, ErrInvalidState
			}
			allowedStatus = domain.TestCaseStatusDraft
		}
		if item.SourceCaseID != 0 || (item.Status != allowedStatus && item.Status != domain.TestCaseStatusDeprecated) {
			return nil, ErrInvalidState
		}
	}
	result := make([]domain.TestCase, 0, len(ids))
	now := time.Now().UTC()
	for _, id := range ids {
		item := store.testCases[id]
		if item.Status != domain.TestCaseStatusDeprecated {
			store.appendActivityLocked(projectID, actor.ID, "test_case", id, "deprecated", item.Status, domain.TestCaseStatusDeprecated)
			item.Status, item.UpdatedBy, item.UpdatedAt = domain.TestCaseStatusDeprecated, actor.ID, now
			store.testCases[id] = item
		}
		result = append(result, item)
	}
	return result, nil
}

func buildCaseDeleteSQL(projectID int64, ids []int64, actor domain.User, generated bool) string {
	values := make([]string, len(ids))
	for i, id := range ids {
		values[i] = fmt.Sprint(id)
	}
	var sql strings.Builder
	invalid := "status NOT IN ('in_library','deprecated')"
	if generated {
		invalid = "status NOT IN ('draft','deprecated') OR (source<>'ai' AND ai_job_id=0)"
	}
	sql.WriteString("CREATE TEMPORARY TABLE case_delete_snapshot (id BIGINT PRIMARY KEY, status VARCHAR(32), source VARCHAR(32), ai_job_id BIGINT, source_case_id BIGINT); START TRANSACTION;\n")
	fmt.Fprintf(&sql, "INSERT INTO case_delete_snapshot SELECT id,status,source,ai_job_id,COALESCE(source_case_id,0) FROM test_cases WHERE project_id=%d AND id IN (%s) AND deleted_at IS NULL AND %s ORDER BY id FOR UPDATE;\n", projectID, strings.Join(values, ","), testCaseVisibleSQL("", actor.ID))
	fmt.Fprintf(&sql, "SELECT (COUNT(*)=%d AND COALESCE(SUM(%s OR source_case_id<>0),0)=0) INTO @case_delete_ok FROM case_delete_snapshot;\n", len(ids), invalid)
	fmt.Fprintf(&sql, "INSERT INTO activity_logs (project_id,actor_id,target_type,target_id,action,old_value,new_value) SELECT %d,%d,'test_case',id,'deprecated',status,'deprecated' FROM case_delete_snapshot WHERE @case_delete_ok AND status<>'deprecated';\n", projectID, actor.ID)
	fmt.Fprintf(&sql, "UPDATE test_cases t JOIN case_delete_snapshot s ON s.id=t.id SET t.status='deprecated',t.updated_by=%d WHERE @case_delete_ok AND t.status<>'deprecated';\n", actor.ID)
	sql.WriteString("SELECT " + testCaseProjection("t.") + " FROM test_cases t JOIN case_delete_snapshot s ON t.id=s.id WHERE @case_delete_ok ORDER BY t.id; COMMIT;")
	return sql.String()
}

func (store *MySQLCLIStore) DeleteTestCaseBatch(projectID int64, ids []int64, actor domain.User, generated bool) ([]domain.TestCase, error) {
	if (generated && !store.CanManageTestCases(actor, projectID)) || (!generated && !store.HasProjectPermission(actor, projectID, "policy:testcase-delete")) {
		return nil, ErrUnauthorized
	}
	if err := validateLibraryCaseIDs(ids); err != nil {
		return nil, err
	}
	rows, err := store.queryRows(buildCaseDeleteSQL(projectID, ids, actor, generated))
	if err != nil {
		return nil, normalizeMySQLError(err)
	}
	if len(rows) != len(ids) {
		return nil, ErrInvalidState
	}
	result := make([]domain.TestCase, 0, len(rows))
	for _, row := range rows {
		result = append(result, testCaseFromRow(row))
	}
	return result, nil
}
