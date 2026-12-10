package store

import (
	"context"
	"fmt"
	"strconv"
	"strings"

	"project-management-system/backend/internal/domain"
)

// Collect the first read failure so callers cannot cache a partial/empty list
// as a successful response. Existing Store methods remain source-compatible.
type workItemRead struct {
	query func(string) ([]map[string]string, error)
	err   error
}

func (read *workItemRead) rows(sql string) ([]map[string]string, error) {
	if read.err != nil {
		return nil, read.err
	}
	rows, err := read.query(sql)
	read.err = err
	return rows, err
}

func (store *MySQLCLIStore) ListTasksContext(ctx context.Context, projectID int64) ([]domain.Task, error) {
	return readTasks(projectID, func(sql string) ([]map[string]string, error) {
		return store.queryRowsContext(ctx, sql)
	})
}

func readTasks(projectID int64, query func(string) ([]map[string]string, error)) ([]domain.Task, error) {
	read := &workItemRead{query: query}
	tasks := listTasksWithQuery(projectID, read.rows)
	if read.err != nil {
		return nil, read.err
	}
	return tasks, nil
}

func (store *MySQLCLIStore) ListBugsContext(ctx context.Context, projectID int64) ([]domain.Bug, error) {
	return readBugs(projectID, func(sql string) ([]map[string]string, error) {
		return store.queryRowsContext(ctx, sql)
	})
}

func readBugs(projectID int64, query func(string) ([]map[string]string, error)) ([]domain.Bug, error) {
	read := &workItemRead{query: query}
	bugs := listBugsWithDependencies(projectID, read.rows, func(kind string, ids []int64) map[int64][]domain.Attachment {
		return loadAttachmentsForTargetsWithQuery(kind, ids, read.rows)
	})
	if read.err != nil {
		return nil, read.err
	}
	return bugs, nil
}

// Load only the rows referenced by the authorized task, using the same row
// projections and attachment/follower hydration as the project list endpoints.
func (store *MySQLCLIStore) TaskRelations(ctx context.Context, task domain.Task) ([]domain.Task, []domain.Bug, []domain.TestCase, error) {
	if task.ID <= 0 || task.ProjectID <= 0 {
		return nil, nil, nil, ErrNotFound
	}
	read := &workItemRead{query: func(sql string) ([]map[string]string, error) { return store.queryRowsContext(ctx, sql) }}
	return readTaskRelations(task, read)
}

func readTaskRelations(task domain.Task, read *workItemRead) ([]domain.Task, []domain.Bug, []domain.TestCase, error) {
	subtasks := listProjectTasks(task.ProjectID, task.ID, read.rows)
	bugs := listProjectBugs(task.ProjectID, task.ID, read.rows, func(kind string, ids []int64) map[int64][]domain.Attachment {
		return loadAttachmentsForTargetsWithQuery(kind, ids, read.rows)
	})
	rows, err := read.rows(fmt.Sprintf("SELECT %s FROM test_cases WHERE project_id = %d AND source_task_id = %d AND deleted_at IS NULL ORDER BY id", testCaseProjection(""), task.ProjectID, task.ID))
	if err != nil {
		return nil, nil, nil, err
	}
	cases := make([]domain.TestCase, 0, len(rows))
	for _, row := range rows {
		cases = append(cases, testCaseFromRow(row))
	}
	return subtasks, bugs, cases, nil
}

// Avatars may be large, so bound the number of rows buffered by each CLI process.
func (store *MySQLCLIStore) WorkItemUsers(ctx context.Context, ids []int64) (map[int64]domain.User, error) {
	users := make(map[int64]domain.User, len(ids))
	for len(ids) > 0 {
		size := min(len(ids), 16)
		batch := make([]string, size)
		for i, id := range ids[:size] {
			batch[i] = strconv.FormatInt(id, 10)
		}
		rows, err := store.queryRowsContext(ctx, "SELECT id, username, display_name, COALESCE(avatar_url,'') AS avatar_url FROM users WHERE deleted_at IS NULL AND id IN ("+strings.Join(batch, ",")+")")
		if err != nil {
			return users, err
		}
		for _, row := range rows {
			user := userFromRow(row)
			users[user.ID] = user
		}
		ids = ids[size:]
	}
	return users, nil
}
