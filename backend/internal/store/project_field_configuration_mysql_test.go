package store

import (
	"bufio"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"reflect"
	"strings"
	"testing"
	"time"

	"project-management-system/backend/internal/domain"
)

func TestProjectFieldConfigurationMySQLParity(t *testing.T) {
	var _ ProjectFieldConfigurationStore = (*MySQLCLIStore)(nil)
	var _ Store = (*MemoryStore)(nil)
	var _ Store = (*MySQLCLIStore)(nil)
}

func TestProjectFieldConfigurationMySQLSQLBuilders(t *testing.T) {
	actor := domain.User{ID: 17, CompanyRole: domain.CompanyRoleAdmin}
	listSQL := buildListProjectFieldConfigurationsSQL(42, actor)
	assertSQLOrdered(t, listSQL, "SET time_zone = '+00:00'", "START TRANSACTION", "FROM projects", "FROM users", "FROM project_members", "UNION ALL", "project_field_configurations", "COMMIT")
	for _, fragment := range []string{"deleted_at IS NULL", "project_permission_matrices", "COALESCE(@project_field_member_role, '') <> ''", "result_kind", "options_hex", "UNIX_TIMESTAMP"} {
		if !strings.Contains(listSQL, fragment) {
			t.Errorf("list SQL missing %q", fragment)
		}
	}
	for _, fragment := range []string{"@project_field_actor_active", "status = 'active'", "COALESCE(@project_field_actor_active, 0) = 1", "COALESCE(@project_field_permission_ok, 0) = 0"} {
		if !strings.Contains(listSQL, fragment) {
			t.Errorf("list active permission SQL missing %q", fragment)
		}
	}

	current := DefaultProjectFieldConfigurations(42)[1]
	input := UpdateProjectFieldConfigurationInput{ExpectedVersion: 1, Options: current.Options}
	updateSQL, err := buildUpdateProjectFieldConfigurationSQL(42, "task", "priority", input, actor)
	if err != nil {
		t.Fatal(err)
	}
	assertSQLOrdered(t, updateSQL, "SET time_zone = '+00:00'", "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ", "START TRANSACTION", "FROM projects", "FROM users", "FROM project_members", "SELECT version, options", "FROM project_field_configurations", "UPDATE tasks FORCE INDEX (idx_tasks_project) SET id = id", "@project_field_effective_options", "@project_field_options_valid", "SET @project_field_version_ok", "INSERT INTO project_field_configurations", "ON DUPLICATE KEY UPDATE", "SELECT field_type, HEX(options), version, updated_by", "INTO @project_field_result_field_type", "AS result_kind", "COMMIT")
	if strings.Count(updateSQL, "FOR UPDATE") < 4 {
		t.Fatalf("update SQL must lock project, user, membership, configuration, and usage rows:\n%s", updateSQL)
	}
	for _, fragment := range []string{"project_permission_matrices", "JSON_EXTRACT", "status", "priority", "AS result_kind", "UTC_TIMESTAMP(6)"} {
		if !strings.Contains(updateSQL, fragment) {
			t.Errorf("update SQL missing %q", fragment)
		}
	}
	for _, fragment := range []string{"@project_field_actor_active", "COALESCE(@project_field_actor_active, 0) = 1", "COALESCE(@project_field_permission_ok, 0) = 0", "UPDATE tasks FORCE INDEX (idx_tasks_project) SET id = id WHERE project_id = 42 AND deleted_at IS NULL ORDER BY id", "@project_field_result_options_hex"} {
		if !strings.Contains(updateSQL, fragment) {
			t.Errorf("update active/isolation SQL missing %q", fragment)
		}
	}
	for _, forbidden := range []string{"FROM (SELECT id FROM tasks", "(SELECT updated_by FROM project_field_configurations", "(SELECT created_at FROM project_field_configurations", "(SELECT updated_at FROM project_field_configurations"} {
		if strings.Contains(updateSQL, forbidden) {
			t.Errorf("update SQL contains forbidden reopen/derived lock %q", forbidden)
		}
	}
	if _, err := buildUpdateProjectFieldConfigurationSQL(42, "task'; DROP TABLE users; --", "priority", input, actor); !errors.Is(err, ErrInvalidState) {
		t.Fatalf("unsafe target error = %v", err)
	}
	if _, err := buildUpdateProjectFieldConfigurationSQL(42, "task", "not_a_field", input, actor); !errors.Is(err, ErrInvalidState) {
		t.Fatalf("unknown field error = %v", err)
	}
	escaped := input
	escaped.Options = append([]domain.ProjectFieldOption(nil), input.Options...)
	escaped.Options[0].Label = `x'); DROP TABLE users; --`
	escapedSQL, err := buildUpdateProjectFieldConfigurationSQL(42, "task", "priority", escaped, actor)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(escapedSQL, `x\'); DROP TABLE users; --`) {
		// The submitted document must be a hex literal, so no user label appears
		// in SQL in escaped or unescaped form.
	}
	for _, unsafe := range []string{`x'); DROP TABLE users; --`, `x\'); DROP TABLE users; --`} {
		if strings.Contains(escapedSQL, unsafe) {
			t.Fatalf("SQL contains user text %q:\n%s", unsafe, escapedSQL)
		}
	}
	if !strings.Contains(escapedSQL, "CONVERT(0x") || !strings.Contains(escapedSQL, "USING utf8mb4") {
		t.Fatalf("submitted JSON must use a hex literal:\n%s", escapedSQL)
	}
}

