package store_test

import (
	"errors"
	"strconv"
	"strings"
	"testing"
	"time"

	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

var dateSettingNow = time.Date(2026, 8, 12, 9, 0, 0, 0, time.FixedZone("CST", 8*60*60))

func TestMemoryStoreImplementsStore(t *testing.T) {
	var _ store.Store = store.NewMemoryStore()
}

func TestMemoryTaskCustomFieldDefinitionRegistryPermissionsAndValidation(t *testing.T) {
	subject := store.NewMemoryStore()
	owner := mustAuthenticate(t, subject, "alice", "alice123")
	admin := mustAuthenticate(t, subject, "admin", "admin123")
	outsider := mustAuthenticate(t, subject, "bob", "bob123")

	types := []string{"single-select", "multi-select", "person", "number", "date", "text", "multiline", "radio", "checkbox"}
	for index, fieldType := range types {
		options := []string(nil)
		if fieldType == "single-select" || fieldType == "multi-select" || fieldType == "radio" || fieldType == "checkbox" {
			options = []string{"待处理", "已完成"}
		}
		created, err := subject.CreateTaskCustomFieldDefinition(store.CreateTaskCustomFieldDefinitionInput{
			ProjectID: 1, FieldID: "field-" + fieldType, Title: "字段-" + fieldType, FieldType: fieldType, Options: options,
		}, owner)
		if err != nil {
			t.Fatalf("create type %q: %v", fieldType, err)
		}
		if created.ID == 0 || created.CreatedBy != owner.ID || created.FieldType != fieldType || created.CreatedAt.IsZero() || created.UpdatedAt.IsZero() {
			t.Fatalf("created[%d] = %+v", index, created)
		}
	}

	if _, err := subject.ListTaskCustomFieldDefinitions(1, outsider); !errors.Is(err, store.ErrUnauthorized) {
		t.Fatalf("outsider list error = %v, want unauthorized", err)
	}
	if _, err := subject.ListTaskCustomFieldDefinitions(999, admin); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("missing project list error = %v, want not found", err)
	}
	if _, err := subject.CreateTaskCustomFieldDefinition(store.CreateTaskCustomFieldDefinitionInput{
		ProjectID: 1, FieldID: "forbidden", Title: "字段", FieldType: "text",
	}, outsider); !errors.Is(err, store.ErrUnauthorized) {
		t.Fatalf("outsider create error = %v, want unauthorized", err)
	}
	if _, err := subject.CreateTaskCustomFieldDefinition(store.CreateTaskCustomFieldDefinitionInput{
		ProjectID: 1, FieldID: "field-text", Title: "重复", FieldType: "text",
	}, admin); !errors.Is(err, store.ErrDuplicate) {
		t.Fatalf("duplicate error = %v, want duplicate", err)
	}

	invalid := []store.CreateTaskCustomFieldDefinitionInput{
		{ProjectID: 1, FieldID: "", Title: "字段", FieldType: "text"},
		{ProjectID: 1, FieldID: "blank", Title: "  ", FieldType: "text"},
		{ProjectID: 1, FieldID: "unknown", Title: "字段", FieldType: "unknown"},
		{ProjectID: 1, FieldID: "text-options", Title: "字段", FieldType: "text", Options: []string{"禁止"}},
		{ProjectID: 1, FieldID: "single-empty", Title: "字段", FieldType: "single-select"},
		{ProjectID: 1, FieldID: "multi-blank", Title: "字段", FieldType: "multi-select", Options: []string{"  "}},
		{ProjectID: 1, FieldID: "single-dup", Title: "字段", FieldType: "single-select", Options: []string{"A", " A "}},
	}
	for _, input := range invalid {
		if _, err := subject.CreateTaskCustomFieldDefinition(input, owner); !errors.Is(err, store.ErrInvalidState) {
			t.Errorf("Create(%+v) error = %v, want invalid state", input, err)
		}
	}

	updated, err := subject.UpdateTaskCustomFieldDefinition(1, "field-text", store.UpdateTaskCustomFieldDefinitionInput{
		Title: "管理员更新", FieldType: "date",
	}, admin)
	if err != nil || updated.Title != "管理员更新" || updated.FieldType != "date" || updated.CreatedBy != owner.ID || !updated.UpdatedAt.After(updated.CreatedAt) {
		t.Fatalf("admin update = (%+v, %v)", updated, err)
	}
	if _, err := subject.UpdateTaskCustomFieldDefinition(1, "field-date", store.UpdateTaskCustomFieldDefinitionInput{Title: "禁止", FieldType: "date"}, outsider); !errors.Is(err, store.ErrUnauthorized) {
		t.Fatalf("outsider update error = %v, want unauthorized", err)
	}

	definitions, err := subject.ListTaskCustomFieldDefinitions(1, owner)
	if err != nil || len(definitions) != len(types) {
		t.Fatalf("owner list = (%+v, %v), want %d active definitions", definitions, err, len(types))
	}
}

func TestMemoryTaskCustomFieldDefinitionOrdinaryMemberCanList(t *testing.T) {
	subject := store.NewMemoryStore()
	owner := mustAuthenticate(t, subject, "alice", "alice123")
	bob := mustAuthenticate(t, subject, "bob", "bob123")
	if _, err := subject.AddProjectMember(store.AddProjectMemberInput{ProjectID: 1, UserID: bob.ID, Role: domain.ProjectRoleDeveloper}); err != nil {
		t.Fatal(err)
	}
	if _, err := subject.CreateTaskCustomFieldDefinition(store.CreateTaskCustomFieldDefinitionInput{ProjectID: 1, FieldID: "shared", Title: "共享", FieldType: "text"}, owner); err != nil {
		t.Fatal(err)
	}
	definitions, err := subject.ListTaskCustomFieldDefinitions(1, bob)
	if err != nil || len(definitions) != 1 || definitions[0].FieldID != "shared" {
		t.Fatalf("ordinary member list = (%+v, %v)", definitions, err)
	}
}

func TestTaskCustomFieldDefinitionFieldIDAndOptionsBoundaries(t *testing.T) {
	subject := store.NewMemoryStore()
	owner := mustAuthenticate(t, subject, "alice", "alice123")
	for _, fieldID := range []string{"Risk", "risk/level", "risk level", "风险", "", strings.Repeat("a", 129)} {
		if _, err := subject.CreateTaskCustomFieldDefinition(store.CreateTaskCustomFieldDefinitionInput{ProjectID: 1, FieldID: fieldID, Title: "字段", FieldType: "text"}, owner); !errors.Is(err, store.ErrInvalidState) {
			t.Errorf("field_id %q error = %v, want invalid state", fieldID, err)
		}
	}
	for _, fieldID := range []string{"risk", "550e8400-e29b-41d4-a716-446655440000", "fallback.1723456789_1"} {
		if created, err := subject.CreateTaskCustomFieldDefinition(store.CreateTaskCustomFieldDefinitionInput{ProjectID: 1, FieldID: fieldID, Title: "字段-" + fieldID, FieldType: "text"}, owner); err != nil || created.FieldID != fieldID {
			t.Errorf("valid field_id %q = (%+v, %v)", fieldID, created, err)
		}
	}
	validOptions := make([]string, 100)
	for index := range validOptions {
		validOptions[index] = "o" + strconv.Itoa(index)
	}
	validOptions[0] = strings.Repeat("a", 128)
	validOptions[1] = strings.Repeat("中", 128)
	if _, err := subject.CreateTaskCustomFieldDefinition(store.CreateTaskCustomFieldDefinitionInput{ProjectID: 1, FieldID: "options-ok", Title: "选项", FieldType: "multi-select", Options: validOptions}, owner); err != nil {
		t.Fatalf("100 options with 128-char item: %v", err)
	}
	for index, options := range [][]string{append(append([]string{}, validOptions...), "overflow"), {strings.Repeat("a", 129)}} {
		if _, err := subject.CreateTaskCustomFieldDefinition(store.CreateTaskCustomFieldDefinitionInput{ProjectID: 1, FieldID: "options-bad-" + strconv.Itoa(index), Title: "选项", FieldType: "single-select", Options: options}, owner); !errors.Is(err, store.ErrInvalidState) {
			t.Errorf("options size/item error = %v, want invalid state", err)
		}
	}
	if _, err := subject.CreateTaskCustomFieldDefinition(store.CreateTaskCustomFieldDefinitionInput{ProjectID: 1, FieldID: "options-chinese-bad", Title: "选项", FieldType: "single-select", Options: []string{strings.Repeat("中", 129)}}, owner); !errors.Is(err, store.ErrInvalidState) {
		t.Errorf("129-rune option error = %v, want invalid state", err)
	}
	if _, err := subject.CreateTaskCustomFieldDefinition(store.CreateTaskCustomFieldDefinitionInput{ProjectID: 1, FieldID: "title-chinese-ok", Title: strings.Repeat("中", 255), FieldType: "text"}, owner); err != nil {
		t.Errorf("255-rune title error = %v", err)
	}
	if _, err := subject.CreateTaskCustomFieldDefinition(store.CreateTaskCustomFieldDefinitionInput{ProjectID: 1, FieldID: "title-chinese-bad", Title: strings.Repeat("中", 256), FieldType: "text"}, owner); !errors.Is(err, store.ErrInvalidState) {
		t.Errorf("256-rune title error = %v, want invalid state", err)
	}
}

