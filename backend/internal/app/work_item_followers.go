package app

import (
	"net/http"

	"strconv"
)

func (app *App) workItemFollowers(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodPatch {
		writeError(w, 405, "method not allowed")
		return
	}
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	kind := r.URL.Query().Get("type")
	id, err := strconv.ParseInt(r.URL.Query().Get("id"), 10, 64)
	if err != nil || id <= 0 || (kind != "task" && kind != "bug") {
		writeError(w, 400, "invalid work item")
		return
	}
	followers, err := app.store.WorkItemFollowers(kind, id, user)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	if r.Method == http.MethodPatch {
		if !followers.CanEdit {
			writeError(w, 403, "work item edit permission required")
			return
		}
		var input struct {
			FollowerIDs *[]int64 `json:"follower_ids"`
		}
		if err := decodeJSON(r, &input); err != nil || input.FollowerIDs == nil || len(*input.FollowerIDs) > 500 {
			writeError(w, 400, "invalid follower_ids")
			return
		}
		for _, id := range *input.FollowerIDs {
			if id <= 0 {
				writeError(w, 400, "invalid follower id")
				return
			}
		}
		if kind == "task" {
			err = app.store.UpdateTaskFollowers(id, *input.FollowerIDs, user)
		} else {
			err = app.store.UpdateBugFollowers(id, *input.FollowerIDs, user)
		}
		if err != nil {
			writeStoreError(w, err)
			return
		}
		followers, err = app.store.WorkItemFollowers(kind, id, user)
		if err != nil {
			writeStoreError(w, err)
			return
		}
	}
	candidates := []int64{}
	for _, member := range app.store.ListProjectMembers(followers.ProjectID) {
		candidates = append(candidates, member.UserID)
	}
	peopleIDs := append(append([]int64{}, followers.FollowerIDs...), candidates...)
	writeJSON(w, 200, map[string]any{"follower_ids": followers.FollowerIDs, "automatic_ids": followers.AutomaticIDs, "can_edit": followers.CanEdit, "candidate_ids": candidates, "users": app.workItemPeople(r.Context(), nil, nil, peopleIDs...)})
}
