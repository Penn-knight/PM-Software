package store

import (
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"project-management-system/backend/internal/database"
	"project-management-system/backend/internal/domain"
)

func TestMySQLBugFixedFieldsSQLAndRowMapping(t *testing.T) {
	createSQL, err := buildCreateBugSQL(CreateBugInput{
		ProjectID: 1, Title: "quote's defect", Type: "接口", IsReproducible: true, Platforms: []string{"PC", "iOS", "PC"},
	}, domain.User{ID: 2}, domain.BugStatusNew)
	if err != nil {
		t.Fatal(err)
	}
	for _, fragment := range []string{
		"bug_type, is_reproducible, platforms_json",
		"'quote\\'s defect'",
		"'接口', 1, '[\"iOS\",\"PC\"]'",
	} {
		if !strings.Contains(createSQL, fragment) {
			t.Fatalf("create bug SQL missing %q:\n%s", fragment, createSQL)
		}
	}
	if _, err := buildCreateBugSQL(CreateBugInput{ProjectID: 1, Title: "invalid", Platforms: []string{"PC\"], deleted_at = NULL --"}}, domain.User{ID: 2}, domain.BugStatusNew); err == nil {
		t.Fatal("unsafe platform was accepted")
	}

	updateSQL, err := buildUpdateBugSQL(9, UpdateBugInput{
		Title: "updated", Type: "SDK", Platforms: []string{"Android"}, IsReproducible: true,
	}, domain.User{ID: 3}, ", status = 'assigned'")
	if err != nil {
		t.Fatal(err)
	}
	for _, fragment := range []string{
		"bug_type = 'SDK'", "is_reproducible = 1", "platforms_json = '[\"Android\"]'", "updated_by = 3, status = 'assigned'", "WHERE id = 9",
	} {
		if !strings.Contains(updateSQL, fragment) {
			t.Fatalf("update bug SQL missing %q:\n%s", fragment, updateSQL)
		}
	}

	for name, row := range map[string]map[string]string{
		"valid":   {"bug_type": "弱网", "is_reproducible": "1", "platforms_json": `["iOS","PC"]`},
		"missing": {},
		"invalid": {"platforms_json": `{not json`},
	} {
		t.Run(name, func(t *testing.T) {
			bug := bugFromRow(row)
			if bug.Platforms == nil {
				t.Fatal("bugFromRow Platforms = nil")
			}
			if name == "valid" && (bug.Type != "弱网" || !bug.IsReproducible || !equalStringSlices(bug.Platforms, []string{"iOS", "PC"})) {
				t.Fatalf("bugFromRow = %+v", bug)
			}
			if name != "valid" && len(bug.Platforms) != 0 {
				t.Fatalf("bugFromRow invalid platforms = %#v, want empty", bug.Platforms)
			}
		})
	}

	raw, err := os.ReadFile("mysql_cli.go")
	if err != nil {
		t.Fatal(err)
	}
	for _, signature := range []string{
		"func listProjectBugs(",
		"func (store *MySQLCLIStore) BugByID(",
	} {
		body := sourceFunctionBody(t, string(raw), signature)
		if !strings.Contains(body, "bugReadColumns") || !strings.Contains(bugReadColumns, bugSelectColumns) {
			t.Fatalf("%s does not use fixed bug projection:\n%s", signature, body)
		}
	}
	for _, column := range []string{"bug_type", "is_reproducible", "platforms_json"} {
		if !strings.Contains(bugSelectColumns, column) {
			t.Fatalf("bugSelectColumns missing %q: %s", column, bugSelectColumns)
		}
	}
}

func TestMySQLBugDatesUseNullableColumnsAndStableRowMapping(t *testing.T) {
	start := "2026-08-25"
	due := ""
	updateSQL, err := buildUpdateBugSQL(9, UpdateBugInput{Title: "dated", StartDate: &start, DueDate: &due}, domain.User{ID: 3}, "")
	if err != nil {
		t.Fatal(err)
	}
	for _, fragment := range []string{"start_date = '2026-08-25'", "due_date = NULL"} {
		if !strings.Contains(updateSQL, fragment) {
			t.Fatalf("update SQL missing %q:\n%s", fragment, updateSQL)
		}
	}
	if !strings.Contains(bugSelectColumns, "start_date") || !strings.Contains(bugSelectColumns, "due_date") {
		t.Fatalf("bugSelectColumns missing date columns: %s", bugSelectColumns)
	}
	bug := bugFromRow(map[string]string{"start_date": "2026-08-25", "due_date": "2026-08-31"})
	if bug.StartDate != "2026-08-25" || bug.DueDate != "2026-08-31" {
		t.Fatalf("bugFromRow dates = %q..%q", bug.StartDate, bug.DueDate)
	}
}

func TestBugFromRowToleratesAndNormalizesDirtyFixedFields(t *testing.T) {
	for _, test := range []struct {
		name          string
		bugType       string
		platformsJSON string
		wantType      string
		wantPlatforms []string
	}{
		{
			name:          "trims type and filters orders and deduplicates platforms",
			bugType:       " 接口 ",
			platformsJSON: `["PC","unknown"," iOS ","PC","Android"]`,
			wantType:      "接口",
			wantPlatforms: []string{"iOS", "Android", "PC"},
		},
		{
			name:          "invalid type safely defaults empty",
			bugType:       " unknown ",
			platformsJSON: `["Web","PC"]`,
			wantType:      "",
			wantPlatforms: []string{"PC"},
		},
		{
			name:          "malformed json safely defaults non nil empty",
			bugType:       "  ",
			platformsJSON: `{not json`,
			wantType:      "",
			wantPlatforms: []string{},
		},
	} {
		t.Run(test.name, func(t *testing.T) {
			bug := bugFromRow(map[string]string{
				"bug_type":       test.bugType,
				"platforms_json": test.platformsJSON,
			})
			if bug.Type != test.wantType {
				t.Fatalf("Type = %q, want %q", bug.Type, test.wantType)
			}
			if bug.Platforms == nil || !equalStringSlices(bug.Platforms, test.wantPlatforms) {
				t.Fatalf("Platforms = %#v, want %#v", bug.Platforms, test.wantPlatforms)
			}
		})
	}
}

func TestMySQLListBugsBatchesAttachments(t *testing.T) {
	queryCount := 0
	querySQL := ""
	grouped := loadAttachmentsForTargetsWithQuery("bug", []int64{9, 3, 9}, func(sql string) ([]map[string]string, error) {
		queryCount++
		querySQL = sql
		return []map[string]string{
			{"id": "7", "target_id": "9", "file_name": "later", "created_at": "2026-08-15 10:00:00"},
			{"id": "5", "target_id": "9", "file_name": "same-time-lower-id", "created_at": "2026-08-15 10:00:00"},
			{"id": "2", "target_id": "3", "file_name": "earlier", "created_at": "2026-08-15 09:00:00"},
		}, nil
	})
	if queryCount != 1 {
		t.Fatalf("attachment query count = %d, want 1", queryCount)
	}
	for _, fragment := range []string{
		"target_type = 'bug'", "target_id IN (3,9)", "comment_id IS NULL", "deleted_at IS NULL", "ORDER BY target_id, created_at, id",
	} {
		if !strings.Contains(querySQL, fragment) {
			t.Fatalf("attachment query missing %q:\n%s", fragment, querySQL)
		}
	}
	if len(grouped[9]) != 2 || grouped[9][0].ID != 5 || grouped[9][1].ID != 7 || len(grouped[3]) != 1 || grouped[3][0].ID != 2 {
		t.Fatalf("grouped attachments = %+v", grouped)
	}

	queryCount = 0
	empty := loadAttachmentsForTargetsWithQuery("bug", nil, func(string) ([]map[string]string, error) {
		queryCount++
		return nil, nil
	})
	if queryCount != 0 || empty == nil || len(empty) != 0 {
		t.Fatalf("empty target load = map %#v queries %d", empty, queryCount)
	}

	attachmentLoads := 0
	bugs := listBugsWithDependencies(1, func(sql string) ([]map[string]string, error) {
		if strings.Contains(sql, "FROM bug_followers") {
			return nil, nil
		}
		if !strings.Contains(sql, bugSelectColumns) {
			t.Fatalf("bug list query missing fixed columns:\n%s", sql)
		}
		for _, field := range []string{"COUNT(*) FROM comments", "comments.target_type = 'bug'", "comments.target_id = bugs.id", "comments.deleted_at IS NULL", "AS comment_count"} {
			if !strings.Contains(sql, field) {
				t.Fatalf("bug list comment count missing %q: %s", field, sql)
			}
		}
		return []map[string]string{{"id": "3", "platforms_json": "[]", "comment_count": "4"}, {"id": "9", "platforms_json": "[]", "comment_count": "0"}}, nil
	}, func(targetType string, targetIDs []int64) map[int64][]domain.Attachment {
		attachmentLoads++
		if targetType != "bug" || !equalInt64Slices(targetIDs, []int64{3, 9}) {
			t.Fatalf("attachment load = target %q ids %v", targetType, targetIDs)
		}
		shared := []domain.Attachment{{ID: 11, FileName: "shared"}}
		return map[int64][]domain.Attachment{3: shared, 9: shared}
	})
	if attachmentLoads != 1 || len(bugs) != 2 || bugs[0].Attachments == nil || bugs[1].Attachments == nil {
		t.Fatalf("list result = %+v, attachment loads %d", bugs, attachmentLoads)
	}
	if bugs[0].CommentCount != 4 || bugs[1].CommentCount != 0 {
		t.Fatalf("bug list comment counts = %d, %d", bugs[0].CommentCount, bugs[1].CommentCount)
	}
	bugs[0].Attachments[0].FileName = "mutated"
	if bugs[1].Attachments[0].FileName != "shared" {
		t.Fatalf("bug attachment slices share backing storage: %+v", bugs)
	}

	attachmentLoads = 0
	bugs = listBugsWithDependencies(1, func(string) ([]map[string]string, error) { return nil, nil }, func(string, []int64) map[int64][]domain.Attachment {
		attachmentLoads++
		return nil
	})
	if attachmentLoads != 0 || bugs == nil || len(bugs) != 0 {
		t.Fatalf("zero-row list = %#v, attachment loads %d", bugs, attachmentLoads)
	}

	raw, err := os.ReadFile("mysql_cli.go")
	if err != nil {
		t.Fatal(err)
	}
	body := sourceFunctionBody(t, string(raw), "func (store *MySQLCLIStore) ListBugs(")
	if !strings.Contains(body, "listBugsWithDependencies(projectID, store.queryRows, store.loadAttachmentsForTargets)") {
		t.Fatalf("ListBugs is not wired to the batch loader:\n%s", body)
	}
}

func equalStringSlices(left, right []string) bool {
	if len(left) != len(right) {
		return false
	}
	for index := range left {
		if left[index] != right[index] {
			return false
		}
	}
	return true
}

func equalInt64Slices(left, right []int64) bool {
	if len(left) != len(right) {
		return false
	}
	for index := range left {
		if left[index] != right[index] {
			return false
		}
	}
	return true
}

