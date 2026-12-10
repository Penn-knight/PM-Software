package store_test

import (
	"errors"
	"testing"

	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

func TestProjectFieldValueHelpers(t *testing.T) {
	configs := []domain.ProjectFieldConfiguration{
		{ProjectID: 7, Target: "task", FieldKey: "priority", Options: []domain.ProjectFieldOption{
			{ID: "same", Label: "not trusted", Active: true},
			{ID: "old", Active: false},
		}},
		{ProjectID: 7, Target: "bug", FieldKey: "priority", Options: []domain.ProjectFieldOption{{ID: "same", Active: false}}},
		{ProjectID: 7, Target: "task", FieldKey: "status", Options: []domain.ProjectFieldOption{{ID: "custom", Semantic: "in_progress", Active: true}}},
	}

	if got, ok := store.ResolveProjectFieldOption(configs, "task", "priority", "same", false); !ok || got.ID != "same" {
		t.Fatalf("resolve active exact option = %+v, %v", got, ok)
	}
	if _, ok := store.ResolveProjectFieldOption(configs, "bug", "priority", "same", false); ok {
		t.Fatal("cross-target inactive option resolved as active")
	}
	if _, ok := store.ResolveProjectFieldOption(configs, "task", "priority", "old", false); ok {
		t.Fatal("inactive option resolved without historical allowance")
	}
	if _, ok := store.ResolveProjectFieldOption(configs, "task", "priority", "old", true); !ok {
		t.Fatal("inactive historical option did not resolve")
	}
	if err := store.ValidateProjectFieldValue(configs, "task", "priority", "old"); !errors.Is(err, store.ErrInvalidState) {
		t.Fatalf("inactive validation error = %v", err)
	}
	if got := store.ProjectFieldStatusSemantic(configs, "task", "custom"); got != "in_progress" {
		t.Fatalf("custom semantic = %q", got)
	}
	if got := store.ProjectFieldStatusSemantic(configs, "task", "missing"); got != "" {
		t.Fatalf("unknown semantic = %q", got)
	}
}

func TestConfiguredValuesMemoryCreateAndUpdate(t *testing.T) {
	subject := store.NewMemoryStore()
	owner := configuredValueUser(t, subject)

	taskPriority := addConfiguredOption(t, subject, owner, "task", "priority", "Configured task priority")
	bugSeverity := addConfiguredOption(t, subject, owner, "bug", "severity", "Configured bug severity")
	taskStatus := domain.TaskStatusInProgress
	bugStatus := domain.BugStatusInProgress

	task, err := subject.CreateTask(store.CreateTaskInput{ProjectID: 1, Title: "configured", Priority: taskPriority}, owner)
	if err != nil {
		t.Fatalf("create task with configured priority: %v", err)
	}
	if task.Priority != taskPriority {
		t.Fatalf("task priority = %q", task.Priority)
	}
	if task, err = subject.UpdateTaskStatus(task.ID, taskStatus, owner); err != nil || task.Status != taskStatus {
		t.Fatalf("update task custom status = %+v, %v", task, err)
	}
	if task.CompletedAt != nil || task.ClosedAt != nil {
		t.Fatalf("in-progress custom task status set terminal timestamps: %+v", task)
	}
	if task, err = subject.UpdateTaskStatus(task.ID, domain.TaskStatusDone, owner); err != nil || task.CompletedAt == nil {
		t.Fatalf("built-in done timestamp = %+v, %v", task.CompletedAt, err)
	}
	if task, err = subject.UpdateTaskStatus(task.ID, taskStatus, owner); err != nil || task.CompletedAt != nil || task.ClosedAt != nil {
		t.Fatalf("reopen task into custom status = %+v, %v", task, err)
	}

	bug, err := subject.CreateBug(store.CreateBugInput{ProjectID: 1, Title: "configured", Severity: bugSeverity}, owner)
	if err != nil {
		t.Fatalf("create bug with configured severity: %v", err)
	}
	if bug.Severity != bugSeverity {
		t.Fatalf("bug severity = %q", bug.Severity)
	}
	if bug, err = subject.UpdateBugStatus(bug.ID, bugStatus, owner); err != nil || bug.Status != bugStatus {
		t.Fatalf("update bug custom status = %+v, %v", bug, err)
	}
	if bug.ClosedAt != nil || bug.VerifiedAt != nil {
		t.Fatalf("in-progress custom bug status set terminal timestamps: %+v", bug)
	}
	for _, status := range []string{domain.BugStatusFixed, domain.BugStatusReadyForTest, domain.BugStatusVerified, domain.BugStatusClosed} {
		if bug, err = subject.UpdateBugStatus(bug.ID, status, owner); err != nil {
			t.Fatalf("advance bug to %s: %v", status, err)
		}
	}
	if bug.ClosedAt == nil || bug.VerifiedAt == nil {
		t.Fatalf("built-in terminal timestamps = %+v", bug)
	}
	if bug, err = subject.UpdateBugStatus(bug.ID, bugStatus, owner); err != nil || bug.ClosedAt != nil || bug.VerifiedAt != nil {
		t.Fatalf("reopen bug into custom status = %+v, %v", bug, err)
	}
}

func TestInactiveValuesMemoryHistoricalRules(t *testing.T) {
	subject := store.NewMemoryStore()
	owner := configuredValueUser(t, subject)
	custom := addConfiguredOption(t, subject, owner, "task", "priority", "Historical")
	task, err := subject.CreateTask(store.CreateTaskInput{ProjectID: 1, Title: "historical", Priority: custom}, owner)
	if err != nil {
		t.Fatal(err)
	}
	deactivateConfiguredOption(t, subject, owner, "task", "priority", custom)

	input := store.UpdateTaskInput{Title: task.Title, Type: task.Type, Priority: custom, AssigneeID: task.AssigneeID}
	if _, err := subject.UpdateTask(task.ID, input, owner); err != nil {
		t.Fatalf("unchanged inactive value rejected: %v", err)
	}
	if _, err := subject.CreateTask(store.CreateTaskInput{ProjectID: 1, Title: "new inactive", Priority: custom}, owner); !errors.Is(err, store.ErrInvalidState) {
		t.Fatalf("create inactive error = %v", err)
	}
	if _, err := subject.UpdateTaskFields(task.ID, store.UpdateTaskFieldsInput{Priority: stringPointer("missing")}, owner); !errors.Is(err, store.ErrInvalidState) {
		t.Fatalf("change unknown error = %v", err)
	}
	stored, _ := subject.TaskByID(task.ID)
	if stored.Priority != custom {
		t.Fatalf("failed update mutated task priority = %q", stored.Priority)
	}
}

func TestInactiveValuesMemoryPlatformsAreComparedAsExactSets(t *testing.T) {
	subject := store.NewMemoryStore()
	owner := configuredValueUser(t, subject)
	historical := addConfiguredOption(t, subject, owner, "bug", "platforms", "Historical platform")
	newInactive := addConfiguredOption(t, subject, owner, "bug", "platforms", "Never selected platform")
	bug, err := subject.CreateBug(store.CreateBugInput{ProjectID: 1, Title: "platform history", Platforms: []string{historical}, Severity: "major", Priority: "P2"}, owner)
	if err != nil {
		t.Fatal(err)
	}
	deactivateConfiguredOption(t, subject, owner, "bug", "platforms", historical)
	deactivateConfiguredOption(t, subject, owner, "bug", "platforms", newInactive)

	base := store.UpdateBugInput{Title: bug.Title, Type: bug.Type, Platforms: []string{" " + historical + " ", historical}, Severity: bug.Severity, Priority: bug.Priority, IsReproducible: bug.IsReproducible}
	updated, err := subject.UpdateBug(bug.ID, base, owner)
	if err != nil || len(updated.Platforms) != 1 || updated.Platforms[0] != historical {
		t.Fatalf("unchanged inactive platform set = %+v, %v", updated.Platforms, err)
	}
	base.Platforms = []string{historical, newInactive}
	if _, err := subject.UpdateBug(bug.ID, base, owner); !errors.Is(err, store.ErrInvalidState) {
		t.Fatalf("adding inactive platform error = %v", err)
	}
	stored, _ := subject.BugByID(bug.ID)
	if len(stored.Platforms) != 1 || stored.Platforms[0] != historical {
		t.Fatalf("failed mixed-platform update mutated bug = %+v", stored.Platforms)
	}
	base.Platforms = nil
	if updated, err := subject.UpdateBug(bug.ID, base, owner); err != nil || len(updated.Platforms) != 0 {
		t.Fatalf("deleting inactive platform = %+v, %v", updated.Platforms, err)
	}
}

func TestConfiguredValuesAreIsolatedByProject(t *testing.T) {
	subject := store.NewMemoryStore()
	owner := configuredValueUser(t, subject)
	custom := addConfiguredOption(t, subject, owner, "task", "priority", "Only project one")
	project, err := subject.CreateProject(store.CreateProjectInput{Name: "Other", Code: "OTHER"}, owner)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := subject.CreateTask(store.CreateTaskInput{ProjectID: project.ID, Title: "isolated", Priority: custom}, owner); !errors.Is(err, store.ErrInvalidState) {
		t.Fatalf("cross-project option error = %v", err)
	}
}

func TestSystemStatusConfigurationCannotAffectBugAssignment(t *testing.T) {
	subject := store.NewMemoryStore()
	owner := configuredValueUser(t, subject)
	bug, err := subject.CreateBug(store.CreateBugInput{ProjectID: 1, Title: "unassigned", Severity: "major", Priority: "P2"}, owner)
	if err != nil {
		t.Fatal(err)
	}
	configs, err := subject.ListProjectFieldConfigurations(1, owner)
	if err != nil {
		t.Fatal(err)
	}
	for _, config := range configs {
		if config.Target != "bug" || config.FieldKey != "status" {
			continue
		}
		for i := range config.Options {
			config.Options[i].Active = false
		}
		_, err = subject.UpdateProjectFieldConfiguration(1, "bug", "status", store.UpdateProjectFieldConfigurationInput{ExpectedVersion: config.Version, Options: config.Options}, owner)
		if !errors.Is(err, store.ErrUnauthorized) {
			t.Fatalf("system status edit: %v", err)
		}
	}
	updated, err := subject.UpdateBugAssignee(bug.ID, owner.ID, owner)
	if err != nil || updated.AssigneeID != owner.ID {
		t.Fatalf("assignment after rejected status edit: %+v %v", updated, err)
	}
}

func configuredValueUser(t *testing.T, subject store.Store) domain.User {
	t.Helper()
	user, ok := subject.Authenticate("alice", "alice123")
	if !ok {
		t.Fatal("authenticate alice")
	}
	return user
}

func addConfiguredOption(t *testing.T, subject *store.MemoryStore, actor domain.User, target, fieldKey, label string) string {
	t.Helper()
	var current domain.ProjectFieldConfiguration
	configs, err := subject.ListProjectFieldConfigurations(1, actor)
	if err != nil {
		t.Fatal(err)
	}
	for _, config := range configs {
		if config.Target == target && config.FieldKey == fieldKey {
			current = config
		}
	}
	current.Options = append(current.Options, domain.ProjectFieldOption{Label: label, Color: "pink", Active: true})
	updated, err := subject.UpdateProjectFieldConfiguration(1, target, fieldKey, store.UpdateProjectFieldConfigurationInput{ExpectedVersion: current.Version, Options: current.Options}, actor)
	if err != nil {
		t.Fatalf("add %s/%s option: %v", target, fieldKey, err)
	}
	return updated.Options[len(updated.Options)-1].ID
}

func deactivateConfiguredOption(t *testing.T, subject *store.MemoryStore, actor domain.User, target, fieldKey, id string) {
	t.Helper()
	configs, err := subject.ListProjectFieldConfigurations(1, actor)
	if err != nil {
		t.Fatal(err)
	}
	for _, config := range configs {
		if config.Target != target || config.FieldKey != fieldKey {
			continue
		}
		options := append([]domain.ProjectFieldOption(nil), config.Options...)
		for i := range options {
			if options[i].ID == id {
				options[i].Active = false
			}
		}
		if _, err := subject.UpdateProjectFieldConfiguration(1, target, fieldKey, store.UpdateProjectFieldConfigurationInput{ExpectedVersion: config.Version, Options: options}, actor); err != nil {
			t.Fatalf("deactivate %s/%s: %v", target, fieldKey, err)
		}
		return
	}
	t.Fatalf("configuration %s/%s not found", target, fieldKey)
}

func stringPointer(value string) *string { return &value }
