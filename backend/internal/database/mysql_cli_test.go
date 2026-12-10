package database

import (
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

var (
	sqlBlockCommentPattern              = regexp.MustCompile(`(?s)/\*.*?\*/`)
	sqlLineCommentPattern               = regexp.MustCompile(`(?m)(?:--|#)[^\r\n]*`)
	defaultTaskListSeedPattern          = regexp.MustCompile("(?is)\\bINSERT\\s+INTO\\s+`?task_lists`?\\b[^;]*'默认分组'")
	deleteTasksPattern                  = regexp.MustCompile("(?i)\\bDELETE\\s+FROM\\s+`?tasks`?\\b")
	updateTasksPattern                  = regexp.MustCompile("(?i)\\bUPDATE\\s+`?tasks`?\\b")
	joinTaskListsPattern                = regexp.MustCompile("(?i)\\b(?:INNER\\s+|LEFT\\s+|RIGHT\\s+)?JOIN\\s+`?task_lists`?\\b")
	setTaskListIDToZeroPattern          = regexp.MustCompile("(?i)\\bSET\\b[^;]*\\b(?:[A-Za-z_][A-Za-z0-9_]*\\.)?`?task_list_id`?\\s*=\\s*0\\b")
	defaultTaskListNameConditionPattern = regexp.MustCompile("(?i)\\bWHERE\\b[^;]*\\b(?:[A-Za-z_][A-Za-z0-9_]*\\.)?`?name`?\\s*=\\s*'默认分组'")
	deleteTaskListsPattern              = regexp.MustCompile("(?i)\\bDELETE\\s+FROM\\s+`?task_lists`?\\b")
	taskListMigrationMarkerTablePattern = regexp.MustCompile("(?i)\\bCREATE\\s+TABLE\\s+IF\\s+NOT\\s+EXISTS\\s+`?task_list_migration_markers`?\\b")
	migrationMarkerKeyPattern           = regexp.MustCompile("(?i)\\bPRIMARY\\s+KEY\\s*\\(\\s*`?migration_key`?\\s*\\)")
	cleanupMarkerPredicatePattern       = regexp.MustCompile("(?i)\\bNOT\\s+EXISTS\\s*\\(\\s*SELECT\\s+1\\s+FROM\\s+`?task_list_migration_markers`?\\s+WHERE\\s+`?migration_key`?\\s*=\\s*'([^']+)'\\s*\\)")
	migrationMarkerInsertPattern        = regexp.MustCompile("(?i)\\bINSERT\\s+IGNORE\\s+INTO\\s+`?task_list_migration_markers`?\\s*\\(\\s*`?migration_key`?\\s*\\)\\s*VALUES\\s*\\(\\s*'([^']+)'\\s*\\)")
	dateSettingsCreatePattern           = regexp.MustCompile("(?i)\\bCREATE\\s+TABLE\\s+IF\\s+NOT\\s+EXISTS\\s+`?date_settings`?\\b")
	dateSettingsAnyInsertPattern        = regexp.MustCompile("(?i)\\bINSERT\\s+(?:IGNORE\\s+)?INTO\\s+`?date_settings`?\\b")
	dateSettingsInsertPattern           = regexp.MustCompile("(?i)\\bINSERT\\s+IGNORE\\s+INTO\\s+`?date_settings`?\\b")
	dateSettingsMarkerPredicatePattern  = regexp.MustCompile("(?i)\\bNOT\\s+EXISTS\\s*\\(\\s*SELECT\\s+1\\s+FROM\\s+`?task_list_migration_markers`?\\s+WHERE\\s+`?migration_key`?\\s*=\\s*'date_settings_v1_backfill'\\s*\\)")
	dateSettingsResequenceReadyPattern  = regexp.MustCompile("(?i)\\bEXISTS\\s*\\(\\s*SELECT\\s+1\\s+FROM\\s+`?task_list_migration_markers`?\\s+WHERE\\s+`?migration_key`?\\s*=\\s*'task_id_resequence_10000'\\s*\\)")
	dateSettingsMarkerInsertPattern     = regexp.MustCompile("(?i)\\bINSERT\\s+IGNORE\\s+INTO\\s+`?task_list_migration_markers`?\\s*\\(\\s*`?migration_key`?\\s*\\)\\s*(?:VALUES\\s*\\(\\s*|SELECT\\s*)'date_settings_v1_backfill'")
	taskResequenceMarkerInsertPattern   = regexp.MustCompile("(?i)\\bINSERT\\s+IGNORE\\s+INTO\\s+`?task_list_migration_markers`?\\s*\\(\\s*`?migration_key`?\\s*\\)\\s*(?:VALUES\\s*\\(\\s*|SELECT\\s*)'task_id_resequence_10000'")
	taskAutoIncrementResetPattern       = regexp.MustCompile("(?i)\\bALTER\\s+TABLE\\s+`?tasks`?\\s+AUTO_INCREMENT\\s*=\\s*10000\\b")
)

func TestInitialSchemaCreatesDateSettingsWithBusinessKeysAndIndexes(t *testing.T) {
	sql := readNormalizedInitialSchema(t)

	var createStatement string
	for _, statement := range strings.Split(sql, ";") {
		if dateSettingsCreatePattern.MatchString(statement) {
			createStatement = statement
			break
		}
	}
	if createStatement == "" {
		t.Fatal("initial schema must create date_settings idempotently")
	}

	for _, column := range []string{
		"id", "entity_type", "entity_id", "field_key", "start_at", "end_at",
		"remind_at", "set_by", "timezone", "version", "created_at", "updated_at",
	} {
		pattern := regexp.MustCompile("(?i)\\b`?" + regexp.QuoteMeta(column) + "`?\\b")
		if !pattern.MatchString(createStatement) {
			t.Errorf("date_settings table missing column %s", column)
		}
	}
	for label, pattern := range map[string]*regexp.Regexp{
		"unique business key": regexp.MustCompile("(?i)\\bUNIQUE\\s+(?:KEY\\s+`?[A-Za-z0-9_]+`?\\s*)?\\(\\s*`?entity_type`?\\s*,\\s*`?entity_id`?\\s*,\\s*`?field_key`?\\s*\\)"),
		"entity lookup index": regexp.MustCompile("(?i)\\b(?:INDEX|KEY)\\s+`?[A-Za-z0-9_]+`?\\s*\\(\\s*`?entity_type`?\\s*,\\s*`?entity_id`?\\s*\\)"),
		"reminder index":      regexp.MustCompile("(?i)\\b(?:INDEX|KEY)\\s+`?[A-Za-z0-9_]+`?\\s*\\(\\s*`?remind_at`?\\s*\\)"),
	} {
		if !pattern.MatchString(createStatement) {
			t.Errorf("date_settings table missing %s", label)
		}
	}
	for label, pattern := range map[string]*regexp.Regexp{
		"DATETIME start_at":  regexp.MustCompile("(?i)\\bstart_at\\b\\s+DATETIME"),
		"DATETIME end_at":    regexp.MustCompile("(?i)\\bend_at\\b\\s+DATETIME"),
		"DATETIME remind_at": regexp.MustCompile("(?i)\\bremind_at\\b\\s+DATETIME"),
		"BIGINT version":     regexp.MustCompile("(?i)\\bversion\\b\\s+BIGINT"),
		"China timezone":     regexp.MustCompile("(?i)\\btimezone\\b[^,]*DEFAULT\\s+'Asia/Shanghai'"),
	} {
		if !pattern.MatchString(createStatement) {
			t.Errorf("date_settings table missing %s contract", label)
		}
	}
}

func TestInitialSchemaCreatesDateReminderDeliveriesIdempotentlyAfterDependencies(t *testing.T) {
	sql := readNormalizedInitialSchema(t)
	pattern := regexp.MustCompile(`(?i)\bCREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+date_reminder_deliveries\b`)
	statements := strings.Split(sql, ";")
	createIndex, usersIndex, settingsIndex := -1, -1, -1
	var createStatement string
	for index, statement := range statements {
		switch {
		case regexp.MustCompile(`(?i)\bCREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+users\b`).MatchString(statement):
			usersIndex = index
		case dateSettingsCreatePattern.MatchString(statement):
			settingsIndex = index
		case pattern.MatchString(statement):
			createIndex, createStatement = index, statement
		}
	}
	if createStatement == "" {
		t.Fatal("initial schema must create date_reminder_deliveries idempotently")
	}
	for _, column := range []string{
		"id", "date_setting_id", "receiver_id", "due_at", "status", "claim_token",
		"claimed_at", "claim_expires_at", "displayed_at", "cleanup_at", "created_at", "updated_at",
	} {
		if !regexp.MustCompile(`(?i)\b` + column + `\b`).MatchString(createStatement) {
			t.Errorf("date_reminder_deliveries missing column %s", column)
		}
	}
	for label, contract := range map[string]string{
		"unique delivery":           `(?i)UNIQUE\s+KEY\s+\w+\s*\(\s*date_setting_id\s*,\s*receiver_id\s*\)`,
		"receiver status due index": `(?i)(?:INDEX|KEY)\s+\w+\s*\(\s*receiver_id\s*,\s*status\s*,\s*due_at\s*\)`,
		"date setting foreign key":  `(?i)FOREIGN\s+KEY\s*\(\s*date_setting_id\s*\)\s+REFERENCES\s+date_settings\s*\(\s*id\s*\)`,
		"receiver foreign key":      `(?i)FOREIGN\s+KEY\s*\(\s*receiver_id\s*\)\s+REFERENCES\s+users\s*\(\s*id\s*\)`,
		"status constraint":         `(?i)CHECK\s*\(\s*status\s+IN\s*\(\s*'pending'\s*,\s*'claimed'\s*,\s*'displayed'\s*\)\s*\)`,
	} {
		if !regexp.MustCompile(contract).MatchString(createStatement) {
			t.Errorf("date_reminder_deliveries missing %s", label)
		}
	}
	if usersIndex < 0 || settingsIndex < 0 || createIndex <= usersIndex || createIndex <= settingsIndex {
		t.Fatalf("delivery table order users=%d settings=%d delivery=%d", usersIndex, settingsIndex, createIndex)
	}
}

func TestInitialSchemaDateSettingsHasReliableReminderScheduleState(t *testing.T) {
	sql := readNormalizedInitialSchema(t)
	for _, fragment := range []string{"reminder_attempt_count INT NOT NULL DEFAULT 0", "reminder_processed_at DATETIME NULL", "idx_date_settings_reminder_schedule", "CREATE PROCEDURE add_index_if_missing", "CALL add_index_if_missing('date_settings'"} {
		if !strings.Contains(sql, fragment) {
			t.Fatalf("schema missing %q", fragment)
		}
	}
}

func TestInitialSchemaCreatesChinaWorkCalendarDays(t *testing.T) {
	sql := readNormalizedInitialSchema(t)
	for _, fragment := range []string{"CREATE TABLE IF NOT EXISTS china_work_calendar_days", "date DATE PRIMARY KEY", "official_kind VARCHAR(16)", "official_source", "official_source_ref", "year INT", "override_kind VARCHAR(16) NULL", "override_by BIGINT NULL", "override_at DATETIME NULL", "idx_work_calendar_source_year", "idx_work_calendar_year_date"} {
		if !strings.Contains(sql, fragment) {
			t.Fatalf("calendar schema missing %q", fragment)
		}
	}
}

func TestInitialSchemaProjectVersionsRecordsCreatorAndBackfillsOwner(t *testing.T) {
	sql := readNormalizedInitialSchema(t)
	for _, fragment := range []string{"created_by BIGINT", "UPDATE project_versions", "owner_id", "fk_project_versions_created_by"} {
		if !strings.Contains(sql, fragment) {
			t.Fatalf("schema missing %q", fragment)
		}
	}
	addColumnIndex := strings.Index(sql, "CALL add_column_if_missing('project_versions', 'created_by'")
	seedIndex := strings.Index(sql, "INSERT INTO project_versions (id, project_id, name, description, status, created_by)")
	if addColumnIndex < 0 || seedIndex < 0 || addColumnIndex >= seedIndex {
		t.Fatal("migration must add project_versions.created_by before using it in the repeatable seed")
	}
}

func TestInitialSchemaCreatesTaskCustomFieldDefinitionsRegistry(t *testing.T) {
	sql := readNormalizedInitialSchema(t)
	var statement string
	for _, candidate := range strings.Split(sql, ";") {
		if regexp.MustCompile(`(?i)\bCREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+task_custom_field_definitions\b`).MatchString(candidate) {
			statement = candidate
			break
		}
	}
	if statement == "" {
		t.Fatal("initial schema must create task_custom_field_definitions")
	}
	for _, column := range []string{"id", "project_id", "field_id", "title", "field_type", "options", "created_by", "created_at", "updated_at", "deleted_at"} {
		if !regexp.MustCompile(`(?i)\b` + column + `\b`).MatchString(statement) {
			t.Errorf("registry missing column %s", column)
		}
	}
	if !regexp.MustCompile(`(?i)UNIQUE\s+KEY\s+\w+\s*\(\s*project_id\s*,\s*field_id\s*\)`).MatchString(statement) {
		t.Fatal("registry must uniquely key project_id + field_id")
	}
	if !regexp.MustCompile(`(?i)CHECK\s*\(\s*field_type\s+IN\s*\(\s*'single-select'\s*,\s*'multi-select'\s*,\s*'person'\s*,\s*'number'\s*,\s*'date'\s*,\s*'text'\s*\)\s*\)`).MatchString(statement) {
		t.Fatal("registry must constrain the exact six field types")
	}
	if !regexp.MustCompile(`(?i)field_id\s+VARCHAR\s*\(\s*128\s*\)\s+CHARACTER\s+SET\s+ascii\s+COLLATE\s+ascii_bin`).MatchString(statement) {
		t.Fatal("field_id must use case-sensitive ASCII storage")
	}
}

func TestInitialSchemaCreatesProjectFieldConfigurations(t *testing.T) {
	sql := readNormalizedInitialSchema(t)
	var statement string
	for _, candidate := range strings.Split(sql, ";") {
		if regexp.MustCompile(`(?i)\bCREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+project_field_configurations\b`).MatchString(candidate) {
			statement = candidate
			break
		}
	}
	if statement == "" {
		t.Fatal("initial schema must create project_field_configurations")
	}
	for _, fragment := range []string{
		"target VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL",
		"field_key VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL",
		"field_type VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL",
		"options JSON NOT NULL", "version BIGINT NOT NULL DEFAULT 1",
		"created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)",
		"updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6)",
		"UNIQUE KEY uniq_project_field_configuration (project_id, target, field_key)",
		"INDEX idx_project_field_configurations_project (project_id)",
		"CHECK (target IN ('task', 'bug'))",
	} {
		if !strings.Contains(statement, fragment) {
			t.Errorf("project field configuration schema missing %q", fragment)
		}
	}
}

func TestInitialSchemaProjectFieldUsageTablesHaveProjectIndexes(t *testing.T) {
	sql := readNormalizedInitialSchema(t)
	for table, index := range map[string]string{"tasks": "idx_tasks_project (project_id)", "bugs": "idx_bugs_project (project_id)"} {
		start := strings.Index(sql, "CREATE TABLE IF NOT EXISTS "+table+" (")
		if start < 0 {
			t.Fatalf("missing %s table", table)
		}
		end := strings.Index(sql[start:], ") ENGINE=InnoDB")
		if end < 0 || !strings.Contains(sql[start:start+end], index) {
			t.Errorf("%s must contain %s for range locking", table, index)
		}
	}
}

func TestInitialSchemaBackfillsDateSettingsOnceWithoutOverwriting(t *testing.T) {
	sql := readNormalizedInitialSchema(t)
	statements := strings.Split(sql, ";")

	expectedMappings := []struct {
		name    string
		pattern *regexp.Regexp
	}{
		{name: "task start", pattern: regexp.MustCompile("(?i)SELECT\\s+'task'\\s*,\\s*(?:[A-Za-z_][A-Za-z0-9_]*\\.)?id\\s*,\\s*'start_date'\\s*,\\s*CONCAT\\s*\\(\\s*(?:[A-Za-z_][A-Za-z0-9_]*\\.)?start_date\\s*,\\s*' 00:00:00'\\s*\\)\\s*,\\s*NULL\\s*,\\s*NULL\\s*,\\s*(?:[A-Za-z_][A-Za-z0-9_]*\\.)?updated_by[^;]*\\bFROM\\s+tasks\\b[^;]*\\bstart_date\\s+IS\\s+NOT\\s+NULL")},
		{name: "task due including subtasks", pattern: regexp.MustCompile("(?i)SELECT\\s+'task'\\s*,\\s*(?:[A-Za-z_][A-Za-z0-9_]*\\.)?id\\s*,\\s*'due_date'\\s*,\\s*NULL\\s*,\\s*CONCAT\\s*\\(\\s*(?:[A-Za-z_][A-Za-z0-9_]*\\.)?due_date\\s*,\\s*' 00:00:00'\\s*\\)\\s*,\\s*NULL\\s*,\\s*(?:[A-Za-z_][A-Za-z0-9_]*\\.)?updated_by[^;]*\\bFROM\\s+tasks\\b[^;]*\\bdue_date\\s+IS\\s+NOT\\s+NULL")},
		{name: "version release", pattern: regexp.MustCompile("(?i)SELECT\\s+'project_version'\\s*,\\s*(?:[A-Za-z_][A-Za-z0-9_]*\\.)?id\\s*,\\s*'release_date'\\s*,\\s*NULL\\s*,\\s*CONCAT\\s*\\(\\s*(?:[A-Za-z_][A-Za-z0-9_]*\\.)?release_date\\s*,\\s*' 00:00:00'\\s*\\)\\s*,\\s*NULL\\s*,\\s*0[^;]*\\bFROM\\s+project_versions\\b[^;]*\\brelease_date\\s+IS\\s+NOT\\s+NULL")},
		{name: "worklog same-day range", pattern: regexp.MustCompile("(?i)SELECT\\s+'worklog'\\s*,\\s*(?:[A-Za-z_][A-Za-z0-9_]*\\.)?id\\s*,\\s*'work_date'\\s*,\\s*CONCAT\\s*\\(\\s*(?:[A-Za-z_][A-Za-z0-9_]*\\.)?work_date\\s*,\\s*' 00:00:00'\\s*\\)\\s*,\\s*CONCAT\\s*\\(\\s*(?:[A-Za-z_][A-Za-z0-9_]*\\.)?work_date\\s*,\\s*' 00:00:00'\\s*\\)\\s*,\\s*NULL\\s*,\\s*(?:[A-Za-z_][A-Za-z0-9_]*\\.)?user_id[^;]*\\bFROM\\s+task_work_logs\\b[^;]*\\bwork_date\\s+IS\\s+NOT\\s+NULL")},
	}

	createIndex, markerIndex := -1, -1
	taskResequenceMarkerIndex, taskAutoIncrementResetIndex := -1, -1
	matched := make(map[string]bool, len(expectedMappings))
	lastBackfillIndex := -1
	for index, statement := range statements {
		statement = strings.TrimSpace(statement)
		if dateSettingsCreatePattern.MatchString(statement) {
			createIndex = index
		}
		if dateSettingsMarkerInsertPattern.MatchString(statement) {
			markerIndex = index
			if !dateSettingsResequenceReadyPattern.MatchString(statement) {
				t.Errorf("date_settings_v1_backfill marker must require completed task ID resequencing")
			}
		}
		if taskResequenceMarkerInsertPattern.MatchString(statement) {
			taskResequenceMarkerIndex = index
		}
		if taskAutoIncrementResetPattern.MatchString(statement) {
			taskAutoIncrementResetIndex = index
		}
		if !dateSettingsAnyInsertPattern.MatchString(statement) {
			continue
		}
		if !dateSettingsInsertPattern.MatchString(statement) {
			t.Errorf("date_settings backfill statement %d must use INSERT IGNORE", index)
		}
		lastBackfillIndex = index
		if !dateSettingsMarkerPredicatePattern.MatchString(statement) {
			t.Errorf("date_settings backfill statement %d is not guarded by date_settings_v1_backfill", index)
		}
		if !dateSettingsResequenceReadyPattern.MatchString(statement) {
			t.Errorf("date_settings backfill statement %d must require completed task ID resequencing", index)
		}
		for _, expected := range expectedMappings {
			if expected.pattern.MatchString(statement) {
				matched[expected.name] = true
			}
		}
	}

	if createIndex < 0 {
		t.Fatal("initial schema must create date_settings before backfill")
	}
	for _, expected := range expectedMappings {
		if !matched[expected.name] {
			t.Errorf("initial schema missing guarded date_settings backfill for %s", expected.name)
		}
	}
	if len(matched) != len(expectedMappings) {
		t.Fatalf("matched %d date_settings backfills, want exactly %d", len(matched), len(expectedMappings))
	}
	if lastBackfillIndex <= createIndex {
		t.Fatal("date_settings backfills must run after table creation")
	}
	if taskResequenceMarkerIndex < 0 || taskAutoIncrementResetIndex < 0 {
		t.Fatal("initial schema must complete task ID resequencing before date_settings backfill")
	}
	if lastBackfillIndex <= taskResequenceMarkerIndex || lastBackfillIndex <= taskAutoIncrementResetIndex {
		t.Fatal("every date_settings backfill must run after task resequence marker and AUTO_INCREMENT reset")
	}
	if markerIndex <= lastBackfillIndex {
		t.Fatal("date_settings_v1_backfill marker must be inserted after every backfill")
	}
	if markerIndex <= taskResequenceMarkerIndex || markerIndex <= taskAutoIncrementResetIndex {
		t.Fatal("date_settings_v1_backfill marker must run after task resequence completion")
	}
}

func TestInitialSchemaSerializesDateSettingsBackfillInOneTransaction(t *testing.T) {
	sql := readNormalizedInitialSchema(t)
	indexAfter := func(value, fragment string, offset int) int {
		if offset < 0 || offset >= len(value) {
			return -1
		}
		index := strings.Index(value[offset:], fragment)
		if index < 0 {
			return -1
		}
		return offset + index
	}
	lock := strings.Index(sql, "SELECT GET_LOCK('date_settings_v1_backfill_lock', 30) INTO @date_settings_v1_backfill_lock")
	start := indexAfter(sql, "START TRANSACTION", lock)
	firstBackfill := indexAfter(sql, "INSERT IGNORE INTO date_settings", start)
	marker := indexAfter(sql, "SELECT 'date_settings_v1_backfill'", firstBackfill)
	commit := indexAfter(sql, "COMMIT", marker)
	release := indexAfter(sql, "SELECT RELEASE_LOCK('date_settings_v1_backfill_lock')", commit)
	if lock < 0 || start < 0 || firstBackfill < 0 || marker < 0 || commit < 0 || release < 0 || !(lock < start && start < firstBackfill && firstBackfill < marker && marker < commit && commit < release) {
		t.Fatalf("date-settings backfill must be lock -> transaction -> backfills -> marker -> commit -> release; indexes=%v", []int{lock, start, firstBackfill, marker, commit, release})
	}
	protected := sql[firstBackfill:commit]
	if strings.Count(protected, "@date_settings_v1_backfill_lock = 1") < 5 {
		t.Fatal("all four backfills and the marker must require ownership of the date-settings lock")
	}
}

func TestInitialSchemaAddsDefectFixedFieldsRepeatably(t *testing.T) {
	sql := readNormalizedInitialSchema(t)

	bugsTablePattern := regexp.MustCompile("(?is)\\bCREATE\\s+TABLE\\s+IF\\s+NOT\\s+EXISTS\\s+bugs\\s*\\((.*?)\\)\\s*ENGINE\\s*=\\s*InnoDB")
	bugsTableMatches := bugsTablePattern.FindStringSubmatch(sql)
	if len(bugsTableMatches) != 2 {
		t.Fatal("initial schema must create bugs with an InnoDB table block")
	}
	bugsTableBlock := bugsTableMatches[1]
	for label, pattern := range map[string]*regexp.Regexp{
		"bug_type column":        regexp.MustCompile("(?i)\\bbug_type\\b\\s+VARCHAR\\s*\\(\\s*32\\s*\\)\\s+NOT\\s+NULL\\s+DEFAULT\\s+''\\s*(?:,|$)"),
		"is_reproducible column": regexp.MustCompile("(?i)\\bis_reproducible\\b\\s+TINYINT\\s*\\(\\s*1\\s*\\)\\s+NOT\\s+NULL\\s+DEFAULT\\s+0\\s*(?:,|$)"),
		"platforms_json column":  regexp.MustCompile("(?i)\\bplatforms_json\\b\\s+VARCHAR\\s*\\(\\s*255\\s*\\)\\s+NOT\\s+NULL\\s+DEFAULT\\s+'\\[\\]'\\s*(?:,|$)"),
	} {
		if !pattern.MatchString(bugsTableBlock) {
			t.Errorf("bugs CREATE TABLE block missing exact %s definition", label)
		}
	}

	helperPattern := regexp.MustCompile("(?is)\\bCREATE\\s+PROCEDURE\\s+add_column_if_missing\\s*\\(.*?\\bEND\\$\\$")
	helperMatches := helperPattern.FindAllStringIndex(sql, -1)
	if len(helperMatches) == 0 {
		t.Fatal("initial schema must define add_column_if_missing")
	}
	repeatableHelper := helperMatches[len(helperMatches)-1]
	helperBlock := sql[repeatableHelper[0]:repeatableHelper[1]]
	for label, pattern := range map[string]*regexp.Regexp{
		"column metadata lookup": regexp.MustCompile("(?i)\\binformation_schema\\.COLUMNS\\b"),
		"missing-column guard":   regexp.MustCompile("(?i)@column_exists\\s*=\\s*0"),
		"existing-column no-op":  regexp.MustCompile("(?i)'SELECT\\s+1'"),
	} {
		if !pattern.MatchString(helperBlock) {
			t.Errorf("repeatable add_column_if_missing helper missing %s", label)
		}
	}

	callSpecs := []struct {
		column     string
		definition string
		after      string
	}{
		{column: "bug_type", definition: "bug_type VARCHAR(32) NOT NULL DEFAULT ''''", after: "description"},
		{column: "is_reproducible", definition: "is_reproducible TINYINT(1) NOT NULL DEFAULT 0", after: "bug_type"},
		{column: "platforms_json", definition: "platforms_json VARCHAR(255) NOT NULL DEFAULT ''[]''", after: "is_reproducible"},
	}
	callIndexes := make([]int, len(callSpecs))
	for index, spec := range callSpecs {
		callIndexes[index] = -1
		callPattern := regexp.MustCompile("(?i)CALL\\s+add_column_if_missing\\s*\\(\\s*'bugs'\\s*,\\s*'" + regexp.QuoteMeta(spec.column) + "'\\s*,\\s*'" + regexp.QuoteMeta(spec.definition) + "\\s+AFTER\\s+" + regexp.QuoteMeta(spec.after) + "'\\s*\\)")
		callMatches := callPattern.FindAllStringIndex(sql, -1)
		if len(callMatches) != 1 {
			t.Errorf("initial schema has %d repeatable %s calls with AFTER %s, want exactly 1", len(callMatches), spec.column, spec.after)
			continue
		}
		callIndexes[index] = callMatches[0][0]
	}
	if callIndexes[0] >= 0 && callIndexes[1] >= 0 && callIndexes[2] >= 0 &&
		!(repeatableHelper[1] < callIndexes[0] && callIndexes[0] < callIndexes[1] && callIndexes[1] < callIndexes[2]) {
		t.Fatalf("defect fixed-field migration must be helper -> bug_type -> is_reproducible -> platforms_json; indexes=%v", append([]int{repeatableHelper[1]}, callIndexes...))
	}
}

func TestInitialSchemaAddsCommentAttachmentOwnershipRepeatably(t *testing.T) {
	sql := readNormalizedInitialSchema(t)

	attachmentsTablePattern := regexp.MustCompile("(?is)\\bCREATE\\s+TABLE\\s+IF\\s+NOT\\s+EXISTS\\s+attachments\\s*\\((.*?)\\)\\s*ENGINE\\s*=\\s*InnoDB")
	attachmentsTableMatches := attachmentsTablePattern.FindStringSubmatch(sql)
	if len(attachmentsTableMatches) != 2 {
		t.Fatal("initial schema must create attachments with an InnoDB table block")
	}
	attachmentsTableBlock := attachmentsTableMatches[1]
	for label, pattern := range map[string]*regexp.Regexp{
		"comment_id column":        regexp.MustCompile("(?i)\\bcomment_id\\b\\s+BIGINT\\s+NULL\\b"),
		"comment attachment index": regexp.MustCompile("(?i)\\bINDEX\\s+idx_attachments_comment\\s*\\(\\s*comment_id\\s*,\\s*id\\s*\\)"),
	} {
		if !pattern.MatchString(attachmentsTableBlock) {
			t.Errorf("attachments CREATE TABLE block missing %s", label)
		}
	}

	for label, pattern := range map[string]*regexp.Regexp{
		"repeatable comment_id column":        regexp.MustCompile("(?i)CALL\\s+add_column_if_missing\\s*\\(\\s*'attachments'\\s*,\\s*'comment_id'\\s*,\\s*'comment_id\\s+BIGINT\\s+NULL\\s+AFTER\\s+uploaded_by'\\s*\\)"),
		"repeatable comment attachment index": regexp.MustCompile("(?i)CALL\\s+add_index_if_missing\\s*\\(\\s*'attachments'\\s*,\\s*'idx_attachments_comment'\\s*,\\s*'\\(\\s*comment_id\\s*,\\s*id\\s*\\)'\\s*\\)"),
	} {
		if !pattern.MatchString(sql) {
			t.Errorf("initial schema missing %s", label)
		}
	}

	columnCallPattern := regexp.MustCompile("(?i)CALL\\s+add_column_if_missing\\s*\\(\\s*'attachments'\\s*,\\s*'comment_id'")
	indexCallPattern := regexp.MustCompile("(?i)CALL\\s+add_index_if_missing\\s*\\(\\s*'attachments'\\s*,\\s*'idx_attachments_comment'")
	fkBlockStartPattern := regexp.MustCompile("(?i)SET\\s+@attachments_comment_fk_named_fk_count\\s*=")
	fkBlockEndPattern := regexp.MustCompile("(?i)DEALLOCATE\\s+PREPARE\\s+attachments_comment_fk_statement\\s*;")
	columnCallMatch := columnCallPattern.FindStringIndex(sql)
	indexCallMatch := indexCallPattern.FindStringIndex(sql)
	fkBlockStartMatch := fkBlockStartPattern.FindStringIndex(sql)
	if columnCallMatch == nil || indexCallMatch == nil || fkBlockStartMatch == nil {
		t.Fatal("initial schema must include an idempotent comment attachment FK block")
	}
	fkBlockEndMatch := fkBlockEndPattern.FindStringIndex(sql[fkBlockStartMatch[0]:])
	if fkBlockEndMatch == nil {
		t.Fatal("initial schema must finish the idempotent comment attachment FK block")
	}
	fkBlockStart := fkBlockStartMatch[0]
	fkBlockEnd := fkBlockStart + fkBlockEndMatch[1]
	fkBlock := sql[fkBlockStart:fkBlockEnd]
	for label, pattern := range map[string]*regexp.Regexp{
		"named FK count":              regexp.MustCompile("(?i)FROM\\s+information_schema\\.TABLE_CONSTRAINTS[^;]*CONSTRAINT_SCHEMA\\s*=\\s*DATABASE\\s*\\(\\s*\\)[^;]*TABLE_NAME\\s*=\\s*'attachments'[^;]*CONSTRAINT_NAME\\s*=\\s*'fk_attachments_comment_id'[^;]*CONSTRAINT_TYPE\\s*=\\s*'FOREIGN\\s+KEY'"),
		"named non-FK conflict count": regexp.MustCompile("(?i)FROM\\s+information_schema\\.TABLE_CONSTRAINTS[^;]*CONSTRAINT_SCHEMA\\s*=\\s*DATABASE\\s*\\(\\s*\\)[^;]*TABLE_NAME\\s*=\\s*'attachments'[^;]*CONSTRAINT_NAME\\s*=\\s*'fk_attachments_comment_id'[^;]*CONSTRAINT_TYPE\\s*<>\\s*'FOREIGN\\s+KEY'"),
		"KCU total mapping count":     regexp.MustCompile("(?i)SET\\s+@attachments_comment_fk_column_count\\s*=\\s*\\(\\s*SELECT\\s+COUNT\\s*\\(\\s*\\*\\s*\\)\\s+FROM\\s+information_schema\\.KEY_COLUMN_USAGE[^;]*TABLE_SCHEMA\\s*=\\s*DATABASE\\s*\\(\\s*\\)[^;]*TABLE_NAME\\s*=\\s*'attachments'[^;]*CONSTRAINT_NAME\\s*=\\s*'fk_attachments_comment_id'"),
		"KCU exact mapping count":     regexp.MustCompile("(?i)SET\\s+@attachments_comment_fk_correct_column_count\\s*=\\s*\\(\\s*SELECT\\s+COUNT\\s*\\(\\s*\\*\\s*\\)\\s+FROM\\s+information_schema\\.KEY_COLUMN_USAGE[^;]*TABLE_SCHEMA\\s*=\\s*DATABASE\\s*\\(\\s*\\)[^;]*TABLE_NAME\\s*=\\s*'attachments'[^;]*CONSTRAINT_NAME\\s*=\\s*'fk_attachments_comment_id'[^;]*COLUMN_NAME\\s*=\\s*'comment_id'[^;]*REFERENCED_TABLE_SCHEMA\\s*=\\s*DATABASE\\s*\\(\\s*\\)[^;]*REFERENCED_TABLE_NAME\\s*=\\s*'comments'[^;]*REFERENCED_COLUMN_NAME\\s*=\\s*'id'"),
		"correct FK condition":        regexp.MustCompile("(?i)SET\\s+@attachments_comment_fk_is_correct\\s*=\\s*IF\\s*\\(\\s*@attachments_comment_fk_named_fk_count\\s*=\\s*1\\s+AND\\s+@attachments_comment_fk_column_count\\s*=\\s*1\\s+AND\\s+@attachments_comment_fk_correct_column_count\\s*=\\s*1\\s*,\\s*1\\s*,\\s*0\\s*\\)"),
		"correct FK no-op":            regexp.MustCompile("(?i)WHEN\\s+@attachments_comment_fk_is_correct\\s*=\\s*1\\s+THEN\\s+'SELECT\\s+1'"),
		"wrong FK repair":             regexp.MustCompile("(?i)WHEN\\s+@attachments_comment_fk_named_fk_count\\s*>\\s*0\\s+THEN\\s+'ALTER\\s+TABLE\\s+attachments\\s+DROP\\s+FOREIGN\\s+KEY\\s+fk_attachments_comment_id\\s*,\\s*ADD\\s+CONSTRAINT\\s+fk_attachments_comment_id\\s+FOREIGN\\s+KEY\\s*\\(comment_id\\)\\s+REFERENCES\\s+comments\\s*\\(id\\)'"),
		"non-FK conflict diagnostic":  regexp.MustCompile("(?i)WHEN\\s+@attachments_comment_fk_named_non_fk_count\\s*>\\s*0\\s+THEN\\s+'SIGNAL\\s+SQLSTATE\\s+''45000''\\s+SET\\s+MESSAGE_TEXT\\s*=\\s+''[^']+''"),
		"missing FK add":              regexp.MustCompile("(?i)ELSE\\s+'ALTER\\s+TABLE\\s+attachments\\s+ADD\\s+CONSTRAINT\\s+fk_attachments_comment_id\\s+FOREIGN\\s+KEY\\s*\\(comment_id\\)\\s+REFERENCES\\s+comments\\s*\\(id\\)'"),
	} {
		if !pattern.MatchString(fkBlock) {
			t.Errorf("comment attachment FK block missing %s", label)
		}
	}
	if !(columnCallMatch[0] < indexCallMatch[0] && indexCallMatch[0] < fkBlockStart) {
		t.Fatalf("comment attachment migration must add column before index before FK; indexes=%v", []int{columnCallMatch[0], indexCallMatch[0], fkBlockStart})
	}
}

func readNormalizedInitialSchema(t *testing.T) string {
	t.Helper()
	migrationPath := filepath.Join("..", "..", "migrations", "001_initial_schema.sql")
	raw, err := os.ReadFile(migrationPath)
	if err != nil {
		t.Fatalf("read migration: %v", err)
	}
	return normalizedSQLWithoutComments(string(raw))
}

func TestInitialSchemaAvoidsUnsupportedAddColumnIfNotExists(t *testing.T) {
	migrationPath := filepath.Join("..", "..", "migrations", "001_initial_schema.sql")
	raw, err := os.ReadFile(migrationPath)
	if err != nil {
		t.Fatalf("read migration: %v", err)
	}

	if strings.Contains(strings.ToUpper(string(raw)), "ADD COLUMN IF NOT EXISTS") {
		t.Fatalf("migration %s uses unsupported MySQL syntax ADD COLUMN IF NOT EXISTS", migrationPath)
	}
}

func TestInitialSchemaRemovesDefaultTaskListSeed(t *testing.T) {
	migrationPath := filepath.Join("..", "..", "migrations", "001_initial_schema.sql")
	raw, err := os.ReadFile(migrationPath)
	if err != nil {
		t.Fatalf("read migration: %v", err)
	}

	sql := normalizedSQLWithoutComments(string(raw))
	if defaultTaskListSeedPattern.MatchString(sql) {
		t.Fatalf("migration %s must not seed the 默认分组 task list", migrationPath)
	}
	if deleteTasksPattern.MatchString(sql) {
		t.Fatalf("migration %s must preserve tasks when removing 默认分组", migrationPath)
	}

	cleanupIndex, deletionIndex := -1, -1
	for index, statement := range strings.Split(sql, ";") {
		if updateTasksPattern.MatchString(statement) &&
			joinTaskListsPattern.MatchString(statement) &&
			setTaskListIDToZeroPattern.MatchString(statement) &&
			defaultTaskListNameConditionPattern.MatchString(statement) {
			cleanupIndex = index
		}
		if deleteTaskListsPattern.MatchString(statement) && defaultTaskListNameConditionPattern.MatchString(statement) {
			deletionIndex = index
		}
	}
	if cleanupIndex < 0 {
		t.Fatalf("migration %s must clear task_list_id for tasks in 默认分组 before removing it", migrationPath)
	}
	if deletionIndex < 0 {
		t.Fatalf("migration %s must remove the 默认分组 task list", migrationPath)
	}
	if cleanupIndex >= deletionIndex {
		t.Fatalf("migration %s clears 默认分组 tasks after deleting the task list", migrationPath)
	}
}

func TestInitialSchemaMarksDefaultTaskListCleanupOnce(t *testing.T) {
	migrationPath := filepath.Join("..", "..", "migrations", "001_initial_schema.sql")
	raw, err := os.ReadFile(migrationPath)
	if err != nil {
		t.Fatalf("read migration: %v", err)
	}

	sql := normalizedSQLWithoutComments(string(raw))
	markerTableIndex, cleanupIndex, deletionIndex, markerInsertIndex := -1, -1, -1, -1
	var cleanupMarkerKey, deletionMarkerKey string
	markerInsertIndexes := make(map[string]int)
	for index, statement := range strings.Split(sql, ";") {
		statement = strings.TrimSpace(statement)
		if taskListMigrationMarkerTablePattern.MatchString(statement) {
			markerTableIndex = index
			if !migrationMarkerKeyPattern.MatchString(statement) {
				t.Fatalf("migration %s must uniquely store a migration_key in task_list_migration_markers", migrationPath)
			}
		}
		if updateTasksPattern.MatchString(statement) &&
			joinTaskListsPattern.MatchString(statement) &&
			setTaskListIDToZeroPattern.MatchString(statement) &&
			defaultTaskListNameConditionPattern.MatchString(statement) {
			cleanupIndex = index
			cleanupMarkerKey = markerKeyFromCleanupStatement(statement)
		}
		if deleteTaskListsPattern.MatchString(statement) && defaultTaskListNameConditionPattern.MatchString(statement) {
			deletionIndex = index
			deletionMarkerKey = markerKeyFromCleanupStatement(statement)
		}
		if matches := migrationMarkerInsertPattern.FindStringSubmatch(statement); len(matches) == 2 {
			markerInsertIndexes[matches[1]] = index
		}
	}
	if markerTableIndex < 0 {
		t.Fatalf("migration %s must create task_list_migration_markers", migrationPath)
	}
	if cleanupIndex < 0 || deletionIndex < 0 {
		t.Fatalf("migration %s must retain default task-list cleanup and deletion", migrationPath)
	}
	if markerTableIndex >= cleanupIndex {
		t.Fatalf("migration %s must create task_list_migration_markers before cleanup", migrationPath)
	}
	if cleanupMarkerKey == "" || deletionMarkerKey == "" {
		t.Fatalf("migration %s must guard both default task-list cleanup statements with a migration marker", migrationPath)
	}
	if cleanupMarkerKey != deletionMarkerKey {
		t.Fatalf("cleanup marker key = %q, deletion marker key = %q; want the same key", cleanupMarkerKey, deletionMarkerKey)
	}
	markerInsertIndex = markerInsertIndexes[cleanupMarkerKey]
	if markerInsertIndex <= deletionIndex {
		t.Fatalf("migration %s must write default task-list cleanup marker %q after deletion", migrationPath, cleanupMarkerKey)
	}
}

func TestInitialSchemaResequencesTaskIDsFrom10000(t *testing.T) {
	sqlPath := filepath.Join("..", "..", "migrations", "001_initial_schema.sql")
	contents, err := os.ReadFile(sqlPath)
	if err != nil {
		t.Fatalf("read initial schema: %v", err)
	}

	normalized := normalizedSQLWithoutComments(string(contents))
	for _, expected := range []string{
		"task_id_resequence_10000",
		"CREATE TEMPORARY TABLE task_id_resequence_map",
		"ROW_NUMBER() OVER (ORDER BY created_at, id)",
		"UPDATE task_followers",
		"UPDATE task_work_logs",
		"UPDATE task_flow_logs",
		"UPDATE bugs",
		"UPDATE test_cases",
		"UPDATE ai_generation_jobs",
		"UPDATE activity_logs",
		"UPDATE comments",
		"UPDATE attachments",
		"UPDATE notifications",
		"ALTER TABLE tasks AUTO_INCREMENT = 10000",
	} {
		if !strings.Contains(normalized, expected) {
			t.Errorf("initial schema missing %q", expected)
		}
	}
}

func markerKeyFromCleanupStatement(statement string) string {
	matches := cleanupMarkerPredicatePattern.FindStringSubmatch(statement)
	if len(matches) != 2 {
		return ""
	}
	return matches[1]
}

func normalizedSQLWithoutComments(sql string) string {
	withoutBlockComments := sqlBlockCommentPattern.ReplaceAllString(sql, " ")
	withoutComments := sqlLineCommentPattern.ReplaceAllString(withoutBlockComments, " ")
	return strings.Join(strings.Fields(withoutComments), " ")
}

func TestMySQLArgsSelectsConfiguredDatabaseOnlyWhenRequested(t *testing.T) {
	config := MySQLConfig{
		User:     "app_user",
		Password: "database-secret",
		Host:     "127.0.0.1",
		Port:     "3306",
		Database: "project_management",
	}

	tests := []struct {
		name           string
		selectDatabase bool
	}{
		{name: "select database", selectDatabase: true},
		{name: "do not select database", selectDatabase: false},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			args := MySQLArgs(config, test.selectDatabase)
			selectedDatabase := hasArgumentPair(args, "-D", config.Database)
			if selectedDatabase != test.selectDatabase {
				t.Fatalf("MySQLArgs() selects database = %v, want %v; args = %q", selectedDatabase, test.selectDatabase, args)
			}
			for index, arg := range args {
				if strings.Contains(arg, config.Password) {
					t.Fatalf("MySQLArgs()[%d] contains the database password", index)
				}
				if arg == "-p" || strings.HasPrefix(arg, "-p") {
					t.Fatalf("MySQLArgs()[%d] contains a password flag", index)
				}
			}
		})
	}
}

