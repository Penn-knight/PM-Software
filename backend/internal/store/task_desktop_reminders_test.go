package store_test

import (
	"errors"
	"os"
	"strings"
	"testing"
	"time"

	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

func TestTaskDesktopOfflineQueue(t *testing.T) {
	testTaskDesktopOfflineQueue(t, store.NewMemoryStore())
}

func TestMySQLTaskDesktopOfflineQueue(t *testing.T) {
	dsn := os.Getenv("TASK_DESKTOP_TEST_DSN")
	if dsn == "" {
		t.Skip("requires an isolated seeded MySQL test database")
	}
	if !strings.HasSuffix(dsn, "/task_desktop_test") {
		t.Fatal("expected task_desktop_test database")
	}
	s, err := store.NewMySQLCLIStore(dsn)
	if err != nil {
		t.Fatal(err)
	}
	testTaskDesktopOfflineQueue(t, s)
}

func testTaskDesktopOfflineQueue(t *testing.T, s store.Store) {
	t.Helper()
	owner := mustAuthenticate(t, s, "alice", "alice123")
	admin := mustAuthenticate(t, s, "admin", "admin123")
	task, err := s.CreateTask(store.CreateTaskInput{ProjectID: 1, Title: "离线任务", Status: domain.TaskStatusNew, AssigneeID: owner.ID, StartDate: "2099-08-16", DueDate: "2099-08-16"}, admin)
	if err != nil {
		t.Fatalf("create: %v", err)
	}
	now := time.Date(2099, 8, 16, 15, 59, 58, 0, time.UTC)
	if err = s.MaterializeTaskDesktopDates(now); err != nil {
		t.Fatalf("materialize: %v", err)
	}
	if err = s.MaterializeTaskDesktopDates(now.Add(time.Second)); err != nil {
		t.Fatal(err)
	}
	if err = s.MaterializeTaskDesktopDates(now.Add(time.Second)); err != nil {
		t.Fatal(err)
	}
	if card, err := s.ClaimTaskDesktopReminder(admin.ID, nil, "other", now); err != nil || card != nil {
		t.Fatalf("other user: %+v %v", card, err)
	}
	if card, err := s.ClaimTaskDesktopReminder(owner.ID, []int64{1}, "muted", now); err != nil || card != nil {
		t.Fatalf("muted: %+v %v", card, err)
	}
	first, err := s.ClaimTaskDesktopReminder(owner.ID, nil, "original", now)
	if err != nil || first == nil || first.Kind != "assigned" {
		t.Fatalf("assignment: %+v %v", first, err)
	}
	if card, err := s.ClaimTaskDesktopReminder(owner.ID, nil, "second-tab", now.Add(time.Second)); err != nil || card != nil {
		t.Fatalf("concurrent: %+v %v", card, err)
	}
	now = now.Add(time.Minute)
	for _, kind := range []string{"assigned", "start", "due"} {
		card, err := s.ClaimTaskDesktopReminder(owner.ID, nil, "next", now)
		if err != nil || card == nil || card.Kind != kind || card.TaskID != task.ID {
			t.Fatalf("want %s: %+v %v", kind, card, err)
		}
		if err = s.AckTaskDesktopReminder(admin.ID, card.ID, card.ClaimToken); !errors.Is(err, store.ErrNotFound) {
			t.Fatalf("wrong account ack: %v", err)
		}
		if err = s.AckTaskDesktopReminder(owner.ID, card.ID, "original"); !errors.Is(err, store.ErrNotFound) {
			t.Fatalf("stale ack: %v", err)
		}
		if err = s.AckTaskDesktopReminder(owner.ID, card.ID, card.ClaimToken); err != nil {
			t.Fatal(err)
		}
	}
	if _, err = s.UpdateTaskStatus(task.ID, domain.TaskStatusDone, admin); err != nil {
		t.Fatalf("complete: %v", err)
	}
	card, err := s.ClaimTaskDesktopReminder(owner.ID, nil, "done", now)
	if err != nil || card == nil || card.Kind != "completed" || card.ActorName != admin.DisplayName {
		t.Fatalf("admin completion: %+v %v", card, err)
	}
	if err = s.AckTaskDesktopReminder(owner.ID, card.ID, card.ClaimToken); err != nil {
		t.Fatal(err)
	}
	if card, err = s.ClaimTaskDesktopReminder(owner.ID, nil, "empty", now); err != nil || card != nil {
		t.Fatalf("unexpected reminder %+v %v", card, err)
	}
}

func TestDesktopRemindersForMentionsBugsAndTestCases(t *testing.T) {
	s := store.NewMemoryStore()
	owner := mustAuthenticate(t, s, "alice", "alice123")
	admin := mustAuthenticate(t, s, "admin", "admin123")
	now := time.Now().UTC()

	// 1. Bug assigned to alice -> bug_assigned card
	bug, err := s.CreateBug(store.CreateBugInput{
		ProjectID:  1,
		Title:      "登录闪退",
		Severity:   domain.BugSeverityCritical,
		Priority:   "P0",
		AssigneeID: owner.ID,
	}, admin)
	if err != nil {
		t.Fatalf("create bug: %v", err)
	}
	card, err := s.ClaimTaskDesktopReminder(owner.ID, nil, "tok-bug-assign", now)
	if err != nil || card == nil || card.Kind != "bug_assigned" || card.EntityType != "bug" || card.TaskID != bug.ID {
		t.Fatalf("bug_assigned card = %+v, err = %v", card, err)
	}
	if err := s.AckTaskDesktopReminder(owner.ID, card.ID, card.ClaimToken); err != nil {
		t.Fatalf("ack bug_assigned: %v", err)
	}

	// 2. Test cases of the same feature assigned in batch to alice -> 1 feature notification & 1 coalesced case_assigned card
	steps := []store.CreateTestCaseStepInput{{StepOrder: 1, Action: "打开", ExpectedResult: "正常"}}
	tc1, _, err := s.CreateTestCase(store.CreateTestCaseInput{ProjectID: 1, ImportFeature: "魔印系统", Title: "用例一", Priority: "P1", Steps: steps}, admin)
	if err != nil {
		t.Fatalf("create tc1: %v", err)
	}
	tc2, _, err := s.CreateTestCase(store.CreateTestCaseInput{ProjectID: 1, ImportFeature: "魔印系统", Title: "用例二", Priority: "P1", Steps: steps}, admin)
	if err != nil {
		t.Fatalf("create tc2: %v", err)
	}
	if _, err := s.AssignTestCase(tc1.ID, owner.ID, admin); err != nil {
		t.Fatalf("assign tc1: %v", err)
	}
	if _, err := s.AssignTestCase(tc2.ID, owner.ID, admin); err != nil {
		t.Fatalf("assign tc2: %v", err)
	}
	caseNotifs := 0
	for _, n := range s.ListNotifications(owner.ID) {
		if n.TargetType == "test_case" && n.Title == "用例指派" {
			caseNotifs++
			if n.Content != "你被分配测试用例：魔印系统" {
				t.Fatalf("case notification content = %q, want feature name", n.Content)
			}
		}
	}
	if caseNotifs != 1 {
		t.Fatalf("case assign notifications = %d, want 1 coalesced notification", caseNotifs)
	}
	card, err = s.ClaimTaskDesktopReminder(owner.ID, nil, "tok-case-assign", now.Add(time.Second))
	if err != nil || card == nil || card.Kind != "case_assigned" || card.EntityType != "test_case" || card.TaskID != tc1.ID || card.Title != "魔印系统" {
		t.Fatalf("case_assigned card = %+v, err = %v", card, err)
	}
	if err := s.AckTaskDesktopReminder(owner.ID, card.ID, card.ClaimToken); err != nil {
		t.Fatalf("ack case_assigned: %v", err)
	}
	if dup, err := s.ClaimTaskDesktopReminder(owner.ID, nil, "tok-case-dup", now.Add(2*time.Second)); err != nil || dup != nil {
		t.Fatalf("expected batch case_assigned to coalesce, got %+v err=%v", dup, err)
	}

	// 3. @alice in bug comment -> bug_mention card
	if _, err := s.CreateComment(store.CreateCommentInput{
		ProjectID:  1,
		TargetType: "bug",
		TargetID:   bug.ID,
		Content:    "@alice 请帮忙验证修复结果",
	}, admin); err != nil {
		t.Fatalf("bug mention comment: %v", err)
	}
	card, err = s.ClaimTaskDesktopReminder(owner.ID, nil, "tok-bug-mention", now.Add(3*time.Second))
	if err != nil || card == nil || card.Kind != "bug_mention" || card.EntityType != "bug" || card.TaskID != bug.ID || !strings.Contains(card.Message, "@alice") {
		t.Fatalf("bug_mention card = %+v, err = %v", card, err)
	}
	if err := s.AckTaskDesktopReminder(owner.ID, card.ID, card.ClaimToken); err != nil {
		t.Fatalf("ack bug_mention: %v", err)
	}

	// 4. @DisplayName in task comment -> task_mention card (supports Chinese/display name as well as username)
	task, err := s.CreateTask(store.CreateTaskInput{ProjectID: 1, Title: "性能排查", Status: domain.TaskStatusNew}, admin)
	if err != nil {
		t.Fatalf("create task: %v", err)
	}
	if _, err := s.CreateComment(store.CreateCommentInput{
		ProjectID:  1,
		TargetType: "task",
		TargetID:   task.ID,
		Content:    "@" + owner.DisplayName + " 帮我看一下日志",
	}, admin); err != nil {
		t.Fatalf("task mention comment: %v", err)
	}
	card, err = s.ClaimTaskDesktopReminder(owner.ID, nil, "tok-task-mention", now.Add(4*time.Second))
	if err != nil || card == nil || card.Kind != "task_mention" || card.EntityType != "task" || card.TaskID != task.ID || !strings.Contains(card.Message, "@"+owner.DisplayName) {
		t.Fatalf("task_mention card = %+v, err = %v", card, err)
	}
	if err := s.AckTaskDesktopReminder(owner.ID, card.ID, card.ClaimToken); err != nil {
		t.Fatalf("ack task_mention: %v", err)
	}
}
