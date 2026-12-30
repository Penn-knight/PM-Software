package store

import (
	"fmt"
	"project-management-system/backend/internal/domain"
	"sort"
	"strings"
	"time"
)

func sortBugGroups(groups []domain.BugGroup) {
	sort.Slice(groups, func(i, j int) bool {
		if bugGroupOrder(groups[i]) == bugGroupOrder(groups[j]) {
			return groups[i].ID < groups[j].ID
		}
		return bugGroupOrder(groups[i]) < bugGroupOrder(groups[j])
	})
}

func bugGroupStatus(group domain.BugGroup) string {
	status := taskGroupStatus(domain.TaskGroup{ID: group.ID, Name: group.Name})
	if status == "done" {
		return domain.BugStatusVerified
	}
	return status
}
func bugCreationStatusGroup(groups []domain.BugGroup, groupID int64) (domain.BugGroup, error) {
	for _, group := range groups {
		if group.ID == groupID {
			return group, nil
		}
	}
	if groupID == 0 && len(groups) > 0 {
		for _, group := range groups {
			if bugGroupStatus(group) == domain.BugStatusNew {
				return group, nil
			}
		}
		return groups[0], nil
	}
	return domain.BugGroup{}, ErrInvalidState
}
func (s *MemoryStore) bugCreationGroupLocked(input CreateBugInput, actor domain.User) (domain.BugGroup, error) {
	if input.BugListID == 0 && input.BugGroupID == 0 {
		return domain.BugGroup{}, nil
	}
	list, ok := s.bugLists[input.BugListID]
	if !ok || list.ProjectID != input.ProjectID {
		return domain.BugGroup{}, ErrInvalidState
	}
	groups := []domain.BugGroup{}
	for _, g := range s.bugGroups {
		if g.ProjectID == input.ProjectID && g.BugListID == input.BugListID {
			groups = append(groups, g)
		}
	}
	sortBugGroups(groups)
	return bugCreationStatusGroup(groups, input.BugGroupID)
}
func (s *MySQLCLIStore) bugCreationGroup(input CreateBugInput, actor domain.User) (domain.BugGroup, error) {
	if input.BugListID == 0 && input.BugGroupID == 0 {
		return domain.BugGroup{}, nil
	}
	groups, err := s.bugStatusGroupsForList(input.ProjectID, input.BugListID, actor)
	if err != nil {
		return domain.BugGroup{}, err
	}
	return bugCreationStatusGroup(groups, input.BugGroupID)
}

func (s *MySQLCLIStore) bugStatusGroupsForList(projectID, listID int64, actor domain.User) ([]domain.BugGroup, error) {
	user, ok, err := s.AuthenticationUserByID(actor.ID)
	if err != nil {
		return nil, err
	}
	if !ok || user.Status != "active" || !s.CanViewProject(user, projectID) {
		return nil, ErrUnauthorized
	}
	rows, err := s.queryRows(fmt.Sprintf(`SELECT g.id,g.project_id,g.bug_list_id,g.name,g.sort_order FROM bug_groups g
JOIN bug_lists l ON l.id=g.bug_list_id AND l.project_id=g.project_id
WHERE l.project_id=%d AND l.id=%d ORDER BY COALESCE(NULLIF(g.sort_order,0),g.id),g.id`, projectID, listID))
	if err != nil {
		return nil, err
	}
	groups := make([]domain.BugGroup, 0, len(rows))
	for _, row := range rows {
		groups = append(groups, bugGroupFromRow(row))
	}
	return groups, nil
}
func selectedBugStatusGroup(groups []domain.BugGroup, bug domain.Bug, value string) (domain.BugGroup, error) {
	for _, g := range groups {
		if g.ProjectID == bug.ProjectID && g.BugListID == bug.BugListID && bug.BugListID > 0 && (value == fmt.Sprintf("group:%d", g.ID) || value == bugGroupStatus(g)) {
			return g, nil
		}
	}
	return domain.BugGroup{}, ErrInvalidState
}
func (s *MemoryStore) updateBugGroupStatusLocked(bug domain.Bug, value string, actor domain.User) (domain.Bug, error) {
	groups := []domain.BugGroup{}
	for _, g := range s.bugGroups {
		groups = append(groups, g)
	}
	sortBugGroups(groups)
	group, err := selectedBugStatusGroup(groups, bug, value)
	if err != nil {
		return domain.Bug{}, err
	}
	status := bugGroupStatus(group)
	if bug.BugGroupID == group.ID && bug.Status == status {
		return cloneBug(bug), nil
	}
	if !workflowAllows(s.groupWorkflowLocked(bug.ProjectID, "bug"), bug.BugGroupID, group.ID) {
		return domain.Bug{}, ErrInvalidState
	}
	old := bug.Status
	oldLabel := groupActivityLabel(s.bugGroups[bug.BugGroupID].Name, old)
	now := time.Now().UTC()
	bug.BugGroupID = group.ID
	bug.Status = status
	bug.UpdatedBy = actor.ID
	bug.UpdatedAt = now
	// Moving between equivalent stages keeps the original event times.
	preserveTimes := old == status && s.bugs[bug.ID].BugListID != bug.BugListID
	if !preserveTimes {
		if status == "closed" || status == "verified" {
			bug.ClosedAt = &now
			if status == "verified" {
				bug.VerifiedAt = &now
			}
			s.cancelDateRemindersForEntityLocked("bug", bug.ID)
		} else {
			bug.ClosedAt = nil
			bug.VerifiedAt = nil
			if status == "fixed" {
				bug.FixedAt = &now
			}
		}
	}
	s.bugs[bug.ID] = bug
	s.appendActivityLocked(bug.ProjectID, actor.ID, "bug", bug.ID, "group_status_changed", oldLabel, group.Name)
	s.appendBugStatusNotificationLocked(bug, old, status, actor)
	s.recordBugFlowLocked(bug.ID, old, status, actor.ID)
	return cloneBug(bug), nil
}
func (s *MySQLCLIStore) updateBugGroupStatus(bug *domain.Bug, value string, assigneeID *int64, actor domain.User) (domain.Bug, error) {
	groups, err := s.bugStatusGroupsForList(bug.ProjectID, bug.BugListID, actor)
	if err != nil {
		return domain.Bug{}, err
	}
	group, err := selectedBugStatusGroup(groups, *bug, value)
	if err != nil {
		return domain.Bug{}, err
	}
	status := bugGroupStatus(group)
	if bug.BugGroupID == group.ID && bug.Status == status && (assigneeID == nil || *assigneeID == bug.AssigneeID) {
		return *bug, nil
	}
	return s.writeBugGroupTransition(bug, group, assigneeID, actor, nil)
}

