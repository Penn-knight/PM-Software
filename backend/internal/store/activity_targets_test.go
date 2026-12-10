package store

import (
	"errors"
	"reflect"
	"testing"
	"time"

	"project-management-system/backend/internal/domain"
)

func TestActivityTargetsExcludeOtherProjectsAndDeletedRecords(t *testing.T) {
	s := NewMemoryStore()
	s.tasks = map[int64]domain.Task{1: {ID: 1, ProjectID: 7, Title: "task", TaskListID: 9}, 2: {ID: 2, ProjectID: 8}, 3: {ID: 3, ProjectID: 7}}
	s.bugs = map[int64]domain.Bug{1: {ID: 1, ProjectID: 7, Title: "bug"}, 2: {ID: 2, ProjectID: 8}, 3: {ID: 3, ProjectID: 7}}
	s.deletedTaskIDs[3] = time.Now()
	s.deletedBugIDs[3] = time.Now()
	for _, kind := range []string{"task", "bug"} {
		want := ActivityTarget{ID: 1, Title: kind}
		if kind == "task" {
			want.TaskListID = 9
		}
		if got := s.ListActivityTargets(7, kind); !reflect.DeepEqual(got, []ActivityTarget{want}) {
			t.Fatalf("%s: %+v", kind, got)
		}
	}
}

func TestActivityTargetsUseOneNarrowSQLRead(t *testing.T) {
	for _, kind := range []string{"task", "bug"} {
		calls := 0
		items := listActivityTargetsWithQuery(7, kind, func(sql string) ([]map[string]string, error) {
			calls++
			columns := "id, title"
			if kind == "task" {
				columns += ", task_list_id"
			}
			want := "SELECT " + columns + " FROM " + kind + "s WHERE project_id = 7 AND deleted_at IS NULL ORDER BY id"
			if sql != want {
				t.Fatal(sql)
			}
			return []map[string]string{{"id": "1", "title": kind, "task_list_id": "9"}}, nil
		})
		if calls != 1 || len(items) != 1 || items[0].ID != 1 || items[0].Title != kind {
			t.Fatalf("%s: calls=%d items=%+v", kind, calls, items)
		}
	}
	if items := listActivityTargetsWithQuery(7, "unsupported", func(string) ([]map[string]string, error) { t.Fatal("unexpected query"); return nil, nil }); len(items) != 0 {
		t.Fatal(items)
	}
	if items := listActivityTargetsWithQuery(7, "task", func(string) ([]map[string]string, error) { return nil, errors.New("offline") }); len(items) != 0 {
		t.Fatal(items)
	}
}
