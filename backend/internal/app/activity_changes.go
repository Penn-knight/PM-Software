package app

import (
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"project-management-system/backend/internal/store"
)

// A wake-up carries no project data. Each waiting reader checks its own authorized
// project/module cursor before responding. Closing the channel wakes all readers
// without queues or blocking mutation requests.
type activityChangeSignal struct {
	mu      sync.Mutex
	changed chan struct{}
}

func (s *activityChangeSignal) watch() <-chan struct{} {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.changed == nil {
		s.changed = make(chan struct{})
	}
	return s.changed
}

func (s *activityChangeSignal) notify() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.changed != nil {
		close(s.changed)
	}
	s.changed = make(chan struct{})
}

type activityMutationResponse struct {
	http.ResponseWriter
	status int
}

func (w *activityMutationResponse) Unwrap() http.ResponseWriter { return w.ResponseWriter }
func (w *activityMutationResponse) WriteHeader(status int) {
	if w.status != 0 {
		return
	}
	if status >= 200 {
		w.status = status
	}
	w.ResponseWriter.WriteHeader(status)
}
func (w *activityMutationResponse) Write(body []byte) (int, error) {
	if w.status == 0 {
		w.WriteHeader(http.StatusOK)
	}
	return w.ResponseWriter.Write(body)
}

func (app *App) notifyActivityChanges(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasPrefix(r.URL.Path, "/api/v1/") || (r.Method != http.MethodPost && r.Method != http.MethodPatch && r.Method != http.MethodPut && r.Method != http.MethodDelete) {
			next.ServeHTTP(w, r)
			return
		}
		response := &activityMutationResponse{ResponseWriter: w}
		next.ServeHTTP(response, r)
		if response.status >= 200 && response.status < 300 {
			app.activityChanges.notify()
		}
	})
}

func (app *App) projectActivityChanges(w http.ResponseWriter, r *http.Request, projectID int64) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	kind := r.URL.Query().Get("kind")
	types := []string{"task", "task_list", "task_group", "task_field", "task_view"}
	if kind == "bug" {
		types = []string{"bug", "bug_list", "bug_group"}
	} else if kind != "task" {
		writeError(w, http.StatusBadRequest, "invalid activity kind")
		return
	}
	rawCursor := r.URL.Query().Get("after_id")
	cursor, err := strconv.ParseInt(rawCursor, 10, 64)
	if rawCursor != "" && (err != nil || cursor < 0) {
		writeError(w, http.StatusBadRequest, "invalid activity cursor")
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	timer := time.NewTimer(25 * time.Second)
	defer timer.Stop()
	expired := false
	for {
		// Subscribe before reading so a commit between the query and wait is not lost.
		changed := app.activityChanges.watch()
		if r.Context().Err() != nil {
			return
		}
		user, ok := app.currentUser(w, r)
		if !ok {
			return
		}
		if !app.store.CanViewProject(user, projectID) {
			writeError(w, http.StatusForbidden, "project membership required")
			return
		}
		page, err := app.store.ListActivityPage(store.ActivityPageFilter{ProjectIDs: []int64{projectID}, TargetTypes: types, Limit: 1})
		if err != nil {
			writeError(w, http.StatusInternalServerError, "activity changes could not be loaded")
			return
		}
		latest := int64(0)
		if len(page.Logs) > 0 {
			latest = page.Logs[0].ID
		}
		if rawCursor == "" || latest != cursor || expired {
			writeJSON(w, http.StatusOK, map[string]int64{"latest_id": latest})
			return
		}
		select {
		case <-r.Context().Done():
			return
		case <-timer.C:
			expired = true
		case <-changed:
		}
	}
}