func TestDateReminderSQLBuildersPreserveLockOrderAndOwnershipPredicates(t *testing.T) {
	setting := domain.DateSetting{ID: 9, EntityType: "task", EntityID: 41, FieldKey: "due_date", RemindAt: "2026-08-12T18:00:00+08:00"}
	resolve, err := buildResolveDateReminderRecipientsSQL(setting)
	if err != nil {
		t.Fatal(err)
	}
	assertSQLOrdered(t, resolve, "FROM date_settings", "FROM tasks", "FROM project_members", "FROM task_followers", "FROM users")
	for _, fragment := range []string{"deleted_at IS NULL", "status = 'active'", "company_role IN ('admin', 'super_admin')", "UNION", "set_by"} {
		if !strings.Contains(resolve, fragment) {
			t.Fatalf("resolve SQL missing %q:\n%s", fragment, resolve)
		}
	}
	ensure, err := buildEnsureDateReminderDeliveriesSQL(setting, []int64{3, 2, 3})
	if err != nil {
		t.Fatal(err)
	}
	assertSQLOrdered(t, ensure, "FROM date_settings", "FROM users", "INSERT IGNORE INTO date_reminder_deliveries")
	if !strings.Contains(ensure, "date_setting_id, receiver_id") || !strings.Contains(ensure, "status = 'active'") {
		t.Fatalf("ensure SQL lacks unique/active guard:\n%s", ensure)
	}
	assertSQLOrdered(t, ensure, "FROM date_settings", "FROM tasks", "FROM project_members", "FROM task_followers", "FROM users", "INSERT IGNORE INTO date_reminder_deliveries")
	for _, fragment := range []string{"t.assignee_id = u.id", "tf.user_id = u.id", "ds.set_by = u.id", "company_role IN ('admin', 'super_admin')", "pm.user_id = u.id"} {
		if !strings.Contains(ensure, fragment) {
			t.Fatalf("ensure does not revalidate current relationship %q:\n%s", fragment, ensure)
		}
	}
	claim, err := buildClaimDateReminderDeliveriesSQL(2, 5, "claim-token", time.Date(2026, 8, 12, 10, 0, 0, 0, time.UTC), time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	for _, fragment := range []string{"receiver_id = 2", "LIMIT 5", "claim_token = 'claim-token'", "status = 'pending'", "claim_expires_at <=", "THEN (SELECT project_id FROM tasks", "THEN (SELECT project_id FROM project_versions", "THEN (SELECT project_id FROM task_work_logs", "AS project_id", "FOR UPDATE"} {
		if !strings.Contains(claim, fragment) {
			t.Fatalf("claim SQL missing %q:\n%s", fragment, claim)
		}
	}
	if delivery := dateReminderDeliveryFromRow(map[string]string{"project_id": "17"}); delivery.ProjectID != 17 {
		t.Fatalf("delivery project_id = %d, want 17", delivery.ProjectID)
	}
	ack, err := buildAcknowledgeDateReminderDeliverySQL(2, 7, "claim-token", time.Date(2026, 8, 12, 10, 0, 0, 0, time.UTC), time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	for _, fragment := range []string{"id = 7", "receiver_id = 2", "status = 'claimed'", "claim_token = 'claim-token'", "claim_expires_at >=", "FOR UPDATE", "status = 'displayed'"} {
		if !strings.Contains(ack, fragment) {
			t.Fatalf("ack SQL missing %q:\n%s", fragment, ack)
		}
	}
	cleanup, err := buildCleanupDateReminderDeliveriesSQL(time.Date(2026, 8, 12, 10, 0, 0, 0, time.UTC), 100)
	if err != nil {
		t.Fatal(err)
	}
	for _, fragment := range []string{"status = 'displayed'", "cleanup_at <=", "LIMIT 100", "FOR UPDATE", "DELETE"} {
		if !strings.Contains(cleanup, fragment) {
			t.Fatalf("cleanup SQL missing %q:\n%s", fragment, cleanup)
		}
	}
}

func TestMySQLDueDateSettingsUsesPersistentFairAttemptAndProcessedState(t *testing.T) {
	sql, err := buildDueDateSettingsSQL(time.Date(2026, 8, 13, 10, 0, 0, 0, time.UTC), 100)
	if err != nil {
		t.Fatal(err)
	}
	for _, fragment := range []string{"reminder_processed_at IS NULL", "reminder_attempt_count", "LIMIT 100", "FOR UPDATE", "reminder_attempt_count = ds.reminder_attempt_count + 1"} {
		if !strings.Contains(sql, fragment) {
			t.Fatalf("due SQL missing %q:\n%s", fragment, sql)
		}
	}
	ensure, _ := buildEnsureDateReminderDeliveriesSQL(domain.DateSetting{ID: 9, EntityType: "task", EntityID: 41, RemindAt: "2026-08-12T18:00:00+08:00"}, []int64{2})
	if !strings.Contains(ensure, "reminder_processed_at") {
		t.Fatalf("ensure does not mark processed:\n%s", ensure)
	}
}

func BenchmarkParseMySQLTimestamp(b *testing.B) {
	b.ReportAllocs()
	for b.Loop() {
		parseTime("2026-08-13 01:30:00")
	}
}

func TestMySQLDateReminderTimesUseChinaTimezoneAtUTCBoundary(t *testing.T) {
	instant := time.Date(2026, 8, 12, 17, 30, 0, 0, time.UTC)
	if got := mysqlTime(instant); got != "'2026-08-13 01:30:00'" {
		t.Fatalf("mysqlTime=%s", got)
	}
	parsed := parseTime("2026-08-13 01:30:00")
	_, offset := parsed.Zone()
	if offset != 8*60*60 || !parsed.Equal(instant) {
		t.Fatalf("parseTime=%s offset=%d", parsed, offset)
	}
	claim, err := buildClaimDateReminderDeliveriesSQL(2, 3, "china", instant, time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	for _, fragment := range []string{"'2026-08-13 01:30:00'", "'2026-08-13 01:31:00'"} {
		if !strings.Contains(claim, fragment) {
			t.Fatalf("claim boundary missing %s:\n%s", fragment, claim)
		}
	}
}

func TestMySQLDateSettingUpsertResetsScheduleOnlyWhenReminderChanges(t *testing.T) {
	actor := domain.User{ID: 2, CompanyRole: domain.CompanyRoleMember}
	setting := domain.DateSetting{EntityType: "task", EntityID: 41, FieldKey: "due_date", RemindAt: "2026-08-13T09:00:00+08:00"}
	sql, err := buildDateSettingUpsertSQL(setting, 1, actor)
	if err != nil {
		t.Fatal(err)
	}
	for _, fragment := range []string{"reminder_attempt_count = IF(@date_setting_remind_at <=>", "reminder_processed_at = IF(@date_setting_remind_at <=>", "DELETE FROM date_reminder_deliveries", "@date_setting_remind_at"} {
		if !strings.Contains(sql, fragment) {
			t.Fatalf("upsert missing %q:\n%s", fragment, sql)
		}
	}
}

func TestMySQLWorkCalendarBuildersPreserveOverrideAndLockFinalProjection(t *testing.T) {
	day := domain.WorkCalendarDay{Date: "2026-10-01", Kind: domain.WorkCalendarKindHoliday, Source: domain.WorkCalendarSourceOfficial, SourceRef: "notice", Year: 2026}
	upsert, err := buildUpsertOfficialWorkCalendarSQL([]domain.WorkCalendarDay{day})
	if err != nil {
		t.Fatal(err)
	}
	assertSQLOrdered(t, upsert, "START TRANSACTION", "FROM china_work_calendar_days", "FOR UPDATE", "INSERT INTO china_work_calendar_days", "official_kind = VALUES(official_kind)", "SELECT date, official_kind", "COMMIT")
	if strings.Contains(upsert, "override_kind = VALUES") {
		t.Fatalf("official upsert overwrites admin override:\n%s", upsert)
	}
	actor := domain.User{ID: 1, CompanyRole: domain.CompanyRoleAdmin}
	for name, sql := range map[string]string{"set": buildSetWorkCalendarOverrideSQL("2026-10-01", domain.WorkCalendarKindWorkday, actor), "clear": buildClearWorkCalendarOverrideSQL("2026-10-01", actor)} {
		assertSQLOrdered(t, sql, "START TRANSACTION", "SELECT company_role", "FROM users", "@calendar_admin_ok", "SELECT date FROM china_work_calendar_days", "UPDATE china_work_calendar_days", "SELECT date, official_kind", "COMMIT")
		if strings.Count(sql, "FOR UPDATE") < 2 {
			t.Fatalf("%s must lock actor and calendar row:\n%s", name, sql)
		}
		if !strings.Contains(sql, "@calendar_admin_ok") {
			t.Fatalf("%s lacks DB admin guard:\n%s", name, sql)
		}
	}
}

func TestMySQLDueDateSettingsExcludesDeletedAndCompletedEntities(t *testing.T) {
	raw, err := os.ReadFile("mysql_cli.go")
	if err != nil {
		t.Fatal(err)
	}
	source := string(raw)
	for _, fragment := range []string{"t.deleted_at IS NULL", "t.status NOT IN ('done','closed','cancelled')", "pv.deleted_at IS NULL"} {
		if !strings.Contains(source, fragment) {
			t.Fatalf("DueDateSettings missing %q", fragment)
		}
	}
}

func TestMySQLTaskCompletionAndDeletionCancelReminderDeliveries(t *testing.T) {
	raw, err := os.ReadFile("mysql_cli.go")
	if err != nil {
		t.Fatal(err)
	}
	source := string(raw)
	if strings.Contains(source, `CancelDateRemindersForEntity("task", taskID)`) {
		t.Fatal("delete and completion must not cancel reminders after their business transaction")
	}
}

func TestMySQLTaskDeleteAndCompletionCancelRemindersInBusinessTransaction(t *testing.T) {
	deleteSQL := softDeleteTaskWithRemindersSQL(41, 2)
	statusSQL := updateTaskStatusWithRemindersSQL(41, domain.TaskStatusDone, 2)
	for name, sql := range map[string]string{"delete": deleteSQL, "complete": statusSQL} {
		if strings.Count(sql, "START TRANSACTION") != 1 || strings.Count(sql, "COMMIT") != 1 {
			t.Fatalf("%s not one transaction:\n%s", name, sql)
		}
		assertSQLOrdered(t, sql, "START TRANSACTION", "FROM tasks", "UPDATE tasks", "FROM date_settings", "DELETE drd", "COMMIT")
		if strings.Contains(sql, "CALL") {
			t.Fatalf("%s delegates cancel outside transaction:\n%s", name, sql)
		}
	}
}

func TestMySQLMaterializeDateReminderResolvesCurrentRecipientsInOneTransaction(t *testing.T) {
	setting := domain.DateSetting{ID: 9, EntityType: "task", EntityID: 41, FieldKey: "due_date", RemindAt: "2026-08-13T09:00:00+08:00"}
	sql, err := buildMaterializeDateReminderSQL(setting)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Count(sql, "START TRANSACTION") != 1 || strings.Count(sql, "COMMIT") != 1 {
		t.Fatalf("not atomic:\n%s", sql)
	}
	assertSQLOrdered(t, sql, "FROM date_settings", "FROM tasks", "FROM project_members", "FROM task_followers", "FROM users", "INSERT IGNORE INTO date_reminder_deliveries", "UPDATE date_settings SET reminder_processed_at", "COMMIT")
	for _, fragment := range []string{"t.assignee_id = u.id", "tf.user_id = u.id", "ds.set_by = u.id"} {
		if !strings.Contains(sql, fragment) {
			t.Fatalf("materialize missing %q:\n%s", fragment, sql)
		}
	}
}

func TestTaskCustomFieldDefinitionBuildersUseCanonicalTransactionLocksAndProjection(t *testing.T) {
	actor := domain.User{ID: 8, CompanyRole: domain.CompanyRoleMember}
	listSQL := buildListTaskCustomFieldDefinitionsSQL(3, actor)
	assertSQLOrdered(t, listSQL,
		"START TRANSACTION",
		"FROM projects WHERE id = 3 AND deleted_at IS NULL FOR UPDATE",
		"FROM project_members WHERE project_id = 3 AND user_id = 8 FOR UPDATE",
		"SET @custom_field_permission_ok",
		"FROM (SELECT 1) guard LEFT JOIN task_custom_field_definitions",
		"COMMIT",
	)
	if strings.Contains(listSQL, "@custom_field_role = 'owner'") {
		t.Fatalf("list must allow every project member, not only owners\n%s", listSQL)
	}
	if !strings.Contains(listSQL, "COALESCE(@custom_field_role, '') <> ''") || !strings.Contains(listSQL, "d.deleted_at IS NULL") {
		t.Fatalf("list must require membership and exclude soft-deleted definitions\n%s", listSQL)
	}
	createSQL, err := buildCreateTaskCustomFieldDefinitionSQL(CreateTaskCustomFieldDefinitionInput{
		ProjectID: 3, FieldID: "risk", Title: "风险", FieldType: "single-select", Options: []string{"低", "高"},
	}, actor)
	if err != nil {
		t.Fatal(err)
	}
	assertSQLOrdered(t, createSQL,
		"START TRANSACTION",
		"FROM projects WHERE id = 3 AND deleted_at IS NULL FOR UPDATE",
		"FROM project_members WHERE project_id = 3 AND user_id = 8 FOR UPDATE",
		"INSERT INTO task_custom_field_definitions",
		"SELECT d.id, d.project_id, d.field_id, d.title, d.field_type, d.options, d.created_by, d.created_at, d.updated_at, d.deleted_at",
		"COMMIT",
	)
	if strings.Index(createSQL, "SELECT id, project_id") > strings.Index(createSQL, "COMMIT") {
		t.Fatal("create must project the final row before commit")
	}

	updateSQL, err := buildUpdateTaskCustomFieldDefinitionSQL(3, "risk", UpdateTaskCustomFieldDefinitionInput{
		Title: "风险等级", FieldType: "multi-select", Options: []string{"低", "高"},
	}, actor)
	if err != nil {
		t.Fatal(err)
	}
	assertSQLOrdered(t, updateSQL,
		"START TRANSACTION",
		"FROM projects WHERE id = 3 AND deleted_at IS NULL FOR UPDATE",
		"FROM project_members WHERE project_id = 3 AND user_id = 8 FOR UPDATE",
		"FROM task_custom_field_definitions WHERE project_id = 3 AND field_id = 'risk' AND deleted_at IS NULL FOR UPDATE",
		"UPDATE task_custom_field_definitions",
		"SELECT d.id, d.project_id, d.field_id, d.title, d.field_type, d.options, d.created_by, d.created_at, d.updated_at, d.deleted_at",
		"COMMIT",
	)

	adminSQL, err := buildCreateTaskCustomFieldDefinitionSQL(CreateTaskCustomFieldDefinitionInput{
		ProjectID: 3, FieldID: "admin", Title: "管理员字段", FieldType: "text",
	}, domain.User{ID: 9, CompanyRole: domain.CompanyRoleAdmin})
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(adminSQL, "FROM project_members") {
		t.Fatalf("company admin must skip the project member gap lock\n%s", adminSQL)
	}
	assertSQLOrdered(t, adminSQL, "START TRANSACTION", "FROM projects", "INSERT INTO task_custom_field_definitions", "SELECT d.id, d.project_id", "COMMIT")
}

func TestCreateTaskWithDateSettingsUsesOneTransaction(t *testing.T) {
	raw, err := os.ReadFile("mysql_cli.go")
	if err != nil {
		t.Fatal(err)
	}
	source := string(raw)
	start := strings.Index(source, "func (store *MySQLCLIStore) CreateTask(")
	body := source[start:]
	if end := strings.Index(body, "\nfunc "); end >= 0 {
		body = body[:end]
	}
	if !strings.Contains(body, "store.queryRows(buildCreateTaskWithDateSettingsSQL(") {
		t.Fatal("CreateTask must execute the atomic date transaction builder")
	}
	helperStart := strings.Index(source, "func buildCreateTaskWithDateSettingsSQL(")
	if helperStart < 0 {
		t.Fatal("missing buildCreateTaskWithDateSettingsSQL")
	}
	helper := source[helperStart:]
	if end := strings.Index(helper, "\nfunc "); end >= 0 {
		helper = helper[:end]
	}
	for _, fragment := range []string{"START TRANSACTION", "insertTaskSQL", "LAST_INSERT_ID()", "INSERT INTO date_settings", "COMMIT"} {
		if !strings.Contains(helper, fragment) {
			t.Fatalf("CreateTask missing %q", fragment)
		}
	}
	if strings.Contains(helper, "INSERT IGNORE INTO task_followers") {
		t.Fatal("atomic dated task transaction must not suppress task_follower write failures")
	}
	if !strings.Contains(helper, "INSERT INTO task_followers") || !strings.Contains(helper, "followerIDs") {
		t.Fatal("atomic dated task transaction must strictly insert explicit and automatic task followers")
	}
	if !strings.Contains(body, "if len(dateSettings) == 0 {") {
		t.Fatal("CreateTask must skip post-transaction follower mutations for dated creates")
	}
	if !strings.Contains(body, "automaticTaskFollowerIDs(") {
		t.Fatal("dated CreateTask must pass deduplicated automatic task followers to the transaction")
	}
	if !strings.Contains(helper, "FROM project_members") || !strings.Contains(helper, "FOR UPDATE") || !strings.Contains(helper, "explicitFollowerIDs") {
		t.Fatal("dated transaction must lock and revalidate every explicit follower membership")
	}

	sql := buildCreateTaskWithDateSettingsSQL("INSERT INTO tasks (title) VALUES ('ordered')", 1, map[string]domain.DateSetting{
		"start_date": {StartAt: "2099-08-20T09:00:00+08:00"},
	}, []int64{2, 3}, []int64{3}, domain.User{ID: 2, CompanyRole: domain.CompanyRoleMember})
	for _, fragment := range []string{
		"SET @created_task_follower_member = NULL",
		"SELECT user_id INTO @created_task_follower_member FROM project_members WHERE project_id = 1 AND user_id = 3 AND @created_task_mutation_ok = 1 FOR UPDATE",
		"INSERT INTO task_followers (task_id, user_id) SELECT @created_task_id, @created_task_follower_member WHERE @created_task_mutation_ok = 1",
	} {
		if !strings.Contains(sql, fragment) {
			t.Fatalf("dated transaction missing membership guard %q\n%s", fragment, sql)
		}
	}
	assertSQLOrdered(t, sql,
		"START TRANSACTION",
		"INSERT INTO tasks",
		"LAST_INSERT_ID()",
		"INSERT INTO date_settings",
		"INSERT INTO task_followers",
		"SELECT @created_task_id AS id",
		"COMMIT",
	)
}

func TestMySQLTaskCustomDateBuildersValidateDefinitionAndSynchronizeJSONAtomically(t *testing.T) {
	actor := domain.User{ID: 8, CompanyRole: domain.CompanyRoleMember}
	setting := domain.DateSetting{EntityType: "task", EntityID: 42, FieldKey: "custom:deadline", EndAt: "2099-10-09T18:00:00+08:00", Timezone: domain.ChinaTimezone}
	writeSQL, err := buildDateSettingUpsertSQL(setting, 0, actor)
	if err != nil {
		t.Fatal(err)
	}
	assertSQLOrdered(t, writeSQL,
		"FROM tasks WHERE id = 42 AND deleted_at IS NULL FOR UPDATE",
		"FROM project_members WHERE project_id = @date_project_id AND user_id = 8 FOR UPDATE",
		"FROM task_custom_field_definitions WHERE project_id = @date_project_id AND field_id = 'deadline' AND field_type = 'date' AND deleted_at IS NULL FOR UPDATE",
		"FROM date_settings WHERE entity_type = 'task' AND entity_id = 42 AND field_key = 'custom:deadline' FOR UPDATE",
		"INSERT INTO date_settings",
		"UPDATE tasks SET custom_fields = JSON_SET",
		"COMMIT",
	)
	for _, fragment := range []string{`'$."deadline"'`, "'2099-10-09'", "@date_definition_ok = 1", "@date_mutation_ok"} {
		if !strings.Contains(writeSQL, fragment) {
			t.Errorf("custom write SQL missing %q\n%s", fragment, writeSQL)
		}
	}

	clearSQL, err := buildDateSettingUpsertSQL(domain.DateSetting{EntityType: "task", EntityID: 42, FieldKey: "custom:deadline", Timezone: domain.ChinaTimezone}, 1, actor)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(clearSQL, "UPDATE tasks SET custom_fields = JSON_REMOVE") {
		t.Fatalf("custom clear must remove the legacy JSON key\n%s", clearSQL)
	}
	readSQL, err := buildDateSettingReadSQL("task", 42, "custom:deadline", actor)
	if err != nil {
		t.Fatal(err)
	}
	assertSQLOrdered(t, readSQL,
		"FROM tasks WHERE id = 42 AND deleted_at IS NULL FOR UPDATE",
		"FROM project_members WHERE project_id = @date_project_id AND user_id = 8 FOR UPDATE",
		"FROM task_custom_field_definitions WHERE project_id = @date_project_id AND field_id = 'deadline' AND field_type = 'date' AND deleted_at IS NULL FOR UPDATE",
		"FROM (SELECT 1) guard LEFT JOIN date_settings",
		"COMMIT",
	)
	if !strings.Contains(readSQL, "JSON_EXTRACT") || !strings.Contains(readSQL, "AS definition_ok") {
		t.Fatalf("custom read must return the locked definition gate and legacy JSON value\n%s", readSQL)
	}

	adminSQL, err := buildDateSettingUpsertSQL(setting, 0, domain.User{ID: 9, CompanyRole: domain.CompanyRoleAdmin})
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(adminSQL, "FROM project_members") {
		t.Fatalf("company admin must skip the member gap lock\n%s", adminSQL)
	}
	assertSQLOrdered(t, adminSQL, "FROM tasks", "FROM task_custom_field_definitions", "FROM date_settings")
}

func TestMySQLCreateTaskCustomDatesLockDefinitionsBeforeInsertAndDateRows(t *testing.T) {
	settings := map[string]domain.DateSetting{
		"custom:deadline": {EntityType: "task", EntityID: 1, FieldKey: "custom:deadline", EndAt: "2099-10-09T18:00:00+08:00", Timezone: domain.ChinaTimezone},
	}
	sql := buildCreateTaskWithDateSettingsSQL("INSERT INTO tasks (custom_fields) VALUES (JSON_OBJECT())", 1, settings, nil, nil, domain.User{ID: 8, CompanyRole: domain.CompanyRoleMember})
	assertSQLOrdered(t, sql,
		"START TRANSACTION",
		"FROM projects WHERE id = 1 AND deleted_at IS NULL FOR UPDATE",
		"FROM project_members WHERE project_id = 1 AND user_id = 8 AND @created_task_project_exists = 1 FOR UPDATE",
		"FROM task_custom_field_definitions WHERE project_id = 1 AND field_id = 'deadline' AND field_type = 'date' AND deleted_at IS NULL FOR UPDATE",
		"SET @created_task_custom_definition_ok = (@created_task_custom_definition_ok = 1 AND @created_task_custom_definition_id IS NOT NULL)",
		"INSERT INTO tasks",
		"INSERT INTO date_settings",
		"COMMIT",
	)
	if !strings.Contains(sql, "JSON_SET") || !strings.Contains(sql, "'2099-10-09'") {
		t.Fatalf("custom create must atomically mirror the end date into task JSON\n%s", sql)
	}
	if !strings.Contains(sql, "WHERE @created_task_mutation_ok = 1") || !strings.Contains(sql, "@created_task_custom_definition_ok AS definition_ok") {
		t.Fatalf("custom create must gate the task insert and report invalid definitions\n%s", sql)
	}
	if !strings.Contains(sql, "INSERT INTO date_settings") || !strings.Contains(sql, "WHERE @created_task_mutation_ok = 1 AND @created_task_id IS NOT NULL") {
		t.Fatalf("custom create must gate date rows with the same permission/definition snapshot\n%s", sql)
	}
	adminSQL := buildCreateTaskWithDateSettingsSQL("INSERT INTO tasks (custom_fields) VALUES (JSON_OBJECT())", 1, settings, nil, nil, domain.User{ID: 9, CompanyRole: domain.CompanyRoleAdmin})
	if strings.Contains(adminSQL, "FROM project_members WHERE project_id = 1 AND user_id = 9") {
		t.Fatalf("company admin must skip the actor member gap lock\n%s", adminSQL)
	}
}

func TestMySQLVersionDateSettingCreateUsesOneTransaction(t *testing.T) {
	setting, err := domain.NormalizeDateSetting(domain.DateSettingInput{
		EntityType: "project_version", EntityID: 1, FieldKey: "release_date",
		EndAt: "2099-10-01T18:00", Version: 0,
	}, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	actor := domain.User{ID: 8, CompanyRole: domain.CompanyRoleMember}
	sql := buildCreateVersionWithDateSettingSQL(
		"INSERT INTO project_versions (name) VALUES ('v-date')", 3, setting, actor,
	)
	assertSQLOrdered(t, sql,
		"START TRANSACTION",
		"FROM projects WHERE id = 3 AND deleted_at IS NULL FOR UPDATE",
		"FROM project_members WHERE project_id = 3 AND user_id = 8 FOR UPDATE",
		"SET @version_date_permission_ok",
		"INSERT INTO project_versions",
		"SET @created_version_id = IF(@version_date_permission_ok = 1, LAST_INSERT_ID(), NULL)",
		"INSERT INTO date_settings",
		"SELECT pv.id, pv.project_id",
		"COMMIT",
	)
	for _, fragment := range []string{
		"'project_version'", "@created_version_id", "'release_date'",
		"'2099-10-01 18:00:00'", "version) SELECT", "8", "'Asia/Shanghai'", "1 WHERE",
	} {
		if !strings.Contains(sql, fragment) {
			t.Errorf("create transaction missing %q\n%s", fragment, sql)
		}
	}
	for _, fragment := range []string{
		"role = 'owner'", "WHERE @version_date_permission_ok = 1",
		"@version_date_permission_ok AS permission_ok",
	} {
		if !strings.Contains(sql, fragment) {
			t.Errorf("create permission gate missing %q\n%s", fragment, sql)
		}
	}
	adminSQL := buildCreateVersionWithDateSettingSQL(
		"INSERT INTO project_versions (name) VALUES ('v-admin')", 3, setting,
		domain.User{ID: 9, CompanyRole: domain.CompanyRoleAdmin},
	)
	if strings.Contains(adminSQL, "FROM project_members") {
		t.Fatalf("company admin create must skip the project_members gap lock\n%s", adminSQL)
	}
	assertSQLOrdered(t, adminSQL, "START TRANSACTION", "FROM projects WHERE id = 3 AND deleted_at IS NULL FOR UPDATE", "SET @version_date_permission_ok = (@version_date_project_exists = 1)", "INSERT INTO project_versions")
}

func TestMySQLVersionDateSettingUpdateLocksAndRejectsStaleAtomically(t *testing.T) {
	setting, err := domain.NormalizeDateSetting(domain.DateSettingInput{
		EntityType: "project_version", EntityID: 41, FieldKey: "release_date",
		EndAt: "2099-10-02T20:30", Version: 3,
	}, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	actor := domain.User{ID: 8, CompanyRole: domain.CompanyRoleMember}
	sql := buildUpdateVersionWithDateSettingSQL(1, 41,
		"UPDATE project_versions SET name = 'v-next', release_date = '2099-10-02'",
		setting, actor,
	)
	assertSQLOrdered(t, sql,
		"START TRANSACTION",
		"FROM project_versions WHERE id = 41 AND project_id = 1 AND deleted_at IS NULL FOR UPDATE",
		"FROM project_members WHERE project_id = 1 AND user_id = 8 FOR UPDATE",
		"SET @version_date_permission_ok",
		"FROM date_settings WHERE entity_type = 'project_version' AND entity_id = 41 AND field_key = 'release_date' AND @version_date_permission_ok = 1 AND @version_date_entity_exists = 1 FOR UPDATE",
		"SET @version_date_version_ok",
		"UPDATE date_settings",
		"UPDATE project_versions SET name = 'v-next', release_date = '2099-10-02'",
		"SELECT pv.id, pv.project_id",
		"COMMIT",
	)
	for _, fragment := range []string{
		"SET @version_date_expected_version = 3",
		"version = version + 1",
		"AND version = @version_date_expected_version",
		"WHERE @version_date_mutation_ok = 1",
		"@version_date_version_ok AS version_ok", "@version_date_permission_ok AS permission_ok",
	} {
		if !strings.Contains(sql, fragment) {
			t.Errorf("update transaction missing %q\n%s", fragment, sql)
		}
	}
	if strings.Contains(sql, "COMMIT;\nUPDATE project_versions") {
		t.Fatalf("version mutation must remain inside date-setting transaction\n%s", sql)
	}
	adminSQL := buildUpdateVersionWithDateSettingSQL(1, 41,
		"UPDATE project_versions SET name = 'v-admin'", setting,
		domain.User{ID: 9, CompanyRole: domain.CompanyRoleAdmin},
	)
	if strings.Contains(adminSQL, "FROM project_members") {
		t.Fatalf("company admin update must skip the project_members gap lock\n%s", adminSQL)
	}
	assertSQLOrdered(t, adminSQL, "START TRANSACTION", "FROM project_versions", "SET @version_date_permission_ok = (@version_date_entity_exists = 1)", "FROM date_settings")
}

func TestMySQLProjectVersionDateBuildersUseOneEntityPermissionDateLockOrder(t *testing.T) {
	setting := domain.DateSetting{
		EntityType: "project_version", EntityID: 41, FieldKey: "release_date",
		EndAt: "2099-10-02T20:30:00+08:00", Timezone: domain.ChinaTimezone, Version: 3,
	}
	actor := domain.User{ID: 8, CompanyRole: domain.CompanyRoleMember}
	datedSQL := buildUpdateVersionWithDateSettingSQL(1, 41,
		"UPDATE project_versions SET name = 'v-next'", setting, actor)
	genericSQL, err := buildDateSettingUpsertSQL(setting, 3, actor)
	if err != nil {
		t.Fatal(err)
	}
	for name, sql := range map[string]string{"dated update": datedSQL, "generic date": genericSQL} {
		assertSQLOrdered(t, sql,
			"FROM project_versions",
			"FROM project_members",
			"FROM date_settings",
		)
		if strings.Index(sql, "FROM project_members") < strings.Index(sql, "FROM project_versions") {
			t.Fatalf("%s reverses the canonical version -> permission lock order\n%s", name, sql)
		}
	}
	adminSQL := buildUpdateVersionWithDateSettingSQL(1, 41,
		"UPDATE project_versions SET name = 'v-admin'", setting,
		domain.User{ID: 9, CompanyRole: domain.CompanyRoleAdmin})
	if strings.Contains(adminSQL, "FROM project_members") {
		t.Fatalf("company admin must keep skipping the member lock\n%s", adminSQL)
	}
	assertSQLOrdered(t, adminSQL, "FROM project_versions", "SET @version_date_permission_ok = (@version_date_entity_exists = 1)", "FROM date_settings")
}

func TestMySQLDatedVersionMutationsReturnTransactionProjectionWithoutPostCommitLookup(t *testing.T) {
	raw, err := os.ReadFile("mysql_cli.go")
	if err != nil {
		t.Fatal(err)
	}
	source := string(raw)
	for _, signature := range []string{
		"func (store *MySQLCLIStore) CreateVersion(",
		"func (store *MySQLCLIStore) UpdateVersion(",
	} {
		start := strings.Index(source, signature)
		if start < 0 {
			t.Fatalf("missing %s", signature)
		}
		body := source[start:]
		if end := strings.Index(body, "\nfunc "); end >= 0 {
			body = body[:end]
		}
		datedStart := strings.Index(body, "if hasSetting {")
		if datedStart < 0 {
			t.Fatalf("%s missing dated branch", signature)
		}
		datedBody := body[datedStart:]
		if end := strings.Index(datedBody, "\n\t} else"); end >= 0 {
			datedBody = datedBody[:end]
		}
		if !strings.Contains(datedBody, "versionFromRow(rows[0])") {
			t.Errorf("%s must map the transaction result directly", signature)
		}
		if strings.Contains(datedBody, "store.versionByID(") || strings.Contains(datedBody, "store.ListVersions(") {
			t.Errorf("%s must not query the version after COMMIT", signature)
		}
	}
}

func TestMySQLDateSettingProjectionAndMapping(t *testing.T) {
	if strings.Contains(strings.ToUpper(dateSettingSelectColumns), "SELECT *") || strings.Contains(dateSettingSelectColumns, "*") {
		t.Fatalf("dateSettingSelectColumns = %q, must be an explicit projection", dateSettingSelectColumns)
	}
	for _, column := range []string{"id", "entity_type", "entity_id", "field_key", "start_at", "end_at", "remind_at", "set_by", "timezone", "version", "created_at", "updated_at"} {
		if !projectionHasColumn(dateSettingSelectColumns, column) {
			t.Errorf("dateSettingSelectColumns missing %q", column)
		}
	}

	setting := dateSettingFromRow(map[string]string{
		"id": "31", "entity_type": "task", "entity_id": "9", "field_key": "due_date",
		"start_at": "2026-08-12 09:15:00", "end_at": "", "remind_at": "2026-08-12 08:00:00",
		"set_by": "7", "timezone": domain.ChinaTimezone, "version": "3",
		"created_at": "2026-08-11 18:30:00", "updated_at": "2026-08-12 09:16:00",
	})
	if setting.StartAt != "2026-08-12T09:15:00+08:00" || setting.EndAt != "" || setting.RemindAt != "2026-08-12T08:00:00+08:00" {
		t.Fatalf("mapped date values = (%q, %q, %q), want normalized +08 and nullable empty", setting.StartAt, setting.EndAt, setting.RemindAt)
	}
	if setting.ID != 31 || setting.EntityID != 9 || setting.SetBy != 7 || setting.Version != 3 {
		t.Fatalf("mapped identity/version = %+v", setting)
	}
	china, err := time.LoadLocation(domain.ChinaTimezone)
	if err != nil {
		t.Fatal(err)
	}
	if !setting.CreatedAt.Equal(time.Date(2026, 8, 11, 18, 30, 0, 0, china)) || !setting.UpdatedAt.Equal(time.Date(2026, 8, 12, 9, 16, 0, 0, china)) {
		t.Fatalf("mapped audit times = (%v, %v), want China local instants", setting.CreatedAt, setting.UpdatedAt)
	}
}

func TestMySQLDateSettingTimeTextMapsLegacyDateAtChinaMidnight(t *testing.T) {
	if got := dateSettingTimeText("2099-10-04"); got != "2099-10-04T00:00:00+08:00" {
		t.Fatalf("dateSettingTimeText(date) = %q", got)
	}
}

func TestMySQLDateSettingTransactionCreatesAndSynchronizesTask(t *testing.T) {
	normalized := domain.DateSetting{
		EntityType: "task", EntityID: 42, FieldKey: "due_date",
		EndAt: "2026-08-29T18:00:00+08:00", RemindAt: "2026-08-29T17:00:00+08:00",
		Timezone: domain.ChinaTimezone,
	}
	sql, err := buildDateSettingUpsertSQL(normalized, 0, domain.User{ID: 8})
	if err != nil {
		t.Fatal(err)
	}
	assertSQLOrdered(t, sql,
		"START TRANSACTION",
		"FROM tasks WHERE id = 42 AND deleted_at IS NULL FOR UPDATE",
		"FROM date_settings WHERE entity_type = 'task' AND entity_id = 42 AND field_key = 'due_date' FOR UPDATE",
		"INSERT INTO date_settings",
		"UPDATE tasks SET due_date = '2026-08-29', updated_by = 8",
		"COMMIT",
	)
	for _, fragment := range []string{
		"SET @date_expected_version = 0",
		"SET @date_version_ok = ((@date_setting_exists = 0 AND @date_expected_version = 0) OR (@date_setting_exists = 1 AND @date_setting_version = @date_expected_version))",
		"WHERE @date_mutation_ok = 1",
		"Asia/Shanghai",
		"AS version_ok",
		"AS range_ok",
	} {
		if !strings.Contains(sql, fragment) {
			t.Errorf("transaction SQL missing %q\n%s", fragment, sql)
		}
	}
}

func TestMySQLDateSettingTransactionReadsResultBeforeCommit(t *testing.T) {
	setting := domain.DateSetting{EntityType: "task", EntityID: 42, FieldKey: "due_date", EndAt: "2026-08-29T18:00:00+08:00", Timezone: domain.ChinaTimezone}
	sql, err := buildDateSettingUpsertSQL(setting, 0, domain.User{ID: 8})
	if err != nil {
		t.Fatal(err)
	}
	resultRead := strings.LastIndex(sql, "SELECT ds.id")
	commit := strings.Index(sql, "COMMIT")
	if resultRead < 0 || commit < 0 || resultRead > commit {
		t.Fatalf("result SELECT must execute while locks are held, before COMMIT\n%s", sql)
	}
}

func TestMySQLDateSettingUpsertResultUnionHasMatchingProjectionWidths(t *testing.T) {
	setting := domain.DateSetting{EntityType: "task", EntityID: 42, FieldKey: "due_date", EndAt: "2026-08-14T00:00:00+08:00", Timezone: domain.ChinaTimezone}
	sql, err := buildDateSettingUpsertSQL(setting, 1, domain.User{ID: 8})
	if err != nil {
		t.Fatal(err)
	}

	resultStart := strings.LastIndex(sql, "SELECT ds.")
	if resultStart < 0 {
		t.Fatalf("missing date-setting result projection\n%s", sql)
	}
	resultSQL := sql[resultStart:]
	arms := strings.Split(resultSQL, " UNION ALL ")
	if len(arms) != 2 {
		t.Fatalf("result query has %d UNION arms, want 2\n%s", len(arms), resultSQL)
	}
	firstEnd := strings.Index(arms[0], " FROM date_settings ds")
	secondEnd := strings.Index(arms[1], " WHERE @date_mutation_ok = 0")
	if firstEnd < 0 || secondEnd < 0 {
		t.Fatalf("could not isolate result projections\n%s", resultSQL)
	}
	projectionWidth := func(projection string) int {
		return len(strings.Split(strings.TrimSpace(strings.TrimPrefix(projection, "SELECT ")), ","))
	}
	firstWidth := projectionWidth(arms[0][:firstEnd])
	secondWidth := projectionWidth(arms[1][:secondEnd])
	if firstWidth != secondWidth {
		t.Fatalf("date-setting result UNION projection widths = %d and %d, want equal\n%s", firstWidth, secondWidth, resultSQL)
	}
}

func TestMySQLDateSettingTransactionUpdatesWithOptimisticVersion(t *testing.T) {
	normalized := domain.DateSetting{EntityType: "task", EntityID: 42, FieldKey: "start_date", StartAt: "2026-08-12T09:30:00+08:00", Timezone: domain.ChinaTimezone}
	sql, err := buildDateSettingUpsertSQL(normalized, 4, domain.User{ID: 8})
	if err != nil {
		t.Fatal(err)
	}
	for _, fragment := range []string{
		"SET @date_expected_version = 4",
		"version = version + 1",
		"AND version = @date_expected_version",
		"UPDATE tasks SET start_date = '2026-08-12', updated_by = 8",
	} {
		if !strings.Contains(sql, fragment) {
			t.Errorf("update SQL missing %q\n%s", fragment, sql)
		}
	}
	if strings.Index(sql, "UPDATE date_settings") > strings.Index(sql, "UPDATE tasks SET start_date") {
		t.Fatal("date_settings mutation must precede its legacy synchronization")
	}
}

func TestMySQLDateSettingTransactionClearsAndMapsLegacyEntities(t *testing.T) {
	tests := []struct {
		name      string
		setting   domain.DateSetting
		legacySQL string
	}{
		{"clear task due", domain.DateSetting{EntityType: "task", EntityID: 2, FieldKey: "due_date", Timezone: domain.ChinaTimezone}, "UPDATE tasks SET due_date = NULL"},
		{"version release", domain.DateSetting{EntityType: "project_version", EntityID: 3, FieldKey: "release_date", EndAt: "2026-09-01T00:00:00+08:00", Timezone: domain.ChinaTimezone}, "UPDATE project_versions SET release_date = '2026-09-01'"},
		{"worklog date", domain.DateSetting{EntityType: "worklog", EntityID: 4, FieldKey: "work_date", StartAt: "2026-09-02T08:00:00+08:00", EndAt: "2026-09-02T18:00:00+08:00", Timezone: domain.ChinaTimezone}, "UPDATE task_work_logs SET work_date = COALESCE('2026-09-02', work_date)"},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			sql, err := buildDateSettingUpsertSQL(test.setting, 1, domain.User{ID: 11})
			if err != nil {
				t.Fatal(err)
			}
			if !strings.Contains(sql, test.legacySQL) {
				t.Fatalf("SQL missing %q\n%s", test.legacySQL, sql)
			}
		})
	}
}

func TestMySQLDateSettingClearWorklogPreservesRequiredLegacyDate(t *testing.T) {
	setting := domain.DateSetting{EntityType: "worklog", EntityID: 4, FieldKey: "work_date", Timezone: domain.ChinaTimezone}
	sql, err := buildDateSettingUpsertSQL(setting, 1, domain.User{ID: 11})
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(sql, "UPDATE task_work_logs SET work_date = NULL") {
		t.Fatalf("worklog clear must not set the legacy DATE NOT NULL column to NULL\n%s", sql)
	}
	if !strings.Contains(sql, "UPDATE task_work_logs SET work_date = COALESCE(NULL, work_date)") {
		t.Fatalf("worklog clear must preserve the required legacy date\n%s", sql)
	}
}

func TestMySQLDateSettingRejectsInvalidKeysAndCrossDayWorklog(t *testing.T) {
	invalid := []domain.DateSetting{
		{EntityType: "unknown", EntityID: 1, FieldKey: "due_date", Timezone: domain.ChinaTimezone},
		{EntityType: "task", EntityID: 1, FieldKey: "release_date", Timezone: domain.ChinaTimezone},
		{EntityType: "worklog", EntityID: 1, FieldKey: "work_date", StartAt: "2026-08-12T08:00:00+08:00", EndAt: "2026-08-13T08:00:00+08:00", Timezone: domain.ChinaTimezone},
	}
	for _, setting := range invalid {
		_, err := buildDateSettingUpsertSQL(setting, 0, domain.User{ID: 1})
		if !errors.Is(err, domain.ErrInvalidDateSetting) && !errors.Is(err, domain.ErrDateRange) {
			t.Errorf("buildDateSettingUpsertSQL(%+v) error = %v, want invalid/range", setting, err)
		}
	}
}

func TestMySQLDateSettingPermissionRules(t *testing.T) {
	store := &MySQLCLIStore{}
	admin := domain.User{ID: 1, CompanyRole: domain.CompanyRoleAdmin}
	if store.canEditDateSettingEntity(admin, 9, mysqlDateSettingEntity{task: domain.Task{ID: 2, ProjectID: 9}}) {
		t.Fatal("task editing must fail closed when current account permissions cannot be loaded")
	}
	if !store.canEditDateSettingEntity(admin, 9, mysqlDateSettingEntity{version: domain.ProjectVersion{ID: 3, ProjectID: 9}}) {
		t.Fatal("company admin must be able to edit a project version date")
	}
	if !store.canEditDateSettingEntity(admin, 9, mysqlDateSettingEntity{worklog: domain.TaskWorkLog{ID: 4, ProjectID: 9, UserID: 8}}) {
		t.Fatal("company admin must be able to edit a worklog date")
	}
	if store.canEditDateSettingEntity(domain.User{ID: 8}, 9, mysqlDateSettingEntity{}) {
		t.Fatal("unknown date-setting entity must not be editable")
	}
}

func TestMySQLDateSettingTransactionRechecksPermissionUnderLock(t *testing.T) {
	tests := []struct {
		name    string
		setting domain.DateSetting
		want    []string
	}{
		{"task", domain.DateSetting{EntityType: "task", EntityID: 2, FieldKey: "due_date", EndAt: "2026-08-29T18:00:00+08:00", Timezone: domain.ChinaTimezone}, []string{"assignee_id, created_by, start_date, due_date INTO @date_project_id, @date_entity_user_id", "FOR UPDATE", "JOIN project_members am", "am.project_id=@date_project_id", "au.id=8", "am.role IS NOT NULL", "policy:deadline", "am.role='owner' OR @date_entity_creator_id=au.id OR @date_entity_user_id=au.id", "LOCK IN SHARE MODE"}},
		{"version", domain.DateSetting{EntityType: "project_version", EntityID: 3, FieldKey: "release_date", EndAt: "2026-09-01T00:00:00+08:00", Timezone: domain.ChinaTimezone}, []string{"FROM project_members", "FOR UPDATE", "@date_role = 'owner'"}},
		{"worklog", domain.DateSetting{EntityType: "worklog", EntityID: 4, FieldKey: "work_date", StartAt: "2026-09-02T08:00:00+08:00", Timezone: domain.ChinaTimezone}, []string{"user_id INTO @date_project_id, @date_entity_user_id", "FROM project_members", "FOR UPDATE", "@date_entity_user_id = 8", "@date_role IS NOT NULL"}},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			sql, err := buildDateSettingUpsertSQL(test.setting, 1, domain.User{ID: 8})
			if err != nil {
				t.Fatal(err)
			}
			for _, fragment := range append(test.want, "@date_permission_ok", "@date_permission_ok = 1", "AS permission_ok") {
				if !strings.Contains(sql, fragment) {
					t.Errorf("transaction SQL missing %q\n%s", fragment, sql)
				}
			}
		})
	}
}

func TestMySQLDateSettingTaskRangeAllowsIndependentEndpoints(t *testing.T) {
	tests := []struct {
		field string
		want  []string
	}{
		{"start_date", []string{"field_key = 'due_date'", "end_at INTO @date_sibling_time", "SET @date_range_ok = 1", "'2026-08-12 18:00:00'"}},
		{"due_date", []string{"field_key = 'start_date'", "start_at INTO @date_sibling_time", "SET @date_range_ok = 1", "'2026-08-12 09:00:00'"}},
	}
	for _, test := range tests {
		setting := domain.DateSetting{EntityType: "task", EntityID: 2, FieldKey: test.field, Timezone: domain.ChinaTimezone}
		if test.field == "start_date" {
			setting.StartAt = "2026-08-12T18:00:00+08:00"
		} else {
			setting.EndAt = "2026-08-12T09:00:00+08:00"
		}
		sql, err := buildDateSettingUpsertSQL(setting, 1, domain.User{ID: 8})
		if err != nil {
			t.Fatal(err)
		}
		for _, fragment := range append(test.want, "FOR UPDATE") {
			if !strings.Contains(sql, fragment) {
				t.Errorf("%s transaction missing %q\n%s", test.field, fragment, sql)
			}
		}
	}
}

func TestMySQLDateSettingReadUsesExactBusinessKeyAndProjection(t *testing.T) {
	raw, err := os.ReadFile("mysql_cli.go")
	if err != nil {
		t.Fatal(err)
	}
	body := sourceFunctionBody(t, string(raw), "func (store *MySQLCLIStore) DateSetting(")
	for _, fragment := range []string{"SELECT %s FROM date_settings", "dateSettingSelectColumns", "entity_type = %s", "entity_id = %d", "field_key = %s", "LIMIT 1", "store.CanViewProject(actor, projectID)"} {
		if !strings.Contains(body, fragment) {
			t.Errorf("DateSetting body missing %q", fragment)
		}
	}
	if strings.Contains(body, "SELECT *") {
		t.Fatal("DateSetting must not use SELECT *")
	}
}

func TestMySQLDateSettingOrLegacyReadLocksAuthorizationSnapshot(t *testing.T) {
	for _, test := range []struct {
		entity, field string
		id            int64
		legacy        string
	}{
		{"task", "due_date", 2, "@date_legacy_due"},
		{"project_version", "release_date", 3, "@date_legacy_release"},
		{"worklog", "work_date", 4, "@date_legacy_work"},
	} {
		sql, err := buildDateSettingReadSQL(test.entity, test.id, test.field, domain.User{ID: 8})
		if err != nil {
			t.Fatal(err)
		}
		assertSQLOrdered(t, sql, "START TRANSACTION", "FROM project_members", "@date_permission_ok", "LEFT JOIN date_settings", "COMMIT")
		if strings.Count(sql, "FOR UPDATE") != 3 {
			t.Fatalf("%s read must hold entity, membership, and setting locks\n%s", test.entity, sql)
		}
		for _, fragment := range []string{"@date_permission_ok", "AS permission_ok", "AS entity_exists", test.legacy} {
			if !strings.Contains(sql, fragment) {
				t.Errorf("%s missing %q\n%s", test.entity, fragment, sql)
			}
		}
	}
}

func TestMySQLDateSettingOrLegacyAdminSkipsMembershipLock(t *testing.T) {
	adminSQL, err := buildDateSettingReadSQL("task", 2, "due_date", domain.User{ID: 1, CompanyRole: domain.CompanyRoleAdmin})
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(adminSQL, "FROM project_members") {
		t.Fatalf("admin read must not lock membership\n%s", adminSQL)
	}
	memberSQL, err := buildDateSettingReadSQL("task", 2, "due_date", domain.User{ID: 8, CompanyRole: domain.CompanyRoleMember})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(memberSQL, "FROM project_members") || strings.Count(memberSQL, "FOR UPDATE") != 3 {
		t.Fatalf("member read must lock membership\n%s", memberSQL)
	}
}

func TestMySQLDateSettingDeleteRejectsUnknownEntityType(t *testing.T) {
	store := &MySQLCLIStore{}
	if err := store.DeleteDateSettingsForEntity("unknown", 1); !errors.Is(err, domain.ErrInvalidDateSetting) {
		t.Fatalf("delete error = %v, want ErrInvalidDateSetting", err)
	}
}

func sourceFunctionBody(t *testing.T, source string, signature string) string {
	t.Helper()
	start := strings.Index(source, signature)
	if start < 0 {
		t.Fatalf("source does not define %s", signature)
	}
	body := source[start:]
	if end := strings.Index(body, "\nfunc "); end >= 0 {
		body = body[:end]
	}
	return body
}

func projectionHasColumn(projection string, want string) bool {
	for _, column := range strings.Split(projection, ",") {
		if strings.TrimSpace(column) == want {
			return true
		}
	}
	return false
}

func assertSQLOrdered(t *testing.T, sql string, fragments ...string) {
	t.Helper()
	previous := -1
	for _, fragment := range fragments {
		index := strings.Index(sql, fragment)
		if index < 0 {
			t.Fatalf("SQL missing %q\n%s", fragment, sql)
		}
		if index <= previous {
			t.Fatalf("SQL fragment %q is out of order\n%s", fragment, sql)
		}
		previous = index
	}
}

func TestMySQLCLIStoreCommandKeepsPasswordOutOfArguments(t *testing.T) {
	t.Setenv("MYSQL_PWD", "inherited-secret")
	store := &MySQLCLIStore{
		config: database.MySQLConfig{
			User:     "root",
			Password: "store-secret",
			Host:     "127.0.0.1",
			Port:     "3306",
			Database: "project_management",
		},
		mysqlPath: "mysql",
	}

	cmd := store.command("SELECT 1")
	for index, arg := range cmd.Args {
		if strings.Contains(arg, store.config.Password) {
			t.Fatalf("cmd.Args[%d] contains the database password", index)
		}
		if arg == "-p" || strings.HasPrefix(arg, "-p") {
			t.Fatalf("cmd.Args[%d] contains a password flag", index)
		}
	}
	entries := mysqlPasswordEntriesForTest(cmd.Env)
	if len(entries) != 1 {
		t.Fatalf("MYSQL_PWD entry count = %d, want exactly one", len(entries))
	}
	if entries[0] != "MYSQL_PWD=store-secret" {
		t.Fatal("MYSQL_PWD entry did not contain the store password")
	}
}

func TestMySQLCLIStoreCommandSendsLargeSQLThroughStandardInput(t *testing.T) {
	store := &MySQLCLIStore{
		config: database.MySQLConfig{
			User:     "root",
			Password: "store-secret",
			Host:     "127.0.0.1",
			Port:     "3306",
			Database: "project_management",
		},
		mysqlPath: "mysql",
	}
	largeImageData := strings.Repeat("A", 40000)
	sql := "UPDATE projects SET image_data = 'data:image/png;base64," + largeImageData + "' WHERE id = 1"

	cmd := store.command(sql)
	if cmd.Stdin == nil {
		t.Fatal("mysql command must receive SQL through standard input")
	}
	for index, arg := range cmd.Args {
		if arg == "-e" || strings.Contains(arg, largeImageData) {
			t.Fatalf("cmd.Args[%d] must not contain SQL or the -e flag", index)
		}
	}
	got, err := io.ReadAll(cmd.Stdin)
	if err != nil {
		t.Fatalf("read SQL from standard input: %v", err)
	}
	if string(got) != sql {
		t.Fatalf("standard input SQL length = %d, want %d", len(got), len(sql))
	}
}

func mysqlPasswordEntriesForTest(env []string) []string {
	entries := make([]string, 0, 1)
	for _, entry := range env {
		if strings.HasPrefix(strings.ToUpper(entry), "MYSQL_PWD=") {
			entries = append(entries, entry)
		}
	}
	return entries
}

func TestParseTSVRows(t *testing.T) {
	rows := parseTSVRows("mysql: [Warning] Using a password on the command line interface can be insecure.\nid\tname\tdeleted_at\n1\t内部项目\tNULL\n2\tA\\tB\t2026-07-02 10:00:00\n")
	if len(rows) != 2 {
		t.Fatalf("len(rows) = %d, want 2", len(rows))
	}
	if rows[0]["id"] != "1" {
		t.Fatalf("rows[0][id] = %q, want 1", rows[0]["id"])
	}
	if rows[0]["deleted_at"] != "" {
		t.Fatalf("NULL value = %q, want empty string", rows[0]["deleted_at"])
	}
	if rows[1]["name"] != "A\tB" {
		t.Fatalf("escaped tab = %q, want tab", rows[1]["name"])
	}
}

func TestTaskSelectColumnsIncludeCompletedAt(t *testing.T) {
	for _, column := range strings.Split(taskSelectColumns, ",") {
		if strings.TrimSpace(column) == "completed_at" {
			return
		}
	}
	t.Fatalf("taskSelectColumns = %q, want it to include completed_at", taskSelectColumns)
}

func TestTaskListProjectionCountsOnlyActiveTaskComments(t *testing.T) {
	for _, fragment := range []string{
		"comments.target_type = 'task'",
		"comments.target_id = tasks.id",
		"comments.deleted_at IS NULL",
		"AS comment_count",
	} {
		if !strings.Contains(taskReadColumns, fragment) {
			t.Fatalf("taskReadColumns = %q, want it to contain %q", taskReadColumns, fragment)
		}
	}
}

func TestTaskQueriesProjectCommentCountWithoutStoringItInAuditFields(t *testing.T) {
	if strings.Contains(taskSelectColumns, "comment_count") {
		t.Fatalf("taskSelectColumns = %q, want only stored task fields", taskSelectColumns)
	}
	if !strings.Contains(taskReadColumns, "comment_count") {
		t.Fatalf("taskReadColumns = %q, want read queries to include comment_count", taskReadColumns)
	}

	path := filepath.Join("mysql_cli.go")
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read %s: %v", path, err)
	}
	source := string(raw)
	functionBody := func(signature string) string {
		start := strings.Index(source, signature)
		if start < 0 {
			t.Fatalf("%s does not define %s", path, signature)
		}
		body := source[start:]
		if end := strings.Index(body, "\nfunc "); end >= 0 {
			body = body[:end]
		}
		return body
	}
	selectLine := func(functionName string, body string) string {
		start := strings.Index(body, "SELECT ")
		if start < 0 {
			t.Fatalf("%s does not contain a SELECT", functionName)
		}
		line := body[start:]
		if end := strings.Index(line, "\n"); end >= 0 {
			line = line[:end]
		}
		return line
	}

	listTasksBody := functionBody("func (store *MySQLCLIStore) ListTasks(")
	if !strings.Contains(listTasksBody, "listTasksWithQuery(projectID, store.queryRows)") {
		t.Fatal("MySQLCLIStore.ListTasks must use the batched list query")
	}
	listTasksSelect := selectLine("listTasksWithQuery", functionBody("func listProjectTasks("))
	if !strings.Contains(listTasksSelect, "SELECT %s FROM tasks") || !strings.Contains(listTasksSelect, "taskReadColumns") {
		t.Fatal("MySQLCLIStore.ListTasks SELECT must use taskReadColumns")
	}

	taskByIDBody := functionBody("func (store *MySQLCLIStore) TaskByID(")
	taskByIDSelect := selectLine("MySQLCLIStore.TaskByID", taskByIDBody)
	if !strings.Contains(taskByIDSelect, "SELECT %s FROM tasks") || !strings.Contains(taskByIDSelect, "taskReadColumns") {
		t.Fatal("MySQLCLIStore.TaskByID SELECT must use taskReadColumns")
	}
	if !strings.Contains(taskAuditResultSQL(5, "@affected"), taskReadColumns) {
		t.Fatal("task mutation response missing comment_count")
	}
}

