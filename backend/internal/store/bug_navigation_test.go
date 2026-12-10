package store

import (
	"project-management-system/backend/internal/domain"
	"reflect"
	"strings"
	"testing"
)

func TestBugListBatchesActualFollowers(t *testing.T) {
	queries := 0
	bugs := listBugsWithDependencies(7, func(sql string) ([]map[string]string, error) {
		queries++
		if strings.Contains(sql, "FROM bug_followers") {
			if !strings.Contains(sql, "b.project_id = 7 AND b.deleted_at IS NULL") {
				t.Fatal(sql)
			}
			return []map[string]string{{"bug_id": "1", "user_id": "3"}, {"bug_id": "1", "user_id": "2"}}, nil
		}
		return []map[string]string{{"id": "1", "created_by": "2", "assignee_id": "4"}, {"id": "2", "created_by": "5"}}, nil
	}, func(string, []int64) map[int64][]domain.Attachment { return nil })
	if queries != 2 || len(bugs) != 2 {
		t.Fatalf("queries=%d bugs=%v", queries, bugs)
	}
	if !reflect.DeepEqual(bugs[0].FollowerIDs, []int64{2, 3}) || !reflect.DeepEqual(bugs[1].FollowerIDs, []int64{5}) {
		t.Fatalf("must include explicit followers and creator only: %+v", bugs)
	}
}
