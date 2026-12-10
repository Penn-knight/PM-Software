package app

import (
	"net/http"

	"project-management-system/backend/internal/store"
)

func (app *App) taskDisclosures(w http.ResponseWriter, r *http.Request, projectID int64) {
	actor, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	if !app.store.CanViewProject(actor, projectID) {
		writeError(w, http.StatusForbidden, "project membership required")
		return
	}
	w.Header().Set("Cache-Control", "private, no-store")
	switch r.Method {
	case http.MethodGet:
		items, err := app.store.ExpandedTaskDisclosures(actor.ID, projectID)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"expanded": items})
	case http.MethodPut:
		var input struct {
			store.TaskDisclosure
			Expanded *bool `json:"expanded"`
		}
		if decodeJSON(r, &input) != nil || input.Expanded == nil ||
			!(input.Kind == "group" && input.ListID > 0 && input.ItemID >= 0 ||
				input.Kind == "parent" && input.ListID == 0 && input.ItemID > 0) {
			writeError(w, http.StatusBadRequest, "invalid task disclosure")
			return
		}
		if err := app.store.SetTaskDisclosure(actor.ID, projectID, input.TaskDisclosure, *input.Expanded); err != nil {
			writeStoreError(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	default:
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
	}
}