func TestCreateTaskChecksProjectBeforeTaskListHandling(t *testing.T) {
	path := filepath.Join("mysql_cli.go")
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read %s: %v", path, err)
	}
	source := string(raw)
	start := strings.Index(source, "func (store *MySQLCLIStore) CreateTask(")
	if start < 0 {
		t.Fatalf("%s does not define MySQLCLIStore.CreateTask", path)
	}
	body := source[start:]
	if end := strings.Index(body, "\nfunc "); end >= 0 {
		body = body[:end]
	}

	projectCheckIndex := strings.Index(body, "SELECT id FROM projects WHERE id = %d AND deleted_at IS NULL")
	if projectCheckIndex < 0 {
		t.Fatalf("MySQLCLIStore.CreateTask must check the project without reading its image")
	}
	if !strings.Contains(body[projectCheckIndex:], "return domain.Task{}, ErrNotFound") {
		t.Fatalf("MySQLCLIStore.CreateTask must return ErrNotFound for a missing project")
	}
	taskListIndex := strings.Index(body, "input.TaskListID")
	if taskListIndex < 0 {
		t.Fatalf("MySQLCLIStore.CreateTask no longer handles task_list_id")
	}
	if projectCheckIndex > taskListIndex {
		t.Fatalf("MySQLCLIStore.CreateTask validates the project after task_list_id handling")
	}
}