func TestProjectFieldConfigurationListUsesOneTSVResultset(t *testing.T) {
	configuration := DefaultProjectFieldConfigurations(4)[1]
	rawOptions, _ := json.Marshal(configuration.Options)
	status := DefaultProjectFieldConfigurations(4)[0]
	rawStatus, _ := json.Marshal(status.Options)
	raw := strings.Join([]string{
		"result_kind\tproject_id\ttarget\tfield_key\tfield_type\toptions_hex\tversion\tupdated_by\tcreated_unix_us\tupdated_unix_us",
		"success\t4\t\t\t\t\t\t\t\t",
		"configuration\t4\ttask\tpriority\tsingle-select\t" + strings.ToUpper(hex.EncodeToString(rawOptions)) + "\t2\t8\t1788249600123456\t1788249600654321",
		"configuration\t4\ttask\tstatus\tsingle-select\t" + strings.ToUpper(hex.EncodeToString(rawStatus)) + "\t3\t9\t1788249600123456\t1788249600654321",
	}, "\n")
	rows := parseTSVRows(raw)
	got, err := listProjectFieldConfigurationsWithQuery(4, domain.User{ID: 8}, func(string) ([]map[string]string, error) { return rows, nil })
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 8 || got[0].Version != 3 || got[1].Version != 2 || got[1].CreatedAt.Nanosecond() == 0 {
		t.Fatalf("parsed = %+v", got)
	}
	for _, malformed := range []string{"mystery", "configuration"} {
		bad := append([]map[string]string(nil), rows...)
		if malformed == "mystery" {
			bad[0] = map[string]string{"result_kind": "mystery"}
		} else {
			bad = append(bad, rows[0])
		}
		if _, err := listProjectFieldConfigurationsWithQuery(4, domain.User{}, func(string) ([]map[string]string, error) { return bad, nil }); !errors.Is(err, ErrInvalidState) {
			t.Fatalf("%s error = %v", malformed, err)
		}
	}
}

func TestProjectFieldConfigurationListPermissionMarkers(t *testing.T) {
	for kind, want := range map[string]error{"not_found": ErrNotFound, "unauthorized": ErrUnauthorized} {
		t.Run(kind, func(t *testing.T) {
			rows := parseTSVRows("result_kind\tproject_id\ttarget\tfield_key\tfield_type\toptions_hex\tversion\tupdated_by\tcreated_unix_us\tupdated_unix_us\n" + kind + "\t3\t\t\t\t\t0\t0\t0\t0")
			_, err := listProjectFieldConfigurationsWithQuery(3, domain.User{ID: 8}, func(string) ([]map[string]string, error) { return rows, nil })
			if !errors.Is(err, want) {
				t.Fatalf("error=%v want=%v", err, want)
			}
		})
	}
}

func TestProjectFieldConfigurationInactiveActorPermissionResults(t *testing.T) {
	for name, invoke := range map[string]func() error{
		"inactive outsider list": func() error {
			_, err := listProjectFieldConfigurationsWithQuery(3, domain.User{ID: 8}, func(string) ([]map[string]string, error) {
				return []map[string]string{{"result_kind": "unauthorized"}}, nil
			})
			return err
		},
		"inactive owner update": func() error {
			return checkProjectFieldUpdatePermissionWithQuery(3, domain.User{ID: 8}, func(string) ([]map[string]string, error) {
				return []map[string]string{{"result_kind": "unauthorized"}}, nil
			})
		},
		"deleted product update": func() error {
			return checkProjectFieldUpdatePermissionWithQuery(3, domain.User{ID: 9}, func(string) ([]map[string]string, error) {
				return []map[string]string{{"result_kind": "unauthorized"}}, nil
			})
		},
		"missing actor update": func() error {
			return checkProjectFieldUpdatePermissionWithQuery(3, domain.User{ID: 999}, func(string) ([]map[string]string, error) {
				return []map[string]string{{"result_kind": "unauthorized"}}, nil
			})
		},
	} {
		t.Run(name, func(t *testing.T) {
			if err := invoke(); !errors.Is(err, ErrUnauthorized) {
				t.Fatalf("error=%v", err)
			}
		})
	}
}

