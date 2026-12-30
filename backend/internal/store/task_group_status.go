package store

import (
	"fmt"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode"

	"project-management-system/backend/internal/domain"
)

// A task created in a list starts in the matching status group, or the first
// group if that list uses entirely custom states. Explicit group selection wins.
func taskCreationStatusGroup(groups []domain.TaskGroup, groupID int64, status string) (domain.TaskGroup, bool) {
	if len(groups) == 0 {
		return domain.TaskGroup{}, false
	}
	sort.Slice(groups, func(i, j int) bool {
		if groupOrder(groups[i]) == groupOrder(groups[j]) {
			return groups[i].ID < groups[j].ID
		}
		return groupOrder(groups[i]) < groupOrder(groups[j])
	})
	for _, g := range groups {
		if (groupID > 0 && g.ID == groupID) || (groupID == 0 && taskGroupStatus(g) == status) {
			return g, true
		}
	}
	if groupID > 0 {
		return domain.TaskGroup{}, false
	}
	return groups[0], true
}

// Groups are the identity of task statuses. Familiar names retain their
// completion/reporting semantics; arbitrary names retain a stable group ID.
func taskGroupStatus(group domain.TaskGroup) string {
	return ListGroupStatus(group.ID, group.Name)
}

// ListGroupStatus resolves a list group's current meaning without changing
// the stored status of its items. Unknown names retain their group identity.
func ListGroupStatus(id int64, label string) string {
	name := strings.Map(func(r rune) rune {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			return r
		}
		return -1
	}, label)
	known := map[string]string{"待开始": "new", "未开始": "new", "新建": "new", "进行中": "in_progress", "处理中": "in_progress", "已解决": "fixed", "已验收": "verified", "已完成": "done", "已关闭": "closed", "延期中": "deferred", "延期": "deferred", "重新激活": "reopened", "已驳回": "rejected"}
	if status := known[name]; status != "" {
		return status
	}
	return fmt.Sprintf("group:%d", id)
}

func parseTaskGroupStatus(value string) (int64, error) {
	id, err := strconv.ParseInt(strings.TrimPrefix(value, "group:"), 10, 64)
	if err != nil || id <= 0 {
		return 0, ErrInvalidState
	}
	return id, nil
}

// Resolve legacy status values through the same group identity as the UI.
func selectedTaskStatusGroup(groups []domain.TaskGroup, task domain.Task, value string) (domain.TaskGroup, error) {
	sort.Slice(groups, func(i, j int) bool { return groups[i].ID < groups[j].ID })
	for _, g := range groups {
		if g.ProjectID == task.ProjectID && g.TaskListID == task.TaskListID && task.TaskListID > 0 && (value == fmt.Sprintf("group:%d", g.ID) || value == taskGroupStatus(g)) {
			return g, nil
		}
	}
	return domain.TaskGroup{}, ErrInvalidState
}

func (s *MemoryStore) selectedTaskStatusGroupLocked(task domain.Task, value string) (domain.TaskGroup, error) {
	groups := make([]domain.TaskGroup, 0)
	for _, g := range s.taskGroups {
		if g.ProjectID == task.ProjectID && g.TaskListID == task.TaskListID {
			groups = append(groups, g)
		}
	}
	return selectedTaskStatusGroup(groups, task, value)
}

