package app

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"project-management-system/backend/internal/auth"
	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

type dashboardActivityStore struct {
	store.Store
	t             *testing.T
	limited, full int
}

func (s *dashboardActivityStore) DashboardActivityCandidates(projectID, userID int64, limit int) []domain.ActivityLog {
	s.limited++
	if projectID != 1 || userID != 2 || limit != 20 {
		s.t.Fatalf("unexpected activity scope project=%d viewer=%d limit=%d", projectID, userID, limit)
	}
	return nil
}

func (s *dashboardActivityStore) VisibleActivityLogs(projectID, userID int64) []domain.ActivityLog {
	s.full++
	return s.Store.VisibleActivityLogs(projectID, userID)
}

func TestDashboardLimitsOnlyVisibleSingleProjectActivity(t *testing.T) {
	data := &dashboardActivityStore{Store: store.NewMemoryStore(), t: t}
	tokens := auth.NewTokenService("test")
	token, err := tokens.Sign(auth.Claims{UserID: 2, Username: "alice"})
	if err != nil {
		t.Fatal(err)
	}
	handler := New(data, tokens, "", nil, nil).Routes()
	for _, tc := range []struct {
		path                  string
		status, limited, full int
	}{
		{"?project_id=99999", http.StatusForbidden, 0, 0},
		{"?project_id=1", http.StatusOK, 1, 0},
		{"", http.StatusOK, 0, 1},
	} {
		data.limited, data.full = 0, 0
		req := httptest.NewRequest(http.MethodGet, "/api/v1/dashboard/my-work"+tc.path, nil)
		req.Header.Set("Authorization", "Bearer "+token)
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, req)
		if w.Code != tc.status || data.limited != tc.limited || data.full != tc.full {
			t.Fatalf("%s: status=%d limited=%d full=%d", tc.path, w.Code, data.limited, data.full)
		}
	}
}