func TestCreateTaskChecksTheAssigneesActualCompanyRole(t *testing.T) {
	path := filepath.Join("mysql_cli.go")
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read %s: %v", path, err)
	}
	source := string(raw)
	start := strings.Index(source, "func (store *MySQLCLIStore) CreateTask(")
	if start < 0 {
		t.Fatalf("%s does not define MySQLCLIStore.CreateTask", path)
	}
	body := source[start:]
	if end := strings.Index(body, "\nfunc "); end >= 0 {
		body = body[:end]
	}

	if !strings.Contains(body, "assignee, ok, err := store.AuthenticationUserByID(input.AssigneeID)") {
		t.Fatal("MySQLCLIStore.CreateTask must load the assignee's actual company role")
	}
	if !strings.Contains(body, "store.CanViewProject(assignee, input.ProjectID)") {
		t.Fatal("MySQLCLIStore.CreateTask must validate project visibility with the actual assignee")
	}
	if strings.Contains(body, "domain.User{ID: input.AssigneeID, CompanyRole: domain.CompanyRoleMember}") {
		t.Fatal("MySQLCLIStore.CreateTask must not downgrade a company admin to a regular member")
	}
}

func TestUpdateTaskChecksTheAssigneesActualCompanyRole(t *testing.T) {
	path := filepath.Join("mysql_cli.go")
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read %s: %v", path, err)
	}
	source := string(raw)
	start := strings.Index(source, "func (store *MySQLCLIStore) UpdateTask(")
	if start < 0 {
		t.Fatalf("%s does not define MySQLCLIStore.UpdateTask", path)
	}
	body := source[start:]
	if end := strings.Index(body, "\nfunc "); end >= 0 {
		body = body[:end]
	}

	if !strings.Contains(body, "assignee, ok := store.UserByID(input.AssigneeID)") {
		t.Fatal("MySQLCLIStore.UpdateTask must load the assignee's actual company role")
	}
	if !strings.Contains(body, "store.CanViewProject(assignee, task.ProjectID)") {
		t.Fatal("MySQLCLIStore.UpdateTask must validate project visibility with the actual assignee")
	}
	if strings.Contains(body, "domain.User{ID: input.AssigneeID, CompanyRole: domain.CompanyRoleMember}") {
		t.Fatal("MySQLCLIStore.UpdateTask must not downgrade a company admin to a regular member")
	}
}

