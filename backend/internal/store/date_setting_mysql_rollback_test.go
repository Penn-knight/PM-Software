package store

import (
	"fmt"
	"os"
	"strconv"
	"strings"
	"testing"
	"time"

	"project-management-system/backend/internal/domain"
)

func TestDateSettingMutationUnionProjectionWidth(t *testing.T) {
	query, err := buildDateSettingUpsertSQL(domain.DateSetting{EntityType: "task", EntityID: 1, FieldKey: "due_date"}, 0, domain.User{ID: 1})
	if err != nil {
		t.Fatal(err)
	}
	fallback := strings.Split(strings.Split(query, "UNION ALL SELECT ")[1], " WHERE ")[0]
	if got, want := len(strings.Split(fallback, ",")), len(strings.Split(dateSettingSelectColumns, ","))+4; got != want {
		t.Fatalf("date result UNION columns = %d, want %d", got, want)
	}
}

func TestVersionDateReminderResetUsesLockedOriginalTime(t *testing.T) {
	query := buildUpdateVersionWithDateSettingSQL(1, 2, "UPDATE project_versions SET name='Release'", domain.DateSetting{Version: 1, RemindAt: "2099-09-08T08:00:00+08:00"}, domain.User{ID: 2})
	for _, fragment := range []string{"reminder_attempt_count = IF(@version_date_setting_remind_at <=>", "reminder_processed_at = IF(@version_date_setting_remind_at <=>"} {
		if !strings.Contains(query, fragment) {
			t.Fatalf("version reminder reset must compare original time: missing %s", fragment)
		}
	}
}

