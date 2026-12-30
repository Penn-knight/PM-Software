package app

import (
	"errors"
	"io"
	"net/http"
	"os"
	"strconv"
	"strings"
	"unicode/utf8"

	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

func (app *App) documentVersions(w http.ResponseWriter, r *http.Request, projectID, id int64, parts []string) {
	file, ok := app.officeFile(w, r, projectID, id)
	if !ok {
		return
	}
	user, item := file.User, file.Item
	canRestore := file.Access.CanManage
	w.Header().Set("Cache-Control", "private, no-store")
	if len(parts) == 0 && r.Method == http.MethodPost {
		var input struct{ Revision, Label string }
		if err := decodeJSON(r, &input); err != nil || input.Revision == "" || strings.TrimSpace(input.Label) == "" || utf8.RuneCountInString(input.Label) > 1000 {
			writeError(w, http.StatusBadRequest, "请输入有效的版本名称")
			return
		}
		if !file.Access.CanEdit {
			writeError(w, http.StatusForbidden, "没有保存版本的权限")
			return
		}
		if err := app.store.NameDocumentVersion(projectID, id, input.Revision, strings.TrimSpace(input.Label), user); err != nil {
			writeStoreError(w, err)
			return
		}
		writeJSON(w, http.StatusCreated, map[string]bool{"ok": true})
		return
	}
	if len(parts) == 1 && parts[0] == "next-name" && r.Method == http.MethodGet {
		count, err := app.store.CountNamedDocumentVersions(projectID, id)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]int64{"number": count + 1})
		return
	}
	if len(parts) == 0 && r.Method == http.MethodGet {
		before, ok := parseOptionalIntQuery(w, r.URL.Query().Get("before"), "before")
		if !ok {
			return
		}
		const size = 30
		versions, err := app.store.ListDocumentVersions(projectID, id, before, size+1)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		var next int64
		if len(versions) > size {
			versions = versions[:size]
			next = versions[size-1].ID
		}
		var summary store.SheetRevisionSummary
		if strings.HasSuffix(strings.ToLower(item.FileName), ".xlsx") {
			summary, err = app.store.DocumentRevisionChanges(projectID, id, item.StorageKey)
			if err != nil {
				writeStoreError(w, err)
				return
			}
		}
		writeJSON(w, http.StatusOK, map[string]any{"versions": versions, "before": next, "revision": item.StorageKey, "can_restore": canRestore, "changes": summary.Changes, "change_author_id": summary.ChangeAuthorID})
		return
	}
	if len(parts) != 2 {
		http.NotFound(w, r)
		return
	}
	versionID, err := strconv.ParseInt(parts[0], 10, 64)
	if err != nil || versionID <= 0 {
		http.NotFound(w, r)
		return
	}
	download := r.Method == http.MethodGet && parts[1] == "download"
	restore := r.Method == http.MethodPost && parts[1] == "restore"
	if !download && !restore {
		http.NotFound(w, r)
		return
	}
	if restore && !canRestore {
		writeError(w, http.StatusForbidden, "没有恢复此文档的权限")
		return
	}
	version, err := app.store.DocumentVersionByID(projectID, id, versionID)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	if download {
		app.streamAttachment(w, r, domain.Attachment{ID: id, FileName: version.FileName, ContentType: version.ContentType, StorageKey: version.StorageKey})
		return
	}
	if isInternetShortcut(version.FileName) != isInternetShortcut(item.FileName) {
		writeError(w, http.StatusConflict, "快捷方式与文档格式不同，请下载历史文件")
		return
	}
	var input struct {
		Revision string `json:"revision"`
	}
	if err := decodeJSON(r, &input); err != nil || input.Revision == "" {
		writeError(w, http.StatusBadRequest, "缺少当前版本")
		return
	}
	if input.Revision != item.StorageKey {
		writeError(w, http.StatusConflict, "文件已有新版本，请重新打开历史版本")
		return
	}
	reader, err := app.openArchivedDocument(r, version.StorageKey)
	if err != nil {
		writeError(w, http.StatusNotFound, "历史文件读取失败")
		return
	}
	defer reader.Close()
	data, err := io.ReadAll(io.LimitReader(reader, version.FileSize+1))
	if err != nil || int64(len(data)) != version.FileSize {
		writeError(w, http.StatusInternalServerError, "历史文件读取不完整")
		return
	}
	var changes []store.SheetVersionChange
	if strings.HasSuffix(strings.ToLower(item.FileName), ".xlsx") {
		old, err := app.store.DocumentEditorContent(projectID, id, item.StorageKey)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		restored, err := app.store.DocumentEditorContent(projectID, id, version.StorageKey)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		changes = sheetVersionChanges(old, restored, nil)
	}
	staged, status, message := app.stageAttachmentBytes(item.FileName, data, projectID, projectID)
	if status != 0 {
		writeError(w, status, message)
		return
	}
	update := store.CreateAttachmentInput{StorageKey: staged.Input.StorageKey, FileSize: staged.Input.FileSize, ContentType: version.ContentType, SheetChanges: changes}
	if err := app.store.RestoreDocument(projectID, id, item.StorageKey, version.StorageKey, update, user); err != nil {
		if errors.Is(err, store.ErrVersionConflict) || errors.Is(err, store.ErrNotFound) || errors.Is(err, store.ErrUnauthorized) {
			staged.cleanup()
		}
		if errors.Is(err, store.ErrVersionConflict) {
			writeError(w, http.StatusConflict, "文件已有新版本，请重新打开历史版本")
		} else {
			writeStoreError(w, err)
		}
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"revision": update.StorageKey})
}

func (app *App) openArchivedDocument(r *http.Request, key string) (io.ReadCloser, error) {
	if app.minio != nil {
		resp, err := app.minio.OpenObject(r.Context(), key, "", "")
		if err == nil {
			return resp.Body, nil
		}
		if r.Context().Err() != nil {
			return nil, r.Context().Err()
		}
	}
	path, err := localAttachmentPath(key)
	if err != nil {
		return nil, err
	}
	return os.Open(path)
}