func TestCreateTaskStoresOptionalDatesAsNull(t *testing.T) {
	path := filepath.Join("mysql_cli.go")
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read %s: %v", path, err)
	}
	source := string(raw)
	start := strings.Index(source, "func (store *MySQLCLIStore) CreateTask(")
	if start < 0 {
		t.Fatalf("%s does not define MySQLCLIStore.CreateTask", path)
	}
	body := source[start:]
	if end := strings.Index(body, "\nfunc "); end >= 0 {
		body = body[:end]
	}

	for _, dateValue := range []string{"startDate", "dueDate"} {
		if !strings.Contains(body, "sqlNullableString("+dateValue+")") {
			t.Fatalf("MySQLCLIStore.CreateTask must persist an empty %s as NULL", dateValue)
		}
		if strings.Contains(body, "sqlString("+dateValue+")") {
			t.Fatalf("MySQLCLIStore.CreateTask must not persist an empty %s as an invalid DATE string", dateValue)
		}
	}
}

func TestTaskFromRowMapsCompletedAt(t *testing.T) {
	task := taskFromRow(map[string]string{"completed_at": "2026-07-22 10:30:00"})
	if task.CompletedAt == nil {
		t.Fatal("CompletedAt = nil, want parsed completed_at")
	}
	if got := task.CompletedAt.Format("2006-01-02 15:04:05"); got != "2026-07-22 10:30:00" {
		t.Fatalf("CompletedAt = %q, want 2026-07-22 10:30:00", got)
	}

	withoutCompletedAt := taskFromRow(map[string]string{})
	if withoutCompletedAt.CompletedAt != nil {
		t.Fatalf("CompletedAt = %v, want nil when completed_at is absent", withoutCompletedAt.CompletedAt)
	}

	emptyCompletedAt := taskFromRow(map[string]string{"completed_at": ""})
	if emptyCompletedAt.CompletedAt != nil {
		t.Fatalf("CompletedAt = %v, want nil when completed_at is empty", emptyCompletedAt.CompletedAt)
	}
}

