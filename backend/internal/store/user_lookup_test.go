package store

import (
	"errors"
	"project-management-system/backend/internal/domain"
	"strings"
	"testing"
)

func TestUserLookupPreservesDatabaseError(t *testing.T) {
	failure := errors.New("connection temporarily unavailable")
	_, found, err := userByIDWithQuery(2, func(string) ([]map[string]string, error) { return nil, failure })
	if found || !errors.Is(err, failure) {
		t.Fatalf("found=%v err=%v", found, err)
	}
	_, found, err = userByIDWithQuery(2, func(string) ([]map[string]string, error) { return []map[string]string{{"account_found": "0"}}, nil })
	if found || err != nil {
		t.Fatalf("missing user: found=%v err=%v", found, err)
	}
	user, found, err := userByIDWithQuery(2, func(string) ([]map[string]string, error) {
		return []map[string]string{{"id": "2", "username": "alice", "status": "active", "account_found": "1"}}, nil
	})
	if !found || err != nil || user.ID != 2 || user.Username != "alice" {
		t.Fatalf("user=%v found=%v err=%v", user, found, err)
	}
}

func TestAuthenticationLookupDoesNotLoadAvatarAndRejectsTruncatedRows(t *testing.T) {
	user, found, err := authenticationUserByIDWithQuery(2, func(sql string) ([]map[string]string, error) {
		if strings.Contains(sql, "avatar") || !strings.Contains(sql, "deleted_at IS NULL") {
			t.Fatal("identity query must be small and exclude deleted users")
		}
		return []map[string]string{{"id": "2", "username": "alice", "status": "active", "company_role": "member", "account_found": "1"}}, nil
	})
	if !found || err != nil || user.Status != "active" || user.AvatarURL != "" {
		t.Fatalf("user=%+v found=%t err=%v", user, found, err)
	}
	for _, lookup := range []func(int64, func(string) ([]map[string]string, error)) (domain.User, bool, error){userByIDWithQuery, authenticationUserByIDWithQuery} {
		_, found, err = lookup(2, func(string) ([]map[string]string, error) {
			return []map[string]string{{"id": "2", "username": "alice", "avatar_url": "truncated-large-image"}}, nil
		})
		if found || err == nil {
			t.Fatal("incomplete response must be retryable, not a missing/inactive account")
		}
	}
}

func TestIncompleteUserReadRetriesOnlyIncompleteResponses(t *testing.T) {
	for _, result := range []struct {
		name  string
		err   error
		found bool
		calls int
	}{
		{"truncated", errIncompleteUserRead, false, 3}, {"missing", nil, false, 1}, {"disabled", nil, true, 1}, {"database error", errors.New("unavailable"), false, 1},
	} {
		t.Run(result.name, func(t *testing.T) {
			calls := 0
			_, _, err := retryUserRead(func() (domain.User, bool, error) { calls++; return domain.User{}, result.found, result.err })
			if calls != result.calls || !errors.Is(err, result.err) {
				t.Fatalf("calls=%d err=%v", calls, err)
			}
		})
	}
	calls := 0
	_, found, err := retryUserRead(func() (domain.User, bool, error) {
		calls++
		if calls == 1 {
			return domain.User{}, false, errIncompleteUserRead
		}
		return domain.User{ID: 2}, true, nil
	})
	if !found || err != nil || calls != 2 {
		t.Fatalf("recovery calls=%d found=%v err=%v", calls, found, err)
	}
}
