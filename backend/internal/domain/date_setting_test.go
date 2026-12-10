package domain

import (
	"errors"
	"go/ast"
	"go/parser"
	"go/token"
	"path/filepath"
	"reflect"
	"strconv"
	"testing"
	"time"
)

func TestDateSettingEmbedsTimezoneDatabase(t *testing.T) {
	filename := filepath.Join("date_setting.go")
	file, err := parser.ParseFile(token.NewFileSet(), filename, nil, parser.ImportsOnly)
	if err != nil {
		t.Fatalf("parse %s: %v", filename, err)
	}

	found := false
	ast.Inspect(file, func(node ast.Node) bool {
		spec, ok := node.(*ast.ImportSpec)
		if !ok {
			return true
		}
		path, err := strconv.Unquote(spec.Path.Value)
		if err != nil {
			t.Fatalf("unquote import %s: %v", spec.Path.Value, err)
		}
		found = path == "time/tzdata" && spec.Name != nil && spec.Name.Name == "_"
		return !found
	})

	if !found {
		t.Fatal(`date_setting.go must blank-import "time/tzdata" so named timezones work without OS tzdata`)
	}
}

func TestDateSettingVersionConflictSentinel(t *testing.T) {
	if ErrVersionConflict == nil {
		t.Fatal("ErrVersionConflict must be a stable sentinel error")
	}
	if !errors.Is(ErrVersionConflict, ErrVersionConflict) {
		t.Fatal("errors.Is must identify ErrVersionConflict")
	}
	if ErrVersionConflict.Error() != "date setting version conflict" {
		t.Fatalf("ErrVersionConflict message = %q", ErrVersionConflict.Error())
	}
}

func TestDateSettingVersionContractAndActorIsolation(t *testing.T) {
	settingVersion, ok := reflect.TypeOf(DateSetting{}).FieldByName("Version")
	if !ok || settingVersion.Type.Kind() != reflect.Int64 {
		t.Fatalf("DateSetting.Version type = %v, want int64", settingVersion.Type)
	}

	inputType := reflect.TypeOf(DateSettingInput{})
	inputVersion, ok := inputType.FieldByName("Version")
	if !ok || inputVersion.Type.Kind() != reflect.Int64 {
		t.Fatalf("DateSettingInput.Version type = %v, want int64", inputVersion.Type)
	}
	if _, ok := inputType.FieldByName("SetBy"); ok {
		t.Fatal("DateSettingInput must not expose SetBy; the actor is injected by the store")
	}
}

func TestNormalizeDateSettingValidInputs(t *testing.T) {
	now := mustParseTime(t, "2026-08-12T10:00:00+08:00")

	tests := []struct {
		name       string
		input      DateSettingInput
		wantStart  string
		wantEnd    string
		wantRemind string
	}{
		{
			name:  "all date values may be empty",
			input: validDateSettingInput(),
		},
		{
			name:       "independent future reminder",
			input:      withDateValues(validDateSettingInput(), "", "", "2026-08-12T10:01"),
			wantRemind: "2026-08-12T10:01:00+08:00",
		},
		{
			name:      "start only",
			input:     withDateValues(validDateSettingInput(), "2026-08-12T09:30", "", ""),
			wantStart: "2026-08-12T09:30:00+08:00",
		},
		{
			name:      "end equal to start",
			input:     withDateValues(validDateSettingInput(), "2026-08-12T09:30", "2026-08-12T09:30", ""),
			wantStart: "2026-08-12T09:30:00+08:00",
			wantEnd:   "2026-08-12T09:30:00+08:00",
		},
		{
			name:    "end only",
			input:   withDateValues(validDateSettingInput(), "", "2026-08-13T18:00", ""),
			wantEnd: "2026-08-13T18:00:00+08:00",
		},
		{
			name:       "range and reminder use exact China standard time",
			input:      withDateValues(validDateSettingInput(), "2026-08-12T09:00", "2026-08-12T18:00", "2026-08-12T17:30"),
			wantStart:  "2026-08-12T09:00:00+08:00",
			wantEnd:    "2026-08-12T18:00:00+08:00",
			wantRemind: "2026-08-12T17:30:00+08:00",
		},
		{
			name:       "RFC3339 values normalize into China standard time",
			input:      withDateValues(validDateSettingInput(), "2026-08-12T01:00:00Z", "2026-08-12T02:00:00Z", "2026-08-12T03:00:00Z"),
			wantStart:  "2026-08-12T09:00:00+08:00",
			wantEnd:    "2026-08-12T10:00:00+08:00",
			wantRemind: "2026-08-12T11:00:00+08:00",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := NormalizeDateSetting(tt.input, now)
			if err != nil {
				t.Fatalf("NormalizeDateSetting() error = %v", err)
			}
			if got.EntityType != tt.input.EntityType || got.EntityID != tt.input.EntityID || got.FieldKey != tt.input.FieldKey {
				t.Fatalf("identity = (%q, %d, %q), want (%q, %d, %q)", got.EntityType, got.EntityID, got.FieldKey, tt.input.EntityType, tt.input.EntityID, tt.input.FieldKey)
			}
			if got.StartAt != tt.wantStart || got.EndAt != tt.wantEnd || got.RemindAt != tt.wantRemind {
				t.Fatalf("dates = (%q, %q, %q), want (%q, %q, %q)", got.StartAt, got.EndAt, got.RemindAt, tt.wantStart, tt.wantEnd, tt.wantRemind)
			}
			if got.Timezone != ChinaTimezone {
				t.Fatalf("Timezone = %q, want %q", got.Timezone, ChinaTimezone)
			}
			if got.SetBy != 0 {
				t.Fatalf("SetBy = %d, want zero until injected by the store", got.SetBy)
			}
			if got.Version != tt.input.Version {
				t.Fatalf("Version = %d, want %d", got.Version, tt.input.Version)
			}
			wantTimestamp := now.In(mustChinaLocation(t))
			if !got.CreatedAt.Equal(wantTimestamp) || !got.UpdatedAt.Equal(wantTimestamp) {
				t.Fatalf("timestamps = (%s, %s), want %s", got.CreatedAt, got.UpdatedAt, wantTimestamp)
			}
		})
	}
}

