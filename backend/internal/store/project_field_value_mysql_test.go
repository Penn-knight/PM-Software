package store

import (
	"strings"
	"testing"
)

func TestProjectFieldValueMySQLGuardUsesVersionAndActiveExactID(t *testing.T) {
	configuration := DefaultProjectFieldConfigurations(42)[1]
	configuration.Version = 7
	sql, err := buildProjectFieldOptionGuardSQL(configuration, "custom-'quote-7f", false, "priority")
	if err != nil {
		t.Fatal(err)
	}
	for _, fragment := range []string{
		"project_field_configurations", "version = 7", "JSON_TABLE", "option_row.active = TRUE", "option_row.id = CONVERT(0x",
		"USING utf8mb4) COLLATE utf8mb4_bin",
	} {
		if !strings.Contains(sql, fragment) {
			t.Fatalf("guard missing %q:\n%s", fragment, sql)
		}
	}
	if strings.Contains(sql, "custom-'quote-7f") {
		t.Fatalf("custom id was interpolated as text:\n%s", sql)
	}
}

func TestProjectFieldValueMySQLDefaultGuardRejectsConcurrentConfigurationInsert(t *testing.T) {
	configuration := DefaultProjectFieldConfigurations(42)[1]
	sql, err := buildProjectFieldOptionGuardSQL(configuration, "P2", true, "priority")
	if err != nil {
		t.Fatal(err)
	}
	for _, fragment := range []string{"NOT EXISTS", "project_field_configurations", "priority = CONVERT(0x", " OR "} {
		if !strings.Contains(sql, fragment) {
			t.Fatalf("default guard missing %q:\n%s", fragment, sql)
		}
	}
}
