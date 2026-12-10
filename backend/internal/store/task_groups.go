package store

import (
	"fmt"
	"project-management-system/backend/internal/domain"
	"sort"
	"strings"
	"unicode/utf8"
)

func validTaskGroupName(name string) bool {
	return strings.TrimSpace(name) != "" && utf8.RuneCountInString(name) <= 80
}
func (s *MemoryStore) ListTaskGroups(projectID int64, actor domain.User) ([]domain.TaskGroup, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.taskGroupsLocked(projectID, actor, true)
}

func (s *MemoryStore) taskGroupsLocked(projectID int64, actor domain.User, withCounts bool) ([]domain.TaskGroup, error) {
	result := []domain.TaskGroup{}
	user, ok := s.users[actor.ID]
	if !ok || user.User.Status != "active" || !s.canViewProjectLocked(user.User, projectID) {
		return nil, ErrUnauthorized
	}
	groupIndexes := make(map[int64]int)
	for _, g := range s.taskGroups {
		list, found := s.taskLists[g.TaskListID]
		visible := g.TaskListID == 0 && g.CreatedBy == actor.ID || found && list.ProjectID == projectID
		if g.ProjectID == projectID && visible {
			if withCounts {
				groupIndexes[g.ID] = len(result)
			}
			result = append(result, g)
		}
	}
	if len(groupIndexes) > 0 {
		for id, task := range s.tasks {
			if index, visible := groupIndexes[task.TaskGroupID]; visible {
				if _, deleted := s.deletedTaskIDs[id]; !deleted {
					result[index].TaskCount++
				}
			}
		}
	}
	sort.Slice(result, func(i, j int) bool {
		if groupOrder(result[i]) == groupOrder(result[j]) {
			return result[i].ID < result[j].ID
		}
		return groupOrder(result[i]) < groupOrder(result[j])
	})
	return result, nil
}
func (s *MemoryStore) CreateTaskGroup(projectID, listID int64, name string, actor domain.User) (domain.TaskGroup, error) {
	name = strings.TrimSpace(name)
	if !validTaskGroupName(name) {
		return domain.TaskGroup{}, ErrInvalidState
	}
	if !s.HasProjectPermission(actor, projectID, "task:group_create") {
		return domain.TaskGroup{}, ErrUnauthorized
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.projects[projectID]; !ok {
		return domain.TaskGroup{}, ErrNotFound
	}
	if listID < 0 {
		return domain.TaskGroup{}, ErrInvalidState
	}
	if listID > 0 {
		list, ok := s.taskLists[listID]
		if !ok || list.ProjectID != projectID {
			return domain.TaskGroup{}, ErrNotFound
		}
	}
	if s.taskGroups == nil {
		s.taskGroups = map[int64]domain.TaskGroup{}
	}
	var id int64 = 1
	for _, g := range s.taskGroups {
		if g.ID >= id {
			id = g.ID + 1
		}
		if g.ProjectID == projectID && g.TaskListID == listID && (listID > 0 || g.CreatedBy == actor.ID) && strings.EqualFold(g.Name, name) {
			return domain.TaskGroup{}, ErrDuplicate
		}
	}
	g := domain.TaskGroup{ID: id, ProjectID: projectID, TaskListID: listID, Name: name, CreatedBy: actor.ID}
	s.taskGroups[id] = g
	s.appendActivityLocked(projectID, actor.ID, "task_group", g.ID, "created", "", g.Name)
	return g, nil
}
func (s *MemoryStore) validTaskGroupLocked(projectID, listID, groupID, userID int64) bool {
	if groupID == 0 {
		return true
	}
	g, ok := s.taskGroups[groupID]
	if !ok || g.ProjectID != projectID || g.TaskListID != listID {
		return false
	}
	if listID == 0 {
		return g.CreatedBy == userID
	}
	list, ok := s.taskLists[listID]
	return ok && list.ProjectID == projectID && s.canViewProjectLocked(s.users[userID].User, projectID)
}
func taskGroupFromRow(row map[string]string) domain.TaskGroup {
	return domain.TaskGroup{ID: toInt64(row["id"]), ProjectID: toInt64(row["project_id"]), TaskListID: toInt64(row["task_list_id"]), Name: row["name"], CreatedBy: toInt64(row["created_by"]), SortOrder: toInt64(row["sort_order"]), TaskCount: int(toInt64(row["task_count"]))}
}
func (s *MySQLCLIStore) ListTaskGroups(projectID int64, actor domain.User) ([]domain.TaskGroup, error) {
	user, ok, err := s.AuthenticationUserByID(actor.ID)
	if err != nil {
		return nil, err
	}
	if !ok || user.Status != "active" || !s.CanViewProject(user, projectID) {
		return nil, ErrUnauthorized
	}
	rows, err := s.queryRows(fmt.Sprintf(`SELECT g.id,g.project_id,g.task_list_id,g.name,g.created_by,g.sort_order,(SELECT COUNT(*) FROM tasks t WHERE t.task_group_id=g.id AND t.deleted_at IS NULL) AS task_count FROM task_groups g WHERE g.project_id=%d AND ((g.task_list_id=0 AND g.created_by=%d) OR EXISTS (SELECT 1 FROM task_lists l WHERE l.id=g.task_list_id AND l.project_id=g.project_id)) ORDER BY COALESCE(NULLIF(g.sort_order,0),g.id),g.id`, projectID, actor.ID))
	if err != nil {
		return nil, err
	}
	result := []domain.TaskGroup{}
	for _, row := range rows {
		result = append(result, taskGroupFromRow(row))
	}
	return result, nil
}
func (s *MySQLCLIStore) CreateTaskGroup(projectID, listID int64, name string, actor domain.User) (domain.TaskGroup, error) {
	if _, ok := s.ProjectByID(projectID); !ok {
		return domain.TaskGroup{}, ErrNotFound
	}
	name = strings.TrimSpace(name)
	if !validTaskGroupName(name) || listID < 0 {
		return domain.TaskGroup{}, ErrInvalidState
	}
	if !s.HasProjectPermission(actor, projectID, "task:group_create") {
		return domain.TaskGroup{}, ErrUnauthorized
	}
	if listID > 0 {
		rows, err := s.queryRows(fmt.Sprintf("SELECT id FROM task_lists WHERE id=%d AND project_id=%d", listID, projectID))
		if err != nil {
			return domain.TaskGroup{}, err
		}
		if len(rows) == 0 {
			return domain.TaskGroup{}, ErrNotFound
		}
	}
	scopeOwner := int64(0)
	if listID == 0 {
		scopeOwner = actor.ID
	}
	id, err := s.execInsert(fmt.Sprintf("INSERT INTO task_groups(project_id,task_list_id,scope_owner,name,created_by) VALUES (%d,%d,%d,%s,%d); SELECT LAST_INSERT_ID() AS id;", projectID, listID, scopeOwner, sqlString(name), actor.ID))
	if err != nil {
		return domain.TaskGroup{}, normalizeMySQLError(err)
	}
	s.appendActivity(projectID, actor.ID, "task_group", id, "created", "", name)
	return domain.TaskGroup{ID: id, ProjectID: projectID, TaskListID: listID, Name: name, CreatedBy: actor.ID}, nil
}
func (s *MySQLCLIStore) validTaskGroup(projectID, listID, groupID int64, actor domain.User) bool {
	if groupID == 0 {
		return true
	}
	user, ok, err := s.AuthenticationUserByID(actor.ID)
	if err != nil || !ok || user.Status != "active" || !s.CanViewProject(user, projectID) {
		return false
	}
	return taskGroupExistsWithQuery(projectID, listID, groupID, actor.ID, s.queryRows)
}

// Validation needs one matching group, without loading the list and item counts.
// The caller checks the current account and project access before this read.
func taskGroupExistsWithQuery(projectID, listID, groupID, userID int64, query func(string) ([]map[string]string, error)) bool {
	rows, err := query(fmt.Sprintf(`SELECT g.id FROM task_groups g WHERE g.id=%d AND g.project_id=%d AND g.task_list_id=%d AND ((g.task_list_id=0 AND g.created_by=%d) OR EXISTS (SELECT 1 FROM task_lists l WHERE l.id=g.task_list_id AND l.project_id=g.project_id)) LIMIT 1`, groupID, projectID, listID, userID))
	return err == nil && len(rows) == 1
}
