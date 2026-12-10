package store

import (
	"errors"
	"fmt"
	"reflect"
	"strings"
	"testing"
)

func TestListTasksBatchFollowers(t *testing.T) {
	for _, size := range []int{0, 1, 1000} {
		t.Run(fmt.Sprint(size), func(t *testing.T) {
			calls := 0
			tasks := listTasksWithQuery(7, func(sql string) ([]map[string]string, error) {
				calls++
				if strings.Contains(sql, "FROM task_followers") {
					if !strings.Contains(sql, "t.project_id = 7 AND t.deleted_at IS NULL") {
						t.Fatal(sql)
					}
					return []map[string]string{{"task_id": "1", "user_id": "9"}, {"task_id": "1", "user_id": "2"}}, nil
				}
				rows := make([]map[string]string, size)
				for i := range rows {
					rows[i] = map[string]string{"id": fmt.Sprint(i + 1), "created_by": "2", "assignee_id": "3"}
				}
				return rows, nil
			})
			expected := 2
			if size == 0 {
				expected = 1
			}
			if calls != expected || len(tasks) != size {
				t.Fatalf("calls=%d tasks=%d", calls, len(tasks))
			}
			if size > 0 && !reflect.DeepEqual(tasks[0].FollowerIDs, []int64{2, 9}) {
				t.Fatal(tasks[0].FollowerIDs)
			}
			if size > 1 && !reflect.DeepEqual(tasks[1].FollowerIDs, []int64{2}) {
				t.Fatal(tasks[1].FollowerIDs)
			}
		})
	}
}
func TestListTasksFollowerFailurePreservesAutomaticFollowers(t *testing.T) {
	calls := 0
	tasks := listTasksWithQuery(7, func(string) ([]map[string]string, error) {
		calls++
		if calls == 2 {
			return nil, errors.New("offline")
		}
		return []map[string]string{{"id": "1", "created_by": "2", "assignee_id": "3"}}, nil
	})
	if len(tasks) != 1 || !reflect.DeepEqual(tasks[0].FollowerIDs, []int64{2}) {
		t.Fatal(tasks)
	}
}
