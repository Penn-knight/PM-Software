package store

import (
	"bytes"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"reflect"
	"strconv"
	"strings"
	"time"

	"project-management-system/backend/internal/domain"
)

var _ ProjectFieldConfigurationStore = (*MySQLCLIStore)(nil)
var _ Store = (*MemoryStore)(nil)
var _ Store = (*MySQLCLIStore)(nil)

const projectFieldConfigurationSelectColumns = "project_id, target, field_key, field_type, options, version, updated_by, created_at, updated_at"

type projectFieldQuery func(string) ([]map[string]string, error)

func (store *MySQLCLIStore) ListProjectFieldConfigurations(projectID int64, actor domain.User) ([]domain.ProjectFieldConfiguration, error) {
	return listProjectFieldConfigurationsWithQuery(projectID, actor, store.queryRows)
}

func (store *MySQLCLIStore) UpdateProjectFieldConfiguration(projectID int64, target, fieldKey string, input UpdateProjectFieldConfigurationInput, actor domain.User) (domain.ProjectFieldConfiguration, error) {
	if (target == "task" || target == "bug") && fieldKey == "status" {
		return domain.ProjectFieldConfiguration{}, ErrUnauthorized
	}
	saved, err := updateProjectFieldConfigurationWithQueries(projectID, target, fieldKey, input, actor, store.queryRows)
	if err == nil && target == "task" {
		store.appendActivity(projectID, actor.ID, "task_field", 0, "updated", "", taskFieldActivityName(fieldKey))
	}
	return saved, err
}

func updateProjectFieldConfigurationWithQueries(projectID int64, target, fieldKey string, input UpdateProjectFieldConfigurationInput, actor domain.User, query projectFieldQuery) (domain.ProjectFieldConfiguration, error) {
	if err := checkProjectFieldUpdatePermissionWithQuery(projectID, actor, query); err != nil {
		return domain.ProjectFieldConfiguration{}, err
	}
	configurations, err := listProjectFieldConfigurationsWithQuery(projectID, actor, query)
	if err != nil {
		return domain.ProjectFieldConfiguration{}, err
	}
	var current domain.ProjectFieldConfiguration
	for _, configuration := range configurations {
		if configuration.Target == target && configuration.FieldKey == fieldKey {
			current = configuration
			break
		}
	}
	if current.Target == "" {
		return domain.ProjectFieldConfiguration{}, ErrInvalidState
	}
	if input.ExpectedVersion != current.Version {
		return domain.ProjectFieldConfiguration{}, &ProjectFieldVersionConflict{Current: cloneProjectFieldConfiguration(current)}
	}

	candidate := UpdateProjectFieldConfigurationInput{ExpectedVersion: input.ExpectedVersion, Options: append([]domain.ProjectFieldOption(nil), input.Options...)}
	normalized, err := NormalizeProjectFieldConfigurationUpdateAgainst(current, candidate)
	if err != nil {
		return domain.ProjectFieldConfiguration{}, err
	}
	normalized.workflowUpdate = changesWorkflowTransitions(current, normalized.Options)
	return updateProjectFieldConfigurationWithQuery(projectID, target, fieldKey, normalized, actor, query)
}

func buildProjectFieldUpdatePermissionSQL(projectID int64, actor domain.User) string {
	return strings.Join([]string{
		"SET time_zone = '+00:00'",
		"START TRANSACTION",
		fmt.Sprintf("SET @project_field_update_project_exists = EXISTS(SELECT 1 FROM projects WHERE id = %d AND deleted_at IS NULL)", projectID),
		fmt.Sprintf("SET @project_field_update_actor_active = EXISTS(SELECT 1 FROM users WHERE id = %d AND status = 'active' AND deleted_at IS NULL)", actor.ID),
		fmt.Sprintf("SET @project_field_update_company_role = (SELECT company_role FROM users WHERE id = %d AND status = 'active' AND deleted_at IS NULL LIMIT 1)", actor.ID),
		fmt.Sprintf("SET @project_field_update_member_role = (SELECT role FROM project_members WHERE project_id = %d AND user_id = %d LIMIT 1)", projectID, actor.ID),
		fmt.Sprintf("SET @project_field_update_permission_ok = IF(COALESCE(@project_field_update_actor_active, 0) = 1 AND COALESCE(@project_field_update_project_exists, 0) = 1 AND %s, 1, 0)", projectGrantSQL(projectID, "@project_field_update_company_role", "@project_field_update_member_role", "field:manage", "@project_field_update_company_role IN ('admin','super_admin') OR @project_field_update_member_role='owner'")),
		"SELECT CASE WHEN COALESCE(@project_field_update_project_exists, 0) = 0 THEN 'not_found' WHEN COALESCE(@project_field_update_permission_ok, 0) = 0 THEN 'unauthorized' ELSE 'allowed' END AS result_kind",
		"COMMIT",
	}, ";\n") + ";"
}

