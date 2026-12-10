package store

import (
	"encoding/json"
	"fmt"
	"sort"
	"strings"

	"project-management-system/backend/internal/domain"
)

// Only denied edges are stored. Newly created groups retain the default of
// unrestricted transitions; renaming/reordering a group never changes its rules.
type GroupWorkflowEdge struct {
	From int64 `json:"from"`
	To   int64 `json:"to"`
}

type GroupWorkflow struct {
	Version int64               `json:"version"`
	Blocked []GroupWorkflowEdge `json:"blocked"`
}

type UpdateGroupWorkflowInput struct {
	ExpectedVersion int64               `json:"expected_version"`
	Blocked         []GroupWorkflowEdge `json:"blocked"`
}

func validWorkflowTarget(target string) bool { return target == "task" || target == "bug" }

func normalizeWorkflowEdges(edges []GroupWorkflowEdge, groups map[int64]int64) ([]GroupWorkflowEdge, error) {
	if len(edges) > 10000 {
		return nil, ErrInvalidState
	}
	result := make([]GroupWorkflowEdge, 0, len(edges))
	seen := map[GroupWorkflowEdge]bool{}
	for _, edge := range edges {
		if edge.From <= 0 || edge.To <= 0 || edge.From == edge.To || groups[edge.From] <= 0 || groups[edge.From] != groups[edge.To] || seen[edge] {
			return nil, ErrInvalidState
		}
		seen[edge] = true
		result = append(result, edge)
	}
	sort.Slice(result, func(i, j int) bool {
		if result[i].From != result[j].From {
			return result[i].From < result[j].From
		}
		return result[i].To < result[j].To
	})
	return result, nil
}

func workflowAllows(workflow GroupWorkflow, from, to int64) bool {
	for _, edge := range workflow.Blocked {
		if edge.From == from && edge.To == to {
			return false
		}
	}
	return true
}

func (s *MemoryStore) groupWorkflowLocked(projectID int64, target string) GroupWorkflow {
	result := s.groupWorkflows[projectFieldConfigurationStorageKey(projectID, target, "workflow")]
	if result.Version == 0 {
		result.Version = 1
	}
	result.Blocked = append([]GroupWorkflowEdge{}, result.Blocked...)
	return result
}

func (s *MemoryStore) GroupWorkflow(projectID int64, target string, actor domain.User) (GroupWorkflow, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if !validWorkflowTarget(target) {
		return GroupWorkflow{}, ErrInvalidState
	}
	if _, ok := s.projects[projectID]; !ok {
		return GroupWorkflow{}, ErrNotFound
	}
	if !s.canViewProjectLocked(actor, projectID) {
		return GroupWorkflow{}, ErrUnauthorized
	}
	return s.groupWorkflowLocked(projectID, target), nil
}

func (s *MemoryStore) UpdateGroupWorkflow(projectID int64, target string, input UpdateGroupWorkflowInput, actor domain.User) (GroupWorkflow, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !validWorkflowTarget(target) {
		return GroupWorkflow{}, ErrInvalidState
	}
	if !s.hasProjectPermissionLocked(actor, projectID, "admin:workflow") {
		return GroupWorkflow{}, ErrUnauthorized
	}
	current := s.groupWorkflowLocked(projectID, target)
	if input.ExpectedVersion != current.Version {
		return GroupWorkflow{}, ErrVersionConflict
	}
	groups := map[int64]int64{}
	if target == "task" {
		for _, group := range s.taskGroups {
			if group.ProjectID == projectID {
				groups[group.ID] = group.TaskListID
			}
		}
	} else {
		for _, group := range s.bugGroups {
			if group.ProjectID == projectID {
				groups[group.ID] = group.BugListID
			}
		}
	}
	edges, err := normalizeWorkflowEdges(input.Blocked, groups)
	if err != nil {
		return GroupWorkflow{}, err
	}
	if s.groupWorkflows == nil {
		s.groupWorkflows = map[string]GroupWorkflow{}
	}
	s.groupWorkflows[projectFieldConfigurationStorageKey(projectID, target, "workflow")] = GroupWorkflow{Version: current.Version + 1, Blocked: append([]GroupWorkflowEdge{}, edges...)}
	s.appendActivityLocked(projectID, actor.ID, target+"_field", 0, "updated", "", "流转规则")
	return GroupWorkflow{Version: current.Version + 1, Blocked: edges}, nil
}

func (s *MySQLCLIStore) GroupWorkflow(projectID int64, target string, actor domain.User) (GroupWorkflow, error) {
	if !validWorkflowTarget(target) {
		return GroupWorkflow{}, ErrInvalidState
	}
	if !s.CanViewProject(actor, projectID) {
		return GroupWorkflow{}, ErrUnauthorized
	}
	rows, err := s.queryRows(fmt.Sprintf("SELECT version, blocked FROM project_group_workflows WHERE project_id=%d AND target=%s", projectID, sqlString(target)))
	if err != nil {
		return GroupWorkflow{}, err
	}
	result := GroupWorkflow{Version: 1, Blocked: []GroupWorkflowEdge{}}
	if len(rows) == 1 {
		result.Version = toInt64(rows[0]["version"])
		if err := json.Unmarshal([]byte(rows[0]["blocked"]), &result.Blocked); err != nil {
			return GroupWorkflow{}, err
		}
	}
	return result, nil
}

