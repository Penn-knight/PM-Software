package store

import (
	"strings"
	"testing"

	"project-management-system/backend/internal/domain"
)

func TestWorkflowPermissionExistingMatrix(t *testing.T) {
	old := defaultPermissionMatrix()
	for _, grants := range old.Grants {
		delete(grants, "admin:workflow")
	}
	old.Grants["member"]["task:create"] = false
	current := clonePermissionMatrix(old)
	if !current.Grants["super_admin"]["admin:workflow"] || !current.Grants["admin"]["admin:workflow"] || current.Grants["member"]["admin:workflow"] || current.Grants["member"]["task:create"] {
		t.Fatal("existing permissions not preserved")
	}
	if _, err := mergePermissionMatrix(current, current.Version, map[string]map[string]bool{"member": {"admin:workflow": true}}, "admin"); err != nil {
		t.Fatalf("workflow delegation failed: %v", err)
	}
}

func TestWorkflowPermissionMySQLGuards(t *testing.T) {
	current := DefaultProjectFieldConfigurations(1)[0]
	input := UpdateProjectFieldConfigurationInput{ExpectedVersion: 1, Options: current.Options, workflowUpdate: true}
	sql, err := buildUpdateProjectFieldConfigurationSQL(1, "task", "status", input, domain.User{ID: 1})
	if err != nil {
		t.Fatal(err)
	}
	for _, required := range []string{"project_permission_matrices", "JSON_EXTRACT", "WHERE @project_field_permission_ok = 1 AND @project_field_version_ok = 1"} {
		if !strings.Contains(sql, required) {
			t.Fatalf("missing %s", required)
		}
	}
	if strings.Contains(sql, "IN ('owner','product')") {
		t.Fatal("product role may modify workflow")
	}
	for _, query := range []string{buildListProjectFieldConfigurationsSQL(1, domain.User{ID: 1}), buildProjectFieldUpdatePermissionSQL(1, domain.User{ID: 1})} {
		if !strings.Contains(query, "'super_admin'") {
			t.Fatal("enterprise administrator excluded")
		}
	}
}
