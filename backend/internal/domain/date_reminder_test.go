package domain

import (
	"errors"
	"testing"
	"time"
)

func TestDateReminderDeliveryPendingClaimedDisplayedLifecycle(t *testing.T) {
	now := time.Date(2026, 8, 12, 10, 0, 0, 0, time.UTC)
	pending := DateReminderDelivery{
		ID: 7, DateSettingID: 11, ReceiverID: 23,
		DueAt: now.Add(-time.Minute), Status: DateReminderDeliveryPending,
		CreatedAt: now.Add(-time.Hour), UpdatedAt: now.Add(-time.Hour),
	}

	claimed, err := ClaimDateReminderDelivery(pending, "claim-a", now, time.Minute)
	if err != nil {
		t.Fatalf("ClaimDateReminderDelivery() error = %v", err)
	}
	if claimed.Status != DateReminderDeliveryClaimed || claimed.ClaimToken != "claim-a" {
		t.Fatalf("claimed delivery = %#v", claimed)
	}
	if claimed.ClaimedAt == nil || !claimed.ClaimedAt.Equal(now) || !claimed.UpdatedAt.Equal(now) {
		t.Fatalf("claimed timestamps = claimed:%v updated:%v", claimed.ClaimedAt, claimed.UpdatedAt)
	}
	if pending.Status != DateReminderDeliveryPending || pending.ClaimToken != "" || pending.ClaimedAt != nil {
		t.Fatalf("transition mutated input = %#v", pending)
	}

	displayedAt := now.Add(10 * time.Second)
	displayed, err := DisplayDateReminderDelivery(claimed, "claim-a", displayedAt, 24*time.Hour)
	if err != nil {
		t.Fatalf("DisplayDateReminderDelivery() error = %v", err)
	}
	if displayed.Status != DateReminderDeliveryDisplayed {
		t.Fatalf("Status = %q, want %q", displayed.Status, DateReminderDeliveryDisplayed)
	}
	if displayed.DisplayedAt == nil || !displayed.DisplayedAt.Equal(displayedAt) {
		t.Fatalf("DisplayedAt = %v, want %v", displayed.DisplayedAt, displayedAt)
	}
	wantCleanup := displayedAt.Add(24 * time.Hour)
	if displayed.CleanupAt == nil || !displayed.CleanupAt.Equal(wantCleanup) {
		t.Fatalf("CleanupAt = %v, want %v", displayed.CleanupAt, wantCleanup)
	}
}

func TestDateReminderDeliveryExpiredClaimCanBeReclaimed(t *testing.T) {
	now := time.Date(2026, 8, 12, 10, 0, 0, 0, time.UTC)
	delivery := DateReminderDelivery{Status: DateReminderDeliveryPending, DueAt: now.Add(-time.Minute)}
	claimed, err := ClaimDateReminderDelivery(delivery, "old-token", now, time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := ClaimDateReminderDelivery(claimed, "too-early", now.Add(59*time.Second), time.Minute); !errors.Is(err, ErrInvalidDateReminderTransition) {
		t.Fatalf("unexpired reclaim error = %v, want ErrInvalidDateReminderTransition", err)
	}
	reclaimedAt := now.Add(time.Minute)
	reclaimed, err := ClaimDateReminderDelivery(claimed, "new-token", reclaimedAt, time.Minute)
	if err != nil {
		t.Fatalf("expired reclaim error = %v", err)
	}
	if reclaimed.ClaimToken != "new-token" || reclaimed.ClaimedAt == nil || !reclaimed.ClaimedAt.Equal(reclaimedAt) {
		t.Fatalf("reclaimed delivery = %#v", reclaimed)
	}
	if _, err := DisplayDateReminderDelivery(reclaimed, "old-token", reclaimedAt, time.Hour); !errors.Is(err, ErrDateReminderClaimToken) {
		t.Fatalf("stale token display error = %v, want ErrDateReminderClaimToken", err)
	}
}

func TestDateReminderDeliveryRejectsBackwardInvalidAndWrongTokenTransitions(t *testing.T) {
	now := time.Date(2026, 8, 12, 10, 0, 0, 0, time.UTC)
	pending := DateReminderDelivery{Status: DateReminderDeliveryPending, DueAt: now}
	if _, err := DisplayDateReminderDelivery(pending, "token", now, time.Hour); !errors.Is(err, ErrInvalidDateReminderTransition) {
		t.Fatalf("pending -> displayed error = %v", err)
	}
	if _, err := ClaimDateReminderDelivery(pending, "", now, time.Minute); !errors.Is(err, ErrDateReminderClaimToken) {
		t.Fatalf("empty claim token error = %v", err)
	}
	claimed, err := ClaimDateReminderDelivery(pending, "token", now, time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := DisplayDateReminderDelivery(claimed, "wrong", now, time.Hour); !errors.Is(err, ErrDateReminderClaimToken) {
		t.Fatalf("wrong token error = %v", err)
	}
	if _, err := DisplayDateReminderDelivery(claimed, "token", now, 0); !errors.Is(err, ErrInvalidDateReminderTransition) {
		t.Fatalf("invalid cleanup duration error = %v", err)
	}
	displayed, err := DisplayDateReminderDelivery(claimed, "token", now, time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := ClaimDateReminderDelivery(displayed, "again", now.Add(2*time.Minute), time.Minute); !errors.Is(err, ErrInvalidDateReminderTransition) {
		t.Fatalf("displayed -> claimed error = %v", err)
	}
	if _, err := DisplayDateReminderDelivery(displayed, "token", now.Add(time.Minute), time.Hour); !errors.Is(err, ErrInvalidDateReminderTransition) {
		t.Fatalf("displayed -> displayed error = %v", err)
	}
}

func TestDateReminderDeliveryRejectsExpiredClaimTokenBeforeReclaim(t *testing.T) {
	now := time.Date(2026, 8, 13, 9, 0, 0, 0, time.UTC)
	pending := DateReminderDelivery{Status: DateReminderDeliveryPending, DueAt: now.Add(-time.Minute)}
	claimed, err := ClaimDateReminderDelivery(pending, "old-token", now, time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	if claimed.ClaimExpiresAt == nil || !claimed.ClaimExpiresAt.Equal(now.Add(time.Minute)) {
		t.Fatalf("ClaimExpiresAt=%v", claimed.ClaimExpiresAt)
	}
	if _, err := DisplayDateReminderDelivery(claimed, "old-token", now.Add(time.Minute+time.Nanosecond), time.Hour); !errors.Is(err, ErrDateReminderClaimToken) {
		t.Fatalf("expired ack=%v want claim-token error", err)
	}
}
