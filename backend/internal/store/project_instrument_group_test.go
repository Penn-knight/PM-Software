package store

import (
	"context"
	"encoding/json"
	"testing"

	"project-management-system/backend/internal/domain"
)

func TestInstrumentGroupQueryFields(t *testing.T) {
	s := &MemoryStore{
		tasks: map[int64]domain.Task{1: {ID: 1, ProjectID: 1, Type: domain.TaskTypeTesting, StartDate: "2026-12-01"}},
		bugs:  map[int64]domain.Bug{2: {ID: 2, ProjectID: 1, Type: "功能", StartDate: "2026-12-02", IsReproducible: true}},
	}
	for _, tc := range []struct {
		collection, workType, startDate string
		reproducible                    bool
	}{
		{"tasks", domain.TaskTypeTesting, "2026-12-01", false},
		{"bugs", "功能", "2026-12-02", true},
	} {
		items, err := s.InstrumentItems(context.Background(), 1, tc.collection)
		if err != nil || len(items) != 1 {
			t.Fatalf("%s: items=%v err=%v", tc.collection, items, err)
		}
		item := items[0]
		if item.WorkType != tc.workType || item.StartDate != tc.startDate || item.IsReproducible != tc.reproducible {
			t.Errorf("%s: incorrect query fields: %+v", tc.collection, item)
		}
		raw, err := json.Marshal(item)
		if err != nil {
			t.Fatal(err)
		}
		item.WorkType, item.StartDate, item.IsReproducible = "", "", false
		public, err := json.Marshal(item)
		if err != nil || string(raw) != string(public) {
			t.Errorf("%s: query fields affected dashboard JSON: %s vs %s, err=%v", tc.collection, raw, public, err)
		}
	}
}
