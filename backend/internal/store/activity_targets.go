package store

import (
	"fmt"
	"sort"
)

// ActivityTarget contains only the fields needed to label activity entries.
// Reading a timeline must not hydrate rich text, followers or attachments.
type ActivityTarget struct {
	ID         int64
	Title      string
	TaskListID int64
}

func (store *MemoryStore) ListActivityTargets(projectID int64, targetType string) []ActivityTarget {
	store.mu.RLock()
	defer store.mu.RUnlock()
	items := make([]ActivityTarget, 0)
	switch targetType {
	case "task":
		for id, task := range store.tasks {
			if _, deleted := store.deletedTaskIDs[id]; !deleted && task.ProjectID == projectID {
				items = append(items, ActivityTarget{ID: id, Title: task.Title, TaskListID: task.TaskListID})
			}
		}
	case "bug":
		for id, bug := range store.bugs {
			if _, deleted := store.deletedBugIDs[id]; !deleted && bug.ProjectID == projectID {
				items = append(items, ActivityTarget{ID: id, Title: bug.Title})
			}
		}
	}
	sort.Slice(items, func(i, j int) bool { return items[i].ID < items[j].ID })
	return items
}

func (store *MySQLCLIStore) ListActivityTargets(projectID int64, targetType string) []ActivityTarget {
	return listActivityTargetsWithQuery(projectID, targetType, store.queryRows)
}

func listActivityTargetsWithQuery(projectID int64, targetType string, query func(string) ([]map[string]string, error)) []ActivityTarget {
	var table, columns string
	switch targetType {
	case "task":
		table, columns = "tasks", "id, title, task_list_id"
	case "bug":
		table, columns = "bugs", "id, title"
	default:
		return nil
	}
	rows, err := query(fmt.Sprintf("SELECT %s FROM %s WHERE project_id = %d AND deleted_at IS NULL ORDER BY id", columns, table, projectID))
	if err != nil {
		return nil
	}
	items := make([]ActivityTarget, 0, len(rows))
	for _, row := range rows {
		items = append(items, ActivityTarget{ID: toInt64(row["id"]), Title: row["title"], TaskListID: toInt64(row["task_list_id"])})
	}
	return items
}
