package store

import (
	"errors"
	"slices"
	"strings"
	"testing"
	"time"

	"project-management-system/backend/internal/domain"
)

func TestPrivateGenerationEventsFilteredBeforePagination(t *testing.T) {
	s := NewMemoryStore()
	s.aiGenerationJobs[7] = domain.AIGenerationJob{ID: 7, ProjectID: 1, CreatedBy: 2}
	draft := domain.TestCase{ID: 9, ProjectID: 1, AIJobID: 7, CreatedBy: 2, Status: domain.TestCaseStatusDraft}
	s.testCases[9] = draft
	s.testCases[10] = domain.TestCase{ID: 10, ProjectID: 1, CreatedBy: 2, Status: domain.TestCaseStatusDraft}
	s.testRunResults[11] = domain.TestRunResult{ID: 11, TestCaseID: 9}
	s.activityLogs = map[int64]domain.ActivityLog{
		1: {ID: 1, ProjectID: 1, TargetType: "task"},
		2: {ID: 2, ProjectID: 1, TargetType: "test_case", TargetID: 10},
		3: {ID: 3, ProjectID: 1, TargetType: "ai_generation_job", TargetID: 7},
		// A legacy action by someone else must not confer ownership on them.
		4: {ID: 4, ProjectID: 1, TargetType: "test_case", TargetID: 9, ActorID: 1, NewValue: "private title"},
		5: {ID: 5, ProjectID: 1, TargetType: "test_run_result", TargetID: 11},
		6: {ID: 6, ProjectID: 2, TargetType: "test_case", TargetID: 9},
	}
	check := func(viewer int64, want ...int64) {
		t.Helper()
		var ids []int64
		for _, log := range s.VisibleActivityLogs(1, viewer) {
			ids = append(ids, log.ID)
		}
		if !slices.Equal(ids, want) {
			t.Fatalf("viewer %d got %v, wanted %v", viewer, ids, want)
		}
	}
	check(2, 1, 2, 3, 4, 5)
	check(1, 1, 2)
	if logs := s.VisibleActivityLogs(2, 2); len(logs) != 0 {
		t.Fatal("mismatched activity project was visible")
	}
	filter := ActivityPageFilter{ViewerID: 1, ProjectIDs: []int64{1}, Limit: 1}
	first, err := s.ListActivityPage(filter)
	if err != nil || len(first.Logs) != 1 || !first.HasMore || first.NextCursor != 2 {
		t.Fatalf("private rows consumed the page: %+v, %v", first, err)
	}
	filter.BeforeID = first.NextCursor
	last, err := s.ListActivityPage(filter)
	if err != nil || len(last.Logs) != 1 || last.Logs[0].ID != 1 || last.HasMore {
		t.Fatalf("wrong final page: %+v, %v", last, err)
	}
	draft.Status = domain.TestCaseStatusDeprecated
	s.testCases[9] = draft
	check(1, 1, 2)
	draft.Status = domain.TestCaseStatusPendingReview
	s.testCases[9] = draft
	check(1, 1, 2, 4, 5) // the case is shared, the generation job remains private
}

func TestPrivateGenerationNotificationsAndDesktop(t *testing.T) {
	s := NewMemoryStore()
	item := domain.TestCase{ID: 9, ProjectID: 1, Source: "ai", CreatedBy: 2, Status: domain.TestCaseStatusDraft, Title: "private"}
	s.testCases[9] = item
	s.aiGenerationJobs[7] = domain.AIGenerationJob{ID: 7, ProjectID: 1, CreatedBy: 2}
	n := domain.Notification{ID: 1, TargetID: 9, TargetType: "test_case", Title: MentionTitle, Content: "@admin private", ReceiverID: 1}
	s.notifications = map[int64]domain.Notification{
		1: n,
		2: {ID: 2, TargetType: "ai_generation_job", TargetID: 7, ReceiverID: 1},
		3: {ID: 3, TargetType: "ai_generation_job", TargetID: 7, ReceiverID: 2},
	}
	s.enqueueDesktopCaseAssignedLocked(1, 9, 2, time.Now())
	if len(s.ListNotifications(1)) != 0 || len(s.ListNotifications(2)) != 1 || len(s.MarkAllNotificationsRead(1)) != 0 {
		t.Fatal("private notices were exposed or owner notification was lost")
	}
	if _, err := s.MarkNotificationRead(1, 1); !errors.Is(err, ErrNotFound) {
		t.Fatalf("hidden notice read returned %v", err)
	}
	if len(s.ProjectMentionDetails(1, 1, []domain.Notification{n})) != 0 {
		t.Fatal("draft mention leaked")
	}
	if card, err := s.ClaimTaskDesktopReminder(1, nil, "before", time.Now()); err != nil || card != nil {
		t.Fatalf("draft appeared in desktop queue: %+v, %v", card, err)
	}
	item.Status = domain.TestCaseStatusPendingReview
	s.testCases[9] = item
	if notices := s.ListNotifications(1); len(notices) != 1 || notices[0].ReadAt != nil || notices[0].ID != n.ID {
		t.Fatalf("wrong published notifications: %+v", notices)
	}
	if card, err := s.ClaimTaskDesktopReminder(1, nil, "after", time.Now()); err != nil || card == nil || card.TaskID != 9 {
		t.Fatalf("published item unavailable: %+v, %v", card, err)
	}
}

func TestPrivateGenerationEventSQL(t *testing.T) {
	page := activityPageSQL(ActivityPageFilter{ProjectIDs: []int64{1}, ViewerID: 17, Limit: 4})
	guards, _, limited := strings.Cut(page, " ORDER BY id DESC LIMIT 5")
	if !limited || !strings.Contains(guards, "tc.project_id=activity_logs.project_id") {
		t.Fatalf("activity scope missing before pagination: %s", page)
	}
	for _, query := range []string{guards, visibleNotificationSQL(17)} {
		for _, guard := range []string{"FROM ai_generation_jobs", "tc.created_by=17", "FROM test_cases", "FROM test_run_results", testCaseVisibleSQL("tc.", 17)} {
			if !strings.Contains(query, guard) || strings.Contains(query, "%!") {
				t.Fatalf("bad or missing %s in %s", guard, query)
			}
		}
	}
}
