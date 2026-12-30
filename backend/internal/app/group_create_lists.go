package app

import (
	"cmp"
	"fmt"
	"slices"
	"strings"
	"time"

	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

type groupCreateList struct {
	ID   int64
	Name string
	Path string
}

type groupCreateDraft struct {
	StatusLabel      string                 `json:"status_label,omitempty"`
	Task             *store.CreateTaskInput `json:"task,omitempty"`
	Bug              *store.CreateBugInput  `json:"bug,omitempty"`
	BugFollowers     []int64                `json:"bug_followers,omitempty"`
	BugVersionEdited bool                   `json:"bug_version_edited,omitempty"`
}

func (app *App) groupCreateLists(projectID int64, actor domain.User, kind string) ([]groupCreateList, error) {
	return app.groupDestinationLists(projectID, actor, kind, true)
}

func (app *App) groupDestinationLists(projectID int64, actor domain.User, kind string, creating bool) ([]groupCreateList, error) {
	if kind != "task" && kind != "bug" {
		return nil, store.ErrInvalidState
	}
	grants, err := app.store.ProjectPermissions(actor, projectID)
	if err != nil {
		return nil, err
	}
	permission := "field:update"
	if creating {
		permission = kind + ":create"
	}
	if !grants[permission] {
		return nil, store.ErrUnauthorized
	}
	lists, err := app.groupWorkLists(projectID, actor, kind)
	if err != nil {
		return nil, err
	}
	// A defect must start in one of the destination list's status groups.
	var bugDestinations map[int64]bool
	if creating && kind == "bug" {
		groups, err := app.store.ListBugGroups(projectID, actor)
		if err != nil {
			return nil, err
		}
		bugDestinations = make(map[int64]bool)
		for _, group := range groups {
			bugDestinations[group.BugListID] = true
		}
	}
	byID := make(map[int64]domain.TaskList, len(lists))
	parents := make(map[int64]bool)
	for _, list := range lists {
		if list.ID > 0 && list.ProjectID == projectID {
			byID[list.ID] = list
			parents[list.ParentID] = true
		}
	}
	var result []groupCreateList
	for id, list := range byID {
		if list.ParentID <= 0 || parents[id] || (bugDestinations != nil && !bugDestinations[id]) {
			continue
		}
		if path := groupCreateListPath(list, byID); path != "" {
			result = append(result, groupCreateList{ID: id, Name: list.Name, Path: path})
		}
	}
	slices.SortFunc(result, func(a, b groupCreateList) int {
		if byPath := strings.Compare(a.Path, b.Path); byPath != 0 {
			return byPath
		}
		return cmp.Compare(a.ID, b.ID)
	})
	return result, nil
}

// An incomplete path can point to a hidden parent or an invalid hierarchy.
func groupCreateListPath(list domain.TaskList, visible map[int64]domain.TaskList) string {
	var parts []string
	for len(parts) < len(visible) {
		parts = append(parts, strings.Join(strings.Fields(list.Name), " "))
		if list.ParentID == 0 {
			slices.Reverse(parts)
			return strings.Join(parts, " / ")
		}
		parent, ok := visible[list.ParentID]
		if !ok {
			break
		}
		list = parent
	}
	return ""
}

// Recommendations affect the list picker only. Until a list is selected,
// its status and version defaults must not be copied to the draft.
func groupDraftSelectedList(lists []groupCreateList, listID int64) groupCreateList {
	for _, list := range lists {
		if list.ID == listID {
			return list
		}
	}
	return groupCreateList{}
}
func (app *App) buildGroupCreateDraft(projectID int64, actor domain.User, kind, title string, list groupCreateList) (*groupCreateDraft, error) {
	title = strings.TrimSpace(title)
	if kind == "task" {
		configs, err := app.store.ListProjectFieldConfigurations(projectID, actor)
		if err != nil {
			return nil, err
		}
		input := store.CreateTaskInput{
			ProjectID:  projectID,
			TaskListID: list.ID,
			Title:      title,
			Type:       domain.TaskTypeOther,
			Status:     domain.TaskStatusNew,
		}
		for _, config := range configs {
			if config.Target == "task" && config.FieldKey == "priority" {
				input.Priority = workCreationOption(config.Options, "P2")
				break
			}
		}
		if err := app.applyWorkCreationDefaults(actor, projectID, "task", &input.AssigneeID, &input.StartDate, &input.DueDate, nil, time.Now(), input.DateSettings); err != nil {
			return nil, err
		}
		draft := &groupCreateDraft{Task: &input}
		return draft, app.setGroupDraftInitialStatus(projectID, actor, draft, list.ID)
	}
	input := store.CreateBugInput{
		ProjectID: projectID,
		BugListID: list.ID,
		Title:     title,
	}
	if err := app.applyBugCreationFieldDefaults(&input, actor, list.Name, nil); err != nil {
		return nil, err
	}
	if err := app.applyWorkCreationDefaults(actor, projectID, "bug", &input.AssigneeID, &input.StartDate, &input.DueDate, nil, time.Now(), nil); err != nil {
		return nil, err
	}
	var followers []int64
	if actor.ID > 0 {
		followers = []int64{actor.ID}
	}
	draft := &groupCreateDraft{Bug: &input, BugFollowers: followers}
	return draft, app.setGroupDraftInitialStatus(projectID, actor, draft, list.ID)
}

// Use the same initial group as the system's create form, including lists
// which have replaced all the standard status names.
func (app *App) setGroupDraftInitialStatus(projectID int64, actor domain.User, draft *groupCreateDraft, listID int64) error {
	if listID <= 0 {
		return nil
	}
	if draft.Task != nil {
		rows, err := app.store.ListTaskGroups(projectID, actor)
		if err != nil {
			return err
		}
		var groups []domain.TaskGroup
		for _, g := range rows {
			if g.ProjectID == projectID && g.TaskListID == listID {
				groups = append(groups, g)
			}
		}
		group, status := store.InitialTaskGroup(groups)
		draft.Task.TaskGroupID, draft.Task.Status = group.ID, status
		draft.StatusLabel = listGroupDisplayName(group.Name)
		return nil
	}
	rows, err := app.store.ListBugGroups(projectID, actor)
	if err != nil {
		return err
	}
	var groups []domain.BugGroup
	for _, g := range rows {
		if g.ProjectID == projectID && g.BugListID == listID {
			groups = append(groups, g)
		}
	}
	group, err := store.InitialBugGroup(groups)
	if err != nil {
		return err
	}
	draft.Bug.BugGroupID = group.ID
	draft.StatusLabel = listGroupDisplayName(group.Name)
	return nil
}

func (app *App) syncGroupCreateDraftList(projectID int64, actor domain.User, kind string, draft *groupCreateDraft, list groupCreateList) error {
	if draft == nil || list.ID <= 0 {
		return store.ErrInvalidState
	}
	switch {
	case kind == "task" && draft.Task != nil:
		if draft.Task.TaskListID == list.ID {
			return nil
		}
		draft.Task.TaskListID = list.ID
	case kind == "bug" && draft.Bug != nil:
		if draft.Bug.BugListID == list.ID {
			return nil
		}
		draft.Bug.BugListID = list.ID
		if !draft.BugVersionEdited {
			fields, err := app.store.ListTaskCustomFieldDefinitions(projectID, actor)
			if err != nil {
				return err
			}
			draft.Bug.FoundVersionID = defaultBugVersionID(app.store.ListVersions(projectID), fields, list.Name)
		}
	default:
		return store.ErrInvalidState
	}
	return app.setGroupDraftInitialStatus(projectID, actor, draft, list.ID)
}
func (app *App) groupCreateDraftPreviewFields(projectID int64, actor domain.User, cmd groupWorkCommand, list groupCreateList) string {
	if cmd.Draft == nil {
		return ""
	}
	listPath := list.Path
	if cmd.ListID == 0 {
		listPath = "未选择（请先指定清单）"
	}
	if cmd.Kind == "task" && cmd.Draft.Task != nil {
		in := cmd.Draft.Task
		preview := domain.Task{
			ProjectID:     projectID,
			ParentTaskID:  in.ParentTaskID,
			ModuleID:      in.ModuleID,
			VersionID:     in.VersionID,
			TaskListID:    in.TaskListID,
			TaskGroupID:   in.TaskGroupID,
			Title:         in.Title,
			Description:   in.Description,
			Type:          in.Type,
			Status:        in.Status,
			Priority:      in.Priority,
			AssigneeID:    in.AssigneeID,
			CreatedBy:     actor.ID,
			ReporterID:    actor.ID,
			StartDate:     in.StartDate,
			DueDate:       in.DueDate,
			EstimateHours: in.EstimateHours,
			FollowerIDs:   in.FollowerIDs,
			CustomFields:  in.CustomFields,
		}
		if cmd.ListID == 0 {
			preview.TaskListID = 0
		}
		fields, err := app.groupWorkRecordFields(projectID, actor, &preview, nil, listPath)
		if err == nil {
			return fields
		}
		return ""
	}
	if cmd.Kind == "bug" && cmd.Draft.Bug != nil {
		in := cmd.Draft.Bug
		preview := domain.Bug{
			ProjectID:         projectID,
			BugListID:         in.BugListID,
			BugGroupID:        in.BugGroupID,
			ModuleID:          in.ModuleID,
			FoundVersionID:    in.FoundVersionID,
			FixedVersionID:    in.FixedVersionID,
			RelatedTaskID:     in.RelatedTaskID,
			RelatedTestCaseID: in.RelatedTestCaseID,
			Title:             in.Title,
			Description:       in.Description,
			Type:              in.Type,
			Status:            domain.BugStatusNew,
			Priority:          in.Priority,
			Severity:          in.Severity,
			IsReproducible:    in.IsReproducible,
			Platforms:         in.Platforms,
			AssigneeID:        in.AssigneeID,
			CreatedBy:         actor.ID,
			ReporterID:        actor.ID,
			StartDate:         in.StartDate,
			DueDate:           in.DueDate,
			ReproduceSteps:    in.ReproduceSteps,
			ExpectedResult:    in.ExpectedResult,
			ActualResult:      in.ActualResult,
			Environment:       in.Environment,
			FollowerIDs:       cmd.Draft.BugFollowers,
		}
		if cmd.ListID == 0 {
			preview.BugListID = 0
		}
		fields, err := app.groupWorkRecordFields(projectID, actor, nil, &preview, listPath)
		if err == nil {
			return fields
		}
	}
	return ""
}

func groupCreatePrompt(cmd groupWorkCommand, lists []groupCreateList, page int, preferredID int64) string {
	return formatGroupCreatePrompt(cmd, lists, page, preferredID, "")
}

func (app *App) renderGroupCreatePrompt(projectID int64, actor domain.User, cmd groupWorkCommand, lists []groupCreateList, page int, preferredID int64) string {
	selectedList := groupDraftSelectedList(lists, cmd.ListID)
	fields := app.groupCreateDraftPreviewFields(projectID, actor, cmd, selectedList)
	return formatGroupCreatePrompt(cmd, lists, page, preferredID, fields)
}

func formatGroupCreatePrompt(cmd groupWorkCommand, lists []groupCreateList, page int, preferredID int64, fields string) string {
	kind := groupWorkNames[cmd.Kind]
	title := strings.Join(strings.Fields(cmd.Text), " ")
	if cmd.Draft != nil {
		if cmd.Kind == "task" && cmd.Draft.Task != nil && strings.TrimSpace(cmd.Draft.Task.Title) != "" {
			title = strings.Join(strings.Fields(cmd.Draft.Task.Title), " ")
		} else if cmd.Kind == "bug" && cmd.Draft.Bug != nil && strings.TrimSpace(cmd.Draft.Bug.Title) != "" {
			title = strings.Join(strings.Fields(cmd.Draft.Bug.Title), " ")
		}
	}
	if len(lists) == 0 {
		return fmt.Sprintf("新建%s「%s」需要一个可写入的%s清单。当前项目中没有可选清单。", kind, title, kind)
	}
	const pageSize = 6
	pages := 1 + (len(lists)-1)/pageSize
	if page < 1 || page > pages {
		return fmt.Sprintf("共有 %d 个%s清单（%d 页）。请发送「清单 第1页」查看，或回复「1」取消。", len(lists), kind, pages)
	}
	var b strings.Builder
	fmt.Fprintf(&b, "待确认：新建%s「%s」\n可选%s清单共 %d 个（第%d页 / 共%d页）", kind, title, kind, len(lists), page, pages)
	start := (page - 1) * pageSize
	for _, list := range lists[start:min(start+pageSize, len(lists))] {
		fmt.Fprintf(&b, "\n#%d %s", list.ID, list.Path)
		if list.ID == preferredID {
			b.WriteString("（推荐）")
		}
	}
	if fields != "" {
		b.WriteString("\n")
		b.WriteString(fields)
	}
	if cmd.ListID == 0 && cmd.Status != "" {
		fmt.Fprintf(&b, "\n待核对状态：%s（选择清单后校验）", cmd.Status)
	}
	hasChosenList := cmd.ListID > 0 && slices.ContainsFunc(lists, func(l groupCreateList) bool { return l.ID == cmd.ListID })
	if hasChosenList {
		b.WriteString("\n请在 10 分钟内回复：确认【0】，取消【1】，更改字段【2】。")
	} else {
		fmt.Fprintf(&b, "\n请在 10 分钟内回复「选择清单 #编号」或「确认清单 #编号」选择目标（例如「确认清单 #%d」），也可回复：取消【1】，更改字段【2】。", lists[start].ID)
	}
	if page < pages {
		fmt.Fprintf(&b, "\n查看下一页请回复「清单 第%d页」。", page+1)
	}
	return b.String()
}