func (s *MySQLCLIStore) UpdateGroupWorkflow(projectID int64, target string, input UpdateGroupWorkflowInput, actor domain.User) (GroupWorkflow, error) {
	if !validWorkflowTarget(target) || input.ExpectedVersion < 1 || len(input.Blocked) > 10000 {
		return GroupWorkflow{}, ErrInvalidState
	}
	if !s.HasProjectPermission(actor, projectID, "admin:workflow") {
		return GroupWorkflow{}, ErrUnauthorized
	}
	groups := map[int64]int64{}
	rows, err := s.queryRows(fmt.Sprintf("SELECT id,%s_list_id AS list_id FROM %s_groups WHERE project_id=%d", target, target, projectID))
	if err != nil {
		return GroupWorkflow{}, err
	}
	for _, row := range rows {
		groups[toInt64(row["id"])] = toInt64(row["list_id"])
	}
	edges, err := normalizeWorkflowEdges(input.Blocked, groups)
	if err != nil {
		return GroupWorkflow{}, err
	}
	input.Blocked = edges
	rows, err = s.queryRows(saveGroupWorkflowSQL(projectID, target, input, actor.ID))
	if err != nil {
		return GroupWorkflow{}, err
	}
	if len(rows) != 1 {
		return GroupWorkflow{}, ErrInvalidState
	}
	switch rows[0]["result"] {
	case "unauthorized":
		return GroupWorkflow{}, ErrUnauthorized
	case "conflict":
		return GroupWorkflow{}, ErrVersionConflict
	case "success":
		s.appendActivity(projectID, actor.ID, target+"_field", 0, "updated", "", "流转规则")
		return GroupWorkflow{Version: input.ExpectedVersion + 1, Blocked: edges}, nil
	default:
		return GroupWorkflow{}, ErrInvalidState
	}
}

// Saving and applying transitions take the project lock first. This serializes
// rule changes with transitions, including the first save (no rule row yet).
func groupWorkflowLockSQL(projectID int64, target string) string {
	return fmt.Sprintf("SET @workflow_project=NULL,@workflow_blocked=JSON_ARRAY(); SELECT id INTO @workflow_project FROM projects WHERE id=%d AND deleted_at IS NULL FOR UPDATE; SELECT blocked INTO @workflow_blocked FROM project_group_workflows WHERE project_id=%d AND target=%s FOR UPDATE", projectID, projectID, sqlString(target))
}

func groupWorkflowAllowedSQL(fromColumn string, to int64) string {
	return fmt.Sprintf("@workflow_project IS NOT NULL AND NOT JSON_CONTAINS(@workflow_blocked,JSON_OBJECT('from',%s,'to',%d))", fromColumn, to)
}

func saveGroupWorkflowSQL(projectID int64, target string, input UpdateGroupWorkflowInput, actorID int64) string {
	encoded, _ := json.Marshal(input.Blocked)
	return strings.Join([]string{
		"START TRANSACTION", groupWorkflowLockSQL(projectID, target),
		fmt.Sprintf("SET @workflow_allowed=EXISTS(SELECT 1 FROM users u WHERE u.id=%d AND u.status='active' AND u.deleted_at IS NULL AND %s)", actorID, projectGrantSQL(projectID, "u.company_role", fmt.Sprintf("(SELECT role FROM project_members WHERE project_id=%d AND user_id=u.id)", projectID), "admin:workflow", fmt.Sprintf("u.company_role IN ('admin','super_admin') OR EXISTS(SELECT 1 FROM project_members WHERE project_id=%d AND user_id=u.id AND role='owner')", projectID))),
		fmt.Sprintf("SET @workflow_version=COALESCE((SELECT version FROM project_group_workflows WHERE project_id=%d AND target=%s),1),@workflow_submitted=%s", projectID, sqlString(target), projectFieldHexJSON(encoded)),
		// Validate again inside the transaction, so a removed/moved group cannot
		// cause a saved cross-list rule even if it changed after the initial read.
		fmt.Sprintf("SET @workflow_invalid=EXISTS(SELECT 1 FROM JSON_TABLE(@workflow_submitted,'$[*]' COLUMNS(from_id BIGINT PATH '$.from',to_id BIGINT PATH '$.to')) e LEFT JOIN %s_groups f ON f.id=e.from_id AND f.project_id=%d LEFT JOIN %s_groups t ON t.id=e.to_id AND t.project_id=%d WHERE f.id IS NULL OR t.id IS NULL OR f.%s_list_id<=0 OR f.%s_list_id<>t.%s_list_id)", target, projectID, target, projectID, target, target, target),
		fmt.Sprintf("SET @workflow_result=CASE WHEN @workflow_project IS NULL OR @workflow_invalid THEN 'invalid' WHEN NOT @workflow_allowed THEN 'unauthorized' WHEN @workflow_version<>%d THEN 'conflict' ELSE 'success' END", input.ExpectedVersion),
		fmt.Sprintf("INSERT INTO project_group_workflows(project_id,target,blocked,version,updated_by) SELECT %d,%s,@workflow_submitted,@workflow_version+1,%d WHERE @workflow_result='success' ON DUPLICATE KEY UPDATE blocked=VALUES(blocked),version=VALUES(version),updated_by=VALUES(updated_by),updated_at=CURRENT_TIMESTAMP(6)", projectID, sqlString(target), actorID),
		"COMMIT", "SELECT @workflow_result AS result",
	}, ";\n") + ";"
}