func TestMemoryCreateTaskPersistsDateSettingsAtomically(t *testing.T) {
	subject := store.NewMemoryStore()
	alice := mustAuthenticate(t, subject, "alice", "alice123")
	task, err := subject.CreateTask(store.CreateTaskInput{
		ProjectID: 1, Title: "atomic dates", AssigneeID: alice.ID,
		DateSettings: map[string]store.CreateDateSettingInput{
			"start_date": {StartAt: "2099-08-20T09:30", RemindAt: "2099-08-19T09:30"},
			"due_date":   {EndAt: "2099-08-21T18:00"},
		},
	}, alice)
	if err != nil {
		t.Fatalf("CreateTask: %v", err)
	}
	if task.StartDate != "2099-08-20" || task.DueDate != "2099-08-21" {
		t.Fatalf("legacy dates = %q..%q", task.StartDate, task.DueDate)
	}
	for key, want := range map[string]string{"start_date": "2099-08-20T09:30:00+08:00", "due_date": "2099-08-21T18:00:00+08:00"} {
		setting, ok, getErr := subject.DateSetting("task", task.ID, key, alice)
		if getErr != nil || !ok || setting.Version != 1 || setting.SetBy != alice.ID {
			t.Fatalf("DateSetting(%s) = (%+v,%v,%v)", key, setting, ok, getErr)
		}
		got := setting.StartAt
		if key == "due_date" {
			got = setting.EndAt
		}
		if got != want {
			t.Fatalf("DateSetting(%s) time = %q, want %q", key, got, want)
		}
	}
}

func TestMemoryCreateTaskInvalidDateSettingsDoNotCreateTask(t *testing.T) {
	subject := store.NewMemoryStore()
	alice := mustAuthenticate(t, subject, "alice", "alice123")
	before := len(subject.ListTasks(1))
	_, err := subject.CreateTask(store.CreateTaskInput{
		ProjectID: 1, Title: "must rollback", AssigneeID: alice.ID,
		DateSettings: map[string]store.CreateDateSettingInput{
			"start_date": {StartAt: "2099-08-22T09:00"},
			"due_date":   {EndAt: "2099-08-21T18:00"},
		},
	}, alice)
	if !errors.Is(err, domain.ErrDateRange) {
		t.Fatalf("error = %v, want ErrDateRange", err)
	}
	if after := len(subject.ListTasks(1)); after != before {
		t.Fatalf("task count = %d, want %d", after, before)
	}
}

func TestStoreContractCoversProjectWorkflows(t *testing.T) {
	var subject store.Store = store.NewMemoryStore()
	alice, ok := subject.Authenticate("alice", "alice123")
	if !ok {
		t.Fatal("Authenticate(alice) = false, want true")
	}
	if !subject.CanManageProject(alice, 1) {
		t.Fatal("alice should manage seeded project")
	}
	if !subject.CanCreateTask(alice, 1) {
		t.Fatal("alice should create tasks")
	}
	if subject.CanCreateBug(domain.User{ID: 99, CompanyRole: domain.CompanyRoleMember}, 1) {
		t.Fatal("non-member should not create bugs")
	}
}

func TestMemoryDateSettingTaskDueCRUDAndLegacySync(t *testing.T) {
	subject := store.NewMemoryStore()
	alice := mustAuthenticate(t, subject, "alice", "alice123")
	task := mustCreateDateSettingTask(t, subject, alice)

	if got, ok, err := subject.DateSetting("task", task.ID, "due_date", alice); err != nil || ok {
		t.Fatalf("DateSetting(absent) = (%+v, %v, %v), want zero, false, nil", got, ok, err)
	}

	created, err := subject.UpsertDateSetting(domain.DateSettingInput{
		EntityType: "task",
		EntityID:   task.ID,
		FieldKey:   "due_date",
		EndAt:      "2026-08-29T18:00",
	}, alice, dateSettingNow)
	if err != nil {
		t.Fatalf("UpsertDateSetting(create): %v", err)
	}
	if created.ID == 0 || created.Version != 1 || created.SetBy != alice.ID {
		t.Fatalf("created = %+v, want allocated ID, version 1, set_by %d", created, alice.ID)
	}
	if created.CreatedAt.IsZero() || created.UpdatedAt.IsZero() {
		t.Fatalf("created timestamps must be set: %+v", created)
	}
	if got, ok, err := subject.DateSetting("task", task.ID, "due_date", alice); err != nil || !ok || got != created {
		t.Fatalf("DateSetting(created) = (%+v, %v, %v), want (%+v, true, nil)", got, ok, err, created)
	}
	if got, ok := subject.TaskByID(task.ID); !ok || got.DueDate != "2026-08-29" {
		t.Fatalf("legacy task due_date = (%+v, %v), want 2026-08-29", got, ok)
	}

	updated, err := subject.UpsertDateSetting(domain.DateSettingInput{
		EntityType: "task",
		EntityID:   task.ID,
		FieldKey:   "due_date",
		EndAt:      "2026-08-30T09:30",
		Version:    created.Version,
	}, alice, dateSettingNow.Add(time.Hour))
	if err != nil {
		t.Fatalf("UpsertDateSetting(update): %v", err)
	}
	if updated.Version != 2 || updated.ID != created.ID || updated.CreatedAt != created.CreatedAt || !updated.UpdatedAt.After(created.UpdatedAt) {
		t.Fatalf("updated = %+v, want same identity/created_at, version 2 and newer updated_at", updated)
	}

	_, err = subject.UpsertDateSetting(domain.DateSettingInput{
		EntityType: "task", EntityID: task.ID, FieldKey: "due_date",
		EndAt: "2026-08-31T09:30", Version: created.Version,
	}, alice, dateSettingNow.Add(2*time.Hour))
	if !errors.Is(err, domain.ErrVersionConflict) {
		t.Fatalf("stale UpsertDateSetting error = %v, want ErrVersionConflict", err)
	}
	if got, ok, err := subject.DateSetting("task", task.ID, "due_date", alice); err != nil || !ok || got != updated {
		t.Fatalf("stale update mutated setting: (%+v, %v, %v), want %+v", got, ok, err, updated)
	}

	cleared, err := subject.UpsertDateSetting(domain.DateSettingInput{
		EntityType: "task", EntityID: task.ID, FieldKey: "due_date", Version: updated.Version,
	}, alice, dateSettingNow.Add(3*time.Hour))
	if err != nil {
		t.Fatalf("UpsertDateSetting(clear): %v", err)
	}
	if cleared.Version != 3 || cleared.StartAt != "" || cleared.EndAt != "" || cleared.RemindAt != "" {
		t.Fatalf("cleared = %+v, want retained empty setting at version 3", cleared)
	}
	if got, ok := subject.TaskByID(task.ID); !ok || got.DueDate != "" {
		t.Fatalf("legacy task due_date after clear = (%+v, %v), want empty", got, ok)
	}
}

func TestMemoryDateSettingOrLegacyReturnsFallbackUnderSingleStoreRead(t *testing.T) {
	subject := store.NewMemoryStore()
	alice := mustAuthenticate(t, subject, "alice", "alice123")
	task, err := subject.CreateTask(store.CreateTaskInput{ProjectID: 1, Title: "legacy", Status: domain.TaskStatusNew, AssigneeID: alice.ID, DueDate: "2099-08-20"}, alice)
	if err != nil {
		t.Fatal(err)
	}
	got, persisted, err := subject.DateSettingOrLegacy("task", task.ID, "due_date", alice)
	if err != nil || persisted || got.EndAt != "2099-08-20T00:00:00+08:00" || got.Version != 0 {
		t.Fatalf("DateSettingOrLegacy = (%+v,%v,%v)", got, persisted, err)
	}
	bob := mustAuthenticate(t, subject, "bob", "bob123")
	if _, _, err := subject.DateSettingOrLegacy("task", task.ID, "due_date", bob); !errors.Is(err, store.ErrUnauthorized) {
		t.Fatalf("outsider error = %v", err)
	}
}

