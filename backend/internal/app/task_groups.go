package app

import (
	"net/http"
	"project-management-system/backend/internal/domain"
	"strconv"
)

func (app *App) projectTaskGroups(w http.ResponseWriter, r *http.Request, projectID int64) {
	actor, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	if !app.store.CanViewProject(actor, projectID) {
		writeError(w, http.StatusForbidden, "project membership required")
		return
	}
	switch r.Method {
	case http.MethodGet:
		groups, err := app.store.ListTaskGroups(projectID, actor)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"task_groups": groups})
	case http.MethodPost:
		var input domain.TaskGroup
		if decodeJSON(r, &input) != nil {
			writeError(w, http.StatusBadRequest, "invalid json")
			return
		}
		group, err := app.store.CreateTaskGroup(projectID, input.TaskListID, input.Name, actor)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		writeJSON(w, http.StatusCreated, map[string]any{"task_group": group})
	default:
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
	}
}

func (app *App) projectTaskGroupAction(w http.ResponseWriter, r *http.Request, projectID int64, key string) {
	actor, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	if !app.store.CanViewProject(actor, projectID) {
		writeError(w, 403, "project membership required")
		return
	}
	if key == "ungrouped" && r.Method == http.MethodPost {
		var input struct {
			TaskListID int64 `json:"task_list_id"`
		}
		if decodeJSON(r, &input) != nil {
			writeError(w, 400, "invalid json")
			return
		}
		if err := app.store.AdoptUngroupedTasks(projectID, input.TaskListID, actor); err != nil {
			writeStoreError(w, err)
			return
		}
		writeJSON(w, 200, map[string]any{"ok": true})
		return
	}
	if key == "order" && r.Method == http.MethodPut {
		var input struct {
			TaskListID int64   `json:"task_list_id"`
			IDs        []int64 `json:"ids"`
		}
		if decodeJSON(r, &input) != nil {
			writeError(w, 400, "invalid json")
			return
		}
		if err := app.store.ReorderTaskGroups(projectID, input.TaskListID, input.IDs, actor); err != nil {
			writeStoreError(w, err)
			return
		}
		groups, err := app.store.ListTaskGroups(projectID, actor)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		writeJSON(w, 200, map[string]any{"task_groups": groups})
		return
	}
	id, err := strconv.ParseInt(key, 10, 64)
	if err != nil || id <= 0 {
		writeError(w, 400, "invalid group id")
		return
	}
	switch r.Method {
	case http.MethodPatch:
		var input struct {
			Name string `json:"name"`
		}
		if decodeJSON(r, &input) != nil {
			writeError(w, 400, "invalid json")
			return
		}
		group, err := app.store.UpdateTaskGroup(projectID, id, input.Name, actor)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		writeJSON(w, 200, map[string]any{"task_group": group})
	case http.MethodDelete:
		if err := app.store.DeleteTaskGroup(projectID, id, actor); err != nil {
			writeStoreError(w, err)
			return
		}
		writeJSON(w, 200, map[string]any{"deleted": true})
	default:
		writeError(w, 405, "method not allowed")
	}
}
