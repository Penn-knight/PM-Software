package store

import (
	"fmt"
	"project-management-system/backend/internal/domain"
	"time"
)

// Delete this list and its tasks; independent child lists move up one level.
func (s *MemoryStore) DeleteTaskList(projectID, listID int64, actor domain.User) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	list, ok := s.taskLists[listID]
	if !ok || list.ProjectID != projectID {
		return ErrNotFound
	}
	if !s.hasProjectPermissionLocked(actor, projectID, "policy:task-list-delete") {
		return ErrUnauthorized
	}
	if list.OwnerUserID() != actor.ID {
		return ErrUnauthorized
	}
	for id, child := range s.taskLists {
		if child.ProjectID == projectID && child.ParentID == listID {
			child.ParentID = list.ParentID
			child.UpdatedAt = time.Now().UTC()
			s.taskLists[id] = child
		}
	}
	for id, task := range s.tasks {
		if _, deleted := s.deletedTaskIDs[id]; !deleted && task.ProjectID == projectID && task.TaskListID == listID {
			s.deletedTaskIDs[id] = time.Now().UTC()
			s.cancelDateRemindersForEntityLocked("task", id)
			s.appendActivityLocked(projectID, actor.ID, "task", id, "deleted", task.Title, "")
		}
	}
	for id, group := range s.taskGroups {
		if group.ProjectID == projectID && group.TaskListID == listID {
			delete(s.taskGroups, id)
		}
	}
	delete(s.taskListCollaborators, listID)
	delete(s.taskListCollaboratorRoles, listID)
	s.appendActivityLocked(projectID, actor.ID, "task_list", listID, "deleted", list.Name, "")
	delete(s.taskLists, listID)
	return nil
}

func (s *MySQLCLIStore) DeleteTaskList(projectID, listID int64, actor domain.User) error {
	if !s.HasProjectPermission(actor, projectID, "policy:task-list-delete") {
		return ErrUnauthorized
	}
	rows, err := s.queryRows(fmt.Sprintf("SELECT id, COALESCE(NULLIF(owner_id, 0), created_by) AS owner_id FROM task_lists WHERE id = %d AND project_id = %d", listID, projectID))
	if err != nil {
		return err
	}
	if len(rows) == 0 {
		return ErrNotFound
	}
	if toInt64(rows[0]["owner_id"]) != actor.ID {
		return ErrUnauthorized
	}
	return s.execOnly(deleteTaskListSQL(projectID, listID, actor.ID))
}

func deleteTaskListSQL(projectID, listID, actorID int64) string {
	return fmt.Sprintf(`START TRANSACTION;
SET @removed_list_id = NULL, @removed_parent_id = 0;
SELECT id, parent_id INTO @removed_list_id, @removed_parent_id FROM task_lists WHERE id = %d AND project_id = %d AND COALESCE(NULLIF(owner_id, 0), created_by) = %d FOR UPDATE;
CREATE TEMPORARY TABLE removed_list_tasks (id BIGINT PRIMARY KEY);
INSERT INTO removed_list_tasks SELECT id FROM tasks WHERE project_id = %d AND task_list_id = @removed_list_id AND deleted_at IS NULL FOR UPDATE;
SELECT ds.id FROM date_settings ds JOIN removed_list_tasks rt ON rt.id = ds.entity_id WHERE ds.entity_type = 'task' FOR UPDATE;
DELETE drd FROM date_reminder_deliveries drd JOIN date_settings ds ON ds.id = drd.date_setting_id JOIN removed_list_tasks rt ON rt.id = ds.entity_id WHERE ds.entity_type = 'task' AND drd.status <> 'displayed';
INSERT INTO activity_logs (project_id, actor_id, target_type, target_id, action, old_value, new_value) SELECT t.project_id, %d, 'task', t.id, 'deleted', t.title, '' FROM tasks t JOIN removed_list_tasks rt ON rt.id = t.id;
UPDATE tasks t JOIN removed_list_tasks rt ON rt.id = t.id SET t.deleted_at = NOW(), t.updated_at = NOW(), t.updated_by = %d;
UPDATE task_lists SET parent_id = @removed_parent_id WHERE project_id = %d AND parent_id = @removed_list_id;
DELETE FROM task_groups WHERE project_id = %d AND task_list_id = @removed_list_id;
DELETE FROM task_list_collaborators WHERE task_list_id = @removed_list_id;
INSERT INTO activity_logs (project_id,actor_id,target_type,target_id,action,old_value,new_value) SELECT project_id, %d, 'task_list', id, 'deleted', name, '' FROM task_lists WHERE id=@removed_list_id;
DELETE FROM task_lists WHERE id = @removed_list_id;
DROP TEMPORARY TABLE removed_list_tasks;
COMMIT;`, listID, projectID, actorID, projectID, actorID, actorID, projectID, projectID, actorID)
}