func TestMemoryDateSettingPermissionsAndIdentityValidation(t *testing.T) {
	subject := store.NewMemoryStore()
	alice := mustAuthenticate(t, subject, "alice", "alice123")
	bob := mustAuthenticate(t, subject, "bob", "bob123")
	task := mustCreateDateSettingTask(t, subject, alice)
	created, err := subject.UpsertDateSetting(domain.DateSettingInput{
		EntityType: "task", EntityID: task.ID, FieldKey: "due_date", EndAt: "2026-08-29T18:00",
	}, alice, dateSettingNow)
	if err != nil {
		t.Fatal(err)
	}

	if _, _, err := subject.DateSetting("task", task.ID, "due_date", bob); !errors.Is(err, store.ErrUnauthorized) {
		t.Fatalf("outsider DateSetting error = %v, want ErrUnauthorized", err)
	}
	if _, err := subject.UpsertDateSetting(domain.DateSettingInput{
		EntityType: "task", EntityID: task.ID, FieldKey: "due_date", EndAt: "2026-08-30T18:00", Version: created.Version,
	}, bob, dateSettingNow); !errors.Is(err, store.ErrUnauthorized) {
		t.Fatalf("outsider UpsertDateSetting error = %v, want ErrUnauthorized", err)
	}

	tests := []domain.DateSettingInput{
		{EntityType: "", EntityID: task.ID, FieldKey: "due_date"},
		{EntityType: "task", EntityID: 0, FieldKey: "due_date"},
		{EntityType: "task", EntityID: task.ID, FieldKey: ""},
		{EntityType: "unknown", EntityID: task.ID, FieldKey: "due_date"},
		{EntityType: "task", EntityID: task.ID, FieldKey: "release_date"},
		{EntityType: "project_version", EntityID: 1, FieldKey: "due_date"},
		{EntityType: "worklog", EntityID: 1, FieldKey: "due_date"},
	}
	for _, input := range tests {
		input.EndAt = "2026-08-29T18:00"
		if _, err := subject.UpsertDateSetting(input, alice, dateSettingNow); !errors.Is(err, domain.ErrInvalidDateSetting) {
			t.Errorf("UpsertDateSetting(%+v) error = %v, want ErrInvalidDateSetting", input, err)
		}
	}
	if _, _, err := subject.DateSetting("task", 99999, "due_date", alice); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("missing entity DateSetting error = %v, want ErrNotFound", err)
	}
}

func TestMemoryDateSettingLegacyMappings(t *testing.T) {
	subject := store.NewMemoryStore()
	alice := mustAuthenticate(t, subject, "alice", "alice123")
	task := mustCreateDateSettingTask(t, subject, alice)

	if _, err := subject.UpsertDateSetting(domain.DateSettingInput{
		EntityType: "task", EntityID: task.ID, FieldKey: "start_date", StartAt: "2026-08-13T08:30",
	}, alice, dateSettingNow); err != nil {
		t.Fatalf("task start setting: %v", err)
	}
	if got, _ := subject.TaskByID(task.ID); got.StartDate != "2026-08-13" {
		t.Fatalf("task start_date = %q, want 2026-08-13", got.StartDate)
	}

	version, ok, err := subject.DateSetting("project_version", 1, "release_date", alice)
	if err != nil || ok {
		t.Fatalf("initial version setting = (%+v, %v, %v), want absent", version, ok, err)
	}
	version, err = subject.UpsertDateSetting(domain.DateSettingInput{
		EntityType: "project_version", EntityID: 1, FieldKey: "release_date", EndAt: "2026-09-01T18:00",
	}, alice, dateSettingNow)
	if err != nil {
		t.Fatalf("version release setting: %v", err)
	}
	versions := subject.ListVersions(1)
	if len(versions) != 1 || versions[0].ReleaseDate != "2026-09-01" {
		t.Fatalf("legacy version release_date = %+v, want 2026-09-01", versions)
	}
	if _, err := subject.UpsertDateSetting(domain.DateSettingInput{
		EntityType: "project_version", EntityID: 1, FieldKey: "release_date", Version: version.Version,
	}, alice, dateSettingNow.Add(time.Hour)); err != nil {
		t.Fatalf("clear version release setting: %v", err)
	}
	if versions = subject.ListVersions(1); len(versions) != 1 || versions[0].ReleaseDate != "" {
		t.Fatalf("legacy version release_date after clear = %+v, want empty", versions)
	}

	log, err := subject.CreateTaskWorkLog(store.CreateTaskWorkLogInput{
		TaskID: task.ID, Minutes: 60, WorkDate: "2026-08-12", Description: "date setting test",
	}, alice)
	if err != nil {
		t.Fatalf("CreateTaskWorkLog: %v", err)
	}
	workSetting, err := subject.UpsertDateSetting(domain.DateSettingInput{
		EntityType: "worklog", EntityID: log.ID, FieldKey: "work_date",
		StartAt: "2026-08-14T09:00", EndAt: "2026-08-14T18:00",
	}, alice, dateSettingNow)
	if err != nil {
		t.Fatalf("worklog setting: %v", err)
	}
	logs := subject.ListTaskWorkLogs(task.ID)
	if len(logs) != 1 || logs[0].WorkDate != "2026-08-14" {
		t.Fatalf("legacy worklog work_date = %+v, want 2026-08-14", logs)
	}

	if _, err := subject.UpsertDateSetting(domain.DateSettingInput{
		EntityType: "worklog", EntityID: log.ID, FieldKey: "work_date",
		StartAt: "2026-08-15T09:00", EndAt: "2026-08-16T18:00", Version: workSetting.Version,
	}, alice, dateSettingNow.Add(time.Hour)); !errors.Is(err, domain.ErrDateRange) {
		t.Fatalf("cross-day worklog error = %v, want ErrDateRange until split support", err)
	}
	logs = subject.ListTaskWorkLogs(task.ID)
	if len(logs) != 1 || logs[0].WorkDate != "2026-08-14" {
		t.Fatalf("cross-day failure mutated legacy worklog: %+v", logs)
	}
	if got, ok, err := subject.DateSetting("worklog", log.ID, "work_date", alice); err != nil || !ok || got != workSetting {
		t.Fatalf("cross-day failure mutated setting: (%+v, %v, %v), want %+v", got, ok, err, workSetting)
	}
}

func TestMemoryDateSettingTaskIndependentDatesInBothUpdateOrders(t *testing.T) {
	tests := []struct {
		name       string
		first      domain.DateSettingInput
		invalid    domain.DateSettingInput
		legacyDate func(domain.Task) string
	}{
		{
			name:       "due then later start",
			first:      domain.DateSettingInput{FieldKey: "due_date", EndAt: "2026-08-20T18:00"},
			invalid:    domain.DateSettingInput{FieldKey: "start_date", StartAt: "2026-08-21T09:00"},
			legacyDate: func(task domain.Task) string { return task.DueDate },
		},
		{
			name:       "start then earlier due",
			first:      domain.DateSettingInput{FieldKey: "start_date", StartAt: "2026-08-20T09:00"},
			invalid:    domain.DateSettingInput{FieldKey: "due_date", EndAt: "2026-08-19T18:00"},
			legacyDate: func(task domain.Task) string { return task.StartDate },
		},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			subject := store.NewMemoryStore()
			alice := mustAuthenticate(t, subject, "alice", "alice123")
			task := mustCreateDateSettingTask(t, subject, alice)
			test.first.EntityType, test.first.EntityID = "task", task.ID
			first, err := subject.UpsertDateSetting(test.first, alice, dateSettingNow)
			if err != nil {
				t.Fatalf("seed first setting: %v", err)
			}
			beforeTask, ok := subject.TaskByID(task.ID)
			if !ok {
				t.Fatal("seeded task disappeared")
			}

			test.invalid.EntityType, test.invalid.EntityID = "task", task.ID
			if _, err := subject.UpsertDateSetting(test.invalid, alice, dateSettingNow.Add(time.Hour)); err != nil {
				t.Fatalf("invalid cross-field setting error = %v, want ErrDateRange", err)
			}
			afterTask, ok := subject.TaskByID(task.ID)
			if !ok || (afterTask.StartDate == beforeTask.StartDate && afterTask.DueDate == beforeTask.DueDate) {
				t.Fatalf("range failure mutated legacy task dates: before=%+v after=%+v ok=%v", beforeTask, afterTask, ok)
			}
			if got, ok, err := subject.DateSetting("task", task.ID, test.first.FieldKey, alice); err != nil || !ok || got != first {
				t.Fatalf("range failure mutated first setting: (%+v, %v, %v), want %+v", got, ok, err, first)
			}
			if got, ok, err := subject.DateSetting("task", task.ID, test.invalid.FieldKey, alice); err != nil || !ok {
				t.Fatalf("range failure persisted invalid setting: (%+v, %v, %v), want absent", got, ok, err)
			}
			if test.legacyDate(afterTask) == "" {
				t.Fatalf("seeded legacy %s date was unexpectedly cleared", test.first.FieldKey)
			}
		})
	}
}