func (s *MemoryStore) updateTaskGroupStatus(taskID int64, value string, actor domain.User) (domain.Task, error) {
	groupID, err := parseTaskGroupStatus(value)
	if err != nil {
		return domain.Task{}, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	task, ok := s.taskByIDLocked(taskID)
	if !ok {
		return domain.Task{}, ErrNotFound
	}
	if !s.hasProjectPermissionLocked(actor, task.ProjectID, "field:update") {
		return domain.Task{}, ErrUnauthorized
	}
	group, ok := s.taskGroups[groupID]
	if !ok || task.TaskListID <= 0 || group.ProjectID != task.ProjectID || group.TaskListID != task.TaskListID {
		return domain.Task{}, ErrInvalidState
	}
	return s.applyTaskGroupStatusLocked(task, group, actor)
}

func (s *MemoryStore) applyTaskGroupStatusLocked(task domain.Task, group domain.TaskGroup, actor domain.User) (domain.Task, error) {
	groupID := group.ID
	if task.TaskGroupID == groupID && task.Status == taskGroupStatus(group) {
		return task, nil
	}
	if !workflowAllows(s.groupWorkflowLocked(task.ProjectID, "task"), task.TaskGroupID, groupID) {
		return domain.Task{}, ErrInvalidState
	}
	old := task.Status
	oldLabel := groupActivityLabel(s.taskGroups[task.TaskGroupID].Name, old)
	task.TaskGroupID = groupID
	task.Status = taskGroupStatus(group)
	task.UpdatedBy = actor.ID
	task.UpdatedAt = time.Now().UTC()
	if dateReminderTaskComplete(task) {
		now := task.UpdatedAt
		task.CompletedAt = &now
		s.cancelDateRemindersForEntityLocked("task", task.ID)
	} else {
		task.CompletedAt = nil
	}
	s.tasks[task.ID] = task
	s.appendActivityLocked(task.ProjectID, actor.ID, "task", task.ID, "group_status_changed", oldLabel, group.Name)
	s.appendTaskStatusNotificationLocked(task, old, task.Status, actor)
	s.recordTaskFlowLocked(task.ID, old, task.Status, actor.ID)
	return task, nil
}

func taskGroupTransitionSQL(task domain.Task, group domain.TaskGroup, actorID int64) string {
	status := taskGroupStatus(group)
	completed := "NULL"
	if status == "done" || status == "closed" {
		completed = "NOW()"
	}
	// Lock and validate both records in the same transaction. A concurrent
	// rename, move or deletion fails instead of applying an obsolete selection.
	parts := []string{"START TRANSACTION", groupWorkflowLockSQL(task.ProjectID, "task"), "SET @group_transition_task=NULL",
		fmt.Sprintf("SELECT t.id INTO @group_transition_task FROM tasks t JOIN task_groups g ON g.id=%d AND g.project_id=t.project_id AND g.task_list_id=t.task_list_id WHERE t.id=%d AND t.project_id=%d AND t.task_list_id=%d AND t.task_list_id>0 AND t.deleted_at IS NULL AND g.name=%s AND %s FOR UPDATE", group.ID, task.ID, task.ProjectID, task.TaskListID, sqlString(group.Name), groupWorkflowAllowedSQL("t.task_group_id", group.ID)),
		"SELECT t.task_group_id, t.status, COALESCE(NULLIF(g.name,''), t.status) INTO @old_group_id,@old_group_status,@old_group_label FROM tasks t LEFT JOIN task_groups g ON g.id=t.task_group_id WHERE t.id=@group_transition_task",
		desktopSnapshotSQL(task.ID),
		fmt.Sprintf("UPDATE tasks SET task_group_id=%d,status=%s,completed_at=%s,updated_by=%d,updated_at=NOW() WHERE id=@group_transition_task", group.ID, sqlString(status), completed, actorID),
		"SET @group_transition_affected=IF(@group_transition_task IS NULL,0,1)", desktopEventsSQL(task.ID)}
	if completed != "NULL" {
		parts = append(parts, taskGroupReminderCancelSQL(task.ID, "@group_transition_affected=1")...)
	}
	parts = append(parts, "COMMIT", "SELECT @group_transition_affected AS affected,@old_group_id AS old_group_id,@old_group_status AS old_status,@old_group_label AS old_label")
	return strings.Join(parts, ";\n") + ";"
}

func taskGroupReminderCancelSQL(taskID int64, condition string) []string {
	statements := reminderCancelStatements("task", taskID)
	for i, statement := range statements {
		prefix, locked := strings.CutSuffix(statement, " FOR UPDATE")
		statements[i] = prefix + " AND " + condition
		if locked {
			statements[i] += " FOR UPDATE"
		}
	}
	return statements
}

func (s *MySQLCLIStore) updateTaskGroupStatus(taskID int64, value string, actor domain.User) (domain.Task, error) {
	groupID, err := parseTaskGroupStatus(value)
	if err != nil {
		return domain.Task{}, err
	}
	task, ok := s.TaskByID(taskID)
	if !ok {
		return domain.Task{}, ErrNotFound
	}
	if !s.HasProjectPermission(actor, task.ProjectID, "field:update") {
		return domain.Task{}, ErrUnauthorized
	}
	rows, err := s.queryRows(fmt.Sprintf("SELECT id,project_id,task_list_id,name FROM task_groups WHERE id=%d AND project_id=%d AND task_list_id=%d AND task_list_id>0", groupID, task.ProjectID, task.TaskListID))
	if err != nil {
		return domain.Task{}, err
	}
	if len(rows) != 1 {
		return domain.Task{}, ErrInvalidState
	}
	group := taskGroupFromRow(rows[0])
	if task.TaskGroupID == groupID && task.Status == taskGroupStatus(group) {
		return task, nil
	}
	rows, err = s.queryRows(taskGroupTransitionSQL(task, group, actor.ID))
	if err != nil {
		return domain.Task{}, err
	}
	if len(rows) != 1 || toInt64(rows[0]["affected"]) != 1 {
		return domain.Task{}, ErrInvalidState
	}
	status := taskGroupStatus(group)
	if toInt64(rows[0]["old_group_id"]) != group.ID || rows[0]["old_status"] != status {
		s.appendActivity(task.ProjectID, actor.ID, "task", task.ID, "group_status_changed", rows[0]["old_label"], group.Name)
		s.appendTaskStatusNotification(task, rows[0]["old_status"], status, actor)
	}
	return s.mustTask(task.ID)
}
