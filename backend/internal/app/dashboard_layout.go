package app

import (
	"net/http"

	"project-management-system/backend/internal/store"
)

func (app *App) dashboardLayout(w http.ResponseWriter, r *http.Request, projectID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	w.Header().Set("Cache-Control", "private, no-store")
	var layout store.DashboardLayout
	var err error
	switch r.Method {
	case http.MethodGet:
		layout, err = app.store.DashboardLayout(r.Context(), projectID, user.ID)
	case http.MethodPut:
		var input struct {
			ExpectedVersion *int64                `json:"expected_version"`
			Cards           []store.DashboardCard `json:"cards"`
		}
		// Allow all 64 card titles, including JSON-escaped Unicode.
		r.Body = http.MaxBytesReader(w, r.Body, 96<<10)
		if decodeJSON(r, &input) != nil || input.ExpectedVersion == nil {
			writeError(w, http.StatusBadRequest, "invalid dashboard layout")
			return
		}
		layout, err = app.store.SaveDashboardLayout(r.Context(), projectID, user.ID, *input.ExpectedVersion, input.Cards)
	default:
		w.Header().Set("Allow", "GET, PUT")
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, layout)
}