func (s *MySQLCLIStore) writeBugGroupTransition(bug *domain.Bug, group domain.BugGroup, assigneeID *int64, actor domain.User, move *ListStatusMove) (domain.Bug, error) {
	status := bugGroupStatus(group)
	rows, err := s.queryRows(bugGroupChangeSQL(*bug, group, actor.ID, assigneeID, move))
	if err != nil {
		return domain.Bug{}, err
	}
	if len(rows) == 1 && assigneeID != nil && rows[0]["assignment_allowed"] != "1" {
		return domain.Bug{}, ErrUnauthorized
	}
	if len(rows) != 1 || toInt64(rows[0]["id"]) != bug.ID {
		return domain.Bug{}, ErrInvalidState
	}
	if toInt64(rows[0]["old_group_id"]) != group.ID || rows[0]["old_status"] != status {
		s.appendBugStatusNotification(*bug, rows[0]["old_status"], status, actor)
	}
	bug.AssigneeID = toInt64(rows[0]["old_assignee"])
	return s.mustBug(bug.ID)
}

func bugAssigneeClause(id *int64) string {
	if id == nil {
		return ""
	}
	return fmt.Sprintf(", assignee_id = %d", *id)
}

func bugGroupTransitionSQL(bug domain.Bug, group domain.BugGroup, actorID int64, assigneeID *int64) string {
	return bugGroupChangeSQL(bug, group, actorID, assigneeID, nil)
}

