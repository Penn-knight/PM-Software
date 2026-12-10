package store

import (
	"encoding/json"
	"fmt"
	"sort"

	"project-management-system/backend/internal/domain"
)

type workflowMatrixItem struct {
	ID         int64  `json:"id"`
	ProjectID  int64  `json:"project_id"`
	Name       string `json:"name"`
	TaskListID *int64 `json:"task_list_id,omitempty"`
	BugListID  *int64 `json:"bug_list_id,omitempty"`
}

type WorkflowMatrix struct {
	Workflow  GroupWorkflow
	CanManage bool
	Lists     []workflowMatrixItem
	Groups    []workflowMatrixItem
}

func (m *WorkflowMatrix) addGroup(target string, projectID, id, listID int64, name string) {
	item := workflowMatrixItem{ID: id, ProjectID: projectID, Name: name}
	if target == "task" {
		item.TaskListID = &listID
	} else {
		item.BugListID = &listID
	}
	m.Groups = append(m.Groups, item)
}

func (s *MemoryStore) GroupWorkflowMatrix(projectID int64, target string, actor domain.User) (WorkflowMatrix, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if !validWorkflowTarget(target) {
		return WorkflowMatrix{}, ErrInvalidState
	}
	if _, ok := s.projects[projectID]; !ok {
		return WorkflowMatrix{}, ErrNotFound
	}
	grants, err := s.projectPermissionsLocked(actor, projectID)
	if err != nil {
		return WorkflowMatrix{}, err
	}
	m := WorkflowMatrix{Workflow: s.groupWorkflowLocked(projectID, target), CanManage: grants["admin:workflow"],
		Lists: []workflowMatrixItem{}, Groups: []workflowMatrixItem{}}
	lists := s.taskLists
	if target == "task" {
		groups, err := s.taskGroupsLocked(projectID, actor, false)
		if err != nil {
			return WorkflowMatrix{}, err
		}
		for _, g := range groups {
			m.addGroup(target, projectID, g.ID, g.TaskListID, g.Name)
		}
	} else {
		lists = s.bugLists
		groups, err := s.bugGroupsLocked(projectID, actor, false)
		if err != nil {
			return WorkflowMatrix{}, err
		}
		for _, g := range groups {
			m.addGroup(target, projectID, g.ID, g.BugListID, g.Name)
		}
	}
	for _, l := range lists {
		if l.ProjectID == projectID {
			m.Lists = append(m.Lists, workflowMatrixItem{ID: l.ID, ProjectID: projectID, Name: l.Name})
		}
	}
	sort.Slice(m.Lists, func(i, j int) bool { return m.Lists[i].ID < m.Lists[j].ID })
	return m, nil
}

func (s *MySQLCLIStore) GroupWorkflowMatrix(projectID int64, target string, actor domain.User) (WorkflowMatrix, error) {
	if !validWorkflowTarget(target) {
		return WorkflowMatrix{}, ErrInvalidState
	}
	// Only the header carries the rule document. The two other projections read
	// names and IDs in navigation order, without counting tasks or defects.
	privileged := "(u.company_role IN ('admin','super_admin') OR pm.role='owner')"
	canView := projectGrantSQL(projectID, "u.company_role", "pm.role", "policy:project-view", "TRUE")
	canManage := projectGrantSQL(projectID, "u.company_role", "pm.role", "admin:workflow", privileged)
	query := fmt.Sprintf(`WITH viewer AS (
		SELECT p.id, %s AS can_manage FROM projects p
		JOIN users u ON u.id=%d AND u.status='active' AND u.deleted_at IS NULL
		LEFT JOIN project_members pm ON pm.project_id=p.id AND pm.user_id=u.id
		WHERE p.id=%d AND p.deleted_at IS NULL AND (%s OR %s)
	)
	SELECT 0 AS kind, 0 AS id, 0 AS list_id, _utf8mb4'' COLLATE utf8mb4_bin AS name, 0 AS sort_key,
		COALESCE(w.version,1) AS version, COALESCE(w.blocked,JSON_ARRAY()) AS blocked, v.can_manage
		FROM viewer v LEFT JOIN project_group_workflows w ON w.project_id=v.id AND w.target=%s
	UNION ALL
	SELECT 1,l.id,0,l.name,l.id,0,NULL,0 FROM %s_lists l JOIN viewer v ON v.id=l.project_id
	UNION ALL
	SELECT 2,g.id,g.%s_list_id,g.name,COALESCE(NULLIF(g.sort_order,0),g.id),0,NULL,0
		FROM %s_groups g JOIN viewer v ON v.id=g.project_id
		WHERE (g.%s_list_id=0 AND g.created_by=%d) OR EXISTS (
			SELECT 1 FROM %s_lists l WHERE l.id=g.%s_list_id AND l.project_id=g.project_id)
	ORDER BY kind,sort_key,id`, canManage, actor.ID, projectID, privileged, canView, sqlString(target),
		target, target, target, target, actor.ID, target, target)
	rows, err := s.queryRows(query)
	if err != nil {
		return WorkflowMatrix{}, err
	}
	if len(rows) == 0 {
		return WorkflowMatrix{}, ErrUnauthorized
	}
	header := rows[0]
	m := WorkflowMatrix{CanManage: header["can_manage"] == "1", Lists: []workflowMatrixItem{}, Groups: []workflowMatrixItem{}}
	m.Workflow.Version = toInt64(header["version"])
	if header["kind"] != "0" || m.Workflow.Version < 1 {
		return WorkflowMatrix{}, ErrInvalidState
	}
	if err := json.Unmarshal([]byte(header["blocked"]), &m.Workflow.Blocked); err != nil {
		return WorkflowMatrix{}, err
	}
	for _, row := range rows[1:] {
		id := toInt64(row["id"])
		if row["kind"] == "1" {
			m.Lists = append(m.Lists, workflowMatrixItem{ID: id, ProjectID: projectID, Name: row["name"]})
		} else if row["kind"] == "2" {
			m.addGroup(target, projectID, id, toInt64(row["list_id"]), row["name"])
		}
	}
	return m, nil
}
