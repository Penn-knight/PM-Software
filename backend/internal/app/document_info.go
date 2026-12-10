package app

import (
	"net/http"
	"regexp"
	"strconv"

	"project-management-system/backend/internal/domain"
)

var sheetVisitID = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

func (app *App) documentInfo(w http.ResponseWriter, r *http.Request, projectID, id int64, action string) {
	user, ok := app.projectDocumentUser(w, r, projectID)
	if !ok {
		return
	}
	file, ok := app.store.AttachmentByID(id)
	_, supported := editableFileFormat(file.FileName)
	if !ok || file.ProjectID != projectID || file.TargetType != "document" || !supported {
		writeError(w, 404, "文档不存在")
		return
	}
	app.serveSheetInfo(w, r, file, user.ID, action)
}

func (app *App) serveSheetInfo(w http.ResponseWriter, r *http.Request, file domain.Attachment, userID int64, action string) {
	w.Header().Set("Cache-Control", "private, no-store")
	if action == "visits" && r.Method == http.MethodPost {
		var input struct {
			OpenID  string `json:"open_id"`
			Visitor string `json:"visitor"`
		}
		if decodeJSON(r, &input) != nil || !sheetVisitID.MatchString(input.OpenID) || (userID == 0 && !sheetVisitID.MatchString(input.Visitor)) {
			writeError(w, 400, "无效的访问标识")
			return
		}
		viewer := "u:" + strconv.FormatInt(userID, 10)
		if userID == 0 {
			viewer = "g:" + input.Visitor
		}
		if err := app.store.RecordDocumentVisit(file, input.OpenID, viewer, userID); err != nil {
			writeStoreError(w, err)
			return
		}
		writeJSON(w, 200, map[string]bool{"ok": true})
		return
	}
	if action == "visitors" && userID != 0 && (r.Method == http.MethodGet || r.Method == http.MethodPut || r.Method == http.MethodDelete) {
		if r.Method != http.MethodGet {
			var input struct {
				OpenID string `json:"open_id"`
			}
			if decodeJSON(r, &input) != nil || !sheetVisitID.MatchString(input.OpenID) {
				writeError(w, 400, "无效的访问标识")
				return
			}
			if err := app.store.UpdateDocumentPresence(file, userID, input.OpenID, r.Method == http.MethodPut); err != nil {
				writeStoreError(w, err)
				return
			}
			if r.Method == http.MethodDelete {
				writeJSON(w, 200, map[string]bool{"ok": true})
				return
			}
		}
		visitors, err := app.store.RecentDocumentVisitors(file, userID)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		writeJSON(w, 200, map[string]any{"visitors": visitors})
		return
	}
	if action == "info" && r.Method == http.MethodGet {
		stats, err := app.store.DocumentVisitStats(file)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		result := map[string]any{"visits": stats, "file_name": file.FileName, "file_size": file.FileSize, "created_at": file.CreatedAt}
		if userID != 0 {
			if owner, found := app.store.UserByID(file.UploadedBy); found {
				name := owner.DisplayName
				if name == "" {
					name = owner.Username
				}
				result["owner"] = name
			}
			settings, err := app.store.VisitPrivacy(userID, nil, nil)
			if err != nil {
				writeStoreError(w, err)
				return
			}
			result["privacy"] = settings
		}
		writeJSON(w, 200, result)
		return
	}
	if action == "visit-privacy" && userID != 0 && r.Method == http.MethodPatch {
		var input struct {
			RecordVisits *bool `json:"record_visits"`
			ShowAvatar   *bool `json:"show_avatar"`
		}
		if decodeJSON(r, &input) != nil || (input.RecordVisits == nil && input.ShowAvatar == nil) {
			writeError(w, 400, "请选择隐私设置")
			return
		}
		settings, err := app.store.VisitPrivacy(userID, input.RecordVisits, input.ShowAvatar)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		writeJSON(w, 200, settings)
		return
	}
	writeError(w, 405, "method not allowed")
}
