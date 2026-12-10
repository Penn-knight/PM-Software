package app

import "net/http"

func (app *App) moveTestCases(w http.ResponseWriter, r *http.Request, projectID int64) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	actor, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	if !app.store.CanManageTestCases(actor, projectID) {
		writeError(w, http.StatusForbidden, "project test case permission required")
		return
	}
	var input struct {
		IDs         []int64 `json:"ids"`
		Destination string  `json:"destination"`
	}
	if err := decodeJSON(r, &input); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	cases, err := app.store.MoveTestCases(projectID, input.IDs, input.Destination, actor)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"test_cases": cases})
}
