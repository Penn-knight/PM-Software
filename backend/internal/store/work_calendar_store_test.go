package store_test

import (
	"errors"
	"testing"
	"time"

	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

func TestMemoryWorkCalendarOfficialUpsertOverrideAndClear(t *testing.T) {
	subject := store.NewMemoryStore()
	admin := mustAuthenticate(t, subject, "admin", "admin123")
	alice := mustAuthenticate(t, subject, "alice", "alice123")
	official := domain.WorkCalendarDay{Date: "2026-10-01", Kind: domain.WorkCalendarKindHoliday, Source: domain.WorkCalendarSourceOfficial, SourceRef: "gov-notice", Year: 2026}
	if _, err := subject.UpsertOfficialWorkCalendar([]domain.WorkCalendarDay{official}); err != nil {
		t.Fatal(err)
	}
	if _, err := subject.SetWorkCalendarOverride("2026-10-01", domain.WorkCalendarKindWorkday, admin); err != nil {
		t.Fatal(err)
	}
	updatedOfficial := official
	updatedOfficial.Kind = domain.WorkCalendarKindWorkday
	updatedOfficial.SourceRef = "gov-correction"
	if _, err := subject.UpsertOfficialWorkCalendar([]domain.WorkCalendarDay{updatedOfficial}); err != nil {
		t.Fatal(err)
	}
	days, err := subject.ListWorkCalendarYear(2026)
	if err != nil || len(days) != 1 {
		t.Fatalf("days=%v err=%v", days, err)
	}
	if !days[0].AdminOverride || days[0].OverrideKind != domain.WorkCalendarKindWorkday || days[0].OfficialKind != domain.WorkCalendarKindWorkday || days[0].SourceRef != "gov-correction" {
		t.Fatalf("official sync overwrote override or projection=%+v", days[0])
	}
	if _, err := subject.ClearWorkCalendarOverride("2026-10-01", admin); err != nil {
		t.Fatal(err)
	}
	days, _ = subject.ListWorkCalendarYear(2026)
	if days[0].AdminOverride || days[0].OverrideKind != "" || days[0].EffectiveKind() != domain.WorkCalendarKindWorkday {
		t.Fatalf("clear did not reveal official=%+v", days[0])
	}
	if _, err := subject.SetWorkCalendarOverride("2026-10-02", domain.WorkCalendarKindHoliday, alice); !errors.Is(err, store.ErrUnauthorized) {
		t.Fatalf("nonadmin set=%v", err)
	}
	if _, err := subject.ClearWorkCalendarOverride("2026-10-01", alice); !errors.Is(err, store.ErrUnauthorized) {
		t.Fatalf("nonadmin clear=%v", err)
	}
}

func TestMemoryWorkCalendarValidatesDateYearKindAndSorts(t *testing.T) {
	subject := store.NewMemoryStore()
	admin := mustAuthenticate(t, subject, "admin", "admin123")
	for _, day := range []domain.WorkCalendarDay{{Date: "2026-10-03", Kind: domain.WorkCalendarKindWorkday, Source: domain.WorkCalendarSourceOfficial, Year: 2026}, {Date: "2026-01-01", Kind: domain.WorkCalendarKindHoliday, Source: domain.WorkCalendarSourceOfficial, Year: 2026}} {
		if _, err := subject.UpsertOfficialWorkCalendar([]domain.WorkCalendarDay{day}); err != nil {
			t.Fatal(err)
		}
	}
	days, _ := subject.ListWorkCalendarYear(2026)
	if len(days) != 2 || days[0].Date != "2026-01-01" || days[1].Date != "2026-10-03" {
		t.Fatalf("sort=%v", days)
	}
	for _, tc := range []struct{ date, kind string }{{"2026-02-30", domain.WorkCalendarKindHoliday}, {"2025-12-31", "vacation"}} {
		if _, err := subject.SetWorkCalendarOverride(tc.date, tc.kind, admin); !errors.Is(err, domain.ErrInvalidWorkCalendarDay) {
			t.Fatalf("invalid %v err=%v", tc, err)
		}
	}
	if _, err := subject.ListWorkCalendarYear(999); !errors.Is(err, domain.ErrInvalidWorkCalendarDay) {
		t.Fatalf("invalid year=%v", err)
	}
	_ = time.Now()
}