func checkProjectFieldUpdatePermissionWithQuery(projectID int64, actor domain.User, query projectFieldQuery) error {
	rows, err := query(buildProjectFieldUpdatePermissionSQL(projectID, actor))
	if err != nil {
		return normalizeMySQLError(err)
	}
	if len(rows) != 1 {
		return ErrInvalidState
	}
	switch rows[0]["result_kind"] {
	case "allowed":
		return nil
	case "not_found":
		return ErrNotFound
	case "unauthorized":
		return ErrUnauthorized
	default:
		return ErrInvalidState
	}
}

func buildListProjectFieldConfigurationsSQL(projectID int64, actor domain.User) string {
	return strings.Join([]string{
		"SET time_zone = '+00:00'",
		"START TRANSACTION",
		fmt.Sprintf("SET @project_field_project_exists = EXISTS(SELECT 1 FROM projects WHERE id = %d AND deleted_at IS NULL)", projectID),
		fmt.Sprintf("SET @project_field_actor_active = EXISTS(SELECT 1 FROM users WHERE id = %d AND status = 'active' AND deleted_at IS NULL)", actor.ID),
		fmt.Sprintf("SET @project_field_company_role = (SELECT company_role FROM users WHERE id = %d AND status = 'active' AND deleted_at IS NULL LIMIT 1)", actor.ID),
		fmt.Sprintf("SET @project_field_member_role = (SELECT role FROM project_members WHERE project_id = %d AND user_id = %d LIMIT 1)", projectID, actor.ID),
		fmt.Sprintf("SET @project_field_permission_ok = IF(COALESCE(@project_field_actor_active, 0) = 1 AND COALESCE(@project_field_project_exists, 0) = 1 AND %s, 1, 0)", projectGrantSQL(projectID, "@project_field_company_role", "@project_field_member_role", "policy:project-view", "TRUE")),
		fmt.Sprintf("SELECT result_kind, project_id, target, field_key, field_type, options_hex, version, updated_by, created_unix_us, updated_unix_us FROM (SELECT 0 AS row_order, CASE WHEN COALESCE(@project_field_project_exists, 0) = 0 THEN 'not_found' WHEN COALESCE(@project_field_permission_ok, 0) = 0 THEN 'unauthorized' ELSE 'success' END AS result_kind, %d AS project_id, '' AS target, '' AS field_key, '' AS field_type, '' AS options_hex, 0 AS version, 0 AS updated_by, 0 AS created_unix_us, 0 AS updated_unix_us UNION ALL SELECT 1 AS row_order, 'configuration', project_id, target, field_key, field_type, HEX(options), version, updated_by, CAST(UNIX_TIMESTAMP(created_at) * 1000000 AS UNSIGNED), CAST(UNIX_TIMESTAMP(updated_at) * 1000000 AS UNSIGNED) FROM project_field_configurations WHERE project_id = %d AND @project_field_permission_ok = 1) AS project_field_rows ORDER BY row_order, target, field_key", projectID, projectID),
		"COMMIT",
	}, ";\n") + ";"
}

