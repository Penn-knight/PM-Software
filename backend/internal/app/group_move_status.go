package app

import (
	"fmt"
	"slices"
	"strconv"
	"strings"

	"project-management-system/backend/internal/domain"
)

// A number is relative to the menu the sender actually saw. Keep both the
// ID and display name so reordering, renaming or replacing a group is safe.
type groupMoveOption struct {
	ID, Label string
}

type groupMoveSource struct {
	ItemID, ListID, GroupID int64
	Status, Label           string
}

type groupMoveMenu struct {
	Source  groupMoveSource
	Path    string
	Options []groupMoveOption
}

func newGroupMoveMenu(itemID, listID, groupID int64, status, label, path string, options []groupEditChoice) *groupMoveMenu {
	menu := &groupMoveMenu{
		Source: groupMoveSource{itemID, listID, groupID, status, label},
		Path:   path,
	}
	for _, choice := range options {
		menu.Options = append(menu.Options, groupMoveOption{choice.id, choice.label})
	}
	return menu
}

func (m *groupMoveMenu) named(label string) (groupMoveOption, bool) {
	var match groupMoveOption
	for _, option := range m.Options {
		if strings.EqualFold(option.Label, label) {
			if match.ID != "" {
				return groupMoveOption{}, false
			}
			match = option
		}
	}
	return match, match.ID != ""
}

func (m *groupMoveMenu) sameOptions(other *groupMoveMenu) bool {
	return m.Path == other.Path && slices.Equal(m.Options, other.Options)
}

func (m *groupMoveMenu) resolve(cmd groupWorkCommand) (groupMoveOption, bool) {
	if cmd.MoveMenu == nil && cmd.Move == nil {
		return m.named(m.Source.Label)
	}
	if cmd.MoveMenu != nil && !m.sameOptions(cmd.MoveMenu) {
		return groupMoveOption{}, false
	}
	for _, option := range m.Options {
		if option.ID == cmd.Status {
			return option, true
		}
	}
	return groupMoveOption{}, false
}

func (m *groupMoveMenu) prompt(cmd groupWorkCommand, notice string) string {
	var b strings.Builder
	fmt.Fprintf(&b, "选择状态 · %s #%d\n目标清单：%s\n当前状态：%s\n", groupWorkNames[cmd.Kind], cmd.Number, m.Path, m.Source.Label)
	if notice == "" {
		notice = "目标清单没有同名状态，请选择移动后的状态。"
		for _, option := range m.Options {
			if strings.EqualFold(option.Label, m.Source.Label) {
				notice = "目标清单有多个同名状态，请按序号选择。"
				break
			}
		}
	}
	b.WriteString(notice)
	for i, option := range m.Options {
		fmt.Fprintf(&b, "\n#%d %s", i+1, option.Label)
	}
	b.WriteString("\n请在 10 分钟内回复「选择状态 #1」选择第一项，也可回复「选择状态 状态名」。回复「1」取消。")
	return b.String()
}

func (p *groupExistingFieldUpdate) bindPrompt(cmd *groupWorkCommand, title string) string {
	cmd.Priority, cmd.Severity = p.priorityID, p.severityID
	cmd.Status, cmd.Text = p.newStatus, p.draft.StatusLabel
	cmd.ListID, cmd.Move, cmd.MoveMenu = p.newListID, p.move, p.menu
	if p.menu != nil {
		return p.menu.prompt(*cmd, "")
	}
	return fmt.Sprintf("待确认：修改%s #%d「%s」\n%s\n请在 10 分钟内回复：确认【0】，取消【1】。", groupWorkNames[cmd.Kind], cmd.Number, strings.Join(strings.Fields(title), " "), strings.Join(p.summary, "\n"))
}

func (m *groupMoveMenu) pick(input groupWorkCommand) string {
	value := input.Text
	switch input.Action {
	case "choose_status":
		if strings.HasPrefix(value, "#") || strings.HasPrefix(value, "＃") {
			n, err := strconv.Atoi(strings.TrimSpace(strings.TrimLeft(value, "#＃")))
			if err == nil && n > 0 && n <= len(m.Options) {
				return m.Options[n-1].ID
			}
			return ""
		}
	case "edit_field":
		key, label, ok := splitGroupFieldEdit(value)
		if !ok || (key != "状态" && key != "当前状态") {
			return ""
		}
		value = label
	default:
		return ""
	}
	option, _ := m.named(value)
	return option.ID
}

type groupMoveStep int

const (
	moveRetry groupMoveStep = iota
	moveInvalidated
	moveRefresh
	moveSelected
)

func (app *App) chooseGroupMoveStatus(projectID int64, actor domain.User, cmd *groupWorkCommand, input groupWorkCommand) (groupMoveStep, string, error) {
	item, reply, err := app.resolveGroupStatusItem(projectID, actor, cmd)
	if err != nil || reply != "" {
		return moveInvalidated, reply, err
	}
	candidate := *cmd
	candidate.Status = cmd.MoveMenu.pick(input)
	prep, problem, err := app.prepareGroupExistingFieldUpdate(projectID, actor, candidate, item)
	if err != nil {
		reply, err := groupWorkStoreError(err)
		return moveRetry, reply + "\n请重新选择状态，或回复「1」取消。", err
	}
	if problem != "" {
		return moveInvalidated, problem, nil
	}
	if (cmd.Priority != "" && cmd.Priority != prep.priorityID) || (cmd.Severity != "" && cmd.Severity != prep.severityID) {
		return moveInvalidated, "优先级或严重程度已变更，本次未修改。请核对后重新发送指令。", nil
	}
	if menu := prep.menu; menu != nil {
		if !menu.sameOptions(cmd.MoveMenu) {
			cmd.MoveMenu = menu
			return moveRefresh, menu.prompt(*cmd, "目标清单的状态已更新，请按最新列表重新选择。"), nil
		}
		return moveRetry, menu.prompt(*cmd, "请按以下序号或名称选择状态，例如「选择状态 #1」。"), nil
	}
	return moveSelected, prep.bindPrompt(cmd, item.Title), nil
}
