package app

import (
	"net/http"
	"project-management-system/backend/internal/domain"
)

func (app *App) projectTaskListCollaborators(w http.ResponseWriter, r *http.Request, projectID, listID int64) {
	actor, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	if !app.store.CanViewProject(actor, projectID) {
		writeError(w, http.StatusForbidden, "project membership required")
		return
	}
	ids, err := app.store.TaskListCollaborators(projectID, listID)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	var list domain.TaskList
	for _, item := range app.store.ListTaskLists(projectID) {
		if item.ID == listID {
			list = item
			break
		}
	}
	if list.ID == 0 {
		writeError(w, http.StatusNotFound, "task list not found")
		return
	}
	canView := actor.ID == list.OwnerUserID()
	for _, id := range ids {
		if id == actor.ID {
			canView = true
			break
		}
	}
	if !canView {
		writeError(w, http.StatusForbidden, "task list collaboration required")
		return
	}
	canEdit := actor.ID == list.OwnerUserID() && app.store.CanCreateTask(actor, projectID)
	if r.Method != http.MethodGet && !canEdit {
		writeError(w, http.StatusForbidden, "仅所有者可管理协作人")
		return
	}
	candidates := []domain.User{}
	candidateIDs := map[int64]bool{}
	for _, member := range app.store.ListProjectMembers(projectID) {
		user, found := app.store.UserByID(member.UserID)
		if found && user.Status == "active" && !candidateIDs[user.ID] {
			candidateIDs[user.ID] = true
			candidates = append(candidates, user)
		}
	}
	if r.Method == http.MethodPost {
		if !app.store.CanCreateTask(actor, projectID) {
			writeError(w, http.StatusForbidden, "project task permission required")
			return
		}
		var input struct {
			UserIDs []int64 `json:"user_ids"`
		}
		if decodeJSON(r, &input) != nil || len(input.UserIDs) == 0 || len(input.UserIDs) > 200 {
			writeError(w, http.StatusBadRequest, "select 1 to 200 project members")
			return
		}
		for _, id := range input.UserIDs {
			if !candidateIDs[id] {
				writeError(w, http.StatusBadRequest, "collaborators must be active project members")
				return
			}
		}
		if err := app.store.AddTaskListCollaborators(projectID, listID, input.UserIDs); err != nil {
			writeStoreError(w, err)
			return
		}
		ids, err = app.store.TaskListCollaborators(projectID, listID)
		if err != nil {
			writeStoreError(w, err)
			return
		}
	} else if r.Method == http.MethodPatch || r.Method == http.MethodDelete {
		var input struct {
			UserID int64  `json:"user_id"`
			Role   string `json:"role"`
		}
		if decodeJSON(r, &input) != nil || input.UserID <= 0 {
			writeError(w, http.StatusBadRequest, "请选择协作人")
			return
		}
		action := input.Role
		if r.Method == http.MethodDelete {
			action = "remove"
		}
		if action != "read" && action != "edit" && action != "owner" && action != "remove" {
			writeError(w, http.StatusBadRequest, "无效的协作权限")
			return
		}
		if action != "remove" && !candidateIDs[input.UserID] {
			writeError(w, http.StatusBadRequest, "请选择有效的项目成员")
			return
		}
		if err := app.store.ChangeTaskListCollaborator(projectID, listID, input.UserID, action, actor); err != nil {
			writeStoreError(w, err)
			return
		}
		for _, item := range app.store.ListTaskLists(projectID) {
			if item.ID == listID {
				list = item
				break
			}
		}
		ids, err = app.store.TaskListCollaborators(projectID, listID)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		canEdit = actor.ID == list.OwnerUserID() && app.store.CanCreateTask(actor, projectID)
	} else if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	roles, err := app.store.TaskListCollaboratorRoles(projectID, listID)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	selected := map[int64]bool{list.OwnerUserID(): true}
	for _, id := range ids {
		selected[id] = true
	}
	collaborators := []domain.User{}
	for _, user := range candidates {
		if selected[user.ID] {
			collaborators = append(collaborators, user)
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"task_list": list, "candidates": candidates, "collaborators": collaborators, "roles": roles, "can_edit": canEdit})
}