func TestProjectFieldConfigurationUpdateComputesSafeDeletionAfterLocks(t *testing.T) {
	c := DefaultProjectFieldConfigurations(3)[1]
	sql, err := buildUpdateProjectFieldConfigurationSQL(3, c.Target, c.FieldKey, UpdateProjectFieldConfigurationInput{ExpectedVersion: 1, Options: c.Options}, domain.User{ID: 9})
	if err != nil {
		t.Fatal(err)
	}
	assertSQLOrdered(t, sql, "FROM project_field_configurations", "FROM tasks", "JSON_TABLE(@project_field_current_options", "@project_field_options_valid", "INSERT INTO project_field_configurations")
	if strings.Count(sql, "FOR UPDATE") < 4 {
		t.Fatalf("expected project, user, member, config, and usage locks:\n%s", sql)
	}
	for _, fragment := range []string{"UPDATE tasks FORCE INDEX (idx_tasks_project) SET id = id", "NOT EXISTS", "built_in", "active", "COUNT(DISTINCT", "LOWER(", "JSON_TABLE(@project_field_submitted_options", "semantic VARCHAR(32) PATH '$.semantic' NULL ON EMPTY", "COALESCE(effective.semantic, '')", "options = VALUES(options)"} {
		if !strings.Contains(sql, fragment) {
			t.Errorf("safe deletion SQL missing %q", fragment)
		}
	}
	for _, fragment := range []string{"JSON_LENGTH(@project_field_submitted_options) + ROW_NUMBER() OVER (ORDER BY current_option.position) - 1", "MIN(option_row.position)", "MAX(option_row.position)", "COUNT(DISTINCT option_row.position)", "@project_field_min_position = 0", "@project_field_max_position = @project_field_option_count - 1", "@project_field_position_count = @project_field_option_count"} {
		if !strings.Contains(sql, fragment) {
			t.Errorf("position validation SQL missing %q", fragment)
		}
	}
	if strings.Contains(sql, "@transaction_external_used_option_ids") {
		t.Fatal("SQL must not accept transaction-external used IDs")
	}
}

func TestProjectFieldConfigurationUpdatePermissionPrecedesVersionAndValidation(t *testing.T) {
	malformed := UpdateProjectFieldConfigurationInput{ExpectedVersion: 0, Options: nil}
	for _, role := range []string{"member", "developer", "tester", "observer", "guest", "outsider"} {
		t.Run(role, func(t *testing.T) {
			calls := 0
			_, err := updateProjectFieldConfigurationWithQueries(7, "task", "priority", malformed, domain.User{ID: 88}, func(sql string) ([]map[string]string, error) {
				calls++
				if !strings.Contains(sql, "@project_field_update_permission_ok") || strings.Contains(sql, "INSERT INTO project_field_configurations") {
					t.Fatalf("first query is not permission-only:\n%s", sql)
				}
				return []map[string]string{{"result_kind": "unauthorized"}}, nil
			})
			if !errors.Is(err, ErrUnauthorized) || calls != 1 {
				t.Fatalf("role=%s calls=%d err=%v", role, calls, err)
			}
		})
	}
	t.Run("not found precedes malformed", func(t *testing.T) {
		calls := 0
		_, err := updateProjectFieldConfigurationWithQueries(999, "task", "priority", malformed, domain.User{ID: 88}, func(string) ([]map[string]string, error) {
			calls++
			return []map[string]string{{"result_kind": "not_found"}}, nil
		})
		if !errors.Is(err, ErrNotFound) || calls != 1 {
			t.Fatalf("calls=%d err=%v", calls, err)
		}
	})
	permissionSQL := buildProjectFieldUpdatePermissionSQL(7, domain.User{ID: 9, CompanyRole: domain.CompanyRoleAdmin})
	for _, fragment := range []string{"@project_field_update_actor_active", "status = 'active'", "COALESCE(@project_field_update_actor_active, 0) = 1", "project_permission_matrices", "JSON_EXTRACT", "COALESCE(@project_field_update_permission_ok, 0) = 0", "result_kind"} {
		if !strings.Contains(permissionSQL, fragment) {
			t.Errorf("permission SQL missing %q", fragment)
		}
	}
	t.Run("membership revoked after preflight", func(t *testing.T) {
		calls := 0
		input := UpdateProjectFieldConfigurationInput{ExpectedVersion: 1, Options: DefaultProjectFieldConfigurations(7)[1].Options}
		_, err := updateProjectFieldConfigurationWithQueries(7, "task", "priority", input, domain.User{ID: 8}, func(sql string) ([]map[string]string, error) {
			calls++
			switch calls {
			case 1:
				return []map[string]string{{"result_kind": "allowed"}}, nil
			case 2:
				return []map[string]string{{"result_kind": "success"}}, nil
			case 3:
				if !strings.Contains(sql, "@project_field_permission_ok") || !strings.Contains(sql, "WHERE @project_field_permission_ok = 1") {
					t.Fatalf("main transaction lost permission guard:\n%s", sql)
				}
				return []map[string]string{{"result_kind": "unauthorized"}}, nil
			default:
				t.Fatalf("unexpected query %d", calls)
				return nil, nil
			}
		})
		if !errors.Is(err, ErrUnauthorized) || calls != 3 {
			t.Fatalf("calls=%d err=%v", calls, err)
		}
	})
}

func TestProjectFieldConfigurationHexPayloadIsTSVSafe(t *testing.T) {
	c := DefaultProjectFieldConfigurations(2)[1]
	c.Options = append([]domain.ProjectFieldOption(nil), c.Options...)
	c.Options[0].Label = "quote ' newline\n tab\t slash\\ literal \\n"
	sql, err := buildUpdateProjectFieldConfigurationSQL(2, "task", "priority", UpdateProjectFieldConfigurationInput{ExpectedVersion: 1, Options: c.Options}, domain.User{ID: 3})
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(sql, c.Options[0].Label) || strings.Contains(sql, "quote '") {
		t.Fatalf("raw label leaked into SQL:\n%s", sql)
	}
	if !strings.Contains(sql, "HEX(") || !strings.Contains(sql, "options_hex") {
		t.Fatalf("result options must be hex encoded:\n%s", sql)
	}
	rawOptions, _ := json.Marshal(c.Options)
	rawTSV := "result_kind\tproject_id\ttarget\tfield_key\tfield_type\toptions_hex\tversion\tupdated_by\tcreated_unix_us\tupdated_unix_us\nconfiguration\t2\ttask\tpriority\tsingle-select\t" + hex.EncodeToString(rawOptions) + "\t2\t3\t1788249600123456\t1788249600654321"
	rows := parseTSVRows(rawTSV)
	got, err := projectFieldConfigurationFromRow(rows[0])
	if err != nil || got.Options[0].Label != c.Options[0].Label {
		t.Fatalf("TSV hex roundtrip label=%q err=%v", got.Options[0].Label, err)
	}
}

