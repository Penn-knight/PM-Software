package store

import (
	"encoding/base64"
	"errors"
	"strings"
	"testing"
)

func TestProfileImageUploadSizeLimit(t *testing.T) {
	for _, size := range []int{20<<20 - 1, 20 << 20, 20<<20 + 1} {
		payload := base64.StdEncoding.EncodeToString(make([]byte, size))
		for _, mime := range []string{"png", "jpeg", "webp"} {
			image := "data:image/" + mime + ";base64," + payload
			for _, normalize := range []func(string) (string, error){normalizeAvatarURL, normalizeProjectImageData} {
				got, err := normalize(image)
				if size > 20<<20 {
					if err == nil {
						t.Fatalf("accepted %s of %d bytes", mime, size)
					}
				} else if err != nil || got != image {
					t.Fatalf("failed to retain %s of %d bytes: %v", mime, size, err)
				}
			}
		}
	}
}

func TestMySQLProjectMemberDirectoryLargeAvatars(t *testing.T) {
	const prefix = "data:image/png;base64,"
	avatar := prefix + base64.StdEncoding.EncodeToString(make([]byte, maxProfileImageBytes))
	calls := 0
	directory, err := projectMemberDirectoryWithQuery([]int64{7, 8}, func(sql string) ([]map[string]string, error) {
		calls++
		if !strings.Contains(sql, "p.id IN (7,8)") || !strings.Contains(sql, "p.deleted_at IS NULL") {
			t.Fatal("query must be scoped to visible projects")
		}
		if calls == 1 {
			return parseTSVRows("id\tproject_id\tuser_id\trole\trow_end\n1\t7\t2\towner\tcomplete\n2\t8\t2\tdeveloper\tcomplete\n3\t8\t3\towner\tcomplete\n"), nil
		}
		if !strings.Contains(sql, "EXISTS") || !strings.Contains(sql, "super_admin") || !strings.Contains(sql, "u.avatar_url") {
			t.Fatal("only members and implicit administrators should have their images loaded")
		}
		return parseTSVRows("id\tusername\tavatar_url\trow_end\n2\talice\t" + avatar + "\tcomplete\n3\tbob\t" + avatar + "\tcomplete\n"), nil
	})
	if err != nil || calls != 2 || len(directory.Members[8]) != 2 || len(directory.Users) != 2 {
		t.Fatalf("unexpected project directory result: calls=%d err=%v", calls, err)
	}
	for _, user := range directory.Users {
		if user.AvatarURL != avatar {
			t.Fatalf("user %d avatar was truncated to %d bytes", user.ID, len(user.AvatarURL))
		}
	}
}

func TestMySQLProjectDirectoryReadFailures(t *testing.T) {
	failure := errors.New("database unavailable")
	for _, failureAt := range []int{1, 2, 3} {
		calls := 0
		_, err := projectMemberDirectoryWithQuery([]int64{7}, func(string) ([]map[string]string, error) {
			calls++
			if calls == failureAt {
				return nil, failure
			}
			if calls == 2 {
				return []map[string]string{{"id": "2", "avatar_url": "data:image/png;base64,partial"}}, nil
			}
			return []map[string]string{{"project_id": "7", "row_end": "complete"}}, nil
		})
		want := failure
		if failureAt == 3 {
			want = errIncompleteUserRead
		}
		if !errors.Is(err, want) {
			t.Fatalf("read %d: err=%v, want %v", failureAt, err, want)
		}
	}
}

func TestMySQLAvatarUpdateReportsConfirmedIdentity(t *testing.T) {
	const avatar = "data:image/png;base64,aGVsbG8="
	user, err := updateUserAvatarWithQuery(2, avatar, func(sql string) ([]map[string]string, error) {
		if !strings.Contains(sql, "START TRANSACTION; UPDATE users SET avatar_url") || strings.Count(sql, avatar) != 1 || strings.Contains(sql, "u.avatar_url") || !strings.HasSuffix(sql, "COMMIT") {
			t.Fatal("avatar update should verify identity in one transaction without reloading the image")
		}
		return parseTSVRows("id\tusername\tstatus\taccount_found\n2\talice\tactive\t1\n"), nil
	})
	if err != nil || user.AvatarURL != avatar {
		t.Fatalf("saved avatar missing, error=%v", err)
	}
	failure := errors.New("database unavailable")
	for _, tc := range []struct {
		raw            string
		queryErr, want error
	}{
		{"", failure, failure},
		{"", nil, errIncompleteUserRead},
		{"account_found\n0\n", nil, ErrNotFound},
	} {
		_, err := updateUserAvatarWithQuery(2, avatar, func(string) ([]map[string]string, error) { return parseTSVRows(tc.raw), tc.queryErr })
		if !errors.Is(err, tc.want) {
			t.Fatalf("error = %v, want %v", err, tc.want)
		}
	}
}