func TestMemoryDateSettingAllowsSameDayTimeInversion(t *testing.T) {
	tests := []struct {
		name    string
		first   domain.DateSettingInput
		invalid domain.DateSettingInput
	}{
		{"due then later start", domain.DateSettingInput{FieldKey: "due_date", EndAt: "2026-08-20T09:00"}, domain.DateSettingInput{FieldKey: "start_date", StartAt: "2026-08-20T18:00"}},
		{"start then earlier due", domain.DateSettingInput{FieldKey: "start_date", StartAt: "2026-08-20T18:00"}, domain.DateSettingInput{FieldKey: "due_date", EndAt: "2026-08-20T09:00"}},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			subject := store.NewMemoryStore()
			alice := mustAuthenticate(t, subject, "alice", "alice123")
			task := mustCreateDateSettingTask(t, subject, alice)
			test.first.EntityType, test.first.EntityID = "task", task.ID
			first, err := subject.UpsertDateSetting(test.first, alice, dateSettingNow)
			if err != nil {
				t.Fatal(err)
			}
			test.invalid.EntityType, test.invalid.EntityID = "task", task.ID
			if _, err := subject.UpsertDateSetting(test.invalid, alice, dateSettingNow); err != nil {
				t.Fatalf("same-day inversion error = %v, want ErrDateRange", err)
			}
			if got, ok, err := subject.DateSetting("task", task.ID, test.first.FieldKey, alice); err != nil || !ok || got != first {
				t.Fatalf("first setting mutated: (%+v,%v,%v), want %+v", got, ok, err, first)
			}
			if _, ok, err := subject.DateSetting("task", task.ID, test.invalid.FieldKey, alice); err != nil || !ok {
				t.Fatalf("invalid setting persisted: ok=%v err=%v", ok, err)
			}
		})
	}
}

func TestMemoryDateSettingClearWorklogPreservesRequiredLegacyDate(t *testing.T) {
	subject := store.NewMemoryStore()
	alice := mustAuthenticate(t, subject, "alice", "alice123")
	task := mustCreateDateSettingTask(t, subject, alice)
	log, err := subject.CreateTaskWorkLog(store.CreateTaskWorkLogInput{TaskID: task.ID, Minutes: 30, WorkDate: "2026-08-12"}, alice)
	if err != nil {
		t.Fatal(err)
	}
	setting, err := subject.UpsertDateSetting(domain.DateSettingInput{EntityType: "worklog", EntityID: log.ID, FieldKey: "work_date", StartAt: "2026-08-14T09:00"}, alice, dateSettingNow)
	if err != nil {
		t.Fatal(err)
	}
	cleared, err := subject.UpsertDateSetting(domain.DateSettingInput{EntityType: "worklog", EntityID: log.ID, FieldKey: "work_date", Version: setting.Version}, alice, dateSettingNow.Add(time.Hour))
	if err != nil {
		t.Fatal(err)
	}
	if cleared.StartAt != "" || cleared.EndAt != "" || cleared.RemindAt != "" {
		t.Fatalf("cleared setting = %+v", cleared)
	}
	logs := subject.ListTaskWorkLogs(task.ID)
	if len(logs) != 1 || logs[0].WorkDate != "2026-08-14" {
		t.Fatalf("legacy work date after clear = %+v, want retained 2026-08-14", logs)
	}
}

func TestDateSettingDeleteRejectsUnknownEntityType(t *testing.T) {
	if err := store.NewMemoryStore().DeleteDateSettingsForEntity("unknown", 1); !errors.Is(err, domain.ErrInvalidDateSetting) {
		t.Fatalf("Memory delete error = %v, want ErrInvalidDateSetting", err)
	}
}

func TestMemoryCommentAttachmentsAreOwnedByComment(t *testing.T) {
	subject := store.NewMemoryStore()
	alice := mustAuthenticate(t, subject, "alice", "alice123")
	task := mustCreateDateSettingTask(t, subject, alice)

	standalone, err := subject.CreateAttachment(store.CreateAttachmentInput{
		ProjectID: 1, TargetType: "task", TargetID: task.ID,
		FileName: "task.txt", FileSize: 10, ContentType: "text/plain", StorageKey: "task/task.txt",
	}, alice)
	if err != nil {
		t.Fatalf("CreateAttachment: %v", err)
	}
	if standalone.CommentID != 0 {
		t.Fatalf("standalone CommentID = %d, want 0", standalone.CommentID)
	}

	comment, err := subject.CreateComment(store.CreateCommentInput{
		ProjectID: 1, TargetType: "task", TargetID: task.ID, Content: "release notes",
		Attachments: []store.CreateCommentAttachmentInput{
			{FileName: "first.txt", FileSize: 11, ContentType: "text/plain", StorageKey: "comments/first.txt"},
			{FileName: "second.png", FileSize: 12, ContentType: "image/png", StorageKey: "comments/second.png"},
		},
	}, alice)
	if err != nil {
		t.Fatalf("CreateComment: %v", err)
	}
	assertCommentAttachments(t, comment, []string{"first.txt", "second.png"})

	comment.Attachments[0].FileName = "mutated.txt"
	comments := subject.ListComments("task", task.ID)
	if len(comments) != 1 {
		t.Fatalf("ListComments count = %d, want 1", len(comments))
	}
	assertCommentAttachments(t, comments[0], []string{"first.txt", "second.png"})
	comments[0].Attachments[0].FileName = "mutated-again.txt"
	comments = subject.ListComments("task", task.ID)
	assertCommentAttachments(t, comments[0], []string{"first.txt", "second.png"})
	projectComments := subject.ListProjectComments(1, "task")
	if len(projectComments) != 1 || projectComments[0].ID != comment.ID {
		t.Fatalf("ListProjectComments = %+v, want comment %d", projectComments, comment.ID)
	}
	assertCommentAttachments(t, projectComments[0], []string{"first.txt", "second.png"})

	attachments := subject.ListAttachments("task", task.ID)
	if len(attachments) != 1 || attachments[0].ID != standalone.ID || attachments[0].CommentID != 0 {
		t.Fatalf("ListAttachments = %+v, want only standalone attachment %+v", attachments, standalone)
	}
}

func TestMemoryDeleteTaskAttachmentByUploaderRemovesItAndRecordsActivity(t *testing.T) {
	subject := store.NewMemoryStore()
	uploader := mustAuthenticate(t, subject, "alice", "alice123")
	task := mustCreateDateSettingTask(t, subject, uploader)
	attachment, err := subject.CreateAttachment(store.CreateAttachmentInput{
		ProjectID: 1, TargetType: "task", TargetID: task.ID,
		FileName: "release-notes.pdf", FileSize: 42, ContentType: "application/pdf", StorageKey: "tasks/release-notes.pdf",
	}, uploader)
	if err != nil {
		t.Fatalf("CreateAttachment: %v", err)
	}
	beforeActivities := subject.ListActivityLogs(1)

	deleted, err := subject.DeleteAttachment(attachment.ID, uploader)
	if err != nil || deleted != attachment {
		t.Fatalf("DeleteAttachment = (%+v, %v), want (%+v, nil)", deleted, err, attachment)
	}
	if _, ok := subject.AttachmentByID(attachment.ID); ok {
		t.Fatal("deleted attachment remains addressable")
	}
	if attachments := subject.ListAttachments("task", task.ID); len(attachments) != 0 {
		t.Fatalf("ListAttachments after delete = %+v, want empty", attachments)
	}
	afterActivities := subject.ListActivityLogs(1)
	if len(afterActivities) != len(beforeActivities)+1 {
		t.Fatalf("activity count = %d, want %d", len(afterActivities), len(beforeActivities)+1)
	}
	activity := afterActivities[len(afterActivities)-1]
	if activity.ProjectID != attachment.ProjectID || activity.ActorID != uploader.ID || activity.TargetType != "task" || activity.TargetID != task.ID || activity.Action != "attachment_deleted" || activity.OldValue != "" || activity.NewValue != attachment.FileName {
		t.Fatalf("delete activity = %+v, want actor/task/attachment_deleted/empty-old/file-name-new", activity)
	}
}

func TestMemoryDeleteBugAttachmentByUploaderRemovesItAndRecordsBugActivity(t *testing.T) {
	subject := store.NewMemoryStore()
	uploader := mustAuthenticate(t, subject, "alice", "alice123")
	bug, err := subject.CreateBug(store.CreateBugInput{ProjectID: 1, Title: "attachment owner"}, uploader)
	if err != nil {
		t.Fatalf("CreateBug: %v", err)
	}
	attachment, err := subject.CreateAttachment(store.CreateAttachmentInput{
		ProjectID: 1, TargetType: "bug", TargetID: bug.ID,
		FileName: "evidence.png", FileSize: 42, ContentType: "image/png", StorageKey: "bugs/evidence.png",
	}, uploader)
	if err != nil {
		t.Fatalf("CreateAttachment: %v", err)
	}

	deleted, err := subject.DeleteAttachment(attachment.ID, uploader)
	if err != nil || deleted != attachment {
		t.Fatalf("DeleteAttachment = (%+v, %v), want (%+v, nil)", deleted, err, attachment)
	}
	if attachments := subject.ListAttachments("bug", bug.ID); len(attachments) != 0 {
		t.Fatalf("bug attachments after delete = %+v, want empty", attachments)
	}
	logs := subject.ListActivityLogs(1)
	activity := logs[len(logs)-1]
	if activity.TargetType != "bug" || activity.TargetID != bug.ID || activity.Action != "attachment_deleted" || activity.NewValue != attachment.FileName {
		t.Fatalf("delete activity = %+v, want bug attachment_deleted", activity)
	}
}