func TestMigrationSQLPreservesSchemaAndSetsDevelopmentSeedPolicy(t *testing.T) {
	raw := []byte("CREATE TABLE projects (id BIGINT PRIMARY KEY);\n")

	t.Setenv("APP_ENV", "development")
	t.Setenv("ENV", "")
	got := migrationSQL(raw)
	if got != "SET @pm_seed_demo_data = 1;\n"+string(raw) {
		t.Fatalf("migrationSQL() = %q, want unchanged input %q", got, string(raw))
	}
	upper := strings.ToUpper(strings.TrimSpace(got))
	if strings.HasPrefix(upper, "CREATE DATABASE") || strings.HasPrefix(upper, "USE ") {
		t.Fatalf("migrationSQL() added database-selection SQL: %q", got)
	}
}

func TestNewMigrationCommandSelectsDatabaseAndUsesRawMigration(t *testing.T) {
	config := MySQLConfig{
		User:     "app_user",
		Password: "database-secret",
		Host:     "127.0.0.1",
		Port:     "3306",
		Database: "project_management",
	}
	raw := []byte("CREATE TABLE projects (id BIGINT PRIMARY KEY);\n")

	cmd := newMigrationCommand("mysql", config, raw)
	databaseFlags := 0
	for index, arg := range cmd.Args {
		if arg == "-D" {
			databaseFlags++
			if index+1 >= len(cmd.Args) || cmd.Args[index+1] != config.Database {
				t.Fatalf("cmd.Args has -D without %q: %q", config.Database, cmd.Args)
			}
		}
		if strings.Contains(arg, config.Password) || arg == "-p" || strings.HasPrefix(arg, "-p") {
			t.Fatalf("cmd.Args[%d] contains database credentials: %q", index, arg)
		}
		if strings.Contains(strings.ToUpper(arg), "CREATE DATABASE") {
			t.Fatalf("cmd.Args[%d] contains database creation SQL: %q", index, arg)
		}
	}
	if databaseFlags != 1 {
		t.Fatalf("cmd.Args has %d -D flags, want exactly one: %q", databaseFlags, cmd.Args)
	}

	stdin, err := io.ReadAll(cmd.Stdin)
	if err != nil {
		t.Fatalf("read cmd.Stdin: %v", err)
	}
	if string(stdin) != migrationSQL(raw) {
		t.Fatalf("cmd.Stdin = %q, want unchanged migration %q", string(stdin), string(raw))
	}
	upper := strings.ToUpper(strings.TrimSpace(string(stdin)))
	if strings.HasPrefix(upper, "CREATE DATABASE") || strings.HasPrefix(upper, "USE ") {
		t.Fatalf("cmd.Stdin has automatic database-selection SQL: %q", string(stdin))
	}
}