func buildUpdateProjectFieldConfigurationSQL(projectID int64, target, fieldKey string, input UpdateProjectFieldConfigurationInput, actor domain.User) (string, error) {
	defaults, ok := defaultProjectFieldConfiguration(target, fieldKey)
	if !ok || projectID <= 0 || actor.ID <= 0 || input.ExpectedVersion <= 0 {
		return "", ErrInvalidState
	}
	// Callers normalize against the saved canonical document. Validating here as
	// well keeps this exported-to-tests builder safe when used independently.
	if _, err := NormalizeProjectFieldConfigurationUpdateAgainst(defaults, input); err != nil {
		// Existing custom IDs can only be validated against a saved row, so permit
		// them here after strict shape validation in validateProjectFieldOptions.
		if err := validateProjectFieldOptionsShape(target, fieldKey, input.Options); err != nil {
			return "", err
		}
	}
	optionsJSON, err := json.Marshal(input.Options)
	if err != nil {
		return "", ErrInvalidState
	}
	defaultJSON, _ := json.Marshal(defaults.Options)
	submittedJSONSQL := projectFieldHexJSON(optionsJSON)
	defaultJSONSQL := projectFieldHexJSON(defaultJSON)
	usageLock := projectFieldUsageLockSQL(projectID, target, fieldKey)
	usageCollect := projectFieldUsageCollectSQL(projectID, target, fieldKey)
	jsonColumns := "COLUMNS(id VARCHAR(128) PATH '$.id', label VARCHAR(512) PATH '$.label', color VARCHAR(32) PATH '$.color', position INT PATH '$.position', active BOOLEAN PATH '$.active', semantic VARCHAR(32) PATH '$.semantic' NULL ON EMPTY, built_in BOOLEAN PATH '$.built_in', allowed_transitions JSON PATH '$.allowed_transitions' NULL ON EMPTY)"
	effectiveSQL := fmt.Sprintf("SELECT CAST(CONCAT('[', GROUP_CONCAT(JSON_OBJECT('id', effective.id, 'label', effective.label, 'color', effective.color, 'position', effective.position, 'active', IF(effective.active, CAST('true' AS JSON), CAST('false' AS JSON)), 'semantic', COALESCE(effective.semantic, ''), 'built_in', IF(effective.built_in, CAST('true' AS JSON), CAST('false' AS JSON)), 'allowed_transitions', effective.allowed_transitions) ORDER BY effective.position SEPARATOR ','), ']') AS JSON) INTO @project_field_effective_options FROM (SELECT submitted.id, submitted.label, submitted.color, submitted.position, submitted.active, submitted.semantic, submitted.built_in, submitted.allowed_transitions FROM JSON_TABLE(@project_field_submitted_options, '$[*]' %s) AS submitted UNION ALL SELECT current_option.id, current_option.label, current_option.color, JSON_LENGTH(@project_field_submitted_options) + ROW_NUMBER() OVER (ORDER BY current_option.position) - 1, FALSE, current_option.semantic, FALSE, current_option.allowed_transitions FROM JSON_TABLE(@project_field_current_options, '$[*]' %s) AS current_option WHERE current_option.built_in = FALSE AND NOT EXISTS (SELECT 1 FROM JSON_TABLE(@project_field_submitted_options, '$[*]' %s) AS submitted_id WHERE submitted_id.id = current_option.id) AND JSON_CONTAINS(@project_field_used_option_ids, JSON_QUOTE(current_option.id)) = 1) AS effective", jsonColumns, jsonColumns, jsonColumns)
	permissionCode := "field:manage"
	if input.workflowUpdate {
		permissionCode = "admin:workflow"
	}
	parts := []string{
		"SET time_zone = '+00:00'",
		"SET SESSION group_concat_max_len = 1048576",
		"SET TRANSACTION ISOLATION LEVEL REPEATABLE READ",
		"START TRANSACTION",
		"SET @project_field_project_id = NULL, @project_field_actor_id = NULL, @project_field_actor_active = 0, @project_field_company_role = NULL, @project_field_member_role = NULL, @project_field_saved_version = NULL, @project_field_saved_options = NULL",
		fmt.Sprintf("SELECT id INTO @project_field_project_id FROM projects WHERE id = %d AND deleted_at IS NULL FOR UPDATE", projectID),
		fmt.Sprintf("SELECT id, company_role INTO @project_field_actor_id, @project_field_company_role FROM users WHERE id = %d AND status = 'active' AND deleted_at IS NULL FOR UPDATE", actor.ID),
		"SET @project_field_actor_active = IF(@project_field_actor_id IS NULL, 0, 1)",
		fmt.Sprintf("SELECT role INTO @project_field_member_role FROM project_members WHERE project_id = %d AND user_id = %d FOR UPDATE", projectID, actor.ID),
		fmt.Sprintf("SET @project_field_permission_ok = IF(COALESCE(@project_field_actor_active, 0) = 1 AND @project_field_project_id IS NOT NULL AND %s, 1, 0)", projectGrantSQL(projectID, "@project_field_company_role", "@project_field_member_role", permissionCode, "@project_field_company_role IN ('admin','super_admin') OR @project_field_member_role='owner'")),
		fmt.Sprintf("SELECT version, options INTO @project_field_saved_version, @project_field_saved_options FROM project_field_configurations WHERE project_id = %d AND target = %s AND field_key = %s FOR UPDATE", projectID, projectFieldSQLLiteral(target), projectFieldSQLLiteral(fieldKey)),
		fmt.Sprintf("SET @project_field_current_version = COALESCE(@project_field_saved_version, 1), @project_field_current_options = COALESCE(@project_field_saved_options, %s), @project_field_submitted_options = %s, @project_field_expected_version = %d", defaultJSONSQL, submittedJSONSQL, input.ExpectedVersion),
		usageLock,
		usageCollect,
		effectiveSQL,
		fmt.Sprintf("SELECT COUNT(*), COUNT(DISTINCT option_row.id), COUNT(DISTINCT LOWER(option_row.label) COLLATE utf8mb4_0900_as_ci), SUM(option_row.active), MIN(option_row.position), MAX(option_row.position), COUNT(DISTINCT option_row.position) INTO @project_field_option_count, @project_field_id_count, @project_field_label_count, @project_field_active_count, @project_field_min_position, @project_field_max_position, @project_field_position_count FROM JSON_TABLE(@project_field_effective_options, '$[*]' %s) AS option_row", jsonColumns),
		"SET @project_field_options_valid = (@project_field_option_count BETWEEN 1 AND 100 AND @project_field_id_count = @project_field_option_count AND @project_field_label_count = @project_field_option_count AND @project_field_active_count > 0 AND @project_field_min_position = 0 AND @project_field_max_position = @project_field_option_count - 1 AND @project_field_position_count = @project_field_option_count)",
		"SET @project_field_version_ok = (@project_field_expected_version = @project_field_current_version)",
		fmt.Sprintf("INSERT INTO project_field_configurations (project_id, target, field_key, field_type, options, version, updated_by, updated_at) SELECT %d, %s, %s, %s, @project_field_effective_options, @project_field_current_version + 1, %d, UTC_TIMESTAMP(6) WHERE @project_field_permission_ok = 1 AND @project_field_version_ok = 1 AND @project_field_options_valid = 1 ON DUPLICATE KEY UPDATE field_type = VALUES(field_type), options = VALUES(options), version = VALUES(version), updated_by = VALUES(updated_by), updated_at = UTC_TIMESTAMP(6)", projectID, projectFieldSQLLiteral(target), projectFieldSQLLiteral(fieldKey), projectFieldSQLLiteral(defaults.FieldType), actor.ID),
		"SET @project_field_result_field_type = NULL, @project_field_result_options_hex = NULL, @project_field_result_version = NULL, @project_field_result_updated_by = NULL, @project_field_result_created_unix_us = NULL, @project_field_result_updated_unix_us = NULL",
		fmt.Sprintf("SELECT field_type, HEX(options), version, updated_by, CAST(UNIX_TIMESTAMP(created_at) * 1000000 AS UNSIGNED), CAST(UNIX_TIMESTAMP(updated_at) * 1000000 AS UNSIGNED) INTO @project_field_result_field_type, @project_field_result_options_hex, @project_field_result_version, @project_field_result_updated_by, @project_field_result_created_unix_us, @project_field_result_updated_unix_us FROM project_field_configurations WHERE project_id = %d AND target = %s AND field_key = %s LIMIT 1", projectID, projectFieldSQLLiteral(target), projectFieldSQLLiteral(fieldKey)),
		fmt.Sprintf("SELECT CASE WHEN @project_field_project_id IS NULL THEN 'not_found' WHEN COALESCE(@project_field_permission_ok, 0) = 0 THEN 'unauthorized' WHEN @project_field_version_ok = 0 THEN 'conflict' WHEN @project_field_options_valid = 0 THEN 'invalid' ELSE 'success' END AS result_kind, %d AS project_id, %s AS target, %s AS field_key, COALESCE(@project_field_result_field_type, %s) AS field_type, CASE WHEN @project_field_permission_ok = 1 AND @project_field_version_ok = 1 AND @project_field_options_valid = 1 THEN @project_field_result_options_hex ELSE COALESCE(@project_field_result_options_hex, HEX(@project_field_current_options)) END AS options_hex, CASE WHEN @project_field_permission_ok = 1 AND @project_field_version_ok = 1 AND @project_field_options_valid = 1 THEN @project_field_result_version ELSE @project_field_current_version END AS version, COALESCE(@project_field_result_updated_by, 0) AS updated_by, COALESCE(@project_field_result_created_unix_us, 0) AS created_unix_us, COALESCE(@project_field_result_updated_unix_us, 0) AS updated_unix_us", projectID, projectFieldSQLLiteral(target), projectFieldSQLLiteral(fieldKey), projectFieldSQLLiteral(defaults.FieldType)),
		"COMMIT",
	}
	return strings.Join(parts, ";\n") + ";", nil
}