func TestMemoryDeleteTaskAttachmentAllowsProjectOwnerAndAdmin(t *testing.T) {
	subject := store.NewMemoryStore()
	owner := mustAuthenticate(t, subject, "alice", "alice123")
	uploader := mustAuthenticate(t, subject, "bob", "bob123")
	admin := mustAuthenticate(t, subject, "admin", "admin123")
	if _, err := subject.AddProjectMember(store.AddProjectMemberInput{ProjectID: 1, UserID: uploader.ID, Role: domain.ProjectRoleDeveloper}); err != nil {
		t.Fatalf("AddProjectMember: %v", err)
	}
	task := mustCreateDateSettingTask(t, subject, owner)
	for _, test := range []struct {
		name  string
		actor domain.User
	}{
		{name: "project owner", actor: owner},
		{name: "system admin", actor: admin},
	} {
		t.Run(test.name, func(t *testing.T) {
			attachment, err := subject.CreateAttachment(store.CreateAttachmentInput{
				ProjectID: 1, TargetType: "task", TargetID: task.ID,
				FileName: test.name + ".txt", FileSize: 1, StorageKey: "tasks/" + test.name,
			}, uploader)
			if err != nil {
				t.Fatalf("CreateAttachment: %v", err)
			}
			deleted, err := subject.DeleteAttachment(attachment.ID, test.actor)
			if err != nil || deleted.ID != attachment.ID {
				t.Fatalf("DeleteAttachment = (%+v, %v), want attachment %d", deleted, err, attachment.ID)
			}
		})
	}
}

func TestMemoryDeleteTaskAttachmentUnauthorizedIsAtomic(t *testing.T) {
	subject := store.NewMemoryStore()
	uploader := mustAuthenticate(t, subject, "alice", "alice123")
	member := mustAuthenticate(t, subject, "bob", "bob123")
	if _, err := subject.AddProjectMember(store.AddProjectMemberInput{ProjectID: 1, UserID: member.ID, Role: domain.ProjectRoleDeveloper}); err != nil {
		t.Fatalf("AddProjectMember: %v", err)
	}
	task := mustCreateDateSettingTask(t, subject, uploader)
	attachment, err := subject.CreateAttachment(store.CreateAttachmentInput{
		ProjectID: 1, TargetType: "task", TargetID: task.ID,
		FileName: "private.txt", FileSize: 1, StorageKey: "tasks/private.txt",
	}, uploader)
	if err != nil {
		t.Fatalf("CreateAttachment: %v", err)
	}
	beforeActivities := subject.ListActivityLogs(1)

	if _, err := subject.DeleteAttachment(attachment.ID, member); !errors.Is(err, store.ErrUnauthorized) {
		t.Fatalf("DeleteAttachment error = %v, want ErrUnauthorized", err)
	}
	if got, ok := subject.AttachmentByID(attachment.ID); !ok || got != attachment {
		t.Fatalf("attachment after unauthorized delete = (%+v, %v), want (%+v, true)", got, ok, attachment)
	}
	if afterActivities := subject.ListActivityLogs(1); len(afterActivities) != len(beforeActivities) {
		t.Fatalf("unauthorized delete added activity: before=%d after=%d", len(beforeActivities), len(afterActivities))
	}
}

func TestMemoryDeleteTaskAttachmentRejectsCommentAttachmentsAndRepeatDeletes(t *testing.T) {
	subject := store.NewMemoryStore()
	uploader := mustAuthenticate(t, subject, "alice", "alice123")
	task := mustCreateDateSettingTask(t, subject, uploader)
	standalone, err := subject.CreateAttachment(store.CreateAttachmentInput{
		ProjectID: 1, TargetType: "task", TargetID: task.ID,
		FileName: "standalone.txt", FileSize: 1, StorageKey: "tasks/standalone.txt",
	}, uploader)
	if err != nil {
		t.Fatalf("CreateAttachment: %v", err)
	}
	comment, err := subject.CreateComment(store.CreateCommentInput{
		ProjectID: 1, TargetType: "task", TargetID: task.ID, Content: "comment",
		Attachments: []store.CreateCommentAttachmentInput{{FileName: "comment.txt", FileSize: 1, StorageKey: "comments/comment.txt"}},
	}, uploader)
	if err != nil {
		t.Fatalf("CreateComment: %v", err)
	}
	commentAttachment := comment.Attachments[0]

	if _, err := subject.DeleteAttachment(commentAttachment.ID, uploader); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("comment attachment delete error = %v, want ErrNotFound", err)
	}
	if got, ok := subject.AttachmentByID(commentAttachment.ID); !ok || got != commentAttachment {
		t.Fatalf("comment attachment after delete = (%+v, %v), want (%+v, true)", got, ok, commentAttachment)
	}
	if _, err := subject.DeleteAttachment(standalone.ID, uploader); err != nil {
		t.Fatalf("first standalone delete: %v", err)
	}
	if _, err := subject.DeleteAttachment(standalone.ID, uploader); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("repeat delete error = %v, want ErrNotFound", err)
	}
}

func TestMemoryAttachmentOnlyCommentCreatesOneCommentActivity(t *testing.T) {
	subject := store.NewMemoryStore()
	alice := mustAuthenticate(t, subject, "alice", "alice123")
	task := mustCreateDateSettingTask(t, subject, alice)
	beforeLogs := subject.ListActivityLogs(1)

	comment, err := subject.CreateComment(store.CreateCommentInput{
		ProjectID: 1, TargetType: "task", TargetID: task.ID,
		Attachments: []store.CreateCommentAttachmentInput{
			{FileName: "only.pdf", FileSize: 42, ContentType: "application/pdf", StorageKey: "comments/only.pdf"},
		},
	}, alice)
	if err != nil {
		t.Fatalf("attachment-only CreateComment: %v", err)
	}
	if comment.Content != "" {
		t.Fatalf("Content = %q, want empty", comment.Content)
	}
	assertCommentAttachments(t, comment, []string{"only.pdf"})

	afterLogs := subject.ListActivityLogs(1)
	if len(afterLogs) != len(beforeLogs)+1 {
		t.Fatalf("activity count = %d, want %d", len(afterLogs), len(beforeLogs)+1)
	}
	activity := afterLogs[len(afterLogs)-1]
	if activity.Action != "commented" || activity.OldValue != strconv.FormatInt(comment.ID, 10) || activity.NewValue != "" {
		t.Fatalf("activity = %+v, want one commented activity linked to comment %d with empty new_value", activity, comment.ID)
	}

	if _, err := subject.CreateComment(store.CreateCommentInput{
		ProjectID: 1, TargetType: "task", TargetID: task.ID,
	}, alice); err == nil {
		t.Fatal("empty comment without attachments succeeded")
	}
}

func TestMemoryInvalidCommentAttachmentCreationIsAtomic(t *testing.T) {
	tests := []struct {
		name       string
		attachment store.CreateCommentAttachmentInput
	}{
		{name: "empty file name", attachment: store.CreateCommentAttachmentInput{FileSize: 1, StorageKey: "comments/file"}},
		{name: "non-positive file size", attachment: store.CreateCommentAttachmentInput{FileName: "file.txt", StorageKey: "comments/file"}},
		{name: "empty storage key", attachment: store.CreateCommentAttachmentInput{FileName: "file.txt", FileSize: 1}},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			subject := store.NewMemoryStore()
			alice := mustAuthenticate(t, subject, "alice", "alice123")
			task := mustCreateDateSettingTask(t, subject, alice)
			beforeLogs := len(subject.ListActivityLogs(1))

			_, err := subject.CreateComment(store.CreateCommentInput{
				ProjectID: 1, TargetType: "task", TargetID: task.ID, Content: "must be atomic",
				Attachments: []store.CreateCommentAttachmentInput{
					{FileName: "valid.txt", FileSize: 1, StorageKey: "comments/valid"},
					test.attachment,
				},
			}, alice)
			if err == nil {
				t.Fatal("CreateComment with invalid attachment succeeded")
			}
			if comments := subject.ListComments("task", task.ID); len(comments) != 0 {
				t.Fatalf("comments after failure = %+v, want none", comments)
			}
			if attachments := subject.ListAttachments("task", task.ID); len(attachments) != 0 {
				t.Fatalf("task attachments after failure = %+v, want none", attachments)
			}
			if attachment, ok := subject.AttachmentByID(1); ok {
				t.Fatalf("attachment ID 1 partially written: %+v", attachment)
			}
			if afterLogs := len(subject.ListActivityLogs(1)); afterLogs != beforeLogs {
				t.Fatalf("activity count after failure = %d, want %d", afterLogs, beforeLogs)
			}

			standalone, err := subject.CreateAttachment(store.CreateAttachmentInput{
				ProjectID: 1, TargetType: "task", TargetID: task.ID,
				FileName: "standalone.txt", FileSize: 1, StorageKey: "task/standalone",
			}, alice)
			if err != nil || standalone.ID != 1 {
				t.Fatalf("next attachment after failure = (%+v, %v), want ID 1", standalone, err)
			}
			comment, err := subject.CreateComment(store.CreateCommentInput{
				ProjectID: 1, TargetType: "task", TargetID: task.ID, Content: "valid",
			}, alice)
			if err != nil || comment.ID != 1 {
				t.Fatalf("next comment after failure = (%+v, %v), want ID 1", comment, err)
			}
		})
	}
}

