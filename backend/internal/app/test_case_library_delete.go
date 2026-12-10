package app

import "net/http"

func (app *App) deleteProjectTestCases(w http.ResponseWriter, r *http.Request, projectID int64, generated bool) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	actor, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	var input struct {
		IDs []int64 `json:"ids"`
	}
	if err := decodeJSON(r, &input); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	cases, err := app.store.DeleteTestCaseBatch(projectID, input.IDs, actor, generated)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"test_cases": cases})
}