func TestProjectFieldConfigurationEffectiveJSONCapacityAndBooleans(t *testing.T) {
	c := DefaultProjectFieldConfigurations(2)[1]
	options := append([]domain.ProjectFieldOption(nil), c.Options...)
	for len(options) < 100 {
		index := len(options)
		options = append(options, domain.ProjectFieldOption{ID: fmt.Sprintf("custom-%032x", index), Label: strings.Repeat("界", 128) + fmt.Sprint(index), Color: "blue", Position: index, Active: true})
	}
	// Labels include a suffix, so keep them inside the 128-rune domain limit.
	for index := len(c.Options); index < len(options); index++ {
		options[index].Label = strings.Repeat("界", 125) + fmt.Sprintf("%03d", index)
	}
	raw, _ := json.Marshal(options)
	if len(raw) >= 1048576 {
		t.Fatalf("fixture unexpectedly exceeds configured capacity: %d", len(raw))
	}
	sql, err := buildUpdateProjectFieldConfigurationSQL(2, "task", "priority", UpdateProjectFieldConfigurationInput{ExpectedVersion: 1, Options: options}, domain.User{ID: 3})
	if err != nil {
		t.Fatal(err)
	}
	for _, fragment := range []string{"SET SESSION group_concat_max_len = 1048576", "IF(effective.active, CAST('true' AS JSON), CAST('false' AS JSON))", "IF(effective.built_in, CAST('true' AS JSON), CAST('false' AS JSON))", "LOWER(option_row.label) COLLATE utf8mb4_0900_as_ci"} {
		if !strings.Contains(sql, fragment) {
			t.Errorf("SQL missing %q", fragment)
		}
	}
	upsert := sql[strings.Index(sql, "ON DUPLICATE KEY UPDATE"):]
	if strings.Contains(upsert, "created_at =") {
		t.Fatal("upsert must preserve created_at")
	}
}

func TestProjectFieldConfigurationMySQLIntegration(t *testing.T) {
	dsn := os.Getenv("PM_MYSQL_PROJECT_FIELD_INTEGRATION_DSN")
	if dsn == "" {
		t.Skip("set PM_MYSQL_PROJECT_FIELD_INTEGRATION_DSN to run the live MySQL 8 syntax/roundtrip test")
	}
	mysqlStore, err := NewMySQLCLIStore(dsn)
	if err != nil {
		t.Fatal(err)
	}
	c := DefaultProjectFieldConfigurations(91)[1]
	custom := domain.ProjectFieldOption{ID: "custom-live-referenced", Label: "Live referenced", Color: "blue", Position: len(c.Options), Active: true}
	currentOptions := append(append([]domain.ProjectFieldOption(nil), c.Options...), custom)
	currentJSON, _ := json.Marshal(currentOptions)
	sql, err := buildUpdateProjectFieldConfigurationSQL(91, "task", "priority", UpdateProjectFieldConfigurationInput{ExpectedVersion: 2, Options: c.Options}, domain.User{ID: 92})
	if err != nil {
		t.Fatal(err)
	}
	setup := `CREATE TEMPORARY TABLE projects (id BIGINT PRIMARY KEY, deleted_at DATETIME NULL); CREATE TEMPORARY TABLE users (id BIGINT PRIMARY KEY, status VARCHAR(32), deleted_at DATETIME NULL, company_role VARCHAR(32)); CREATE TEMPORARY TABLE project_members (project_id BIGINT, user_id BIGINT, role VARCHAR(32)); CREATE TEMPORARY TABLE project_field_configurations (id BIGINT AUTO_INCREMENT PRIMARY KEY, project_id BIGINT, target VARCHAR(16), field_key VARCHAR(64), field_type VARCHAR(32), options JSON, version BIGINT, updated_by BIGINT, created_at DATETIME(6) DEFAULT CURRENT_TIMESTAMP(6), updated_at DATETIME(6) DEFAULT CURRENT_TIMESTAMP(6), UNIQUE KEY uniq_test_field (project_id,target,field_key)); CREATE TEMPORARY TABLE tasks (id BIGINT PRIMARY KEY, project_id BIGINT, status VARCHAR(32), priority VARCHAR(128), deleted_at DATETIME NULL, INDEX idx_tasks_project(project_id)); INSERT INTO projects VALUES (91,NULL); INSERT INTO users VALUES (92,'active',NULL,'admin'); INSERT INTO tasks VALUES (1,91,'new','custom-live-referenced',NULL); INSERT INTO project_field_configurations (project_id,target,field_key,field_type,options,version,updated_by) VALUES (91,'task','priority','single-select',CAST(CONVERT(0x` + hex.EncodeToString(currentJSON) + ` USING utf8mb4) AS JSON),2,92);`
	command := mysqlStore.command(setup + sql + ` SELECT HEX(options) AS persisted_options FROM project_field_configurations WHERE project_id=91 AND target='task' AND field_key='priority';`)
	output, err := command.CombinedOutput()
	if err != nil {
		t.Fatalf("mysql: %v: %s", err, output)
	}
	lines := cleanMySQLLines(string(output))
	if len(lines) < 4 {
		t.Fatalf("unexpected mysql output: %q", output)
	}
	persistedHex := splitTSVLine(lines[len(lines)-1])[0]
	persistedJSON, err := hex.DecodeString(persistedHex)
	if err != nil {
		t.Fatal(err)
	}
	var persisted []domain.ProjectFieldOption
	if err := json.Unmarshal(persistedJSON, &persisted); err != nil {
		t.Fatal(err)
	}
	if len(persisted) != len(c.Options)+1 {
		t.Fatalf("persisted=%+v", persisted)
	}
	retained := persisted[len(persisted)-1]
	if retained.ID != custom.ID || retained.Active || retained.Position != len(c.Options) {
		t.Fatalf("retained=%+v", retained)
	}
	for index, option := range persisted {
		if option.Position != index {
			t.Fatalf("option[%d].position=%d", index, option.Position)
		}
	}
}

