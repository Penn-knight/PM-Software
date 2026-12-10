package store

import (
	"errors"
	"strings"
	"testing"
	"time"

	"project-management-system/backend/internal/domain"
)

func TestBugDateSettingLifecyclePermissionsAndReminders(t *testing.T) {
	s := NewMemoryStore()
	owner, _ := s.Authenticate("alice", "alice123")
	outsider, _ := s.Authenticate("bob", "bob123")
	bug, err := s.CreateBug(CreateBugInput{ProjectID: 1, Title: "Bug date", AssigneeID: owner.ID, StartDate: "2099-09-01", DueDate: "2099-09-30"}, owner)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Date(2099, 9, 1, 0, 0, 0, 0, time.UTC)
	legacy, persisted, err := s.DateSettingOrLegacy("bug", bug.ID, "due_date", owner)
	if err != nil || persisted || legacy.EndAt != "2099-09-30T00:00:00+08:00" {
		t.Fatalf("legacy: %+v %v", legacy, err)
	}
	input := domain.DateSettingInput{EntityType: "bug", EntityID: bug.ID, FieldKey: "due_date", EndAt: "2099-09-08T18:00:00+08:00", RemindAt: now.Add(time.Hour).Format(time.RFC3339)}
	if _, err := s.UpsertDateSetting(input, outsider, now); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("outsider: %v", err)
	}
	saved, err := s.UpsertDateSetting(input, owner, now)
	if err != nil || saved.Version != 1 {
		t.Fatalf("save: %+v %v", saved, err)
	}
	if _, err := s.UpsertDateSetting(input, owner, now); !errors.Is(err, domain.ErrVersionConflict) {
		t.Fatalf("stale: %v", err)
	}
	if _, err := s.UpsertDateSetting(domain.DateSettingInput{EntityType: "bug", EntityID: bug.ID, FieldKey: "start_date", StartAt: "2099-09-09T09:00:00+08:00"}, owner, now); err != nil {
		t.Fatalf("range: %v", err)
	}
	got, _ := s.BugByID(bug.ID)
	if got.DueDate != "2099-09-08" {
		t.Fatalf("business date: %+v", got)
	}
	due, err := s.DueDateSettings(now.Add(2*time.Hour), 10)
	if err != nil || len(due) != 1 || due[0].ID != saved.ID {
		t.Fatalf("due: %+v %v", due, err)
	}
	receivers, err := s.ResolveDateReminderRecipients(saved)
	if err != nil || len(receivers) != 1 || receivers[0].ID != owner.ID {
		t.Fatalf("recipients: %+v %v", receivers, err)
	}
	if err := s.EnsureDateReminderDeliveries(saved, receivers); err != nil {
		t.Fatal(err)
	}
	claimed, err := s.ClaimDateReminderDeliveries(owner.ID, 1, "bug-token", now.Add(2*time.Hour), time.Minute)
	if err != nil || len(claimed) != 1 || claimed[0].EntityType != "bug" || claimed[0].Title != bug.Title || claimed[0].ProjectID != 1 {
		t.Fatalf("claim: %+v %v", claimed, err)
	}
	if _, err := s.AcknowledgeDateReminderDelivery(owner.ID, claimed[0].ID, "bug-token", now.Add(2*time.Hour), time.Hour); err != nil {
		t.Fatal(err)
	}
	invalid := input
	invalid.Version = 1
	invalid.EndAt = "2099-08-01T00:00:00+08:00"
	invalid.RemindAt = now.Add(3 * time.Hour).Format(time.RFC3339)
	if _, err := s.UpsertDateSetting(invalid, owner, now); err != nil {
		t.Fatalf("invalid date update: %v", err)
	}
	if len(s.dateReminderDeliveries) != 0 {
		t.Fatal("changed reminder retained stale deliveries")
	}
	input.Version = 2
	input.EndAt = ""
	input.RemindAt = ""
	if _, err := s.UpsertDateSetting(input, owner, now); err != nil {
		t.Fatal(err)
	}
	got, _ = s.BugByID(bug.ID)
	if got.DueDate != "" {
		t.Fatal("clear did not sync business date")
	}
	legacyDue := "2099-09-10"
	if _, err := s.UpdateBug(bug.ID, UpdateBugInput{Title: bug.Title, AssigneeID: owner.ID, DueDate: &legacyDue}, owner); err != nil {
		t.Fatal(err)
	}
	read, _, err := s.DateSettingOrLegacy("bug", bug.ID, "due_date", owner)
	if err != nil || read.EndAt != "2099-09-10T00:00:00+08:00" || read.Version != 4 {
		t.Fatalf("legacy PATCH did not synchronize setting: %+v %v", read, err)
	}
	if _, _, err := s.DateSettingOrLegacy("bug", bug.ID, "custom:unsupported", owner); !errors.Is(err, domain.ErrInvalidDateSetting) {
		t.Fatalf("invalid bug field: %v", err)
	}
}

