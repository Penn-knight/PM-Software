package app

import (
	"errors"
	"net/http"
	"strings"

	"project-management-system/backend/internal/store"
)

func (app *App) assignTestCases(w http.ResponseWriter, r *http.Request, projectID int64) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	actor, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	var input struct {
		IDs        []int64 `json:"ids"`
		AssigneeID int64   `json:"assignee_id"`
	}
	if err := decodeJSON(r, &input); err != nil || input.AssigneeID <= 0 || len(input.IDs) == 0 {
		writeError(w, http.StatusBadRequest, "请选择用例和负责人")
		return
	}
	cases, steps, err := app.store.AssignTestCases(projectID, input.IDs, input.AssigneeID, actor)
	switch {
	case errors.Is(err, store.ErrUnauthorized):
		writeError(w, http.StatusForbidden, "请检查分配权限和负责人的项目访问权限")
		return
	case errors.Is(err, store.ErrInvalidState):
		writeError(w, http.StatusBadRequest, "所选用例无效或状态已变化，请刷新后重新选择")
		return
	case err != nil:
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"test_cases": cases, "steps": steps})
}

func (app *App) completeTestCases(w http.ResponseWriter, r *http.Request, projectID int64) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	actor, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	var input struct {
		Items        []store.CaseExecutionInput `json:"items"`
		ActualResult string                     `json:"actual_result"`
	}
	if err := decodeJSON(r, &input); err != nil {
		writeError(w, http.StatusBadRequest, "用例执行参数无效")
		return
	}
	completed, err := app.store.CompleteTestCaseExecutions(projectID, input.Items, input.ActualResult, actor)
	switch {
	case errors.Is(err, store.ErrUnauthorized):
		writeError(w, http.StatusForbidden, "没有执行用例的权限")
	case errors.Is(err, store.ErrInvalidState):
		writeError(w, http.StatusBadRequest, "请检查用例编号和执行结果")
	case err != nil:
		writeStoreError(w, err)
	default:
		writeJSON(w, http.StatusOK, map[string]any{"completed": completed, "actual_result": strings.TrimSpace(input.ActualResult)})
	}
}

func (app *App) moveTestCases(w http.ResponseWriter, r *http.Request, projectID int64) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	actor, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	if !app.store.CanManageTestCases(actor, projectID) {
		writeError(w, http.StatusForbidden, "project test case permission required")
		return
	}
	var input struct {
		IDs         []int64 `json:"ids"`
		Destination string  `json:"destination"`
	}
	if err := decodeJSON(r, &input); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	cases, err := app.store.MoveTestCases(projectID, input.IDs, input.Destination, actor)
	switch {
	case errors.Is(err, store.ErrInvalidState):
		writeError(w, http.StatusBadRequest, "存在缺少测试步骤的用例，请补充步骤或删除异常用例后重试")
		return
	case errors.Is(err, store.ErrStateTransition):
		writeError(w, http.StatusBadRequest, "所选用例当前状态不支持移至目标位置，请刷新后重试")
		return
	case err != nil:
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"test_cases": cases})
}
