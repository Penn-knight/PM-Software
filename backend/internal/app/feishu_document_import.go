package app

import (
	"encoding/binary"
	"errors"
	"io"
	"net/http"
	"net/url"
	"path/filepath"
	"strings"
	"unicode/utf16"
	"unicode/utf8"

	"project-management-system/backend/internal/domain"
)

const maxShortcutBytes = 64 << 10

type feishuImportError struct {
	status  int
	code    string
	message string
}

func (e *feishuImportError) Error() string { return e.message }

func writeFeishuImportError(w http.ResponseWriter, err error) {
	var failure *feishuImportError
	if !errors.As(err, &failure) {
		failure = &feishuImportError{http.StatusBadGateway, "feishu_import_failed", err.Error()}
	}
	writeJSON(w, failure.status, map[string]string{"code": failure.code, "error": failure.message})
}

var errFeishuImportForbidden = &feishuImportError{http.StatusForbidden, "feishu_import_forbidden", "请联系项目管理员在「权限管理」中授予「导入飞书云文档」权限"}

func isInternetShortcut(name string) bool {
	return strings.EqualFold(filepath.Ext(name), ".url")
}

// Windows shortcuts can be UTF-8 or UTF-16, with or without a byte order mark.
// Never follow the supplied address or load the shortcut's icon or other resources.
func shortcutAddress(data []byte) string {
	var text string
	var order binary.ByteOrder
	if len(data) >= 2 {
		switch {
		case data[0] == 0 || binary.BigEndian.Uint16(data) == 0xfeff:
			order = binary.BigEndian
		case data[1] == 0 || binary.LittleEndian.Uint16(data) == 0xfeff:
			order = binary.LittleEndian
		}
	}
	if order != nil {
		units := make([]uint16, len(data)/2)
		for i := range units {
			units[i] = order.Uint16(data[2*i:])
		}
		text = string(utf16.Decode(units))
	} else {
		text = string(data)
	}
	inSection := false
	for line := range strings.SplitSeq(strings.ReplaceAll(strings.TrimPrefix(text, "\ufeff"), "\r", "\n"), "\n") {
		line = strings.TrimSpace(line)
		if strings.HasPrefix(line, "[") {
			inSection = strings.EqualFold(line, "[InternetShortcut]")
			continue
		}
		if key, value, ok := strings.Cut(line, "="); inSection && ok && strings.EqualFold(strings.TrimSpace(key), "URL") && strings.TrimSpace(value) != "" {
			return strings.TrimSpace(value)
		}
	}
	return ""
}

func parseFeishuShortcut(data []byte) (kind, token string, err error) {
	address := shortcutAddress(data)
	u, err := url.Parse(address)
	if err != nil || u.Host == "" {
		return "", "", nil // Keep ordinary shortcuts on the existing attachment path.
	}
	host := strings.TrimSuffix(strings.ToLower(u.Hostname()), ".")
	if host != "feishu.cn" && !strings.HasSuffix(host, ".feishu.cn") {
		return "", "", nil
	}
	if u.Scheme != "https" || u.User != nil || (u.Port() != "" && u.Port() != "443") || strings.Contains(address, "\\") {
		return "", "", errors.New("请使用不含登录信息的飞书 HTTPS 文档链接")
	}
	route, token, _ := strings.Cut(strings.TrimPrefix(strings.TrimSuffix(u.EscapedPath(), "/"), "/"), "/")
	switch strings.ToLower(route) {
	case "docx":
		kind = "docx"
	case "docs", "doc":
		kind = "doc"
	case "sheets":
		kind = "sheet"
	case "base":
		kind = "bitable"
	case "wiki":
		kind = "wiki"
	default:
		return "", "", errors.New("该飞书链接不支持导入，请上传文档、表格或对应的知识库链接")
	}
	if !feishuExportToken.MatchString(token) {
		return "", "", errors.New("飞书文档标识无效，请检查快捷方式中的链接")
	}
	return kind, token, nil
}

