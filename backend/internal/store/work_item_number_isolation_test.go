package store_test

import (
	"strconv"
	"testing"

	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

func TestTaskAndBugNumbersAdvanceIndependently(t *testing.T) {
	subject := store.NewMemoryStore()
	actor := mustAuthenticate(t, subject, "alice", "alice123")
	createTask := func(parentID int64) domain.Task {
		t.Helper()
		item, err := subject.CreateTask(store.CreateTaskInput{ProjectID: 1, Title: "编号独立性验证", ParentTaskID: parentID}, actor)
		if err != nil {
			t.Fatal(err)
		}
		return item
	}
	createBug := func(taskID int64) domain.Bug {
		t.Helper()
		item, err := subject.CreateBug(store.CreateBugInput{ProjectID: 1, Title: "缺陷编号独立性验证", RelatedTaskID: taskID}, actor)
		if err != nil {
			t.Fatal(err)
		}
		return item
	}
	firstTask := createTask(0)
	firstBug := createBug(firstTask.ID)
	secondBug := createBug(firstTask.ID)
	secondTask := createTask(0)
	child := createTask(firstTask.ID)
	thirdBug := createBug(secondTask.ID)
	thirdTask := createTask(0)
	if secondTask.ID != firstTask.ID+1 || child.ID != secondTask.ID+1 || thirdTask.ID != child.ID+1 {
		t.Fatalf("bug creation consumed task IDs: %d, %d, %d, %d", firstTask.ID, secondTask.ID, child.ID, thirdTask.ID)
	}
	if secondBug.ID != firstBug.ID+1 || thirdBug.ID != secondBug.ID+1 {
		t.Fatalf("task creation consumed bug IDs: %d, %d, %d", firstBug.ID, secondBug.ID, thirdBug.ID)
	}
	for index, bug := range []domain.Bug{firstBug, secondBug, thirdBug} {
		firstCode, err := strconv.ParseInt(firstBug.BugCode, 10, 64)
		if err != nil || bug.BugCode != strconv.FormatInt(firstCode+int64(index), 10) {
			t.Fatalf("bug display numbers must advance independently: %+v", bug)
		}
	}
	if firstBug.RelatedTaskID != firstTask.ID || thirdBug.RelatedTaskID != secondTask.ID {
		t.Fatal("independent numbering must preserve task associations")
	}
}