func projectFieldUsageLockSQL(projectID int64, target, fieldKey string) string {
	if target == "task" {
		return fmt.Sprintf("UPDATE tasks FORCE INDEX (idx_tasks_project) SET id = id WHERE project_id = %d AND deleted_at IS NULL ORDER BY id", projectID)
	}
	return fmt.Sprintf("UPDATE bugs FORCE INDEX (idx_bugs_project) SET id = id WHERE project_id = %d AND deleted_at IS NULL ORDER BY id", projectID)
}

func projectFieldUsageCollectSQL(projectID int64, target, fieldKey string) string {
	var source string
	if target == "task" {
		source = fmt.Sprintf("SELECT DISTINCT %s AS option_id FROM tasks WHERE project_id = %d AND deleted_at IS NULL", fieldKey, projectID)
	} else if fieldKey == "platforms" {
		source = fmt.Sprintf("SELECT DISTINCT platform.option_id FROM bugs JOIN JSON_TABLE(bugs.platforms_json, '$[*]' COLUMNS(option_id VARCHAR(128) PATH '$')) AS platform WHERE bugs.project_id = %d AND bugs.deleted_at IS NULL", projectID)
	} else if fieldKey == "reproducible" {
		source = fmt.Sprintf("SELECT DISTINCT IF(is_reproducible = 1, 'true', 'false') AS option_id FROM bugs WHERE project_id = %d AND deleted_at IS NULL", projectID)
	} else {
		column := map[string]string{"type": "bug_type", "severity": "severity", "priority": "priority", "status": "status"}[fieldKey]
		source = fmt.Sprintf("SELECT DISTINCT %s AS option_id FROM bugs WHERE project_id = %d AND deleted_at IS NULL", column, projectID)
	}
	return fmt.Sprintf("SELECT COALESCE(CAST(CONCAT('[', GROUP_CONCAT(JSON_QUOTE(option_id) ORDER BY option_id SEPARATOR ','), ']') AS JSON), JSON_ARRAY()) INTO @project_field_used_option_ids FROM (%s) AS used_options", source)
}

