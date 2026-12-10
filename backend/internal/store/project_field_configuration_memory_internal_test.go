package store

import (
	"testing"

	"project-management-system/backend/internal/domain"
)

func TestMemoryReferencedOptionUsageDetection(t *testing.T) {
	tests := []struct {
		name     string
		target   string
		fieldKey string
		seed     func(*MemoryStore, int64, string)
	}{
		{name: "task status", target: "task", fieldKey: "status", seed: func(store *MemoryStore, projectID int64, value string) {
			store.tasks[int64(len(store.tasks)+1)] = domain.Task{ProjectID: projectID, Status: value}
		}},
		{name: "task priority", target: "task", fieldKey: "priority", seed: func(store *MemoryStore, projectID int64, value string) {
			store.tasks[int64(len(store.tasks)+1)] = domain.Task{ProjectID: projectID, Priority: value}
		}},
		{name: "bug type", target: "bug", fieldKey: "type", seed: func(store *MemoryStore, projectID int64, value string) {
			store.bugs[int64(len(store.bugs)+1)] = domain.Bug{ProjectID: projectID, Type: value}
		}},
		{name: "bug severity", target: "bug", fieldKey: "severity", seed: func(store *MemoryStore, projectID int64, value string) {
			store.bugs[int64(len(store.bugs)+1)] = domain.Bug{ProjectID: projectID, Severity: value}
		}},
		{name: "bug priority", target: "bug", fieldKey: "priority", seed: func(store *MemoryStore, projectID int64, value string) {
			store.bugs[int64(len(store.bugs)+1)] = domain.Bug{ProjectID: projectID, Priority: value}
		}},
		{name: "bug status", target: "bug", fieldKey: "status", seed: func(store *MemoryStore, projectID int64, value string) {
			store.bugs[int64(len(store.bugs)+1)] = domain.Bug{ProjectID: projectID, Status: value}
		}},
		{name: "bug platforms exact element", target: "bug", fieldKey: "platforms", seed: func(store *MemoryStore, projectID int64, value string) {
			store.bugs[int64(len(store.bugs)+1)] = domain.Bug{ProjectID: projectID, Platforms: []string{value}}
		}},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			subject := NewMemoryStore()
			test.seed(subject, 1, "used-value")
			test.seed(subject, 2, "other-project-only")
			if !subject.projectFieldOptionInUseLocked(1, test.target, test.fieldKey, "used-value") {
				t.Fatal("same-project exact value was not detected")
			}
			if subject.projectFieldOptionInUseLocked(1, test.target, test.fieldKey, "other-project-only") {
				t.Fatal("other-project value counted as usage")
			}
			if test.fieldKey == "platforms" && subject.projectFieldOptionInUseLocked(1, test.target, test.fieldKey, "used") {
				t.Fatal("platform substring counted as an exact option match")
			}
		})
	}

	for _, reproducible := range []bool{true, false} {
		name := "false"
		if reproducible {
			name = "true"
		}
		t.Run("bug reproducible "+name, func(t *testing.T) {
			subject := NewMemoryStore()
			subject.bugs[1] = domain.Bug{ProjectID: 1, IsReproducible: reproducible}
			subject.bugs[2] = domain.Bug{ProjectID: 2, IsReproducible: !reproducible}
			if !subject.projectFieldOptionInUseLocked(1, "bug", "reproducible", name) {
				t.Fatalf("same-project reproducible=%v was not detected", reproducible)
			}
			other := "true"
			if reproducible {
				other = "false"
			}
			if subject.projectFieldOptionInUseLocked(1, "bug", "reproducible", other) {
				t.Fatalf("other-project reproducible=%s counted as usage", other)
			}
		})
	}
}
