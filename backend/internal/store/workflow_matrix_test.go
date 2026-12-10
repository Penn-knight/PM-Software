package store

import (
	"project-management-system/backend/internal/domain"
	"testing"
)

func TestWorkflowMatrixEnforcesSavedTransitions(t *testing.T) {
	for _, target := range []string{"task", "bug"} {
		allowed := []string{"assigned"}
		configs := []domain.ProjectFieldConfiguration{{Target: target, FieldKey: "status", Options: []domain.ProjectFieldOption{
			{ID: "new", Active: true, AllowedTransitions: &allowed},
			{ID: "assigned", Active: true},
			{ID: "closed", Active: true},
		}}}
		if err := validateConfiguredWorkflow(configs, target, "new", "assigned"); err != nil {
			t.Fatal(err)
		}
		if err := validateConfiguredWorkflow(configs, target, "new", "closed"); err != ErrStateTransition {
			t.Fatalf("unchecked transition accepted: %v", err)
		}
		if err := validateConfiguredWorkflow(configs, target, "assigned", "closed"); err != nil {
			t.Fatal("default should allow every state", err)
		}
		if err := validateConfiguredWorkflow(configs, target, "new", "new"); err != nil {
			t.Fatal("same state must remain valid", err)
		}
		cloned := cloneProjectFieldConfiguration(configs[0])
		(*cloned.Options[0].AllowedTransitions)[0] = "closed"
		if allowed[0] != "assigned" {
			t.Fatal("cloned rules modified original")
		}
	}
}
