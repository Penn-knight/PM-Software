package store

import (
	"errors"
	"fmt"
	"strings"
	"time"

	"project-management-system/backend/internal/domain"
)

// MovedTask contains just the fields affected by a list move. A partial task
// must never overwrite the rest of the task in a client's workspace.
type MovedTask struct {
	ID          int64  `json:"id"`
	TaskListID  int64  `json:"task_list_id"`
	TaskGroupID int64  `json:"task_group_id"`
	Status      string `json:"status"`
}

type taskMoveRow struct {
	before, after    MovedTask
	fromName, toName string
}

var ErrTaskMoveGroup = errors.New("无法保留任务状态")

func taskMoveIDs(listID int64, ids []int64) ([]int64, error) {
	if listID <= 0 || len(ids) == 0 || len(ids) > 10000 {
		return nil, ErrInvalidState
	}
	for _, id := range ids {
		if id <= 0 {
			return nil, ErrInvalidState
		}
	}
	return uniquePositiveIDs(ids), nil
}

// A group belongs to a specific list. Prefer its exact label, then an
// equivalent standard status. Never fall back to the first group on a move.
func planTaskMove(listID int64, rows []taskMoveRow, groups []domain.TaskGroup) ([]MovedTask, error) {
	names := make(map[string]domain.TaskGroup)
	statuses := make(map[string]domain.TaskGroup)
	for _, group := range groups {
		names[group.Name] = group
		status := taskGroupStatus(group)
		if previous, ok := statuses[status]; !ok || group.ID < previous.ID {
			statuses[status] = group
		}
	}
	moved := make([]MovedTask, 0, len(rows))
	for i := range rows {
		row := &rows[i]
		task := row.before
		if task.TaskListID == listID {
			row.after = task
			continue
		}
		status := task.Status
		if row.fromName != "" {
			status = ListGroupStatus(task.TaskGroupID, row.fromName)
		}
		group, ok := names[row.fromName]
		if !ok {
			group, ok = statuses[status]
		}
		if !ok {
			if row.fromName == "" {
				return nil, fmt.Errorf("%w，目标清单没有与任务 #%d 当前状态对应的分组。本次未移动任何任务。", ErrTaskMoveGroup, task.ID)
			}
			return nil, fmt.Errorf("%w，目标清单缺少任务 #%d 对应的「%s」分组。请添加分组后重试。", ErrTaskMoveGroup, task.ID, row.fromName)
		}
		// Renaming a group can change its meaning without updating the stored
		// status. Moving lists must not implicitly complete or reopen a task.
		nextStatus := taskGroupStatus(group)
		if dateReminderTaskComplete(domain.Task{Status: task.Status}) != dateReminderTaskComplete(domain.Task{Status: nextStatus}) {
			return nil, fmt.Errorf("%w，请先核对任务 #%d 在「%s」分组中的完成状态。", ErrTaskMoveGroup, task.ID, row.fromName)
		}
		row.toName = group.Name
		row.after = MovedTask{ID: task.ID, TaskListID: listID, TaskGroupID: group.ID, Status: nextStatus}
		moved = append(moved, row.after)
	}
	return moved, nil
}

