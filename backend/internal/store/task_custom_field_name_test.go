package store

import (
	"errors"
	"fmt"
	"strings"
	"testing"

	"project-management-system/backend/internal/domain"
)

func TestTaskCustomFieldNamesUniqueWithinProject(t *testing.T) {
	s := NewMemoryStore()
	owner, _ := s.Authenticate("alice", "alice123")
	admin, _ := s.Authenticate("admin", "admin123")
	create := func(projectID int64, id, title string) error {
		_, err := s.CreateTaskCustomFieldDefinition(CreateTaskCustomFieldDefinitionInput{ProjectID: projectID, FieldID: id, Title: title, FieldType: "text"}, admin)
		return err
	}
	if err := create(1, "risk", " Risk "); err != nil {
		t.Fatal(err)
	}
	if err := create(1, "duplicate", "\trISK\n"); !errors.Is(err, ErrDuplicate) {
		t.Fatalf("duplicate title: %v", err)
	}
	s.projects[2] = domain.Project{ID: 2}
	if err := create(2, "risk", "Risk"); err != nil {
		t.Fatalf("separate project: %v", err)
	}
	if err := create(1, "other", "Other"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.UpdateTaskCustomFieldDefinition(1, "other", UpdateTaskCustomFieldDefinitionInput{Title: "RISK", FieldType: "text"}, owner); !errors.Is(err, ErrDuplicate) {
		t.Fatalf("duplicate rename: %v", err)
	}
	if _, err := s.UpdateTaskCustomFieldDefinition(1, "risk", UpdateTaskCustomFieldDefinitionInput{Title: "risk", FieldType: "text"}, owner); err != nil {
		t.Fatalf("unchanged normalized title: %v", err)
	}
	if err := s.DeleteTaskCustomFieldDefinition(1, "risk", owner); err != nil {
		t.Fatal(err)
	}
	if err := create(1, "replacement", "Risk"); err != nil {
		t.Fatalf("deleted name reuse: %v", err)
	}
}

func TestTaskCustomFieldNamesReserveBuiltinsAndAllowLegacyEdits(t *testing.T) {
	s := NewMemoryStore()
	owner, _ := s.Authenticate("alice", "alice123")
	for i, title := range []string{"任务标题", "标题", "缺陷名称", "编号", "任务 ID", "任务ID", "版本", "状态", "类型", "优先级", "严重程度", "是否必现", "平台", "附件", "负责人", "创建人", "开始时间", "截止时间", "结束时间", "子任务进度", "所属清单", "任务来源", "分配人", "关注人", "创建时间", "完成时间", "更新时间"} {
		if _, err := s.CreateTaskCustomFieldDefinition(CreateTaskCustomFieldDefinitionInput{ProjectID: 1, FieldID: fmt.Sprintf("reserved-%d", i), Title: " " + strings.ToLower(title) + " ", FieldType: "text"}, owner); !errors.Is(err, ErrDuplicate) {
			t.Errorf("reserved %q: %v", title, err)
		}
	}
	legacy := domain.TaskCustomFieldDefinition{ID: 999, ProjectID: 1, FieldID: "legacy-version", Title: "版本", FieldType: "single-select", Options: []string{"v1"}}
	s.taskCustomFieldDefinitions[taskCustomFieldDefinitionKey(1, legacy.FieldID)] = legacy
	updated, err := s.UpdateTaskCustomFieldDefinition(1, legacy.FieldID, UpdateTaskCustomFieldDefinitionInput{Title: " 版本 ", FieldType: "single-select", Options: []string{"v1", "v2"}}, owner)
	if err != nil || len(updated.Options) != 2 {
		t.Fatalf("legacy version options: %+v %v", updated, err)
	}
	if _, err := s.UpdateTaskCustomFieldDefinition(1, legacy.FieldID, UpdateTaskCustomFieldDefinitionInput{Title: "状态", FieldType: "text"}, owner); !errors.Is(err, ErrDuplicate) {
		t.Fatalf("rename to other builtin: %v", err)
	}
}

func TestTaskCustomFieldNamesConcurrentCreate(t *testing.T) {
	s := NewMemoryStore()
	owner, _ := s.Authenticate("alice", "alice123")
	const workers = 12
	results := make(chan error, workers)
	start := make(chan struct{})
	for i := 0; i < workers; i++ {
		go func(i int) {
			<-start
			_, err := s.CreateTaskCustomFieldDefinition(CreateTaskCustomFieldDefinitionInput{ProjectID: 1, FieldID: fmt.Sprintf("concurrent-%d", i), Title: "Release", FieldType: "text"}, owner)
			results <- err
		}(i)
	}
	close(start)
	successes := 0
	for i := 0; i < workers; i++ {
		if err := <-results; err == nil {
			successes++
		} else if !errors.Is(err, ErrDuplicate) {
			t.Fatal(err)
		}
	}
	if successes != 1 {
		t.Fatalf("successful concurrent creates = %d, want 1", successes)
	}
}

func TestTaskCustomFieldNamesSQLChecksInsideTransaction(t *testing.T) {
	actor := domain.User{ID: 2}
	createSQL, err := buildCreateTaskCustomFieldDefinitionSQL(CreateTaskCustomFieldDefinitionInput{ProjectID: 1, FieldID: "release", Title: "Release", FieldType: "text"}, actor)
	if err != nil {
		t.Fatal(err)
	}
	updateSQL, err := buildUpdateTaskCustomFieldDefinitionSQL(1, "release", UpdateTaskCustomFieldDefinitionInput{Title: "版本", FieldType: "text"}, actor)
	if err != nil {
		t.Fatal(err)
	}
	for _, query := range []string{createSQL, updateSQL} {
		assertSQLOrdered(t, query, "FROM projects WHERE id = 1 AND deleted_at IS NULL FOR UPDATE", "INTO @custom_field_name_duplicate", "@custom_field_name_duplicate = 0", "AS name_duplicate", "COMMIT")
		if !strings.Contains(query, "deleted_at IS NULL") || !strings.Contains(query, "LOWER(") {
			t.Fatalf("missing active normalized title check: %s", query)
		}
	}
	if !strings.Contains(updateSQL, "id <> @custom_field_definition_id") || !strings.Contains(updateSQL, "@custom_field_original_title") {
		t.Fatalf("update must exclude self and allow unchanged legacy reserved title: %s", updateSQL)
	}
	_, err = taskCustomFieldDefinitionMutationResult([]map[string]string{{"project_exists": "1", "permission_ok": "1", "name_duplicate": "1"}})
	if !errors.Is(err, ErrDuplicate) {
		t.Fatalf("duplicate mutation flag: %v", err)
	}
}
