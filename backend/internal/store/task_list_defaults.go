package store

import (
	"fmt"
	"strings"

	"project-management-system/backend/internal/domain"
)

var defaultTaskListGroups = [...]string{"待开始", "进行中", "已解决", "延期中", "已关闭"}

func (s *MemoryStore) seedTaskListGroupsLocked(list domain.TaskList, actor domain.User) {
	if list.ParentID == 0 {
		return
	}
	if s.taskGroups == nil {
		s.taskGroups = map[int64]domain.TaskGroup{}
	}
	nextID := int64(1)
	for id := range s.taskGroups {
		if id >= nextID {
			nextID = id + 1
		}
	}
	for index, name := range defaultTaskListGroups {
		id := nextID + int64(index)
		s.taskGroups[id] = domain.TaskGroup{ID: id, ProjectID: list.ProjectID, TaskListID: list.ID, Name: name, CreatedBy: actor.ID, SortOrder: int64(index + 1)}
	}
}

// The new list and its defaults are committed together. Capture the list ID
// before inserting groups, whose auto-increment IDs must not replace it.
func createTaskListWithDefaultsSQL(input CreateTaskListInput, actor domain.User) string {
	parts := []string{"START TRANSACTION", "SET @created_task_list_id=NULL"}
	if input.ParentID > 0 {
		parts = append(parts, "SET @task_list_parent_id=NULL", fmt.Sprintf("SELECT id INTO @task_list_parent_id FROM task_lists WHERE id=%d AND project_id=%d FOR UPDATE", input.ParentID, input.ProjectID))
	}
	insert := fmt.Sprintf("INSERT INTO task_lists (project_id,parent_id,name,created_by) SELECT %d,%d,%s,%d FROM projects WHERE id=%d AND deleted_at IS NULL", input.ProjectID, input.ParentID, sqlString(strings.TrimSpace(input.Name)), actor.ID, input.ProjectID)
	if input.ParentID > 0 {
		insert += " AND @task_list_parent_id IS NOT NULL"
	}
	parts = append(parts, insert, "SET @created_task_list_id=IF(ROW_COUNT()=1,LAST_INSERT_ID(),NULL)")
	if input.ParentID > 0 {
		for index, name := range defaultTaskListGroups {
			parts = append(parts, fmt.Sprintf("INSERT INTO task_groups (project_id,task_list_id,scope_owner,name,sort_order,created_by) SELECT %d,@created_task_list_id,0,%s,%d,%d WHERE @created_task_list_id IS NOT NULL", input.ProjectID, sqlString(name), index+1, actor.ID))
		}
	}
	parts = append(parts, "COMMIT", "SELECT @created_task_list_id AS id")
	return strings.Join(parts, ";\n") + ";"
}
