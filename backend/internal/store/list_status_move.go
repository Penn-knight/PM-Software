package store

import (
	"fmt"
	"strings"

	"project-management-system/backend/internal/domain"
)

// ListStatusMove pins the groups resolved by the server. A group ID belongs
// to one list, so a transition can only use the destination's workflow.
type ListStatusMove struct {
	ProjectID, FromListID, FromGroupID, ToListID, ToGroupID int64
	FromStatus, FromName, ToName                            string
	WorkflowFromID                                          int64
	WorkflowFromName                                        string
}

func (m ListStatusMove) matches(projectID, listID, groupID int64, status string) bool {
	return m.ProjectID == projectID && m.FromListID == listID && m.FromGroupID == groupID &&
		m.FromStatus == status && m.ToListID > 0 && m.ToListID != listID &&
		m.ToGroupID > 0 && m.ToName != ""
}

func (m ListStatusMove) targetKey() string {
	return fmt.Sprintf("group:%d", m.ToGroupID)
}

func (m ListStatusMove) matchesTask(task domain.Task, input UpdateTaskFieldsInput) bool {
	return m.matches(task.ProjectID, task.TaskListID, task.TaskGroupID, task.Status) &&
		input.TaskListID != nil && *input.TaskListID == m.ToListID &&
		input.Status != nil && *input.Status == m.targetKey()
}

func (s *MemoryStore) checkListMoveLocked(kind string, m ListStatusMove) error {
	lists := s.taskLists
	if kind == "bug" {
		lists = s.bugLists
	}
	if list, ok := lists[m.ToListID]; !ok || list.ProjectID != m.ProjectID || list.ParentID <= 0 {
		return ErrInvalidState
	}
	for _, child := range lists {
		if child.ProjectID == m.ProjectID && child.ParentID == m.ToListID {
			return ErrInvalidState
		}
	}
	matches := func(listID, groupID int64, name string) bool {
		if kind == "bug" {
			g, ok := s.bugGroups[groupID]
			return ok && g.ProjectID == m.ProjectID && g.BugListID == listID && g.Name == name
		}
		g, ok := s.taskGroups[groupID]
		return ok && g.ProjectID == m.ProjectID && g.TaskListID == listID && g.Name == name
	}
	if !matches(m.ToListID, m.ToGroupID, m.ToName) ||
		(m.FromName != "" && !matches(m.FromListID, m.FromGroupID, m.FromName)) ||
		(m.WorkflowFromID > 0 && !matches(m.ToListID, m.WorkflowFromID, m.WorkflowFromName)) {
		return ErrInvalidState
	}
	if !workflowAllows(s.groupWorkflowLocked(m.ProjectID, kind), m.WorkflowFromID, m.ToGroupID) {
		return ErrStateTransition
	}
	return nil
}

// Run after groupWorkflowLockSQL and before updating the work item. All
// names are compared byte-for-byte even on case-insensitive installations.
func (m ListStatusMove) lockSQL(kind string, actorID int64) string {
	lists, groups := "task_lists", "task_groups"
	if kind == "bug" {
		lists, groups = "bug_lists", "bug_groups"
	}
	view := projectGrantSQL(m.ProjectID, "u.company_role", "pm.role", "policy:project-view", "TRUE")
	edit := projectGrantSQL(m.ProjectID, "u.company_role", "pm.role", "field:update",
		"u.company_role IN ('admin','super_admin') OR pm.role='owner' OR (pm.role<>'observer' AND u.company_role<>'guest')")
	checks := []string{
		fmt.Sprintf(`SELECT COUNT(*) INTO @move_allowed FROM users u LEFT JOIN project_members pm ON pm.user_id=u.id AND pm.project_id=%d
 WHERE u.id=%d AND u.status='active' AND u.deleted_at IS NULL AND %s
 AND (u.company_role IN ('admin','super_admin') OR pm.role='owner' OR %s) FOR UPDATE`, m.ProjectID, actorID, edit, view),
		fmt.Sprintf(`SELECT COUNT(*) INTO @move_list FROM %s l WHERE l.id=%d AND l.project_id=%d AND l.parent_id>0
 AND NOT EXISTS(SELECT 1 FROM %s child WHERE child.project_id=l.project_id AND child.parent_id=l.id) FOR UPDATE`, lists, m.ToListID, m.ProjectID, lists),
	}
	group := func(listID, groupID int64, name string) string {
		return fmt.Sprintf("(%s_list_id=%d AND id=%d AND BINARY name=%s)", kind, listID, groupID, sqlString(name))
	}
	required := []string{group(m.ToListID, m.ToGroupID, m.ToName)}
	if m.FromName != "" {
		required = append(required, group(m.FromListID, m.FromGroupID, m.FromName))
	}
	if m.WorkflowFromID > 0 && m.WorkflowFromID != m.ToGroupID {
		required = append(required, group(m.ToListID, m.WorkflowFromID, m.WorkflowFromName))
	}
	checks = append(checks, fmt.Sprintf("SELECT COUNT(*)=%d INTO @move_groups FROM %s WHERE project_id=%d AND (%s) FOR UPDATE",
		len(required), groups, m.ProjectID, strings.Join(required, " OR ")))
	return strings.Join(checks, ";\n")
}

func (m ListStatusMove) guardSQL(kind string) string {
	return fmt.Sprintf("@move_allowed=1 AND @move_list=1 AND @move_groups=1 AND project_id=%d AND %s_list_id=%d AND %s_group_id=%d AND BINARY status=%s AND %s",
		m.ProjectID, kind, m.FromListID, kind, m.FromGroupID, sqlString(m.FromStatus), groupWorkflowAllowedSQL(fmt.Sprint(m.WorkflowFromID), m.ToGroupID))
}
