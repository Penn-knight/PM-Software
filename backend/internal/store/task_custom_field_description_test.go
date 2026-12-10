package store

import (
	"project-management-system/backend/internal/domain"
	"strings"
	"testing"
)

func TestTaskCustomFieldDescriptionPersistsAndPreservesOnEdit(t *testing.T) {
	s := NewMemoryStore()
	admin, _ := s.Authenticate("admin", "admin123")
	created, err := s.CreateTaskCustomFieldDefinition(CreateTaskCustomFieldDefinitionInput{ProjectID: 1, FieldID: "note-test", Title: "填写规则验证", FieldType: "text", Description: "  请填写发布编号\n例如 R-123  "}, admin)
	if err != nil || created.Description != "请填写发布编号\n例如 R-123" {
		t.Fatalf("create: %+v %v", created, err)
	}
	updated, err := s.UpdateTaskCustomFieldDefinition(1, created.FieldID, UpdateTaskCustomFieldDefinitionInput{Title: "填写规则更新", FieldType: "text"}, admin)
	if err != nil || updated.Description != created.Description {
		t.Fatalf("omitted note lost on edit: %+v %v", updated, err)
	}
	rows, err := s.ListTaskCustomFieldDefinitions(1, admin)
	if err != nil || len(rows) != 1 || rows[0].Description != created.Description {
		t.Fatalf("list: %+v %v", rows, err)
	}
	empty := ""
	updated, err = s.UpdateTaskCustomFieldDefinition(1, created.FieldID, UpdateTaskCustomFieldDefinitionInput{Title: updated.Title, FieldType: "text", Description: &empty}, admin)
	if err != nil || updated.Description != "" {
		t.Fatalf("clear: %+v %v", updated, err)
	}
	_, err = s.CreateTaskCustomFieldDefinition(CreateTaskCustomFieldDefinitionInput{ProjectID: 1, FieldID: "long-note", Title: "长备注", FieldType: "text", Description: strings.Repeat("字", 2001)}, admin)
	if err == nil {
		t.Fatal("oversized note accepted")
	}
}

func TestTaskCustomFieldDescriptionSQLRoundTrip(t *testing.T) {
	admin := domain.User{ID: 1, CompanyRole: domain.CompanyRoleAdmin}
	note := "填写 '编号'\n第二行"
	query, err := buildCreateTaskCustomFieldDefinitionSQL(CreateTaskCustomFieldDefinitionInput{ProjectID: 1, FieldID: "note", Title: "填写规则", FieldType: "text", Description: note}, admin)
	if err != nil || !strings.Contains(query, sqlString(note)) || !strings.Contains(query, "d.description") {
		t.Fatalf("create SQL: %s %v", query, err)
	}
	query, err = buildUpdateTaskCustomFieldDefinitionSQL(1, "note", UpdateTaskCustomFieldDefinitionInput{Title: "填写规则", FieldType: "text"}, admin)
	if err != nil || !strings.Contains(query, "description = COALESCE(NULL, description)") {
		t.Fatalf("preserve note SQL: %s %v", query, err)
	}
	field := taskCustomFieldDefinitionFromRow(map[string]string{"description": note})
	if field.Description != note {
		t.Fatal("note missing from row projection")
	}
}
