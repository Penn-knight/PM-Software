package store

import (
	"fmt"
	"project-management-system/backend/internal/domain"
)

func (s *MemoryStore) TaskListCollaboratorRoles(projectID, listID int64) (map[int64]string, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	list, ok := s.taskLists[listID]
	if !ok || list.ProjectID != projectID {
		return nil, ErrNotFound
	}
	roles := map[int64]string{}
	for id := range s.taskListCollaborators[listID] {
		role := s.taskListCollaboratorRoles[listID][id]
		if role == "" {
			role = "edit"
		}
		roles[id] = role
	}
	roles[list.OwnerUserID()] = "owner"
	return roles, nil
}

func (s *MemoryStore) ChangeTaskListCollaborator(projectID, listID, userID int64, action string, actor domain.User) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	list, ok := s.taskLists[listID]
	if !ok || list.ProjectID != projectID {
		return ErrNotFound
	}
	owner := list.OwnerUserID()
	if owner != actor.ID {
		return ErrUnauthorized
	}
	if userID == owner || !s.taskListCollaborators[listID][userID] {
		return ErrInvalidState
	}
	if s.taskListCollaboratorRoles == nil {
		s.taskListCollaboratorRoles = map[int64]map[int64]string{}
	}
	if s.taskListCollaboratorRoles[listID] == nil {
		s.taskListCollaboratorRoles[listID] = map[int64]string{}
	}
	switch action {
	case "read", "edit":
		s.taskListCollaboratorRoles[listID][userID] = action
	case "remove":
		delete(s.taskListCollaborators[listID], userID)
		delete(s.taskListCollaboratorRoles[listID], userID)
	case "owner":
		s.taskListCollaborators[listID][owner] = true
		s.taskListCollaboratorRoles[listID][owner] = "edit"
		delete(s.taskListCollaborators[listID], userID)
		delete(s.taskListCollaboratorRoles[listID], userID)
		list.OwnerID = userID
		s.taskLists[listID] = list
	default:
		return ErrInvalidState
	}
	return nil
}

func (s *MySQLCLIStore) TaskListCollaboratorRoles(projectID, listID int64) (map[int64]string, error) {
	rows, err := s.queryRows(fmt.Sprintf("SELECT COALESCE(NULLIF(owner_id,0),created_by) AS owner_id FROM task_lists WHERE id=%d AND project_id=%d", listID, projectID))
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		return nil, ErrNotFound
	}
	owner := toInt64(rows[0]["owner_id"])
	rows, err = s.queryRows(fmt.Sprintf("SELECT user_id, role FROM task_list_collaborators WHERE task_list_id=%d", listID))
	if err != nil {
		return nil, err
	}
	roles := map[int64]string{}
	for _, row := range rows {
		roles[toInt64(row["user_id"])] = row["role"]
	}
	roles[owner] = "owner"
	return roles, nil
}

func (s *MySQLCLIStore) ChangeTaskListCollaborator(projectID, listID, userID int64, action string, actor domain.User) error {
	roles, err := s.TaskListCollaboratorRoles(projectID, listID)
	if err != nil {
		return err
	}
	if roles[actor.ID] != "owner" {
		return ErrUnauthorized
	}
	if roles[userID] == "" || roles[userID] == "owner" {
		return ErrInvalidState
	}
	sql := fmt.Sprintf("START TRANSACTION; SET @managed_list_id=NULL; SELECT id INTO @managed_list_id FROM task_lists WHERE id=%d AND project_id=%d AND COALESCE(NULLIF(owner_id,0),created_by)=%d FOR UPDATE;", listID, projectID, actor.ID)
	switch action {
	case "read", "edit":
		sql += fmt.Sprintf("UPDATE task_list_collaborators SET role=%s WHERE task_list_id=@managed_list_id AND user_id=%d;", sqlString(action), userID)
	case "remove":
		sql += fmt.Sprintf("DELETE FROM task_list_collaborators WHERE task_list_id=@managed_list_id AND user_id=%d;", userID)
	case "owner":
		sql += fmt.Sprintf("INSERT INTO task_list_collaborators (task_list_id,user_id,role) SELECT @managed_list_id,%d,'edit' WHERE @managed_list_id IS NOT NULL ON DUPLICATE KEY UPDATE role='edit'; UPDATE task_lists SET owner_id=%d WHERE id=@managed_list_id; DELETE FROM task_list_collaborators WHERE task_list_id=@managed_list_id AND user_id=%d;", actor.ID, userID, userID)
	default:
		return ErrInvalidState
	}
	rows, err := s.queryRows(sql + "COMMIT; SELECT @managed_list_id AS managed_list_id;")
	if err != nil {
		return err
	}
	if len(rows) == 0 || toInt64(rows[len(rows)-1]["managed_list_id"]) != listID {
		return ErrUnauthorized
	}
	return nil
}

// Task mutations use project permissions; legacy collaborator roles are ignored.
func (s *MemoryStore) canUpdateTaskLocked(actor domain.User, task domain.Task) bool {
	return s.hasProjectPermissionLocked(actor, task.ProjectID, "task:update") && s.canUpdateWorkItemLocked(actor, task.ProjectID, task.AssigneeID)
}
func (s *MySQLCLIStore) canUpdateTask(actor domain.User, task domain.Task) bool {
	return s.HasProjectPermission(actor, task.ProjectID, "task:update") && s.canUpdateWorkItem(actor, task.ProjectID, task.AssigneeID)
}