func TestTaskFromRowMapsCommentCount(t *testing.T) {
	task := taskFromRow(map[string]string{"comment_count": "7"})
	if task.CommentCount != 7 {
		t.Fatalf("CommentCount = %d, want 7", task.CommentCount)
	}

	withoutCommentCount := taskFromRow(map[string]string{})
	if withoutCommentCount.CommentCount != 0 {
		t.Fatalf("CommentCount = %d, want 0 when comment_count is absent", withoutCommentCount.CommentCount)
	}
}

func TestAttachmentFromRowMapsCommentID(t *testing.T) {
	attachment := attachmentFromRow(map[string]string{"comment_id": "42"})
	if attachment.CommentID != 42 {
		t.Fatalf("CommentID = %d, want 42", attachment.CommentID)
	}
}

func TestAttachmentSelectColumnsIncludeCommentID(t *testing.T) {
	if !projectionHasColumn(attachmentSelectColumns, "comment_id") {
		t.Fatalf("attachmentSelectColumns = %q, want comment_id", attachmentSelectColumns)
	}
}

func TestBuildListAttachmentsSQLExcludesCommentAttachments(t *testing.T) {
	sql := buildListAttachmentsSQL("task", 17)
	for _, fragment := range []string{attachmentSelectColumns, "target_type = 'task'", "target_id = 17", "comment_id IS NULL", "deleted_at IS NULL", "ORDER BY id"} {
		if !strings.Contains(sql, fragment) {
			t.Fatalf("list attachment SQL missing %q:\n%s", fragment, sql)
		}
	}
}

func TestBuildCommentAttachmentsSQLBatchesSafeNumericIDs(t *testing.T) {
	sql := buildCommentAttachmentsSQL([]int64{9, 3, 9})
	for _, fragment := range []string{attachmentSelectColumns, "comment_id IN (3,9)", "deleted_at IS NULL", "ORDER BY id"} {
		if !strings.Contains(sql, fragment) {
			t.Fatalf("comment attachment SQL missing %q:\n%s", fragment, sql)
		}
	}
	if strings.Contains(sql, "9,3") {
		t.Fatalf("comment IDs are not normalized: %s", sql)
	}
}

func TestAttachCommentAttachmentsGroupsAndSortsIndependentSlices(t *testing.T) {
	comments := []domain.Comment{{ID: 9}, {ID: 3}, {ID: 12}}
	rows := []map[string]string{
		{"id": "8", "comment_id": "9", "file_name": "later.txt"},
		{"id": "2", "comment_id": "3", "file_name": "other.txt"},
		{"id": "4", "comment_id": "9", "file_name": "first.txt"},
	}
	attachCommentAttachments(comments, rows)
	if got := []int64{comments[0].Attachments[0].ID, comments[0].Attachments[1].ID}; got[0] != 4 || got[1] != 8 {
		t.Fatalf("comment 9 attachment IDs = %v, want [4 8]", got)
	}
	if len(comments[1].Attachments) != 1 || comments[1].Attachments[0].ID != 2 {
		t.Fatalf("comment 3 attachments = %+v", comments[1].Attachments)
	}
	if comments[2].Attachments == nil || len(comments[2].Attachments) != 0 {
		t.Fatalf("comment without attachments = %#v, want independent empty slice", comments[2].Attachments)
	}
	comments[0].Attachments[0].FileName = "mutated.txt"
	if comments[1].Attachments[0].FileName != "other.txt" {
		t.Fatal("attachment groups share backing storage")
	}
}

func TestLoadCommentAttachmentsQueriesOnceForAllComments(t *testing.T) {
	comments := []domain.Comment{{ID: 9}, {ID: 3}}
	queryCount := 0
	var querySQL string
	err := loadCommentAttachments(comments, func(sql string) ([]map[string]string, error) {
		queryCount++
		querySQL = sql
		return []map[string]string{{"id": "4", "comment_id": "9"}, {"id": "2", "comment_id": "3"}}, nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if queryCount != 1 {
		t.Fatalf("attachment query count = %d, want 1", queryCount)
	}
	if !strings.Contains(querySQL, "comment_id IN (3,9)") {
		t.Fatalf("attachment query does not batch all comment IDs:\n%s", querySQL)
	}
	if len(comments[0].Attachments) != 1 || comments[0].Attachments[0].ID != 4 || len(comments[1].Attachments) != 1 || comments[1].Attachments[0].ID != 2 {
		t.Fatalf("hydrated comments = %+v", comments)
	}

	queryCount = 0
	if err := loadCommentAttachments(nil, func(string) ([]map[string]string, error) {
		queryCount++
		return nil, nil
	}); err != nil {
		t.Fatal(err)
	}
	if queryCount != 0 {
		t.Fatalf("empty comments queried attachments %d times", queryCount)
	}
}

func TestHydrateListedCommentsPreservesBaseCommentsWhenAttachmentQueryFails(t *testing.T) {
	comments := []domain.Comment{{ID: 9, Content: "first"}, {ID: 3, Content: "second"}}
	got := hydrateListedComments(comments, func(string) ([]map[string]string, error) {
		return nil, errors.New("attachment query failed")
	})
	if len(got) != 2 || got[0].ID != 9 || got[1].ID != 3 {
		t.Fatalf("comments = %+v, want both base comments", got)
	}
	for index, comment := range got {
		if comment.Attachments == nil || len(comment.Attachments) != 0 {
			t.Fatalf("comment[%d].Attachments = %#v, want empty slice", index, comment.Attachments)
		}
	}
}

func TestBuildCreateCommentSQLCreatesCommentAndAttachmentsAtomically(t *testing.T) {
	input := CreateCommentInput{
		ProjectID:  7,
		TargetType: "task",
		TargetID:   11,
		Content:    "Alice's note",
		Attachments: []CreateCommentAttachmentInput{
			{FileName: "one's.txt", FileSize: 12, ContentType: "text/plain", StorageKey: "comments/one's"},
			{FileName: "two.png", FileSize: 34, ContentType: "image/png", StorageKey: "comments/two"},
		},
	}
	sql, err := buildCreateCommentSQL(input, domain.User{ID: 5})
	if err != nil {
		t.Fatal(err)
	}
	if strings.Count(sql, "START TRANSACTION") != 1 || strings.Count(sql, "COMMIT") != 1 {
		t.Fatalf("create comment is not one transaction:\n%s", sql)
	}
	assertSQLOrdered(t, sql,
		"START TRANSACTION",
		"INSERT INTO comments",
		"SET @comment_id = LAST_INSERT_ID()",
		"INSERT INTO attachments",
		"COMMIT",
		"SELECT @comment_id AS id",
	)
	for _, fragment := range []string{
		"project_id, target_type, target_id, comment_id, file_name, file_size, content_type, storage_key, uploaded_by",
		"(7, 'task', 11, @comment_id, 'one\\'s.txt', 12, 'text/plain', 'comments/one\\'s', 5)",
		"(7, 'task', 11, @comment_id, 'two.png', 34, 'image/png', 'comments/two', 5)",
		"'Alice\\'s note'",
	} {
		if !strings.Contains(sql, fragment) {
			t.Fatalf("create comment SQL missing %q:\n%s", fragment, sql)
		}
	}
}

func TestBugRelatedWriteSQLLocksActiveBugAndGatesMutationInOneTransaction(t *testing.T) {
	commentSQL, err := buildCreateCommentSQL(CreateCommentInput{
		ProjectID: 7, TargetType: "bug", TargetID: 11, Content: "still active",
		Attachments: []CreateCommentAttachmentInput{{FileName: "comment.png", FileSize: 9, StorageKey: "bug/comment"}},
	}, domain.User{ID: 5})
	if err != nil {
		t.Fatal(err)
	}
	attachmentSQL := buildCreateAttachmentSQL(CreateAttachmentInput{
		ProjectID: 7, TargetType: "bug", TargetID: 11, FileName: "evidence.png", FileSize: 12, StorageKey: "bug/evidence",
	}, domain.User{ID: 5})
	createResultSQL := buildCreateTestRunResultSQL(CreateTestRunResultInput{
		TestRunID: 21, TestCaseID: 31, ExecutorID: 5, Result: domain.TestResultFailed, BugID: 11,
	}, 7)
	updateResultSQL := buildUpdateTestRunResultSQL(41, UpdateTestRunResultInput{
		Result: domain.TestResultFailed, BugID: 11,
	}, domain.TestResultFailed, 7)
	for _, testCase := range []struct {
		name       string
		sql        string
		guard      string
		mutation   string
		projection string
	}{
		{
			name:       "comment",
			sql:        commentSQL,
			guard:      "SELECT id INTO @comment_bug_id FROM bugs WHERE id = 11 AND project_id = 7 AND deleted_at IS NULL FOR UPDATE",
			mutation:   "INSERT INTO comments",
			projection: "SELECT @comment_id AS id WHERE @comment_bug_id IS NOT NULL",
		},
		{
			name:       "standalone attachment",
			sql:        attachmentSQL,
			guard:      "SELECT id INTO @attachment_bug_id FROM bugs WHERE id = 11 AND project_id = 7 AND deleted_at IS NULL FOR UPDATE",
			mutation:   "INSERT INTO attachments",
			projection: "SELECT @attachment_id AS id WHERE @attachment_bug_id IS NOT NULL",
		},
		{
			name:       "create test result link",
			sql:        createResultSQL,
			guard:      "SELECT id INTO @test_result_bug_id FROM bugs WHERE id = 11 AND project_id = 7 AND deleted_at IS NULL FOR UPDATE",
			mutation:   "INSERT INTO test_run_results",
			projection: "SELECT @test_result_id AS id WHERE @test_result_bug_id IS NOT NULL",
		},
		{
			name:       "update test result link",
			sql:        updateResultSQL,
			guard:      "SELECT id INTO @test_result_bug_id FROM bugs WHERE id = 11 AND project_id = 7 AND deleted_at IS NULL FOR UPDATE",
			mutation:   "UPDATE test_run_results",
			projection: "SELECT 41 AS id WHERE @test_result_bug_id IS NOT NULL",
		},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			for _, fragment := range []string{"START TRANSACTION", "SET @", testCase.guard, testCase.mutation, "COMMIT", testCase.projection} {
				if !strings.Contains(testCase.sql, fragment) {
					t.Fatalf("%s SQL builder missing %q:\n%s", testCase.name, fragment, testCase.sql)
				}
			}
			assertSQLOrdered(t, testCase.sql, "START TRANSACTION", testCase.guard, testCase.mutation, "COMMIT", testCase.projection)
		})
	}
	if !strings.Contains(commentSQL, "INSERT INTO attachments") || !strings.Contains(commentSQL, "WHERE @comment_bug_id IS NOT NULL") {
		t.Fatalf("bug comment attachments are not gated by the active-bug lock:\n%s", commentSQL)
	}
}

func TestBugGuardedWriteCallersMapMissingGuardRowToNotFound(t *testing.T) {
	raw, err := os.ReadFile("mysql_cli.go")
	if err != nil {
		t.Fatal(err)
	}
	for _, testCase := range []struct {
		signature string
		builder   string
	}{
		{"func (store *MySQLCLIStore) CreateAttachment(", "buildCreateAttachmentSQL"},
		{"func (store *MySQLCLIStore) CreateTestRunResult(", "buildCreateTestRunResultSQL"},
		{"func (store *MySQLCLIStore) UpdateTestRunResult(", "buildUpdateTestRunResultSQL"},
	} {
		body := sourceFunctionBody(t, string(raw), testCase.signature)
		if !strings.Contains(body, "store.execInsert(") || !strings.Contains(body, testCase.builder) {
			t.Fatalf("%s must use execInsert with %s so a zero-row guard maps to ErrNotFound:\n%s", testCase.signature, testCase.builder, body)
		}
	}

	execInsertBody := sourceFunctionBody(t, string(raw), "func (store *MySQLCLIStore) execInsert(")
	assertSQLOrdered(t, execInsertBody, "if len(rows) == 0", "return 0, ErrNotFound", "return toInt64(rows[0][\"id\"]), nil")
}

func TestCreateBugFromTestResultDoesNotClaimPartialActiveBugAtomicity(t *testing.T) {
	raw, err := os.ReadFile("mysql_cli.go")
	if err != nil {
		t.Fatal(err)
	}
	caller := sourceFunctionBody(t, string(raw), "func (store *MySQLCLIStore) CreateBugFromTestRunResult(")
	for _, fragment := range []string{
		"store.execOnly(fmt.Sprintf(\"UPDATE test_run_results SET bug_id = %d WHERE id = %d\"",
		"store.execOnly(buildCopyResultAttachmentsSQL(",
	} {
		if !strings.Contains(caller, fragment) {
			t.Fatalf("CreateBugFromTestRunResult must retain its existing explicit phase %q until the whole workflow can be atomically redesigned:\n%s", fragment, caller)
		}
	}
	if strings.Contains(string(raw), "func buildLinkBugToTestRunResultSQL(") {
		t.Fatal("partial active-bug guard remains and falsely suggests the whole create-and-link workflow is atomic")
	}
}

func TestBuildCreateCommentSQLAllowsTextOrAttachmentsAndRejectsInvalidInput(t *testing.T) {
	actor := domain.User{ID: 5}
	base := CreateCommentInput{ProjectID: 7, TargetType: "task", TargetID: 11}

	textOnly := base
	textOnly.Content = "hello"
	sql, err := buildCreateCommentSQL(textOnly, actor)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(sql, "INSERT INTO attachments") {
		t.Fatalf("text-only SQL includes attachment insert:\n%s", sql)
	}

	attachmentOnly := base
	attachmentOnly.Attachments = []CreateCommentAttachmentInput{{FileName: "only.pdf", FileSize: 1, StorageKey: "only-key"}}
	if _, err := buildCreateCommentSQL(attachmentOnly, actor); err != nil {
		t.Fatalf("attachment-only comment rejected: %v", err)
	}

	cases := map[string]CreateCommentInput{
		"no content or attachments": base,
		"missing project":           {TargetType: "task", TargetID: 11, Content: "x"},
		"invalid target":            {ProjectID: 7, TargetType: "project", TargetID: 11, Content: "x"},
		"blank filename":            {ProjectID: 7, TargetType: "task", TargetID: 11, Attachments: []CreateCommentAttachmentInput{{FileSize: 1, StorageKey: "key"}}},
		"invalid size":              {ProjectID: 7, TargetType: "task", TargetID: 11, Attachments: []CreateCommentAttachmentInput{{FileName: "a", StorageKey: "key"}}},
		"blank storage key":         {ProjectID: 7, TargetType: "task", TargetID: 11, Attachments: []CreateCommentAttachmentInput{{FileName: "a", FileSize: 1}}},
	}
	for name, input := range cases {
		t.Run(name, func(t *testing.T) {
			if _, err := buildCreateCommentSQL(input, actor); err == nil {
				t.Fatal("buildCreateCommentSQL() error = nil")
			}
		})
	}
}

