package app_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"project-management-system/backend/internal/app"
	"project-management-system/backend/internal/auth"
	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

func activityWait(t *testing.T, server http.Handler, path, token string) (<-chan *httptest.ResponseRecorder, context.CancelFunc) {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	r := httptest.NewRequest(http.MethodGet, path, nil).WithContext(ctx)
	r.Header.Set("Authorization", "Bearer "+token)
	done := make(chan *httptest.ResponseRecorder, 1)
	go func() { w := httptest.NewRecorder(); server.ServeHTTP(w, r); done <- w }()
	return done, cancel
}

func TestActivityChangesWakeAfterAnotherAccountWritesAndStayIsolated(t *testing.T) {
	server := app.NewTestServer()
	reader := login(t, server, "alice", "alice123")
	writer := login(t, server, "admin", "admin123")
	for _, kind := range []string{"task", "bug"} {
		t.Run(kind, func(t *testing.T) {
			path := "/api/v1/projects/1/activity-changes?kind=" + kind
			cursor := getJSON(t, server, path, reader)["latest_id"].(float64)
			done, _ := activityWait(t, server, fmt.Sprintf("%s&after_id=%.0f", path, cursor), reader)
			select {
			case <-done:
				t.Fatal("idle reader returned without a change")
			case <-time.After(20 * time.Millisecond):
			}
			// An unrelated module write wakes internal waiters but must not notify this reader.
			if kind == "task" {
				postJSON(t, server, "/api/v1/projects/1/bugs", map[string]any{"title": "other module", "type": "功能", "severity": "major", "priority": "P2"}, writer)
			} else {
				postJSON(t, server, "/api/v1/projects/1/task-view-activity", map[string]any{"scope": "list"}, writer)
			}
			select {
			case <-done:
				t.Fatal("unrelated module exposed a change")
			case <-time.After(20 * time.Millisecond):
			}
			if kind == "task" {
				postJSON(t, server, "/api/v1/projects/1/task-view-activity", map[string]any{"scope": "detail"}, writer)
			} else {
				postJSON(t, server, "/api/v1/projects/1/bugs", map[string]any{"title": "live update", "type": "功能", "severity": "major", "priority": "P2"}, writer)
			}
			select {
			case response := <-done:
				if response.Code != http.StatusOK {
					t.Fatal(response.Code, response.Body.String())
				}
				var body map[string]int64
				if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil {
					t.Fatal(err)
				}
				if body["latest_id"] <= int64(cursor) {
					t.Fatal("cursor did not advance", body)
				}
				if response.Header().Get("Cache-Control") != "no-store" {
					t.Fatal("cursor must not be cached")
				}
			case <-time.After(time.Second):
				t.Fatal("write did not wake reader immediately")
			}
		})
	}
}

func TestActivityChangesAuthValidationAndCancellation(t *testing.T) {
	server := app.NewTestServer()
	reader := login(t, server, "alice", "alice123")
	path := "/api/v1/projects/1/activity-changes?kind=task"
	for _, tc := range []struct {
		path, token string
		status      int
	}{
		{path, "", 401}, {"/api/v1/projects/9999/activity-changes?kind=task", reader, 403},
		{path + "&after_id=-1", reader, 400}, {path + "&after_id=bad", reader, 400},
		{"/api/v1/projects/1/activity-changes?kind=secret", reader, 400},
	} {
		if response := request(t, server, http.MethodGet, tc.path, nil, tc.token); response.Code != tc.status {
			t.Fatal(tc.path, response.Code)
		}
	}
	cursor := getJSON(t, server, path, reader)["latest_id"].(float64)
	done, cancel := activityWait(t, server, fmt.Sprintf("%s&after_id=%.0f", path, cursor), reader)
	cancel()
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("cancelled reader leaked")
	}
	if response := request(t, server, http.MethodPost, path, nil, reader); response.Code != 405 {
		t.Fatal(response.Code)
	}
}

func TestActivityChangesRecheckMembershipWhileWaiting(t *testing.T) {
	data := store.NewMemoryStore()
	bob, _ := data.Authenticate("bob", "bob123")
	member, err := data.AddProjectMember(store.AddProjectMemberInput{ProjectID: 1, UserID: bob.ID, Role: domain.ProjectRoleDeveloper})
	if err != nil {
		t.Fatal(err)
	}
	server := app.New(data, auth.NewTokenService("activity-test"), "", nil, nil).Routes()
	reader := login(t, server, "bob", "bob123")
	owner := login(t, server, "alice", "alice123")
	path := "/api/v1/projects/1/activity-changes?kind=task"
	cursor := getJSON(t, server, path, reader)["latest_id"].(float64)
	done, _ := activityWait(t, server, fmt.Sprintf("%s&after_id=%.0f", path, cursor), reader)
	select {
	case <-done:
		t.Fatal("reader did not wait")
	case <-time.After(20 * time.Millisecond):
	}
	response := request(t, server, http.MethodDelete, fmt.Sprintf("/api/v1/projects/1/members/%d", member.ID), nil, owner)
	if response.Code != http.StatusOK {
		t.Fatal(response.Code, response.Body.String())
	}
	select {
	case result := <-done:
		if result.Code != http.StatusForbidden {
			t.Fatal(result.Code, result.Body.String())
		}
	case <-time.After(time.Second):
		t.Fatal("removed member retained waiting access")
	}
}
