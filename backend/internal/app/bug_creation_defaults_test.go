package app

import (
	"slices"
	"testing"

	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

func TestBugCreationUsesActiveProjectOptions(t *testing.T) {
	options := func(ids ...string) []domain.ProjectFieldOption {
		var result []domain.ProjectFieldOption
		for _, id := range ids {
			result = append(result, domain.ProjectFieldOption{ID: id, Active: true})
		}
		return result
	}
	configs := store.DefaultProjectFieldConfigurations(1)
	var basic store.CreateBugInput
	applyBugCreationOptions(&basic, configs, nil)
	if basic.Type != "功能" || basic.Severity != "major" || basic.Priority != "P2" || basic.IsReproducible || !slices.Equal(basic.Platforms, []string{"iOS", "Android", "PC"}) {
		t.Fatalf("default project options: %+v", basic)
	}
	for i := range configs {
		if configs[i].Target != "bug" {
			continue
		}
		switch configs[i].FieldKey {
		case "type":
			configs[i].Options = append([]domain.ProjectFieldOption{{ID: "功能"}}, options("custom_option_type")...)
		case "severity":
			configs[i].Options = options("minor")
		case "priority":
			configs[i].Options = options("P3")
		case "reproducible":
			configs[i].Options = options("true")
		case "platforms":
			configs[i].Options = append([]domain.ProjectFieldOption{{ID: "iOS"}}, options("PC", "extra_platform")...)
		}
	}
	var fallback store.CreateBugInput
	applyBugCreationOptions(&fallback, configs, nil)
	if fallback.Type != "custom_option_type" || fallback.Priority != "P3" || fallback.Severity != "minor" || !fallback.IsReproducible || !slices.Equal(fallback.Platforms, []string{"PC"}) {
		t.Fatalf("active options: %+v", fallback)
	}
	var cleared store.CreateBugInput
	applyBugCreationOptions(&cleared, configs, workCreateFields{"type": nil, "platforms": nil, "is_reproducible": nil})
	if cleared.Type != "" || cleared.Platforms != nil || cleared.IsReproducible {
		t.Fatalf("explicit clears were overridden: %+v", cleared)
	}
	extraOnly := []domain.ProjectFieldConfiguration{{Target: "bug", FieldKey: "platforms", Options: options("extra_platform")}}
	applyBugCreationOptions(&cleared, extraOnly, nil)
	if len(cleared.Platforms) != 0 {
		t.Fatalf("unexpected automatic assignment to a custom platform: %v", cleared.Platforms)
	}
}

func TestDefaultBugVersionRespectsListAndFieldOptions(t *testing.T) {
	versions := []domain.ProjectVersion{
		{ID: 3, Name: "1.8.0.0", Status: domain.ProjectStatusActive},
		{ID: 8, Name: "更新", Status: domain.ProjectStatusActive},
		{ID: 14, Name: "未来", Status: domain.ProjectStatusPlanning},
		{ID: 16, Name: "归档", Status: domain.ProjectStatusArchived},
	}
	for _, tc := range []struct {
		list    string
		allowed []string
		want    int64
	}{
		{"1.8.0.0版本", nil, 3},
		{"未关联清单", nil, 0},
		{"", nil, 0},
		{"归档", nil, 0},
		{"未来", nil, 14},
		{"1.8.0.0版本", []string{"更新", "未来"}, 0},
		{"清单", []string{"未来", "归档"}, 0},
		{"1.8.0.0版本", []string{"1.8.0.0"}, 3},
		{"清单", []string{"归档", "尚未建立"}, 0},
		{"清单", []string{}, 0},
	} {
		var definitions []domain.TaskCustomFieldDefinition
		if tc.allowed != nil {
			definitions = append(definitions, domain.TaskCustomFieldDefinition{Title: "版本", FieldType: "single-select", Options: tc.allowed})
		}
		if got := defaultBugVersionID(versions, definitions, tc.list); got != tc.want {
			t.Fatalf("list %q, allowed %v: got %d, want %d", tc.list, tc.allowed, got, tc.want)
		}
	}
}
