package store

import "testing"

func TestPermissionMatrixRetiresUnusedGrantsWithoutChangingLiveChoices(t *testing.T) {
	current := defaultPermissionMatrix()
	current.Grants["member"]["task:create"] = false
	current.Grants["member"]["bug:verify"] = true
	current.Grants["guest"]["report:view"] = true
	clean := clonePermissionMatrix(current)
	if clean.Grants["member"]["task:create"] {
		t.Fatal("saved live permission overwritten")
	}
	for role, code := range map[string]string{"member": "bug:verify", "guest": "report:view"} {
		if _, exists := clean.Grants[role][code]; exists {
			t.Fatalf("retired grant %s leaked", code)
		}
		if !current.Grants[role][code] {
			t.Fatal("reading permissions mutated persisted data")
		}
		if _, err := mergePermissionMatrix(current, 1, map[string]map[string]bool{role: {code: false}}, "admin"); err != ErrInvalidState {
			t.Fatalf("retired grant accepted: %v", err)
		}
	}
}

func TestPermissionMatrixDelegatedGrantsSurviveReload(t *testing.T) {
	current := defaultPermissionMatrix()
	for _, permission := range PermissionCatalog {
		code := permission["code"]
		for _, target := range []string{"project_admin", "member", "guest"} {
			enabled := !current.Grants[target][code]
			next, err := mergePermissionMatrix(current, current.Version, map[string]map[string]bool{target: {code: enabled}}, "admin")
			if err != nil {
				t.Fatal(err)
			}
			if clonePermissionMatrix(next).Grants[target][code] != enabled {
				t.Fatalf("saved %s/%s overwritten", target, code)
			}
		}
	}
}

func TestPermissionMatrixHierarchy(t *testing.T) {
	for _, role := range []string{"super_admin", "admin", "project_admin", "member", "guest"} {
		for _, target := range []string{"super_admin", "admin", "project_admin", "member", "guest"} {
			allowed := role == "super_admin" && target != "super_admin" || role == "admin" && target != "super_admin" && target != "admin"
			next, err := mergePermissionMatrix(defaultPermissionMatrix(), 1, map[string]map[string]bool{target: {"task:create": false}}, role)
			if allowed {
				if err != nil || next.Grants[target]["task:create"] {
					t.Fatalf("%s editing %s: %v", role, target, err)
				}
			} else if err != ErrUnauthorized {
				t.Fatalf("%s must not edit %s: %v", role, target, err)
			}
		}
	}
}
func TestPermissionMatrixStaleVersionAndUnknownPermission(t *testing.T) {
	current := defaultPermissionMatrix()
	if _, err := mergePermissionMatrix(current, 2, map[string]map[string]bool{"member": {"task:create": false}}, "admin"); err != ErrVersionConflict {
		t.Fatal(err)
	}
	if _, err := mergePermissionMatrix(current, 1, map[string]map[string]bool{"member": {"unknown": true}}, "admin"); err != ErrInvalidState {
		t.Fatal(err)
	}
	next, err := mergePermissionMatrix(current, 1, map[string]map[string]bool{"member": {"task:create": false}}, "admin")
	if err != nil {
		t.Fatal(err)
	}
	if !current.Grants["member"]["task:create"] || next.Version != 2 {
		t.Fatal("original matrix mutated")
	}
}
