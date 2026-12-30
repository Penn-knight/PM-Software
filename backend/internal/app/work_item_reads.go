package app

import (
	"context"
	"log"
	"net/http"

	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

// Call after the normal project membership check. Additional filter arguments
// still use the list endpoints' full search and filtering semantics.
func (app *App) writeInstrumentView(w http.ResponseWriter, r *http.Request, projectID int64, collection string) bool {
	query := r.URL.Query()
	if len(query) != 1 || query.Get("view") != "instrument" {
		return false
	}
	w.Header().Set("Cache-Control", "private, no-store")
	var result any
	var err error
	if collection == "activity_logs" {
		result, err = app.store.InstrumentBugHistory(r.Context(), projectID)
	} else {
		result, err = app.store.InstrumentItems(r.Context(), projectID, collection)
	}
	if err != nil {
		log.Printf("dashboard %s read failed: project=%d: %v", collection, projectID, err)
		writeError(w, http.StatusServiceUnavailable, "dashboard data temporarily unavailable")
	} else {
		writeJSON(w, http.StatusOK, map[string]any{collection: result})
	}
	return true
}

func (app *App) readProjectStats(w http.ResponseWriter, r *http.Request, projectID, userID int64) (domain.ProjectStats, bool) {
	if reader, ok := app.store.(interface {
		ProjectStatsContext(context.Context, int64) (domain.ProjectStats, error)
	}); ok {
		stats, err := reader.ProjectStatsContext(store.WithTestCaseViewer(r.Context(), userID), projectID)
		if err != nil {
			log.Printf("project stats read failed: project=%d: %v", projectID, err)
			writeError(w, http.StatusServiceUnavailable, "project statistics temporarily unavailable")
			return domain.ProjectStats{}, false
		}
		return stats, true
	}
	return app.store.ProjectStats(projectID), true
}

func (app *App) readTasks(w http.ResponseWriter, r *http.Request, projectID int64) ([]domain.Task, bool) {
	if reader, ok := app.store.(interface {
		ListTasksContext(context.Context, int64) ([]domain.Task, error)
	}); ok {
		tasks, err := reader.ListTasksContext(r.Context(), projectID)
		if err != nil {
			log.Printf("task list read failed: project=%d: %v", projectID, err)
			writeError(w, http.StatusServiceUnavailable, "task data temporarily unavailable")
			return nil, false
		}
		return tasks, true
	}
	return app.store.ListTasks(projectID), true
}

func (app *App) readBugs(w http.ResponseWriter, r *http.Request, projectID int64) ([]domain.Bug, bool) {
	if reader, ok := app.store.(interface {
		ListBugsContext(context.Context, int64) ([]domain.Bug, error)
	}); ok {
		bugs, err := reader.ListBugsContext(r.Context(), projectID)
		if err != nil {
			log.Printf("bug list read failed: project=%d: %v", projectID, err)
			writeError(w, http.StatusServiceUnavailable, "bug data temporarily unavailable")
			return nil, false
		}
		return bugs, true
	}
	return app.store.ListBugs(projectID), true
}

func (app *App) readTaskRelations(w http.ResponseWriter, r *http.Request, task domain.Task) ([]domain.Task, []domain.Bug, []domain.TestCase, bool) {
	if reader, ok := app.store.(interface {
		TaskRelations(context.Context, domain.Task) ([]domain.Task, []domain.Bug, []domain.TestCase, error)
	}); ok {
		subtasks, bugs, cases, err := reader.TaskRelations(r.Context(), task)
		if err != nil {
			log.Printf("task relations read failed: task=%d: %v", task.ID, err)
			writeError(w, http.StatusServiceUnavailable, "task data temporarily unavailable")
			return nil, nil, nil, false
		}
		return subtasks, bugs, cases, true
	}
	tasks, ok := app.readTasks(w, r, task.ProjectID)
	if !ok {
		return nil, nil, nil, false
	}
	bugs, ok := app.readBugs(w, r, task.ProjectID)
	if !ok {
		return nil, nil, nil, false
	}
	return directSubtasks(tasks, task.ID), relatedBugsForTask(task, bugs), app.relatedTestCasesForTask(task), true
}
