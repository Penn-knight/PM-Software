package store_test

import (
	"errors"
	"testing"
	"time"

	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

func TestMemoryDateReminderTaskRecipientsAndDeliveryLifecycle(t *testing.T) {
	subject := store.NewMemoryStore()
	alice := mustAuthenticate(t, subject, "alice", "alice123")
	bob := mustAuthenticate(t, subject, "bob", "bob123")
	now := time.Date(2026, 8, 12, 10, 0, 0, 0, time.UTC)
	if _, err := subject.AddProjectMember(store.AddProjectMemberInput{ProjectID: 1, UserID: bob.ID, Role: domain.ProjectRoleDeveloper}); err != nil {
		t.Fatal(err)
	}
	task := mustCreateDateReminderTask(t, subject, store.CreateTaskInput{ProjectID: 1, Title: "remind", AssigneeID: alice.ID, FollowerIDs: []int64{alice.ID, bob.ID}}, alice, now)
	setting, err := subject.UpsertDateSetting(domain.DateSettingInput{EntityType: "task", EntityID: task.ID, FieldKey: "due_date", EndAt: "2026-08-13T18:00:00+08:00", RemindAt: now.Add(-time.Minute).Format(time.RFC3339)}, alice, now.Add(-2*time.Hour))
	if err != nil {
		t.Fatal(err)
	}
	due, err := subject.DueDateSettings(now, 10)
	if err != nil || len(due) != 1 || due[0].ID != setting.ID {
		t.Fatalf("DueDateSettings = %+v, %v", due, err)
	}
	recipients, err := subject.ResolveDateReminderRecipients(setting)
	if err != nil {
		t.Fatal(err)
	}
	assertUserIDs(t, recipients, alice.ID, bob.ID)
	if err := subject.EnsureDateReminderDeliveries(setting, recipients); err != nil {
		t.Fatal(err)
	}
	if err := subject.EnsureDateReminderDeliveries(setting, recipients); err != nil {
		t.Fatal(err)
	}
	claimed, err := subject.ClaimDateReminderDeliveries(alice.ID, 1, "token-a", now, time.Minute)
	if err != nil || len(claimed) != 1 {
		t.Fatalf("claim = %+v, %v", claimed, err)
	}
	if claimed[0].ProjectID != task.ProjectID {
		t.Fatalf("claim project_id = %d, want %d", claimed[0].ProjectID, task.ProjectID)
	}
	if _, err := subject.AcknowledgeDateReminderDelivery(bob.ID, claimed[0].ID, "token-a", now, time.Hour); !errors.Is(err, domain.ErrDateReminderClaimToken) {
		t.Fatalf("foreign receiver ack = %v", err)
	}
	if _, err := subject.AcknowledgeDateReminderDelivery(alice.ID, claimed[0].ID, "wrong", now, time.Hour); !errors.Is(err, domain.ErrDateReminderClaimToken) {
		t.Fatalf("foreign token ack = %v", err)
	}
	ack, err := subject.AcknowledgeDateReminderDelivery(alice.ID, claimed[0].ID, "token-a", now, time.Hour)
	if err != nil || ack.Status != domain.DateReminderDeliveryDisplayed || ack.CleanupAt == nil {
		t.Fatalf("ack = %+v, %v", ack, err)
	}
	if _, err := subject.AcknowledgeDateReminderDelivery(alice.ID, claimed[0].ID, "token-a", now, time.Hour); !errors.Is(err, domain.ErrInvalidDateReminderTransition) {
		t.Fatalf("second ack = %v", err)
	}
}

func TestMemoryDateReminderClaimLimitExpiryAndFallback(t *testing.T) {
	subject := store.NewMemoryStore()
	alice := mustAuthenticate(t, subject, "alice", "alice123")
	now := time.Date(2026, 8, 12, 10, 0, 0, 0, time.UTC)
	for i := 0; i < 2; i++ {
		task := mustCreateDateReminderTask(t, subject, store.CreateTaskInput{ProjectID: 1, Title: "fallback"}, alice, now)
		setting, err := subject.UpsertDateSetting(domain.DateSettingInput{EntityType: "task", EntityID: task.ID, FieldKey: "due_date", EndAt: "2026-08-13T18:00:00+08:00", RemindAt: now.Add(-time.Duration(i+1) * time.Hour).Format(time.RFC3339)}, alice, now.Add(-4*time.Hour))
		if err != nil {
			t.Fatal(err)
		}
		recipients, err := subject.ResolveDateReminderRecipients(setting)
		if err != nil {
			t.Fatal(err)
		}
		assertUserIDs(t, recipients, alice.ID)
		if err := subject.EnsureDateReminderDeliveries(setting, recipients); err != nil {
			t.Fatal(err)
		}
	}
	first, err := subject.ClaimDateReminderDeliveries(alice.ID, 1, "first", now, time.Minute)
	if err != nil || len(first) != 1 {
		t.Fatalf("first claim = %+v, %v", first, err)
	}
	second, err := subject.ClaimDateReminderDeliveries(alice.ID, 10, "second", now, time.Minute)
	if err != nil || len(second) != 1 {
		t.Fatalf("limit left = %+v, %v", second, err)
	}
	reclaimed, err := subject.ClaimDateReminderDeliveries(alice.ID, 10, "reclaim", now.Add(2*time.Minute), time.Minute)
	if err != nil || len(reclaimed) != 2 {
		t.Fatalf("expired reclaim = %+v, %v", reclaimed, err)
	}
}

func TestMemoryDueDateSettingsFairlyAdvancesPastFailedFirstBatch(t *testing.T) {
	subject := store.NewMemoryStore()
	alice := mustAuthenticate(t, subject, "alice", "alice123")
	now := time.Date(2026, 8, 13, 10, 0, 0, 0, time.UTC)
	for i := 0; i < 205; i++ {
		task := mustCreateDateReminderTask(t, subject, store.CreateTaskInput{ProjectID: 1, Title: "fair", AssigneeID: alice.ID}, alice, now)
		if _, err := subject.UpsertDateSetting(domain.DateSettingInput{EntityType: "task", EntityID: task.ID, FieldKey: "due_date", EndAt: now.Add(time.Hour).Format(time.RFC3339), RemindAt: now.Add(-time.Hour).Format(time.RFC3339)}, alice, now.Add(-2*time.Hour)); err != nil {
			t.Fatal(err)
		}
	}
	seen := map[int64]bool{}
	var failed domain.DateSetting
	for scan := 0; scan < 4; scan++ {
		due, err := subject.DueDateSettings(now.Add(time.Duration(scan)*time.Second), 100)
		if err != nil {
			t.Fatal(err)
		}
		for index, setting := range due {
			seen[setting.ID] = true
			if scan == 0 && index == 0 {
				failed = setting
			}
			if setting.ID == failed.ID {
				continue
			}
			recipients, err := subject.ResolveDateReminderRecipients(setting)
			if err != nil {
				t.Fatal(err)
			}
			if err := subject.EnsureDateReminderDeliveries(setting, recipients); err != nil {
				t.Fatal(err)
			}
		}
	}
	if len(seen) != 205 {
		t.Fatalf("unique processed=%d want 205", len(seen))
	}
	if failed.ID == 0 {
		t.Fatal("missing simulated failure")
	}
	due, err := subject.DueDateSettings(now.Add(5*time.Second), 100)
	if err != nil {
		t.Fatal(err)
	}
	if len(due) != 1 || due[0].ID != failed.ID {
		t.Fatalf("retry=%v want failed %d", due, failed.ID)
	}
	users, _ := subject.ResolveDateReminderRecipients(failed)
	if err := subject.EnsureDateReminderDeliveries(failed, users); err != nil {
		t.Fatal(err)
	}
	if due, _ := subject.DueDateSettings(now.Add(6*time.Second), 100); len(due) != 0 {
		t.Fatalf("materialized settings returned=%v", due)
	}
}

func TestMemoryDateReminderCleanupIsBatchedIdempotentAndPreservesUndisplayed(t *testing.T) {
	subject := store.NewMemoryStore()
	alice := mustAuthenticate(t, subject, "alice", "alice123")
	now := time.Date(2026, 8, 13, 10, 0, 0, 0, time.UTC)
	for i := 0; i < 4; i++ {
		task := mustCreateDateReminderTask(t, subject, store.CreateTaskInput{ProjectID: 1, Title: "cleanup", AssigneeID: alice.ID}, alice, now)
		setting, err := subject.UpsertDateSetting(domain.DateSettingInput{EntityType: "task", EntityID: task.ID, FieldKey: "due_date", EndAt: now.Add(time.Hour).Format(time.RFC3339), RemindAt: now.Add(-time.Hour).Format(time.RFC3339)}, alice, now.Add(-2*time.Hour))
		if err != nil {
			t.Fatalf("UpsertDateSetting: %v", err)
		}
		users, err := subject.ResolveDateReminderRecipients(setting)
		if err != nil {
			t.Fatalf("ResolveDateReminderRecipients: %v", err)
		}
		if err := subject.EnsureDateReminderDeliveries(setting, users); err != nil {
			t.Fatal(err)
		}
	}
	claimed, err := subject.ClaimDateReminderDeliveries(alice.ID, 3, "cleanup-token", now, time.Minute)
	if err != nil || len(claimed) != 3 {
		t.Fatalf("claim=%v %v", claimed, err)
	}
	for _, delivery := range claimed[:2] {
		if _, err := subject.AcknowledgeDateReminderDelivery(alice.ID, delivery.ID, "cleanup-token", now, time.Hour); err != nil {
			t.Fatal(err)
		}
	}
	if count, err := subject.CleanupDateReminderDeliveries(now.Add(2*time.Hour), 1); err != nil || count != 1 {
		t.Fatalf("cleanup1=%d %v", count, err)
	}
	if count, err := subject.CleanupDateReminderDeliveries(now.Add(2*time.Hour), 10); err != nil || count != 1 {
		t.Fatalf("cleanup2=%d %v", count, err)
	}
	if count, err := subject.CleanupDateReminderDeliveries(now.Add(2*time.Hour), 10); err != nil || count != 0 {
		t.Fatalf("cleanup idempotent=%d %v", count, err)
	}
	reclaimed, err := subject.ClaimDateReminderDeliveries(alice.ID, 10, "after-cleanup", now.Add(2*time.Minute), time.Minute)
	if err != nil || len(reclaimed) != 2 {
		t.Fatalf("pending/claimed were deleted: %v %v", reclaimed, err)
	}
}

func TestMemoryDateReminderRecipientsUseCurrentEligibleRelationships(t *testing.T) {
	subject := store.NewMemoryStore()
	alice := mustAuthenticate(t, subject, "alice", "alice123")
	bob := mustAuthenticate(t, subject, "bob", "bob123")
	member, err := subject.AddProjectMember(store.AddProjectMemberInput{ProjectID: 1, UserID: bob.ID, Role: domain.ProjectRoleDeveloper})
	if err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 8, 12, 10, 0, 0, 0, time.UTC)
	task := mustCreateDateReminderTask(t, subject, store.CreateTaskInput{ProjectID: 1, Title: "current", AssigneeID: alice.ID}, alice, now)
	setting, err := subject.UpsertDateSetting(domain.DateSettingInput{EntityType: "task", EntityID: task.ID, FieldKey: "due_date", EndAt: "2026-08-14T18:00:00+08:00", RemindAt: now.Add(time.Hour).Format(time.RFC3339)}, alice, now)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := subject.UpdateTaskAssignee(task.ID, bob.ID, alice); err != nil {
		t.Fatal(err)
	}
	if _, err := subject.UpdateUserStatus(alice.ID, "disabled"); err != nil {
		t.Fatal(err)
	}
	users, err := subject.ResolveDateReminderRecipients(setting)
	if err != nil {
		t.Fatal(err)
	}
	assertUserIDs(t, users, bob.ID)
	if _, err := subject.RemoveProjectMember(1, member.ID); err != nil {
		t.Fatal(err)
	}
	users, err = subject.ResolveDateReminderRecipients(setting)
	if err != nil {
		t.Fatal(err)
	}
	if len(users) != 0 {
		t.Fatalf("nonmember recipient leaked: %+v", users)
	}
}

