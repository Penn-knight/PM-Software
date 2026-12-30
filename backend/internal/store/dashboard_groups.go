package store

import (
	"context"
	"fmt"

	"project-management-system/backend/internal/domain"
)

// DashboardGroupsContext is called after the normal project membership check.
// One CLI round trip loads group names for both kinds without per-group counts.
func (s *MySQLCLIStore) DashboardGroupsContext(ctx context.Context, projectID int64) ([]domain.TaskGroup, []domain.BugGroup, error) {
	return readDashboardGroups(projectID, func(sql string) ([]map[string]string, error) {
		return s.queryRowsContext(ctx, sql)
	})
}

func readDashboardGroups(projectID int64, query func(string) ([]map[string]string, error)) ([]domain.TaskGroup, []domain.BugGroup, error) {
	rows, err := query(fmt.Sprintf(`
SELECT g.id, g.project_id, g.task_list_id, 0 AS bug_list_id, g.name, COALESCE(NULLIF(g.sort_order,0),g.id) AS sort_key
FROM task_groups g JOIN task_lists l ON l.id=g.task_list_id AND l.project_id=g.project_id
WHERE g.project_id=%[1]d AND g.task_list_id>0
UNION ALL
SELECT g.id, g.project_id, 0, g.bug_list_id, g.name, COALESCE(NULLIF(g.sort_order,0),g.id)
FROM bug_groups g JOIN bug_lists l ON l.id=g.bug_list_id AND l.project_id=g.project_id
WHERE g.project_id=%[1]d AND g.bug_list_id>0
ORDER BY sort_key,id`, projectID))
	if err != nil {
		return nil, nil, err
	}
	var tasks []domain.TaskGroup
	var bugs []domain.BugGroup
	for _, row := range rows {
		if toInt64(row["task_list_id"]) > 0 {
			tasks = append(tasks, taskGroupFromRow(row))
		} else if toInt64(row["bug_list_id"]) > 0 {
			bugs = append(bugs, bugGroupFromRow(row))
		}
	}
	return tasks, bugs, nil
}
