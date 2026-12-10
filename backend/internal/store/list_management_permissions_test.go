package store

import (
	"testing"

	"project-management-system/backend/internal/domain"
)

func TestListManagementGrantsAreFixedAndProjectScoped(t *testing.T) {
	for _, role := range []string{"super_admin", "admin", "project_admin", "member", "guest"} {
		for _, projectRole := range []string{"", "owner", "developer", "observer"} {
			want := domain.IsCompanyAdmin(role) || projectRole == "owner"
			grants := effectiveGrants(defaultPermissionMatrix(), domain.User{CompanyRole: role}, projectRole)
			for _, key := range []string{"task:list_manage", "bug:list_manage"} {
				if grants[key] != want {
					t.Fatalf("%s/%s %s = %v want %v", role, projectRole, key, grants[key], want)
				}
			}
		}
	}
	for _, key := range []string{"task:list_manage", "bug:list_manage"} {
		if _, err := mergePermissionMatrix(defaultPermissionMatrix(), 1, map[string]map[string]bool{"member": {key: true}}, "admin"); err != nil {
			t.Fatalf("permission %s cannot be configured: %v", key, err)
		}
	}
}

func TestListManagementStoreRejectsOrdinaryMembers(t *testing.T) {
	s := NewMemoryStore()
	actor := domain.User{ID: 3}
	if _, err := s.CreateTaskList(CreateTaskListInput{ProjectID: 1, Name: "unauthorized"}, actor); err != ErrUnauthorized {
		t.Fatal(err)
	}
	if _, err := s.UpdateTaskList(1, 1, UpdateTaskListInput{Name: "unauthorized"}, actor); err != ErrUnauthorized {
		t.Fatal(err)
	}
	if _, err := s.CreateBugList(CreateBugListInput{ProjectID: 1, Name: "unauthorized"}, actor); err != ErrUnauthorized {
		t.Fatal(err)
	}
	if _, err := s.UpdateBugList(1, 1, UpdateBugListInput{Name: "unauthorized"}, actor); err != ErrUnauthorized {
		t.Fatal(err)
	}
}
