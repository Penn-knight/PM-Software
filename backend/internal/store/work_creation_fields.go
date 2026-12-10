package store

import (
	"fmt"
	"math"
	"slices"
	"sort"
	"strings"
	"time"

	"project-management-system/backend/internal/domain"
)

// ValidTaskCreationCustomValue checks the value against the current project
// definition, including options that may have changed since a draft was made.
func ValidTaskCreationCustomValue(def domain.TaskCustomFieldDefinition, value any) bool {
	if value == nil {
		return true
	}
	switch def.FieldType {
	case "number", "person":
		number, ok := value.(float64)
		return ok && !math.IsNaN(number) && !math.IsInf(number, 0) && (def.FieldType != "person" || (number >= 0 && number == math.Trunc(number)))
	case "multi-select", "checkbox":
		values, ok := value.([]any)
		if !ok {
			return false
		}
		for _, item := range values {
			text, ok := item.(string)
			if !ok || !slices.Contains(def.Options, text) {
				return false
			}
		}
		return true
	default:
		text, ok := value.(string)
		if !ok {
			return false
		}
		switch def.FieldType {
		case "single-select", "radio":
			return text == "" || slices.Contains(def.Options, text)
		case "date":
			_, err := time.Parse(time.DateOnly, text)
			return text == "" || err == nil
		case "text", "multiline":
			return len(text) <= 4096
		}
		return false
	}
}

// InitialTaskGroup and InitialBugGroup use the same list ordering and status
// mapping as CreateTask and CreateBug. Drafts pin the resulting group's ID.
func InitialTaskGroup(groups []domain.TaskGroup) (domain.TaskGroup, string) {
	group, found := taskCreationStatusGroup(groups, 0, domain.TaskStatusNew)
	if !found {
		return domain.TaskGroup{}, domain.TaskStatusNew
	}
	return group, taskGroupStatus(group)
}

func InitialBugGroup(groups []domain.BugGroup) (domain.BugGroup, error) {
	sortBugGroups(groups)
	return bugCreationStatusGroup(groups, 0)
}

func taskCreationCustomGuardSQL(projectID int64, defs []domain.TaskCustomFieldDefinition, values map[string]any) (string, error) {
	if len(values) == 0 {
		return "1=1", nil
	}
	byID := make(map[string]domain.TaskCustomFieldDefinition, len(defs))
	for _, def := range defs {
		if def.DeletedAt == nil {
			byID[def.FieldID] = def
		}
	}
	fieldIDs := make([]string, 0, len(values))
	for fieldID := range values {
		fieldIDs = append(fieldIDs, fieldID)
	}
	sort.Strings(fieldIDs)
	guards := make([]string, 0, len(fieldIDs))
	for _, fieldID := range fieldIDs {
		def, found := byID[fieldID]
		if !found || !ValidTaskCreationCustomValue(def, values[fieldID]) {
			return "", ErrInvalidState
		}
		guards = append(guards, fmt.Sprintf(
			"EXISTS (SELECT 1 FROM task_custom_field_definitions WHERE project_id=%d AND field_id=%s AND deleted_at IS NULL LOCK IN SHARE MODE)",
			projectID, sqlString(fieldID),
		))
	}
	return "(" + strings.Join(guards, " AND ") + ")", nil
}
