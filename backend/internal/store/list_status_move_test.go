package store

import (
	"errors"
	"reflect"
	"strings"
	"testing"

	"project-management-system/backend/internal/domain"
)

func TestListStatusMoveRejectsStaleGroupAtWrite(t *testing.T) {
	s := NewMemoryStore()
	actor, _ := s.UserByID(2)
	move := ListStatusMove{
		ProjectID: 1, FromListID: 19, FromGroupID: 41, FromStatus: "new", FromName: "待开始",
		ToListID: 20, ToGroupID: 43, ToName: "待复测",
	}
	target := domain.TaskList{ID: 20, ProjectID: 1, ParentID: 10}
	s.taskLists = map[int64]domain.TaskList{20: target}
	s.bugLists = map[int64]domain.BugList{20: target}
	s.taskGroups = map[int64]domain.TaskGroup{
		41: {ID: 41, ProjectID: 1, TaskListID: 19, Name: "待开始"},
		43: {ID: 43, ProjectID: 1, TaskListID: 20, Name: "已改名"},
	}
	s.bugGroups = map[int64]domain.BugGroup{
		41: {ID: 41, ProjectID: 1, BugListID: 19, Name: "待开始"},
		43: {ID: 43, ProjectID: 1, BugListID: 20, Name: "已改名"},
	}
	task := domain.Task{ID: 501, ProjectID: 1, TaskListID: 19, TaskGroupID: 41, Status: "new"}
	bug := domain.Bug{ID: 502, ProjectID: 1, BugListID: 19, BugGroupID: 41, Status: "new"}
	s.tasks[501], s.bugs[502] = task, bug
	nextLog := s.nextLogID
	status := move.targetKey()
	if _, err := s.UpdateTaskFields(501, UpdateTaskFieldsInput{
		Move: &move, Status: &status, TaskListID: &move.ToListID,
	}, actor); !errors.Is(err, ErrInvalidState) {
		t.Fatalf("task move after rename: %v", err)
	}
	if _, err := s.MoveBugToGroup(502, move, nil, actor); !errors.Is(err, ErrInvalidState) {
		t.Fatalf("bug move after rename: %v", err)
	}
	if !reflect.DeepEqual(s.tasks[501], task) || !reflect.DeepEqual(s.bugs[502], bug) || s.nextLogID != nextLog {
		t.Fatal("stale move changed a work item or recorded an activity")
	}
}

func TestListStatusMoveSQLGuards(t *testing.T) {
	move := ListStatusMove{
		ProjectID: 1, FromListID: 19, FromGroupID: 41, FromStatus: "new", FromName: "待开始",
		ToListID: 20, ToGroupID: 43, ToName: "待复测", WorkflowFromID: 42, WorkflowFromName: "待开始",
	}
	for _, kind := range []string{"task", "bug"} {
		sql := move.lockSQL(kind, 2) + "; " + move.guardSQL(kind)
		for _, want := range []string{
			"field:update", "l.id=20 AND l.project_id=1", "l.parent_id>0", "child.parent_id=l.id",
			"COUNT(*)=3 INTO @move_groups FROM " + kind + "_groups",
			kind + "_list_id=20 AND id=43 AND BINARY name='待复测'",
			kind + "_list_id=20 AND id=42 AND BINARY name='待开始'",
			"@move_allowed=1 AND @move_list=1 AND @move_groups=1",
			kind + "_list_id=19 AND " + kind + "_group_id=41 AND BINARY status='new'",
			"JSON_OBJECT('from',42,'to',43)",
		} {
			if !strings.Contains(sql, want) {
				t.Fatalf("%s: missing guard %q in %s", kind, want, sql)
			}
		}
	}
	bug := domain.Bug{ID: 502, ProjectID: 1, BugListID: 19, BugGroupID: 41, Status: "new"}
	group := domain.BugGroup{ID: 43, ProjectID: 1, BugListID: 20, Name: "待复测"}
	sql := bugGroupChangeSQL(bug, group, 2, nil, &move)
	if !strings.HasPrefix(sql, "START TRANSACTION") || strings.Count(sql, "UPDATE bugs SET") != 1 ||
		!strings.Contains(sql, "UPDATE bugs SET bug_list_id=20,bug_group_id=43,status=") ||
		!strings.Contains(sql, move.guardSQL("bug")+" FOR UPDATE") ||
		!strings.Contains(sql, "'bug_list_changed','19','20' WHERE @bug_transition_id IS NOT NULL") ||
		!strings.Contains(sql, "COMMIT") {
		t.Fatalf("missing atomic bug move: %s", sql)
	}
}