func bugGroupChangeSQL(bug domain.Bug, group domain.BugGroup, actorID int64, assigneeID *int64, move *ListStatusMove) string {
	status := bugGroupStatus(group)
	closed := "NULL"
	if status == "closed" || status == "verified" {
		closed = "UTC_TIMESTAMP(6)"
	}
	fixed, verified := "fixed_at", "NULL"
	if status == "fixed" {
		fixed = "UTC_TIMESTAMP(6)"
	}
	if status == "verified" {
		verified = "UTC_TIMESTAMP(6)"
	} else if status == "closed" {
		verified = "verified_at"
	}
	parts := []string{"START TRANSACTION", groupWorkflowLockSQL(bug.ProjectID, "bug"), "SET @bug_transition_id=NULL"}
	listSet := ""
	if move == nil {
		parts = append(parts, fmt.Sprintf("SELECT b.id INTO @bug_transition_id FROM bugs b JOIN bug_groups g ON g.id=%d AND g.project_id=b.project_id AND g.bug_list_id=b.bug_list_id WHERE b.id=%d AND b.project_id=%d AND b.bug_list_id=%d AND b.bug_list_id>0 AND b.deleted_at IS NULL AND g.name=%s AND %s FOR UPDATE", group.ID, bug.ID, bug.ProjectID, bug.BugListID, sqlString(group.Name), groupWorkflowAllowedSQL("b.bug_group_id", group.ID)))
	} else {
		parts = append(parts, move.lockSQL("bug", actorID),
			fmt.Sprintf("SELECT id INTO @bug_transition_id FROM bugs WHERE id=%d AND deleted_at IS NULL AND %s FOR UPDATE", bug.ID, move.guardSQL("bug")))
		listSet = fmt.Sprintf("bug_list_id=%d,", move.ToListID)
		if status == bug.Status {
			closed, fixed, verified = "closed_at", "fixed_at", "verified_at"
		}
	}
	grantColumn := ""
	if assigneeID != nil {
		parts = append(parts,
			"SET @assignment_allowed = "+assignmentGrantSQL(bug.ProjectID, actorID, "bug", false),
			"SET @bug_transition_id = IF(@assignment_allowed = 1, @bug_transition_id, NULL)")
		grantColumn = ",@assignment_allowed AS assignment_allowed"
	}
	parts = append(parts,
		"SELECT b.bug_group_id, b.status, b.assignee_id, COALESCE(NULLIF(g.name,''), b.status) INTO @old_bug_group_id,@old_bug_status,@old_bug_assignee,@old_bug_label FROM bugs b LEFT JOIN bug_groups g ON g.id=b.bug_group_id WHERE b.id=@bug_transition_id",
		fmt.Sprintf("UPDATE bugs SET %sbug_group_id=%d,status=%s,closed_at=%s,fixed_at=%s,verified_at=%s,updated_by=%d%s,updated_at=NOW() WHERE id=@bug_transition_id", listSet, group.ID, sqlString(status), closed, fixed, verified, actorID, bugAssigneeClause(assigneeID)))
	if move != nil {
		parts = append(parts, fmt.Sprintf("INSERT INTO activity_logs(project_id,actor_id,target_type,target_id,action,old_value,new_value) SELECT %d,%d,'bug',@bug_transition_id,'bug_list_changed',%s,%s WHERE @bug_transition_id IS NOT NULL", bug.ProjectID, actorID, sqlString(formatID(move.FromListID)), sqlString(formatID(move.ToListID))))
	}
	if status == "closed" || status == "verified" {
		for _, statement := range reminderCancelStatements("bug", bug.ID) {
			if strings.HasSuffix(statement, " FOR UPDATE") {
				statement = strings.TrimSuffix(statement, " FOR UPDATE") + " AND @bug_transition_id IS NOT NULL FOR UPDATE"
			} else {
				statement += " AND @bug_transition_id IS NOT NULL"
			}
			parts = append(parts, statement)
		}
	}
	parts = append(parts, fmt.Sprintf("INSERT INTO activity_logs(project_id,actor_id,target_type,target_id,action,old_value,new_value) SELECT %d,%d,'bug',@bug_transition_id,'group_status_changed',@old_bug_label,%s WHERE @bug_transition_id IS NOT NULL AND (COALESCE(@old_bug_group_id,0)<>%d OR @old_bug_status<>%s)", bug.ProjectID, actorID, sqlString(group.Name), group.ID, sqlString(status)), "COMMIT", "SELECT @bug_transition_id AS id,@old_bug_group_id AS old_group_id,@old_bug_status AS old_status,@old_bug_assignee AS old_assignee"+grantColumn)
	return strings.Join(parts, ";\n") + ";"
}

// Validate and lock the list/group in the same transaction as creation.
func createGroupedBugSQL(insertSQL string, group domain.BugGroup) string {
	status := bugGroupStatus(group)
	fixed, verified, closed := "NULL", "NULL", "NULL"
	if status == "fixed" {
		fixed = "UTC_TIMESTAMP(6)"
	}
	if status == "verified" {
		verified = "UTC_TIMESTAMP(6)"
	}
	if status == "closed" || status == "verified" {
		closed = "UTC_TIMESTAMP(6)"
	}
	ending := fmt.Sprintf(" AND @creation_bug_group IS NOT NULL; SET @new_bug_id=IF(ROW_COUNT()=1,LAST_INSERT_ID(),0); UPDATE bugs SET fixed_at=%s,verified_at=%s,closed_at=%s WHERE id=@new_bug_id; COMMIT; SELECT @new_bug_id AS id;", fixed, verified, closed)
	return "START TRANSACTION; SET @creation_bug_group=NULL; " + fmt.Sprintf("SELECT g.id INTO @creation_bug_group FROM bug_groups g JOIN bug_lists l ON l.id=g.bug_list_id AND l.project_id=g.project_id WHERE g.id=%d AND g.project_id=%d AND g.bug_list_id=%d AND g.name=%s FOR UPDATE; ", group.ID, group.ProjectID, group.BugListID, sqlString(group.Name)) + strings.Replace(insertSQL, "; SELECT LAST_INSERT_ID() AS id;", ending, 1)
}
