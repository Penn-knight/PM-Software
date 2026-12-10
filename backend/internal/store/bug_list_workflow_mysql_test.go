package store

import (
	"fmt"
	"os"
	"strings"
	"testing"

	"project-management-system/backend/internal/domain"
)

// All tables shadow application tables for this one CLI connection only.
const bugListWorkflowFixture = `
CREATE TEMPORARY TABLE project_group_workflows(project_id BIGINT,target VARCHAR(16),blocked JSON);
CREATE TEMPORARY TABLE projects(id BIGINT PRIMARY KEY,deleted_at DATETIME NULL);
CREATE TEMPORARY TABLE bug_lists(id BIGINT PRIMARY KEY,project_id BIGINT,parent_id BIGINT,name VARCHAR(128),created_by BIGINT,owner_id BIGINT DEFAULT 0);
CREATE TEMPORARY TABLE bug_groups(id BIGINT PRIMARY KEY,project_id BIGINT,bug_list_id BIGINT,name VARCHAR(80));
CREATE TEMPORARY TABLE bugs(id BIGINT AUTO_INCREMENT PRIMARY KEY,project_id BIGINT,bug_list_id BIGINT,bug_group_id BIGINT,module_id BIGINT,found_version_id BIGINT,fixed_version_id BIGINT,related_task_id BIGINT,related_test_case_id BIGINT,title VARCHAR(128),description TEXT,bug_type VARCHAR(40),is_reproducible BOOLEAN,platforms_json TEXT,severity VARCHAR(40),priority VARCHAR(40),status VARCHAR(40),assignee_id BIGINT,start_date DATE,due_date DATE,reproduce_steps TEXT,expected_result TEXT,actual_result TEXT,created_by BIGINT,updated_by BIGINT,updated_at DATETIME NULL,fixed_at DATETIME NULL,verified_at DATETIME NULL,closed_at DATETIME NULL,deleted_at DATETIME NULL);
CREATE TEMPORARY TABLE activity_logs(id BIGINT AUTO_INCREMENT PRIMARY KEY,project_id BIGINT,actor_id BIGINT,target_type VARCHAR(32),target_id BIGINT,action VARCHAR(50),old_value TEXT,new_value TEXT);
CREATE TEMPORARY TABLE date_settings(id BIGINT PRIMARY KEY,entity_type VARCHAR(32),entity_id BIGINT);
CREATE TEMPORARY TABLE date_reminder_deliveries(id BIGINT PRIMARY KEY,date_setting_id BIGINT,status VARCHAR(32));
INSERT INTO projects VALUES(1,NULL);
INSERT INTO bug_lists VALUES(6,1,0,'QA',2,0),(7,1,6,'缺陷计划',2,0),(8,1,6,'另一个清单',2,0),(9,2,0,'其他项目清单',3,0);
INSERT INTO bug_groups VALUES(11,1,7,'待开始'),(12,1,7,'进行中'),(13,1,7,'已关闭'),(14,1,7,'联调'),(15,1,8,'其他清单'),(16,2,9,'其他项目'),(17,1,7,'已解决'),(18,1,7,'已验收');
`

func bugWorkflowTestStore(t *testing.T) *MySQLCLIStore {
	t.Helper()
	dsn := os.Getenv("PM_TEST_MYSQL_DSN")
	if dsn == "" {
		t.Skip("PM_TEST_MYSQL_DSN is not set")
	}
	s, err := NewMySQLCLIStore(dsn)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func TestMySQLBugListCreationIntegration(t *testing.T) {
	s := bugWorkflowTestStore(t)
	for _, tc := range []struct {
		name, before string
		groupID      int64
		label        string
		count        int
	}{
		{"create", "", 12, "进行中", 1}, {"closed", "", 13, "已关闭", 1},
		{"fixed", "", 17, "已解决", 1}, {"verified", "", 18, "已验收", 1},
		{"renamed", "UPDATE bug_groups SET name='变更' WHERE id=12;", 12, "进行中", 0},
		{"group-deleted", "DELETE FROM bug_groups WHERE id=12;", 12, "进行中", 0},
		{"list-deleted", "DELETE FROM bug_lists WHERE id=7;", 12, "进行中", 0},
		{"project-deleted", "UPDATE projects SET deleted_at=NOW();", 12, "进行中", 0},
		{"cross-list", "", 15, "其他清单", 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			group := domain.BugGroup{ID: tc.groupID, ProjectID: 1, BugListID: 7, Name: tc.label}
			sql, err := buildCreateConfiguredBugSQL(CreateBugInput{ProjectID: 1, BugListID: 7, BugGroupID: tc.groupID, Title: "隔离测试"}, domain.User{ID: 2}, bugGroupStatus(group), []string{"1=1"})
			if err != nil {
				t.Fatal(err)
			}
			sql = strings.Replace(createGroupedBugSQL(sql, group), "SELECT @new_bug_id AS id", "DO @new_bug_id", 1)
			rows, err := s.queryRows(bugListWorkflowFixture + tc.before + sql + `SELECT COUNT(*) AS count,MAX(bug_list_id) AS list_id,MAX(bug_group_id) AS group_id,MAX(status) AS status,MAX(closed_at IS NOT NULL) AS closed,MAX(fixed_at IS NOT NULL) AS fixed,MAX(verified_at IS NOT NULL) AS verified FROM bugs;`)
			if err != nil || len(rows) != 1 {
				t.Fatalf("create: %v %v", rows, err)
			}
			r := rows[0]
			if r["count"] != fmt.Sprint(tc.count) {
				t.Fatal(r)
			}
			if tc.count == 1 {
				if r["list_id"] != "7" || r["group_id"] != fmt.Sprint(tc.groupID) || r["status"] != bugGroupStatus(group) {
					t.Fatal(r)
				}
				if tc.groupID == 13 && r["closed"] != "1" || tc.groupID == 17 && r["fixed"] != "1" || tc.groupID == 18 && r["verified"] != "1" {
					t.Fatal("missing lifecycle timestamp", r)
				}
			}
		})
	}
}

