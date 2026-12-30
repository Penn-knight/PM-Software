package store

import (
	"errors"
	"reflect"
	"strings"
	"testing"
	"time"

	"project-management-system/backend/internal/domain"
)

func TestTaskBatchMoveOnlyChangesListAndGroup(t *testing.T) {
	s := NewMemoryStore()
	actor := domain.User{ID: 2}
	s.taskLists[20] = domain.TaskList{ID: 20, ParentID: 10, ProjectID: 1, Name: "1.9"}
	s.taskGroups = map[int64]domain.TaskGroup{
		41: {ID: 41, TaskListID: 19, ProjectID: 1, Name: "已关闭"},
		42: {ID: 42, TaskListID: 20, ProjectID: 1, Name: "已关闭"},
		43: {ID: 43, TaskListID: 20, ProjectID: 1, Name: "待开始"},
	}
	now := time.Now().UTC()
	before := domain.Task{ID: 501, ProjectID: 1, TaskListID: 19, TaskGroupID: 41, Status: "closed", CompletedAt: &now,
		ParentTaskID: 500, Title: "已验收子任务", Priority: "high", AssigneeID: 3, DueDate: "2026-12-20", VersionID: 7}
	s.tasks[501] = before
	unchanged := domain.Task{ID: 502, ProjectID: 1, TaskListID: 20, TaskGroupID: 43, Status: "new"}
	s.tasks[502] = unchanged
	s.tasks[503] = domain.Task{ID: 503, ProjectID: 1, Status: "new"}
	s.deletedTaskIDs[503] = now
	nextLogID := s.nextLogID
	for _, ids := range [][]int64{{501, 503}, {501, -1}, {501, 0}, {501, 504}} {
		if _, err := s.MoveTasksToList(1, 20, ids, actor); err == nil || !reflect.DeepEqual(s.tasks[501], before) || s.nextLogID != nextLogID {
			t.Fatalf("invalid selection partially moved or logged: %v", ids)
		}
	}
	ids := []int64{501, 502, 501}
	moved, err := s.MoveTasksToList(1, 20, ids, actor)
	if err != nil || len(moved) != 1 || moved[0].ID != 501 {
		t.Fatalf("expected one actual move: %+v %v", moved, err)
	}
	want := before
	want.TaskListID, want.TaskGroupID, want.UpdatedBy, want.UpdatedAt = 20, 42, actor.ID, s.tasks[501].UpdatedAt
	if !reflect.DeepEqual(s.tasks[501], want) || !reflect.DeepEqual(s.tasks[502], unchanged) {
		t.Fatal("moved task lost data or an already placed task was rewritten")
	}
	if repeated, err := s.MoveTasksToList(1, 20, ids, actor); err != nil || len(repeated) != 0 {
		t.Fatalf("retry was not idempotent: %+v %v", repeated, err)
	}
	log := s.activityLogs[nextLogID]
	if s.nextLogID != nextLogID+1 || log.TargetID != 501 || log.Action != "task_list_changed" || log.OldValue != "19" || log.NewValue != "20" {
		t.Fatalf("incorrect move history: %+v", log)
	}
}

func TestTaskBatchMoveDoesNotReopenRenamedGroups(t *testing.T) {
	rows := []taskMoveRow{{before: MovedTask{ID: 501, TaskListID: 4, TaskGroupID: 5, Status: "closed"}, fromName: "处理中"}}
	if _, err := planTaskMove(20, rows, []domain.TaskGroup{{ID: 42, Name: "进行中"}}); !errors.Is(err, ErrTaskMoveGroup) {
		t.Fatalf("unexpected move after completion semantics changed: %v", err)
	}
}

func TestTaskBatchMoveSQLUsesOneGuardedWrite(t *testing.T) {
	for _, tc := range []struct {
		allowed, ok string
		want        error
	}{{"1", "1", nil}, {"1", "0", ErrVersionConflict}, {"0", "0", ErrUnauthorized}} {
		calls := 0
		moved, err := moveTasksWithQuery(1, 20, []int64{51, 52, 53}, 2, func(query string) ([]map[string]string, error) {
			calls++
			switch calls {
			case 1:
				if !strings.Contains(query, "t.id IN (51,52,53)") || !strings.Contains(query, "t.deleted_at IS NULL") {
					t.Fatal(query)
				}
				return []map[string]string{
					{"id": "51", "task_list_id": "19", "task_group_id": "9", "name": "QA's", "status": "group:9"},
					{"id": "52", "task_list_id": "0", "task_group_id": "0", "status": "new"},
					{"id": "53", "task_list_id": "20", "task_group_id": "42", "status": "new"},
				}, nil
			case 2:
				return []map[string]string{{"id": "41", "name": "QA's"}, {"id": "42", "name": "待开始"}}, nil
			case 3:
				for _, fragment := range []string{
					"START TRANSACTION", "field:update", "l.parent_id>0", "t.task_group_id=m.old_group",
					"dst.task_list_id=@target", "dst.name=m.new_name", "FOR UPDATE", "@allowed=1", "@matched=3",
					`'QA\'s',41,'group:41'`, "52,0,0,'new','',42", "task_list_changed", "WHERE @move_ok AND old_list<>@target",
					"t.task_group_id=m.new_group", "WHERE @move_ok AND m.old_list<>@target", "COMMIT;",
				} {
					if !strings.Contains(query, fragment) {
						t.Fatalf("missing %q in %s", fragment, query)
					}
				}
				return []map[string]string{{"allowed": tc.allowed, "move_ok": tc.ok}}, nil
			}
			t.Fatal("unexpected per-task database call")
			return nil, nil
		})
		if calls != 3 || !errors.Is(err, tc.want) || (err != nil && len(moved) != 0) || (err == nil && len(moved) != 2) {
			t.Fatalf("unexpected result after %d calls: %v %v", calls, moved, err)
		}
	}
}
