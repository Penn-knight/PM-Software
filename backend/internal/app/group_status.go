package app

import (
	"fmt"
	"slices"
	"strconv"
	"strings"

	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

const groupStatusChanged = "所属清单或状态已变更，本次未修改。请核对最新状态后重新发送指令。"

// A snapshot belongs to one authorized project and item type, never to a
// session. Renaming a list group does not rewrite status on its existing rows.
type groupWorkStatuses struct {
	kind    string
	byGroup map[listGroupKey]groupCurrentStatus
	options map[int64][]groupEditChoice
	fields  map[string]string
}

type groupCurrentStatus struct {
	label, meaning string
	rawName        string
}

func (s groupCurrentStatus) done(kind string) bool {
	if kind == "task" {
		return dashboardTaskCompleted(s.meaning)
	}
	return dashboardBugCompleted(s.meaning)
}

func (s groupWorkStatuses) current(listID, groupID int64, raw string) groupCurrentStatus {
	if current, ok := s.byGroup[listGroupKey{listID, groupID}]; ok {
		return current
	}
	if (s.kind == "task" && listID > 0) || strings.HasPrefix(raw, "group:") {
		return groupCurrentStatus{label: "未分组"}
	}
	if label := s.fields[raw]; label != "" {
		return groupCurrentStatus{label: label, meaning: raw}
	}
	if label := reportStatusLabel(raw, ""); label != "" {
		return groupCurrentStatus{label: label, meaning: raw}
	}
	return groupCurrentStatus{label: "未分组", meaning: raw}
}

func (s groupWorkStatuses) hasVisibleLabel(items []store.InstrumentItem, candidates groupQuerySet) bool {
	seen := make(map[int64]bool)
	for _, item := range items {
		listID, _ := groupListAndStatusGroup(s.kind, item)
		if seen[listID] {
			continue
		}
		seen[listID] = true
		for _, option := range s.options[listID] {
			if candidates[strings.ToLower(option.label)] {
				return true
			}
		}
	}
	return false
}

func (app *App) groupWorkStatuses(projectID int64, actor domain.User, kind string) (groupWorkStatuses, error) {
	configs, err := app.store.ListProjectFieldConfigurations(projectID, actor)
	if err != nil {
		return groupWorkStatuses{}, err
	}
	return app.groupWorkStatusesFromConfigs(projectID, actor, kind, configs)
}

func (app *App) groupWorkStatusesFromConfigs(projectID int64, actor domain.User, kind string, configs []domain.ProjectFieldConfiguration) (groupWorkStatuses, error) {
	s := groupWorkStatuses{kind: kind, byGroup: make(map[listGroupKey]groupCurrentStatus), options: make(map[int64][]groupEditChoice), fields: make(map[string]string)}
	for _, config := range configs {
		if config.Target != kind || config.FieldKey != "status" {
			continue
		}
		for _, option := range config.Options {
			label := reportStatusLabel(option.ID, option.Label)
			s.fields[option.ID] = label
			if !option.Active || (kind == "bug" && option.ID == "ready_for_test") {
				continue
			}
			if kind == "task" {
				switch option.ID {
				case "fixed", "review", "reopened", "rejected":
					continue
				}
			}
			s.options[0] = append(s.options[0], groupEditChoice{option.ID, label})
		}
		break
	}
	add := func(pid, listID, id int64, name string) {
		if pid != projectID || listID <= 0 || id <= 0 {
			return // personal folders are not workflow statuses
		}
		label := listGroupDisplayName(name)
		if label == "" {
			label = "未分组"
		}
		s.byGroup[listGroupKey{listID, id}] = groupCurrentStatus{label: label, meaning: store.ListGroupStatus(id, name), rawName: name}
		s.options[listID] = append(s.options[listID], groupEditChoice{fmt.Sprintf("group:%d", id), label})
	}
	if kind == "task" {
		groups, err := app.store.ListTaskGroups(projectID, actor)
		if err != nil {
			return s, err
		}
		for _, g := range groups {
			add(g.ProjectID, g.TaskListID, g.ID, g.Name)
		}
	} else {
		groups, err := app.store.ListBugGroups(projectID, actor)
		if err != nil {
			return s, err
		}
		for _, g := range groups {
			add(g.ProjectID, g.BugListID, g.ID, g.Name)
		}
	}
	return s, nil
}

// Resolve deferred names only after list selection. Revalidate a pinned ID
// before consuming the confirmation so a deleted status can still be edited.
func (app *App) resolveDraftStatus(projectID int64, actor domain.User, cmd *groupWorkCommand) (string, error) {
	statuses, err := app.groupWorkStatusesFromConfigs(projectID, actor, cmd.Kind, nil)
	if err != nil {
		return "", err
	}
	draft := cmd.Draft
	options := statuses.options[cmd.ListID]
	if cmd.Status != "" {
		field := groupEditableField{key: "status", options: options}
		_, problem, err := app.applyGroupFieldEdit(projectID, actor, cmd.Kind, draft, field, cmd.Status)
		if problem == "" && err == nil {
			cmd.Status = ""
		}
		return problem, err
	}
	var groupID int64
	switch {
	case cmd.Kind == "task" && draft.Task != nil && draft.Task.TaskListID == cmd.ListID:
		groupID = draft.Task.TaskGroupID
	case cmd.Kind == "bug" && draft.Bug != nil && draft.Bug.BugListID == cmd.ListID:
		groupID = draft.Bug.BugGroupID
	default:
		return "草稿所属清单已变更，请重新选择清单。", nil
	}
	current, ok := statuses.byGroup[listGroupKey{cmd.ListID, groupID}]
	if !ok {
		if cmd.Kind == "task" && groupID == 0 && len(options) == 0 {
			return "", nil // A task list with no groups allows an ungrouped task.
		}
		if len(options) == 0 {
			return "当前清单没有可选状态，请重新选择清单。", nil
		}
		return "草稿中的状态已不可用，请发送「状态=新状态」。可选状态：" + groupEditOptionNames(options), nil
	}
	draft.StatusLabel = current.label
	return "", nil
}

func groupStatusChoice(options []groupEditChoice, value string) (groupEditChoice, string) {
	value = strings.TrimSpace(value)
	if strings.HasPrefix(value, "【") || strings.HasPrefix(value, "[") {
		if inner, rest, err := takeGroupQueryAtom(value); err == nil && rest == "" {
			value = inner
		}
	}
	var match, byID groupEditChoice
	for _, option := range options {
		if option.id == value {
			byID = option
		}
		if strings.EqualFold(option.label, value) {
			if match.id != "" {
				return groupEditChoice{}, "操作未执行，当前清单中有多个同名状态，请先在系统中区分名称。"
			}
			match = option
		}
	}
	if match.id != "" {
		return match, ""
	}
	if byID.id != "" {
		return byID, ""
	}
	if len(options) == 0 {
		return groupEditChoice{}, "操作未执行，当前清单没有可选状态。"
	}
	return groupEditChoice{}, "操作未执行，请选择当前可用的状态：" + groupEditOptionNames(options) + "。"
}

// Workflow edges are local to a list. Locate the current stage in the
// destination by its display name first, then by its standard meaning.
// A custom stage unique to the source has no corresponding outgoing edge.
func (s groupWorkStatuses) planMove(projectID, listID, groupID int64, raw string, toList, toGroup int64) (*store.ListStatusMove, error) {
	from := s.current(listID, groupID, raw)
	target, ok := s.byGroup[listGroupKey{toList, toGroup}]
	if !ok || listID == toList {
		return nil, store.ErrInvalidState
	}
	move := &store.ListStatusMove{
		ProjectID: projectID, FromListID: listID, FromGroupID: groupID, FromStatus: raw, FromName: from.rawName,
		ToListID: toList, ToGroupID: toGroup, ToName: target.rawName,
	}
	best, matches := 0, 0
	for key, candidate := range s.byGroup {
		if key.listID != toList {
			continue
		}
		score := 0
		if strings.EqualFold(from.label, candidate.label) {
			score = 2
		} else if from.meaning != "" && from.meaning == candidate.meaning {
			score = 1
		}
		if score == 0 || score < best {
			continue
		}
		if score > best {
			best, matches = score, 0
			move.WorkflowFromID, move.WorkflowFromName = key.groupID, candidate.rawName
		}
		matches++
	}
	if matches > 1 {
		return nil, store.ErrInvalidState
	}
	return move, nil
}

// Validate before updating accompanying fields. Store writes still enforce
// permissions and workflow rules at submission time.
func (app *App) checkGroupTransition(projectID int64, actor domain.User, kind string, from int64, target string) error {
	if from <= 0 || !strings.HasPrefix(target, "group:") {
		return nil
	}
	to, err := strconv.ParseInt(strings.TrimPrefix(target, "group:"), 10, 64)
	if err != nil {
		return store.ErrInvalidState
	}
	workflow, err := app.store.GroupWorkflow(projectID, kind, actor)
	if err != nil {
		return err
	}
	if slices.Contains(workflow.Blocked, store.GroupWorkflowEdge{From: from, To: to}) {
		return store.ErrStateTransition
	}
	return nil
}
