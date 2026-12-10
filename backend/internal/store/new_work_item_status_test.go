package store_test

import (
	"project-management-system/backend/internal/store"
	"testing"
)

func TestNewWorkItemsKeepNewStatusWithAssignee(t *testing.T) {
	s := store.NewMemoryStore()
	actor := mustAuthenticate(t, s, "alice", "alice123")
	for _, assignee := range []int64{0, actor.ID} {
		bug, err := s.CreateBug(store.CreateBugInput{ProjectID: 1, Title: "initial bug", AssigneeID: assignee}, actor)
		if err != nil {
			t.Fatal(err)
		}
		if bug.Status != "new" || bug.AssigneeID != assignee {
			t.Fatalf("bug status=%s assignee=%d", bug.Status, bug.AssigneeID)
		}
		task, err := s.CreateTask(store.CreateTaskInput{ProjectID: 1, Title: "initial task", AssigneeID: assignee}, actor)
		if err != nil {
			t.Fatal(err)
		}
		if task.Status != "new" {
			t.Fatalf("task status=%s", task.Status)
		}
		child, err := s.CreateTask(store.CreateTaskInput{ProjectID: 1, ParentTaskID: task.ID, Title: "initial child", AssigneeID: assignee}, actor)
		if err != nil {
			t.Fatal(err)
		}
		if child.Status != "new" {
			t.Fatalf("child status=%s", child.Status)
		}
	}
}

func TestTestResultBugStartsNewWithAssignee(t *testing.T) {
	s := store.NewMemoryStore()
	actor := mustAuthenticate(t, s, "alice", "alice123")
	tc, _, err := s.CreateTestCase(store.CreateTestCaseInput{ProjectID: 1, Title: "case", AssigneeID: actor.ID, Steps: []store.CreateTestCaseStepInput{{StepOrder: 1, Action: "run", ExpectedResult: "pass"}}}, actor)
	if err != nil {
		t.Fatal(err)
	}
	run, err := s.CreateTestRun(store.CreateTestRunInput{ProjectID: 1, Name: "run"}, actor)
	if err != nil {
		t.Fatal(err)
	}
	result, err := s.CreateTestRunResult(store.CreateTestRunResultInput{TestRunID: run.ID, TestCaseID: tc.ID, ExecutorID: actor.ID, Result: "failed"}, actor)
	if err != nil {
		t.Fatal(err)
	}
	bug, _, err := s.CreateBugFromTestRunResult(result.ID, store.CreateBugFromTestRunResultInput{Title: "generated", AssigneeID: actor.ID}, actor)
	if err != nil {
		t.Fatal(err)
	}
	if bug.Status != "new" || bug.AssigneeID != actor.ID {
		t.Fatalf("generated bug=%+v", bug)
	}
}
