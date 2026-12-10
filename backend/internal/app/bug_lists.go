package app

import (
	"net/http"
	"project-management-system/backend/internal/store"
	"strconv"
)

func (app *App) projectBugLists(w http.ResponseWriter, r *http.Request, projectID int64, parts []string) {
	actor, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	if !app.store.CanViewProject(actor, projectID) {
		writeError(w, 403, "project membership required")
		return
	}
	if len(parts) == 0 && r.Method == http.MethodGet {
		lists, err := app.store.ListBugLists(projectID, actor)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		writeJSON(w, 200, map[string]any{"bug_lists": lists})
		return
	}
	if r.Method != http.MethodDelete && !app.store.HasProjectPermission(actor, projectID, "bug:list_manage") {
		writeError(w, 403, "仅企业管理员和项目拥有者可以创建或重命名清单")
		return
	}
	if r.Method == http.MethodDelete && !app.store.CanCreateBug(actor, projectID) {
		writeError(w, 403, "project bug permission required")
		return
	}
	if len(parts) == 0 && r.Method == http.MethodPost {
		var input store.CreateBugListInput
		if decodeJSON(r, &input) != nil {
			writeError(w, 400, "invalid json")
			return
		}
		input.ProjectID = projectID
		list, err := app.store.CreateBugList(input, actor)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		writeJSON(w, 201, map[string]any{"bug_list": list})
		return
	}
	if len(parts) != 1 {
		writeError(w, 405, "method not allowed")
		return
	}
	id, err := strconv.ParseInt(parts[0], 10, 64)
	if err != nil || id <= 0 {
		writeError(w, 400, "invalid list id")
		return
	}
	switch r.Method {
	case http.MethodPatch:
		var input store.UpdateBugListInput
		if decodeJSON(r, &input) != nil {
			writeError(w, 400, "invalid json")
			return
		}
		list, err := app.store.UpdateBugList(projectID, id, input, actor)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		writeJSON(w, 200, map[string]any{"bug_list": list})
	case http.MethodDelete:
		if err := app.store.DeleteBugList(projectID, id, actor); err != nil {
			writeStoreError(w, err)
			return
		}
		writeJSON(w, 200, map[string]any{"deleted": true})
	default:
		writeError(w, 405, "method not allowed")
	}
}
