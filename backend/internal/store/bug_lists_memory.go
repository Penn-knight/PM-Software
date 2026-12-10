package store

import (
	"errors"
	"project-management-system/backend/internal/domain"
	"sort"
	"strings"
	"time"
)

type CreateBugListInput = CreateTaskListInput
type UpdateBugListInput = UpdateTaskListInput

func (store *MemoryStore) CreateBugList(input CreateBugListInput, actor domain.User) (domain.BugList, error) {
	name := strings.TrimSpace(input.Name)
	if input.ProjectID == 0 || name == "" {
		return domain.BugList{}, errors.New("project_id and name are required")
	}
	if !store.HasProjectPermission(actor, input.ProjectID, "bug:list_manage") {
		return domain.BugList{}, ErrUnauthorized
	}
	now := time.Now().UTC()
	store.mu.Lock()
	defer store.mu.Unlock()
	if _, ok := store.projects[input.ProjectID]; !ok {
		return domain.BugList{}, ErrNotFound
	}
	if input.ParentID < 0 {
		return domain.BugList{}, ErrInvalidState
	}
	if input.ParentID > 0 {
		parent, ok := store.bugLists[input.ParentID]
		if !ok || parent.ProjectID != input.ProjectID {
			return domain.BugList{}, ErrNotFound
		}
	}
	for _, item := range store.bugLists {
		if item.ProjectID == input.ProjectID && strings.EqualFold(item.Name, name) {
			return domain.BugList{}, ErrDuplicate
		}
	}
	if store.bugLists == nil {
		store.bugLists = map[int64]domain.BugList{}
	}
	if store.nextBugListID == 0 {
		store.nextBugListID = 1
	}
	item := domain.BugList{
		ID:        store.nextBugListID,
		ProjectID: input.ProjectID,
		ParentID:  input.ParentID,
		Name:      name,
		CreatedBy: actor.ID,
		CreatedAt: now,
		UpdatedAt: now,
	}
	store.nextBugListID++
	store.bugLists[item.ID] = item
	store.seedBugListGroupsLocked(item, actor)
	store.appendActivityLocked(item.ProjectID, actor.ID, "bug_list", item.ID, "created", "", item.Name)
	return item, nil
}

func (store *MemoryStore) UpdateBugList(projectID int64, bugListID int64, input UpdateBugListInput, actor domain.User) (domain.BugList, error) {
	name := strings.TrimSpace(input.Name)
	if projectID == 0 || bugListID == 0 || name == "" {
		return domain.BugList{}, errors.New("project_id, bug_list_id and name are required")
	}
	if !store.HasProjectPermission(actor, projectID, "bug:list_manage") {
		return domain.BugList{}, ErrUnauthorized
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	item, ok := store.bugLists[bugListID]
	if !ok || item.ProjectID != projectID {
		return domain.BugList{}, ErrNotFound
	}
	for id, other := range store.bugLists {
		if id != bugListID && other.ProjectID == projectID && strings.EqualFold(other.Name, name) {
			return domain.BugList{}, ErrDuplicate
		}
	}
	oldName := item.Name
	item.Name = name
	item.UpdatedAt = time.Now().UTC()
	store.bugLists[bugListID] = item
	if oldName != item.Name {
		store.appendActivityLocked(projectID, actor.ID, "bug_list", item.ID, "updated", oldName, item.Name)
	}
	return item, nil
}

func (store *MemoryStore) ListBugLists(projectID int64, actor domain.User) ([]domain.BugList, error) {
	store.mu.RLock()
	defer store.mu.RUnlock()
	if !store.canViewProjectLocked(actor, projectID) {
		return nil, ErrUnauthorized
	}
	result := []domain.BugList{}
	for _, item := range store.bugLists {
		if item.ProjectID == projectID {
			result = append(result, item)
		}
	}
	sort.Slice(result, func(i, j int) bool { return result[i].ID < result[j].ID })
	return result, nil
}