func TestCreateCommentWorkflowOrdersValidationTransactionSideEffectsAndHydration(t *testing.T) {
	validInput := CreateCommentInput{
		ProjectID: 7, TargetType: "bug", TargetID: 11, Content: " hello ",
		Attachments: []CreateCommentAttachmentInput{{FileName: "one.txt", FileSize: 12, StorageKey: "one"}},
	}
	actor := domain.User{ID: 5}
	txnFailure := errors.New("transaction failed")
	hydrationFailure := errors.New("hydration failed after commit")

	for _, testCase := range []struct {
		name             string
		input            CreateCommentInput
		targetExists     bool
		transactionError error
		hydrationError   error
		guardedOut       bool
		wantError        error
		wantTarget       int
		wantTransaction  int
		wantActivity     int
		wantMentions     int
		wantHydration    int
		wantAttachments  int
	}{
		{name: "validation precedes target lookup", input: CreateCommentInput{ProjectID: 7, TargetType: "task", TargetID: 11}, wantError: errors.New("validation")},
		{name: "missing target stops before transaction", input: validInput, targetExists: false, wantError: ErrNotFound, wantTarget: 1},
		{name: "transaction failure has no side effects", input: validInput, targetExists: true, transactionError: txnFailure, wantError: txnFailure, wantTarget: 1, wantTransaction: 1},
		{name: "bug deleted after preliminary lookup returns not found", input: validInput, targetExists: true, guardedOut: true, wantError: ErrNotFound, wantTarget: 1, wantTransaction: 1},
		{name: "success hydrates attachments", input: validInput, targetExists: true, wantTarget: 1, wantTransaction: 1, wantActivity: 1, wantMentions: 1, wantHydration: 1, wantAttachments: 2},
		{name: "hydration failure returns committed fallback after side effects", input: validInput, targetExists: true, hydrationError: hydrationFailure, wantTarget: 1, wantTransaction: 1, wantActivity: 1, wantMentions: 1, wantHydration: 1, wantAttachments: 1},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			calls := struct{ target, transaction, activity, mentions, hydration int }{}
			dependencies := createCommentDependencies{
				targetExists: func(targetType string, targetID int64, projectID int64) bool {
					calls.target++
					return testCase.targetExists
				},
				queryRows: func(sql string) ([]map[string]string, error) {
					calls.transaction++
					if testCase.transactionError != nil {
						return nil, testCase.transactionError
					}
					if !strings.Contains(sql, "COMMIT;\nSELECT @comment_id AS id") {
						t.Fatalf("transaction does not commit before returning id:\n%s", sql)
					}
					if testCase.guardedOut {
						return nil, nil
					}
					return []map[string]string{{"id": "41"}}, nil
				},
				appendActivity: func(projectID int64, actorID int64, targetType string, targetID int64, action string, oldValue string, newValue string) {
					calls.activity++
					if action != "commented" || oldValue != "41" || newValue != "hello" {
						t.Fatalf("activity = action %q, old value %q, new value %q", action, oldValue, newValue)
					}
				},
				appendMentions: func(projectID int64, actorID int64, targetType string, targetID int64, content string) {
					calls.mentions++
					if content != "hello" {
						t.Fatalf("mention content = %q", content)
					}
				},
				hydrate: func(id int64) (domain.Comment, error) {
					calls.hydration++
					if id != 41 {
						t.Fatalf("hydrate id = %d, want 41", id)
					}
					if testCase.hydrationError != nil {
						return domain.Comment{}, testCase.hydrationError
					}
					return domain.Comment{ID: id, Attachments: []domain.Attachment{{ID: 1, CommentID: id}, {ID: 2, CommentID: id}}}, nil
				},
			}

			comment, err := createCommentWithDependencies(testCase.input, actor, dependencies)
			if testCase.wantError == nil && err != nil {
				t.Fatalf("createCommentWithDependencies() error = %v", err)
			}
			if testCase.wantError != nil && err == nil {
				t.Fatal("createCommentWithDependencies() error = nil")
			}
			if errors.Is(testCase.wantError, ErrNotFound) && !errors.Is(err, ErrNotFound) {
				t.Fatalf("error = %v, want ErrNotFound", err)
			}
			if testCase.wantError == txnFailure && !errors.Is(err, txnFailure) {
				t.Fatalf("error = %v, want transaction failure", err)
			}
			if testCase.wantError == hydrationFailure && !errors.Is(err, hydrationFailure) {
				t.Fatalf("error = %v, want hydration failure", err)
			}
			if calls.target != testCase.wantTarget || calls.transaction != testCase.wantTransaction || calls.activity != testCase.wantActivity || calls.mentions != testCase.wantMentions || calls.hydration != testCase.wantHydration {
				t.Fatalf("calls = %+v, want target=%d transaction=%d activity=%d mentions=%d hydration=%d", calls, testCase.wantTarget, testCase.wantTransaction, testCase.wantActivity, testCase.wantMentions, testCase.wantHydration)
			}
			if len(comment.Attachments) != testCase.wantAttachments {
				t.Fatalf("attachments = %+v, want %d", comment.Attachments, testCase.wantAttachments)
			}
			if testCase.hydrationError != nil {
				if err != nil {
					t.Fatalf("post-commit hydration error = %v, want nil", err)
				}
				if comment.ID != 41 || comment.ProjectID != 7 || comment.TargetType != "bug" || comment.TargetID != 11 || comment.AuthorID != 5 || comment.Content != "hello" {
					t.Fatalf("fallback comment = %+v", comment)
				}
				attachment := comment.Attachments[0]
				if attachment.ID != 0 || attachment.ProjectID != 7 || attachment.TargetType != "bug" || attachment.TargetID != 11 || attachment.CommentID != 41 || attachment.FileName != "one.txt" || attachment.FileSize != 12 || attachment.StorageKey != "one" || attachment.UploadedBy != 5 {
					t.Fatalf("fallback attachment = %+v", attachment)
				}
			}
		})
	}
}

func TestListProjectCommentsUsesOneCommentQueryAndOneAttachmentQuery(t *testing.T) {
	raw, err := os.ReadFile("mysql_cli.go")
	if err != nil {
		t.Fatal(err)
	}
	body := sourceFunctionBody(t, string(raw), "func (store *MySQLCLIStore) ListProjectComments(")
	if strings.Count(body, "store.queryRows(") != 1 {
		t.Fatalf("ListProjectComments must issue one comments query before batch hydration:\n%s", body)
	}
	for _, fragment := range []string{"WHERE project_id = %d", "target_type = %s", "hydrateListedComments(comments, store.queryRows)"} {
		if !strings.Contains(body, fragment) {
			t.Fatalf("ListProjectComments missing %q:\n%s", fragment, body)
		}
	}
}

func TestMySQLCreateCommentUsesTestedWorkflow(t *testing.T) {
	raw, err := os.ReadFile("mysql_cli.go")
	if err != nil {
		t.Fatal(err)
	}
	body := sourceFunctionBody(t, string(raw), "func (store *MySQLCLIStore) CreateComment(")
	if !strings.Contains(body, "return createCommentWithDependencies(input, actor, createCommentDependencies{") {
		t.Fatalf("CreateComment does not use tested workflow:\n%s", body)
	}
}

func TestBuildDeleteTaskAttachmentSQLUsesGuardedTransactionAndEscapesFileName(t *testing.T) {
	attachment := domain.Attachment{
		ID:         31,
		ProjectID:  7,
		TargetType: "task",
		TargetID:   19,
		FileName:   "report's final.pdf",
	}
	actor := domain.User{ID: 5}

	sql := buildDeleteTaskAttachmentSQL(attachment, actor)
	assertSQLOrdered(t, sql,
		"START TRANSACTION",
		"UPDATE attachments AS a SET deleted_at = NOW() WHERE a.id = 31 AND a.deleted_at IS NULL",
		"SET @attachment_deleted = ROW_COUNT()",
		"INSERT INTO activity_logs (project_id, actor_id, target_type, target_id, action, old_value, new_value)",
		"SELECT 7, 5, 'task', 19, 'attachment_deleted', '', 'report\\'s final.pdf' WHERE @attachment_deleted = 1",
		"COMMIT",
		"SELECT @attachment_deleted AS deleted",
	)
	if strings.Count(sql, "UPDATE attachments AS a SET deleted_at = NOW()") != 1 {
		t.Fatalf("delete transaction must issue one guarded update:\n%s", sql)
	}
}

func TestDeleteAttachmentWorkflowAcceptsStandaloneBugAttachment(t *testing.T) {
	attachment := domain.Attachment{ID: 32, ProjectID: 7, TargetType: "bug", TargetID: 20, FileName: "evidence.png", UploadedBy: 4}
	mutationSQL := ""
	got, err := deleteTaskAttachmentWithDependencies(attachment.ID, domain.User{ID: 4}, deleteTaskAttachmentDependencies{
		attachmentByID:   func(int64) (domain.Attachment, bool, error) { return attachment, true, nil },
		canManageProject: func(domain.User, int64) bool { return false },
		queryRows: func(sql string) ([]map[string]string, error) {
			mutationSQL = sql
			return []map[string]string{{"deleted": "1"}}, nil
		},
	})
	if err != nil || got != attachment {
		t.Fatalf("delete bug attachment = (%+v, %v), want (%+v, nil)", got, err, attachment)
	}
	if !strings.Contains(mutationSQL, "SELECT 7, 4, 'bug', 20, 'attachment_deleted'") {
		t.Fatalf("bug deletion activity has wrong target:\n%s", mutationSQL)
	}
}

func TestBuildDeleteTaskAttachmentSQLGuardsPermissionInUpdate(t *testing.T) {
	attachment := domain.Attachment{ID: 31, ProjectID: 7, TargetID: 19, FileName: "report.pdf"}
	for _, testCase := range []struct {
		name  string
		actor domain.User
		want  string
	}{
		{name: "uploader", actor: domain.User{ID: 4}, want: "(a.uploaded_by = 4 OR EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = a.project_id AND pm.user_id = 4 AND pm.role = 'owner'"},
		{name: "member", actor: domain.User{ID: 5, CompanyRole: domain.CompanyRoleMember}, want: "(a.uploaded_by = 5 OR EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = a.project_id AND pm.user_id = 5 AND pm.role = 'owner'"},
		{name: "owner", actor: domain.User{ID: 6}, want: "(a.uploaded_by = 6 OR EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = a.project_id AND pm.user_id = 6 AND pm.role = 'owner'"},
		{name: "company admin", actor: domain.User{ID: 9, CompanyRole: domain.CompanyRoleAdmin}, want: "(a.uploaded_by = 9 OR 1 = 1)"},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			sql := buildDeleteTaskAttachmentSQL(attachment, testCase.actor)
			if !strings.Contains(sql, testCase.want) {
				t.Fatalf("delete update missing atomic permission guard %q:\n%s", testCase.want, sql)
			}
			if strings.Contains(sql, "pm.project_id = 7") {
				t.Fatalf("permission guard must bind membership to attachment project row:\n%s", sql)
			}
		})
	}
}

func TestDeleteTaskAttachmentWithDependenciesWorkflow(t *testing.T) {
	attachment := domain.Attachment{ID: 31, ProjectID: 7, TargetType: "task", TargetID: 19, FileName: "report.pdf", UploadedBy: 4}
	actor := domain.User{ID: 5}
	queryFailure := errors.New("delete transaction failed")

	for _, testCase := range []struct {
		name             string
		found            bool
		attachment       domain.Attachment
		actor            domain.User
		canManage        bool
		lookupError      error
		queryError       error
		deleted          string
		wantError        error
		wantManagerCalls int
		wantMutation     int
		wantAttachment   bool
	}{
		{name: "missing attachment", found: false, wantError: ErrNotFound},
		{name: "lookup error is returned unchanged", lookupError: queryFailure, wantError: queryFailure},
		{name: "unsupported attachment target", found: true, attachment: domain.Attachment{ID: 31, TargetType: "test_case"}, wantError: ErrNotFound},
		{name: "comment attachment", found: true, attachment: domain.Attachment{ID: 31, TargetType: "task", CommentID: 12}, wantError: ErrNotFound},
		{name: "unauthorized user sends no mutation", found: true, attachment: attachment, actor: actor, wantError: ErrUnauthorized, wantManagerCalls: 1},
		{name: "uploader deletes attachment", found: true, attachment: attachment, actor: domain.User{ID: 4}, deleted: "1", wantMutation: 1, wantAttachment: true},
		{name: "project owner deletes attachment", found: true, attachment: attachment, actor: actor, canManage: true, deleted: "1", wantManagerCalls: 1, wantMutation: 1, wantAttachment: true},
		{name: "company admin deletes attachment", found: true, attachment: attachment, actor: domain.User{ID: 9, CompanyRole: domain.CompanyRoleAdmin}, canManage: true, deleted: "1", wantManagerCalls: 1, wantMutation: 1, wantAttachment: true},
		{name: "query failure is returned unchanged", found: true, attachment: attachment, actor: domain.User{ID: 4}, queryError: queryFailure, wantMutation: 1, wantError: queryFailure},
		{name: "guarded update lost race", found: true, attachment: attachment, actor: domain.User{ID: 4}, deleted: "0", wantMutation: 1, wantError: ErrNotFound},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			calls := struct{ lookup, manager, mutation int }{}
			dependencies := deleteTaskAttachmentDependencies{
				attachmentByID: func(id int64) (domain.Attachment, bool, error) {
					calls.lookup++
					if id != 31 {
						t.Fatalf("attachment id = %d, want 31", id)
					}
					if testCase.lookupError != nil {
						return domain.Attachment{}, false, testCase.lookupError
					}
					return testCase.attachment, testCase.found, nil
				},
				canManageProject: func(gotActor domain.User, projectID int64) bool {
					calls.manager++
					if gotActor != testCase.actor || projectID != testCase.attachment.ProjectID {
						t.Fatalf("permission check = actor %+v, project %d", gotActor, projectID)
					}
					return testCase.canManage
				},
				queryRows: func(sql string) ([]map[string]string, error) {
					calls.mutation++
					if !strings.Contains(sql, "START TRANSACTION") || !strings.Contains(sql, "attachment_deleted") {
						t.Fatalf("mutation query is not attachment delete transaction:\n%s", sql)
					}
					if testCase.queryError != nil {
						return nil, testCase.queryError
					}
					return []map[string]string{{"deleted": testCase.deleted}}, nil
				},
			}

			got, err := deleteTaskAttachmentWithDependencies(31, testCase.actor, dependencies)
			if !errors.Is(err, testCase.wantError) || (testCase.wantError == queryFailure && err != queryFailure) {
				t.Fatalf("deleteTaskAttachmentWithDependencies() error = %v, want %v", err, testCase.wantError)
			}
			if calls.lookup != 1 || calls.manager != testCase.wantManagerCalls || calls.mutation != testCase.wantMutation {
				t.Fatalf("calls = %+v, want lookup=1 manager=%d mutation=%d", calls, testCase.wantManagerCalls, testCase.wantMutation)
			}
			if testCase.wantAttachment && got != attachment {
				t.Fatalf("attachment = %+v, want %+v", got, attachment)
			}
			if !testCase.wantAttachment && got != (domain.Attachment{}) {
				t.Fatalf("attachment = %+v, want zero", got)
			}
		})
	}
}