// A shared view must not let someone else replace a shortcut with exported contents.
func (app *App) importStoredFeishuDocument(w http.ResponseWriter, r *http.Request, file officeFileContext) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	item := file.Item
	if item.UploadedBy != file.User.ID || !file.Access.CanManage {
		writeError(w, http.StatusForbidden, "请由快捷方式的上传者导入飞书文档")
		return
	}
	if !isInternetShortcut(item.FileName) {
		writeError(w, http.StatusConflict, "文件已更新，请刷新后打开")
		return
	}
	source, err := app.openArchivedDocument(r, item.StorageKey)
	if err != nil {
		writeError(w, http.StatusNotFound, "无法读取原始快捷方式")
		return
	}
	if !app.importFeishuShortcut(w, r, file.User, item, source) {
		writeError(w, http.StatusUnsupportedMediaType, "没有找到飞书文档或表格链接")
	}
}

// The caller may fall back to a regular attachment only for non-Feishu shortcuts.
// A failed export must never be presented as a successfully imported document.
func (app *App) importFeishuShortcut(w http.ResponseWriter, r *http.Request, user domain.User, target domain.Attachment, source io.ReadCloser) bool {
	data, err := io.ReadAll(io.LimitReader(source, maxShortcutBytes+1))
	closeErr := source.Close()
	if err != nil || closeErr != nil || len(data) > maxShortcutBytes {
		writeError(w, http.StatusBadRequest, "快捷方式读取失败或超过 64 KB")
		return true
	}
	kind, token, err := parseFeishuShortcut(data)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return true
	}
	if kind == "" {
		return false
	}
	app.saveFeishuExport(w, r, user, target, kind, token)
	return true
}

func (app *App) saveFeishuExport(w http.ResponseWriter, r *http.Request, user domain.User, target domain.Attachment, kind, token string) {
	projectID := target.ProjectID
	if target.ID != 0 {
		access, err := app.store.DocumentResourceAccess(projectID, target.ID, "", user.ID)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		if target.UploadedBy != user.ID || !access.CanManage {
			writeError(w, http.StatusForbidden, "请由快捷方式的上传者导入飞书文档")
			return
		}
	}
	if !app.store.HasProjectPermission(user, projectID, "document:feishu_import") {
		writeFeishuImportError(w, errFeishuImportForbidden)
		return
	}
	stem := strings.TrimSpace(strings.TrimSuffix(target.FileName, filepath.Ext(target.FileName)))
	if strings.Trim(stem, ".") == "" || utf8.RuneCountInString(stem) > 250 || strings.ContainsAny(stem, "/\\\x00\r\n") {
		writeError(w, http.StatusBadRequest, "请为快捷方式设置有效的文件名，名称最多 250 个字符")
		return
	}
	settings, err := app.store.ProjectAPISettings(projectID)
	if err != nil {
		writeError(w, http.StatusServiceUnavailable, "无法读取项目飞书应用配置，请稍后重试")
		return
	}
	appID := strings.TrimSpace(settings["fs_app_id"])
	secret := app.groupSecret(projectID, settings, "fs_app_secret")
	ext, content, err := app.feishu.exportOfficeDocument(r.Context(), appID, secret, kind, token, maxMultipartUploadSize)
	if err != nil {
		writeFeishuImportError(w, err)
		return
	}
	name := stem + ext
	format, ok := editableFileFormat(name)
	if !ok || format.validateFile(content) != nil {
		writeError(w, http.StatusBadGateway, "飞书返回的文件格式异常，未保存，请重试")
		return
	}
	// Export jobs can take seconds. Recheck project and destination access before publishing.
	if r.Context().Err() != nil {
		return
	}
	if !app.store.HasProjectPermission(user, projectID, "document:feishu_import") {
		writeFeishuImportError(w, errFeishuImportForbidden)
		return
	}
	if target.ID == 0 && !app.documentDestination(w, projectID, target.DocumentPath, user) {
		return
	}
	current, err := app.store.ProjectAPISettings(projectID)
	if err != nil || current["fs_app_id"] != settings["fs_app_id"] || current["fs_app_secret"] != settings["fs_app_secret"] {
		writeError(w, http.StatusConflict, "无法确认当前飞书应用配置，未保存文件，请重试")
		return
	}
	app.saveImportedOffice(w, r, user, target, name, format, content, "feishu")
}
