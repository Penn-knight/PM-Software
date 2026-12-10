package docs_test

import (
	"regexp"
	"testing"

	"project-management-system/backend/internal/docs"
)

func TestWorkItemStatusSchemaAcceptsListGroupStatuses(t *testing.T) {
	schemas := docs.OpenAPISpec()["components"].(map[string]any)["schemas"].(map[string]any)
	for _, name := range []string{"Task", "Bug"} {
		t.Run(name, func(t *testing.T) {
			properties := schemas[name].(map[string]any)["properties"].(map[string]any)
			status := properties["status"].(map[string]any)
			accepts := func(value string) bool {
				alternatives := []map[string]any{status}
				if anyOf, ok := status["anyOf"].([]map[string]any); ok {
					alternatives = anyOf
				}
				for _, schema := range alternatives {
					for _, allowed := range stringEnum(schema) {
						if allowed == value {
							return true
						}
					}
					if pattern, ok := schema["pattern"].(string); ok && regexp.MustCompile(pattern).MatchString(value) {
						return true
					}
				}
				return false
			}
			for _, value := range []string{"new", "in_progress", "fixed", "verified", "closed", "deferred", "reopened", "rejected", "group:14"} {
				if !accepts(value) {
					t.Errorf("%s schema rejects a status emitted by the list workflow: %q", name, value)
				}
			}
			for _, value := range []string{"", "group:0", "group:-1", "group:abc", "unrecognized"} {
				if accepts(value) {
					t.Errorf("%s schema accepts an invalid status: %q", name, value)
				}
			}
		})
	}
}

func stringEnum(schema map[string]any) []string {
	values, _ := schema["enum"].([]string)
	return values
}
