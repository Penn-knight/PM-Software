package main

import (
	"strings"
	"testing"
)

func TestLoadConfigUsesLocalDefaults(t *testing.T) {
	config, err := loadConfig(mapEnv(nil))
	if err != nil {
		t.Fatalf("loadConfig() error = %v", err)
	}
	if config.Addr != ":8080" {
		t.Fatalf("Addr = %q, want :8080", config.Addr)
	}
	if config.TokenSecret != defaultTokenSecret {
		t.Fatalf("TokenSecret = %q, want default token secret", config.TokenSecret)
	}
	if config.Production {
		t.Fatal("Production = true, want false")
	}
	if config.PublicBaseURL != nil {
		t.Fatal("PublicBaseURL should be unset by default")
	}
}

func TestLoadPublicBaseURL(t *testing.T) {
	for input, want := range map[string]string{
		" https://pm.example.com ":    "https://pm.example.com/",
		"http://192.0.2.10:8080/app/": "http://192.0.2.10:8080/app/",
	} {
		config, err := loadConfig(mapEnv(map[string]string{"PUBLIC_BASE_URL": input}))
		if err != nil || config.PublicBaseURL == nil || config.PublicBaseURL.String() != want {
			t.Fatalf("configured site %q: got %v, err %v", input, config.PublicBaseURL, err)
		}
	}
	for _, bad := range []string{"pm.example.com", "//pm.example.com", "ftp://pm.example.com", "http://:8080", "http://user:password@pm.example.com", "https://pm.example.com/?token=secret", "https://pm.example.com/#fragment"} {
		if _, err := loadConfig(mapEnv(map[string]string{"PUBLIC_BASE_URL": bad})); err == nil {
			t.Errorf("unexpectedly accepted %q", bad)
		}
	}
}

func TestLoadConfigRejectsProductionDefaultTokenSecret(t *testing.T) {
	tests := []struct {
		name string
		env  map[string]string
	}{
		{
			name: "missing token secret",
			env: map[string]string{
				"APP_ENV": "production",
			},
		},
		{
			name: "explicit default token secret",
			env: map[string]string{
				"ENV":          "production",
				"TOKEN_SECRET": defaultTokenSecret,
			},
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			_, err := loadConfig(mapEnv(test.env))
			if err == nil {
				t.Fatal("loadConfig() error = nil, want production TOKEN_SECRET rejection")
			}
			if !strings.Contains(err.Error(), "TOKEN_SECRET") {
				t.Fatalf("loadConfig() error = %q, want TOKEN_SECRET detail", err)
			}
		})
	}
}

func TestLoadConfigAcceptsProductionCustomTokenSecret(t *testing.T) {
	config, err := loadConfig(mapEnv(map[string]string{
		"APP_ENV":      "production",
		"TOKEN_SECRET": "change-me-to-a-long-random-value",
		"BACKEND_ADDR": ":9090",
		"DATABASE_DSN": "app:secret@tcp(db:3306)/project_management",
	}))
	if err != nil {
		t.Fatalf("loadConfig() error = %v", err)
	}
	if !config.Production {
		t.Fatal("Production = false, want true")
	}
	if config.TokenSecret != "change-me-to-a-long-random-value" {
		t.Fatalf("TokenSecret = %q, want custom token secret", config.TokenSecret)
	}
	if config.Addr != ":9090" {
		t.Fatalf("Addr = %q, want :9090", config.Addr)
	}
}

func TestLoadConfigRequiresDatabaseDSN(t *testing.T) {
	_, err := loadConfig(mapEnv(map[string]string{
		"REQUIRE_DATABASE": "true",
	}))
	if err == nil {
		t.Fatal("loadConfig() error = nil, want required DATABASE_DSN rejection")
	}
	if !strings.Contains(err.Error(), "DATABASE_DSN") {
		t.Fatalf("loadConfig() error = %q, want DATABASE_DSN detail", err)
	}
}

func TestLoadConfigAcceptsRequiredDatabase(t *testing.T) {
	config, err := loadConfig(mapEnv(map[string]string{
		"REQUIRE_DATABASE": "true",
		"DATABASE_DSN":     "project_app:secret@tcp(127.0.0.1:3306)/project_management",
	}))
	if err != nil {
		t.Fatalf("loadConfig() error = %v", err)
	}
	if !config.RequireDatabase {
		t.Fatal("RequireDatabase = false, want true")
	}
	if config.DatabaseDSN == "" {
		t.Fatal("DatabaseDSN is empty, want configured DSN")
	}
}

func mapEnv(values map[string]string) func(string) string {
	return func(key string) string {
		return values[key]
	}
}

func TestProductionCannotFallBackToMemoryStore(t *testing.T) {
	_, err := loadConfig(mapEnv(map[string]string{
		"APP_ENV": "production", "TOKEN_SECRET": "test-non-default-secret",
	}))
	if err == nil || !strings.Contains(err.Error(), "DATABASE_DSN") {
		t.Fatalf("expected production database requirement, got %v", err)
	}
}
