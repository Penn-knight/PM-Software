package store

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"strings"
	"testing"

	"project-management-system/backend/internal/domain"
)

func TestConcurrentMemoryPasswordChangesUseOldCredentialOnce(t *testing.T) {
	subject := NewMemoryStore()
	start := make(chan struct{})
	results := make(chan error, 2)
	for _, next := range []string{"first-change", "second-change"} {
		go func() {
			<-start
			results <- subject.ChangePassword(2, "alice123", next)
		}()
	}
	close(start)
	first, second := <-results, <-results
	if !((first == nil && errors.Is(second, ErrOldPasswordIncorrect)) || (second == nil && errors.Is(first, ErrOldPasswordIncorrect))) {
		t.Fatalf("expected one successful change and one stale credential, got %v and %v", first, second)
	}
}

func TestChangeMySQLPasswordChecksVerifiedCredentialAtWrite(t *testing.T) {
	const old = "legacy-credential"
	const next = "replacement-credential"
	for _, tc := range []struct {
		name, affected string
		wantErr        error
	}{
		{"saved", "1", nil}, {"concurrent change", "0", ErrOldPasswordIncorrect},
	} {
		t.Run(tc.name, func(t *testing.T) {
			calls := 0
			err := changeMySQLPassword(7, old, next, func(sql string) ([]map[string]string, error) {
				calls++
				if !strings.Contains(sql, "id = 7 AND status = 'active' AND deleted_at IS NULL") {
					t.Fatal("credential access must target the current active account")
				}
				if calls == 1 {
					return []map[string]string{{"password_hash": old}}, nil
				}
				if !strings.Contains(sql, fmt.Sprintf("SHA2(password_hash, 256) = '%x'", sha256.Sum256([]byte(old)))) ||
					!strings.Contains(sql, "SET password_hash = 'pbkdf2_sha256$") || strings.Contains(sql, old) || strings.Contains(sql, next) {
					t.Fatal("replacement must use a fresh salted hash and compare the verified value")
				}
				return []map[string]string{{"affected": tc.affected}}, nil
			})
			if calls != 2 || !errors.Is(err, tc.wantErr) {
				t.Fatalf("queries = %d, error = %v, want %v", calls, err, tc.wantErr)
			}
		})
	}
}

func TestMemoryStoreStoresPasswordHashes(t *testing.T) {
	subject := NewMemoryStore()

	admin := subject.users[1]
	if admin.PasswordHash == "admin123" {
		t.Fatal("seeded admin password is stored as plaintext")
	}
	if !strings.HasPrefix(admin.PasswordHash, "pbkdf2_sha256$") {
		t.Fatalf("seeded admin password format = %q, want pbkdf2_sha256", admin.PasswordHash)
	}
	if _, ok := subject.Authenticate("admin", "admin123"); !ok {
		t.Fatal("seeded admin should still authenticate with original password")
	}

	created, err := subject.CreateUser(CreateUserInput{
		Username:    "charlie",
		DisplayName: "Charlie",
		Email:       "charlie@example.local",
		Password:    "charlie123",
		CompanyRole: domain.CompanyRoleMember,
	})
	if err != nil {
		t.Fatalf("CreateUser() error = %v", err)
	}
	record := subject.users[created.ID]
	if record.PasswordHash == "charlie123" {
		t.Fatal("created user password is stored as plaintext")
	}
	if !strings.HasPrefix(record.PasswordHash, "pbkdf2_sha256$") {
		t.Fatalf("created user password format = %q, want pbkdf2_sha256", record.PasswordHash)
	}
	if _, ok := subject.Authenticate("charlie", "charlie123"); !ok {
		t.Fatal("created user should authenticate with original password")
	}
	if _, ok := subject.Authenticate("charlie", "wrong-password"); ok {
		t.Fatal("created user authenticated with wrong password")
	}
}

func TestPasswordHashVerifiesAndRejectsWrongPassword(t *testing.T) {
	hash, err := hashPassword("secret123")
	if err != nil {
		t.Fatalf("hashPassword() error = %v", err)
	}
	if hash == "secret123" {
		t.Fatal("hashPassword() returned plaintext")
	}
	if !strings.HasPrefix(hash, "pbkdf2_sha256$") {
		t.Fatalf("hashPassword() = %q, want pbkdf2_sha256 format", hash)
	}
	if !verifyPassword(hash, "secret123") {
		t.Fatal("verifyPassword() rejected the correct password")
	}
	if verifyPassword(hash, "wrong") {
		t.Fatal("verifyPassword() accepted the wrong password")
	}
}

func TestLegacyPlaintextPasswordStillVerifies(t *testing.T) {
	if !verifyPassword("legacy-password", "legacy-password") {
		t.Fatal("legacy plaintext password should verify during migration")
	}
	if verifyPassword("legacy-password", "wrong") {
		t.Fatal("legacy plaintext password accepted wrong password")
	}
}
