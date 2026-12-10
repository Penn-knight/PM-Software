package store

import (
	"fmt"
	"project-management-system/backend/internal/domain"
	"sort"
	"strings"
)

func (s *MemoryStore) ListVisibleTaskLists(projectID, userID int64) ([]domain.TaskList, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	items := []domain.TaskList{}
	user, ok := s.users[userID]
	if !ok || user.User.Status != "active" || !s.canViewProjectLocked(user.User, projectID) {
		return items, ErrUnauthorized
	}
	for _, item := range s.taskLists {
		if item.ProjectID == projectID {
			items = append(items, item)
		}
	}
	sort.Slice(items, func(i, j int) bool { return items[i].ID < items[j].ID })
	return items, nil
}

func (s *MySQLCLIStore) ListVisibleTaskLists(projectID, userID int64) ([]domain.TaskList, error) {
	user, ok := s.UserByID(userID)
	if !ok || user.Status != "active" || !s.CanViewProject(user, projectID) {
		return nil, ErrUnauthorized
	}
	rows, err := s.queryRows(fmt.Sprintf("SELECT tl.id, tl.project_id, tl.parent_id, tl.name, tl.created_by, tl.owner_id, tl.created_at, tl.updated_at FROM task_lists tl WHERE tl.project_id = %d ORDER BY tl.id", projectID))
	if err != nil {
		return nil, err
	}
	items := []domain.TaskList{}
	for _, row := range rows {
		items = append(items, taskListFromRow(row))
	}
	return items, nil
}

func (s *MemoryStore) TaskListCollaborators(projectID, listID int64) ([]int64, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	list, ok := s.taskLists[listID]
	if !ok || list.ProjectID != projectID {
		return nil, ErrNotFound
	}
	ids := []int64{}
	for id := range s.taskListCollaborators[listID] {
		ids = append(ids, id)
	}
	sort.Slice(ids, func(i, j int) bool { return ids[i] < ids[j] })
	return ids, nil
}

func (s *MemoryStore) AddTaskListCollaborators(projectID, listID int64, ids []int64) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	list, ok := s.taskLists[listID]
	if !ok || list.ProjectID != projectID {
		return ErrNotFound
	}
	if s.taskListCollaborators == nil {
		s.taskListCollaborators = make(map[int64]map[int64]bool)
	}
	if s.taskListCollaborators[listID] == nil {
		s.taskListCollaborators[listID] = make(map[int64]bool)
	}
	for _, id := range ids {
		s.taskListCollaborators[listID][id] = true
	}
	return nil
}

func (s *MySQLCLIStore) TaskListCollaborators(projectID, listID int64) ([]int64, error) {
	rows, err := s.queryRows(fmt.Sprintf("SELECT id FROM task_lists WHERE id = %d AND project_id = %d LIMIT 1", listID, projectID))
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		return nil, ErrNotFound
	}
	rows, err = s.queryRows(fmt.Sprintf("SELECT user_id FROM task_list_collaborators WHERE task_list_id = %d ORDER BY user_id", listID))
	if err != nil {
		return nil, err
	}
	ids := []int64{}
	for _, row := range rows {
		ids = append(ids, toInt64(row["user_id"]))
	}
	return ids, nil
}

func (s *MySQLCLIStore) AddTaskListCollaborators(projectID, listID int64, ids []int64) error {
	if _, err := s.TaskListCollaborators(projectID, listID); err != nil {
		return err
	}
	ids = uniquePositiveIDs(ids)
	if len(ids) == 0 {
		return ErrInvalidState
	}
	values := make([]string, 0, len(ids))
	for _, id := range ids {
		values = append(values, fmt.Sprintf("(%d, %d)", listID, id))
	}
	return s.execOnly("INSERT IGNORE INTO task_list_collaborators (task_list_id, user_id) VALUES " + strings.Join(values, ","))
}
