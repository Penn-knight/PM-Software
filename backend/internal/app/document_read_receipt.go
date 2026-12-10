package app

import (
	"net/http"
)

func (app *App) documentReadReceipt(w http.ResponseWriter, r *http.Request, projectID, id int64, receiptID string) {
	user, ok := app.projectDocumentUser(w, r, projectID)
	if !ok {
		return
	}
	if r.Method != http.MethodGet && r.Method != http.MethodPut {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	result, err := app.store.DocumentReadReceipt(projectID, id, user.ID, receiptID, r.Method == http.MethodPut)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	w.Header().Set("Cache-Control", "private, no-store")
	writeJSON(w, http.StatusOK, result)
}