func projectFieldHexJSON(raw []byte) string {
	return "CAST(CONVERT(0x" + hex.EncodeToString(raw) + " USING utf8mb4) AS JSON)"
}

// buildProjectFieldOptionGuardSQL returns a predicate that couples a work-item
// mutation to the exact configuration version read by the caller. A saved
// configuration is inspected with JSON_TABLE in the same SQL statement as the
// mutation; the untouched version-1 default is guarded by absence of a saved
// row, so a concurrent first configuration write makes the mutation affect no
// rows instead of accepting stale defaults.
func buildProjectFieldOptionGuardSQL(configuration domain.ProjectFieldConfiguration, optionID string, allowUnchanged bool, workColumn string) (string, error) {
	columns := map[string]bool{"status": true, "priority": true, "bug_type": true, "severity": true}
	if configuration.ProjectID <= 0 || !columns[workColumn] {
		return "", ErrInvalidState
	}
	defaults, ok := defaultProjectFieldConfiguration(configuration.Target, configuration.FieldKey)
	if !ok || configuration.FieldType != defaults.FieldType || configuration.Version <= 0 {
		return "", ErrInvalidState
	}
	// Work-item columns and JSON_TABLE can inherit different collations.
	// An explicit binary collation keeps stable option IDs exact in both cases.
	idSQL := "CONVERT(0x" + hex.EncodeToString([]byte(optionID)) + " USING utf8mb4) COLLATE utf8mb4_bin"
	selection := "FALSE"
	if allowUnchanged {
		selection = workColumn + " = " + idSQL
	}
	key := fmt.Sprintf("project_id = %d AND target = %s AND field_key = %s", configuration.ProjectID, projectFieldSQLLiteral(configuration.Target), projectFieldSQLLiteral(configuration.FieldKey))
	if configuration.Version == 1 {
		if _, active := ResolveProjectFieldOption([]domain.ProjectFieldConfiguration{configuration}, configuration.Target, configuration.FieldKey, optionID, false); active {
			selection += " OR TRUE"
		}
		return "(NOT EXISTS(SELECT 1 FROM project_field_configurations WHERE " + key + ") AND (" + selection + "))", nil
	}
	activeSelection := fmt.Sprintf("EXISTS(SELECT 1 FROM project_field_configurations AS active_configuration JOIN JSON_TABLE(active_configuration.options, '$[*]' COLUMNS(id VARCHAR(128) PATH '$.id', active BOOLEAN PATH '$.active')) AS option_row WHERE active_configuration.%s AND active_configuration.version = %d AND option_row.id = %s AND option_row.active = TRUE)", key, configuration.Version, idSQL)
	return fmt.Sprintf("(EXISTS(SELECT 1 FROM project_field_configurations AS version_configuration WHERE version_configuration.%s AND version_configuration.version = %d) AND (%s OR %s))", key, configuration.Version, selection, activeSelection), nil
}