func TestMySQLDeleteAttachmentUsesTestedWorkflow(t *testing.T) {
	raw, err := os.ReadFile("mysql_cli.go")
	if err != nil {
		t.Fatal(err)
	}
	body := sourceFunctionBody(t, string(raw), "func (store *MySQLCLIStore) DeleteAttachment(")
	if !strings.Contains(body, "return deleteTaskAttachmentWithDependencies(id, actor, deleteTaskAttachmentDependencies{") {
		t.Fatalf("DeleteAttachment does not use tested workflow:\n%s", body)
	}
}

func TestBuildCopyResultAttachmentsSQLExcludesCommentAttachments(t *testing.T) {
	sql := buildCopyResultAttachmentsSQL(13, 21)
	for _, fragment := range []string{
		"INSERT INTO attachments",
		"comment_id",
		"SELECT project_id, 'bug', 13, NULL",
		"target_type = 'test_run_result'",
		"target_id = 21",
		"comment_id IS NULL",
		"deleted_at IS NULL",
	} {
		if !strings.Contains(sql, fragment) {
			t.Fatalf("copy attachment SQL missing %q:\n%s", fragment, sql)
		}
	}
}

func TestSQLValueEscapesQuotesAndNull(t *testing.T) {
	if got := sqlString("Alice's task"); got != "'Alice\\'s task'" {
		t.Fatalf("sqlString() = %q", got)
	}
	if got := sqlNullableInt(0); got != "NULL" {
		t.Fatalf("sqlNullableInt(0) = %q, want NULL", got)
	}
	if got := sqlNullableInt(42); got != "42" {
		t.Fatalf("sqlNullableInt(42) = %q, want 42", got)
	}
}

func TestSoftDeleteProjectSQL(t *testing.T) {
	sql := softDeleteProjectSQL(42)
	if !strings.Contains(sql, "UPDATE projects SET deleted_at = NOW()") ||
		!strings.Contains(sql, "id = 42") ||
		!strings.Contains(sql, "deleted_at IS NULL") {
		t.Fatalf("softDeleteProjectSQL() = %q", sql)
	}
}

func TestSoftDeleteTaskSQLReportsAffectedRows(t *testing.T) {
	sql := softDeleteTaskSQL(42, 7)
	if !strings.Contains(sql, "UPDATE tasks SET deleted_at = NOW(), updated_by = 7, updated_at = NOW()") ||
		!strings.Contains(sql, "id = 42 AND deleted_at IS NULL") ||
		!strings.Contains(sql, "; SELECT ROW_COUNT() AS affected") {
		t.Fatalf("softDeleteTaskSQL() = %q", sql)
	}

	for _, testCase := range []struct {
		name string
		rows []map[string]string
		want int64
	}{
		{name: "one affected row", rows: []map[string]string{{"affected": "1"}}, want: 1},
		{name: "zero affected rows", rows: []map[string]string{{"affected": "0"}}, want: 0},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			got, err := taskDeleteAffectedRows(testCase.rows)
			if err != nil {
				t.Fatalf("taskDeleteAffectedRows() error = %v", err)
			}
			if got != testCase.want {
				t.Fatalf("taskDeleteAffectedRows() = %d, want %d", got, testCase.want)
			}
		})
	}
}

func TestMySQLBugDeleteHasNoUnusedStandaloneSQLBuilder(t *testing.T) {
	raw, err := os.ReadFile("mysql_cli.go")
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(raw), "func softDeleteBugSQL(") {
		t.Fatal("softDeleteBugSQL is not called by DeleteBug and must not remain as a test-only production path")
	}
}

func TestBuildDeleteBugSQLLocksSnapshotAndCurrentPermissionBeforeDeleting(t *testing.T) {
	memberSQL := buildDeleteBugSQL(42, domain.User{ID: 7, CompanyRole: domain.CompanyRoleMember})
	for _, fragment := range []string{
		"START TRANSACTION",
		"SELECT id, project_id, assignee_id, title, updated_by, updated_at INTO @delete_bug_id",
		"FROM bugs WHERE id = 42 AND deleted_at IS NULL FOR UPDATE",
		"SELECT role INTO @delete_bug_member_role FROM project_members WHERE project_id = @delete_bug_project_id AND user_id = 7 AND @delete_bug_entity_exists = 1 FOR UPDATE",
		"SET @delete_bug_permission_ok = IF(@delete_bug_entity_exists = 1 AND (COALESCE(@delete_bug_assignee_id = 7, 0) = 1 OR @delete_bug_member_role = 'owner'), 1, 0)",
		"UPDATE bugs SET deleted_at = NOW(), updated_by = 7, updated_at = NOW() WHERE id = @delete_bug_id AND @delete_bug_permission_ok = 1",
		"INSERT INTO activity_logs",
		"@delete_bug_title",
		"@delete_bug_updated_by AS updated_by",
		"@delete_bug_updated_at AS updated_at",
		"AS entity_exists",
		"AS permission_ok",
		"AS affected",
		"COMMIT",
	} {
		if !strings.Contains(memberSQL, fragment) {
			t.Fatalf("delete bug transaction builder missing %q:\n%s", fragment, memberSQL)
		}
	}
	assertSQLOrdered(t, memberSQL, "START TRANSACTION", "FROM bugs", "FROM project_members", "SET @delete_bug_permission_ok", "UPDATE bugs", "INSERT INTO activity_logs", "AS entity_exists", "COMMIT")

	adminSQL := buildDeleteBugSQL(42, domain.User{ID: 1, CompanyRole: domain.CompanyRoleAdmin})
	if strings.Contains(adminSQL, "FROM project_members") {
		t.Fatalf("company admin delete unnecessarily locks project membership:\n%s", adminSQL)
	}
	if !strings.Contains(adminSQL, "SET @delete_bug_permission_ok = @delete_bug_entity_exists") {
		t.Fatalf("company admin permission does not depend on the locked bug snapshot:\n%s", adminSQL)
	}
}

func TestDeleteBugWithQueryMapsLockedPermissionAndReturnsCurrentSnapshot(t *testing.T) {
	queryFailure := errors.New("delete query failed")
	for _, testCase := range []struct {
		name      string
		rows      []map[string]string
		queryErr  error
		wantErr   error
		wantBugID int64
		wantTitle string
	}{
		{name: "missing or already deleted", rows: []map[string]string{{"entity_exists": "0", "permission_ok": "0", "affected": "0"}}, wantErr: ErrNotFound},
		{name: "current permission denied", rows: []map[string]string{{"entity_exists": "1", "permission_ok": "0", "affected": "0"}}, wantErr: ErrUnauthorized},
		{name: "unexpected zero mutation", rows: []map[string]string{{"entity_exists": "1", "permission_ok": "1", "affected": "0"}}, wantErr: errors.New("affected")},
		{name: "malformed projection", rows: []map[string]string{{"entity_exists": "yes", "permission_ok": "1", "affected": "1"}}, wantErr: errors.New("invalid")},
		{name: "missing projection", wantErr: errors.New("invalid")},
		{name: "query failure", queryErr: queryFailure, wantErr: queryFailure},
		{name: "delete returns lock-time title snapshot", rows: []map[string]string{{"id": "42", "project_id": "9", "assignee_id": "7", "title": "latest title", "updated_by": "8", "platforms_json": "[]", "entity_exists": "1", "permission_ok": "1", "affected": "1"}}, wantBugID: 42, wantTitle: "latest title"},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			calls := 0
			bug, err := deleteBugWithQuery(42, domain.User{ID: 7, CompanyRole: domain.CompanyRoleMember}, func(sql string) ([]map[string]string, error) {
				calls++
				assertSQLOrdered(t, sql, "FROM bugs", "FROM project_members", "UPDATE bugs", "INSERT INTO activity_logs", "AS entity_exists", "COMMIT")
				return testCase.rows, testCase.queryErr
			})
			if testCase.wantErr == nil {
				if err != nil {
					t.Fatalf("deleteBugWithQuery() error = %v", err)
				}
			} else if testCase.wantErr == queryFailure {
				if err != queryFailure {
					t.Fatalf("deleteBugWithQuery() error = %v, want query failure", err)
				}
			} else if errors.Is(testCase.wantErr, ErrNotFound) || errors.Is(testCase.wantErr, ErrUnauthorized) {
				if !errors.Is(err, testCase.wantErr) {
					t.Fatalf("deleteBugWithQuery() error = %v, want %v", err, testCase.wantErr)
				}
			} else if err == nil {
				t.Fatalf("deleteBugWithQuery() error = nil, want %v", testCase.wantErr)
			}
			if calls != 1 {
				t.Fatalf("query calls = %d, want 1", calls)
			}
			if bug.ID != testCase.wantBugID || bug.Title != testCase.wantTitle {
				t.Fatalf("bug = %+v, want id=%d title=%q", bug, testCase.wantBugID, testCase.wantTitle)
			}
		})
	}
}

func TestMySQLDeleteBugUsesTestedLockedWorkflowWithoutPreflightSnapshot(t *testing.T) {
	raw, err := os.ReadFile("mysql_cli.go")
	if err != nil {
		t.Fatal(err)
	}
	body := sourceFunctionBody(t, string(raw), "func (store *MySQLCLIStore) DeleteBug(")
	if !strings.Contains(body, "return deleteBugWithQuery(bugID, actor, store.queryRows)") {
		t.Fatalf("DeleteBug does not use the executable locked workflow:\n%s", body)
	}
	for _, forbidden := range []string{"store.BugByID(", "store.canUpdateWorkItem(", "store.appendActivity("} {
		if strings.Contains(body, forbidden) {
			t.Fatalf("DeleteBug retains transaction-external step %q:\n%s", forbidden, body)
		}
	}

	workflow := sourceFunctionBody(t, string(raw), "func deleteBugWithQuery(")
	for _, fragment := range []string{"queryRows(buildDeleteBugSQL(", "normalizeMySQLError(err)", "parseDeleteBugResult(rows)"} {
		if !strings.Contains(workflow, fragment) {
			t.Fatalf("delete bug workflow missing %q:\n%s", fragment, workflow)
		}
	}
}

func TestMySQLBugUpdatesCaptureLockedSnapshotBeforeCommitAndSideEffects(t *testing.T) {
	updateSQL, err := buildUpdateBugSQL(42, UpdateBugInput{Title: "updated"}, domain.User{ID: 7}, "")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(updateSQL, "WHERE id = 42 AND deleted_at IS NULL") {
		t.Fatalf("buildUpdateBugSQL missing tombstone guard:\n%s", updateSQL)
	}

	raw, err := os.ReadFile("mysql_cli.go")
	if err != nil {
		t.Fatal(err)
	}
	for _, signature := range []string{
		"func (store *MySQLCLIStore) UpdateBug(",
		"func (store *MySQLCLIStore) applyBugStatus(",
		"func (store *MySQLCLIStore) UpdateBugAssignee(",
	} {
		body := sourceFunctionBody(t, string(raw), signature)
		if !strings.Contains(body, "executeAtomicBugUpdate(") {
			t.Fatalf("%s must execute the guarded mutation and capture its snapshot through the tested workflow:\n%s", signature, body)
		}
		if strings.Contains(body, "store.mustBug(") || strings.Contains(body, "store.execOnly(") {
			t.Fatalf("%s still commits the update and re-reads through a second mysql session:\n%s", signature, body)
		}
	}

	workflow := sourceFunctionBody(t, string(raw), "func executeAtomicBugUpdate(")
	for _, fragment := range []string{"queryRows(buildAtomicBugUpdateSQL(", "normalizeMySQLError(err)", "if len(rows) == 0", "return domain.Bug{}, ErrNotFound", "return bugFromRow(rows[0]), nil"} {
		if !strings.Contains(workflow, fragment) {
			t.Fatalf("atomic bug update workflow missing %q:\n%s", fragment, workflow)
		}
	}

	atomicSQL := buildAtomicBugUpdateSQL(42, updateSQL)
	for _, fragment := range []string{"START TRANSACTION", "SELECT id INTO @updated_bug_id FROM bugs WHERE id = 42 AND deleted_at IS NULL FOR UPDATE", "AND @updated_bug_id IS NOT NULL", "SELECT " + bugReadColumns + ",0 AS audit_stage FROM bugs WHERE id = @updated_bug_id AND deleted_at IS NULL", "COMMIT"} {
		if !strings.Contains(atomicSQL, fragment) {
			t.Fatalf("atomic bug update SQL builder missing %q:\n%s", fragment, atomicSQL)
		}
	}
	assertSQLOrdered(t, atomicSQL, "START TRANSACTION", "FOR UPDATE", "INTO @audit_old_id", "AND @updated_bug_id IS NOT NULL", "ORDER BY audit_stage", "COMMIT")
}

func TestExecuteAtomicBugUpdateMapsGuardOutcomeAndReturnsCapturedSnapshot(t *testing.T) {
	queryFailure := errors.New("mysql query failed")
	for _, testCase := range []struct {
		name      string
		rows      []map[string]string
		queryErr  error
		wantErr   error
		wantBugID int64
		wantTitle string
	}{
		{name: "delete won guard", wantErr: ErrNotFound},
		{name: "query failure", queryErr: queryFailure, wantErr: queryFailure},
		{name: "missing prior snapshot", rows: []map[string]string{{"id": "42"}}, wantErr: ErrInvalidState},
		{name: "update won and returns transaction snapshot", rows: []map[string]string{{"id": "42", "title": "captured", "platforms_json": "[]"}, {"id": "42", "title": "locked", "platforms_json": "[]"}}, wantBugID: 42, wantTitle: "captured"},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			calls := 0
			before := domain.Bug{ID: 42, Title: "stale"}
			bug, err := executeAtomicBugUpdate(&before, "UPDATE bugs SET title = 'captured' WHERE id = 42 AND deleted_at IS NULL", func(sql string) ([]map[string]string, error) {
				calls++
				assertSQLOrdered(t, sql, "START TRANSACTION", "FOR UPDATE", "INTO @audit_old_id", "UPDATE bugs", "ORDER BY audit_stage", "COMMIT")
				return testCase.rows, testCase.queryErr
			})
			if !errors.Is(err, testCase.wantErr) {
				t.Fatalf("executeAtomicBugUpdate() error = %v, want %v", err, testCase.wantErr)
			}
			if err == nil && before.Title != "locked" {
				t.Fatalf("incorrect pre-update audit snapshot: %+v", before)
			}
			if calls != 1 {
				t.Fatalf("query calls = %d, want 1", calls)
			}
			if bug.ID != testCase.wantBugID || bug.Title != testCase.wantTitle {
				t.Fatalf("bug = %+v, want id=%d title=%q", bug, testCase.wantBugID, testCase.wantTitle)
			}
		})
	}
}
