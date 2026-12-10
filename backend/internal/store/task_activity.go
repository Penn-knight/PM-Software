package store

import (
	"encoding/json"
	"fmt"
	"reflect"
	"sort"
	"strconv"
	"strings"

	"project-management-system/backend/internal/domain"
)

type activityAppender func(int64, int64, string, int64, string, string, string)

func changedFields(projectID, actorID int64, kind string, targetID int64, appendLog activityAppender) func(string, string, string) {
	return func(action, old, next string) {
		if old != next {
			appendLog(projectID, actorID, kind, targetID, action, old, next)
		}
	}
}

func appendTaskFieldActivity(before, after domain.Task, actor domain.User, definitions []domain.TaskCustomFieldDefinition, appendLog activityAppender) {
	change := changedFields(after.ProjectID, actor.ID, "task", after.ID, appendLog)
	change("updated", before.Title, after.Title)
	change("type_changed", before.Type, after.Type)
	change("module_changed", formatID(before.ModuleID), formatID(after.ModuleID))
	change("version_changed", formatID(before.VersionID), formatID(after.VersionID))
	change("priority_changed", before.Priority, after.Priority)
	change("description_changed", before.Description, after.Description)
	change("start_date_changed", before.StartDate, after.StartDate)
	change("due_date_changed", before.DueDate, after.DueDate)
	change("task_list_changed", formatID(before.TaskListID), formatID(after.TaskListID))
	change("followers_changed", activityJSON(uniquePositiveIDs(before.FollowerIDs)), activityJSON(uniquePositiveIDs(after.FollowerIDs)))
	labels := map[string]string{}
	for _, field := range definitions {
		labels[field.FieldID] = field.Title
	}
	keys := map[string]bool{}
	for key := range before.CustomFields {
		keys[key] = true
	}
	for key := range after.CustomFields {
		keys[key] = true
	}
	ordered := make([]string, 0, len(keys))
	for key := range keys {
		ordered = append(ordered, key)
	}
	sort.Strings(ordered)
	for _, key := range ordered {
		old, next := before.CustomFields[key], after.CustomFields[key]
		if reflect.DeepEqual(old, next) {
			continue
		}
		label := labels[key]
		if label == "" {
			label = key
		}
		appendLog(after.ProjectID, actor.ID, "task", after.ID, "custom_field_changed", activityJSON(map[string]any{"name": label, "value": activityFieldValue(old)}), activityJSON(map[string]any{"name": label, "value": activityFieldValue(next)}))
	}
}

func appendBugFieldActivity(before, after domain.Bug, actor domain.User, appendLog activityAppender) {
	change := changedFields(after.ProjectID, actor.ID, "bug", after.ID, appendLog)
	change("updated", before.Title, after.Title)
	change("description_changed", before.Description, after.Description)
	change("type_changed", before.Type, after.Type)
	change("status_changed", before.Status, after.Status)
	change("assignee_changed", formatID(before.AssigneeID), formatID(after.AssigneeID))
	change("severity_changed", before.Severity, after.Severity)
	change("priority_changed", before.Priority, after.Priority)
	change("reproducible_changed", strconv.FormatBool(before.IsReproducible), strconv.FormatBool(after.IsReproducible))
	change("platforms_changed", activityJSON(append([]string{}, before.Platforms...)), activityJSON(append([]string{}, after.Platforms...)))
	change("start_date_changed", before.StartDate, after.StartDate)
	change("due_date_changed", before.DueDate, after.DueDate)
	change("module_changed", formatID(before.ModuleID), formatID(after.ModuleID))
	change("found_version_changed", formatID(before.FoundVersionID), formatID(after.FoundVersionID))
	change("fixed_version_changed", formatID(before.FixedVersionID), formatID(after.FixedVersionID))
	change("related_task_changed", formatID(before.RelatedTaskID), formatID(after.RelatedTaskID))
	change("related_test_case_changed", formatID(before.RelatedTestCaseID), formatID(after.RelatedTestCaseID))
	change("reproduce_steps_changed", before.ReproduceSteps, after.ReproduceSteps)
	change("expected_result_changed", before.ExpectedResult, after.ExpectedResult)
	change("actual_result_changed", before.ActualResult, after.ActualResult)
}

func activityFieldValue(value any) any {
	encoded := activityJSON(value)
	if len(encoded) <= 16000 {
		return value
	}
	return string([]rune(encoded)[:4000]) + "…"
}

func activityJSON(value any) string {
	encoded, _ := json.Marshal(value)
	return string(encoded)
}

func taskDateActivityValue(setting domain.DateSetting) string {
	switch setting.FieldKey {
	case "start_date":
		setting.EndAt = ""
	case "due_date", "closed_at":
		setting.StartAt = ""
	}
	return activityJSON(map[string]any{"field": setting.FieldKey, "start_at": setting.StartAt, "end_at": setting.EndAt, "remind_at": setting.RemindAt})
}

func groupActivityLabel(name, status string) string {
	if name != "" {
		return name
	}
	return status
}

func IsTaskCenterActivity(kind string) bool {
	return kind == "task" || kind == "task_list" || kind == "task_group" || kind == "task_field" || kind == "task_view"
}

func taskFieldActivityName(key string) string {
	switch key {
	case "priority":
		return "优先级"
	case "assignee":
		return "负责人"
	}
	return strings.TrimSpace(key)
}

// Personal layout choices live in the browser, but their confirmed saves belong
// in project history. The server controls the action and actor, never the client.
func (s *MemoryStore) RecordTaskViewChange(projectID int64, scope string, actor domain.User) error {
	if scope != "list" && scope != "detail" {
		return ErrInvalidState
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.hasProjectPermissionLocked(actor, projectID, "field:manage") {
		return ErrUnauthorized
	}
	s.appendActivityLocked(projectID, actor.ID, "task_view", projectID, scope+"_fields_changed", "", "字段设置")
	return nil
}
func (s *MySQLCLIStore) RecordTaskViewChange(projectID int64, scope string, actor domain.User) error {
	if scope != "list" && scope != "detail" {
		return ErrInvalidState
	}
	if !s.HasProjectPermission(actor, projectID, "field:manage") {
		return ErrUnauthorized
	}
	return s.execOnly(fmt.Sprintf("INSERT INTO activity_logs(project_id,actor_id,target_type,target_id,action,old_value,new_value) VALUES(%d,%d,'task_view',%d,%s,'','字段设置')", projectID, actor.ID, projectID, sqlString(scope+"_fields_changed")))
}
