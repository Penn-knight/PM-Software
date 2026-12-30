package store

import (
	"errors"
	"testing"

	"project-management-system/backend/internal/domain"
)

func TestBoardAndBatchWritesFollowLiveRoleForAssignedMember(t *testing.T) {
	s := NewMemoryStore()
	actor, ok := s.Authenticate("bob", "bob123")
	if !ok {
		t.Fatal("missing member fixture")
	}
	member, err := s.AddProjectMember(AddProjectMemberInput{ProjectID: 1, UserID: actor.ID, Role: domain.ProjectRoleDeveloper})
	if err != nil {
		t.Fatal(err)
	}
	s.taskLists[20] = domain.TaskList{ID: 20, ParentID: 10, ProjectID: 1}
	s.taskGroups = map[int64]domain.TaskGroup{
		41: {ID: 41, ProjectID: 1, TaskListID: 19, Name: "待开始"},
		42: {ID: 42, ProjectID: 1, TaskListID: 19, Name: "进行中"},
		43: {ID: 43, ProjectID: 1, TaskListID: 20, Name: "进行中"},
	}
	s.bugGroups = map[int64]domain.BugGroup{
		51: {ID: 51, ProjectID: 1, BugListID: 30, Name: "待开始"},
		52: {ID: 52, ProjectID: 1, BugListID: 30, Name: "进行中"},
	}
	s.tasks[501] = domain.Task{ID: 501, ProjectID: 1, TaskListID: 19, TaskGroupID: 41, Status: "new", AssigneeID: actor.ID}
	s.bugs[502] = domain.Bug{ID: 502, ProjectID: 1, BugListID: 30, BugGroupID: 51, Status: "new", AssigneeID: actor.ID}

	if _, err = s.UpdateProjectMemberRole(1, member.ID, domain.ProjectRoleObserver); err != nil {
		t.Fatal(err)
	}
	for _, status := range []string{"in_progress", "group:42"} {
		if _, err := s.UpdateTaskStatus(501, status, actor); !errors.Is(err, ErrUnauthorized) {
			t.Fatalf("revoked task move %s returned %v", status, err)
		}
	}
	for _, status := range []string{"in_progress", "group:52"} {
		if _, err := s.UpdateBugStatus(502, status, actor); !errors.Is(err, ErrUnauthorized) {
			t.Fatalf("revoked bug move %s returned %v", status, err)
		}
	}
	if _, err := s.MoveTasksToList(1, 20, []int64{501}, actor); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("revoked batch move returned %v", err)
	}
	if s.tasks[501].TaskGroupID != 41 || s.bugs[502].BugGroupID != 51 || s.tasks[501].TaskListID != 19 {
		t.Fatal("revoked writes changed the board")
	}

	// Reuse the same authenticated actor after the administrator restores membership.
	if _, err = s.UpdateProjectMemberRole(1, member.ID, domain.ProjectRoleDeveloper); err != nil {
		t.Fatal(err)
	}
	if task, err := s.UpdateTaskStatus(501, "in_progress", actor); err != nil || task.TaskGroupID != 42 {
		t.Fatalf("restored task move returned group %d, error %v", task.TaskGroupID, err)
	}
	if bug, err := s.UpdateBugStatus(502, "in_progress", actor); err != nil || bug.BugGroupID != 52 {
		t.Fatalf("restored bug move returned group %d, error %v", bug.BugGroupID, err)
	}
	if moved, err := s.MoveTasksToList(1, 20, []int64{501}, actor); err != nil || len(moved) != 1 || moved[0].TaskGroupID != 43 {
		t.Fatalf("restored batch move returned %v, error %v", moved, err)
	}
}