func TestMemoryDateReminderVersionAndWorklogRecipients(t *testing.T) {
	subject := store.NewMemoryStore()
	alice := mustAuthenticate(t, subject, "alice", "alice123")
	admin := mustAuthenticate(t, subject, "admin", "admin123")
	now := time.Date(2026, 8, 12, 10, 0, 0, 0, time.UTC)
	version, err := subject.CreateVersion(store.CreateVersionInput{ProjectID: 1, Name: "reminder-v", Status: domain.ProjectStatusActive}, alice)
	if err != nil {
		t.Fatal(err)
	}
	versionSetting, err := subject.UpsertDateSetting(domain.DateSettingInput{EntityType: "project_version", EntityID: version.ID, FieldKey: "release_date", EndAt: "2026-08-14T00:00:00+08:00", RemindAt: now.Add(time.Hour).Format(time.RFC3339)}, admin, now)
	if err != nil {
		t.Fatal(err)
	}
	users, err := subject.ResolveDateReminderRecipients(versionSetting)
	if err != nil {
		t.Fatal(err)
	}
	assertUserIDs(t, users, admin.ID, alice.ID)
	if err := subject.EnsureDateReminderDeliveries(versionSetting, users); err != nil {
		t.Fatal(err)
	}
	task, err := subject.CreateTask(store.CreateTaskInput{ProjectID: 1, Title: "worklog"}, alice)
	if err != nil {
		t.Fatal(err)
	}
	log, err := subject.CreateTaskWorkLog(store.CreateTaskWorkLogInput{TaskID: task.ID, Minutes: 30, WorkDate: "2026-08-12"}, alice)
	if err != nil {
		t.Fatal(err)
	}
	workSetting, err := subject.UpsertDateSetting(domain.DateSettingInput{EntityType: "worklog", EntityID: log.ID, FieldKey: "work_date", StartAt: "2026-08-12T09:00:00+08:00", RemindAt: now.Add(time.Hour).Format(time.RFC3339)}, alice, now)
	if err != nil {
		t.Fatal(err)
	}
	users, err = subject.ResolveDateReminderRecipients(workSetting)
	if err != nil {
		t.Fatal(err)
	}
	assertUserIDs(t, users, admin.ID, alice.ID)
	if err := subject.EnsureDateReminderDeliveries(workSetting, users); err != nil {
		t.Fatal(err)
	}
	claimed, err := subject.ClaimDateReminderDeliveries(admin.ID, 10, "version-worklog-projects", now.Add(2*time.Hour), time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	projectsByEntity := map[string]int64{}
	for _, delivery := range claimed {
		projectsByEntity[delivery.EntityType] = delivery.ProjectID
	}
	if projectsByEntity["project_version"] != version.ProjectID || projectsByEntity["worklog"] != log.ProjectID {
		t.Fatalf("claim project ids = %v, want version/worklog project %d", projectsByEntity, version.ProjectID)
	}
}

func TestMemoryDateReminderCompletedAndDeletedTasksCancelPending(t *testing.T) {
	for _, action := range []string{"complete", "delete"} {
		t.Run(action, func(t *testing.T) {
			subject := store.NewMemoryStore()
			alice := mustAuthenticate(t, subject, "alice", "alice123")
			now := time.Date(2026, 8, 12, 10, 0, 0, 0, time.UTC)
			task := mustCreateDateReminderTask(t, subject, store.CreateTaskInput{ProjectID: 1, Title: action, AssigneeID: alice.ID}, alice, now)
			setting, err := subject.UpsertDateSetting(domain.DateSettingInput{EntityType: "task", EntityID: task.ID, FieldKey: "due_date", EndAt: "2026-08-14T18:00:00+08:00", RemindAt: now.Add(time.Hour).Format(time.RFC3339)}, alice, now)
			if err != nil {
				t.Fatal(err)
			}
			users, _ := subject.ResolveDateReminderRecipients(setting)
			if err := subject.EnsureDateReminderDeliveries(setting, users); err != nil {
				t.Fatal(err)
			}
			if action == "complete" {
				_, err = subject.UpdateTaskStatus(task.ID, domain.TaskStatusDone, alice)
			} else {
				_, err = subject.DeleteTask(task.ID, alice)
			}
			if err != nil {
				t.Fatal(err)
			}
			claimed, err := subject.ClaimDateReminderDeliveries(alice.ID, 10, "cancelled", now.Add(2*time.Hour), time.Minute)
			if err != nil {
				t.Fatal(err)
			}
			if len(claimed) != 0 {
				t.Fatalf("cancelled deliveries claimed: %+v", claimed)
			}
		})
	}
}

func mustCreateDateReminderTask(t *testing.T, subject store.Store, input store.CreateTaskInput, actor domain.User, now time.Time) domain.Task {
	t.Helper()
	input.StartDate = now.In(time.FixedZone("CST", 8*60*60)).Format("2006-01-02")
	task, err := subject.CreateTask(input, actor)
	if err != nil {
		t.Fatalf("CreateTask: %v", err)
	}
	return task
}

func assertUserIDs(t *testing.T, users []domain.User, want ...int64) {
	t.Helper()
	got := map[int64]bool{}
	for _, user := range users {
		got[user.ID] = true
	}
	if len(got) != len(want) {
		t.Fatalf("recipients=%v want=%v", got, want)
	}
	for _, id := range want {
		if !got[id] {
			t.Fatalf("recipients=%v missing=%d", got, id)
		}
	}
}
