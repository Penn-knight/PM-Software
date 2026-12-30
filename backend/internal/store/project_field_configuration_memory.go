package store

import (
	"strconv"
	"time"

	"project-management-system/backend/internal/domain"
)

var _ ProjectFieldConfigurationStore = (*MemoryStore)(nil)

func (store *MemoryStore) ListProjectFieldConfigurations(projectID int64, actor domain.User) ([]domain.ProjectFieldConfiguration, error) {
	store.mu.RLock()
	defer store.mu.RUnlock()

	if _, ok := store.projects[projectID]; !ok {
		return nil, ErrNotFound
	}
	if !store.canViewProjectLocked(actor, projectID) {
		return nil, ErrUnauthorized
	}

	configurations := store.projectFieldConfigurationsLocked(projectID)
	return configurations, nil
}

func (store *MemoryStore) projectFieldConfigurationsLocked(projectID int64) []domain.ProjectFieldConfiguration {
	configurations := DefaultProjectFieldConfigurations(projectID)
	for index := range configurations {
		key := projectFieldConfigurationStorageKey(projectID, configurations[index].Target, configurations[index].FieldKey)
		if saved, ok := store.projectFieldConfigurations[key]; ok {
			configurations[index] = cloneProjectFieldConfiguration(saved)
			upgradeBugSeverityLabel(&configurations[index])
		}
	}
	return configurations
}

func (store *MemoryStore) UpdateProjectFieldConfiguration(projectID int64, target, fieldKey string, input UpdateProjectFieldConfigurationInput, actor domain.User) (domain.ProjectFieldConfiguration, error) {
	if (target == "task" || target == "bug") && fieldKey == "status" {
		return domain.ProjectFieldConfiguration{}, ErrUnauthorized
	}
	store.mu.Lock()
	defer store.mu.Unlock()

	if _, ok := store.projects[projectID]; !ok {
		return domain.ProjectFieldConfiguration{}, ErrNotFound
	}
	if !store.canUpdateProjectFieldConfigurationLocked(projectID, actor) {
		return domain.ProjectFieldConfiguration{}, ErrUnauthorized
	}

	key := projectFieldConfigurationStorageKey(projectID, target, fieldKey)
	current, ok := store.projectFieldConfigurations[key]
	if !ok {
		defaultConfiguration, exists := defaultProjectFieldConfiguration(target, fieldKey)
		if !exists {
			return domain.ProjectFieldConfiguration{}, ErrInvalidState
		}
		current = cloneProjectFieldConfiguration(defaultConfiguration)
		current.ProjectID = projectID
	} else {
		current = cloneProjectFieldConfiguration(current)
		upgradeBugSeverityLabel(&current)
	}

	if input.ExpectedVersion != current.Version {
		return domain.ProjectFieldConfiguration{}, &ProjectFieldVersionConflict{Current: cloneProjectFieldConfiguration(current)}
	}

	candidate := UpdateProjectFieldConfigurationInput{
		ExpectedVersion: input.ExpectedVersion,
		Options:         append([]domain.ProjectFieldOption(nil), input.Options...),
	}
	present := make(map[string]struct{}, len(candidate.Options))
	for _, option := range candidate.Options {
		present[option.ID] = struct{}{}
	}
	for _, option := range current.Options {
		if option.BuiltIn {
			continue
		}
		if _, retained := present[option.ID]; retained {
			continue
		}
		if store.projectFieldOptionInUseLocked(projectID, target, fieldKey, option.ID) {
			option.Active = false
			candidate.Options = append(candidate.Options, option)
		}
	}
	normalized, err := NormalizeProjectFieldConfigurationUpdateAgainst(current, candidate)
	if err != nil {
		return domain.ProjectFieldConfiguration{}, err
	}
	if changesWorkflowTransitions(current, normalized.Options) && !store.hasProjectPermissionLocked(actor, projectID, "admin:workflow") {
		return domain.ProjectFieldConfiguration{}, ErrUnauthorized
	}

	now := time.Now().UTC()
	updated := current
	updated.Options = normalized.Options
	upgradeBugSeverityLabel(&updated)
	updated.Version++
	updated.UpdatedBy = actor.ID
	if updated.CreatedAt.IsZero() {
		updated.CreatedAt = now
	}
	updated.UpdatedAt = now
	store.projectFieldConfigurations[key] = cloneProjectFieldConfiguration(updated)
	if target == "task" {
		store.appendActivityLocked(projectID, actor.ID, "task_field", 0, "updated", "", taskFieldActivityName(fieldKey))
	}
	return cloneProjectFieldConfiguration(updated), nil
}

func projectFieldConfigurationStorageKey(projectID int64, target, fieldKey string) string {
	return strconv.FormatInt(projectID, 10) + "/" + target + "/" + fieldKey
}

func (store *MemoryStore) canUpdateProjectFieldConfigurationLocked(projectID int64, actor domain.User) bool {
	return store.hasProjectPermissionLocked(actor, projectID, "field:manage")
}

func (store *MemoryStore) projectFieldOptionInUseLocked(projectID int64, target, fieldKey, optionID string) bool {
	switch target {
	case "task":
		for _, task := range store.tasks {
			if task.ProjectID != projectID {
				continue
			}
			if (fieldKey == "status" && task.Status == optionID) || (fieldKey == "priority" && task.Priority == optionID) {
				return true
			}
		}
	case "bug":
		for _, bug := range store.bugs {
			if bug.ProjectID != projectID {
				continue
			}
			switch fieldKey {
			case "type":
				if bug.Type == optionID {
					return true
				}
			case "severity":
				if bug.Severity == optionID {
					return true
				}
			case "priority":
				if bug.Priority == optionID {
					return true
				}
			case "status":
				if bug.Status == optionID {
					return true
				}
			case "platforms":
				for _, platform := range bug.Platforms {
					if platform == optionID {
						return true
					}
				}
			case "reproducible":
				if optionID == strconv.FormatBool(bug.IsReproducible) {
					return true
				}
			}
		}
	}
	return false
}