func TestNormalizeDateSettingRejectsInvalidInputs(t *testing.T) {
	now := mustParseTime(t, "2026-08-12T10:00:00+08:00")

	tests := []struct {
		name    string
		input   DateSettingInput
		wantErr error
	}{
		{name: "empty entity type", input: mutateDateSettingInput(validDateSettingInput(), func(in *DateSettingInput) { in.EntityType = " " }), wantErr: ErrInvalidDateSetting},
		{name: "non-positive entity id", input: mutateDateSettingInput(validDateSettingInput(), func(in *DateSettingInput) { in.EntityID = 0 }), wantErr: ErrInvalidDateSetting},
		{name: "empty field key", input: mutateDateSettingInput(validDateSettingInput(), func(in *DateSettingInput) { in.FieldKey = "" }), wantErr: ErrInvalidDateSetting},
		{name: "malformed start", input: withDateValues(validDateSettingInput(), "2026/08/12 09:00", "", ""), wantErr: ErrInvalidDateSetting},
		{name: "malformed end", input: withDateValues(validDateSettingInput(), "", "not-a-date", ""), wantErr: ErrInvalidDateSetting},
		{name: "time without date", input: withDateValues(validDateSettingInput(), "15:04", "", ""), wantErr: ErrInvalidDateSetting},
		{name: "end before start", input: withDateValues(validDateSettingInput(), "2026-08-13T09:00", "2026-08-12T18:00", ""), wantErr: nil},
		{name: "past reminder", input: withDateValues(validDateSettingInput(), "", "", "2026-08-12T09:59"), wantErr: nil},
		{name: "reminder equal to now", input: withDateValues(validDateSettingInput(), "", "", "2026-08-12T10:00"), wantErr: nil},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			_, err := NormalizeDateSetting(tt.input, now)
			if !errors.Is(err, tt.wantErr) {
				t.Fatalf("NormalizeDateSetting() error = %v, want errors.Is(_, %v)", err, tt.wantErr)
			}
		})
	}
}

func TestNormalizeDateSettingChinaTimezoneHasNoDST(t *testing.T) {
	now := mustParseTime(t, "2026-01-01T00:00:00+08:00")
	tests := []struct {
		name  string
		local string
	}{
		{name: "winter", local: "2026-01-15T12:00"},
		{name: "summer", local: "2026-07-15T12:00"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := NormalizeDateSetting(withDateValues(validDateSettingInput(), tt.local, "", ""), now)
			if err != nil {
				t.Fatalf("NormalizeDateSetting() error = %v", err)
			}
			if got.StartAt != tt.local+":00+08:00" {
				t.Fatalf("StartAt = %q, want fixed +08:00 offset", got.StartAt)
			}
		})
	}
}

func validDateSettingInput() DateSettingInput {
	return DateSettingInput{
		EntityType: "task",
		EntityID:   42,
		FieldKey:   "due_date",
		Version:    5,
	}
}

func withDateValues(input DateSettingInput, start, end, remind string) DateSettingInput {
	input.StartAt = start
	input.EndAt = end
	input.RemindAt = remind
	return input
}

func mutateDateSettingInput(input DateSettingInput, mutate func(*DateSettingInput)) DateSettingInput {
	mutate(&input)
	return input
}

func mustParseTime(t *testing.T, value string) time.Time {
	t.Helper()
	parsed, err := time.Parse(time.RFC3339, value)
	if err != nil {
		t.Fatalf("parse test time %q: %v", value, err)
	}
	return parsed
}

func mustChinaLocation(t *testing.T) *time.Location {
	t.Helper()
	location, err := time.LoadLocation(ChinaTimezone)
	if err != nil {
		t.Fatalf("load China timezone: %v", err)
	}
	return location
}