func TestProjectFieldConfigurationMySQLRangeLockIntegration(t *testing.T) {
	dsn := os.Getenv("PM_MYSQL_PROJECT_FIELD_INTEGRATION_DSN")
	if dsn == "" {
		t.Skip("set PM_MYSQL_PROJECT_FIELD_INTEGRATION_DSN to run the two-connection InnoDB range-lock test")
	}
	mysqlStore, err := NewMySQLCLIStore(dsn)
	if err != nil {
		t.Fatal(err)
	}
	databaseName := fmt.Sprintf("pm_field_lock_%d", time.Now().UnixNano())
	setup := mysqlStore.command("CREATE DATABASE " + databaseName + "; USE " + databaseName + "; CREATE TABLE tasks (id BIGINT AUTO_INCREMENT PRIMARY KEY, project_id BIGINT NOT NULL, deleted_at DATETIME NULL, INDEX idx_tasks_project(project_id)) ENGINE=InnoDB; INSERT INTO tasks(project_id) VALUES(91);")
	if output, err := setup.CombinedOutput(); err != nil {
		t.Fatalf("setup: %v: %s", err, output)
	}
	defer func() {
		output, dropErr := mysqlStore.command("DROP DATABASE " + databaseName).CombinedOutput()
		if dropErr != nil {
			t.Errorf("cleanup: %v: %s", dropErr, output)
		}
	}()
	for name, operation := range map[string]string{"existing row update": "UPDATE tasks SET deleted_at = UTC_TIMESTAMP(6) WHERE id = 1", "same-project insert": "INSERT INTO tasks(project_id) VALUES(91)"} {
		t.Run(name, func(t *testing.T) {
			if output, err := mysqlStore.command("USE " + databaseName + "; DELETE FROM tasks WHERE id <> 1; UPDATE tasks SET deleted_at = NULL WHERE id = 1;").CombinedOutput(); err != nil {
				t.Fatalf("reset fixture: %v: %s", err, output)
			}
			lockSQL := "USE " + databaseName + "; SET TRANSACTION ISOLATION LEVEL REPEATABLE READ; START TRANSACTION; " + projectFieldUsageLockSQL(91, "task", "priority") + "; SELECT 'LOCKED' AS marker; SELECT SLEEP(2); COMMIT;"
			locker := mysqlStore.command(lockSQL)
			locker.Args = append(locker.Args, "--unbuffered")
			stdout, err := locker.StdoutPipe()
			if err != nil {
				t.Fatal(err)
			}
			if err := locker.Start(); err != nil {
				t.Fatal(err)
			}
			scanner := bufio.NewScanner(stdout)
			locked := false
			for scanner.Scan() {
				if strings.TrimSpace(scanner.Text()) == "LOCKED" {
					locked = true
					break
				}
			}
			if !locked {
				t.Fatal("locker did not report lock acquisition")
			}
			started := time.Now()
			output, operationErr := mysqlStore.command("USE " + databaseName + "; " + operation + ";").CombinedOutput()
			elapsed := time.Since(started)
			for scanner.Scan() {
			}
			if err := locker.Wait(); err != nil {
				t.Fatalf("locker: %v", err)
			}
			if operationErr != nil {
				t.Fatalf("contending operation: %v: %s", operationErr, output)
			}
			if elapsed < 1500*time.Millisecond {
				t.Fatalf("operation was not blocked by range lock: %s", elapsed)
			}
		})
	}
}

func TestProjectFieldConfigurationRangeLockIntegrationUsesUnbufferedMySQL(t *testing.T) {
	raw, err := os.ReadFile("project_field_configuration_mysql_test.go")
	if err != nil {
		t.Fatal(err)
	}
	body := string(raw)
	start := strings.Index(body, "func TestProjectFieldConfigurationMySQLRangeLockIntegration(")
	relativeEnd := strings.Index(body[start+1:], "func TestProjectFieldConfigurationRangeLockIntegrationUsesUnbufferedMySQL(")
	if start < 0 || relativeEnd < 0 {
		t.Fatal("cannot locate range-lock integration test body")
	}
	rangeBody := body[start : start+1+relativeEnd]
	if !strings.Contains(rangeBody, `locker.Args = append(locker.Args, "--unbuffered")`) {
		t.Fatal("range-lock holder must use mysql --unbuffered so LOCKED is observable before COMMIT")
	}
}

