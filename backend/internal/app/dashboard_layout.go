package app

import "net/http"

func (app *App) dashboardLayout(w http.ResponseWriter, r *http.Request, projectID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	w.Header().Set("Cache-Control", "private, no-store")
	if r.Method != http.MethodGet {
		w.Header().Set("Allow", http.MethodGet)
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	layout, err := app.store.DashboardLayout(r.Context(), projectID, user.ID)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, layout)
}