func TestMemoryBugCreationDoesNotCopyCommentAttachments(t *testing.T) {
	subject := store.NewMemoryStore()
	alice := mustAuthenticate(t, subject, "alice", "alice123")
	testCase, _, err := subject.CreateTestCase(store.CreateTestCaseInput{
		ProjectID: 1, Title: "attachment ownership", AssigneeID: alice.ID,
		Steps: []store.CreateTestCaseStepInput{{StepOrder: 1, Action: "run", ExpectedResult: "pass"}},
	}, alice)
	if err != nil {
		t.Fatalf("CreateTestCase: %v", err)
	}
	testRun, err := subject.CreateTestRun(store.CreateTestRunInput{ProjectID: 1, Name: "attachment ownership"}, alice)
	if err != nil {
		t.Fatalf("CreateTestRun: %v", err)
	}
	result, err := subject.CreateTestRunResult(store.CreateTestRunResultInput{
		TestRunID: testRun.ID, TestCaseID: testCase.ID, ExecutorID: alice.ID, Result: domain.TestResultFailed,
	}, alice)
	if err != nil {
		t.Fatalf("CreateTestRunResult: %v", err)
	}
	comment, err := subject.CreateComment(store.CreateCommentInput{
		ProjectID: 1, TargetType: "test_run_result", TargetID: result.ID,
		Attachments: []store.CreateCommentAttachmentInput{
			{FileName: "comment.txt", FileSize: 1, StorageKey: "comments/comment"},
		},
	}, alice)
	if err != nil {
		t.Fatalf("CreateComment: %v", err)
	}

	bug, _, err := subject.CreateBugFromTestRunResult(result.ID, store.CreateBugFromTestRunResultInput{Title: "bug"}, alice)
	if err != nil {
		t.Fatalf("CreateBugFromTestRunResult: %v", err)
	}
	if _, err := subject.DeleteBug(bug.ID, alice); err != nil {
		t.Fatalf("DeleteBug: %v", err)
	}
	if _, err := subject.CreateTestRunResult(store.CreateTestRunResultInput{
		TestRunID: testRun.ID, TestCaseID: testCase.ID, ExecutorID: alice.ID,
		Result: domain.TestResultPassed, BugID: bug.ID,
	}, alice); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("CreateTestRunResult with deleted bug error = %v, want ErrNotFound", err)
	}
	if _, err := subject.UpdateTestRunResult(result.ID, store.UpdateTestRunResultInput{BugID: bug.ID}, alice); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("UpdateTestRunResult with deleted bug error = %v, want ErrNotFound", err)
	}
	if attachments := subject.ListAttachments("bug", bug.ID); len(attachments) != 0 {
		t.Fatalf("bug attachments = %+v, want no copied comment attachment", attachments)
	}
	if copied, ok := subject.AttachmentByID(comment.Attachments[0].ID + 1); ok {
		t.Fatalf("comment attachment was copied into raw attachment store: %+v", copied)
	}
}

func TestMemoryDeleteBugSoftDeletesAndPreservesRelatedData(t *testing.T) {
	subject := store.NewMemoryStore()
	alice := mustAuthenticate(t, subject, "alice", "alice123")
	bug, err := subject.CreateBug(store.CreateBugInput{ProjectID: 1, Title: "delete me", AssigneeID: alice.ID}, alice)
	if err != nil {
		t.Fatalf("CreateBug: %v", err)
	}
	comment, err := subject.CreateComment(store.CreateCommentInput{
		ProjectID: 1, TargetType: "bug", TargetID: bug.ID, Content: "keep me",
		Attachments: []store.CreateCommentAttachmentInput{{FileName: "evidence.txt", FileSize: 1, StorageKey: "bugs/evidence.txt"}},
	}, alice)
	if err != nil {
		t.Fatalf("CreateComment: %v", err)
	}

	deleted, err := subject.DeleteBug(bug.ID, alice)
	if err != nil || deleted.ID != bug.ID {
		t.Fatalf("DeleteBug = (%+v, %v), want bug %d and nil", deleted, err, bug.ID)
	}
	if _, ok := subject.BugByID(bug.ID); ok {
		t.Fatal("BugByID found soft-deleted bug")
	}
	if bugs := subject.ListBugs(1); len(bugs) != 0 {
		t.Fatalf("ListBugs after delete = %+v, want empty", bugs)
	}
	comments := subject.ListComments("bug", bug.ID)
	if len(comments) != 1 || comments[0].ID != comment.ID {
		t.Fatalf("comments after delete = %+v, want comment %d", comments, comment.ID)
	}
	if len(comments[0].Attachments) != 1 || comments[0].Attachments[0].FileName != "evidence.txt" {
		t.Fatalf("comment attachments after delete = %+v", comments[0].Attachments)
	}
	if attachment, ok := subject.AttachmentByID(comment.Attachments[0].ID); !ok || attachment.ID != comment.Attachments[0].ID {
		t.Fatalf("attachment after delete = (%+v, %v), want preserved", attachment, ok)
	}
	if _, err := subject.CreateComment(store.CreateCommentInput{
		ProjectID: 1, TargetType: "bug", TargetID: bug.ID, Content: "must not add",
	}, alice); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("CreateComment after delete error = %v, want ErrNotFound", err)
	}
	if _, err := subject.CreateAttachment(store.CreateAttachmentInput{
		ProjectID: 1, TargetType: "bug", TargetID: bug.ID,
		FileName: "must-not-add.txt", FileSize: 1, StorageKey: "bugs/must-not-add.txt",
	}, alice); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("CreateAttachment after delete error = %v, want ErrNotFound", err)
	}
	if _, err := subject.UpdateBug(bug.ID, store.UpdateBugInput{Title: "must not update"}, alice); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("UpdateBug after delete error = %v, want ErrNotFound", err)
	}
	if _, err := subject.UpdateBugStatus(bug.ID, domain.BugStatusRejected, alice); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("UpdateBugStatus after delete error = %v, want ErrNotFound", err)
	}
	if _, err := subject.UpdateBugAssignee(bug.ID, 0, alice); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("UpdateBugAssignee after delete error = %v, want ErrNotFound", err)
	}
	if _, err := subject.DeleteBug(bug.ID, alice); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("second DeleteBug error = %v, want ErrNotFound", err)
	}
	logs := subject.ListActivityLogs(1)
	found := false
	for _, log := range logs {
		if log.TargetType == "bug" && log.TargetID == bug.ID && log.Action == "deleted" && log.OldValue == bug.Title {
			found = true
			break
		}
	}
	if !found {
		t.Fatalf("activity logs missing bug deletion: %+v", logs)
	}
}

func TestMemoryDeleteBugUsesUpdatePermission(t *testing.T) {
	subject := store.NewMemoryStore()
	alice := mustAuthenticate(t, subject, "alice", "alice123")
	bob := mustAuthenticate(t, subject, "bob", "bob123")
	bug, err := subject.CreateBug(store.CreateBugInput{ProjectID: 1, Title: "protected", AssigneeID: alice.ID}, alice)
	if err != nil {
		t.Fatalf("CreateBug: %v", err)
	}
	if _, err := subject.DeleteBug(bug.ID, bob); !errors.Is(err, store.ErrUnauthorized) {
		t.Fatalf("DeleteBug by bob error = %v, want ErrUnauthorized", err)
	}
	if got, ok := subject.BugByID(bug.ID); !ok || got.ID != bug.ID {
		t.Fatalf("bug after unauthorized delete = (%+v, %v), want visible", got, ok)
	}
}

func TestMemoryBugFixedFieldsRoundTripAndDefensiveSlices(t *testing.T) {
	subject := store.NewMemoryStore()
	alice := mustAuthenticate(t, subject, "alice", "alice123")
	inputPlatforms := []string{" PC ", "iOS", "PC"}

	created, err := subject.CreateBug(store.CreateBugInput{
		ProjectID: 1, Title: "fixed fields", Type: " 接口 ", IsReproducible: true, Platforms: inputPlatforms,
	}, alice)
	if err != nil {
		t.Fatalf("CreateBug: %v", err)
	}
	if created.Type != "接口" || !created.IsReproducible || !equalStrings(created.Platforms, []string{"iOS", "PC"}) {
		t.Fatalf("created fixed fields = type %q reproducible %v platforms %#v", created.Type, created.IsReproducible, created.Platforms)
	}
	inputPlatforms[0] = "Android"
	created.Platforms[0] = "mutated"
	stored, ok := subject.BugByID(created.ID)
	if !ok || !equalStrings(stored.Platforms, []string{"iOS", "PC"}) {
		t.Fatalf("stored platforms after caller mutation = %#v", stored.Platforms)
	}
	stored.Platforms[0] = "mutated-again"
	stored, _ = subject.BugByID(created.ID)
	if !equalStrings(stored.Platforms, []string{"iOS", "PC"}) {
		t.Fatalf("BugByID exposed store-owned platforms: %#v", stored.Platforms)
	}

	updatePlatforms := []string{"Android", " iOS ", "Android"}
	updated, err := subject.UpdateBug(created.ID, store.UpdateBugInput{
		Title: "updated", Type: " SDK ", Platforms: updatePlatforms,
	}, alice)
	if err != nil {
		t.Fatalf("UpdateBug: %v", err)
	}
	if updated.Type != "SDK" || updated.IsReproducible || !equalStrings(updated.Platforms, []string{"iOS", "Android"}) {
		t.Fatalf("updated fixed fields = type %q reproducible %v platforms %#v", updated.Type, updated.IsReproducible, updated.Platforms)
	}
	updatePlatforms[0] = "PC"
	updated.Platforms[0] = "mutated"
	stored, _ = subject.BugByID(created.ID)
	if !equalStrings(stored.Platforms, []string{"iOS", "Android"}) {
		t.Fatalf("updated platforms were not defensively copied: %#v", stored.Platforms)
	}
}

