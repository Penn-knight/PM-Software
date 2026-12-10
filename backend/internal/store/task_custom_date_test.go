package store

import (
	"errors"
	"testing"
	"time"

	"project-management-system/backend/internal/domain"
)

func TestMemoryTaskCustomDateSettingLifecycleAndRegistryValidation(t *testing.T) {
	store := NewMemoryStore()
	owner, ok := store.Authenticate("alice", "alice123")
	if !ok {
		t.Fatal("authenticate owner")
	}
	for _, input := range []CreateTaskCustomFieldDefinitionInput{
		{ProjectID: 1, FieldID: "deadline", Title: "Deadline", FieldType: "date"},
		{ProjectID: 1, FieldID: "note", Title: "Note", FieldType: "text"},
		{ProjectID: 1, FieldID: "deleted-date", Title: "Deleted", FieldType: "date"},
	} {
		if _, err := store.CreateTaskCustomFieldDefinition(input, owner); err != nil {
			t.Fatalf("create definition %s: %v", input.FieldID, err)
		}
	}
	store.mu.Lock()
	deleted := store.taskCustomFieldDefinitions[taskCustomFieldDefinitionKey(1, "deleted-date")]
	deletedAt := time.Now().UTC()
	deleted.DeletedAt = &deletedAt
	store.taskCustomFieldDefinitions[taskCustomFieldDefinitionKey(1, "deleted-date")] = deleted
	store.mu.Unlock()

	task, err := store.CreateTask(CreateTaskInput{
		ProjectID: 1, Title: "Custom dated task", AssigneeID: owner.ID,
		DateSettings: map[string]CreateDateSettingInput{
			"custom:deadline": {EndAt: "2099-10-09T18:00", Version: 0},
		},
	}, owner)
	if err != nil {
		t.Fatalf("CreateTask custom date: %v", err)
	}
	if got := task.CustomFields["deadline"]; got != "2099-10-09" {
		t.Fatalf("created legacy custom date = %#v", got)
	}
	fallback, persisted, err := store.DateSettingOrLegacy("task", task.ID, "custom:deadline", owner)
	if err != nil || !persisted || fallback.EndAt != "2099-10-09T18:00:00+08:00" || fallback.Version != 1 {
		t.Fatalf("created custom setting = (%+v, %v, %v)", fallback, persisted, err)
	}

	updated, err := store.UpsertDateSetting(domain.DateSettingInput{
		EntityType: "task", EntityID: task.ID, FieldKey: "custom:deadline",
		EndAt: "2099-10-10T20:30", Version: 1,
	}, owner, time.Now())
	if err != nil || updated.Version != 2 {
		t.Fatalf("update custom setting = (%+v, %v)", updated, err)
	}
	task, _ = store.TaskByID(task.ID)
	if got := task.CustomFields["deadline"]; got != "2099-10-10" {
		t.Fatalf("updated legacy custom date = %#v", got)
	}
	if _, err := store.UpsertDateSetting(domain.DateSettingInput{
		EntityType: "task", EntityID: task.ID, FieldKey: "custom:deadline", EndAt: "2099-10-11T18:00", Version: 1,
	}, owner, time.Now()); !errors.Is(err, domain.ErrVersionConflict) {
		t.Fatalf("stale error = %v", err)
	}
	cleared, err := store.UpsertDateSetting(domain.DateSettingInput{
		EntityType: "task", EntityID: task.ID, FieldKey: "custom:deadline", Version: 2,
	}, owner, time.Now())
	if err != nil || cleared.Version != 3 {
		t.Fatalf("clear custom setting = (%+v, %v)", cleared, err)
	}
	task, _ = store.TaskByID(task.ID)
	if _, exists := task.CustomFields["deadline"]; exists {
		t.Fatalf("clear must remove legacy key: %#v", task.CustomFields)
	}

	for _, fieldKey := range []string{"custom:note", "custom:missing", "custom:deleted-date", "custom:Bad"} {
		if _, _, err := store.DateSettingOrLegacy("task", task.ID, fieldKey, owner); !errors.Is(err, domain.ErrInvalidDateSetting) {
			t.Errorf("GET %s error = %v", fieldKey, err)
		}
		if _, err := store.UpsertDateSetting(domain.DateSettingInput{
			EntityType: "task", EntityID: task.ID, FieldKey: fieldKey, EndAt: "2099-10-12T18:00", Version: 0,
		}, owner, time.Now()); !errors.Is(err, domain.ErrInvalidDateSetting) {
			t.Errorf("PUT %s error = %v", fieldKey, err)
		}
	}
}

func TestMemoryCreateTaskRejectsUnknownAndNonDateCustomDateSettingsAtomically(t *testing.T) {
	store := NewMemoryStore()
	owner, _ := store.Authenticate("alice", "alice123")
	if _, err := store.CreateTaskCustomFieldDefinition(CreateTaskCustomFieldDefinitionInput{
		ProjectID: 1, FieldID: "note", Title: "Note", FieldType: "text",
	}, owner); err != nil {
		t.Fatal(err)
	}
	before := len(store.ListTasks(1))
	for _, key := range []string{"custom:note", "custom:unknown"} {
		_, err := store.CreateTask(CreateTaskInput{ProjectID: 1, Title: "must rollback", DateSettings: map[string]CreateDateSettingInput{
			key: {EndAt: "2099-10-12T18:00"},
		}}, owner)
		if !errors.Is(err, domain.ErrInvalidDateSetting) {
			t.Fatalf("CreateTask %s error = %v", key, err)
		}
		if got := len(store.ListTasks(1)); got != before {
			t.Fatalf("CreateTask %s mutated task count to %d", key, got)
		}
	}
}

