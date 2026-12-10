package store

import (
	"fmt"
	"project-management-system/backend/internal/domain"
	"time"
)

// Soft deletion keeps the ID reserved so legacy imports cannot restore it.
func (store *MemoryStore) DeleteTaskCustomFieldDefinition(projectID int64, fieldID string, actor domain.User) error {
	if projectID <= 0 || !taskCustomFieldIDPattern.MatchString(fieldID) {
		return ErrInvalidState
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	if _, ok := store.projects[projectID]; !ok {
		return ErrNotFound
	}
	if !store.canManageTaskCustomFieldsLocked(actor, projectID) {
		return ErrUnauthorized
	}
	key := taskCustomFieldDefinitionKey(projectID, fieldID)
	field, ok := store.taskCustomFieldDefinitions[key]
	if !ok {
		return ErrNotFound
	}
	if field.DeletedAt == nil {
		now := time.Now().UTC()
		field.DeletedAt = &now
		field.UpdatedAt = now
		store.taskCustomFieldDefinitions[key] = field
		store.appendActivityLocked(projectID, actor.ID, "task_field", field.ID, "deleted", field.Title, "")
	}
	return nil
}

func (store *MySQLCLIStore) DeleteTaskCustomFieldDefinition(projectID int64, fieldID string, actor domain.User) error {
	sql, err := buildDeleteTaskCustomFieldDefinitionSQL(projectID, fieldID, actor)
	if err != nil {
		return err
	}
	rows, err := store.queryRows(sql)
	if err != nil {
		return normalizeMySQLError(err)
	}
	_, err = taskCustomFieldDefinitionMutationResult(rows)
	return err
}

func buildDeleteTaskCustomFieldDefinitionSQL(projectID int64, fieldID string, actor domain.User) (string, error) {
	if projectID <= 0 || actor.ID <= 0 || !taskCustomFieldIDPattern.MatchString(fieldID) {
		return "", ErrInvalidState
	}
	membership, permission := taskCustomFieldPermissionSQL(projectID, actor, "custom_field")
	return fmt.Sprintf(`START TRANSACTION;
SET @custom_field_project_exists = 0; SET @custom_field_role = NULL; SET @custom_field_definition_id = NULL;
SELECT COUNT(*) INTO @custom_field_project_exists FROM projects WHERE id = %d AND deleted_at IS NULL FOR UPDATE;
%s
SET @custom_field_permission_ok = (@custom_field_project_exists = 1 AND %s);
SELECT id INTO @custom_field_definition_id FROM task_custom_field_definitions WHERE project_id = %d AND field_id = %s FOR UPDATE;
UPDATE task_custom_field_definitions SET deleted_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
WHERE id = @custom_field_definition_id AND deleted_at IS NULL AND @custom_field_permission_ok = 1;
INSERT INTO activity_logs(project_id,actor_id,target_type,target_id,action,old_value,new_value) SELECT project_id, %d, 'task_field', id, 'deleted', title, '' FROM task_custom_field_definitions WHERE id=@custom_field_definition_id AND ROW_COUNT()=1;
SELECT d.id, @custom_field_project_exists AS project_exists, @custom_field_permission_ok AS permission_ok,
       IF(d.id IS NULL, 0, 1) AS definition_exists
FROM (SELECT 1) guard LEFT JOIN task_custom_field_definitions d ON d.id = @custom_field_definition_id;
COMMIT;`, projectID, membership, permission, projectID, sqlString(fieldID), actor.ID), nil
}
