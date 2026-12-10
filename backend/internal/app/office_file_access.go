package app

import (
	"net/http"

	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

type officeFileContext struct {
	User   domain.User
	Item   domain.Attachment
	Access store.DocumentAccess
}

type officeFileKey struct{}

// The same request can reach the editor, a download or a file-specific action.
// Only keep the decision for that one request so revocations apply on refresh.
func (app *App) officeFile(w http.ResponseWriter, r *http.Request, projectID, id int64) (officeFileContext, bool) {
	if file, ok := r.Context().Value(officeFileKey{}).(officeFileContext); ok && file.Item.ID == id && file.Item.ProjectID == projectID {
		return file, true
	}
	user, ok := app.currentUser(w, r)
	if !ok {
		return officeFileContext{}, false
	}
	item, found := app.store.AttachmentByID(id)
	if !found || item.TargetType != "document" || item.ProjectID != projectID {
		writeError(w, http.StatusNotFound, "文件不存在或无访问权限")
		return officeFileContext{}, false
	}
	access, ok := app.readableOfficeFile(w, item, user)
	return officeFileContext{User: user, Item: item, Access: access}, ok
}

func (app *App) readableOfficeFile(w http.ResponseWriter, item domain.Attachment, user domain.User) (store.DocumentAccess, bool) {
	w.Header().Set("Cache-Control", "private, no-store")
	access, err := app.store.DocumentResourceAccess(item.ProjectID, item.ID, "", user.ID)
	if err != nil {
		writeStoreError(w, err)
		return store.DocumentAccess{}, false
	}
	if !access.CanRead {
		writeError(w, http.StatusNotFound, "文件不存在或无访问权限")
		return store.DocumentAccess{}, false
	}
	return access, true
}
