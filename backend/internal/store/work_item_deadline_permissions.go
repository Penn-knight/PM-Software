package store

import "project-management-system/backend/internal/domain"

// Detail editors can echo the previous dates while saving another field.
// Omit those values rather than overwriting a concurrent date change.
func changedWorkItemDates(start, due string, nextStart, nextDue *string) (*string, *string) {
	if nextStart != nil && *nextStart == start {
		nextStart = nil
	}
	if nextDue != nil && *nextDue == due {
		nextDue = nil
	}
	return nextStart, nextDue
}

func (s *MemoryStore) canEditWorkItemDatesLocked(actor domain.User, projectID, creatorID, assigneeID int64) bool {
	if actor.ID <= 0 || !s.hasProjectPermissionLocked(actor, projectID, "policy:deadline") {
		return false
	}
	if domain.IsCompanyAdmin(s.users[actor.ID].User.CompanyRole) {
		return true
	}
	role := s.projectRoleLocked(projectID, actor.ID)
	return role == domain.ProjectRoleOwner || (role != "" && (actor.ID == creatorID || actor.ID == assigneeID))
}

func (s *MySQLCLIStore) canEditWorkItemDates(actor domain.User, grants map[string]bool, projectID, creatorID, assigneeID int64) bool {
	// ProjectPermissions already checked active membership for non-admins.
	// The write transaction rechecks both the role and the locked record.
	if actor.ID <= 0 || !grants["policy:deadline"] {
		return false
	}
	if domain.IsCompanyAdmin(actor.CompanyRole) || actor.ID == creatorID || actor.ID == assigneeID {
		return true
	}
	return s.projectRole(projectID, actor.ID) == domain.ProjectRoleOwner
}