func TestBugDateSettingSQLAndReminderBuilders(t *testing.T) {
	setting := domain.DateSetting{ID: 5, EntityType: "bug", EntityID: 9, FieldKey: "due_date", EndAt: "2099-09-09T18:00:00+08:00", RemindAt: "2099-09-09T09:00:00+08:00"}
	actor := domain.User{ID: 2}
	read, err := buildDateSettingReadSQL("bug", 9, "due_date", actor)
	if err != nil || !strings.Contains(read, "FROM bugs WHERE id = 9") {
		t.Fatalf("read: %v %s", err, read)
	}
	write, err := buildDateSettingUpsertSQL(setting, 1, actor)
	if err != nil || !strings.Contains(write, "UPDATE bugs SET due_date") || !strings.Contains(write, "entity_type = 'bug'") {
		t.Fatalf("write: %v %s", err, write)
	}
	for _, build := range []func() (string, error){func() (string, error) { return buildResolveDateReminderRecipientsSQL(setting) }, func() (string, error) { return buildEnsureDateReminderDeliveriesSQL(setting, []int64{2}) }, func() (string, error) { return buildMaterializeDateReminderSQL(setting) }} {
		query, err := build()
		if err != nil || !strings.Contains(query, "FROM bugs") {
			t.Fatalf("reminder: %v %s", err, query)
		}
	}
	due, _ := buildDueDateSettingsSQL(time.Now(), 10)
	claim, _ := buildClaimDateReminderDeliveriesSQL(2, 1, "token", time.Now(), time.Minute)
	if !strings.Contains(due, "entity_type = 'bug'") || !strings.Contains(claim, "entity_type = 'bug'") {
		t.Fatal("bug missing from reminder dispatch")
	}
}

func TestBugDateDomainRejectsUnknownField(t *testing.T) {
	_, err := domain.NormalizeDateSetting(domain.DateSettingInput{EntityType: "bug", EntityID: 1, FieldKey: "other"}, time.Now())
	if !errors.Is(err, domain.ErrInvalidDateSetting) {
		t.Fatalf("unknown bug date field: %v", err)
	}
}

func TestBugDateConcurrentVersionAndFallbackRecipient(t *testing.T) {
	s := NewMemoryStore()
	owner, _ := s.Authenticate("alice", "alice123")
	bug, err := s.CreateBug(CreateBugInput{ProjectID: 1, Title: "Concurrent bug date"}, owner)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	input := domain.DateSettingInput{EntityType: "bug", EntityID: bug.ID, FieldKey: "due_date", RemindAt: now.Add(time.Hour).Format(time.RFC3339)}
	results := make(chan error, 2)
	start := make(chan struct{})
	for i := 0; i < 2; i++ {
		go func() { <-start; _, err := s.UpsertDateSetting(input, owner, now); results <- err }()
	}
	close(start)
	succeeded := 0
	for i := 0; i < 2; i++ {
		if err := <-results; err == nil {
			succeeded++
		} else if !errors.Is(err, domain.ErrVersionConflict) {
			t.Fatal(err)
		}
	}
	if succeeded != 1 {
		t.Fatalf("successful concurrent saves: %d", succeeded)
	}
	setting, _, _ := s.DateSetting("bug", bug.ID, "due_date", owner)
	users, err := s.ResolveDateReminderRecipients(setting)
	if err != nil || len(users) != 1 || users[0].ID != owner.ID {
		t.Fatalf("unassigned fallback: %+v %v", users, err)
	}
	bug.Status = domain.BugStatusClosed
	s.bugs[bug.ID] = bug
	due, err := s.DueDateSettings(now.Add(2*time.Hour), 10)
	if err != nil || len(due) != 0 {
		t.Fatalf("closed bug reminders: %+v %v", due, err)
	}
}

func TestBugCompletionDateEditable(t *testing.T) {
	s := NewMemoryStore()
	owner, _ := s.Authenticate("alice", "alice123")
	bug, err := s.CreateBug(CreateBugInput{ProjectID: 1, Title: "Completion date", AssigneeID: owner.ID}, owner)
	if err != nil {
		t.Fatal(err)
	}
	input := domain.DateSettingInput{EntityType: "bug", EntityID: bug.ID, FieldKey: "closed_at", EndAt: "2026-09-08T18:30:00+08:00"}
	saved, err := s.UpsertDateSetting(input, owner, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	got, _ := s.BugByID(bug.ID)
	if got.ClosedAt == nil || got.ClosedAt.Format(time.RFC3339) != input.EndAt {
		t.Fatalf("completion not saved: %+v", got)
	}
	sql, err := buildDateSettingUpsertSQL(saved, 0, owner)
	if err != nil || !strings.Contains(sql, "UPDATE bugs SET closed_at =") || strings.Contains(sql, "UPDATE bugs SET due_date =") {
		t.Fatalf("wrong completion SQL: %v %s", err, sql)
	}
	input.Version = saved.Version
	input.EndAt = ""
	if _, err := s.UpsertDateSetting(input, owner, time.Now()); err != nil {
		t.Fatal(err)
	}
	got, _ = s.BugByID(bug.ID)
	if got.ClosedAt != nil {
		t.Fatal("completion not cleared")
	}
}
