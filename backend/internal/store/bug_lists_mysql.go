package store

import (
	"errors"
	"fmt"
	"project-management-system/backend/internal/domain"
	"strings"
)

func (store *MySQLCLIStore) CreateBugList(input CreateBugListInput, actor domain.User) (domain.BugList, error) {
	if !store.HasProjectPermission(actor, input.ProjectID, "bug:list_manage") {
		return domain.BugList{}, ErrUnauthorized
	}
	name := strings.TrimSpace(input.Name)
	if input.ProjectID == 0 || name == "" {
		return domain.BugList{}, errors.New("project_id and name are required")
	}
	if err := store.checkNewList("bug_lists", input.ProjectID, input.ParentID, name); err != nil {
		return domain.BugList{}, err
	}
	id, err := store.execInsert(createBugListWithDefaultsSQL(input, actor))
	if err != nil {
		return domain.BugList{}, err
	}
	if id <= 0 {
		return domain.BugList{}, ErrNotFound
	}
	rows, err := store.queryRows(fmt.Sprintf("SELECT id, project_id, parent_id, name, created_by, owner_id, created_at, updated_at FROM bug_lists WHERE id = %d LIMIT 1", id))
	if err != nil || len(rows) == 0 {
		return domain.BugList{}, ErrNotFound
	}
	item := taskListFromRow(rows[0])
	store.appendActivity(item.ProjectID, actor.ID, "bug_list", item.ID, "created", "", item.Name)
	return item, nil
}

func (store *MySQLCLIStore) UpdateBugList(projectID int64, bugListID int64, input UpdateBugListInput, actor domain.User) (domain.BugList, error) {
	if !store.HasProjectPermission(actor, projectID, "bug:list_manage") {
		return domain.BugList{}, ErrUnauthorized
	}
	name := strings.TrimSpace(input.Name)
	if projectID == 0 || bugListID == 0 || name == "" {
		return domain.BugList{}, errors.New("project_id, bug_list_id and name are required")
	}
	rows, err := store.queryRows(fmt.Sprintf("SELECT id, name FROM bug_lists WHERE id = %d AND project_id = %d LIMIT 1", bugListID, projectID))
	if err != nil {
		return domain.BugList{}, err
	}
	if len(rows) == 0 {
		return domain.BugList{}, ErrNotFound
	}
	oldName := rows[0]["name"]
	duplicates, err := store.queryRows(fmt.Sprintf("SELECT id FROM bug_lists WHERE project_id = %d AND id <> %d AND LOWER(name) = LOWER(%s) LIMIT 1", projectID, bugListID, sqlString(name)))
	if err != nil {
		return domain.BugList{}, err
	}
	if len(duplicates) > 0 {
		return domain.BugList{}, ErrDuplicate
	}
	if err := store.execOnly(fmt.Sprintf("UPDATE bug_lists SET name = %s WHERE id = %d AND project_id = %d", sqlString(name), bugListID, projectID)); err != nil {
		return domain.BugList{}, err
	}
	rows, err = store.queryRows(fmt.Sprintf("SELECT id, project_id, parent_id, name, created_by, owner_id, created_at, updated_at FROM bug_lists WHERE id = %d AND project_id = %d LIMIT 1", bugListID, projectID))
	if err != nil {
		return domain.BugList{}, err
	}
	if len(rows) == 0 {
		return domain.BugList{}, ErrNotFound
	}
	item := taskListFromRow(rows[0])
	if oldName != item.Name {
		store.appendActivity(projectID, actor.ID, "bug_list", item.ID, "updated", oldName, item.Name)
	}
	return item, nil
}

func (store *MySQLCLIStore) ListBugLists(projectID int64, actor domain.User) ([]domain.BugList, error) {
	if !store.CanViewProject(actor, projectID) {
		return nil, ErrUnauthorized
	}
	rows, err := store.queryRows(fmt.Sprintf("SELECT * FROM bug_lists WHERE project_id=%d ORDER BY id", projectID))
	if err != nil {
		return nil, err
	}
	result := []domain.BugList{}
	for _, row := range rows {
		result = append(result, taskListFromRow(row))
	}
	return result, nil
}