func hasArgumentPair(args []string, flag string, value string) bool {
	for index := 0; index+1 < len(args); index++ {
		if args[index] == flag && args[index+1] == value {
			return true
		}
	}
	return false
}

func TestMySQLCommandEnvReplacesInheritedPassword(t *testing.T) {
	t.Setenv("MYSQL_PWD", "old-uppercase-secret")
	t.Setenv("mysql_pwd", "old-lowercase-secret")

	entries := mysqlPasswordEntries(MySQLCommandEnv("new-secret"))
	if len(entries) != 1 {
		t.Fatalf("MYSQL_PWD entry count = %d, want exactly one", len(entries))
	}
	if entries[0] != "MYSQL_PWD=new-secret" {
		t.Fatal("MYSQL_PWD entry did not contain the replacement password")
	}
}

func TestMySQLCommandEnvRemovesInheritedPasswordWhenPasswordEmpty(t *testing.T) {
	t.Setenv("MYSQL_PWD", "old-uppercase-secret")
	t.Setenv("mysql_pwd", "old-lowercase-secret")

	entries := mysqlPasswordEntries(MySQLCommandEnv(""))
	if len(entries) != 0 {
		t.Fatalf("MYSQL_PWD entry count = %d, want none", len(entries))
	}
}

func TestMySQLCommandEnvFiltersAllInheritedPasswordVariants(t *testing.T) {
	base := []string{
		"PATH=/mysql/bin",
		"MYSQL_PWD=one",
		"mysql_pwd=two",
		"APP_ENV=test",
	}

	entries := mysqlPasswordEntries(mysqlCommandEnv(base, "new-secret"))
	if len(entries) != 1 {
		t.Fatalf("MYSQL_PWD entry count = %d, want exactly one", len(entries))
	}
	if entries[0] != "MYSQL_PWD=new-secret" {
		t.Fatal("MYSQL_PWD entry did not contain the replacement password")
	}
}

