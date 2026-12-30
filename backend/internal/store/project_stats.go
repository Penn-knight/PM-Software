package store

import (
	"context"
	"fmt"
	"strconv"
	"strings"

	"project-management-system/backend/internal/domain"
)

// Each MySQL CLI invocation opens a new connection. Aggregate independent sets in
// one statement without joining tasks, bugs and test results into a cross product.
// Binary keys retain Go's case-sensitive status matching under *_ci collations.
const projectWorkStatsSQL = `
SELECT 'task' AS kind, task_list_id AS list_id, task_group_id AS group_id,
       CAST(status AS BINARY) AS state_code, NULL AS detail, 0 AS has_source, COUNT(*) AS amount
FROM tasks WHERE project_id IN (%[1]s) AND deleted_at IS NULL
GROUP BY task_list_id, task_group_id, state_code
UNION ALL
SELECT 'bug', bug_list_id, bug_group_id, CAST(status AS BINARY) AS state_code,
       CAST(severity AS BINARY) AS detail, 0, COUNT(*)
FROM bugs WHERE project_id IN (%[1]s) AND deleted_at IS NULL
GROUP BY bug_list_id, bug_group_id, state_code, detail`

const projectStatsSQL = projectWorkStatsSQL + `
UNION ALL
SELECT 'case', NULL, NULL, CAST(status AS BINARY) AS state_code,
       CAST(execution_result AS BINARY) AS detail, source_case_id > 0 AS has_source, COUNT(*)
FROM test_cases WHERE project_id = %[1]s AND deleted_at IS NULL AND %[2]s
GROUP BY state_code, detail, has_source
UNION ALL
SELECT 'run', NULL, NULL, NULL, NULL, 0, COUNT(*)
FROM test_runs WHERE project_id = %[1]s AND deleted_at IS NULL
UNION ALL
SELECT 'result', NULL, NULL, CAST(rr.result AS BINARY) AS state_code, NULL, 0, COUNT(*)
FROM test_runs r JOIN test_run_results rr ON rr.test_run_id = r.id
WHERE r.project_id = %[1]s AND r.deleted_at IS NULL AND %[3]s
GROUP BY state_code
UNION ALL
SELECT 'minutes', NULL, NULL, NULL, NULL, 0, COALESCE(SUM(minutes), 0)
FROM task_work_logs WHERE project_id = %[1]s`

func (store *MemoryStore) ProjectStatsContext(ctx context.Context, projectID int64) (domain.ProjectStats, error) {
	return store.projectStatsForViewer(projectID, testCaseViewer(ctx)), ctx.Err()
}

func (store *MySQLCLIStore) ProjectStatsContext(ctx context.Context, projectID int64) (domain.ProjectStats, error) {
	return readProjectStatsForViewer(projectID, testCaseViewer(ctx), func(sql string) ([]map[string]string, error) {
		return store.queryRowsContext(ctx, sql)
	})
}

func readProjectStats(projectID int64, query func(string) ([]map[string]string, error)) (domain.ProjectStats, error) {
	return readProjectStatsForViewer(projectID, 0, query)
}

func readProjectStatsForViewer(projectID, userID int64, query func(string) ([]map[string]string, error)) (domain.ProjectStats, error) {
	rows, err := query(fmt.Sprintf(projectStatsSQL, strconv.FormatInt(projectID, 10), testCaseVisibleSQL("", userID), testResultVisibleSQL(userID)))
	if err != nil {
		return newProjectStats(projectID), err
	}
	return projectStatsFromRows(projectID, rows), nil
}

func projectStatsFromRows(projectID int64, rows []map[string]string) domain.ProjectStats {
	stats := newProjectStats(projectID)
	for _, row := range rows {
		count := int(toInt64(row["amount"]))
		switch row["kind"] {
		case "task":
			countReportTasks(&stats, toInt64(row["list_id"]), toInt64(row["group_id"]), row["state_code"], count)
		case "bug":
			countReportBugs(&stats, toInt64(row["list_id"]), toInt64(row["group_id"]), row["state_code"], row["detail"], count)
		case "case":
			countReportTestCases(&stats, row["has_source"] == "1", row["state_code"], row["detail"], count)
		case "run":
			stats.TestRunsTotal += count
		case "result":
			countExecutionResults(&stats, row["state_code"], count)
		case "minutes":
			stats.WorkLogMinutesTotal += count
		}
	}
	return stats
}

