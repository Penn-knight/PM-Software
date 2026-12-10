package store

import (
	"errors"
	"project-management-system/backend/internal/domain"
	"strings"
	"testing"
)

func TestTaskCustomFieldDeleteSQLIsScopedSoftDelete(t *testing.T) {
	sql, err := buildDeleteTaskCustomFieldDefinitionSQL(3, "version", domain.User{ID: 2})
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"project_id = 3 AND field_id = 'version'", "FOR UPDATE", "deleted_at = CURRENT_TIMESTAMP", "deleted_at IS NULL AND @custom_field_permission_ok = 1", "COMMIT;"} {
		if !strings.Contains(sql, want) {
			t.Fatalf("missing safety guard %q", want)
		}
	}
	if strings.Contains(sql, "DELETE FROM") {
		t.Fatal("must retain data for recovery")
	}
}

func TestTaskCustomFieldDeletePersistsAndCannotBeRecreated(t *testing.T) {
	s := NewMemoryStore()
	owner, _ := s.Authenticate("alice", "alice123")
	outsider := domain.User{ID: 99999}
	input := CreateTaskCustomFieldDefinitionInput{ProjectID: 1, FieldID: "delete-version", Title: "发布批次", FieldType: "text"}
	if _, err := s.CreateTaskCustomFieldDefinition(input, owner); err != nil {
		t.Fatal(err)
	}
	deleter, ok := any(s).(interface {
		DeleteTaskCustomFieldDefinition(int64, string, domain.User) error
	})
	if !ok {
		t.Fatal("persistent custom field deletion is missing")
	}
	if err := deleter.DeleteTaskCustomFieldDefinition(1, input.FieldID, outsider); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("permission: %v", err)
	}
	if err := deleter.DeleteTaskCustomFieldDefinition(1, input.FieldID, owner); err != nil {
		t.Fatal(err)
	}
	fields, err := s.ListTaskCustomFieldDefinitions(1, owner)
	if err != nil || len(fields) != 0 {
		t.Fatalf("deleted field returned: %+v %v", fields, err)
	}
	if _, err := s.CreateTaskCustomFieldDefinition(input, owner); !errors.Is(err, ErrDuplicate) {
		t.Fatalf("migration must not resurrect deleted ID: %v", err)
	}
	if err := deleter.DeleteTaskCustomFieldDefinition(1, input.FieldID, owner); err != nil {
		t.Fatalf("repeat deletion must be idempotent: %v", err)
	}
}