func TestProjectFieldConfigurationMySQLUsageSQLCoversEveryField(t *testing.T) {
	actor := domain.User{ID: 9}
	for _, configuration := range DefaultProjectFieldConfigurations(3) {
		input := UpdateProjectFieldConfigurationInput{ExpectedVersion: 1, Options: configuration.Options}
		sql, err := buildUpdateProjectFieldConfigurationSQL(3, configuration.Target, configuration.FieldKey, input, actor)
		if err != nil {
			t.Fatalf("%s/%s: %v", configuration.Target, configuration.FieldKey, err)
		}
		want := map[string]string{"task/status": "status", "task/priority": "priority", "bug/type": "bug_type", "bug/severity": "severity", "bug/priority": "priority", "bug/status": "status", "bug/platforms": "platforms_json", "bug/reproducible": "is_reproducible"}[ProjectFieldConfigurationKey(configuration.Target, configuration.FieldKey)]
		if !strings.Contains(sql, want) {
			t.Errorf("%s/%s SQL missing usage column %q", configuration.Target, configuration.FieldKey, want)
		}
		lock := map[string]string{"task": "UPDATE tasks FORCE INDEX (idx_tasks_project) SET id = id", "bug": "UPDATE bugs FORCE INDEX (idx_bugs_project) SET id = id"}[configuration.Target]
		if !strings.Contains(sql, lock) {
			t.Errorf("%s/%s missing searched range lock %q", configuration.Target, configuration.FieldKey, lock)
		}
	}
}

func TestProjectFieldConfigurationLegacyBugSeverity(t *testing.T) {
	for _, tc := range []struct{ name, blocker, critical, want string }{
		{"legacy", "阻塞", "严重", "致命"},
		{"custom", "无法使用", "严重", "无法使用"},
		{"name in use", "阻塞", "致命", "阻塞"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			saved, ok := findProjectFieldConfiguration(DefaultProjectFieldConfigurations(1), "bug", "severity")
			if !ok || saved.Options[0].ID != domain.BugSeverityBlocker {
				t.Fatal("missing built-in severity")
			}
			saved.Version = 3
			saved.Options[0].Label, saved.Options[0].Color = tc.blocker, "purple"
			saved.Options[1].Label = tc.critical
			want := cloneProjectFieldConfiguration(saved)
			want.Options[0].Label = tc.want
			check := func(got domain.ProjectFieldConfiguration, err error) {
				t.Helper()
				if err != nil || got.Version != saved.Version || !reflect.DeepEqual(got.Options, want.Options) {
					t.Fatalf("unexpected severity options %+v, err %v", got, err)
				}
			}

			s := NewMemoryStore()
			key := projectFieldConfigurationStorageKey(1, "bug", "severity")
			s.projectFieldConfigurations[key] = saved
			actor, _ := s.UserByID(2)
			configs, err := s.ListProjectFieldConfigurations(1, actor)
			current, _ := findProjectFieldConfiguration(configs, "bug", "severity")
			check(current, err)
			if s.projectFieldConfigurations[key].Options[0].Label != tc.blocker {
				t.Fatal("reading the configuration mutated stored data")
			}

			raw, err := json.Marshal(saved.Options)
			if err != nil {
				t.Fatal(err)
			}
			row := map[string]string{
				"project_id": "1", "target": "bug", "field_key": "severity", "field_type": saved.FieldType,
				"version": "3", "options": string(raw), "updated_by": "2",
			}
			check(projectFieldConfigurationResultFromRow(row))
			row["created_at"], row["updated_at"] = "2026-09-01 08:00:00", "2026-09-01 09:00:00"
			check(projectFieldConfigurationFromRow(row))
		})
	}
}

func TestProjectFieldConfigurationFromRowStrict(t *testing.T) {
	configuration := DefaultProjectFieldConfigurations(7)[1]
	options, _ := json.Marshal(configuration.Options)
	row := map[string]string{"project_id": "7", "target": "task", "field_key": "priority", "field_type": "single-select", "version": "3", "options": string(options), "updated_by": "17", "created_at": "2026-09-01 08:00:00", "updated_at": "2026-09-01 09:00:00"}
	got, err := projectFieldConfigurationFromRow(row)
	if err != nil {
		t.Fatal(err)
	}
	if got.ProjectID != 7 || got.Version != 3 || got.UpdatedBy != 17 || len(got.Options) != len(configuration.Options) {
		t.Fatalf("unexpected parsed configuration: %+v", got)
	}

	for name, mutate := range map[string]func(map[string]string){
		"json":    func(r map[string]string) { r["options"] = "{" },
		"type":    func(r map[string]string) { r["field_type"] = "text" },
		"version": func(r map[string]string) { r["version"] = "zero" },
		"duplicate": func(r map[string]string) {
			var opts []domain.ProjectFieldOption
			_ = json.Unmarshal([]byte(r["options"]), &opts)
			opts[1].ID = opts[0].ID
			raw, _ := json.Marshal(opts)
			r["options"] = string(raw)
		},
		"unsafe canonical": func(r map[string]string) {
			var opts []domain.ProjectFieldOption
			_ = json.Unmarshal([]byte(r["options"]), &opts)
			opts[0].Color = "#fff"
			raw, _ := json.Marshal(opts)
			r["options"] = string(raw)
		},
	} {
		t.Run(name, func(t *testing.T) {
			clone := map[string]string{}
			for k, v := range row {
				clone[k] = v
			}
			mutate(clone)
			if _, err := projectFieldConfigurationFromRow(clone); !errors.Is(err, ErrInvalidState) {
				t.Fatalf("error = %v", err)
			}
		})
	}
}

