package app

import (
	"context"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"net/http"

	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

type publicDocumentLinkKey struct{}

func (app *App) documentShareLink(w http.ResponseWriter, r *http.Request, projectID, id int64) {
	w.Header().Set("Cache-Control", "private, no-store")
	file, ok := app.officeFile(w, r, projectID, id)
	if !ok {
		return
	}
	var input store.DocumentLinkUpdate
	binding := fmt.Sprintf("document-public-link/%d/%d", projectID, id)
	switch r.Method {
	case http.MethodGet:
	case http.MethodPut:
		if !file.Access.CanManage {
			writeError(w, 403, "没有管理此文件的权限")
			return
		}
		if decodeJSON(r, &input) != nil || input.Role == nil && input.Password == nil {
			writeError(w, 400, "请选择链接权限或设置密码")
			return
		}
		if input.Password != nil && *input.Password != "" && len(*input.Password) <= 18 {
			var err error
			input.PasswordCiphertext, err = app.tokens.SealIntegrationSecret(binding, *input.Password)
			if err != nil {
				writeError(w, 500, "分享密码暂时无法保存")
				return
			}
		}
	default:
		writeError(w, 405, "method not allowed")
		return
	}
	cfg, err := app.store.ConfigureDocumentLink(projectID, id, file.User.ID, input)
	if err == store.ErrShareSettingsUnconfirmed {
		writeError(w, 503, "暂时无法确认分享设置，请重新打开分享面板核对")
		return
	}
	if err == store.ErrInvalidState {
		writeError(w, 400, "公开链接的密码需为 8 到 18 个半角字符，包含数字、英文字母和英文符号中的至少两类")
		return
	}
	if err != nil {
		writeStoreError(w, err)
		return
	}
	password := ""
	if cfg.PasswordCiphertext != "" && file.Access.CanManage {
		// Passwords created before encryption (or under a retired key) may only be reset.
		password, _ = app.tokens.OpenIntegrationSecret(binding, cfg.PasswordCiphertext)
	}
	writeJSON(w, 200, struct {
		store.DocumentShareLink
		Password string `json:"password,omitempty"`
	}{cfg, password})
}

func validShareToken(token string) bool {
	if len(token) != 64 {
		return false
	}
	_, err := hex.DecodeString(token)
	return err == nil
}

func checkLinkPassword(w http.ResponseWriter, link store.DocumentShareLink, password string) bool {
	if link.AcceptsPassword(password) {
		return true
	}
	writeJSON(w, 403, map[string]string{"code": "link_password_required", "error": "请输入正确的分享密码"})
	return false
}

func (app *App) sharedSheet(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	if r.URL.Path == "/api/v1/shared-sheets/resolve" {
		user, ok := app.currentUser(w, r)
		if !ok {
			return
		}
		if r.Method != http.MethodPost {
			writeError(w, 405, "method not allowed")
			return
		}
		var input struct{ Token, Password string }
		if decodeJSON(r, &input) != nil || !validShareToken(input.Token) {
			writeError(w, 404, "文件不存在或无访问权限")
			return
		}
		projectID, id, err := app.store.ResolveDocumentShareLink(input.Token, user.ID)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		_, link, err := app.store.DocumentLinkByToken(input.Token)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		if !checkLinkPassword(w, link, input.Password) {
			return
		}
		writeJSON(w, 200, map[string]int64{"project_id": projectID, "document_id": id})
		return
	}
	token := r.Header.Get("X-Document-Link")
	if !validShareToken(token) {
		writeError(w, 401, "请通过分享链接访问")
		return
	}
	file, link, err := app.store.DocumentLinkByToken(token)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	if !link.Public {
		writeJSON(w, 401, map[string]string{"code": "invitation_required", "error": "请登录受邀账号"})
		return
	}
	password, err := base64.StdEncoding.DecodeString(r.Header.Get("X-Document-Password"))
	if err != nil || len(password) > 256 {
		writeError(w, 400, "密码格式错误")
		return
	}
	if !checkLinkPassword(w, link, string(password)) {
		return
	}
	switch r.URL.Path {
	case "/api/v1/shared-sheets/editor":
		format, ok := editableFileFormat(file.FileName)
		if !ok {
			writeError(w, 404, "文件不存在")
			return
		}
		var user domain.User
		if r.Header.Get("Authorization") != "" {
			var signedIn bool
			user, signedIn = app.currentUser(w, r)
			if !signedIn {
				return
			}
		}
		if link.Role == "editor" && user.ID == 0 {
			w.Header().Set("X-Document-Login-To-Edit", "true")
			if r.Method == http.MethodPut {
				writeError(w, 401, "登录后可编辑此文件")
				return
			}
		}
		r = r.WithContext(context.WithValue(r.Context(), publicDocumentLinkKey{}, link))
		app.serveDocumentEditor(w, r, file, format, user, link.Role == "editor" && user.ID > 0, false)
	case "/api/v1/shared-sheets/file":
		if r.Method != http.MethodGet {
			writeError(w, 405, "method not allowed")
			return
		}
		app.streamAttachment(w, r, file)
	default:
		writeError(w, 404, "分享操作不存在")
	}
}
