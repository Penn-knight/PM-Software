package app

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"project-management-system/backend/internal/auth"
	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

type unavailableWorkItems struct{ store.Store }

func (s unavailableWorkItems) ListTasksContext(context.Context, int64) ([]domain.Task, error) {
	return nil, errors.New("private database details")
}
func (s unavailableWorkItems) ListBugsContext(context.Context, int64) ([]domain.Bug, error) {
	return nil, errors.New("private database details")
}
func (s unavailableWorkItems) ProjectStatsContext(context.Context, int64) (domain.ProjectStats, error) {
	return domain.ProjectStats{}, errors.New("private database details")
}

func TestWorkItemHTTPReadFailureIsNotAnEmptySuccess(t *testing.T) {
	tokens := auth.NewTokenService("test")
	a := New(unavailableWorkItems{store.NewMemoryStore()}, tokens, "", nil, nil)
	token, err := tokens.Sign(auth.Claims{UserID: 2, Username: "alice"})
	if err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{"tasks", "bugs", "tasks/export.csv", "bugs/export.csv", "stats", "report"} {
		r := httptest.NewRequest(http.MethodGet, "/api/v1/projects/1/"+path, nil)
		r.Header.Set("Authorization", "Bearer "+token)
		w := httptest.NewRecorder()
		a.Routes().ServeHTTP(w, r)
		if w.Code != http.StatusServiceUnavailable || strings.Contains(w.Body.String(), "private database details") {
			t.Fatalf("%s: status=%d body=%s", path, w.Code, w.Body.String())
		}
	}
}
