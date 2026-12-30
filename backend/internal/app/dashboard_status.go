package app

import (
	"context"

	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

func dashboardTaskCompleted(status string) bool {
	return status == domain.TaskStatusDone || status == domain.TaskStatusClosed || status == domain.TaskStatusCancelled
}

func dashboardBugCompleted(status string) bool {
	return status == domain.BugStatusVerified || status == domain.BugStatusClosed || status == "done"
}

// Full dashboard rows and compact todo rows use the same selection rules.
type dashboardWork[T, B any] struct {
	tasks            []T
	bugs, verifyBugs []B
	taskGroups       []dashboardGroup
	bugGroups        []dashboardGroup
	taskFields       func(*T) dashboardFields
	bugFields        func(*B) dashboardFields
}

type dashboardFields struct {
	projectID, assigneeID, createdBy int64
	group                            listGroupKey
	status                           string
}

func newDashboardWork[T, B any](taskFields func(*T) dashboardFields, bugFields func(*B) dashboardFields) dashboardWork[T, B] {
	return dashboardWork[T, B]{
		tasks: []T{}, bugs: []B{}, verifyBugs: []B{},
		taskGroups: []dashboardGroup{}, bugGroups: []dashboardGroup{},
		taskFields: taskFields, bugFields: bugFields,
	}
}

func dashboardTaskFields(t *domain.Task) dashboardFields {
	return dashboardFields{t.ProjectID, t.AssigneeID, t.CreatedBy, listGroupKey{t.TaskListID, t.TaskGroupID}, t.Status}
}

func dashboardBugFields(b *domain.Bug) dashboardFields {
	return dashboardFields{b.ProjectID, b.AssigneeID, b.CreatedBy, listGroupKey{b.BugListID, b.BugGroupID}, b.Status}
}

// Each index is local to one authorized project. Personal groups (list ID
// zero) are organizational folders and do not determine workflow status.
type listGroupKey struct {
	listID, groupID int64
}

type dashboardGroup struct {
	ID         int64  `json:"id"`
	ProjectID  int64  `json:"project_id"`
	TaskListID int64  `json:"task_list_id,omitempty"`
	BugListID  int64  `json:"bug_list_id,omitempty"`
	Name       string `json:"name"`
	status     string
	used       bool
}

func (g *dashboardGroup) include(groups *[]dashboardGroup) {
	if g != nil && !g.used {
		*groups = append(*groups, *g)
		g.used = true
	}
}

func dashboardGroups(ctx context.Context, data store.Store, projectID int64, user domain.User, needTasks, needBugs bool) ([]domain.TaskGroup, []domain.BugGroup, error) {
	if !needTasks && !needBugs {
		return nil, nil, nil
	}
	if reader, ok := data.(interface {
		DashboardGroupsContext(context.Context, int64) ([]domain.TaskGroup, []domain.BugGroup, error)
	}); ok {
		return reader.DashboardGroupsContext(ctx, projectID)
	}
	var taskGroups []domain.TaskGroup
	var bugGroups []domain.BugGroup
	var err error
	if needTasks {
		taskGroups, err = data.ListTaskGroups(projectID, user)
	}
	if needBugs && err == nil {
		bugGroups, err = data.ListBugGroups(projectID, user)
	}
	return taskGroups, bugGroups, err
}

func (work *dashboardWork[T, B]) addProject(ctx context.Context, data store.Store, projectID int64, user domain.User, tasks []T, bugs []B) error {
	needTasks, needBugs := false, false
	for i := range tasks {
		t := work.taskFields(&tasks[i])
		if t.projectID == projectID && t.assigneeID == user.ID && t.group.listID > 0 && t.group.groupID > 0 {
			needTasks = true
			break
		}
	}
	for i := range bugs {
		b := work.bugFields(&bugs[i])
		if b.projectID == projectID && (b.assigneeID == user.ID || b.createdBy == user.ID) && b.group.listID > 0 && b.group.groupID > 0 {
			needBugs = true
			break
		}
	}
	taskRows, bugRows, err := dashboardGroups(ctx, data, projectID, user, needTasks, needBugs)
	if err != nil {
		return err
	}
	taskGroups := make(map[listGroupKey]*dashboardGroup)
	for _, g := range taskRows {
		if g.ProjectID == projectID && g.TaskListID > 0 && g.ID > 0 {
			taskGroups[listGroupKey{g.TaskListID, g.ID}] = &dashboardGroup{
				ID: g.ID, ProjectID: projectID, TaskListID: g.TaskListID, Name: g.Name, status: store.ListGroupStatus(g.ID, g.Name),
			}
		}
	}
	for i := range tasks {
		task := work.taskFields(&tasks[i])
		if task.projectID != projectID || task.assigneeID != user.ID {
			continue
		}
		group := taskGroups[task.group]
		status := task.status
		if group != nil {
			status = group.status
		}
		if !dashboardTaskCompleted(status) {
			work.tasks = append(work.tasks, tasks[i])
			group.include(&work.taskGroups)
		}
	}

	bugGroups := make(map[listGroupKey]*dashboardGroup)
	for _, g := range bugRows {
		if g.ProjectID == projectID && g.BugListID > 0 && g.ID > 0 {
			bugGroups[listGroupKey{g.BugListID, g.ID}] = &dashboardGroup{
				ID: g.ID, ProjectID: projectID, BugListID: g.BugListID, Name: g.Name, status: store.ListGroupStatus(g.ID, g.Name),
			}
		}
	}
	for i := range bugs {
		bug := work.bugFields(&bugs[i])
		if bug.projectID != projectID || (bug.assigneeID != user.ID && bug.createdBy != user.ID) {
			continue
		}
		group := bugGroups[bug.group]
		status := bug.status
		if group != nil {
			status = group.status
		}
		if bug.assigneeID == user.ID && !dashboardBugCompleted(status) {
			work.bugs = append(work.bugs, bugs[i])
			group.include(&work.bugGroups)
		}
		if bug.createdBy == user.ID && status == domain.BugStatusFixed {
			work.verifyBugs = append(work.verifyBugs, bugs[i])
			group.include(&work.bugGroups)
		}
	}
	return nil
}