func TestListProjectFieldConfigurationsWithQueryOverlayAndErrors(t *testing.T) {
	saved := DefaultProjectFieldConfigurations(4)[1]
	saved.Version = 2
	saved.UpdatedBy = 8
	raw, _ := json.Marshal(saved.Options)
	rows := []map[string]string{{"result_kind": "success"}, {"result_kind": "configuration", "project_id": "4", "target": "task", "field_key": "priority", "field_type": "single-select", "version": "2", "options": string(raw), "updated_by": "8", "created_at": "2026-09-01 08:00:00", "updated_at": "2026-09-01 09:00:00"}}
	got, err := listProjectFieldConfigurationsWithQuery(4, domain.User{ID: 8}, func(string) ([]map[string]string, error) { return rows, nil })
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 8 || got[1].Version != 2 {
		t.Fatalf("overlay = %+v", got)
	}
	got[1].Options[0].Label = "mutated"
	again, err := listProjectFieldConfigurationsWithQuery(4, domain.User{ID: 8}, func(string) ([]map[string]string, error) { return rows, nil })
	if err != nil || again[1].Options[0].Label == "mutated" {
		t.Fatal("list must deep copy")
	}
	unknown := append([]map[string]string(nil), rows...)
	bad := map[string]string{}
	for k, v := range rows[1] {
		bad[k] = v
	}
	bad["field_key"] = "unknown"
	unknown = append(unknown, bad)
	if _, err := listProjectFieldConfigurationsWithQuery(4, domain.User{}, func(string) ([]map[string]string, error) { return unknown, nil }); !errors.Is(err, ErrInvalidState) {
		t.Fatalf("unknown row error = %v", err)
	}
}

func TestUpdateProjectFieldConfigurationWithQueryMapsResults(t *testing.T) {
	current := DefaultProjectFieldConfigurations(5)[1]
	current.ProjectID = 5
	raw, _ := json.Marshal(current.Options)
	row := map[string]string{"project_id": "5", "target": "task", "field_key": "priority", "field_type": "single-select", "version": "1", "options": string(raw), "updated_by": "0", "created_at": "2026-09-01 08:00:00", "updated_at": "2026-09-01 08:00:00"}
	input := UpdateProjectFieldConfigurationInput{ExpectedVersion: 1, Options: current.Options}
	for name, kind := range map[string]string{"notfound": "not_found", "unauthorized": "unauthorized"} {
		t.Run(name, func(t *testing.T) {
			result := map[string]string{"result_kind": kind}
			for k, v := range row {
				result[k] = v
			}
			_, err := updateProjectFieldConfigurationWithQuery(5, "task", "priority", input, domain.User{ID: 8}, func(string) ([]map[string]string, error) { return []map[string]string{result}, nil })
			want := ErrNotFound
			if kind == "unauthorized" {
				want = ErrUnauthorized
			}
			if !errors.Is(err, want) {
				t.Fatalf("error = %v", err)
			}
		})
	}
	t.Run("invalid", func(t *testing.T) {
		_, err := updateProjectFieldConfigurationWithQuery(5, "task", "priority", input, domain.User{ID: 8}, func(string) ([]map[string]string, error) { return []map[string]string{{"result_kind": "invalid"}}, nil })
		if !errors.Is(err, ErrInvalidState) {
			t.Fatalf("error=%v", err)
		}
	})
	t.Run("conflict carries current", func(t *testing.T) {
		result := map[string]string{"result_kind": "conflict"}
		for k, v := range row {
			result[k] = v
		}
		_, err := updateProjectFieldConfigurationWithQuery(5, "task", "priority", input, domain.User{ID: 8}, func(string) ([]map[string]string, error) { return []map[string]string{result}, nil })
		var conflict *ProjectFieldVersionConflict
		if !errors.As(err, &conflict) || !reflect.DeepEqual(conflict.Current.Options, current.Options) || conflict.Current.Version != 1 {
			t.Fatalf("conflict = %#v (%v)", conflict, err)
		}
	})
	t.Run("success", func(t *testing.T) {
		result := map[string]string{"result_kind": "success"}
		for k, v := range row {
			result[k] = v
		}
		result["version"] = "2"
		result["updated_by"] = "8"
		got, err := updateProjectFieldConfigurationWithQuery(5, "task", "priority", input, domain.User{ID: 8}, func(sql string) ([]map[string]string, error) {
			if !strings.Contains(sql, "START TRANSACTION") {
				t.Fatal("missing transaction")
			}
			return []map[string]string{result}, nil
		})
		if err != nil || got.Version != 2 || got.UpdatedBy != 8 {
			t.Fatalf("got=%+v err=%v", got, err)
		}
	})
}

