package store

import (
	"fmt"
	"strconv"
	"strings"

	"project-management-system/backend/internal/domain"
)

func (store *MySQLCLIStore) ListTestCaseStepsBatch(projectID int64, testCaseIDs []int64) map[int64][]domain.TestCaseStep {
	return listTestCaseStepsBatchWithQuery(projectID, testCaseIDs, store.queryRows)
}

func listTestCaseStepsBatchWithQuery(projectID int64, testCaseIDs []int64, query func(string) ([]map[string]string, error)) map[int64][]domain.TestCaseStep {
	ids := uniquePositiveIDs(testCaseIDs)
	result := make(map[int64][]domain.TestCaseStep, len(ids))
	if projectID <= 0 || len(ids) == 0 {
		return result
	}
	values := make([]string, 0, len(ids))
	for _, id := range ids {
		values = append(values, strconv.FormatInt(id, 10))
		result[id] = []domain.TestCaseStep{}
	}
	rows, err := query(fmt.Sprintf("SELECT s.id, s.test_case_id, s.step_order, s.action, s.expected_result, s.created_at, s.updated_at FROM test_case_steps s JOIN test_cases c ON c.id = s.test_case_id WHERE c.project_id = %d AND c.deleted_at IS NULL AND s.test_case_id IN (%s) ORDER BY s.test_case_id, s.step_order, s.id", projectID, strings.Join(values, ",")))
	if err != nil {
		// Match the single-case reader: failed reads serialize as null, while
		// successful reads without steps serialize as an empty array.
		return nil
	}
	for _, row := range rows {
		step := testCaseStepFromRow(row)
		if _, requested := result[step.TestCaseID]; requested {
			result[step.TestCaseID] = append(result[step.TestCaseID], step)
		}
	}
	return result
}