func TestMySQLBugGroupTransitionIntegration(t *testing.T) {
	s := bugWorkflowTestStore(t)
	setup := bugListWorkflowFixture + `INSERT INTO bugs(id,project_id,bug_list_id,bug_group_id,title,status,created_by) VALUES(41,1,7,11,'测试','new',2);INSERT INTO date_settings VALUES(51,'bug',41);INSERT INTO date_reminder_deliveries VALUES(61,51,'pending'),(62,51,'displayed');`
	bug := domain.Bug{ID: 41, ProjectID: 1, BugListID: 7, BugGroupID: 11, Status: "new"}
	for _, tc := range []struct {
		name                  string
		id                    int64
		label, before, status string
		accepted, closed      bool
	}{
		{"blocked", 12, "进行中", "INSERT INTO project_group_workflows VALUES(1,'bug','[{\"from\":11,\"to\":12}]');", "new", false, false},
		{"different-target", 12, "进行中", "INSERT INTO project_group_workflows VALUES(1,'task','[{\"from\":11,\"to\":12}]');", "in_progress", true, false},
		{"move", 12, "进行中", "", "in_progress", true, false},
		{"custom", 14, "联调", "", "group:14", true, false},
		{"close", 13, "已关闭", "", "closed", true, true},
		{"fix", 17, "已解决", "", "fixed", true, false},
		{"verify", 18, "已验收", "", "verified", true, true},
		{"reopen", 12, "进行中", "UPDATE bugs SET status='closed',closed_at=NOW(),verified_at=NOW();", "in_progress", true, false},
		{"cross-list", 15, "其他清单", "", "new", false, false},
		{"cross-project", 16, "其他项目", "", "new", false, false},
		{"deleted", 12, "进行中", "UPDATE bugs SET deleted_at=NOW();", "new", false, false},
		{"renamed", 12, "旧名称", "", "new", false, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			group := domain.BugGroup{ID: tc.id, ProjectID: 1, BugListID: 7, Name: tc.label}
			assigneeID := int64(3)
			query, _, _ := strings.Cut(bugGroupTransitionSQL(bug, group, 2, &assigneeID), "SELECT @bug_transition_id AS id")
			rows, err := s.queryRows(setup + tc.before + query + `SELECT bug_group_id,COALESCE(assignee_id,0) AS assignee,status,closed_at IS NOT NULL AS closed,fixed_at IS NOT NULL AS fixed,verified_at IS NOT NULL AS verified,(SELECT COUNT(*) FROM activity_logs) AS logs,(SELECT COUNT(*) FROM date_reminder_deliveries WHERE status='pending') AS pending FROM bugs WHERE id=41;`)
			if err != nil || len(rows) != 1 {
				t.Fatalf("transition: %v %v", rows, err)
			}
			r := rows[0]
			if (tc.accepted && toInt64(r["assignee"]) != assigneeID) || (!tc.accepted && toInt64(r["assignee"]) != 0) {
				t.Fatalf("assignee must change only with successful transition: %v", r)
			}
			wantID, wantLogs := int64(11), "0"
			if tc.accepted {
				wantID, wantLogs = tc.id, "1"
			}
			wantClosed, wantPending := "0", "1"
			if tc.closed {
				wantClosed, wantPending = "1", "0"
			}
			if r["bug_group_id"] != fmt.Sprint(wantID) || r["status"] != tc.status || r["closed"] != wantClosed || r["pending"] != wantPending || r["logs"] != wantLogs {
				t.Fatal(r)
			}
			if tc.name == "fix" && r["fixed"] != "1" || tc.name == "verify" && r["verified"] != "1" || tc.name == "reopen" && r["verified"] != "0" {
				t.Fatal(r)
			}
		})
	}
}

func TestMySQLBugListDeleteIntegration(t *testing.T) {
	s := bugWorkflowTestStore(t)
	setup := bugListWorkflowFixture + `INSERT INTO bugs(id,project_id,bug_list_id,bug_group_id,title,status,created_by) VALUES(41,1,7,11,'测试','new',2),(42,1,8,15,'保留','new',2);`
	for _, tc := range []struct {
		name                   string
		list, actor            int64
		deleted, lists, groups string
	}{
		{"owner", 7, 2, "1", "3", "2"}, {"nonowner", 7, 3, "0", "4", "8"}, {"parent", 6, 2, "0", "3", "8"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rows, err := s.queryRows(setup + deleteBugListSQL(1, tc.list, tc.actor) + `SELECT parent_id INTO @surviving_parent FROM bug_lists WHERE id=8; SELECT (SELECT COUNT(*) FROM bugs WHERE deleted_at IS NOT NULL) AS deleted,(SELECT COUNT(*) FROM bug_lists) AS lists,(SELECT COUNT(*) FROM bug_groups) AS groups_count,@surviving_parent AS parent;`)
			if err != nil || len(rows) != 1 {
				t.Fatalf("delete: %v %v", rows, err)
			}
			r := rows[0]
			if r["deleted"] != tc.deleted || r["lists"] != tc.lists || r["groups_count"] != tc.groups {
				t.Fatal(r)
			}
			if tc.name == "parent" && r["parent"] != "0" {
				t.Fatal("child lists should survive", r)
			}
		})
	}
}
