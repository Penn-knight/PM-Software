package store

import (
	"testing"
	"time"

	"project-management-system/backend/internal/domain"
)

func TestMemoryTaskCustomFieldDefinitionListExcludesSoftDeleted(t *testing.T) {
	subject := NewMemoryStore()
	owner, ok := subject.Authenticate("alice", "alice123")
	if !ok {
		t.Fatal("authenticate owner")
	}
	active, err := subject.CreateTaskCustomFieldDefinition(CreateTaskCustomFieldDefinitionInput{ProjectID: 1, FieldID: "active", Title: "有效", FieldType: "text"}, owner)
	if err != nil {
		t.Fatal(err)
	}
	deleted, err := subject.CreateTaskCustomFieldDefinition(CreateTaskCustomFieldDefinitionInput{ProjectID: 1, FieldID: "deleted", Title: "已删除", FieldType: "date"}, owner)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	deleted.DeletedAt = &now
	subject.mu.Lock()
	subject.taskCustomFieldDefinitions[taskCustomFieldDefinitionKey(1, deleted.FieldID)] = deleted
	subject.mu.Unlock()

	definitions, err := subject.ListTaskCustomFieldDefinitions(1, domain.User{ID: owner.ID, CompanyRole: owner.CompanyRole})
	if err != nil || len(definitions) != 1 || definitions[0].ID != active.ID {
		t.Fatalf("active definitions = (%+v, %v)", definitions, err)
	}
}
