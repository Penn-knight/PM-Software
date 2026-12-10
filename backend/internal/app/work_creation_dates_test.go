package app

import (
	"testing"
	"time"

	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

func TestWorkCreationDatesUseShanghaiDayAndSevenCalendarDays(t *testing.T) {
	now := time.Date(2026, 12, 31, 16, 5, 0, 0, time.UTC)
	cases := []struct {
		name               string
		start, due         string
		supplied           workCreateFields
		settings           map[string]store.CreateDateSettingInput
		wantStart, wantDue string
	}{
		{name: "Shanghai new year", wantStart: "2027-01-01", wantDue: "2027-01-08"},
		{name: "manual dates", start: "2026-12-01", due: "2026-12-15", wantStart: "2026-12-01", wantDue: "2026-12-15"},
		{name: "explicit start past normal deadline", start: "2027-02-01", wantStart: "2027-02-01", wantDue: "2027-02-01"},
		{name: "intentional empty date", supplied: workCreateFields{"due_date": nil}, wantStart: "2027-01-01"},
		{name: "explicitly cleared via rich controls", settings: map[string]store.CreateDateSettingInput{"start_date": {}, "due_date": {}}},
		{name: "past due requires a valid start", due: "2026-12-20", wantStart: "2027-01-01", wantDue: "2026-12-20"},
		{name: "rich local start past normal deadline", settings: map[string]store.CreateDateSettingInput{
			"start_date": {StartAt: "2027-01-15T18:30:00Z"},
		}, wantStart: "2027-01-16", wantDue: "2027-01-16"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if err := applyWorkCreationDates(&tc.start, &tc.due, tc.supplied, now, tc.settings); err != nil {
				t.Fatal(err)
			}
			if tc.start != tc.wantStart || tc.due != tc.wantDue {
				t.Fatalf("got %q..%q, want %q..%q", tc.start, tc.due, tc.wantStart, tc.wantDue)
			}
			if tc.settings["start_date"].StartAt != "" {
				if tc.settings["due_date"].EndAt != "2027-01-16T23:59:59+08:00" {
					t.Fatalf("generated deadline precedes selected start: %+v", tc.settings)
				}
			}
		})
	}
}

func TestWorkCreationAssigneeRespectsCandidatesAndGrant(t *testing.T) {
	app, data, _ := groupFlowFixture(t)
	admin, _ := data.UserByID(1)
	owner, _ := data.UserByID(2)
	member, _ := data.UserByID(3)
	check := func(actor domain.User, supplied workCreateFields, initial, want int64) {
		t.Helper()
		start, due := "", ""
		id := initial
		if err := app.applyWorkCreationDefaults(actor, 1, "bug", &id, &start, &due, supplied, time.Now(), nil); err != nil {
			t.Fatal(err)
		}
		if id != want {
			t.Fatalf("actor %d, initial %d, supplied %v: assignee = %d, want %d", actor.ID, initial, supplied, id, want)
		}
	}
	check(member, nil, 0, member.ID)
	check(admin, nil, 0, owner.ID) // The company administrator is not a project member.
	check(owner, workCreateFields{"assignee_id": nil}, 0, 0)
	check(owner, workCreateFields{"assignee_id": nil}, member.ID, member.ID)
	matrix, err := data.PermissionMatrix(1)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := data.SavePermissionMatrix(1, matrix.Version, map[string]map[string]bool{
		domain.CompanyRoleMember: {"bug:assign": false},
	}, owner); err != nil {
		t.Fatal(err)
	}
	check(member, nil, 0, 0)
}