func TestMemoryBugCodesStartAtOneHundredThousand(t *testing.T) {
	subject := store.NewMemoryStore()
	alice := mustAuthenticate(t, subject, "alice", "alice123")

	first, err := subject.CreateBug(store.CreateBugInput{ProjectID: 1, Title: "first numbered bug"}, alice)
	if err != nil {
		t.Fatalf("CreateBug first: %v", err)
	}
	second, err := subject.CreateBug(store.CreateBugInput{ProjectID: 1, Title: "second numbered bug"}, alice)
	if err != nil {
		t.Fatalf("CreateBug second: %v", err)
	}
	if first.BugCode != "100000" || second.BugCode != "100001" {
		t.Fatalf("bug codes = %q, %q; want 100000, 100001", first.BugCode, second.BugCode)
	}
}

func TestMemoryBugStatusAndAssigneeCommitTogether(t *testing.T) {
	subject := store.NewMemoryStore()
	actor := mustAuthenticate(t, subject, "alice", "alice123")
	bug, err := subject.CreateBug(store.CreateBugInput{ProjectID: 1, Title: "joint transition"}, actor)
	if err != nil {
		t.Fatal(err)
	}
	invalidID := int64(-1)
	if _, err := subject.UpdateBugStatusAndAssignee(bug.ID, domain.BugStatusRejected, &invalidID, actor); err == nil {
		t.Fatal("accepted invalid assignee")
	}
	if _, err := subject.UpdateBugStatusAndAssignee(bug.ID, "unknown-status", &actor.ID, actor); err == nil {
		t.Fatal("accepted invalid status")
	}
	stored, _ := subject.BugByID(bug.ID)
	if stored.Status != bug.Status || stored.AssigneeID != bug.AssigneeID {
		t.Fatalf("partial transition: %+v", stored)
	}
	updated, err := subject.UpdateBugStatusAndAssignee(bug.ID, domain.BugStatusRejected, &actor.ID, actor)
	if err != nil || updated.Status != domain.BugStatusRejected || updated.AssigneeID != actor.ID {
		t.Fatalf("joint transition: %+v, %v", updated, err)
	}
}

func TestMemoryBugStatusReturnDefendsPlatforms(t *testing.T) {
	subject := store.NewMemoryStore()
	alice := mustAuthenticate(t, subject, "alice", "alice123")
	created, err := subject.CreateBug(store.CreateBugInput{
		ProjectID: 1, Title: "status return", Platforms: []string{"iOS", "PC"},
	}, alice)
	if err != nil {
		t.Fatal(err)
	}

	updated, err := subject.UpdateBugStatus(created.ID, domain.BugStatusRejected, alice)
	if err != nil {
		t.Fatal(err)
	}
	updated.Platforms[0] = "mutated"
	stored, ok := subject.BugByID(created.ID)
	if !ok || !equalStrings(stored.Platforms, []string{"iOS", "PC"}) {
		t.Fatalf("UpdateBugStatus exposed store-owned Platforms: %#v", stored.Platforms)
	}
}

func TestMemoryBugAssigneeReturnDefendsPlatforms(t *testing.T) {
	subject := store.NewMemoryStore()
	alice := mustAuthenticate(t, subject, "alice", "alice123")
	created, err := subject.CreateBug(store.CreateBugInput{
		ProjectID: 1, Title: "assignee return", Platforms: []string{"Android", "PC"},
	}, alice)
	if err != nil {
		t.Fatal(err)
	}

	updated, err := subject.UpdateBugAssignee(created.ID, 0, alice)
	if err != nil {
		t.Fatal(err)
	}
	updated.Platforms[0] = "mutated"
	stored, ok := subject.BugByID(created.ID)
	if !ok || !equalStrings(stored.Platforms, []string{"Android", "PC"}) {
		t.Fatalf("UpdateBugAssignee exposed store-owned Platforms: %#v", stored.Platforms)
	}
}

func TestMemoryBugFromTestRunResultPlatformsNonNil(t *testing.T) {
	subject := store.NewMemoryStore()
	alice := mustAuthenticate(t, subject, "alice", "alice123")
	testCase, _, err := subject.CreateTestCase(store.CreateTestCaseInput{
		ProjectID: 1, Title: "generated bug platforms", AssigneeID: alice.ID,
		Steps: []store.CreateTestCaseStepInput{{StepOrder: 1, Action: "run", ExpectedResult: "pass"}},
	}, alice)
	if err != nil {
		t.Fatal(err)
	}
	testRun, err := subject.CreateTestRun(store.CreateTestRunInput{ProjectID: 1, Name: "generated bug platforms"}, alice)
	if err != nil {
		t.Fatal(err)
	}
	result, err := subject.CreateTestRunResult(store.CreateTestRunResultInput{
		TestRunID: testRun.ID, TestCaseID: testCase.ID, ExecutorID: alice.ID, Result: domain.TestResultFailed,
	}, alice)
	if err != nil {
		t.Fatal(err)
	}

	created, _, err := subject.CreateBugFromTestRunResult(result.ID, store.CreateBugFromTestRunResultInput{Title: "generated"}, alice)
	if err != nil {
		t.Fatal(err)
	}
	if created.Platforms == nil || len(created.Platforms) != 0 {
		t.Fatalf("created Platforms = %#v, want non-nil empty", created.Platforms)
	}
	stored, ok := subject.BugByID(created.ID)
	if !ok || stored.Platforms == nil || len(stored.Platforms) != 0 {
		t.Fatalf("stored Platforms = %#v, want non-nil empty", stored.Platforms)
	}
}

func TestMemoryBugFixedFieldsRejectInvalidInputWithoutMutation(t *testing.T) {
	invalidInputs := []struct {
		name      string
		bugType   string
		platforms []string
	}{
		{name: "type", bugType: "unknown"},
		{name: "platform", bugType: "功能", platforms: []string{"iOS", "Web"}},
	}
	for _, test := range invalidInputs {
		t.Run(test.name, func(t *testing.T) {
			subject := store.NewMemoryStore()
			alice := mustAuthenticate(t, subject, "alice", "alice123")
			beforeActivities := len(subject.ListActivityLogs(1))
			if _, err := subject.CreateBug(store.CreateBugInput{
				ProjectID: 1, Title: "invalid", Type: test.bugType, Platforms: test.platforms,
			}, alice); err == nil {
				t.Fatal("CreateBug invalid fixed fields error = nil")
			}
			if bugs := subject.ListBugs(1); len(bugs) != 0 {
				t.Fatalf("bugs after invalid create = %+v", bugs)
			}
			if got := len(subject.ListActivityLogs(1)); got != beforeActivities {
				t.Fatalf("activity count after invalid create = %d, want %d", got, beforeActivities)
			}
			created, err := subject.CreateBug(store.CreateBugInput{ProjectID: 1, Title: "valid", Type: "界面", Platforms: []string{"PC"}}, alice)
			if err != nil || created.ID != 1 {
				t.Fatalf("valid create after rejection = (%+v, %v), want ID 1", created, err)
			}
			beforeActivities = len(subject.ListActivityLogs(1))
			if _, err := subject.UpdateBug(created.ID, store.UpdateBugInput{
				Title: "must not persist", Type: test.bugType, Platforms: test.platforms,
			}, alice); err == nil {
				t.Fatal("UpdateBug invalid fixed fields error = nil")
			}
			stored, _ := subject.BugByID(created.ID)
			if stored.Title != "valid" || stored.Type != "界面" || !equalStrings(stored.Platforms, []string{"PC"}) {
				t.Fatalf("bug mutated by invalid update = %+v", stored)
			}
			if got := len(subject.ListActivityLogs(1)); got != beforeActivities {
				t.Fatalf("activity count after invalid update = %d, want %d", got, beforeActivities)
			}
		})
	}
}