func findProjectFieldConfiguration(configurations []domain.ProjectFieldConfiguration, target, fieldKey string) (domain.ProjectFieldConfiguration, bool) {
	for _, configuration := range configurations {
		if configuration.Target == target && configuration.FieldKey == fieldKey {
			return configuration, true
		}
	}
	return domain.ProjectFieldConfiguration{}, false
}

func executeProjectFieldGuardedUpdate(sql string, query projectFieldQuery) error {
	rows, err := query(strings.TrimSuffix(strings.TrimSpace(sql), ";") + "; SELECT ROW_COUNT() AS affected;")
	if err != nil {
		return normalizeMySQLError(err)
	}
	if len(rows) != 1 || toInt64(rows[0]["affected"]) != 1 {
		return ErrInvalidState
	}
	return nil
}

func buildProjectFieldVersionGuardSQL(configuration domain.ProjectFieldConfiguration) (string, error) {
	defaults, ok := defaultProjectFieldConfiguration(configuration.Target, configuration.FieldKey)
	if !ok || configuration.ProjectID <= 0 || configuration.FieldType != defaults.FieldType || configuration.Version <= 0 {
		return "", ErrInvalidState
	}
	key := fmt.Sprintf("project_id = %d AND target = %s AND field_key = %s", configuration.ProjectID, projectFieldSQLLiteral(configuration.Target), projectFieldSQLLiteral(configuration.FieldKey))
	if configuration.Version == 1 {
		return "NOT EXISTS(SELECT 1 FROM project_field_configurations WHERE " + key + ")", nil
	}
	return fmt.Sprintf("EXISTS(SELECT 1 FROM project_field_configurations WHERE %s AND version = %d)", key, configuration.Version), nil
}

func projectFieldSQLLiteral(value string) string {
	registry := map[string]string{
		"task": "'task'", "bug": "'bug'", "status": "'status'", "priority": "'priority'",
		"type": "'type'", "severity": "'severity'", "reproducible": "'reproducible'", "platforms": "'platforms'",
		"single-select": "'single-select'", "multi-select": "'multi-select'", "boolean": "'boolean'",
	}
	return registry[value]
}

func projectFieldConfigurationFromRow(row map[string]string) (domain.ProjectFieldConfiguration, error) {
	projectID, err := strictPositiveInt64(row["project_id"])
	if err != nil {
		return domain.ProjectFieldConfiguration{}, ErrInvalidState
	}
	version, err := strictPositiveInt64(row["version"])
	if err != nil {
		return domain.ProjectFieldConfiguration{}, ErrInvalidState
	}
	updatedBy, err := strconv.ParseInt(row["updated_by"], 10, 64)
	if err != nil || updatedBy < 0 {
		return domain.ProjectFieldConfiguration{}, ErrInvalidState
	}
	defaults, ok := defaultProjectFieldConfiguration(row["target"], row["field_key"])
	if !ok || row["field_type"] != defaults.FieldType {
		return domain.ProjectFieldConfiguration{}, ErrInvalidState
	}
	optionsText := row["options"]
	if encoded := row["options_hex"]; encoded != "" {
		decoded, err := hex.DecodeString(encoded)
		if err != nil {
			return domain.ProjectFieldConfiguration{}, ErrInvalidState
		}
		optionsText = string(decoded)
	}
	var options []domain.ProjectFieldOption
	decoder := json.NewDecoder(bytes.NewBufferString(optionsText))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&options); err != nil {
		return domain.ProjectFieldConfiguration{}, ErrInvalidState
	}
	var trailing any
	if err := decoder.Decode(&trailing); err != io.EOF {
		return domain.ProjectFieldConfiguration{}, ErrInvalidState
	}
	configuration := domain.ProjectFieldConfiguration{ProjectID: projectID, Target: row["target"], FieldKey: row["field_key"], FieldType: row["field_type"], Version: version, Options: options, UpdatedBy: updatedBy}
	normalized, err := NormalizeProjectFieldConfigurationUpdateAgainst(configuration, UpdateProjectFieldConfigurationInput{ExpectedVersion: version, Options: append([]domain.ProjectFieldOption(nil), options...)})
	if err != nil || !reflect.DeepEqual(normalized.Options, options) {
		return domain.ProjectFieldConfiguration{}, ErrInvalidState
	}
	configuration.CreatedAt, err = strictProjectFieldTime(row, "created_at", "created_unix_us")
	if err != nil {
		return domain.ProjectFieldConfiguration{}, ErrInvalidState
	}
	configuration.UpdatedAt, err = strictProjectFieldTime(row, "updated_at", "updated_unix_us")
	if err != nil || configuration.UpdatedAt.Before(configuration.CreatedAt) {
		return domain.ProjectFieldConfiguration{}, ErrInvalidState
	}
	upgradeBugSeverityLabel(&configuration)
	return configuration, nil
}

