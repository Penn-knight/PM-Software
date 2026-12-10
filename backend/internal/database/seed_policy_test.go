package database

import (
	"strings"
	"testing"
)

func TestProductionMigrationNeverEnablesDemoAccounts(t *testing.T) {
	for _, key := range []string{"APP_ENV", "ENV"} {
		t.Run(key, func(t *testing.T) {
			t.Setenv("APP_ENV", "")
			t.Setenv("ENV", "")
			t.Setenv(key, " Production ")
			if !strings.HasPrefix(migrationSQL([]byte("SELECT 1;")), "SET @pm_seed_demo_data = 0;\n") {
				t.Fatal("production migration enabled demo accounts")
			}
		})
	}
}