// Opt-in against a migrated local database. Fixture and every mutation share
// one transaction ending in ROLLBACK; existing application rows are not edited.
func TestMySQLDateSettingLifecycleRollback(t *testing.T) {
	dsn := os.Getenv("PM_TEST_MYSQL_DSN")
	if dsn == "" {
		t.Skip("PM_TEST_MYSQL_DSN is not set")
	}
	s, err := NewMySQLCLIStore(dsn)
	if err != nil {
		t.Fatal(err)
	}
	owners, err := s.queryRows("SELECT p.id AS project_id, m.user_id FROM projects p JOIN project_members m ON m.project_id=p.id WHERE p.deleted_at IS NULL AND m.role='owner' ORDER BY p.id LIMIT 1")
	if err != nil || len(owners) != 1 {
		t.Fatalf("test project unavailable: %v", err)
	}
	projectID, actorID := toInt64(owners[0]["project_id"]), toInt64(owners[0]["user_id"])
	actor := domain.User{ID: actorID, CompanyRole: domain.CompanyRoleMember}
	fixtureCountSQL := "SELECT (SELECT COUNT(*) FROM tasks WHERE title IN ('date-lifecycle-rollback','date-child-rollback')) + (SELECT COUNT(*) FROM project_versions WHERE name LIKE 'date-rollback-%') + (SELECT COUNT(*) FROM bugs WHERE title='date-bug-rollback') AS fixtures"
	before, err := s.queryRows(fixtureCountSQL)
	if err != nil || len(before) != 1 {
		t.Fatalf("fixture baseline: %v", err)
	}
	t.Cleanup(func() {
		after, err := s.queryRows(fixtureCountSQL)
		if err != nil || len(after) != 1 || after[0]["fixtures"] != before[0]["fixtures"] {
			t.Errorf("rollback left fixture rows: %v, %v", after, err)
		}
	})
	const placeholder int64 = 9223372036854770000
	fixture := fmt.Sprintf(`START TRANSACTION;
INSERT INTO tasks (project_id,title,type,status,priority,assignee_id,created_by,updated_by) VALUES (%d,'date-lifecycle-rollback','other','new','P2',%d,%d,%d);
SET @date_test_parent = LAST_INSERT_ID();
INSERT INTO tasks (project_id,title,type,status,priority,assignee_id,parent_task_id,created_by,updated_by) VALUES (%d,'date-child-rollback','other','new','P2',%d,@date_test_parent,%d,%d);
SET @date_test_child = LAST_INSERT_ID();
INSERT INTO project_versions (project_id,name,status,created_by) VALUES (%d,CONCAT('date-rollback-',UUID()),'active',%d);
SET @date_test_version = LAST_INSERT_ID();
INSERT INTO task_work_logs (project_id,task_id,user_id,minutes,work_date) VALUES (%d,@date_test_parent,%d,60,'2099-09-01');
SET @date_test_worklog = LAST_INSERT_ID();`, projectID, actorID, actorID, actorID, projectID, actorID, actorID, actorID, projectID, actorID, projectID, actorID)
	fixture += fmt.Sprintf("INSERT INTO bugs (project_id,title,severity,priority,status,assignee_id,reporter_id,created_by,updated_by) VALUES (%d,'date-bug-rollback','major','P2','new',%d,%d,%d,%d); SET @date_test_bug = LAST_INSERT_ID();", projectID, actorID, actorID, actorID, actorID)
	for _, entity := range []struct{ name, kind, variable, key string }{
		{"task-start", "task", "@date_test_parent", "start_date"},
		{"task-due", "task", "@date_test_parent", "due_date"},
		{"child-start", "task", "@date_test_child", "start_date"},
		{"child-due", "task", "@date_test_child", "due_date"},
		{"bug-start", "bug", "@date_test_bug", "start_date"},
		{"bug-due", "bug", "@date_test_bug", "due_date"},
		{"version", "project_version", "@date_test_version", "release_date"},
		{"worklog", "worklog", "@date_test_worklog", "work_date"},
	} {
		t.Run(entity.name, func(t *testing.T) {
			makeSetting := func(date string) domain.DateSetting {
				setting := domain.DateSetting{EntityType: entity.kind, EntityID: placeholder, FieldKey: entity.key, Timezone: domain.ChinaTimezone}
				if entity.key == "start_date" || entity.key == "work_date" {
					setting.StartAt = date
				} else {
					setting.EndAt = date
				}
				return setting
			}
			build := func(setting domain.DateSetting, expected int64, project bool) string {
				query, err := buildDateSettingUpsertSQL(setting, expected, actor)
				if err != nil {
					t.Fatal(err)
				}
				query = strings.TrimPrefix(query, "START TRANSACTION;\n")
				query = strings.TrimSuffix(query, "COMMIT;")
				if !project {
					query = query[:strings.LastIndex(query, "SELECT ds.")]
				}
				return strings.ReplaceAll(query, strconv.FormatInt(placeholder, 10), entity.variable)
			}
			initial := makeSetting("2099-09-07T09:00:00+08:00")
			changed := makeSetting("2099-09-08T09:00:00+08:00")
			prefix := fixture + build(initial, 0, false)
			for _, step := range []struct {
				name                   string
				setting                domain.DateSetting
				version                int64
				wantVersion, versionOK string
			}{
				{"create", initial, 0, "1", "1"},
				{"update", changed, 1, "2", "1"},
				{"clear", makeSetting(""), 1, "2", "1"},
				{"stale", changed, 0, "", "0"},
			} {
				t.Run(step.name, func(t *testing.T) {
					start := prefix
					if step.name == "create" {
						start = fixture
					}
					rows, err := s.queryRows(start + build(step.setting, step.version, true) + "ROLLBACK;")
					if err != nil {
						t.Fatal(err)
					}
					if len(rows) != 1 || rows[0]["version_ok"] != step.versionOK || rows[0]["version"] != step.wantVersion || rows[0]["permission_ok"] != "1" || rows[0]["range_ok"] != "1" {
						t.Fatalf("unexpected date mutation: %v", rows)
					}
					if step.name == "clear" && (rows[0]["start_at"] != "" || rows[0]["end_at"] != "") {
						t.Fatalf("date not cleared: %v", rows)
					}
				})
			}
			readSQL, err := buildDateSettingReadSQL(entity.kind, placeholder, entity.key, actor)
			if err != nil {
				t.Fatal(err)
			}
			readSQL = strings.TrimPrefix(readSQL, "START TRANSACTION;\n")
			readSQL = strings.ReplaceAll(strings.TrimSuffix(readSQL, "COMMIT;"), strconv.FormatInt(placeholder, 10), entity.variable)
			rows, err := s.queryRows(prefix + readSQL + "ROLLBACK;")
			if err != nil || len(rows) != 1 || rows[0]["persisted"] != "1" || rows[0]["version"] != "1" {
				t.Fatalf("read date: %v, %v", rows, err)
			}
			legacyKey := "legacy_end"
			if entity.key == "start_date" || entity.key == "work_date" {
				legacyKey = "legacy_start"
			}
			if rows[0][legacyKey] != "2099-09-07" {
				t.Fatalf("business date not synchronized: %v", rows)
			}
			rows, err = s.queryRows(prefix + build(makeSetting(""), 1, false) + readSQL + "ROLLBACK;")
			if err != nil || len(rows) != 1 || rows[0]["start_at"] != "" || rows[0]["end_at"] != "" || rows[0]["persisted"] != "1" || rows[0]["version"] != "2" {
				t.Fatalf("read cleared date: %v, %v", rows, err)
			}
			// Work logs require a business day even when optional scheduling is cleared.
			if entity.kind != "worklog" && rows[0][legacyKey] != "" {
				t.Fatalf("business date not cleared: %v", rows)
			}
			if entity.kind == "task" || entity.kind == "bug" {
				sibling := initial
				if entity.key == "start_date" {
					sibling.FieldKey = "due_date"
					sibling.StartAt = ""
					sibling.EndAt = "2099-09-06T09:00:00+08:00"
				} else {
					sibling.FieldKey = "start_date"
					sibling.EndAt = ""
					sibling.StartAt = "2099-09-08T09:00:00+08:00"
				}
				rows, err := s.queryRows(prefix + build(sibling, 0, true) + "ROLLBACK;")
				if err != nil || len(rows) != 1 || rows[0]["range_ok"] != "0" {
					t.Fatalf("inverted sibling range: %v, %v", rows, err)
				}
			}
			if entity.name == "task-due" || entity.name == "version" || entity.name == "bug-due" {
				initial.RemindAt = "2099-09-07T08:00:00+08:00"
				changed.RemindAt = "2099-09-08T08:00:00+08:00"
				prefix = fixture + build(initial, 0, false) + "UPDATE date_settings SET reminder_attempt_count=3, reminder_processed_at='2099-09-07 08:00:00' WHERE entity_type=" + sqlString(entity.kind) + " AND entity_id=" + entity.variable + ";"
				for _, reminder := range []struct{ name, at, count string }{{"changed", changed.RemindAt, "0"}, {"unchanged", initial.RemindAt, "3"}, {"removed", "", "0"}} {
					changed.RemindAt = reminder.at
					rows, err := s.queryRows(prefix + build(changed, 1, true) + "ROLLBACK;")
					if err != nil || len(rows) != 1 || rows[0]["reminder_attempt_count"] != reminder.count || (reminder.count == "0" && rows[0]["reminder_processed_at"] != "") || (reminder.count == "3" && rows[0]["reminder_processed_at"] == "") {
						t.Fatalf("%s reminder delivery state: %v, %v", reminder.name, rows, err)
					}
				}
				if entity.kind == "project_version" {
					changed.Version, changed.RemindAt = 1, "2099-09-08T08:00:00+08:00"
					query := buildUpdateVersionWithDateSettingSQL(projectID, placeholder, "UPDATE project_versions SET release_date='2099-09-08'", changed, actor)
					query = strings.TrimPrefix(query, "START TRANSACTION;\n")
					query = query[:strings.LastIndex(query, "SELECT pv.")]
					query = strings.ReplaceAll(query, strconv.FormatInt(placeholder, 10), entity.variable)
					rows, err := s.queryRows(prefix + query + "SELECT reminder_attempt_count, reminder_processed_at FROM date_settings WHERE entity_type='project_version' AND entity_id=@date_test_version; ROLLBACK;")
					if err != nil || len(rows) != 1 || rows[0]["reminder_attempt_count"] != "0" || rows[0]["reminder_processed_at"] != "" {
						t.Fatalf("version update reminder reset: %v, %v", rows, err)
					}
				}
				if entity.kind == "bug" {
					const settingPlaceholder int64 = 9223372036854770001
					reminderSetting := initial
					reminderSetting.ID = settingPlaceholder
					materialize, err := buildMaterializeDateReminderSQL(reminderSetting)
					if err != nil {
						t.Fatal(err)
					}
					materialize = strings.TrimSuffix(strings.TrimPrefix(materialize, "START TRANSACTION;\n"), "COMMIT;")
					materialize = strings.ReplaceAll(strings.ReplaceAll(materialize, strconv.FormatInt(placeholder, 10), entity.variable), strconv.FormatInt(settingPlaceholder, 10), "@date_test_setting")
					deliveryPrefix := fixture + build(initial, 0, false) + "SELECT id INTO @date_test_setting FROM date_settings WHERE entity_type='bug' AND entity_id=@date_test_bug AND field_key='due_date';" + materialize
					claimTime, _ := time.Parse(time.RFC3339, "2099-09-09T00:00:00+08:00")
					claim, err := buildClaimDateReminderDeliveriesSQL(actorID, 1, "bug-rollback-claim", claimTime, time.Minute)
					if err != nil {
						t.Fatal(err)
					}
					claim = strings.TrimSuffix(strings.TrimPrefix(claim, "START TRANSACTION;\n"), "COMMIT;")
					// Restrict the claim candidates to our fixture so no real reminders are touched.
					claim = strings.Replace(claim, "WHERE drd.receiver_id =", "WHERE ds.id = @date_test_setting AND drd.receiver_id =", 1)
					rows, err := s.queryRows(deliveryPrefix + claim + "ROLLBACK;")
					if err != nil || len(rows) != 1 || rows[0]["entity_type"] != "bug" || rows[0]["title"] != "date-bug-rollback" || rows[0]["status"] != "claimed" {
						t.Fatalf("bug reminder claim: %v %v", rows, err)
					}
					legacyUpdate := buildAtomicBugUpdateSQL(placeholder, fmt.Sprintf("UPDATE bugs SET due_date='2099-09-10', updated_by=%d WHERE id=%d", actorID, placeholder))
					legacyUpdate = strings.TrimPrefix(legacyUpdate, "START TRANSACTION;\n")
					legacyUpdate = legacyUpdate[:strings.LastIndex(legacyUpdate, ";\nSELECT ")+1]
					legacyUpdate = strings.ReplaceAll(legacyUpdate, strconv.FormatInt(placeholder, 10), entity.variable)
					rows, err = s.queryRows(fixture + build(initial, 0, false) + legacyUpdate + readSQL + "ROLLBACK;")
					if err != nil || len(rows) != 1 || rows[0]["end_at"] != "2099-09-10 00:00:00" || rows[0]["legacy_end"] != "2099-09-10" || rows[0]["version"] != "2" {
						t.Fatalf("legacy bug PATCH readback: %v %v", rows, err)
					}
				}
			}
		})
	}
}
