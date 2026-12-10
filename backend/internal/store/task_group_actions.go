package store

import (
	"fmt"
	"project-management-system/backend/internal/domain"
	"strings"
)

func groupOrder(g domain.TaskGroup) int64 {
	if g.SortOrder > 0 {
		return g.SortOrder
	}
	return g.ID
}

// Make the legacy ungrouped bucket a normal editable group without changing list ownership.
func (s *MemoryStore) AdoptUngroupedTasks(projectID, listID int64, actor domain.User) error {
	if !s.HasProjectPermission(actor, projectID, "task:group_create") {
		return ErrUnauthorized
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	list, ok := s.taskLists[listID]
	if !ok || list.ProjectID != projectID || list.ParentID == 0 {
		return ErrNotFound
	}
	pending := []int64{}
	for id, t := range s.tasks {
		if _, deleted := s.deletedTaskIDs[id]; !deleted && t.ProjectID == projectID && t.TaskListID == listID && t.TaskGroupID == 0 {
			pending = append(pending, id)
		}
	}
	if len(pending) == 0 {
		return nil
	}
	var id, next int64 = 0, 1
	for _, g := range s.taskGroups {
		if g.ID >= next {
			next = g.ID + 1
		}
		if g.ProjectID == projectID && g.TaskListID == listID && g.Name == "未分组" {
			id = g.ID
		}
	}
	if id == 0 {
		id = next
		if s.taskGroups == nil {
			s.taskGroups = map[int64]domain.TaskGroup{}
		}
		s.taskGroups[id] = domain.TaskGroup{ID: id, ProjectID: projectID, TaskListID: listID, Name: "未分组", CreatedBy: actor.ID}
	}
	for _, tid := range pending {
		t := s.tasks[tid]
		t.TaskGroupID = id
		s.tasks[tid] = t
	}
	return nil
}
func (s *MySQLCLIStore) AdoptUngroupedTasks(projectID, listID int64, actor domain.User) error {
	if !s.HasProjectPermission(actor, projectID, "task:group_create") {
		return ErrUnauthorized
	}
	rows, err := s.queryRows(fmt.Sprintf("SELECT id FROM task_lists WHERE id=%d AND project_id=%d AND parent_id>0", listID, projectID))
	if err != nil {
		return err
	}
	if len(rows) == 0 {
		return ErrNotFound
	}
	return s.execOnly(fmt.Sprintf(`START TRANSACTION;
 SET @ungrouped_list=NULL,@ungrouped_id=NULL;
 SELECT id INTO @ungrouped_list FROM task_lists WHERE project_id=%d AND id=%d AND parent_id>0 FOR UPDATE;
 INSERT INTO task_groups(project_id,task_list_id,scope_owner,name,created_by)
 SELECT %d,@ungrouped_list,0,'未分组',%d WHERE @ungrouped_list IS NOT NULL AND EXISTS (SELECT 1 FROM tasks WHERE project_id=%d AND task_list_id=@ungrouped_list AND task_group_id=0 AND deleted_at IS NULL)
 ON DUPLICATE KEY UPDATE id=LAST_INSERT_ID(id);
 SELECT id INTO @ungrouped_id FROM task_groups WHERE project_id=%d AND task_list_id=@ungrouped_list AND name='未分组' FOR UPDATE;
 UPDATE tasks SET task_group_id=@ungrouped_id WHERE project_id=%d AND task_list_id=@ungrouped_list AND task_group_id=0 AND deleted_at IS NULL AND @ungrouped_id IS NOT NULL;
 COMMIT;`, projectID, listID, projectID, actor.ID, projectID, projectID, projectID))
}

func (s *MemoryStore) UpdateTaskGroup(projectID, groupID int64, name string, actor domain.User) (domain.TaskGroup, error) {
	name = strings.TrimSpace(name)
	if !validTaskGroupName(name) {
		return domain.TaskGroup{}, ErrInvalidState
	}
	if !s.CanCreateTask(actor, projectID) {
		return domain.TaskGroup{}, ErrUnauthorized
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	g, ok := s.taskGroups[groupID]
	if !ok || g.ProjectID != projectID {
		return domain.TaskGroup{}, ErrNotFound
	}
	if !s.validTaskGroupLocked(projectID, g.TaskListID, groupID, actor.ID) {
		return domain.TaskGroup{}, ErrUnauthorized
	}
	for _, other := range s.taskGroups {
		if other.ID != g.ID && other.ProjectID == projectID && other.TaskListID == g.TaskListID && (g.TaskListID > 0 || other.CreatedBy == actor.ID) && strings.EqualFold(other.Name, name) {
			return domain.TaskGroup{}, ErrDuplicate
		}
	}
	oldName := g.Name
	g.Name = name
	s.taskGroups[g.ID] = g
	if oldName != name {
		s.appendActivityLocked(projectID, actor.ID, "task_group", g.ID, "updated", oldName, name)
	}
	return g, nil
}
func (s *MemoryStore) DeleteTaskGroup(projectID, groupID int64, actor domain.User) error {
	if !s.CanCreateTask(actor, projectID) {
		return ErrUnauthorized
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	g, ok := s.taskGroups[groupID]
	if !ok || g.ProjectID != projectID {
		return ErrNotFound
	}
	if !s.validTaskGroupLocked(projectID, g.TaskListID, groupID, actor.ID) {
		return ErrUnauthorized
	}
	for id, t := range s.tasks {
		if _, deleted := s.deletedTaskIDs[id]; !deleted && t.TaskGroupID == groupID {
			return ErrInvalidState
		}
	}
	s.appendActivityLocked(projectID, actor.ID, "task_group", groupID, "deleted", g.Name, "")
	delete(s.taskGroups, groupID)
	return nil
}
func (s *MemoryStore) ReorderTaskGroups(projectID, listID int64, ids []int64, actor domain.User) error {
	if len(ids) == 0 {
		return ErrInvalidState
	}
	if !s.CanCreateTask(actor, projectID) {
		return ErrUnauthorized
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	seen := map[int64]bool{}
	for _, id := range ids {
		g, ok := s.taskGroups[id]
		if !ok || g.TaskListID != listID || seen[id] {
			return ErrInvalidState
		}
		if !s.validTaskGroupLocked(projectID, listID, id, actor.ID) {
			return ErrUnauthorized
		}
		seen[id] = true
	}
	for _, g := range s.taskGroups {
		if g.ProjectID == projectID && g.TaskListID == listID && (listID > 0 || g.CreatedBy == actor.ID) && !seen[g.ID] {
			return ErrInvalidState
		}
	}
	for i, id := range ids {
		g := s.taskGroups[id]
		g.SortOrder = int64(i + 1)
		s.taskGroups[id] = g
	}
	s.appendActivityLocked(projectID, actor.ID, "task_list", listID, "groups_reordered", "", activityJSON(ids))
	return nil
}
func (s *MySQLCLIStore) writableTaskGroup(projectID, groupID int64, actor domain.User) (domain.TaskGroup, error) {
	if !s.CanCreateTask(actor, projectID) {
		return domain.TaskGroup{}, ErrUnauthorized
	}
	groups, err := s.ListTaskGroups(projectID, actor)
	if err != nil {
		return domain.TaskGroup{}, err
	}
	for _, g := range groups {
		if g.ID == groupID {
			return g, nil
		}
	}
	return domain.TaskGroup{}, ErrUnauthorized
}
func (s *MySQLCLIStore) UpdateTaskGroup(projectID, groupID int64, name string, actor domain.User) (domain.TaskGroup, error) {
	name = strings.TrimSpace(name)
	if !validTaskGroupName(name) {
		return domain.TaskGroup{}, ErrInvalidState
	}
	g, err := s.writableTaskGroup(projectID, groupID, actor)
	if err != nil {
		return g, err
	}
	err = s.execOnly(fmt.Sprintf("UPDATE task_groups SET name=%s WHERE id=%d AND project_id=%d", sqlString(name), groupID, projectID))
	if err == nil && g.Name != name {
		s.appendActivity(projectID, actor.ID, "task_group", groupID, "updated", g.Name, name)
	}
	g.Name = name
	return g, normalizeMySQLError(err)
}
func (s *MySQLCLIStore) DeleteTaskGroup(projectID, groupID int64, actor domain.User) error {
	group, err := s.writableTaskGroup(projectID, groupID, actor)
	if err != nil {
		return err
	}
	// Serialize against task insertion; the task insert also locks its target group.
	rows, err := s.queryRows(fmt.Sprintf(`START TRANSACTION;
 SET @deleting_group=NULL;
 SELECT id INTO @deleting_group FROM task_groups WHERE id=%d AND project_id=%d FOR UPDATE;
 DELETE FROM task_groups WHERE id=@deleting_group AND NOT EXISTS (SELECT 1 FROM tasks WHERE task_group_id=@deleting_group AND deleted_at IS NULL);
 SET @group_deleted=ROW_COUNT(); COMMIT; SELECT @group_deleted AS affected;`, groupID, projectID))
	if err != nil {
		return err
	}
	if len(rows) == 0 || rows[0]["affected"] != "1" {
		return ErrInvalidState
	}
	s.appendActivity(projectID, actor.ID, "task_group", groupID, "deleted", group.Name, "")
	return nil
}
func (s *MySQLCLIStore) ReorderTaskGroups(projectID, listID int64, ids []int64, actor domain.User) error {
	if len(ids) == 0 || !s.CanCreateTask(actor, projectID) {
		return ErrUnauthorized
	}
	groups, err := s.ListTaskGroups(projectID, actor)
	if err != nil {
		return err
	}
	scoped := map[int64]bool{}
	for _, g := range groups {
		if g.TaskListID == listID {
			scoped[g.ID] = true
		}
	}
	if len(scoped) != len(ids) {
		return ErrInvalidState
	}
	cases := []string{}
	values := []string{}
	for i, id := range ids {
		if !scoped[id] {
			return ErrInvalidState
		}
		delete(scoped, id)
		cases = append(cases, fmt.Sprintf("WHEN %d THEN %d", id, i+1))
		values = append(values, fmt.Sprint(id))
	}
	err = s.execOnly(fmt.Sprintf("UPDATE task_groups SET sort_order=CASE id %s END WHERE project_id=%d AND task_list_id=%d AND id IN (%s)", strings.Join(cases, " "), projectID, listID, strings.Join(values, ",")))
	if err == nil {
		s.appendActivity(projectID, actor.ID, "task_list", listID, "groups_reordered", "", activityJSON(ids))
	}
	return err
}