func (s *MemoryStore) MoveTasksToList(projectID, listID int64, taskIDs []int64, actor domain.User) ([]MovedTask, error) {
	ids, err := taskMoveIDs(listID, taskIDs)
	if err != nil {
		return nil, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.hasProjectPermissionLocked(actor, projectID, "field:update") {
		return nil, ErrUnauthorized
	}
	list, ok := s.taskLists[listID]
	if _, exists := s.projects[projectID]; !exists || !ok || list.ProjectID != projectID || list.ParentID <= 0 {
		return nil, ErrNotFound
	}
	rows := make([]taskMoveRow, len(ids))
	for i, id := range ids {
		t, ok := s.taskByIDLocked(id)
		if !ok || t.ProjectID != projectID {
			return nil, ErrNotFound
		}
		rows[i].before = MovedTask{ID: t.ID, TaskListID: t.TaskListID, TaskGroupID: t.TaskGroupID, Status: t.Status}
		if g := s.taskGroups[t.TaskGroupID]; t.TaskListID > 0 && g.TaskListID == t.TaskListID && g.ProjectID == projectID {
			rows[i].fromName = g.Name
		}
	}
	var groups []domain.TaskGroup
	for _, group := range s.taskGroups {
		if group.ProjectID == projectID && group.TaskListID == listID {
			groups = append(groups, group)
		}
	}
	moved, err := planTaskMove(listID, rows, groups)
	if err != nil {
		return nil, err
	}
	now := time.Now().UTC()
	for _, update := range moved {
		task := s.tasks[update.ID]
		oldList := task.TaskListID
		task.TaskListID, task.TaskGroupID, task.Status = listID, update.TaskGroupID, update.Status
		task.UpdatedAt, task.UpdatedBy = now, actor.ID
		s.tasks[task.ID] = task
		s.appendActivityLocked(projectID, actor.ID, "task", task.ID, "task_list_changed", formatID(oldList), formatID(listID))
	}
	return moved, nil
}

func (s *MySQLCLIStore) MoveTasksToList(projectID, listID int64, taskIDs []int64, actor domain.User) ([]MovedTask, error) {
	ids, err := taskMoveIDs(listID, taskIDs)
	if err != nil {
		return nil, err
	}
	if !s.HasProjectPermission(actor, projectID, "field:update") {
		return nil, ErrUnauthorized
	}
	return moveTasksWithQuery(projectID, listID, ids, actor.ID, s.queryRows)
}

func moveTasksWithQuery(projectID, listID int64, ids []int64, actorID int64, query func(string) ([]map[string]string, error)) ([]MovedTask, error) {
	keys := make([]string, len(ids))
	for i, id := range ids {
		keys[i] = formatID(id)
	}
	tasks, err := query(fmt.Sprintf(`SELECT t.id,t.task_list_id,t.task_group_id,t.status,g.name
FROM tasks t JOIN projects p ON p.id=t.project_id AND p.deleted_at IS NULL
JOIN task_lists l ON l.project_id=t.project_id AND l.id=%d AND l.parent_id>0
LEFT JOIN task_groups g ON g.project_id=t.project_id AND g.id=t.task_group_id AND g.task_list_id=t.task_list_id AND t.task_list_id>0
WHERE t.project_id=%d AND t.deleted_at IS NULL AND t.id IN (%s) ORDER BY t.id`, listID, projectID, strings.Join(keys, ",")))
	if err != nil {
		return nil, err
	}
	if len(tasks) != len(ids) {
		return nil, ErrNotFound
	}
	rows := make([]taskMoveRow, len(tasks))
	for i, t := range tasks {
		rows[i].before = MovedTask{ID: toInt64(t["id"]), TaskListID: toInt64(t["task_list_id"]), TaskGroupID: toInt64(t["task_group_id"]), Status: t["status"]}
		rows[i].fromName = t["name"]
	}
	target, err := query(fmt.Sprintf("SELECT id,project_id,task_list_id,name FROM task_groups WHERE project_id=%d AND task_list_id=%d", projectID, listID))
	if err != nil {
		return nil, err
	}
	groups := make([]domain.TaskGroup, len(target))
	for i, row := range target {
		groups[i] = taskGroupFromRow(row)
	}
	moved, err := planTaskMove(listID, rows, groups)
	if err != nil || len(moved) == 0 {
		return moved, err
	}
	result, err := query(taskBatchMoveSQL(projectID, listID, actorID, rows))
	if err != nil {
		return nil, err
	}
	if len(result) == 1 && result[0]["allowed"] == "0" {
		return nil, ErrUnauthorized
	}
	if len(result) != 1 || result[0]["move_ok"] != "1" {
		return nil, ErrVersionConflict
	}
	return moved, nil
}

// The CLI uses a fresh connection per query. Recheck and lock the complete
// snapshot in the same transaction that writes the tasks and activity log.
func taskBatchMoveSQL(projectID, listID, actorID int64, rows []taskMoveRow) string {
	view := projectGrantSQL(projectID, "u.company_role", "pm.role", "policy:project-view", "TRUE")
	edit := projectGrantSQL(projectID, "u.company_role", "pm.role", "field:update",
		"u.company_role IN ('admin','super_admin') OR pm.role='owner' OR (pm.role<>'observer' AND u.company_role<>'guest')")
	values := make([]string, len(rows))
	for i, row := range rows {
		t := row.before
		values[i] = fmt.Sprintf("(%d,%d,%d,%s,%s,%d,%s,%s)", t.ID, t.TaskListID, t.TaskGroupID,
			sqlString(t.Status), sqlString(row.fromName), row.after.TaskGroupID, sqlString(row.after.Status), sqlString(row.toName))
	}
	return fmt.Sprintf(`START TRANSACTION;
CREATE TEMPORARY TABLE moving_tasks (
 id BIGINT PRIMARY KEY, old_list BIGINT, old_group BIGINT, old_status VARBINARY(128), old_name VARBINARY(320),
 new_group BIGINT, new_status VARBINARY(128), new_name VARBINARY(320)
);
INSERT INTO moving_tasks VALUES %s;
SELECT COUNT(*) INTO @allowed FROM users u LEFT JOIN project_members pm ON pm.user_id=u.id AND pm.project_id=%d
 WHERE u.id=%d AND u.status='active' AND u.deleted_at IS NULL AND %s
 AND (u.company_role IN ('admin','super_admin') OR pm.role='owner' OR %s) FOR UPDATE;
SET @target=NULL;
SELECT l.id INTO @target FROM task_lists l JOIN projects p ON p.id=l.project_id
 WHERE l.id=%d AND l.project_id=%d AND l.parent_id>0 AND p.deleted_at IS NULL FOR UPDATE;
SELECT COUNT(*) INTO @matched FROM moving_tasks m
 JOIN tasks t ON t.id=m.id AND t.project_id=%d AND t.deleted_at IS NULL
 LEFT JOIN task_groups src ON src.id=m.old_group AND src.project_id=t.project_id AND src.task_list_id=t.task_list_id AND t.task_list_id>0
 LEFT JOIN task_groups dst ON dst.id=m.new_group AND dst.project_id=t.project_id AND dst.task_list_id=@target
 WHERE t.task_list_id=m.old_list AND t.task_group_id=m.old_group AND t.status=m.old_status
 AND (m.old_list=@target OR (COALESCE(src.name,'')=m.old_name AND dst.name=m.new_name)) FOR UPDATE;
SET @move_ok=(@allowed=1 AND @target IS NOT NULL AND @matched=%d);
INSERT INTO activity_logs (project_id,actor_id,target_type,target_id,action,old_value,new_value)
 SELECT %d,%d,'task',id,'task_list_changed',IF(old_list=0,'',CAST(old_list AS CHAR)),@target
 FROM moving_tasks WHERE @move_ok AND old_list<>@target;
UPDATE tasks t JOIN moving_tasks m ON m.id=t.id
 SET t.task_list_id=@target,t.task_group_id=m.new_group,t.status=m.new_status,t.updated_by=%d,t.updated_at=NOW()
 WHERE @move_ok AND m.old_list<>@target;
DROP TEMPORARY TABLE moving_tasks;
COMMIT;
SELECT @allowed AS allowed,@move_ok AS move_ok;`, strings.Join(values, ","), projectID, actorID, edit, view,
		listID, projectID, projectID, len(rows), projectID, actorID, actorID)
}