func TestProjectFieldConfigurationRowMetadataTimes(t *testing.T) {
	c := DefaultProjectFieldConfigurations(1)[0]
	raw, _ := json.Marshal(c.Options)
	row := map[string]string{"project_id": "1", "target": "task", "field_key": "status", "field_type": "single-select", "version": "1", "options": string(raw), "updated_by": "2", "created_at": "2026-09-01 08:00:00", "updated_at": "2026-09-01 09:00:00"}
	got, err := projectFieldConfigurationFromRow(row)
	if err != nil {
		t.Fatal(err)
	}
	if got.CreatedAt.IsZero() || got.UpdatedAt.Before(got.CreatedAt) || got.CreatedAt.Location() != time.UTC {
		t.Fatalf("times = %v %v", got.CreatedAt, got.UpdatedAt)
	}
}

func TestWorkflowMatrixMySQLRoundtrip(t *testing.T) {
	dsn := os.Getenv("PM_MYSQL_PROJECT_FIELD_INTEGRATION_DSN")
	if dsn == "" {
		t.Skip("set PM_MYSQL_PROJECT_FIELD_INTEGRATION_DSN to run the live MySQL 8 syntax/roundtrip test")
	}
	mysqlStore, err := NewMySQLCLIStore(dsn)
	if err != nil {
		t.Fatal(err)
	}
	c := DefaultProjectFieldConfigurations(91)[0]
	allowed := []string{"in_progress"}
	c.Options[0].AllowedTransitions = &allowed
	custom := domain.ProjectFieldOption{ID: "custom-live-referenced", Label: "Live referenced", Color: "blue", Position: len(c.Options), Active: true, Semantic: "in_progress"}
	currentOptions := append(append([]domain.ProjectFieldOption(nil), c.Options...), custom)
	currentJSON, _ := json.Marshal(currentOptions)
	sql, err := buildUpdateProjectFieldConfigurationSQL(91, "task", "status", UpdateProjectFieldConfigurationInput{ExpectedVersion: 2, Options: c.Options}, domain.User{ID: 92})
	if err != nil {
		t.Fatal(err)
	}
	setup := `CREATE TEMPORARY TABLE projects (id BIGINT PRIMARY KEY, deleted_at DATETIME NULL); CREATE TEMPORARY TABLE users (id BIGINT PRIMARY KEY, status VARCHAR(32), deleted_at DATETIME NULL, company_role VARCHAR(32)); CREATE TEMPORARY TABLE project_members (project_id BIGINT, user_id BIGINT, role VARCHAR(32)); CREATE TEMPORARY TABLE project_field_configurations (id BIGINT AUTO_INCREMENT PRIMARY KEY, project_id BIGINT, target VARCHAR(16), field_key VARCHAR(64), field_type VARCHAR(32), options JSON, version BIGINT, updated_by BIGINT, created_at DATETIME(6) DEFAULT CURRENT_TIMESTAMP(6), updated_at DATETIME(6) DEFAULT CURRENT_TIMESTAMP(6), UNIQUE KEY uniq_test_field (project_id,target,field_key)); CREATE TEMPORARY TABLE tasks (id BIGINT PRIMARY KEY, project_id BIGINT, status VARCHAR(32), priority VARCHAR(128), deleted_at DATETIME NULL, INDEX idx_tasks_project(project_id)); INSERT INTO projects VALUES (91,NULL); INSERT INTO users VALUES (92,'active',NULL,'admin'); INSERT INTO tasks VALUES (1,91,'custom-live-referenced','P2',NULL); INSERT INTO project_field_configurations (project_id,target,field_key,field_type,options,version,updated_by) VALUES (91,'task','status','single-select',CAST(CONVERT(0x` + hex.EncodeToString(currentJSON) + ` USING utf8mb4) AS JSON),2,92);`
	command := mysqlStore.command(setup + sql + ` SELECT HEX(options) AS persisted_options FROM project_field_configurations WHERE project_id=91 AND target='task' AND field_key='status';`)
	output, err := command.CombinedOutput()
	if err != nil {
		t.Fatalf("mysql: %v: %s", err, output)
	}
	lines := cleanMySQLLines(string(output))
	if len(lines) < 4 {
		t.Fatalf("unexpected mysql output: %q", output)
	}
	persistedHex := splitTSVLine(lines[len(lines)-1])[0]
	persistedJSON, err := hex.DecodeString(persistedHex)
	if err != nil {
		t.Fatal(err)
	}
	var persisted []domain.ProjectFieldOption
	if err := json.Unmarshal(persistedJSON, &persisted); err != nil {
		t.Fatal(err)
	}
	if len(persisted) != len(c.Options)+1 {
		t.Fatalf("persisted=%+v", persisted)
	}
	if persisted[0].AllowedTransitions == nil || len(*persisted[0].AllowedTransitions) != 1 || (*persisted[0].AllowedTransitions)[0] != "in_progress" {
		t.Fatalf("workflow rules lost: %+v", persisted[0])
	}
	retained := persisted[len(persisted)-1]
	if retained.ID != custom.ID || retained.Active || retained.Position != len(c.Options) {
		t.Fatalf("retained=%+v", retained)
	}
	for index, option := range persisted {
		if option.Position != index {
			t.Fatalf("option[%d].position=%d", index, option.Position)
		}
	}
}
