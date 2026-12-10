package app

import (
	"net/http"
	"project-management-system/backend/internal/store"
)

func (app *App) projectPermissionMatrix(w http.ResponseWriter, r *http.Request, projectID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	if !app.store.CanViewProject(user, projectID) {
		writeError(w, http.StatusForbidden, "project membership required")
		return
	}
	editable := store.PermissionEditableRoles(user.CompanyRole, app.store.CanManageProject(user, projectID))
	respond := func(matrix store.PermissionMatrix) {
		grants, err := app.store.ProjectPermissions(user, projectID)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"permissions": store.PermissionCatalog, "rules": store.PermissionPolicies, "policy_states": store.PermissionPolicyStates(matrix), "matrix": matrix, "editable_roles": editable, "effective_permissions": grants})
	}
	switch r.Method {
	case http.MethodGet:
		matrix, err := app.store.PermissionMatrix(projectID)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		respond(matrix)
	case http.MethodPatch:
		if len(editable) == 0 {
			writeError(w, http.StatusForbidden, "permission management not allowed")
			return
		}
		var input struct {
			Version int64                      `json:"expected_version"`
			Changes map[string]map[string]bool `json:"changes"`
		}
		if decodeJSON(r, &input) != nil || input.Version < 1 || len(input.Changes) == 0 {
			writeError(w, http.StatusBadRequest, "invalid permission settings")
			return
		}
		matrix, err := app.store.SavePermissionMatrix(projectID, input.Version, input.Changes, user)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		respond(matrix)
	default:
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
	}
}
