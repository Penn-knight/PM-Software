package app

import (
	"fmt"
	"io"
	"mime"
	"net/http"
	"strconv"
	"strings"
	"unicode/utf8"

	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

const maxReportImage = 5 << 20

var reportCategories = map[string]bool{"欺诈": true, "违规行为及违禁品": true, "涉政谣言": true, "色情低俗": true, "恐怖暴力": true, "非法宗教活动": true, "引流/骚扰": true, "其他": true}

func (app *App) reportDocument(w http.ResponseWriter, r *http.Request, projectID, id int64) {
	user, ok := app.projectDocumentUser(w, r, projectID)
	if !ok {
		return
	}
	if r.Method != http.MethodPost {
		writeError(w, 405, "method not allowed")
		return
	}
	var input store.DocumentReport
	var staged []stagedAttachment
	defer func() { cleanupStagedAttachments(staged) }()
	media, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if media == "multipart/form-data" {
		r.Body = http.MaxBytesReader(w, r.Body, 9*maxReportImage+1<<20)
		if err := r.ParseMultipartForm(2 << 20); err != nil {
			writeError(w, 400, "图片总大小超出限制或表单无效")
			return
		}
		defer r.MultipartForm.RemoveAll()
		input.Reason = r.PostFormValue("reason")
		input.Description = strings.TrimSpace(r.PostFormValue("description"))
		if !reportCategories[input.Reason] || utf8.RuneCountInString(input.Description) > 200 {
			writeError(w, 400, "请选择举报理由，描述限 200 字")
			return
		}
		files := r.MultipartForm.File["images"]
		if len(files) > 9 {
			writeError(w, 400, "最多可添加 9 张图片")
			return
		}
		for i, h := range files {
			if h.Size < 1 || h.Size > maxReportImage {
				writeError(w, 400, "每张图片须在 5 MB 以内")
				return
			}
			f, err := h.Open()
			if err != nil {
				writeError(w, 400, "图片读取失败")
				return
			}
			data, err := io.ReadAll(io.LimitReader(f, maxReportImage+1))
			f.Close()
			if err != nil || len(data) > maxReportImage {
				writeError(w, 400, "图片读取失败")
				return
			}
			content := http.DetectContentType(data)
			ext := map[string]string{"image/jpeg": "jpg", "image/png": "png", "image/gif": "gif", "image/webp": "webp"}[content]
			if ext == "" {
				writeError(w, 400, "仅支持 JPG、PNG、GIF、WebP 图片")
				return
			}
			img, status, msg := app.stageAttachmentBytes(fmt.Sprintf("证据%d.%s", i+1, ext), data, projectID, id)
			if status != 0 {
				writeError(w, status, msg)
				return
			}
			staged = append(staged, img)
			input.Evidence = append(input.Evidence, img.Input)
		}
	} else {
		var old struct{ Reason string }
		if decodeJSON(r, &old) != nil || strings.TrimSpace(old.Reason) == "" || utf8.RuneCountInString(old.Reason) > 1000 {
			writeError(w, 400, "请填写举报原因（最多 1000 字）")
			return
		}
		input.Reason = strings.TrimSpace(old.Reason)
	}
	reportID, err := app.store.ReportDocument(projectID, id, input, user)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	staged = nil
	writeJSON(w, http.StatusCreated, map[string]any{"ok": true, "id": reportID})
}

func (app *App) documentReportResource(w http.ResponseWriter, r *http.Request) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	if r.Method != http.MethodGet {
		writeError(w, 405, "method not allowed")
		return
	}
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	parts := strings.Split(strings.TrimPrefix(r.URL.Path, "/api/v1/document-reports/"), "/")
	id, err := strconv.ParseInt(parts[0], 10, 64)
	if err != nil || id <= 0 {
		writeError(w, 404, "举报记录不存在")
		return
	}
	info, err := app.store.DocumentReportByID(id, user)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	if len(parts) == 1 {
		writeJSON(w, 200, map[string]any{"id": id, "file_name": info.FileName, "reason": info.Reason, "description": info.Description, "image_count": len(info.Evidence)})
		return
	}
	if len(parts) == 3 && parts[1] == "images" {
		index, err := strconv.Atoi(parts[2])
		if err == nil && index > 0 && index <= len(info.Evidence) {
			file := info.Evidence[index-1]
			app.streamAttachment(w, r, domain.Attachment{FileName: file.FileName, StorageKey: file.StorageKey, ContentType: file.ContentType})
			return
		}
	}
	writeError(w, 404, "证据图片不存在")
}
