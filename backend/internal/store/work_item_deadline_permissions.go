package store

import "project-management-system/backend/internal/domain"

func (s *MemoryStore) canEditWorkItemDatesLocked(actor domain.User, projectID, creatorID, assigneeID int64) bool {
	if actor.ID <= 0 || !s.hasProjectPermissionLocked(actor, projectID, "policy:deadline") {
		return false
	}
	if domain.IsCompanyAdmin(actor.CompanyRole) {
		return true
	}
	role := s.projectRoleLocked(projectID, actor.ID)
	return role == domain.ProjectRoleOwner || (role != "" && (actor.ID == creatorID || actor.ID == assigneeID))
}

func (s *MySQLCLIStore) canEditWorkItemDates(actor domain.User, projectID, creatorID, assigneeID int64) bool {
	if actor.ID <= 0 || !s.HasProjectPermission(actor, projectID, "policy:deadline") {
		return false
	}
	if domain.IsCompanyAdmin(actor.CompanyRole) {
		return true
	}
	role := s.projectRole(projectID, actor.ID)
	return role == domain.ProjectRoleOwner || (role != "" && (actor.ID == creatorID || actor.ID == assigneeID))
}
