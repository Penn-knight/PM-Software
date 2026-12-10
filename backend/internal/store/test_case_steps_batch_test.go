package store

import (
	"errors"
	"fmt"
	"reflect"
	"strings"
	"testing"
)

func TestTestCaseStepBatchUsesOneScopedQuery(t *testing.T) {
	for _, count := range []int{0, 1, 1000} {
		t.Run(fmt.Sprint(count), func(t *testing.T) {
			ids := make([]int64, count)
			for i := range ids {
				ids[i] = int64(i + 1)
			}
			calls := 0
			steps := listTestCaseStepsBatchWithQuery(7, ids, func(sql string) ([]map[string]string, error) {
				calls++
				for _, required := range []string{"JOIN test_cases c ON c.id = s.test_case_id", "c.project_id = 7", "c.deleted_at IS NULL", "s.test_case_id IN (1", "ORDER BY s.test_case_id, s.step_order, s.id"} {
					if !strings.Contains(sql, required) {
						t.Fatalf("missing %q in %s", required, sql)
					}
				}
				return []map[string]string{
					{"id": "2", "test_case_id": "1", "step_order": "1", "action": "open", "expected_result": "visible"},
					{"id": "3", "test_case_id": "1", "step_order": "1", "action": "repeat"},
					{"id": "1", "test_case_id": "1", "step_order": "2", "action": "submit"},
					{"id": "9", "test_case_id": "99999", "step_order": "1", "action": "outside selection"},
				}, nil
			})
			wantCalls := 1
			if count == 0 {
				wantCalls = 0
			}
			if calls != wantCalls || len(steps) != count {
				t.Fatalf("queries=%d entries=%d; want %d, %d", calls, len(steps), wantCalls, count)
			}
			if count > 0 {
				if len(steps[1]) != 3 || steps[1][0].ID != 2 || steps[1][1].ID != 3 || steps[1][2].ID != 1 || steps[1][0].ExpectedResult != "visible" {
					t.Fatalf("step order or contents changed: %+v", steps[1])
				}
			}
			if count > 1 && (steps[2] == nil || len(steps[2]) != 0) {
				t.Fatal("successful empty step read must remain []")
			}
		})
	}
}

func TestTestCaseStepBatchDeduplicatesIDsAndHandlesFailure(t *testing.T) {
	ids := []int64{9, -1, 3, 0, 9}
	calls := 0
	result := listTestCaseStepsBatchWithQuery(7, ids, func(sql string) ([]map[string]string, error) {
		calls++
		if !strings.Contains(sql, "s.test_case_id IN (3,9)") {
			t.Fatal(sql)
		}
		return nil, errors.New("database unavailable")
	})
	if calls != 1 || result != nil {
		t.Fatalf("failed batch must return nil without repeated queries: %v, %d", result, calls)
	}
	if !reflect.DeepEqual(ids, []int64{9, -1, 3, 0, 9}) {
		t.Fatal("caller IDs were mutated")
	}
	for _, input := range []struct {
		projectID int64
		ids       []int64
	}{{0, []int64{1}}, {7, []int64{0, -1}}, {7, nil}} {
		result := listTestCaseStepsBatchWithQuery(input.projectID, input.ids, func(string) ([]map[string]string, error) {
			t.Fatal("empty/invalid scope must not issue a query")
			return nil, nil
		})
		if len(result) != 0 {
			t.Fatal(result)
		}
	}
}