func TestMemoryBugFixedFieldsOldInputDefaults(t *testing.T) {
	subject := store.NewMemoryStore()
	alice := mustAuthenticate(t, subject, "alice", "alice123")
	created, err := subject.CreateBug(store.CreateBugInput{ProjectID: 1, Title: "legacy"}, alice)
	if err != nil {
		t.Fatalf("CreateBug: %v", err)
	}
	if created.Type != "" || created.IsReproducible || created.Platforms == nil || len(created.Platforms) != 0 {
		t.Fatalf("legacy create fixed fields = type %q reproducible %v platforms %#v", created.Type, created.IsReproducible, created.Platforms)
	}
	updated, err := subject.UpdateBug(created.ID, store.UpdateBugInput{Title: "legacy updated"}, alice)
	if err != nil {
		t.Fatalf("UpdateBug: %v", err)
	}
	if updated.Type != "" || updated.IsReproducible || updated.Platforms == nil || len(updated.Platforms) != 0 {
		t.Fatalf("legacy update fixed fields = type %q reproducible %v platforms %#v", updated.Type, updated.IsReproducible, updated.Platforms)
	}
}

func TestMemoryBugDatesRoundTripPreserveClearAndValidate(t *testing.T) {
	subject := store.NewMemoryStore()
	alice := mustAuthenticate(t, subject, "alice", "alice123")
	created, err := subject.CreateBug(store.CreateBugInput{
		ProjectID: 1, Title: "dated bug", StartDate: "2026-08-25", DueDate: "2026-08-31",
	}, alice)
	if err != nil {
		t.Fatalf("CreateBug: %v", err)
	}
	if created.StartDate != "2026-08-25" || created.DueDate != "2026-08-31" {
		t.Fatalf("created dates = %q..%q", created.StartDate, created.DueDate)
	}

	cleared := ""
	updated, err := subject.UpdateBug(created.ID, store.UpdateBugInput{Title: "dated bug renamed", DueDate: &cleared}, alice)
	if err != nil {
		t.Fatalf("UpdateBug clear due date: %v", err)
	}
	if updated.StartDate != "2026-08-25" || updated.DueDate != "" {
		t.Fatalf("updated dates = %q..%q, want preserved start and cleared due", updated.StartDate, updated.DueDate)
	}

	invalid := "2026/08/26"
	if _, err := subject.UpdateBug(created.ID, store.UpdateBugInput{Title: "invalid", StartDate: &invalid}, alice); err == nil {
		t.Fatal("UpdateBug invalid start date error = nil")
	}
	start := "2026-09-02"
	due := "2026-09-01"
	if _, err := subject.UpdateBug(created.ID, store.UpdateBugInput{Title: "invalid range", StartDate: &start, DueDate: &due}, alice); err == nil {
		t.Fatal("UpdateBug reversed date range error = nil")
	}
	stored, _ := subject.BugByID(created.ID)
	if stored.Title != "dated bug renamed" || stored.StartDate != "2026-08-25" || stored.DueDate != "" {
		t.Fatalf("invalid update mutated bug: %+v", stored)
	}
}

func TestMemoryListBugsHydratesAttachments(t *testing.T) {
	subject := store.NewMemoryStore()
	alice := mustAuthenticate(t, subject, "alice", "alice123")
	first, err := subject.CreateBug(store.CreateBugInput{ProjectID: 1, Title: "first", Platforms: []string{"PC"}}, alice)
	if err != nil {
		t.Fatal(err)
	}
	second, err := subject.CreateBug(store.CreateBugInput{ProjectID: 1, Title: "second"}, alice)
	if err != nil {
		t.Fatal(err)
	}
	attachmentOne, err := subject.CreateAttachment(store.CreateAttachmentInput{
		ProjectID: 1, TargetType: "bug", TargetID: first.ID, FileName: "one.png", FileSize: 1, StorageKey: "bugs/one",
	}, alice)
	if err != nil {
		t.Fatal(err)
	}
	attachmentTwo, err := subject.CreateAttachment(store.CreateAttachmentInput{
		ProjectID: 1, TargetType: "bug", TargetID: first.ID, FileName: "two.txt", FileSize: 2, StorageKey: "bugs/two",
	}, alice)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := subject.CreateComment(store.CreateCommentInput{
		ProjectID: 1, TargetType: "bug", TargetID: first.ID, Content: "comment",
		Attachments: []store.CreateCommentAttachmentInput{{FileName: "comment.txt", FileSize: 3, StorageKey: "comments/bug"}},
	}, alice); err != nil {
		t.Fatal(err)
	}

	bugs := subject.ListBugs(1)
	if len(bugs) != 2 || bugs[0].ID != first.ID || bugs[1].ID != second.ID {
		t.Fatalf("ListBugs = %+v", bugs)
	}
	if bugs[0].Platforms == nil || bugs[0].Attachments == nil || bugs[1].Platforms == nil || bugs[1].Attachments == nil {
		t.Fatalf("list slices must be non-nil: %+v", bugs)
	}
	if len(bugs[0].Attachments) != 2 || bugs[0].Attachments[0].ID != attachmentOne.ID || bugs[0].Attachments[1].ID != attachmentTwo.ID {
		t.Fatalf("first bug attachments = %+v", bugs[0].Attachments)
	}
	if len(bugs[1].Attachments) != 0 {
		t.Fatalf("second bug attachments = %+v, want empty", bugs[1].Attachments)
	}
	bugs[0].Platforms[0] = "mutated"
	bugs[0].Attachments[0].FileName = "mutated"
	bugs[1].Attachments = append(bugs[1].Attachments, domain.Attachment{ID: 99})
	again := subject.ListBugs(1)
	if !equalStrings(again[0].Platforms, []string{"PC"}) || again[0].Attachments[0].FileName != "one.png" || len(again[1].Attachments) != 0 {
		t.Fatalf("ListBugs exposed shared slices: %+v", again)
	}
}

func equalStrings(left, right []string) bool {
	if len(left) != len(right) {
		return false
	}
	for index := range left {
		if left[index] != right[index] {
			return false
		}
	}
	return true
}

func assertCommentAttachments(t *testing.T, comment domain.Comment, wantNames []string) {
	t.Helper()
	if len(comment.Attachments) != len(wantNames) {
		t.Fatalf("comment attachments = %+v, want %d", comment.Attachments, len(wantNames))
	}
	for index, attachment := range comment.Attachments {
		if attachment.FileName != wantNames[index] || attachment.CommentID != comment.ID {
			t.Errorf("attachment[%d] = %+v, want name %q and CommentID %d", index, attachment, wantNames[index], comment.ID)
		}
	}
}

func TestMemoryDateSettingDeleteEntitySettings(t *testing.T) {
	subject := store.NewMemoryStore()
	alice := mustAuthenticate(t, subject, "alice", "alice123")
	task := mustCreateDateSettingTask(t, subject, alice)
	for _, input := range []domain.DateSettingInput{
		{EntityType: "task", EntityID: task.ID, FieldKey: "start_date", StartAt: "2026-08-13T09:00"},
		{EntityType: "task", EntityID: task.ID, FieldKey: "due_date", EndAt: "2026-08-29T18:00"},
	} {
		if _, err := subject.UpsertDateSetting(input, alice, dateSettingNow); err != nil {
			t.Fatal(err)
		}
	}
	if err := subject.DeleteDateSettingsForEntity("task", task.ID); err != nil {
		t.Fatalf("DeleteDateSettingsForEntity: %v", err)
	}
	for _, fieldKey := range []string{"start_date", "due_date"} {
		if got, ok, err := subject.DateSetting("task", task.ID, fieldKey, alice); err != nil || ok {
			t.Fatalf("DateSetting(%s) after delete = (%+v, %v, %v), want absent", fieldKey, got, ok, err)
		}
	}
}

func mustAuthenticate(t *testing.T, subject store.Store, username, password string) domain.User {
	t.Helper()
	user, ok := subject.Authenticate(username, password)
	if !ok {
		t.Fatalf("Authenticate(%s) = false", username)
	}
	return user
}

func TestMemoryVersionRecordsActualCreator(t *testing.T) {
	subject := store.NewMemoryStore()
	alice := mustAuthenticate(t, subject, "alice", "alice123")
	version, err := subject.CreateVersion(store.CreateVersionInput{ProjectID: 1, Name: "creator-backed", Status: domain.ProjectStatusActive}, alice)
	if err != nil {
		t.Fatal(err)
	}
	if version.CreatedBy != alice.ID {
		t.Fatalf("CreatedBy=%d want=%d", version.CreatedBy, alice.ID)
	}
}

func mustCreateDateSettingTask(t *testing.T, subject store.Store, actor domain.User) domain.Task {
	t.Helper()
	task, err := subject.CreateTask(store.CreateTaskInput{
		ProjectID: 1, Title: "Date setting task", Status: domain.TaskStatusNew, AssigneeID: actor.ID,
		StartDate: dateSettingNow.Format("2006-01-02"),
	}, actor)
	if err != nil {
		t.Fatalf("CreateTask: %v", err)
	}
	return task
}
