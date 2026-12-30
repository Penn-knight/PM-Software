package app

import (
	"errors"
	"io"
	"net/http"
	"path/filepath"
	"strconv"
	"strings"

	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

func (app *App) projectDocumentUser(w http.ResponseWriter, r *http.Request, projectID int64) (domain.User, bool) {
	if file, ok := r.Context().Value(officeFileKey{}).(officeFileContext); ok && file.Item.ProjectID == projectID {
		return file.User, true
	}
	user, ok := app.currentUser(w, r)
	if !ok {
		return domain.User{}, false
	}
	if _, found := app.store.ProjectByID(projectID); !found {
		writeError(w, http.StatusNotFound, "project not found")
		return domain.User{}, false
	}
	if !app.store.CanViewProject(user, projectID) {
		writeError(w, http.StatusForbidden, "project membership required")
		return domain.User{}, false
	}
	return user, true
}

func (app *App) canUploadDocument(user domain.User, projectID int64) bool {
	grants, err := app.store.ProjectPermissions(user, projectID)
	return err == nil && grants["task:create"] && grants["policy:document-upload"]
}

func (app *App) projectDocuments(w http.ResponseWriter, r *http.Request, projectID int64) {
	user, ok := app.projectDocumentUser(w, r, projectID)
	if !ok {
		return
	}
	if r.Method == http.MethodGet {
		w.Header().Set("Cache-Control", "private, no-store")
		access, folders, err := app.store.DocumentLibraryAccess(projectID, user.ID)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		paths := visibleFolderPaths(folders, user.ID)
		for i := range folders {
			folders[i].Path = paths[folders[i].Path]
		}
		type libraryItem struct {
			domain.Attachment
			Access store.DocumentAccess `json:"access"`
		}
		files := make([]libraryItem, 0, len(access))
		for _, item := range app.store.ListProjectAttachments(projectID, "document") {
			if grant := access[item.ID]; grant.CanRead {
				path, visible := paths[item.DocumentPath]
				switch {
				case item.OwnerProjectRoot && item.UploadedBy == user.ID && !strings.HasPrefix(path, "project/"):
					item.DocumentPath = "project"
				case !visible, (path == "" || path == "project") && item.UploadedBy != user.ID:
					// Root files have no parent grant. A recipient sees a direct share
					// in their shared library, including files with legacy empty paths.
					item.DocumentPath = "shared"
				case path == "":
					item.DocumentPath = "project"
				default:
					item.DocumentPath = path
				}
				files = append(files, libraryItem{item, grant})
			}
		}
		result := map[string]any{"documents": files, "folders": folders}
		if r.URL.Query().Get("library") == "1" {
			marks, err := app.store.DocumentMarks(projectID, user.ID)
			if err != nil {
				writeStoreError(w, err)
				return
			}
			visibleMarks := make([]store.DocumentLibraryMark, 0, len(marks))
			for _, mark := range marks {
				if path, visible := paths[mark.Folder]; access[mark.DocumentID].CanRead && visible {
					mark.Folder = path
					visibleMarks = append(visibleMarks, mark)
				}
			}
			result["marks"] = visibleMarks
			grants, err := app.store.ProjectPermissions(user, projectID)
			if err != nil {
				writeStoreError(w, err)
				return
			}
			result["manage_own"] = true
			result["manage_all"] = false
			result["can_template"] = grants["policy:document-upload"] && grants["task:create"]
			result["can_create_root"] = result["can_template"]
		}
		writeJSON(w, http.StatusOK, result)
		return
	}
	if r.Method == http.MethodPatch || r.Method == http.MethodDelete {
		var input struct {
			ID     int64  `json:"id"`
			Folder string `json:"folder"`
			Name   string `json:"name"`
		}
		if err := decodeJSON(r, &input); err != nil {
			writeError(w, http.StatusBadRequest, "invalid json")
			return
		}
		if input.ID == 0 && !userDocumentFolder(input.Folder) {
			writeError(w, 400, "请选择文件夹")
			return
		}
		if input.ID == 0 {
			path, found := app.resolveDocumentFolder(w, projectID, input.Folder, user)
			if !found {
				return
			}
			input.Folder = path
		}
		access, err := app.store.DocumentResourceAccess(projectID, input.ID, input.Folder, user.ID)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		if !access.CanRead {
			writeError(w, 404, "文件或文件夹不存在")
			return
		}
		if r.Method == http.MethodDelete && !access.CanDelete || r.Method == http.MethodPatch && !access.CanManage {
			writeError(w, 403, "无权执行此文件操作")
			return
		}
		if err := app.store.ManageDocument(projectID, input.ID, input.Folder, input.Name, r.Method == http.MethodDelete, user); err != nil {
			writeStoreError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
		return
	}
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	target := domain.Attachment{ProjectID: projectID}
	var canReplaceShortcut bool
	if raw := r.URL.Query().Get("replace_id"); raw != "" {
		replaceID, err := strconv.ParseInt(raw, 10, 64)
		if err != nil || replaceID <= 0 {
			writeError(w, http.StatusBadRequest, "invalid replace_id")
			return
		}
		file, found := app.officeFile(w, r, projectID, replaceID)
		if !found {
			return
		}
		if !file.Access.CanEdit {
			writeError(w, http.StatusForbidden, "document update access required")
			return
		}
		target = file.Item
		canReplaceShortcut = target.UploadedBy == user.ID && file.Access.CanManage
	}
	path, validFolder := documentFolder(r.URL.Query().Get("folder"))
	if !validFolder {
		writeError(w, http.StatusBadRequest, "invalid document folder")
		return
	}
	if target.ID == 0 {
		var ok bool
		path, ok = app.resolveDocumentFolder(w, projectID, path, user)
		if !ok || !app.documentDestination(w, projectID, path, user) {
			return
		}
		target.DocumentPath = path
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxMultipartUploadSize)
	defer func() {
		if r.MultipartForm != nil {
			_ = r.MultipartForm.RemoveAll()
		}
	}()
	if err := r.ParseMultipartForm(maxMultipartUploadSize); err != nil {
		writeError(w, http.StatusBadRequest, "文件过大或格式无效，单个文件需小于 16 MB")
		return
	}
	headers := r.MultipartForm.File["file"]
	if len(headers) != 1 {
		writeError(w, http.StatusBadRequest, "one file is required")
		return
	}
	header := headers[0]
	if target.ID == 0 {
		target.FileName = filepath.Base(strings.ReplaceAll(strings.TrimSpace(header.Filename), "\\", "/"))
	} else if !strings.EqualFold(filepath.Ext(target.FileName), filepath.Ext(header.Filename)) {
		// An uploader may already have the original Office export on disk.
		// Keep its local shortcut's ID, name, permissions and history.
		if format, ok := editableFileFormat(header.Filename); ok && isInternetShortcut(target.FileName) {
			if !canReplaceShortcut {
				writeError(w, http.StatusForbidden, "请由原上传者替换快捷方式")
				return
			}
			source, err := header.Open()
			if err != nil {
				writeError(w, http.StatusBadRequest, "无法读取上传的文件")
				return
			}
			content, err := io.ReadAll(source)
			closeErr := source.Close()
			if err != nil || closeErr != nil || format.validateFile(content) != nil {
				writeError(w, http.StatusBadRequest, "请选择有效的 DOCX 文档或 XLSX 表格，原快捷方式已保留")
				return
			}
			name := strings.TrimSuffix(target.FileName, filepath.Ext(target.FileName)) + format.extension
			app.saveImportedOffice(w, r, user, target, name, format, content, "office")
			return
		}
		writeError(w, http.StatusBadRequest, "请选择与原文件相同格式的文件")
		return
	}
	if isInternetShortcut(target.FileName) {
		source, err := header.Open()
		if err != nil {
			writeError(w, http.StatusBadRequest, "无法读取快捷方式")
			return
		}
		if app.importFeishuShortcut(w, r, user, target, source) {
			return
		}
	}
	staged, status, message := app.stageAttachment(header, projectID, projectID)
	if status != 0 {
		writeError(w, status, message)
		return
	}
	app.saveProjectDocument(w, r, user, target, staged, "")
}

func (app *App) saveImportedOffice(w http.ResponseWriter, r *http.Request, user domain.User, target domain.Attachment, name string, format nativeDocumentFormat, content []byte, source string) {
	staged, status, message := app.stageAttachmentBytes(name, content, target.ProjectID, target.ProjectID)
	if status != 0 {
		writeError(w, status, message)
		return
	}
	staged.Input.ContentType = format.mime
	app.saveProjectDocument(w, r, user, target, staged, source)
}

func (app *App) saveProjectDocument(w http.ResponseWriter, r *http.Request, user domain.User, target domain.Attachment, staged stagedAttachment, importedFrom string) {
	projectID := target.ProjectID
	input := store.CreateAttachmentInput{
		ProjectID: projectID, TargetType: "document", TargetID: projectID, DocumentPath: target.DocumentPath,
		FileName: staged.Input.FileName, FileSize: staged.Input.FileSize, ContentType: staged.Input.ContentType, StorageKey: staged.Input.StorageKey,
	}
	response := map[string]any{}
	if importedFrom != "" {
		response["imported_from"] = importedFrom
	}
	if target.ID != 0 {
		replace := app.store.ReplaceDocument
		if importedFrom != "" {
			replace = app.store.ImportDocumentShortcut
		}
		err := replace(projectID, target.ID, target.StorageKey, input, user)
		if err != nil {
			if errors.Is(err, store.ErrVersionConflict) || errors.Is(err, store.ErrNotFound) || errors.Is(err, store.ErrUnauthorized) {
				staged.cleanup()
			}
			writeStoreError(w, err)
			return
		}
		attachment, _ := app.store.AttachmentByID(target.ID)
		attachment.DocumentPath = ""
		response["attachment"] = attachment
		writeJSON(w, http.StatusOK, response)
		return
	}
	attachment, err := app.store.CreateAttachment(input, user)
	if err != nil {
		staged.cleanup()
		writeStoreError(w, err)
		return
	}
	attachment.DocumentPath = r.URL.Query().Get("folder")
	if attachment.DocumentPath == "" {
		attachment.DocumentPath = "project"
	}
	response["attachment"] = attachment
	writeJSON(w, http.StatusCreated, response)
}
