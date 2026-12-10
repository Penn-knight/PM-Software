package app

import (
	"io"
	"net/http"
	"path/filepath"
	"strconv"
	"strings"

	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

func (app *App) setDocumentLibraryAction(w http.ResponseWriter, r *http.Request, projectID, id int64) {
	file, ok := app.officeFile(w, r, projectID, id)
	if !ok {
		return
	}
	user := file.User
	if r.Method != http.MethodPatch {
		writeError(w, 405, "method not allowed")
		return
	}
	var input struct {
		Kind    string `json:"kind"`
		Folder  string `json:"folder"`
		Enabled *bool  `json:"enabled"`
	}
	if decodeJSON(r, &input) != nil {
		writeError(w, 400, "无效的文档操作")
		return
	}
	switch input.Kind {
	case "shortcut", "move":
		if _, valid := documentFolder(input.Folder); !valid || input.Folder == "" {
			writeError(w, 400, "请选择目标文件夹")
			return
		}
		if input.Kind == "move" && !file.Access.CanManage {
			writeError(w, 403, "无权移动此文件")
			return
		}
		var ok bool
		input.Folder, ok = app.resolveDocumentFolder(w, projectID, input.Folder, user)
		if !ok {
			return
		}
		if input.Kind == "move" && !app.documentDestination(w, projectID, input.Folder, user) {
			return
		}
		if input.Kind == "shortcut" && input.Enabled != nil && *input.Enabled && input.Folder != "project" && input.Folder != "shared" {
			folderAccess, err := app.store.DocumentResourceAccess(projectID, 0, input.Folder, user.ID)
			if err != nil {
				writeStoreError(w, err)
				return
			}
			if !folderAccess.CanRead {
				writeError(w, 404, "文件夹不存在")
				return
			}
		}
	case "pin", "favorite":
		input.Folder = ""
	default:
		writeError(w, 400, "无效的文档操作")
		return
	}
	var err error
	if input.Kind == "move" {
		err = app.store.MoveDocument(projectID, id, input.Folder, user)
	} else if input.Enabled == nil {
		writeError(w, 400, "请选择操作状态")
		return
	} else {
		err = app.store.SetDocumentMark(projectID, user.ID, store.DocumentLibraryMark{DocumentID: id, Kind: input.Kind, Folder: input.Folder}, *input.Enabled)
	}
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (app *App) projectDocumentTemplates(w http.ResponseWriter, r *http.Request, projectID int64, parts []string) {
	user, ok := app.projectDocumentUser(w, r, projectID)
	if !ok {
		return
	}
	w.Header().Set("Cache-Control", "private, no-store")
	if len(parts) > 1 {
		writeError(w, 404, "模板不存在")
		return
	}
	if r.Method == http.MethodGet {
		files, err := app.store.DocumentTemplates(projectID, user.ID)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		if len(parts) == 1 {
			id, _ := strconv.ParseInt(parts[0], 10, 64)
			for _, f := range files {
				if f.ID == id {
					app.streamAttachment(w, r, f)
					return
				}
			}
			writeError(w, 404, "模板不存在")
			return
		}
		type item struct {
			ID   int64  `json:"id"`
			Name string `json:"name"`
		}
		list := make([]item, 0, len(files))
		for _, f := range files {
			list = append(list, item{f.ID, f.FileName})
		}
		writeJSON(w, 200, map[string]any{"templates": list})
		return
	}
	if r.Method != http.MethodPost || len(parts) != 0 {
		writeError(w, 405, "method not allowed")
		return
	}
	if !app.canUploadDocument(user, projectID) {
		writeError(w, 403, "没有创建模板的权限")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxMultipartUploadSize+(1<<20))
	if err := r.ParseMultipartForm(maxMultipartUploadSize); err != nil {
		writeError(w, 400, "模板文件过大或格式无效")
		return
	}
	defer r.MultipartForm.RemoveAll()
	files := r.MultipartForm.File["file"]
	if len(files) != 1 {
		writeError(w, 400, "请选择一个模板文件")
		return
	}
	header := files[0]
	format := wordDocumentFormat
	switch strings.ToLower(filepath.Ext(header.Filename)) {
	case ".xlsx":
		format = workbookDocumentFormat
	case ".docx":
	default:
		writeError(w, 400, "模板仅支持 DOCX、XLSX")
		return
	}
	name, ok := nativeOfficeFileName(header.Filename, format.extension)
	if !ok {
		writeError(w, 400, "请输入有效的模板名称（最多 100 个字）")
		return
	}
	doc, err := header.Open()
	if err != nil {
		writeStoreError(w, err)
		return
	}
	defer doc.Close()
	data, err := io.ReadAll(io.LimitReader(doc, maxMultipartUploadSize+1))
	if err != nil || len(data) > maxMultipartUploadSize || format.validateFile(data) != nil {
		writeError(w, 400, "请提供有效的 Office 模板文件")
		return
	}
	staged, status, msg := app.stageAttachmentBytes(name, data, projectID, projectID)
	if status != 0 {
		writeError(w, status, msg)
		return
	}
	in := staged.Input
	if err := app.store.SaveDocumentTemplate(domain.Attachment{ProjectID: projectID, UploadedBy: user.ID, FileName: in.FileName, FileSize: in.FileSize, ContentType: in.ContentType, StorageKey: in.StorageKey}); err != nil {
		staged.cleanup()
		writeStoreError(w, err)
		return
	}
	writeJSON(w, 201, map[string]bool{"ok": true})
}
