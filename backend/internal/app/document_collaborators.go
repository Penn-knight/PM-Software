package app

import (
	"net/http"
	"slices"
	"strings"
	"unicode/utf8"

	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

type documentCollaborator struct {
	ID                 int64                          `json:"id"`
	Username           string                         `json:"username"`
	DisplayName        string                         `json:"display_name"`
	AvatarURL          string                         `json:"avatar_url,omitempty"`
	ProjectRole        string                         `json:"project_role,omitempty"`
	IsOwner            bool                           `json:"is_owner"`
	Invited            bool                           `json:"invited"`
	CanInvite          bool                           `json:"can_invite"`
	CanEdit            bool                           `json:"can_edit"`
	CanToggle          bool                           `json:"can_toggle"`
	Role               store.DocumentCollaboratorRole `json:"role"`
	CanDelete          bool                           `json:"can_delete"`
	InheritedRole      store.DocumentCollaboratorRole `json:"inherited_role"`
	InheritedCanDelete bool                           `json:"inherited_can_delete"`
}

func effectiveDocumentRole(access store.DocumentAccess) store.DocumentCollaboratorRole {
	switch {
	case access.CanManage:
		return "manager"
	case access.CanEdit:
		return store.DocumentEditor
	case access.CanRead:
		return store.DocumentReader
	default:
		return ""
	}
}

func (app *App) documentCollaborators(w http.ResponseWriter, r *http.Request, projectID, id int64) {
	file, ok := app.officeFile(w, r, projectID, id)
	if !ok {
		return
	}
	if !file.Access.CanManage {
		writeError(w, 403, "没有管理此文件协作者的权限")
		return
	}
	if r.Method == http.MethodGet && r.URL.Query().Get("view") == "preview" {
		members, err := app.store.DocumentCollaboratorPreview(projectID, id, file.User.ID)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, members)
		return
	}
	app.manageResourceMembers(w, r, projectID, id, "", file.Item.UploadedBy, file.User, file.Access)
}

