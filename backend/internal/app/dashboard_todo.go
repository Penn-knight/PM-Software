package app

import (
	"errors"
	"log"
	"net/http"
	"sync"

	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

func todoTaskFields(t *store.InstrumentItem) dashboardFields {
	return dashboardFields{t.ProjectID, t.AssigneeID, t.CreatedBy, listGroupKey{t.TaskListID, t.TaskGroupID}, t.Status}
}

func todoBugFields(b *store.InstrumentItem) dashboardFields {
	return dashboardFields{b.ProjectID, b.AssigneeID, b.CreatedBy, listGroupKey{b.BugListID, b.BugGroupID}, b.Status}
}

// Called after requestedVisibleProject. The todo table sorts by deadline and
// opens details by ID, so it needs neither full records nor message history.
func (app *App) writeProjectTodo(w http.ResponseWriter, r *http.Request, projectID int64, user domain.User) {
	ctx := r.Context()
	var tasks, bugs, cases []store.InstrumentItem
	var taskErr, bugErr, caseErr error
	var reads sync.WaitGroup
	reads.Go(func() { tasks, taskErr = app.store.InstrumentItems(ctx, projectID, "tasks") })
	reads.Go(func() { bugs, bugErr = app.store.InstrumentItems(ctx, projectID, "bugs") })
	reads.Go(func() { cases, caseErr = app.store.InstrumentItems(ctx, projectID, "test_cases") })
	reads.Wait()
	if err := errors.Join(taskErr, bugErr, caseErr); err != nil {
		log.Printf("todo read failed: project=%d: %v", projectID, err)
		writeError(w, http.StatusServiceUnavailable, "dashboard data temporarily unavailable")
		return
	}
	work := newDashboardWork(todoTaskFields, todoBugFields)
	if err := work.addProject(ctx, app.store, projectID, user, tasks, bugs); err != nil {
		writeStoreError(w, err)
		return
	}
	reviews := []store.InstrumentItem{}
	for _, item := range cases {
		if item.ProjectID == projectID && item.AssigneeID == user.ID && item.Status == domain.TestCaseStatusPendingReview {
			reviews = append(reviews, item)
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"tasks":                    work.tasks,
		"bugs":                     work.bugs,
		"verify_bugs":              work.verifyBugs,
		"test_cases":               reviews,
		"task_groups":              work.taskGroups,
		"bug_groups":               work.bugGroups,
		"visible_project_count":    1,
		"assigned_task_count":      len(work.tasks),
		"assigned_bug_count":       len(work.bugs),
		"verify_bug_count":         len(work.verifyBugs),
		"assigned_test_case_count": len(reviews),
	})
}
