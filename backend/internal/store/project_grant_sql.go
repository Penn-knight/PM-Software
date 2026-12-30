package store

import (
	"fmt"
	"strings"
)

func projectGrantRoleSQL(companyRole, projectRole string) string {
	return fmt.Sprintf("CASE WHEN %s IN ('super_admin','admin') THEN %s WHEN %s='owner' THEN 'admin' WHEN %s='observer' OR %s='guest' THEN 'guest' WHEN %s='project_admin' THEN 'project_admin' ELSE 'member' END", companyRole, companyRole, projectRole, projectRole, companyRole, companyRole)
}

// Resolve a saved project grant inside the same SQL operation as the mutation.
func projectGrantSQL(projectID any, companyRole, projectRole, code, fallback string) string {
	role := projectGrantRoleSQL(companyRole, projectRole)
	return fmt.Sprintf("((%s IN ('admin','super_admin') OR COALESCE(%s, '') <> '') AND COALESCE((SELECT JSON_UNQUOTE(JSON_EXTRACT(grants_json,CONCAT('$.\"',%s,'\".\"%s\"')))='true' FROM project_permission_matrices WHERE project_id=%v),(%s)))", companyRole, projectRole, role, code, projectID, fallback)
}

func assignmentGrantSQL(projectID, actorID int64, kind string, creating bool) string {
	base := "field:update"
	if creating {
		base = kind + ":create"
	}
	return lockedWorkItemGrantSQL(projectID, actorID, "", base, kind+":assign")
}

// The date picker only needs the date grant. A detail patch may also write
// other fields and reassign the item, all against the same locked before-image.
func deadlineGrantSQL(actorID int64, project, creator, assignee string, otherGrants ...string) string {
	relation := fmt.Sprintf("(au.company_role IN ('admin','super_admin') OR am.role='owner' OR %s=au.id OR %s=au.id)", creator, assignee)
	return lockedWorkItemGrantSQL(project, actorID, relation, append(otherGrants, "policy:deadline")...)
}

func workItemPatchGrantSQL(projectID, actorID int64, kind string, assign, dates bool) string {
	if !dates {
		if assign {
			return assignmentGrantSQL(projectID, actorID, kind, false)
		}
		return ""
	}
	grants := []string{"field:update"}
	if assign {
		grants = append(grants, kind+":assign")
	}
	return deadlineGrantSQL(actorID, "@audit_old_project_id", "@audit_old_created_by", "@audit_old_assignee_id", grants...)
}

// The CLI performs the initial permission lookup in a different session. Lock
// the actor, membership and matrix again before modifying the locked item.
func lockedWorkItemGrantSQL(projectID any, actorID int64, relation string, codes ...string) string {
	role := projectGrantRoleSQL("au.company_role", "am.role")
	grant := func(code, fallback string) string {
		return fmt.Sprintf(`COALESCE(JSON_UNQUOTE(JSON_EXTRACT(ap.grants_json, CONCAT('$."', %s, '"."%s"'))) = 'true', %s)`, role, code, fallback)
	}
	defaultAllowed := "(" + role + ") <> 'guest'"
	checks := make([]string, 0, len(codes)+1)
	for _, code := range codes {
		checks = append(checks, grant(code, defaultAllowed))
	}
	if relation != "" {
		checks = append(checks, relation)
	}
	return fmt.Sprintf(`EXISTS (SELECT 1 FROM users au
 LEFT JOIN project_members am ON am.user_id=au.id AND am.project_id=%[1]v
 LEFT JOIN project_permission_matrices ap ON ap.project_id=%[1]v
 WHERE au.id=%[2]d AND au.status='active' AND au.deleted_at IS NULL
 AND (au.company_role IN ('admin','super_admin') OR (am.role IS NOT NULL AND (am.role='owner' OR %[3]s)))
 AND %[4]s LOCK IN SHARE MODE)`, projectID, actorID,
		grant("policy:project-view", "TRUE"), strings.Join(checks, " AND "))
}

// The CLI opens a fresh connection for each query. Keep both the active account
// and the project's permission matrix locked through DELETE, even if an earlier
// application-level check already granted access.
func lockedDeleteGrantsSQL(actorID int64, projectID, memberRole, code string) []string {
	fallback := "TRUE"
	if code == "task:update" {
		fallback = "@delete_role <> 'guest'"
	}
	grant := func(key, defaultValue string) string {
		return fmt.Sprintf(`COALESCE(JSON_UNQUOTE(JSON_EXTRACT(@delete_grants, CONCAT('$."', @delete_role, '"."%s"'))) = 'true', %s)`, key, defaultValue)
	}
	return []string{
		"SET @delete_company_role = NULL, @delete_grants = NULL",
		fmt.Sprintf("SELECT company_role INTO @delete_company_role FROM users WHERE id = %d AND status = 'active' AND deleted_at IS NULL FOR UPDATE", actorID),
		fmt.Sprintf("SELECT grants_json INTO @delete_grants FROM project_permission_matrices WHERE project_id = %s FOR UPDATE", projectID),
		"SET @delete_role = " + projectGrantRoleSQL("@delete_company_role", memberRole),
		fmt.Sprintf("SET @delete_grant_ok = IF(@delete_company_role IS NOT NULL AND (@delete_company_role IN ('admin','super_admin') OR (COALESCE(%s,'') <> '' AND (%s = 'owner' OR %s))) AND %s, 1, 0)",
			memberRole, memberRole, grant("policy:project-view", "TRUE"), grant(code, fallback)),
	}
}