func listProjectFieldConfigurationsWithQuery(projectID int64, actor domain.User, query projectFieldQuery) ([]domain.ProjectFieldConfiguration, error) {
	rows, err := query(buildListProjectFieldConfigurationsSQL(projectID, actor))
	if err != nil {
		return nil, normalizeMySQLError(err)
	}
	marker := ""
	configurationRows := make([]map[string]string, 0, len(rows))
	for _, row := range rows {
		switch row["result_kind"] {
		case "success", "not_found", "unauthorized":
			if marker != "" {
				return nil, ErrInvalidState
			}
			marker = row["result_kind"]
		case "configuration":
			configurationRows = append(configurationRows, row)
		default:
			return nil, ErrInvalidState
		}
	}
	if marker == "" {
		return nil, ErrInvalidState
	}
	if marker == "not_found" {
		if len(configurationRows) != 0 {
			return nil, ErrInvalidState
		}
		return nil, ErrNotFound
	}
	if marker == "unauthorized" {
		if len(configurationRows) != 0 {
			return nil, ErrInvalidState
		}
		return nil, ErrUnauthorized
	}
	configurations := DefaultProjectFieldConfigurations(projectID)
	indexes := make(map[string]int, len(configurations))
	for index, configuration := range configurations {
		indexes[ProjectFieldConfigurationKey(configuration.Target, configuration.FieldKey)] = index
	}
	seen := make(map[string]struct{}, len(configurationRows))
	for _, row := range configurationRows {
		configuration, err := projectFieldConfigurationFromRow(row)
		if err != nil || configuration.ProjectID != projectID {
			return nil, ErrInvalidState
		}
		key := ProjectFieldConfigurationKey(configuration.Target, configuration.FieldKey)
		index, ok := indexes[key]
		if !ok {
			return nil, ErrInvalidState
		}
		if _, duplicate := seen[key]; duplicate {
			return nil, ErrInvalidState
		}
		seen[key] = struct{}{}
		configurations[index] = cloneProjectFieldConfiguration(configuration)
	}
	return configurations, nil
}

func updateProjectFieldConfigurationWithQuery(projectID int64, target, fieldKey string, input UpdateProjectFieldConfigurationInput, actor domain.User, query projectFieldQuery) (domain.ProjectFieldConfiguration, error) {
	sql, err := buildUpdateProjectFieldConfigurationSQL(projectID, target, fieldKey, input, actor)
	if err != nil {
		return domain.ProjectFieldConfiguration{}, err
	}
	rows, err := query(sql)
	if err != nil {
		return domain.ProjectFieldConfiguration{}, normalizeMySQLError(err)
	}
	if len(rows) != 1 {
		return domain.ProjectFieldConfiguration{}, ErrInvalidState
	}
	row := rows[0]
	switch row["result_kind"] {
	case "not_found":
		return domain.ProjectFieldConfiguration{}, ErrNotFound
	case "unauthorized":
		return domain.ProjectFieldConfiguration{}, ErrUnauthorized
	case "conflict":
		current, parseErr := projectFieldConfigurationResultFromRow(row)
		if parseErr != nil {
			return domain.ProjectFieldConfiguration{}, parseErr
		}
		return domain.ProjectFieldConfiguration{}, &ProjectFieldVersionConflict{Current: cloneProjectFieldConfiguration(current)}
	case "success":
		return projectFieldConfigurationResultFromRow(row)
	case "invalid":
		return domain.ProjectFieldConfiguration{}, ErrInvalidState
	default:
		return domain.ProjectFieldConfiguration{}, ErrInvalidState
	}
}