func (app *App) manageResourceMembers(w http.ResponseWriter, r *http.Request, projectID, id int64, folder string, ownerID int64, actor domain.User, access store.DocumentAccess) {
	w.Header().Set("Cache-Control", "private, no-store")
	var change struct {
		UserID        int64                          `json:"user_id"`
		Allow         *bool                          `json:"can_edit"`
		Role          store.DocumentCollaboratorRole `json:"role"`
		CanDelete     *bool                          `json:"can_delete"`
		TransferOwner bool                           `json:"transfer_owner"`
		Notify        bool                           `json:"notify"`
		Note          string                         `json:"note"`
	}
	switch r.Method {
	case http.MethodGet:
	case http.MethodPatch:
		if decodeJSON(r, &change) != nil || change.UserID <= 0 || change.Allow != nil && change.Role != "" || change.TransferOwner && (change.Allow != nil || change.Role != "" || change.CanDelete != nil) {
			writeError(w, 400, "请选择项目成员和协作权限")
			return
		}
		change.Note = strings.TrimSpace(change.Note)
		if utf8.RuneCountInString(change.Note) > 500 {
			writeError(w, 400, "备注不能超过 500 个字")
			return
		}
		if !change.TransferOwner {
			if change.Allow != nil {
				change.Role = store.RemoveDocumentCollaborator
				if *change.Allow {
					change.Role = store.DocumentEditor
				}
			}
			if !change.Role.Valid() || change.Role == store.RemoveDocumentCollaborator && change.CanDelete != nil && *change.CanDelete {
				writeError(w, 400, "无效的协作者权限")
				return
			}
		}
	default:
		writeError(w, 405, "method not allowed")
		return
	}
	directory, err := app.store.ProjectMemberDirectory([]int64{projectID})
	if err != nil {
		writeStoreError(w, err)
		return
	}
	people := indexProjectUsers(directory.Users)
	members := directory.Members[projectID]
	grants, err := app.store.DocumentResourceGrants(projectID, id, folder)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	if r.Method == http.MethodPatch {
		for _, member := range members {
			if member.UserID != change.UserID || member.ID <= 0 || people[member.UserID].Status != "active" {
				continue
			}
			if change.TransferOwner {
				if ownerID != actor.ID {
					writeError(w, 403, "仅所有者可移交所有权")
					return
				}
				if member.UserID == ownerID {
					writeError(w, 400, "该成员已是所有者")
					return
				}
				if err := app.store.TransferDocumentResourceOwner(projectID, id, folder, member.ID, actor); err != nil {
					writeStoreError(w, err)
					return
				}
				writeJSON(w, 200, map[string]any{"owner_id": member.UserID, "transferred": true})
				return
			}
			if member.UserID == ownerID || member.UserID == actor.ID {
				writeError(w, 403, "不能修改创建者或自己的权限")
				return
			}
			grant := store.DocumentGrant{Role: change.Role, CanDelete: grants[member.ID].CanDelete}
			if change.CanDelete != nil {
				grant.CanDelete = *change.CanDelete
			}
			if change.Role == store.RemoveDocumentCollaborator {
				grant.CanDelete = false
			}
			if err := app.store.SetDocumentResourceGrant(projectID, id, folder, member.ID, grant, actor); err != nil {
				writeStoreError(w, err)
				return
			}
			if change.Notify && change.Role != store.RemoveDocumentCollaborator {
				_ = app.store.NotifyDocumentCollaborator(projectID, id, folder, member.UserID, change.Role, change.Note, actor)
			}
			writeJSON(w, 200, map[string]any{"invited": change.Role != store.RemoveDocumentCollaborator, "role": change.Role, "can_delete": grant.CanDelete, "can_edit": change.Role == "manager" || change.Role == store.DocumentEditor})
			return
		}
		writeError(w, 404, "没有找到该项目成员")
		return
	}
	inherited, err := app.store.DocumentInheritedGrants(projectID, id, folder)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	// Resource owners and ancestor folder owners can be company administrators
	// with no project membership. List their existing access without making them invite targets.
	listed := make(map[int64]bool, len(members))
	for _, member := range members {
		listed[member.UserID] = true
	}
	var extra []int64
	if ownerID > 0 && !listed[ownerID] {
		extra = append(extra, ownerID)
	}
	for uid, grant := range inherited {
		if uid != ownerID && !listed[uid] && grant.CanRead {
			extra = append(extra, uid)
		}
	}
	slices.Sort(extra)
	for _, uid := range extra {
		if _, known := people[uid]; !known {
			person, found := app.store.UserByID(uid)
			if !found || person.Status != "active" {
				continue
			}
			people[uid] = person
		}
		if uid != ownerID {
			access, err := app.store.DocumentResourceAccess(projectID, id, folder, uid)
			if err != nil {
				writeStoreError(w, err)
				return
			}
			if !access.CanRead {
				continue
			}
		}
		members = append(members, domain.ProjectMember{ProjectID: projectID, UserID: uid})
	}
	result := make([]documentCollaborator, 0, len(members))
	for _, member := range members {
		person := people[member.UserID]
		owner := member.UserID == ownerID
		if person.Status != "active" {
			continue
		}
		direct, invited := grants[member.ID]
		canInvite := !owner && member.UserID != actor.ID && member.ID > 0
		inheritedAccess := inherited[person.ID]
		result = append(result, documentCollaborator{ID: person.ID, Username: person.Username, DisplayName: person.DisplayName, AvatarURL: person.AvatarURL,
			IsOwner: owner, ProjectRole: member.Role, CanInvite: canInvite, CanToggle: canInvite, Invited: invited, Role: direct.Role, CanDelete: direct.CanDelete,
			CanEdit:       owner || inheritedAccess.CanEdit || direct.Role == store.DocumentEditor || direct.Role == "manager",
			InheritedRole: effectiveDocumentRole(inheritedAccess), InheritedCanDelete: inheritedAccess.CanDelete})
	}
	writeJSON(w, 200, map[string]any{"members": result, "can_delete": access.CanDelete, "can_transfer_owner": ownerID > 0 && ownerID == actor.ID})
}
