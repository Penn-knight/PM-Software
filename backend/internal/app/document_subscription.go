package app

import (
	"net/http"
	"strconv"
)

func (app *App) documentNotifications(w http.ResponseWriter, r *http.Request, projectID, id int64) {
	query := r.URL.Query()
	if r.Method == http.MethodGet && query.Get("view") == "badge" {
		user, ok := app.currentUser(w, r)
		if !ok {
			return
		}
		cursor := query.Get("after_id")
		afterID, err := strconv.ParseInt(cursor, 10, 64)
		if cursor != "" && (err != nil || afterID < 0) {
			writeError(w, http.StatusBadRequest, "无效的通知编号")
			return
		}
		badge, err := app.store.DocumentNotificationBadge(projectID, id, user.ID, afterID)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		w.Header().Set("Cache-Control", "private, no-store")
		writeJSON(w, http.StatusOK, badge)
		return
	}
	file, ok := app.officeFile(w, r, projectID, id)
	if !ok {
		return
	}
	var input struct {
		IDs []int64 `json:"ids"`
	}
	switch r.Method {
	case http.MethodGet:
	case http.MethodPost:
		if decodeJSON(r, &input) != nil || len(input.IDs) == 0 || len(input.IDs) > 500 {
			writeError(w, 400, "请选择 1 至 500 条通知")
			return
		}
		for _, n := range input.IDs {
			if n <= 0 {
				writeError(w, 400, "无效的通知编号")
				return
			}
		}
	default:
		writeError(w, 405, "method not allowed")
		return
	}
	rows, err := app.store.DocumentNotifications(projectID, id, file.User.ID, input.IDs)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	w.Header().Set("Cache-Control", "private, no-store")
	if r.Method == http.MethodPost {
		writeJSON(w, 200, map[string]bool{"ok": true})
		return
	}
	writeJSON(w, 200, map[string]any{"notifications": rows})
}

func (app *App) documentSubscription(w http.ResponseWriter, r *http.Request, projectID, id int64, topic string) {
	user, ok := app.projectDocumentUser(w, r, projectID)
	if !ok {
		return
	}
	var input struct {
		Subscribed *bool `json:"subscribed"`
	}
	switch r.Method {
	case http.MethodGet:
	case http.MethodPut:
		if err := decodeJSON(r, &input); err != nil || input.Subscribed == nil {
			writeError(w, http.StatusBadRequest, "请选择文档通知设置")
			return
		}
	default:
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	value, err := app.store.DocumentSubscription(projectID, id, user.ID, topic, input.Subscribed)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	w.Header().Set("Cache-Control", "private, no-store")
	writeJSON(w, http.StatusOK, map[string]bool{"subscribed": value})
}
