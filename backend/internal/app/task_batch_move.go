package app

import (
	"errors"
	"net/http"

	"project-management-system/backend/internal/store"
)

func (app *App) moveTasksToList(w http.ResponseWriter, r *http.Request, projectID int64) {
	actor, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	var input struct {
		TaskIDs    []int64 `json:"task_ids"`
		TaskListID int64   `json:"task_list_id"`
	}
	if decodeJSON(r, &input) != nil || len(input.TaskIDs) == 0 || input.TaskListID <= 0 {
		writeError(w, http.StatusBadRequest, "请选择任务和目标清单")
		return
	}
	moved, err := app.store.MoveTasksToList(projectID, input.TaskListID, input.TaskIDs, actor)
	switch {
	case errors.Is(err, store.ErrTaskMoveGroup):
		writeError(w, http.StatusBadRequest, err.Error())
	case errors.Is(err, store.ErrNotFound):
		writeError(w, http.StatusNotFound, "任务或目标清单不存在，请刷新后重新选择")
	case errors.Is(err, store.ErrVersionConflict):
		writeError(w, http.StatusConflict, "任务或清单分组已变更，请刷新后重试")
	case err != nil:
		writeStoreError(w, err)
	default:
		writeJSON(w, http.StatusOK, map[string]any{"moved": len(moved), "tasks": moved})
	}
}
