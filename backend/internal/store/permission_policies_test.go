package store

import "testing"

func TestPermissionPolicyStatesAndWriteProtection(t *testing.T) {
	matrix := defaultPermissionMatrix()
	for _, policy := range PermissionPolicies {
		code := policy["code"]
		_, configurable := matrix.Grants["member"][code]
		next, err := mergePermissionMatrix(matrix, matrix.Version, map[string]map[string]bool{"member": {code: false}}, "admin")
		if !configurable {
			if err != ErrInvalidState {
				t.Fatalf("enterprise policy writable: %s", code)
			}
			continue
		}
		if err != nil {
			t.Fatal(err)
		}
		if clonePermissionMatrix(next).Grants["member"][code] {
			t.Fatalf("saved denial overwritten: %s", code)
		}
		if PermissionPolicyStates(next)[code]["member"] != "denied" {
			t.Fatalf("display ignores saved denial: %s", code)
		}
	}
}
