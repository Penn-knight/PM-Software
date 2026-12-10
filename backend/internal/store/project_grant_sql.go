package store

import "fmt"

// Resolve a saved project grant inside the same SQL operation as the mutation.
func projectGrantSQL(projectID any, companyRole, projectRole, code, fallback string) string {
	role := fmt.Sprintf("CASE WHEN %s IN ('super_admin','admin') THEN %s WHEN %s='owner' THEN 'admin' WHEN %s='observer' OR %s='guest' THEN 'guest' WHEN %s='project_admin' THEN 'project_admin' ELSE 'member' END", companyRole, companyRole, projectRole, projectRole, companyRole, companyRole)
	return fmt.Sprintf("((%s IN ('admin','super_admin') OR COALESCE(%s, '') <> '') AND COALESCE((SELECT JSON_UNQUOTE(JSON_EXTRACT(grants_json,CONCAT('$.\"',%s,'\".\"%s\"')))='true' FROM project_permission_matrices WHERE project_id=%v),(%s)))", companyRole, projectRole, role, code, projectID, fallback)
}
