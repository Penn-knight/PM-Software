package app

import "net/http"

func (app *App) taskViewActivity(w http.ResponseWriter, r *http.Request, projectID int64) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	actor, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	var input struct {
		Scope string `json:"scope"`
	}
	if decodeJSON(r, &input) != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	if err := app.store.RecordTaskViewChange(projectID, input.Scope, actor); err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"recorded": true})
}