// The caller has already filtered the projects by membership. Never widen the
// set to every project in the group or load unrelated test and work-log data.
func summarizeVisibleProjects(group domain.ProjectGroup, projects []domain.Project, query func(string) ([]map[string]string, error)) (domain.ProjectGroupSummary, error) {
	summary := domain.ProjectGroupSummary{ProjectGroup: group, ProjectCount: len(projects)}
	if len(projects) == 0 {
		return summary, nil
	}
	ids := make([]string, len(projects))
	for i, project := range projects {
		ids[i] = strconv.FormatInt(project.ID, 10)
		if project.Status == domain.ProjectStatusActive {
			summary.ActiveProjectCount++
		}
	}
	rows, err := query(fmt.Sprintf(projectWorkStatsSQL, strings.Join(ids, ",")))
	if err != nil {
		return domain.ProjectGroupSummary{}, err
	}
	stats := projectStatsFromRows(0, rows)
	summary.OpenTaskCount = stats.TasksActive
	summary.OpenBugCount = stats.BugsOpen
	summary.CriticalBugCount = stats.CriticalBugs
	return summary, nil
}

// A project can belong to multiple groups. Restrict both large tables to
// distinct visible project IDs before summing the counts for each group.
func listVisibleProjectGroupsWithQuery(user domain.User, query func(string) ([]map[string]string, error)) []domain.ProjectGroupSummary {
	membership, totalsJoin := "", "LEFT JOIN"
	if !domain.IsCompanyAdmin(user.CompanyRole) {
		membership = fmt.Sprintf("JOIN project_members pm ON pm.project_id = p.id AND pm.user_id = %d", user.ID)
		totalsJoin = "JOIN"
	}
	rows, err := query(fmt.Sprintf(`WITH visible_projects AS (
    SELECT pgp.project_group_id, p.id AS project_id, p.status
    FROM project_group_projects pgp
    JOIN project_groups g ON g.id = pgp.project_group_id AND g.deleted_at IS NULL
    JOIN projects p ON p.id = pgp.project_id AND p.deleted_at IS NULL
    %s
), project_ids AS (
    SELECT DISTINCT project_id FROM visible_projects
), task_counts AS (
    SELECT t.project_id, COUNT(*) AS open_tasks
    FROM project_ids v JOIN tasks t ON t.project_id = v.project_id
    WHERE t.deleted_at IS NULL AND CAST(t.status AS BINARY) NOT IN (%s, %s)
    GROUP BY t.project_id
), bug_counts AS (
    SELECT b.project_id, SUM(CAST(b.status AS BINARY) <> %s) AS open_bugs,
           SUM(CAST(b.severity AS BINARY) IN (%s, %s)) AS critical_bugs
    FROM project_ids v JOIN bugs b ON b.project_id = v.project_id
    WHERE b.deleted_at IS NULL
    GROUP BY b.project_id
), group_totals AS (
    SELECT v.project_group_id, COUNT(*) AS projects,
           SUM(CAST(v.status AS BINARY) = %s) AS active_projects,
           SUM(t.open_tasks) AS open_tasks, SUM(b.open_bugs) AS open_bugs,
           SUM(b.critical_bugs) AS critical_bugs
    FROM visible_projects v
    LEFT JOIN task_counts t ON t.project_id = v.project_id
    LEFT JOIN bug_counts b ON b.project_id = v.project_id
    GROUP BY v.project_group_id
)
SELECT g.id, g.name, g.code, g.description, g.status, g.owner_id, g.created_at, g.updated_at,
       s.projects, s.active_projects, s.open_tasks, s.open_bugs, s.critical_bugs
FROM project_groups g %s group_totals s ON s.project_group_id = g.id
WHERE g.deleted_at IS NULL ORDER BY g.id`,
		membership, sqlString(domain.TaskStatusDone), sqlString(domain.TaskStatusClosed),
		sqlString(domain.BugStatusClosed), sqlString(domain.BugSeverityBlocker), sqlString(domain.BugSeverityCritical),
		sqlString(domain.ProjectStatusActive), totalsJoin))
	if err != nil {
		return nil
	}
	groups := make([]domain.ProjectGroupSummary, 0, len(rows))
	for _, row := range rows {
		groups = append(groups, domain.ProjectGroupSummary{
			ProjectGroup:       projectGroupFromRow(row),
			ProjectCount:       int(toInt64(row["projects"])),
			ActiveProjectCount: int(toInt64(row["active_projects"])),
			OpenTaskCount:      int(toInt64(row["open_tasks"])),
			OpenBugCount:       int(toInt64(row["open_bugs"])),
			CriticalBugCount:   int(toInt64(row["critical_bugs"])),
		})
	}
	return groups
}
