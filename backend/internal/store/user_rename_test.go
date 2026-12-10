package store

import (
	"errors"
	"strings"
	"testing"
)

func TestMySQLUserUpdateUsesUniqueIndexAndPreservesReadErrors(t *testing.T) {
	input := UpdateUserInput{Username: " Admin ", DisplayName: "Duplicate entry", Email: "admin@example.local", CompanyRole: "admin"}
	account := []map[string]string{{"id": "1", "username": "admin", "status": "active", "avatar_url": "avatar", "account_found": "1"}}
	transportError := errors.New("connection unavailable")
	for _, tc := range []struct {
		name      string
		rows      []map[string]string
		err, want error
	}{
		{name: "same username", rows: account},
		{name: "database duplicate", err: errors.New("exit status 1: ERROR 1062 (23000) at line 1: Duplicate entry 'other' for key 'users.uq_users_active_username'"), want: ErrDuplicate},
		{name: "read failed", err: transportError, want: transportError},
		{name: "incomplete read", want: errIncompleteUserRead},
		{name: "deleted target", rows: []map[string]string{{"account_found": "0"}}, want: ErrNotFound},
	} {
		t.Run(tc.name, func(t *testing.T) {
			calls := 0
			user, err := updateUserWithQuery(1, input, func(sql string) ([]map[string]string, error) {
				calls++
				if !strings.Contains(sql, "START TRANSACTION; UPDATE users SET username = 'admin'") ||
					!strings.Contains(sql, "WHERE id = 1 AND deleted_at IS NULL; SELECT") || !strings.HasSuffix(sql, "COMMIT") {
					t.Fatal("username edit must write and read the same account atomically")
				}
				return tc.rows, tc.err
			})
			if calls != 1 || !errors.Is(err, tc.want) {
				t.Fatalf("calls=%d err=%v, want %v", calls, err, tc.want)
			}
			if tc.want == nil && (user.ID != 1 || user.Username != "admin" || user.AvatarURL != "avatar") {
				t.Fatal("expected edited profile")
			}
		})
	}
	sqlFailure := errors.New("exit status 1: ERROR 1406 (22001) at line 1: Data too long: Duplicate entry")
	if normalizeMySQLError(sqlFailure) != sqlFailure {
		t.Fatal("user text in a diagnostic must not be treated as a duplicate-key violation")
	}
}