func TestMemoryCreateTaskRequiresProjectCreatePermissionWithoutSideEffects(t *testing.T) {
	store := NewMemoryStore()
	owner, _ := store.Authenticate("alice", "alice123")
	admin, _ := store.Authenticate("admin", "admin123")
	bob, _ := store.Authenticate("bob", "bob123")
	observer, err := store.CreateUser(CreateUserInput{Username: "observer", DisplayName: "Observer", Email: "observer@example.test", Password: "observer123"})
	if err != nil {
		t.Fatal(err)
	}
	product, err := store.CreateUser(CreateUserInput{Username: "product", DisplayName: "Product", Email: "product@example.test", Password: "product123"})
	if err != nil {
		t.Fatal(err)
	}
	tester, err := store.CreateUser(CreateUserInput{Username: "tester", DisplayName: "Tester", Email: "tester@example.test", Password: "tester123"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.CreateTaskCustomFieldDefinition(CreateTaskCustomFieldDefinitionInput{
		ProjectID: 1, FieldID: "deadline", Title: "Deadline", FieldType: "date",
	}, owner); err != nil {
		t.Fatal(err)
	}
	if _, err := store.AddProjectMember(AddProjectMemberInput{ProjectID: 1, UserID: observer.ID, Role: domain.ProjectRoleObserver}); err != nil {
		t.Fatal(err)
	}
	type mutationSnapshot struct {
		nextTaskID, nextDateSettingID, nextLogID, nextNotificationID, nextTaskFlowLogID int64
		tasks, dateSettings, activityLogs, notifications, taskFollowers, taskFlowLogs   int
	}
	snapshot := func() mutationSnapshot {
		store.mu.RLock()
		defer store.mu.RUnlock()
		return mutationSnapshot{
			nextTaskID: store.nextTaskID, nextDateSettingID: store.nextDateSettingID,
			nextLogID: store.nextLogID, nextNotificationID: store.nextNotificationID,
			nextTaskFlowLogID: store.nextTaskFlowLogID,
			tasks:             len(store.tasks), dateSettings: len(store.dateSettings),
			activityLogs: len(store.activityLogs), notifications: len(store.notifications),
			taskFollowers: len(store.taskFollowers), taskFlowLogs: len(store.taskFlowLogs),
		}
	}
	for _, test := range []struct {
		label string
		actor domain.User
		input CreateTaskInput
	}{
		{label: "non-member ordinary", actor: bob, input: CreateTaskInput{ProjectID: 1, Title: "forbidden ordinary"}},
		{label: "non-member custom", actor: bob, input: CreateTaskInput{ProjectID: 1, Title: "forbidden custom", DateSettings: map[string]CreateDateSettingInput{
			"custom:deadline": {EndAt: "2099-10-12T18:00"},
		}}},
		{label: "observer ordinary", actor: observer, input: CreateTaskInput{ProjectID: 1, Title: "observer forbidden"}},
		{label: "observer custom", actor: observer, input: CreateTaskInput{ProjectID: 1, Title: "observer custom forbidden", DateSettings: map[string]CreateDateSettingInput{
			"custom:deadline": {EndAt: "2099-10-12T18:00"},
		}}},
	} {
		before := snapshot()
		if _, err := store.CreateTask(test.input, test.actor); !errors.Is(err, ErrUnauthorized) {
			t.Fatalf("%s CreateTask error = %v", test.label, err)
		}
		if after := snapshot(); after != before {
			t.Fatalf("%s CreateTask side effects:\nbefore=%+v\nafter=%+v", test.label, before, after)
		}
	}

	nextAllowedID := snapshot().nextTaskID
	ownerTask, err := store.CreateTask(CreateTaskInput{ProjectID: 1, Title: "owner allowed"}, owner)
	if err != nil {
		t.Fatalf("owner CreateTask: %v", err)
	}
	if ownerTask.ID != nextAllowedID {
		t.Fatalf("forbidden creates consumed task IDs: owner ID=%d want %d", ownerTask.ID, nextAllowedID)
	}
	if _, err := store.CreateTask(CreateTaskInput{ProjectID: 1, Title: "admin allowed"}, admin); err != nil {
		t.Fatalf("admin CreateTask: %v", err)
	}
	if _, err := store.AddProjectMember(AddProjectMemberInput{ProjectID: 1, UserID: bob.ID, Role: domain.ProjectRoleDeveloper}); err != nil {
		t.Fatal(err)
	}
	if _, err := store.CreateTask(CreateTaskInput{ProjectID: 1, Title: "member allowed"}, bob); err != nil {
		t.Fatalf("developer member CreateTask: %v", err)
	}
	for _, member := range []struct {
		user domain.User
		role string
	}{
		{user: product, role: domain.ProjectRoleProduct},
		{user: tester, role: domain.ProjectRoleTester},
	} {
		if _, err := store.AddProjectMember(AddProjectMemberInput{ProjectID: 1, UserID: member.user.ID, Role: member.role}); err != nil {
			t.Fatal(err)
		}
		if _, err := store.CreateTask(CreateTaskInput{ProjectID: 1, Title: member.role + " allowed"}, member.user); err != nil {
			t.Fatalf("%s member CreateTask: %v", member.role, err)
		}
	}
}
