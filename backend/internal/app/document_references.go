package app

import (
	"net/http"
	"net/url"
	"strings"

	"project-management-system/backend/internal/store"
)

func (app *App) documentReferences(w http.ResponseWriter, r *http.Request, projectID, id int64) {
	file, ok := app.officeFile(w, r, projectID, id)
	if !ok {
		return
	}
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	host := r.Host
	if origin, err := url.Parse(r.Header.Get("Origin")); err == nil && (origin.Scheme == "http" || origin.Scheme == "https") && origin.Host != "" {
		host = origin.Host
	}
	refs, err := app.store.DocumentReferences(projectID, id, strings.ToLower(host))
	if err != nil {
		writeStoreError(w, err)
		return
	}
	if len(refs.References)+len(refs.Outgoing) > 0 {
		visible, _, err := app.store.DocumentLibraryAccess(projectID, file.User.ID)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		filter := func(items []store.ReferencedDocument) []store.ReferencedDocument {
			allowed := items[:0]
			for _, item := range items {
				if visible[item.ID].CanRead {
					allowed = append(allowed, item)
				}
			}
			return allowed
		}
		refs.References, refs.Outgoing = filter(refs.References), filter(refs.Outgoing)
	}
	w.Header().Set("Cache-Control", "private, no-store")
	writeJSON(w, http.StatusOK, refs)
}
