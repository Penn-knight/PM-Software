package store

import (
	"errors"
	"maps"
	"strings"
	"testing"

	"project-management-system/backend/internal/domain"
)

func BenchmarkEffectiveGrantsProjectMember(b *testing.B) {
	matrix := defaultPermissionMatrix()
	user := domain.User{ID: 2, CompanyRole: domain.CompanyRoleMember}
	b.ReportAllocs()
	for b.Loop() {
		effectiveGrants(matrix, user, domain.ProjectRoleDeveloper)
	}
}

func TestProjectPermissionDirectoryBatchesReadsAndPreservesVisibility(t *testing.T) {
	ids := make([]int64, 260)
	for i := range ids {
		ids[i] = int64(i + 1)
	}
	reads := 0
	query := func(sql string) ([]map[string]string, error) {
		reads++
		for _, clause := range []string{"u.id=2 AND u.status='active' AND u.deleted_at IS NULL", "pm.project_id=p.id AND pm.user_id=u.id", "m.project_id=p.id", "WHERE p.deleted_at IS NULL AND p.id IN ("} {
			if !strings.Contains(sql, clause) {
				t.Fatalf("missing %q in %s", clause, sql)
			}
		}
		switch reads {
		case 1:
			return []map[string]string{
				{"id": "1", "company_role": "member", "project_role": "developer", "has_matrix": "0", "row_end": "complete"},
				{"id": "2", "company_role": "member", "project_role": "developer", "has_matrix": "1", "grants_json": `{"member":{"task:create":false}}`, "row_end": "complete"},
				{"id": "3", "company_role": "member", "project_role": "developer", "has_matrix": "1", "grants_json": `{"member":{"policy:project-view":false}}`, "row_end": "complete"},
				{"id": "4", "company_role": "member", "project_role": "owner", "has_matrix": "1", "grants_json": `{"admin":{"policy:project-view":false}}`, "row_end": "complete"},
				{"id": "5", "company_role": "member", "project_role": "", "has_matrix": "0", "row_end": "complete"},
				{"id": "6", "company_role": "member", "project_role": "owner", "has_matrix": "1", "grants_json": "broken", "row_end": "complete"},
				{"id": "7", "company_role": "member", "project_role": "owner", "has_matrix": "0"},
			}, nil
		case 2:
			return nil, errors.New("read failed")
		default:
			return []map[string]string{{"id": "260", "company_role": "admin", "project_role": "", "has_matrix": "0", "row_end": "complete"}}, nil
		}
	}
	got := projectPermissionDirectoryWithQuery(2, ids, query)
	if reads != 3 || len(got) != 4 || !got[1]["task:create"] || got[2] == nil || got[2]["task:create"] ||
		!got[4]["admin:workflow"] || got[4]["policy:project-view"] || !got[260]["admin:workflow"] {
		t.Fatalf("reads=%d grants=%v", reads, got)
	}
	if empty := projectPermissionDirectoryWithQuery(2, nil, query); len(empty) != 0 || reads != 3 {
		t.Fatalf("empty directory triggered a read")
	}
}

func TestEffectiveGrantsPreserveExplicitDenialsAndReturnIndependentMaps(t *testing.T) {
	user := domain.User{ID: 2, CompanyRole: domain.CompanyRoleMember}
	matrix := PermissionMatrix{Grants: map[string]map[string]bool{
		"member": {"task:create": false, "retired:permission": true},
	}}
	want := clonePermissionMatrix(matrix).Grants["member"]
	got := effectiveGrants(matrix, user, domain.ProjectRoleDeveloper)
	if !maps.Equal(got, want) {
		t.Fatalf("effective grants = %v, want %v", got, want)
	}
	got["task:create"] = true
	delete(got, "field:update")
	if !maps.Equal(effectiveGrants(matrix, user, domain.ProjectRoleDeveloper), want) || len(matrix.Grants["member"]) != 2 {
		t.Fatal("a read modified the saved grants or the default grants")
	}
}

func TestMemoryPermissionDirectoryOmitsRevokedAndMissingProjects(t *testing.T) {
	s := NewMemoryStore()
	account := s.users[2]
	account.User.CompanyRole = domain.CompanyRoleMember
	s.users[2] = account
	s.projects[900] = domain.Project{ID: 900}
	s.members[901] = domain.ProjectMember{ID: 901, ProjectID: 900, UserID: 2, Role: domain.ProjectRoleDeveloper}
	ids := []int64{900, 902}
	if got := s.ProjectPermissionDirectory(2, ids); len(got) != 1 || !got[900]["task:create"] {
		t.Fatalf("unexpected initial grants %v", got)
	}
	s.permissionMatrices = map[int64]PermissionMatrix{900: {Grants: map[string]map[string]bool{"member": {"policy:project-view": false}}}}
	if got := s.ProjectPermissionDirectory(2, ids); len(got) != 0 {
		t.Fatalf("project access revoked: %v", got)
	}
	delete(s.permissionMatrices, 900)
	delete(s.members, 901)
	if got := s.ProjectPermissionDirectory(2, ids); len(got) != 0 {
		t.Fatalf("membership removed: %v", got)
	}
}