func TestNewMySQLCommandKeepsPasswordOutOfArguments(t *testing.T) {
	t.Setenv("MYSQL_PWD", "inherited-secret")
	config := MySQLConfig{
		User:     "root",
		Password: "command-secret",
		Host:     "127.0.0.1",
		Port:     "3306",
	}

	cmd := newMySQLCommand("mysql", config, "SELECT 1")
	for index, arg := range cmd.Args {
		if strings.Contains(arg, config.Password) {
			t.Fatalf("cmd.Args[%d] contains the database password", index)
		}
		if arg == "-p" || strings.HasPrefix(arg, "-p") {
			t.Fatalf("cmd.Args[%d] contains a password flag", index)
		}
	}
	entries := mysqlPasswordEntries(cmd.Env)
	if len(entries) != 1 {
		t.Fatalf("MYSQL_PWD entry count = %d, want exactly one", len(entries))
	}
	if entries[0] != "MYSQL_PWD=command-secret" {
		t.Fatal("MYSQL_PWD entry did not contain the command password")
	}
}

func mysqlPasswordEntries(env []string) []string {
	entries := make([]string, 0, 1)
	for _, entry := range env {
		if strings.HasPrefix(strings.ToUpper(entry), "MYSQL_PWD=") {
			entries = append(entries, entry)
		}
	}
	return entries
}

func TestParseMySQLDSN(t *testing.T) {
	config, err := ParseMySQLDSN("root:secret@tcp(127.0.0.1:3306)/project_management?parseTime=true&charset=utf8mb4")
	if err != nil {
		t.Fatalf("ParseMySQLDSN() error = %v", err)
	}
	if config.User != "root" {
		t.Fatalf("User = %q, want root", config.User)
	}
	if config.Password != "secret" {
		t.Fatalf("Password = %q, want secret", config.Password)
	}
	if config.Host != "127.0.0.1" {
		t.Fatalf("Host = %q, want 127.0.0.1", config.Host)
	}
	if config.Port != "3306" {
		t.Fatalf("Port = %q, want 3306", config.Port)
	}
	if config.Database != "project_management" {
		t.Fatalf("Database = %q, want project_management", config.Database)
	}
}

func TestParseMySQLDSNRejectsInvalidInput(t *testing.T) {
	if _, err := ParseMySQLDSN("root:secret@localhost/project_management"); err == nil {
		t.Fatal("ParseMySQLDSN() error = nil, want invalid format error")
	}
}
