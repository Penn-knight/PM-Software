package domain

import (
	"errors"
	"testing"
	"time"
)

func TestWorkCalendarIsWorkdayPrecedenceAndDefaults(t *testing.T) {
	shanghai, err := time.LoadLocation(ChinaTimezone)
	if err != nil {
		t.Fatal(err)
	}
	cases := []struct {
		name string
		date string
		days []WorkCalendarDay
		want bool
	}{
		{name: "ordinary weekday", date: "2026-08-14", want: true},
		{name: "ordinary weekend", date: "2026-08-15", want: false},
		{name: "official holiday", date: "2026-08-14", days: []WorkCalendarDay{{Date: "2026-08-14", Kind: WorkCalendarKindHoliday, Source: WorkCalendarSourceOfficial, Year: 2026}}, want: false},
		{name: "official makeup workday", date: "2026-08-15", days: []WorkCalendarDay{{Date: "2026-08-15", Kind: WorkCalendarKindWorkday, Source: WorkCalendarSourceOfficial, Year: 2026}}, want: true},
		{name: "admin holiday override wins official workday", date: "2026-08-15", days: []WorkCalendarDay{{Date: "2026-08-15", Kind: WorkCalendarKindWorkday, OfficialKind: WorkCalendarKindWorkday, OverrideKind: WorkCalendarKindHoliday, AdminOverride: true, Source: WorkCalendarSourceOfficial, Year: 2026}}, want: false},
		{name: "admin workday override wins official holiday", date: "2026-08-16", days: []WorkCalendarDay{{Date: "2026-08-16", Kind: WorkCalendarKindHoliday, OfficialKind: WorkCalendarKindHoliday, OverrideKind: WorkCalendarKindWorkday, AdminOverride: true, Source: WorkCalendarSourceOfficial, Year: 2026}}, want: true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			date, err := time.ParseInLocation("2006-01-02", tc.date, shanghai)
			if err != nil {
				t.Fatal(err)
			}
			got, err := IsWorkday(date, tc.days)
			if err != nil || got != tc.want {
				t.Fatalf("IsWorkday=%v,%v want %v", got, err, tc.want)
			}
		})
	}
}

func TestWorkCalendarUsesShanghaiCalendarDayAtYearBoundary(t *testing.T) {
	instant := time.Date(2025, 12, 31, 16, 30, 0, 0, time.UTC) // 2026-01-01 00:30 in Shanghai.
	days := []WorkCalendarDay{{Date: "2026-01-01", Kind: WorkCalendarKindHoliday, Source: WorkCalendarSourceOfficial, Year: 2026}}
	got, err := IsWorkday(instant, days)
	if err != nil || got {
		t.Fatalf("IsWorkday=%v,%v want Shanghai holiday", got, err)
	}
}

func TestWorkCalendarRejectsInvalidDateKindYearAndDuplicateRows(t *testing.T) {
	validDate := time.Date(2026, 8, 13, 0, 0, 0, 0, time.UTC)
	for name, tc := range map[string]struct {
		date time.Time
		days []WorkCalendarDay
	}{
		"zero date":              {date: time.Time{}},
		"invalid exception date": {date: validDate, days: []WorkCalendarDay{{Date: "2026-02-30", Kind: WorkCalendarKindHoliday, Year: 2026}}},
		"invalid kind":           {date: validDate, days: []WorkCalendarDay{{Date: "2026-08-13", Kind: "vacation", Year: 2026}}},
		"invalid override kind":  {date: validDate, days: []WorkCalendarDay{{Date: "2026-08-13", Kind: WorkCalendarKindHoliday, OverrideKind: "vacation", AdminOverride: true, Year: 2026}}},
		"year mismatch":          {date: validDate, days: []WorkCalendarDay{{Date: "2026-08-13", Kind: WorkCalendarKindHoliday, Year: 2025}}},
		"duplicate date":         {date: validDate, days: []WorkCalendarDay{{Date: "2026-08-13", Kind: WorkCalendarKindHoliday, Year: 2026}, {Date: "2026-08-13", Kind: WorkCalendarKindWorkday, Year: 2026}}},
	} {
		t.Run(name, func(t *testing.T) {
			if _, err := IsWorkday(tc.date, tc.days); !errors.Is(err, ErrInvalidWorkCalendarDay) {
				t.Fatalf("error=%v", err)
			}
		})
	}
}

func TestWorkCalendarDayJSONContractFieldsRemainStable(t *testing.T) {
	day := WorkCalendarDay{Date: "2026-10-01", Kind: WorkCalendarKindHoliday, OfficialKind: WorkCalendarKindHoliday, OverrideKind: WorkCalendarKindWorkday, Source: WorkCalendarSourceOfficial, SourceRef: "notice-2026", Year: 2026, AdminOverride: true, UpdatedBy: 7}
	if day.EffectiveKind() != WorkCalendarKindWorkday {
		t.Fatalf("EffectiveKind=%q", day.EffectiveKind())
	}
	day.OverrideKind, day.AdminOverride = "", false
	if day.EffectiveKind() != WorkCalendarKindHoliday {
		t.Fatalf("official reveal=%q", day.EffectiveKind())
	}
}
