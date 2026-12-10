package store_test

import (
	"errors"
	"project-management-system/backend/internal/store"
	"testing"
)

func TestAssignmentUsesActualAdministratorRole(t *testing.T) {
	subject := store.NewMemoryStore()
	owner := mustAuthenticate(t, subject, "alice", "alice123")
	admin := mustAuthenticate(t, subject, "admin", "admin123")
	outsider := mustAuthenticate(t, subject, "bob", "bob123")
	task, err := subject.CreateTask(store.CreateTaskInput{ProjectID: 1, Title: "assignment role", Priority: "P2"}, owner)
	if err != nil {
		t.Fatal(err)
	}
	bug, err := subject.CreateBug(store.CreateBugInput{ProjectID: 1, Title: "assignment role", Priority: "P2"}, owner)
	if err != nil {
		t.Fatal(err)
	}
	testcase, _, err := subject.CreateTestCase(store.CreateTestCaseInput{ProjectID: 1, Title: "assignment role", Priority: "P2", Steps: []store.CreateTestCaseStepInput{{StepOrder: 1, Action: "run", ExpectedResult: "pass"}}}, owner)
	if err != nil {
		t.Fatal(err)
	}
	saves := map[string]func(int64) (int64, error){
		"task": func(id int64) (int64, error) {
			item, err := subject.UpdateTaskAssignee(task.ID, id, owner)
			return item.AssigneeID, err
		},
		"bug": func(id int64) (int64, error) {
			item, err := subject.UpdateBugAssignee(bug.ID, id, owner)
			return item.AssigneeID, err
		},
		"testcase": func(id int64) (int64, error) {
			item, err := subject.AssignTestCase(testcase.ID, id, owner)
			return item.AssigneeID, err
		},
	}
	for name, save := range saves {
		t.Run(name, func(t *testing.T) {
			for _, id := range []int64{admin.ID, 0, owner.ID} {
				got, err := save(id)
				if err != nil || got != id {
					t.Fatalf("assign %d: got %d, error %v", id, got, err)
				}
			}
			if _, err := save(outsider.ID); !errors.Is(err, store.ErrUnauthorized) {
				t.Fatalf("outsider error=%v", err)
			}
			if _, err := save(999999); !errors.Is(err, store.ErrUnauthorized) {
				t.Fatalf("nonexistent error=%v", err)
			}
		})
	}
}
