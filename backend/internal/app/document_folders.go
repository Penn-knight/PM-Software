package app

import (
	"errors"
	"net/http"
	"path"
	"sort"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

// Keep the private ancestors of an individually shared folder out of every response.
// The numeric component is only a locator. Resolving it still requires membership.
func sharedFolderAlias(value string) bool {
	rest, ok := strings.CutPrefix(value, "shared/@")
	if !ok {
		return false
	}
	prefix, _, _ := strings.Cut(rest, "/")
	id, err := strconv.ParseInt(prefix, 10, 64)
	return err == nil && id > 0
}

// An empty path segment cannot be a stored folder name. It keeps transferred
// roots distinct even when a user already owns a literal project/@123 folder.
const transferredFolderPrefix = "project//@"

func transferredFolderRelativePath(value string) (string, bool) {
	rest, ok := strings.CutPrefix(value, transferredFolderPrefix)
	if !ok {
		return "", false
	}
	number, relative, ok := strings.Cut(rest, "/")
	id, err := strconv.ParseInt(number, 10, 64)
	return relative, ok && id > 0 && err == nil && strconv.FormatInt(id, 10) == number && relative != ""
}

func visibleFolderPaths(folders []store.DocumentFolder, userID int64) map[string]string {
	result := map[string]string{"": "", "project": "project", "shared": "shared"}
	parentsFirst := append([]store.DocumentFolder(nil), folders...)
	sort.Slice(parentsFirst, func(i, j int) bool { return len(parentsFirst[i].Path) < len(parentsFirst[j].Path) })
	for _, folder := range parentsFirst {
		parent, name := path.Dir(folder.Path), path.Base(folder.Path)
		if folder.OwnerProjectRoot && folder.CreatedBy == userID && !strings.HasPrefix(result[parent], "project/") {
			result[folder.Path] = transferredFolderPrefix + strconv.FormatInt(folder.ID, 10) + "/" + name
			continue
		}
		if !strings.Contains(parent, "/") {
			// Each account has its own public roots. A recipient can have
			// several folders with the same name, each with its own share ID.
			ownPath := store.DocumentFolderScope(folder.Path) + "/" + name
			if folder.CreatedBy == userID && !sharedFolderAlias(ownPath) {
				result[folder.Path] = ownPath
				continue
			}
		} else if display, visible := result[parent]; visible {
			result[folder.Path] = display + "/" + name
			continue
		}
		result[folder.Path] = "shared/@" + strconv.FormatInt(folder.ID, 10) + "/" + name
	}
	return result
}

func (app *App) resolveDocumentFolder(w http.ResponseWriter, projectID int64, input string, user domain.User) (string, bool) {
	if input == "" || input == "project" || input == "shared" {
		return input, true
	}
	_, folders, err := app.store.DocumentLibraryAccess(projectID, user.ID)
	if err != nil {
		writeStoreError(w, err)
		return "", false
	}
	for raw, display := range visibleFolderPaths(folders, user.ID) {
		if display == input {
			return raw, true
		}
	}
	writeError(w, 404, "文件夹不存在")
	return "", false
}

func userDocumentFolder(path string) bool {
	_, valid := documentFolder(path)
	return valid && strings.Contains(path, "/")
}

func (app *App) documentDestination(w http.ResponseWriter, projectID int64, path string, user domain.User) bool {
	if path == "project" || path == "shared" {
		if app.canUploadDocument(user, projectID) {
			return true
		}
		writeError(w, 403, "没有在根目录创建内容的权限")
		return false
	}
	grant, err := app.store.DocumentResourceAccess(projectID, 0, path, user.ID)
	if err != nil {
		writeStoreError(w, err)
		return false
	}
	if !grant.CanRead {
		writeError(w, 404, "文件夹不存在")
		return false
	}
	if !grant.CanEdit {
		writeError(w, 403, "没有编辑此文件夹的权限")
		return false
	}
	return true
}

func (app *App) documentFolders(w http.ResponseWriter, r *http.Request, projectID int64, parts []string) {
	user, ok := app.projectDocumentUser(w, r, projectID)
	if !ok {
		return
	}
	w.Header().Set("Cache-Control", "private, no-store")
	if len(parts) == 1 && parts[0] == "collaborators" {
		query := r.URL.Query()
		displayPath := query.Get("folder")
		folderID := int64(0)
		if raw := query.Get("folder_id"); raw != "" {
			id, err := strconv.ParseInt(raw, 10, 64)
			if err != nil || id <= 0 {
				writeError(w, 400, "无效的文件夹编号")
				return
			}
			folderID = id
		} else if !userDocumentFolder(displayPath) {
			writeError(w, 400, "请选择文件夹")
			return
		}
		_, folders, err := app.store.DocumentLibraryAccess(projectID, user.ID)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		var paths map[string]string
		if folderID == 0 {
			paths = visibleFolderPaths(folders, user.ID)
		}
		for _, folder := range folders {
			if !folder.Access.CanRead || (folderID != 0 && folder.ID != folderID) || (folderID == 0 && paths[folder.Path] != displayPath) {
				continue
			}
			if !folder.Access.CanManage {
				writeError(w, 403, "没有管理此文件夹协作者的权限")
				return
			}
			app.manageResourceMembers(w, r, projectID, 0, folder.Path, folder.CreatedBy, user, folder.Access)
			return
		}
		writeError(w, 404, "文件夹不存在")
		return
	}
	if len(parts) != 0 {
		writeError(w, 404, "目录接口不存在")
		return
	}
	if r.Method != http.MethodPost {
		writeError(w, 405, "method not allowed")
		return
	}
	var input struct{ Path, Description string }
	if decodeJSON(r, &input) != nil || !userDocumentFolder(input.Path) || utf8.RuneCountInString(input.Description) > 500 {
		writeError(w, 400, "请输入有效的文件夹名称和描述")
		return
	}
	i := strings.LastIndexByte(input.Path, '/')
	name := input.Path[i+1:]
	if strings.TrimSpace(name) != name || utf8.RuneCountInString(name) > 100 || strings.IndexFunc(name, unicode.IsControl) >= 0 {
		writeError(w, 400, "请输入有效的文件夹名称（最多 100 个字）")
		return
	}
	parent, ok := app.resolveDocumentFolder(w, projectID, input.Path[:i], user)
	if !ok {
		return
	}
	if parent == "shared" && sharedFolderAlias(input.Path) {
		writeError(w, 400, "请选择其他文件夹名称")
		return
	}
	if !app.documentDestination(w, projectID, parent, user) {
		return
	}
	if err := app.store.CreateDocumentFolder(projectID, parent+"/"+name, user, input.Description); err != nil {
		if errors.Is(err, store.ErrDuplicate) {
			writeError(w, http.StatusConflict, "当前目录已有同名文件夹，请使用其他名称。")
			return
		}
		writeStoreError(w, err)
		return
	}
	writeJSON(w, 201, map[string]any{"path": input.Path, "created_by": user.ID})
}
