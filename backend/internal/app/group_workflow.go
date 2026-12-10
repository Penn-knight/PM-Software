package app

import (
	"net/http"

	"project-management-system/backend/internal/store"
)

func (app *App) groupWorkflowResource(w http.ResponseWriter, r *http.Request, projectID int64, target string) {
	if target != "task" && target != "bug" {
		writeError(w, http.StatusBadRequest, "invalid workflow target")
		return
	}
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	switch r.Method {
	case http.MethodGet:
		if r.URL.Query().Get("include") == "matrix" {
			matrix, err := app.store.GroupWorkflowMatrix(projectID, target, user)
			if err != nil {
				writeStoreError(w, err)
				return
			}
			writeJSON(w, http.StatusOK, map[string]any{
				"workflow": matrix.Workflow, "can_manage": matrix.CanManage,
				target + "_lists": matrix.Lists, target + "_groups": matrix.Groups,
			})
			return
		}
		workflow, err := app.store.GroupWorkflow(projectID, target, user)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"workflow": workflow, "can_manage": app.store.HasProjectPermission(user, projectID, "admin:workflow")})
	case http.MethodPatch:
		r.Body = http.MaxBytesReader(w, r.Body, 512*1024)
		var input struct {
			ExpectedVersion *int64                     `json:"expected_version"`
			Blocked         *[]store.GroupWorkflowEdge `json:"blocked"`
		}
		if err := decodeJSON(r, &input); err != nil || input.ExpectedVersion == nil || *input.ExpectedVersion < 1 || input.Blocked == nil {
			writeError(w, http.StatusBadRequest, "invalid workflow rules")
			return
		}
		workflow, err := app.store.UpdateGroupWorkflow(projectID, target, store.UpdateGroupWorkflowInput{ExpectedVersion: *input.ExpectedVersion, Blocked: *input.Blocked}, user)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"workflow": workflow})
	default:
		w.Header().Set("Allow", "GET, PATCH")
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
	}
}
