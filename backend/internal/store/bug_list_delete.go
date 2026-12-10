package store

import (
	"fmt"
	"project-management-system/backend/internal/domain"
	"time"
)

// Delete this list and its bugs; independent child lists move up one level.
func (s *MemoryStore) DeleteBugList(projectID, listID int64, actor domain.User) error {
	if !s.CanCreateBug(actor, projectID) {
		return ErrUnauthorized
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.hasProjectPermissionLocked(actor, projectID, "policy:bug-list-delete") {
		return ErrUnauthorized
	}
	list, ok := s.bugLists[listID]
	if !ok || list.ProjectID != projectID {
		return ErrNotFound
	}
	if list.OwnerUserID() != actor.ID {
		return ErrUnauthorized
	}
	for id, child := range s.bugLists {
		if child.ProjectID == projectID && child.ParentID == listID {
			child.ParentID = list.ParentID
			child.UpdatedAt = time.Now().UTC()
			s.bugLists[id] = child
		}
	}
	for id, bug := range s.bugs {
		if _, deleted := s.deletedBugIDs[id]; !deleted && bug.ProjectID == projectID && bug.BugListID == listID {
			s.deletedBugIDs[id] = time.Now().UTC()
			s.cancelDateRemindersForEntityLocked("bug", id)
			s.appendActivityLocked(projectID, actor.ID, "bug", id, "deleted", bug.Title, "")
		}
	}
	for id, group := range s.bugGroups {
		if group.ProjectID == projectID && group.BugListID == listID {
			delete(s.bugGroups, id)
		}
	}
	s.appendActivityLocked(projectID, actor.ID, "bug_list", listID, "deleted", list.Name, "")
	delete(s.bugLists, listID)
	return nil
}

func (s *MySQLCLIStore) DeleteBugList(projectID, listID int64, actor domain.User) error {
	if !s.HasProjectPermission(actor, projectID, "policy:bug-list-delete") {
		return ErrUnauthorized
	}
	if !s.CanCreateBug(actor, projectID) {
		return ErrUnauthorized
	}
	rows, err := s.queryRows(fmt.Sprintf("SELECT id, COALESCE(NULLIF(owner_id, 0), created_by) AS owner_id FROM bug_lists WHERE id = %d AND project_id = %d", listID, projectID))
	if err != nil {
		return err
	}
	if len(rows) == 0 {
		return ErrNotFound
	}
	if toInt64(rows[0]["owner_id"]) != actor.ID {
		return ErrUnauthorized
	}
	return s.execOnly(deleteBugListSQL(projectID, listID, actor.ID))
}

func deleteBugListSQL(projectID, listID, actorID int64) string {
	return fmt.Sprintf(`START TRANSACTION;
SET @removed_list_id = NULL, @removed_parent_id = 0;
SELECT id, parent_id INTO @removed_list_id, @removed_parent_id FROM bug_lists WHERE id = %d AND project_id = %d AND COALESCE(NULLIF(owner_id, 0), created_by) = %d FOR UPDATE;
CREATE TEMPORARY TABLE removed_list_bugs (id BIGINT PRIMARY KEY);
INSERT INTO removed_list_bugs SELECT id FROM bugs WHERE project_id = %d AND bug_list_id = @removed_list_id AND deleted_at IS NULL FOR UPDATE;
SELECT ds.id FROM date_settings ds JOIN removed_list_bugs rt ON rt.id = ds.entity_id WHERE ds.entity_type = 'bug' FOR UPDATE;
DELETE drd FROM date_reminder_deliveries drd JOIN date_settings ds ON ds.id = drd.date_setting_id JOIN removed_list_bugs rt ON rt.id = ds.entity_id WHERE ds.entity_type = 'bug' AND drd.status <> 'displayed';
INSERT INTO activity_logs (project_id, actor_id, target_type, target_id, action, old_value, new_value) SELECT t.project_id, %d, 'bug', t.id, 'deleted', t.title, '' FROM bugs t JOIN removed_list_bugs rt ON rt.id = t.id;
UPDATE bugs t JOIN removed_list_bugs rt ON rt.id = t.id SET t.deleted_at = NOW(), t.updated_at = NOW(), t.updated_by = %d;
UPDATE bug_lists SET parent_id = @removed_parent_id WHERE project_id = %d AND parent_id = @removed_list_id;
DELETE FROM bug_groups WHERE project_id = %d AND bug_list_id = @removed_list_id;
INSERT INTO activity_logs (project_id,actor_id,target_type,target_id,action,old_value,new_value) SELECT project_id, %d, 'bug_list', id, 'deleted', name, '' FROM bug_lists WHERE id=@removed_list_id;
DELETE FROM bug_lists WHERE id = @removed_list_id;
DROP TEMPORARY TABLE removed_list_bugs;
COMMIT;`, listID, projectID, actorID, projectID, actorID, actorID, projectID, projectID, actorID)
}