func projectFieldConfigurationResultFromRow(row map[string]string) (domain.ProjectFieldConfiguration, error) {
	if (row["created_at"] != "" && row["updated_at"] != "") || (row["created_unix_us"] != "" && row["created_unix_us"] != "0") {
		return projectFieldConfigurationFromRow(row)
	}
	defaults, ok := defaultProjectFieldConfiguration(row["target"], row["field_key"])
	if !ok {
		return domain.ProjectFieldConfiguration{}, ErrInvalidState
	}
	projectID, err := strictPositiveInt64(row["project_id"])
	if err != nil {
		return domain.ProjectFieldConfiguration{}, ErrInvalidState
	}
	version, err := strictPositiveInt64(row["version"])
	if err != nil {
		return domain.ProjectFieldConfiguration{}, ErrInvalidState
	}
	var options []domain.ProjectFieldOption
	optionsText := row["options"]
	if row["options_hex"] != "" {
		decoded, decodeErr := hex.DecodeString(row["options_hex"])
		if decodeErr != nil {
			return domain.ProjectFieldConfiguration{}, ErrInvalidState
		}
		optionsText = string(decoded)
	}
	if err := json.Unmarshal([]byte(optionsText), &options); err != nil {
		return domain.ProjectFieldConfiguration{}, ErrInvalidState
	}
	current := defaults
	current.ProjectID, current.Version, current.Options = projectID, version, options
	current.UpdatedBy, _ = strconv.ParseInt(row["updated_by"], 10, 64)
	normalized, err := NormalizeProjectFieldConfigurationUpdateAgainst(current, UpdateProjectFieldConfigurationInput{ExpectedVersion: version, Options: options})
	if err != nil || !reflect.DeepEqual(normalized.Options, options) {
		return domain.ProjectFieldConfiguration{}, ErrInvalidState
	}
	upgradeBugSeverityLabel(&current)
	return current, nil
}

func validateProjectFieldOptionsShape(target, fieldKey string, options []domain.ProjectFieldOption) error {
	if len(options) < 1 || len(options) > 100 {
		return ErrInvalidState
	}
	seen := make(map[string]struct{}, len(options))
	for index, option := range options {
		if option.ID == "" || strings.TrimSpace(option.Label) == "" || option.Position != index {
			return ErrInvalidState
		}
		if _, duplicate := seen[option.ID]; duplicate {
			return ErrInvalidState
		}
		seen[option.ID] = struct{}{}
		if _, ok := projectFieldColors[option.Color]; !ok {
			return ErrInvalidState
		}
		if fieldKey != "status" && option.Semantic != "" {
			return ErrInvalidState
		}
		if fieldKey == "status" {
			if _, ok := projectFieldStatusSemantics[option.Semantic]; !ok {
				return ErrInvalidState
			}
		}
		if target == "bug" && fieldKey == "reproducible" && option.ID != "true" && option.ID != "false" {
			return ErrInvalidState
		}
	}
	return nil
}

func strictPositiveInt64(value string) (int64, error) {
	parsed, err := strconv.ParseInt(value, 10, 64)
	if err != nil || parsed <= 0 {
		return 0, ErrInvalidState
	}
	return parsed, nil
}

func strictMySQLTime(value string) (time.Time, error) {
	for _, layout := range []string{"2006-01-02 15:04:05.999999", "2006-01-02 15:04:05", time.RFC3339Nano} {
		if parsed, err := time.ParseInLocation(layout, value, time.UTC); err == nil {
			return parsed.UTC(), nil
		}
	}
	return time.Time{}, errors.New("invalid MySQL time")
}

func strictProjectFieldTime(row map[string]string, textKey, microsKey string) (time.Time, error) {
	if micros := row[microsKey]; micros != "" {
		value, err := strconv.ParseInt(micros, 10, 64)
		if err != nil || value <= 0 {
			return time.Time{}, ErrInvalidState
		}
		return time.UnixMicro(value).UTC(), nil
	}
	return strictMySQLTime(row[textKey])
}
