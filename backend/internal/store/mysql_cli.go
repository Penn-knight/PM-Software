package store

import (
	"encoding/json"
	"errors"
	"fmt"
	"reflect"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"project-management-system/backend/internal/database"
	"project-management-system/backend/internal/domain"
)

type MySQLCLIStore struct {
	config                  database.MySQLConfig
	mysqlPath               string
	queries                 mysqlQueryLifecycle
	calendarEventsTableOnce   sync.Once
	projectCalendarsTableOnce sync.Once
}

const taskSelectColumns = "id, project_id, parent_task_id, module_id, version_id, title, description, type, status, priority, assignee_id, reporter_id, start_date, due_date, task_list_id, task_group_id, custom_fields, estimate_hours, created_by, updated_by, completed_at, created_at, updated_at"
const taskReadColumns = taskSelectColumns + ", (SELECT COUNT(*) FROM comments WHERE comments.target_type = 'task' AND comments.target_id = tasks.id AND comments.deleted_at IS NULL) AS comment_count"
const bugSelectColumns = "id, bug_code, bug_list_id, bug_group_id, project_id, module_id, found_version_id, fixed_version_id, related_task_id, related_test_case_id, title, description, bug_type, is_reproducible, platforms_json, severity, priority, status, assignee_id, start_date, due_date, reproduce_steps, expected_result, actual_result, environment, closed_at, created_by, updated_by, created_at, updated_at"
const bugReadColumns = bugSelectColumns + ", (SELECT COUNT(*) FROM comments WHERE comments.target_type = 'bug' AND comments.target_id = bugs.id AND comments.deleted_at IS NULL) AS comment_count"
const dateSettingSelectColumns = "id, entity_type, entity_id, field_key, start_at, end_at, remind_at, set_by, timezone, version, created_at, updated_at, reminder_attempt_count, reminder_processed_at"
const dateReminderDeliverySelectColumns = "id, date_setting_id, receiver_id, due_at, status, claim_token, claimed_at, claim_expires_at, displayed_at, cleanup_at, created_at, updated_at"
const workCalendarSelectColumns = "date, official_kind, official_source, official_source_ref, year, override_kind, override_by, override_at, updated_at"
const taskCustomFieldDefinitionSelectColumns = "id, project_id, field_id, title, field_type, options, created_by, created_at, updated_at, deleted_at"
const attachmentSelectColumns = "id, project_id, target_type, target_id, comment_id, file_name, file_size, content_type, storage_key, uploaded_by, created_at, document_path, owner_project_root"

func NewMySQLCLIStore(dsn string) (*MySQLCLIStore, error) {
	config, err := database.ParseMySQLDSN(dsn)
	if err != nil {
		return nil, err
	}
	mysqlPath, err := database.FindMySQLClient()
	if err != nil {
		return nil, err
	}
	return &MySQLCLIStore{config: config, mysqlPath: mysqlPath}, nil
}

func (store *MySQLCLIStore) Authenticate(username string, password string) (domain.User, bool) {
	rows, err := store.queryRows(fmt.Sprintf(
		"SELECT id, username, display_name, email, COALESCE(avatar_url, '') AS avatar_url, status, company_role, password_hash FROM users WHERE active_username = %s AND status = 'active' LIMIT 1",
		sqlString(username),
	))
	if err != nil || len(rows) == 0 {
		return domain.User{}, false
	}
	if !verifyPassword(rows[0]["password_hash"], password) {
		return domain.User{}, false
	}
	return userFromRow(rows[0]), true
}

func (store *MySQLCLIStore) UserByID(id int64) (domain.User, bool) {
	user, found, _ := store.UserByIDWithError(id)
	return user, found
}

// Authentication must distinguish an unavailable database from a missing account.
func (store *MySQLCLIStore) UserByIDWithError(id int64) (domain.User, bool, error) {
	return retryUserRead(func() (domain.User, bool, error) { return userByIDWithQuery(id, store.queryRows) })
}

// Every API request checks identity. Inline avatars can be megabytes and belong only in profile reads.
func (store *MySQLCLIStore) AuthenticationUserByID(id int64) (domain.User, bool, error) {
	return retryUserRead(func() (domain.User, bool, error) { return authenticationUserByIDWithQuery(id, store.queryRows) })
}

var errIncompleteUserRead = errors.New("incomplete user query response")

func retryUserRead(read func() (domain.User, bool, error)) (domain.User, bool, error) {
	for attempt := 0; ; attempt++ {
		user, found, err := read()
		if !errors.Is(err, errIncompleteUserRead) || attempt >= 2 {
			return user, found, err
		}
		time.Sleep(time.Duration(attempt+1) * 50 * time.Millisecond)
	}
}

func authenticationUserByIDWithQuery(id int64, queryRows func(string) ([]map[string]string, error)) (domain.User, bool, error) {
	return readUserRow(id, false, queryRows)
}

func userByIDWithQuery(id int64, queryRows func(string) ([]map[string]string, error)) (domain.User, bool, error) {
	return readUserRow(id, true, queryRows)
}

func readUserRow(id int64, includeAvatar bool, queryRows func(string) ([]map[string]string, error)) (domain.User, bool, error) {
	avatar := ""
	if includeAvatar {
		avatar = ", COALESCE(u.avatar_url, '') AS avatar_url"
	}
	// Always emit one row, including for a genuinely missing user. The final marker
	// distinguishes a complete negative lookup from silently empty/truncated CLI output.
	rows, err := queryRows(fmt.Sprintf("SELECT u.id, u.username, u.display_name, u.email%s, u.status, u.company_role, IF(u.id IS NULL, 0, 1) AS account_found FROM (SELECT 1) lookup_seed LEFT JOIN users u ON u.id = %d AND u.deleted_at IS NULL LIMIT 1", avatar, id))
	if err != nil {
		return domain.User{}, false, err
	}
	if len(rows) != 1 {
		return domain.User{}, false, errIncompleteUserRead
	}
	row := rows[0]
	if row["account_found"] == "0" {
		return domain.User{}, false, nil
	}
	if row["account_found"] != "1" || toInt64(row["id"]) != id || row["username"] == "" || row["status"] == "" {
		return domain.User{}, false, errIncompleteUserRead
	}
	return userFromRow(row), true, nil
}

func (store *MySQLCLIStore) DateSetting(entityType string, entityID int64, fieldKey string, actor domain.User) (domain.DateSetting, bool, error) {
	entityType = strings.TrimSpace(entityType)
	fieldKey = strings.TrimSpace(fieldKey)
	projectID, _, err := store.dateSettingEntity(entityType, entityID, fieldKey)
	if err != nil {
		return domain.DateSetting{}, false, err
	}
	if !store.CanViewProject(actor, projectID) {
		return domain.DateSetting{}, false, ErrUnauthorized
	}
	rows, err := store.queryRows(fmt.Sprintf(
		"SELECT %s FROM date_settings WHERE entity_type = %s AND entity_id = %d AND field_key = %s LIMIT 1",
		dateSettingSelectColumns, sqlString(entityType), entityID, sqlString(fieldKey),
	))
	if err != nil {
		return domain.DateSetting{}, false, err
	}
	if len(rows) == 0 {
		return domain.DateSetting{}, false, nil
	}
	return dateSettingFromRow(rows[0]), true, nil
}

func (store *MySQLCLIStore) DateSettingOrLegacy(entityType string, entityID int64, fieldKey string, actor domain.User) (domain.DateSetting, bool, error) {
	sql, err := buildDateSettingReadSQL(entityType, entityID, fieldKey, actor)
	if err != nil {
		return domain.DateSetting{}, false, err
	}
	rows, err := store.queryRows(sql)
	if err != nil {
		return domain.DateSetting{}, false, err
	}
	if len(rows) != 1 || rows[0]["entity_exists"] != "1" {
		return domain.DateSetting{}, false, ErrNotFound
	}
	if rows[0]["permission_ok"] != "1" {
		return domain.DateSetting{}, false, ErrUnauthorized
	}
	if rows[0]["definition_ok"] == "0" {
		return domain.DateSetting{}, false, domain.ErrInvalidDateSetting
	}
	if rows[0]["persisted"] == "1" {
		return dateSettingFromRow(rows[0]), true, nil
	}
	setting := domain.DateSetting{EntityType: entityType, EntityID: entityID, FieldKey: fieldKey, Timezone: domain.ChinaTimezone}
	if (entityType == "task" || entityType == "bug") && fieldKey == "start_date" {
		setting.StartAt = dateSettingTimeText(rows[0]["legacy_start"])
	}
	if (entityType == "task" || entityType == "bug") && (fieldKey == "due_date" || fieldKey == "closed_at") {
		setting.EndAt = dateSettingTimeText(rows[0]["legacy_end"])
	}
	if entityType == "task" {
		if _, custom := taskCustomDateFieldID(fieldKey); custom {
			setting.EndAt = dateSettingTimeText(rows[0]["legacy_end"])
		}
	}
	if entityType == "project_version" {
		setting.EndAt = dateSettingTimeText(rows[0]["legacy_end"])
	}
	if entityType == "worklog" {
		setting.StartAt = dateSettingTimeText(rows[0]["legacy_start"])
		setting.EndAt = setting.StartAt
	}
	return setting, false, nil
}

func (store *MySQLCLIStore) DueDateSettings(now time.Time, limit int) ([]domain.DateSetting, error) {
	sql, err := buildDueDateSettingsSQL(now, limit)
	if err != nil {
		return nil, err
	}
	rows, err := store.queryRows(sql)
	if err != nil {
		return nil, err
	}
	settings := make([]domain.DateSetting, 0, len(rows))
	for _, row := range rows {
		settings = append(settings, dateSettingFromRow(row))
	}
	return settings, nil
}

func (store *MySQLCLIStore) ResolveDateReminderRecipients(setting domain.DateSetting) ([]domain.User, error) {
	sql, err := buildResolveDateReminderRecipientsSQL(setting)
	if err != nil {
		return nil, err
	}
	rows, err := store.queryRows(sql)
	if err != nil {
		return nil, err
	}
	users := make([]domain.User, 0, len(rows))
	for _, row := range rows {
		if row["id"] != "" {
			users = append(users, userFromRow(row))
		}
	}
	return users, nil
}

func (store *MySQLCLIStore) EnsureDateReminderDeliveries(setting domain.DateSetting, recipients []domain.User) error {
	ids := make([]int64, 0, len(recipients))
	for _, user := range recipients {
		ids = append(ids, user.ID)
	}
	sql, err := buildEnsureDateReminderDeliveriesSQL(setting, ids)
	if err != nil {
		return err
	}
	_, err = store.queryRows(sql)
	return err
}

func (store *MySQLCLIStore) MaterializeDateReminder(setting domain.DateSetting) error {
	sql, err := buildMaterializeDateReminderSQL(setting)
	if err != nil {
		return err
	}
	_, err = store.queryRows(sql)
	return err
}

func (store *MySQLCLIStore) CancelDateRemindersForEntity(entityType string, entityID int64) error {
	if entityID <= 0 || (entityType != "task" && entityType != "bug" && entityType != "project_version" && entityType != "worklog") {
		return domain.ErrInvalidDateSetting
	}
	_, err := store.queryRows(buildCancelDateRemindersForEntitySQL(entityType, entityID))
	return err
}

func (store *MySQLCLIStore) ClaimDateReminderDeliveries(receiverID int64, limit int, claimToken string, now time.Time, claimTTL time.Duration) ([]domain.DateReminderDelivery, error) {
	sql, err := buildClaimDateReminderDeliveriesSQL(receiverID, limit, claimToken, now, claimTTL)
	if err != nil {
		return nil, err
	}
	rows, err := store.queryRows(sql)
	if err != nil {
		return nil, err
	}
	deliveries := make([]domain.DateReminderDelivery, 0, len(rows))
	for _, row := range rows {
		deliveries = append(deliveries, dateReminderDeliveryFromRow(row))
	}
	return deliveries, nil
}

func (store *MySQLCLIStore) AcknowledgeDateReminderDelivery(receiverID int64, deliveryID int64, claimToken string, now time.Time, cleanupAfter time.Duration) (domain.DateReminderDelivery, error) {
	sql, err := buildAcknowledgeDateReminderDeliverySQL(receiverID, deliveryID, claimToken, now, cleanupAfter)
	if err != nil {
		return domain.DateReminderDelivery{}, err
	}
	rows, err := store.queryRows(sql)
	if err != nil {
		return domain.DateReminderDelivery{}, err
	}
	if len(rows) != 1 || rows[0]["id"] == "" {
		return domain.DateReminderDelivery{}, domain.ErrDateReminderClaimToken
	}
	return dateReminderDeliveryFromRow(rows[0]), nil
}

func (store *MySQLCLIStore) CleanupDateReminderDeliveries(now time.Time, limit int) (int, error) {
	sql, err := buildCleanupDateReminderDeliveriesSQL(now, limit)
	if err != nil {
		return 0, err
	}
	rows, err := store.queryRows(sql)
	if err != nil {
		return 0, err
	}
	if len(rows) == 0 {
		return 0, nil
	}
	return int(toInt64(rows[0]["deleted_count"])), nil
}

func (store *MySQLCLIStore) ListWorkCalendarYear(year int) ([]domain.WorkCalendarDay, error) {
	if year < 1900 || year > 9999 {
		return nil, domain.ErrInvalidWorkCalendarDay
	}
	rows, err := store.queryRows(fmt.Sprintf("SELECT %s FROM china_work_calendar_days WHERE year = %d ORDER BY date", workCalendarSelectColumns, year))
	if err != nil {
		return nil, err
	}
	days := make([]domain.WorkCalendarDay, 0, len(rows))
	for _, row := range rows {
		days = append(days, workCalendarDayFromRow(row))
	}
	return days, nil
}

func (store *MySQLCLIStore) UpsertOfficialWorkCalendar(days []domain.WorkCalendarDay) ([]domain.WorkCalendarDay, error) {
	sql, err := buildUpsertOfficialWorkCalendarSQL(days)
	if err != nil {
		return nil, err
	}
	rows, err := store.queryRows(sql)
	if err != nil {
		return nil, err
	}
	result := make([]domain.WorkCalendarDay, 0, len(rows))
	for _, row := range rows {
		result = append(result, workCalendarDayFromRow(row))
	}
	return result, nil
}

func (store *MySQLCLIStore) SetWorkCalendarOverride(date, kind string, actor domain.User) (domain.WorkCalendarDay, error) {
	if !domain.IsCompanyAdmin(actor.CompanyRole) {
		return domain.WorkCalendarDay{}, ErrUnauthorized
	}
	parsed, parseErr := time.Parse("2006-01-02", date)
	if parseErr != nil || !domain.ValidateWorkCalendarDate(date, parsed.Year()) || !domain.ValidateWorkCalendarKind(kind) {
		return domain.WorkCalendarDay{}, domain.ErrInvalidWorkCalendarDay
	}
	rows, err := store.queryRows(buildSetWorkCalendarOverrideSQL(date, kind, actor))
	if err != nil {
		return domain.WorkCalendarDay{}, err
	}
	if len(rows) != 1 || rows[0]["date"] == "" {
		return domain.WorkCalendarDay{}, ErrUnauthorized
	}
	return workCalendarDayFromRow(rows[0]), nil
}

func (store *MySQLCLIStore) ClearWorkCalendarOverride(date string, actor domain.User) (domain.WorkCalendarDay, error) {
	if !domain.IsCompanyAdmin(actor.CompanyRole) {
		return domain.WorkCalendarDay{}, ErrUnauthorized
	}
	parsed, parseErr := time.Parse("2006-01-02", date)
	if parseErr != nil || !domain.ValidateWorkCalendarDate(date, parsed.Year()) {
		return domain.WorkCalendarDay{}, domain.ErrInvalidWorkCalendarDay
	}
	rows, err := store.queryRows(buildClearWorkCalendarOverrideSQL(date, actor))
	if err != nil {
		return domain.WorkCalendarDay{}, err
	}
	if len(rows) != 1 || rows[0]["date"] == "" {
		return domain.WorkCalendarDay{}, ErrNotFound
	}
	return workCalendarDayFromRow(rows[0]), nil
}

func buildDateSettingReadSQL(entityType string, entityID int64, fieldKey string, actor domain.User) (string, error) {
	if actor.ID <= 0 || entityID <= 0 || !validDateSettingKey(entityType, fieldKey) {
		return "", domain.ErrInvalidDateSetting
	}
	entitySelect := ""
	switch entityType {
	case "task", "bug":
		if fieldID, custom := taskCustomDateFieldID(fieldKey); custom {
			entitySelect = fmt.Sprintf("SELECT project_id, JSON_UNQUOTE(JSON_EXTRACT(COALESCE(custom_fields, JSON_OBJECT()), %s)) INTO @date_project_id, @date_legacy_due FROM tasks WHERE id = %d AND deleted_at IS NULL FOR UPDATE;", mysqlJSONFieldPath(fieldID), entityID)
		} else {
			entitySelect = fmt.Sprintf("SELECT project_id, start_date, due_date INTO @date_project_id, @date_legacy_start, @date_legacy_due FROM tasks WHERE id = %d AND deleted_at IS NULL FOR UPDATE;", entityID)
		}
	case "project_version":
		entitySelect = fmt.Sprintf("SELECT project_id, release_date INTO @date_project_id, @date_legacy_release FROM project_versions WHERE id = %d AND deleted_at IS NULL FOR UPDATE;", entityID)
	case "worklog":
		entitySelect = fmt.Sprintf("SELECT project_id, work_date INTO @date_project_id, @date_legacy_work FROM task_work_logs WHERE id = %d FOR UPDATE;", entityID)
	}
	if entityType == "bug" {
		if fieldKey == "closed_at" {
			entitySelect = fmt.Sprintf("SELECT project_id, closed_at INTO @date_project_id, @date_legacy_due FROM bugs WHERE id = %d AND deleted_at IS NULL FOR UPDATE;", entityID)
		}
		entitySelect = strings.ReplaceAll(entitySelect, "FROM tasks", "FROM bugs")
	}
	admin := domain.IsCompanyAdmin(actor.CompanyRole)
	membershipLock := fmt.Sprintf("SELECT role INTO @date_role FROM project_members WHERE project_id = @date_project_id AND user_id = %d FOR UPDATE;", actor.ID)
	permissionExpression := "@date_role IS NOT NULL"
	if admin {
		membershipLock = ""
		permissionExpression = "TRUE"
	}
	definitionLock := "SET @date_definition_ok = 1;"
	if fieldID, custom := taskCustomDateFieldID(fieldKey); custom {
		definitionLock = fmt.Sprintf("SET @date_definition_id = NULL; SELECT id INTO @date_definition_id FROM task_custom_field_definitions WHERE project_id = @date_project_id AND field_id = %s AND field_type = 'date' AND deleted_at IS NULL FOR UPDATE; SET @date_definition_ok = (@date_definition_id IS NOT NULL);", sqlString(fieldID))
	}
	return fmt.Sprintf(`START TRANSACTION;
SET @date_project_id = NULL; SET @date_role = NULL; SET @date_legacy_start = NULL; SET @date_legacy_due = NULL; SET @date_legacy_release = NULL; SET @date_legacy_work = NULL;
%s
%s
SET @date_entity_exists = (@date_project_id IS NOT NULL);
SET @date_permission_ok = (@date_entity_exists = 1 AND %s);
%s
SELECT ds.id, ds.entity_type, ds.entity_id, ds.field_key, ds.start_at, ds.end_at, ds.remind_at, ds.set_by, ds.timezone, ds.version, ds.created_at, ds.updated_at,
       IF(ds.id IS NULL, 0, 1) AS persisted, @date_entity_exists AS entity_exists, @date_permission_ok AS permission_ok, @date_definition_ok AS definition_ok,
	       COALESCE(@date_legacy_start, @date_legacy_work) AS legacy_start, COALESCE(@date_legacy_due, @date_legacy_release) AS legacy_end,
	       @date_legacy_release AS legacy_release, @date_legacy_work AS legacy_work
FROM (SELECT 1) guard LEFT JOIN date_settings ds ON ds.entity_type = %s AND ds.entity_id = %d AND ds.field_key = %s AND @date_permission_ok = 1 AND @date_definition_ok = 1 FOR UPDATE;
COMMIT;`, entitySelect, membershipLock, permissionExpression, definitionLock, sqlString(entityType), entityID, sqlString(fieldKey)), nil
}

func (store *MySQLCLIStore) UpsertDateSetting(input domain.DateSettingInput, actor domain.User, now time.Time) (domain.DateSetting, error) {
	normalized, err := domain.NormalizeDateSetting(input, now)
	if err != nil {
		return domain.DateSetting{}, err
	}
	projectID, entity, err := store.dateSettingEntity(normalized.EntityType, normalized.EntityID, normalized.FieldKey)
	if err != nil {
		return domain.DateSetting{}, err
	}
	var canEdit bool
	isDeadline := normalized.FieldKey == "start_date" || normalized.FieldKey == "due_date"
	if isDeadline && (entity.task.ID != 0 || entity.bug.ID != 0) {
		grants, err := store.ProjectPermissions(actor, projectID)
		if err != nil {
			return domain.DateSetting{}, err
		}
		creator, assignee := entity.task.CreatedBy, entity.task.AssigneeID
		if entity.bug.ID != 0 {
			creator, assignee = entity.bug.CreatedBy, entity.bug.AssigneeID
		}
		canEdit = store.canEditWorkItemDates(actor, grants, projectID, creator, assignee)
	} else {
		canEdit = store.canEditDateSettingEntity(actor, projectID, entity)
	}
	if !canEdit {
		return domain.DateSetting{}, ErrUnauthorized
	}
	var previous domain.DateSetting
	if normalized.EntityType == "task" || normalized.EntityType == "bug" {
		previous, _, err = store.DateSettingOrLegacy(normalized.EntityType, normalized.EntityID, normalized.FieldKey, actor)
		if err != nil {
			return domain.DateSetting{}, err
		}
	}
	sql, err := buildDateSettingUpsertSQL(normalized, input.Version, actor)
	if err != nil {
		return domain.DateSetting{}, err
	}
	rows, err := store.queryRows(sql)
	if err != nil {
		return domain.DateSetting{}, normalizeMySQLError(err)
	}
	if len(rows) != 1 {
		return domain.DateSetting{}, ErrNotFound
	}
	if rows[0]["range_ok"] != "1" {
		return domain.DateSetting{}, domain.ErrDateRange
	}
	if rows[0]["permission_ok"] != "1" {
		return domain.DateSetting{}, ErrUnauthorized
	}
	if rows[0]["definition_ok"] == "0" {
		return domain.DateSetting{}, domain.ErrInvalidDateSetting
	}
	if rows[0]["version_ok"] != "1" {
		return domain.DateSetting{}, domain.ErrVersionConflict
	}
	if rows[0]["id"] == "" {
		return domain.DateSetting{}, ErrNotFound
	}
	saved := dateSettingFromRow(rows[0])
	if saved.EntityType == "task" || saved.EntityType == "bug" {
		change := changedFields(projectID, actor.ID, saved.EntityType, saved.EntityID, store.appendActivity)
		change("date_setting_changed", taskDateActivityValue(previous), taskDateActivityValue(saved))
	}
	return saved, nil
}

func (store *MySQLCLIStore) DeleteDateSettingsForEntity(entityType string, entityID int64) error {
	entityType = strings.TrimSpace(entityType)
	if entityID <= 0 || (entityType != "task" && entityType != "bug" && entityType != "project_version" && entityType != "worklog") {
		return domain.ErrInvalidDateSetting
	}
	return store.execOnly(fmt.Sprintf("DELETE FROM date_settings WHERE entity_type = %s AND entity_id = %d", sqlString(entityType), entityID))
}

type mysqlDateSettingEntity struct {
	task    domain.Task
	bug     domain.Bug
	version domain.ProjectVersion
	worklog domain.TaskWorkLog
}

func (store *MySQLCLIStore) dateSettingEntity(entityType string, entityID int64, fieldKey string) (int64, mysqlDateSettingEntity, error) {
	if entityID <= 0 || !validDateSettingKey(entityType, fieldKey) {
		return 0, mysqlDateSettingEntity{}, domain.ErrInvalidDateSetting
	}
	switch entityType {
	case "bug":
		bug, ok := store.BugByID(entityID)
		if !ok {
			return 0, mysqlDateSettingEntity{}, ErrNotFound
		}
		return bug.ProjectID, mysqlDateSettingEntity{bug: bug}, nil
	case "task":
		task, ok := store.TaskByID(entityID)
		if !ok {
			return 0, mysqlDateSettingEntity{}, ErrNotFound
		}
		return task.ProjectID, mysqlDateSettingEntity{task: task}, nil
	case "project_version":
		rows, err := store.queryRows(fmt.Sprintf("SELECT id, project_id, name, description, status, release_date, created_by, created_at, updated_at FROM project_versions WHERE id = %d AND deleted_at IS NULL LIMIT 1", entityID))
		if err != nil {
			return 0, mysqlDateSettingEntity{}, err
		}
		if len(rows) == 0 {
			return 0, mysqlDateSettingEntity{}, ErrNotFound
		}
		version := versionFromRow(rows[0])
		return version.ProjectID, mysqlDateSettingEntity{version: version}, nil
	case "worklog":
		rows, err := store.queryRows(fmt.Sprintf("SELECT id, project_id, task_id, user_id, minutes, work_date, description, created_at FROM task_work_logs WHERE id = %d LIMIT 1", entityID))
		if err != nil {
			return 0, mysqlDateSettingEntity{}, err
		}
		if len(rows) == 0 {
			return 0, mysqlDateSettingEntity{}, ErrNotFound
		}
		worklog := taskWorkLogFromRow(rows[0])
		return worklog.ProjectID, mysqlDateSettingEntity{worklog: worklog}, nil
	default:
		return 0, mysqlDateSettingEntity{}, domain.ErrInvalidDateSetting
	}
}

func (store *MySQLCLIStore) canEditDateSettingEntity(actor domain.User, projectID int64, entity mysqlDateSettingEntity) bool {
	if entity.bug.ID != 0 {
		return store.HasProjectPermission(actor, projectID, "field:update")
	}
	if entity.task.ID != 0 {
		return store.HasProjectPermission(actor, projectID, "field:update")
	}
	if entity.version.ID != 0 {
		return store.CanManageProject(actor, projectID)
	}
	if entity.worklog.ID != 0 {
		return domain.IsCompanyAdmin(actor.CompanyRole) || (entity.worklog.UserID == actor.ID && store.CanViewProject(actor, projectID))
	}
	return false
}

func (store *MySQLCLIStore) ListUsers() []domain.User {
	rows, err := store.queryRows("SELECT id, username, display_name, email, COALESCE(avatar_url, '') AS avatar_url, status, company_role FROM users WHERE deleted_at IS NULL ORDER BY id")
	if err != nil {
		return nil
	}
	users := make([]domain.User, 0, len(rows))
	for _, row := range rows {
		users = append(users, userFromRow(row))
	}
	return users
}

func (store *MySQLCLIStore) ListUserSummaries() []domain.User {
	rows, err := store.queryRows("SELECT id, username, display_name, email, '' AS avatar_url, status, company_role FROM users WHERE deleted_at IS NULL ORDER BY id")
	if err != nil {
		return nil
	}
	users := make([]domain.User, 0, len(rows))
	for _, row := range rows {
		users = append(users, userFromRow(row))
	}
	return users
}

func (store *MySQLCLIStore) CreateUser(input CreateUserInput) (domain.User, error) {
	username := strings.ToLower(strings.TrimSpace(input.Username))
	displayName := strings.TrimSpace(input.DisplayName)
	email := strings.TrimSpace(input.Email)
	password := strings.TrimSpace(input.Password)
	if username == "" || displayName == "" || email == "" || password == "" {
		return domain.User{}, errors.New("username, display_name, email and password are required")
	}
	companyRole := strings.TrimSpace(input.CompanyRole)
	if companyRole == "" {
		companyRole = domain.CompanyRoleMember
	}
	if !validCompanyRole(companyRole) {
		return domain.User{}, errors.New("invalid company role")
	}
	existing, err := store.queryRows(fmt.Sprintf("SELECT id FROM users WHERE active_username = %s LIMIT 1", sqlString(username)))
	if err != nil {
		return domain.User{}, err
	}
	if len(existing) > 0 {
		return domain.User{}, ErrDuplicate
	}
	passwordHash, err := hashPassword(password)
	if err != nil {
		return domain.User{}, err
	}
	id, err := store.execInsert(fmt.Sprintf(
		"INSERT INTO users (username, display_name, email, password_hash, status, company_role) VALUES (%s, %s, %s, %s, 'active', %s); SELECT LAST_INSERT_ID() AS id;",
		sqlString(username), sqlString(displayName), sqlString(email), sqlString(passwordHash), sqlString(companyRole),
	))
	if err != nil {
		return domain.User{}, err
	}
	user, ok := store.UserByID(id)
	if !ok {
		return domain.User{}, ErrNotFound
	}
	return user, nil
}

func (store *MySQLCLIStore) UpdateUserStatus(userID int64, status string) (domain.User, error) {
	status = strings.TrimSpace(status)
	if !validUserStatus(status) {
		return domain.User{}, errors.New("invalid user status")
	}
	if _, ok := store.UserByID(userID); !ok {
		return domain.User{}, ErrNotFound
	}
	if err := store.execOnly(fmt.Sprintf("UPDATE users SET status = %s WHERE id = %d AND deleted_at IS NULL", sqlString(status), userID)); err != nil {
		return domain.User{}, err
	}
	user, ok := store.UserByID(userID)
	if !ok {
		return domain.User{}, ErrNotFound
	}
	return user, nil
}

func (store *MySQLCLIStore) UpdateUser(userID int64, input UpdateUserInput) (domain.User, error) {
	return updateUserWithQuery(userID, input, store.queryRows)
}

func updateUserWithQuery(userID int64, input UpdateUserInput, query func(string) ([]map[string]string, error)) (domain.User, error) {
	username := strings.ToLower(strings.TrimSpace(input.Username))
	displayName := strings.TrimSpace(input.DisplayName)
	email := strings.TrimSpace(input.Email)
	if username == "" || displayName == "" || email == "" {
		return domain.User{}, errors.New("username, display_name and email are required")
	}
	companyRole := strings.TrimSpace(input.CompanyRole)
	if companyRole == "" {
		companyRole = domain.CompanyRoleMember
	}
	if !validCompanyRole(companyRole) {
		return domain.User{}, errors.New("invalid company role")
	}
	user, found, err := userByIDWithQuery(userID, func(read string) ([]map[string]string, error) {
		return query(fmt.Sprintf(
			"START TRANSACTION; UPDATE users SET username = %s, display_name = %s, email = %s, company_role = %s WHERE id = %d AND deleted_at IS NULL; %s; COMMIT",
			sqlString(username), sqlString(displayName), sqlString(email), sqlString(companyRole), userID, read,
		))
	})
	if err != nil {
		return domain.User{}, normalizeMySQLError(err)
	}
	if !found {
		return domain.User{}, ErrNotFound
	}
	return user, nil
}

func (store *MySQLCLIStore) DeleteUser(userID int64) error {
	if _, ok := store.UserByID(userID); !ok {
		return ErrNotFound
	}
	return store.execOnly(fmt.Sprintf("UPDATE users SET deleted_at = NOW() WHERE id = %d AND deleted_at IS NULL", userID))
}

func (store *MySQLCLIStore) UpdateUserDisplayName(userID int64, displayName string) (domain.User, error) {
	displayName = strings.TrimSpace(displayName)
	if displayName == "" {
		return domain.User{}, errors.New("display_name is required")
	}
	if _, ok := store.UserByID(userID); !ok {
		return domain.User{}, ErrNotFound
	}
	if err := store.execOnly(fmt.Sprintf("UPDATE users SET display_name = %s WHERE id = %d AND deleted_at IS NULL", sqlString(displayName), userID)); err != nil {
		return domain.User{}, err
	}
	user, ok := store.UserByID(userID)
	if !ok {
		return domain.User{}, ErrNotFound
	}
	return user, nil
}

func (store *MySQLCLIStore) UpdateUserAvatar(userID int64, avatarURL string) (domain.User, error) {
	return updateUserAvatarWithQuery(userID, avatarURL, store.queryRows)
}

func updateUserAvatarWithQuery(userID int64, avatarURL string, query func(string) ([]map[string]string, error)) (domain.User, error) {
	avatarURL, err := normalizeAvatarURL(avatarURL)
	if err != nil {
		return domain.User{}, err
	}
	// Read back identity in the same transaction. The caller already supplied the image bytes.
	user, found, err := authenticationUserByIDWithQuery(userID, func(read string) ([]map[string]string, error) {
		return query(fmt.Sprintf("START TRANSACTION; UPDATE users SET avatar_url = %s WHERE id = %d AND deleted_at IS NULL; %s; COMMIT", sqlString(avatarURL), userID, read))
	})
	if err != nil {
		return domain.User{}, err
	}
	if !found {
		return domain.User{}, ErrNotFound
	}
	user.AvatarURL = avatarURL
	return user, nil
}

func (store *MySQLCLIStore) ListVisibleProjects(user domain.User) []domain.Project {
	query := "SELECT id, name, code, description, image_data, status, owner_id, created_at, updated_at FROM projects WHERE deleted_at IS NULL ORDER BY id"
	if !domain.IsCompanyAdmin(user.CompanyRole) {
		query = fmt.Sprintf(
			"SELECT p.id, p.name, p.code, p.description, p.image_data, p.status, p.owner_id, p.created_at, p.updated_at FROM projects p JOIN project_members m ON m.project_id = p.id WHERE p.deleted_at IS NULL AND m.user_id = %d AND (m.role='owner' OR %s) ORDER BY p.id",
			user.ID, projectGrantSQL("p.id", sqlString(user.CompanyRole), "m.role", "policy:project-view", "TRUE"),
		)
	}
	rows, err := store.queryRows(query)
	if err != nil {
		return nil
	}
	projects := make([]domain.Project, 0, len(rows))
	for _, row := range rows {
		projects = append(projects, projectFromRow(row))
	}
	return projects
}

func (store *MySQLCLIStore) ProjectByID(id int64) (domain.Project, bool) {
	rows, err := store.queryRows(fmt.Sprintf("SELECT id, name, code, description, image_data, status, owner_id, created_at, updated_at FROM projects WHERE id = %d AND deleted_at IS NULL LIMIT 1", id))
	if err != nil || len(rows) == 0 {
		return domain.Project{}, false
	}
	return projectFromRow(rows[0]), true
}

// Assignment candidates retain their real company role, including implicit admin access.
func (store *MySQLCLIStore) canAssignProjectUser(projectID, userID int64) bool {
	user, found, err := store.AuthenticationUserByID(userID)
	return err == nil && found && user.Status == "active" && store.CanViewProject(user, projectID)
}

func (store *MySQLCLIStore) CanViewProject(user domain.User, projectID int64) bool {
	if domain.IsCompanyAdmin(user.CompanyRole) {
		return true
	}
	role := store.projectRole(projectID, user.ID)
	if role == "" {
		return false
	}
	if role == domain.ProjectRoleOwner {
		return true
	}
	matrix, err := store.PermissionMatrix(projectID)
	if err != nil {
		return false
	}
	return matrix.Grants[permissionRole(user, role)]["policy:project-view"]
}

func (store *MySQLCLIStore) CanManageProjectMembers(user domain.User, projectID int64) bool {
	return store.HasProjectPermission(user, projectID, "policy:project-members")
}

func (store *MySQLCLIStore) CanManageProject(user domain.User, projectID int64) bool {
	if domain.IsCompanyAdmin(user.CompanyRole) {
		return true
	}
	return store.projectRole(projectID, user.ID) == domain.ProjectRoleOwner
}

func (store *MySQLCLIStore) CanCreateTask(user domain.User, projectID int64) bool {
	return store.HasProjectPermission(user, projectID, "task:create")
}

func (store *MySQLCLIStore) CanCreateBug(user domain.User, projectID int64) bool {
	return store.HasProjectPermission(user, projectID, "bug:create")
}

func (store *MySQLCLIStore) CanManageTestCases(user domain.User, projectID int64) bool {
	if !store.HasProjectPermission(user, projectID, "policy:testcase-manage") {
		return false
	}
	if domain.IsCompanyAdmin(user.CompanyRole) {
		return true
	}
	role := store.projectRole(projectID, user.ID)
	return role == domain.ProjectRoleOwner || role == domain.ProjectRoleTester
}

func (store *MySQLCLIStore) ListTaskCustomFieldDefinitions(projectID int64, actor domain.User) ([]domain.TaskCustomFieldDefinition, error) {
	if projectID <= 0 || actor.ID <= 0 {
		return nil, ErrInvalidState
	}
	rows, err := store.queryRows(buildListTaskCustomFieldDefinitionsSQL(projectID, actor))
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 || rows[0]["project_exists"] != "1" {
		return nil, ErrNotFound
	}
	if rows[0]["permission_ok"] != "1" {
		return nil, ErrUnauthorized
	}
	definitions := make([]domain.TaskCustomFieldDefinition, 0, len(rows))
	for _, row := range rows {
		if row["id"] != "" {
			definitions = append(definitions, taskCustomFieldDefinitionFromRow(row))
		}
	}
	return definitions, nil
}

func (store *MySQLCLIStore) CreateTaskCustomFieldDefinition(input CreateTaskCustomFieldDefinitionInput, actor domain.User) (domain.TaskCustomFieldDefinition, error) {
	sql, err := buildCreateTaskCustomFieldDefinitionSQL(input, actor)
	if err != nil {
		return domain.TaskCustomFieldDefinition{}, err
	}
	rows, queryErr := store.queryRows(sql)
	if queryErr != nil {
		return domain.TaskCustomFieldDefinition{}, normalizeMySQLError(queryErr)
	}
	definition, err := taskCustomFieldDefinitionMutationResult(rows)
	if err == nil {
		store.appendActivity(definition.ProjectID, actor.ID, "task_field", definition.ID, "created", "", definition.Title)
	}
	return definition, err
}

func (store *MySQLCLIStore) UpdateTaskCustomFieldDefinition(projectID int64, fieldID string, input UpdateTaskCustomFieldDefinitionInput, actor domain.User) (domain.TaskCustomFieldDefinition, error) {
	sql, err := buildUpdateTaskCustomFieldDefinitionSQL(projectID, fieldID, input, actor)
	if err != nil {
		return domain.TaskCustomFieldDefinition{}, err
	}
	rows, queryErr := store.queryRows(sql)
	if queryErr != nil {
		return domain.TaskCustomFieldDefinition{}, normalizeMySQLError(queryErr)
	}
	definition, err := taskCustomFieldDefinitionMutationResult(rows)
	if err == nil {
		store.appendActivity(definition.ProjectID, actor.ID, "task_field", definition.ID, "updated", "", definition.Title)
	}
	return definition, err
}

func taskCustomFieldDefinitionMutationResult(rows []map[string]string) (domain.TaskCustomFieldDefinition, error) {
	if len(rows) != 1 || rows[0]["project_exists"] != "1" {
		return domain.TaskCustomFieldDefinition{}, ErrNotFound
	}
	if rows[0]["permission_ok"] != "1" {
		return domain.TaskCustomFieldDefinition{}, ErrUnauthorized
	}
	if rows[0]["name_duplicate"] == "1" {
		return domain.TaskCustomFieldDefinition{}, ErrDuplicate
	}
	if rows[0]["definition_exists"] != "1" || rows[0]["id"] == "" {
		return domain.TaskCustomFieldDefinition{}, ErrNotFound
	}
	return taskCustomFieldDefinitionFromRow(rows[0]), nil
}

func taskCustomFieldPermissionSQL(projectID int64, actor domain.User, prefix string) (string, string) {
	membership := fmt.Sprintf("SELECT role INTO @%s_role FROM project_members WHERE project_id = %d AND user_id = %d FOR UPDATE;", prefix, projectID, actor.ID)
	if domain.IsCompanyAdmin(actor.CompanyRole) {
		membership = ""
	}
	fallback := fmt.Sprintf("%s IN ('admin','super_admin') OR @%s_role='owner'", sqlString(actor.CompanyRole), prefix)
	return membership, projectGrantSQL(projectID, sqlString(actor.CompanyRole), "@"+prefix+"_role", "field:manage", fallback)
}

func taskCustomFieldOptionsJSON(options []string) string {
	encoded, _ := json.Marshal(options)
	return string(encoded)
}

func buildListTaskCustomFieldDefinitionsSQL(projectID int64, actor domain.User) string {
	membership, permission := taskCustomFieldPermissionSQL(projectID, actor, "custom_field")
	permission = projectGrantSQL(projectID, sqlString(actor.CompanyRole), "@custom_field_role", "policy:project-view", "TRUE")
	return fmt.Sprintf(`START TRANSACTION;
SET @custom_field_project_exists = 0; SET @custom_field_role = NULL;
SELECT COUNT(*) INTO @custom_field_project_exists FROM projects WHERE id = %d AND deleted_at IS NULL FOR UPDATE;
%s
SET @custom_field_permission_ok = (@custom_field_project_exists = 1 AND %s);
SELECT d.id, d.project_id, d.field_id, d.title, d.field_type, d.options, d.created_by, d.created_at, d.updated_at, d.deleted_at, d.description,
       @custom_field_project_exists AS project_exists, @custom_field_permission_ok AS permission_ok
FROM (SELECT 1) guard LEFT JOIN task_custom_field_definitions d
  ON d.project_id = %d AND d.deleted_at IS NULL AND @custom_field_permission_ok = 1
ORDER BY d.id FOR UPDATE;
COMMIT;`, projectID, membership, permission, projectID)
}

func buildCreateTaskCustomFieldDefinitionSQL(input CreateTaskCustomFieldDefinitionInput, actor domain.User) (string, error) {
	fieldID, title, fieldType, options, err := normalizeTaskCustomFieldDefinition(input.FieldID, input.Title, input.FieldType, input.Options)
	if err != nil || input.ProjectID <= 0 || actor.ID <= 0 || len([]rune(input.Description)) > 2000 {
		return "", ErrInvalidState
	}
	membership, permission := taskCustomFieldPermissionSQL(input.ProjectID, actor, "custom_field")
	return fmt.Sprintf(`START TRANSACTION;
SET @custom_field_project_exists = 0; SET @custom_field_role = NULL; SET @custom_field_definition_id = NULL;
SELECT COUNT(*) INTO @custom_field_project_exists FROM projects WHERE id = %d AND deleted_at IS NULL FOR UPDATE;
%s
SET @custom_field_permission_ok = (@custom_field_project_exists = 1 AND %s);
SELECT COUNT(*) INTO @custom_field_name_duplicate FROM task_custom_field_definitions
WHERE project_id = %d AND deleted_at IS NULL AND %s = CAST(%s AS BINARY) FOR UPDATE;
SET @custom_field_name_duplicate = (@custom_field_name_duplicate > 0 OR %t);
INSERT INTO task_custom_field_definitions (project_id, field_id, title, field_type, options, created_by, description)
SELECT %d, %s, %s, %s, CAST(%s AS JSON), %d, %s WHERE @custom_field_permission_ok = 1 AND @custom_field_name_duplicate = 0;
SET @custom_field_definition_id = IF(@custom_field_permission_ok = 1 AND @custom_field_name_duplicate = 0, LAST_INSERT_ID(), NULL);
SELECT d.id, d.project_id, d.field_id, d.title, d.field_type, d.options, d.created_by, d.created_at, d.updated_at, d.deleted_at, d.description,
       @custom_field_project_exists AS project_exists, @custom_field_permission_ok AS permission_ok,
       @custom_field_name_duplicate AS name_duplicate,
       IF(d.id IS NULL, 0, 1) AS definition_exists
FROM (SELECT 1) guard LEFT JOIN task_custom_field_definitions d ON d.id = @custom_field_definition_id;
COMMIT;`, input.ProjectID, membership, permission,
		input.ProjectID, normalizedTaskCustomFieldNameSQL("title"), sqlString(normalizeTaskCustomFieldName(title)), reservedTaskCustomFieldName(title),
		input.ProjectID, sqlString(fieldID), sqlString(title), sqlString(fieldType), sqlString(taskCustomFieldOptionsJSON(options)), actor.ID, sqlString(strings.TrimSpace(input.Description))), nil
}

func buildUpdateTaskCustomFieldDefinitionSQL(projectID int64, fieldID string, input UpdateTaskCustomFieldDefinitionInput, actor domain.User) (string, error) {
	fieldID, title, fieldType, options, err := normalizeTaskCustomFieldDefinition(fieldID, input.Title, input.FieldType, input.Options)
	if err != nil || projectID <= 0 || actor.ID <= 0 || (input.Description != nil && len([]rune(*input.Description)) > 2000) {
		return "", ErrInvalidState
	}
	descriptionSQL := "NULL"
	if input.Description != nil {
		descriptionSQL = sqlString(strings.TrimSpace(*input.Description))
	}
	membership, permission := taskCustomFieldPermissionSQL(projectID, actor, "custom_field")
	return fmt.Sprintf(`START TRANSACTION;
SET @custom_field_project_exists = 0; SET @custom_field_role = NULL; SET @custom_field_definition_id = NULL;
SET @custom_field_original_title = NULL;
SELECT COUNT(*) INTO @custom_field_project_exists FROM projects WHERE id = %d AND deleted_at IS NULL FOR UPDATE;
%s
SET @custom_field_permission_ok = (@custom_field_project_exists = 1 AND %s);
SELECT id, title INTO @custom_field_definition_id, @custom_field_original_title FROM task_custom_field_definitions WHERE project_id = %d AND field_id = %s AND deleted_at IS NULL FOR UPDATE;
SELECT COUNT(*) INTO @custom_field_name_duplicate FROM task_custom_field_definitions
WHERE project_id = %d AND deleted_at IS NULL AND id <> @custom_field_definition_id AND %s = CAST(%s AS BINARY) FOR UPDATE;
SET @custom_field_name_duplicate = (@custom_field_name_duplicate > 0 OR (%t AND @custom_field_definition_id IS NOT NULL AND %s <> CAST(%s AS BINARY)));
UPDATE task_custom_field_definitions SET title = %s, field_type = %s, options = CAST(%s AS JSON), description = COALESCE(%s, description), updated_at = CURRENT_TIMESTAMP
WHERE id = @custom_field_definition_id AND @custom_field_permission_ok = 1 AND @custom_field_name_duplicate = 0;
SELECT d.id, d.project_id, d.field_id, d.title, d.field_type, d.options, d.created_by, d.created_at, d.updated_at, d.deleted_at, d.description,
       @custom_field_project_exists AS project_exists, @custom_field_permission_ok AS permission_ok,
       @custom_field_name_duplicate AS name_duplicate,
       IF(d.id IS NULL, 0, 1) AS definition_exists
FROM (SELECT 1) guard LEFT JOIN task_custom_field_definitions d ON d.id = @custom_field_definition_id;
COMMIT;`, projectID, membership, permission, projectID, sqlString(fieldID),
		projectID, normalizedTaskCustomFieldNameSQL("title"), sqlString(normalizeTaskCustomFieldName(title)),
		reservedTaskCustomFieldName(title), normalizedTaskCustomFieldNameSQL("@custom_field_original_title"), sqlString(normalizeTaskCustomFieldName(title)),
		sqlString(title), sqlString(fieldType), sqlString(taskCustomFieldOptionsJSON(options)), descriptionSQL), nil
}

func (store *MySQLCLIStore) ListVisibleProjectGroups(user domain.User) []domain.ProjectGroupSummary {
	return listVisibleProjectGroupsWithQuery(user, store.queryRows)
}

func (store *MySQLCLIStore) ProjectGroupDetail(groupID int64, user domain.User) (domain.ProjectGroupSummary, []domain.Project, error) {
	group, ok := store.projectGroupByID(groupID)
	if !ok {
		return domain.ProjectGroupSummary{}, nil, ErrNotFound
	}
	query := fmt.Sprintf(
		"SELECT p.id, p.name, p.code, p.description, p.image_data, p.status, p.owner_id, p.created_at, p.updated_at FROM project_group_projects pgp JOIN projects p ON p.id = pgp.project_id WHERE pgp.project_group_id = %d AND p.deleted_at IS NULL ORDER BY p.id",
		groupID,
	)
	if !domain.IsCompanyAdmin(user.CompanyRole) {
		query = fmt.Sprintf(
			"SELECT p.id, p.name, p.code, p.description, p.image_data, p.status, p.owner_id, p.created_at, p.updated_at FROM project_group_projects pgp JOIN projects p ON p.id = pgp.project_id JOIN project_members pm ON pm.project_id = p.id WHERE pgp.project_group_id = %d AND p.deleted_at IS NULL AND pm.user_id = %d ORDER BY p.id",
			groupID, user.ID,
		)
	}
	rows, err := store.queryRows(query)
	if err != nil {
		return domain.ProjectGroupSummary{}, nil, err
	}
	projects := make([]domain.Project, 0, len(rows))
	for _, row := range rows {
		projects = append(projects, projectFromRow(row))
	}
	if !domain.IsCompanyAdmin(user.CompanyRole) && len(projects) == 0 {
		return domain.ProjectGroupSummary{}, nil, ErrUnauthorized
	}
	summary, err := summarizeVisibleProjects(group, projects, store.queryRows)
	return summary, projects, err
}

func (store *MySQLCLIStore) CreateProjectGroup(input CreateProjectGroupInput, actor domain.User) (domain.ProjectGroup, error) {
	name, code, description, err := normalizeProjectGroupInput(input)
	if err != nil {
		return domain.ProjectGroup{}, err
	}
	if !domain.IsCompanyAdmin(actor.CompanyRole) {
		return domain.ProjectGroup{}, ErrUnauthorized
	}
	existing, err := store.queryRows(fmt.Sprintf("SELECT id FROM project_groups WHERE code = %s AND deleted_at IS NULL LIMIT 1", sqlString(code)))
	if err == nil && len(existing) > 0 {
		return domain.ProjectGroup{}, ErrDuplicate
	}
	id, err := store.execInsert(fmt.Sprintf(
		"INSERT INTO project_groups (name, code, description, status, owner_id) VALUES (%s, %s, %s, %s, %d); SELECT LAST_INSERT_ID() AS id;",
		sqlString(name), sqlString(code), sqlString(description), sqlString(domain.ProjectStatusActive), actor.ID,
	))
	if err != nil {
		return domain.ProjectGroup{}, err
	}
	group, ok := store.projectGroupByID(id)
	if !ok {
		return domain.ProjectGroup{}, ErrNotFound
	}
	return group, nil
}

func (store *MySQLCLIStore) AddProjectToGroup(groupID int64, input AddProjectToGroupInput, actor domain.User) (domain.ProjectGroupProject, error) {
	if !domain.IsCompanyAdmin(actor.CompanyRole) {
		return domain.ProjectGroupProject{}, ErrUnauthorized
	}
	if input.ProjectID == 0 {
		return domain.ProjectGroupProject{}, errors.New("project_id is required")
	}
	if _, ok := store.projectGroupByID(groupID); !ok {
		return domain.ProjectGroupProject{}, ErrNotFound
	}
	if _, ok := store.ProjectByID(input.ProjectID); !ok {
		return domain.ProjectGroupProject{}, ErrNotFound
	}
	existing, err := store.queryRows(fmt.Sprintf("SELECT id FROM project_group_projects WHERE project_group_id = %d AND project_id = %d LIMIT 1", groupID, input.ProjectID))
	if err == nil && len(existing) > 0 {
		return domain.ProjectGroupProject{}, ErrDuplicate
	}
	id, err := store.execInsert(fmt.Sprintf(
		"INSERT INTO project_group_projects (project_group_id, project_id, added_by) VALUES (%d, %d, %d); SELECT LAST_INSERT_ID() AS id;",
		groupID, input.ProjectID, actor.ID,
	))
	if err != nil {
		return domain.ProjectGroupProject{}, err
	}
	rows, err := store.queryRows(fmt.Sprintf("SELECT id, project_group_id, project_id, added_by, added_at FROM project_group_projects WHERE id = %d LIMIT 1", id))
	if err != nil || len(rows) == 0 {
		return domain.ProjectGroupProject{}, ErrNotFound
	}
	return projectGroupProjectFromRow(rows[0]), nil
}

func (store *MySQLCLIStore) ListProjectApprovals(user domain.User) []domain.ProjectApproval {
	query := "SELECT id, name, code, description, applicant_id, status, reviewer_id, review_comment, project_id, created_at, reviewed_at FROM project_approvals ORDER BY id DESC"
	if !domain.IsCompanyAdmin(user.CompanyRole) {
		query = fmt.Sprintf(
			"SELECT id, name, code, description, applicant_id, status, reviewer_id, review_comment, project_id, created_at, reviewed_at FROM project_approvals WHERE applicant_id = %d ORDER BY id DESC",
			user.ID,
		)
	}
	rows, err := store.queryRows(query)
	if err != nil {
		return nil
	}
	approvals := make([]domain.ProjectApproval, 0, len(rows))
	for _, row := range rows {
		approvals = append(approvals, projectApprovalFromRow(row))
	}
	return approvals
}

func (store *MySQLCLIStore) CreateProjectApproval(input CreateProjectApprovalInput, applicant domain.User) (domain.ProjectApproval, error) {
	name, code, description, err := normalizeProjectApprovalInput(input)
	if err != nil {
		return domain.ProjectApproval{}, err
	}
	id, err := store.execInsert(fmt.Sprintf(
		"INSERT INTO project_approvals (name, code, description, applicant_id, status) VALUES (%s, %s, %s, %d, %s); SELECT LAST_INSERT_ID() AS id;",
		sqlString(name), sqlString(code), sqlString(description), applicant.ID, sqlString(domain.ProjectApprovalStatusPending),
	))
	if err != nil {
		return domain.ProjectApproval{}, err
	}
	approval, ok := store.projectApprovalByID(id)
	if !ok {
		return domain.ProjectApproval{}, ErrNotFound
	}
	return approval, nil
}

func (store *MySQLCLIStore) ReviewProjectApproval(approvalID int64, input ReviewProjectApprovalInput, reviewer domain.User) (domain.ProjectApproval, domain.Project, error) {
	status := strings.TrimSpace(input.Status)
	if !validProjectApprovalReviewStatus(status) {
		return domain.ProjectApproval{}, domain.Project{}, errors.New("invalid approval status")
	}
	if !domain.IsCompanyAdmin(reviewer.CompanyRole) {
		return domain.ProjectApproval{}, domain.Project{}, ErrUnauthorized
	}
	approval, ok := store.projectApprovalByID(approvalID)
	if !ok {
		return domain.ProjectApproval{}, domain.Project{}, ErrNotFound
	}
	if approval.Status != domain.ProjectApprovalStatusPending {
		return domain.ProjectApproval{}, domain.Project{}, ErrInvalidState
	}
	var project domain.Project
	projectID := int64(0)
	if status == domain.ProjectApprovalStatusApproved {
		applicant, ok := store.UserByID(approval.ApplicantID)
		if !ok {
			return domain.ProjectApproval{}, domain.Project{}, ErrNotFound
		}
		created, err := store.CreateProject(CreateProjectInput{
			Name:        approval.Name,
			Code:        approval.Code,
			Description: approval.Description,
		}, applicant)
		if err != nil {
			return domain.ProjectApproval{}, domain.Project{}, err
		}
		project = created
		projectID = created.ID
	}
	if err := store.execOnly(fmt.Sprintf(
		"UPDATE project_approvals SET status = %s, reviewer_id = %d, review_comment = %s, project_id = %d, reviewed_at = NOW() WHERE id = %d",
		sqlString(status), reviewer.ID, sqlString(strings.TrimSpace(input.ReviewComment)), projectID, approvalID,
	)); err != nil {
		return domain.ProjectApproval{}, domain.Project{}, err
	}
	updated, ok := store.projectApprovalByID(approvalID)
	if !ok {
		return domain.ProjectApproval{}, domain.Project{}, ErrNotFound
	}
	return updated, project, nil
}

func (store *MySQLCLIStore) CreateProject(input CreateProjectInput, owner domain.User) (domain.Project, error) {
	name := strings.TrimSpace(input.Name)
	code := strings.ToUpper(strings.TrimSpace(input.Code))
	if name == "" || code == "" {
		return domain.Project{}, errors.New("name and code are required")
	}
	imageData, err := normalizeProjectImageData(input.ImageData)
	if err != nil {
		return domain.Project{}, err
	}
	sql := fmt.Sprintf(
		"INSERT INTO projects (name, code, description, image_data, status, owner_id) VALUES (%s, %s, %s, %s, 'active', %d); SELECT LAST_INSERT_ID() AS id;",
		sqlString(name), sqlString(code), sqlString(input.Description), sqlString(imageData), owner.ID,
	)
	id, err := store.execInsert(sql)
	if err != nil {
		return domain.Project{}, err
	}
	_, _ = store.AddProjectMember(AddProjectMemberInput{ProjectID: id, UserID: owner.ID, Role: domain.ProjectRoleOwner})
	project, ok := store.ProjectByID(id)
	if !ok {
		return domain.Project{}, ErrNotFound
	}
	return project, nil
}

func (store *MySQLCLIStore) UpdateProject(projectID int64, input UpdateProjectInput, actor domain.User) (domain.Project, error) {
	name := strings.TrimSpace(input.Name)
	code := strings.ToUpper(strings.TrimSpace(input.Code))
	status := strings.TrimSpace(input.Status)
	if name == "" || code == "" || status == "" {
		return domain.Project{}, errors.New("name, code and status are required")
	}
	if !validProjectStatus(status) {
		return domain.Project{}, errors.New("invalid project status")
	}
	imageData, err := normalizeProjectImageData(input.ImageData)
	if err != nil {
		return domain.Project{}, err
	}
	if !store.HasProjectPermission(actor, projectID, "project:update") {
		return domain.Project{}, ErrUnauthorized
	}
	if _, ok := store.ProjectByID(projectID); !ok {
		return domain.Project{}, ErrNotFound
	}
	if err := store.execOnly(fmt.Sprintf(
		"UPDATE projects SET name = %s, code = %s, description = %s, image_data = %s, status = %s WHERE id = %d AND deleted_at IS NULL",
		sqlString(name), sqlString(code), sqlString(strings.TrimSpace(input.Description)), sqlString(imageData), sqlString(status), projectID,
	)); err != nil {
		return domain.Project{}, err
	}
	store.appendActivity(projectID, actor.ID, "project", projectID, "updated", "", status)
	project, ok := store.ProjectByID(projectID)
	if !ok {
		return domain.Project{}, ErrNotFound
	}
	return project, nil
}

func softDeleteProjectSQL(projectID int64) string {
	return fmt.Sprintf(
		"UPDATE projects SET deleted_at = NOW() WHERE id = %d AND deleted_at IS NULL",
		projectID,
	)
}

func (store *MySQLCLIStore) DeleteProject(projectID int64, actor domain.User) (domain.Project, error) {
	if !store.HasProjectPermission(actor, projectID, "project:delete") {
		return domain.Project{}, ErrUnauthorized
	}
	project, ok := store.ProjectByID(projectID)
	if !ok {
		return domain.Project{}, ErrNotFound
	}
	if err := store.execOnly(softDeleteProjectSQL(projectID)); err != nil {
		return domain.Project{}, err
	}
	return project, nil
}

func (store *MySQLCLIStore) AddProjectMember(input AddProjectMemberInput) (domain.ProjectMember, error) {
	if input.ProjectID == 0 || input.UserID == 0 {
		return domain.ProjectMember{}, errors.New("project_id and user_id are required")
	}
	role := strings.TrimSpace(input.Role)
	if role == "" {
		role = domain.ProjectRoleObserver
	}
	if !validProjectRole(role) {
		return domain.ProjectMember{}, errors.New("invalid project role")
	}
	sql := fmt.Sprintf(
		"INSERT INTO project_members (project_id, user_id, role) VALUES (%d, %d, %s); SELECT LAST_INSERT_ID() AS id;",
		input.ProjectID, input.UserID, sqlString(role),
	)
	id, err := store.execInsert(sql)
	if err != nil {
		return domain.ProjectMember{}, err
	}
	rows, err := store.queryRows(fmt.Sprintf("SELECT id, project_id, user_id, role, joined_at FROM project_members WHERE id = %d", id))
	if err != nil || len(rows) == 0 {
		return domain.ProjectMember{}, ErrNotFound
	}
	return memberFromRow(rows[0]), nil
}

func (store *MySQLCLIStore) ListProjectMembers(projectID int64) []domain.ProjectMember {
	rows, err := store.queryRows(fmt.Sprintf("SELECT id, project_id, user_id, role, joined_at FROM project_members WHERE project_id = %d ORDER BY id", projectID))
	if err != nil {
		return nil
	}
	members := make([]domain.ProjectMember, 0, len(rows))
	for _, row := range rows {
		members = append(members, memberFromRow(row))
	}
	return members
}

func (store *MySQLCLIStore) UpdateProjectMemberRole(projectID int64, memberID int64, role string) (domain.ProjectMember, error) {
	role = strings.TrimSpace(role)
	if !validProjectRole(role) {
		return domain.ProjectMember{}, errors.New("invalid project role")
	}
	member, ok := store.ProjectMemberByID(projectID, memberID)
	if !ok {
		return domain.ProjectMember{}, ErrNotFound
	}
	if member.Role == domain.ProjectRoleOwner && role != domain.ProjectRoleOwner && store.projectOwnerCount(projectID) <= 1 {
		return domain.ProjectMember{}, errors.New("project must have at least one owner")
	}
	if err := store.execOnly(fmt.Sprintf(
		"UPDATE project_members SET role = %s WHERE id = %d AND project_id = %d",
		sqlString(role), memberID, projectID,
	)); err != nil {
		return domain.ProjectMember{}, err
	}
	updated, ok := store.ProjectMemberByID(projectID, memberID)
	if !ok {
		return domain.ProjectMember{}, ErrNotFound
	}
	return updated, nil
}

func (store *MySQLCLIStore) RemoveProjectMember(projectID int64, memberID int64) (domain.ProjectMember, error) {
	member, ok := store.ProjectMemberByID(projectID, memberID)
	if !ok {
		return domain.ProjectMember{}, ErrNotFound
	}
	if member.Role == domain.ProjectRoleOwner && store.projectOwnerCount(projectID) <= 1 {
		return domain.ProjectMember{}, errors.New("project must have at least one owner")
	}
	if err := store.execOnly(fmt.Sprintf("DELETE FROM project_members WHERE id = %d AND project_id = %d", memberID, projectID)); err != nil {
		return domain.ProjectMember{}, err
	}
	return member, nil
}

func (store *MySQLCLIStore) ProjectMemberByID(projectID int64, memberID int64) (domain.ProjectMember, bool) {
	rows, err := store.queryRows(fmt.Sprintf(
		"SELECT id, project_id, user_id, role, joined_at FROM project_members WHERE id = %d AND project_id = %d LIMIT 1",
		memberID, projectID,
	))
	if err != nil || len(rows) == 0 {
		return domain.ProjectMember{}, false
	}
	return memberFromRow(rows[0]), true
}

func (store *MySQLCLIStore) ListModules(projectID int64) []domain.ProjectModule {
	rows, err := store.queryRows(fmt.Sprintf("SELECT id, project_id, name, parent_id, sort_order, created_at, updated_at FROM project_modules WHERE project_id = %d AND deleted_at IS NULL ORDER BY sort_order, id", projectID))
	if err != nil {
		return nil
	}
	modules := make([]domain.ProjectModule, 0, len(rows))
	for _, row := range rows {
		modules = append(modules, moduleFromRow(row))
	}
	return modules
}

func (store *MySQLCLIStore) CreateModule(input CreateModuleInput, actor domain.User) (domain.ProjectModule, error) {
	name := strings.TrimSpace(input.Name)
	if input.ProjectID == 0 || name == "" {
		return domain.ProjectModule{}, errors.New("project_id and name are required")
	}
	id, err := store.execInsert(fmt.Sprintf(
		"INSERT INTO project_modules (project_id, name, parent_id, sort_order) VALUES (%d, %s, %d, %d); SELECT LAST_INSERT_ID() AS id;",
		input.ProjectID, sqlString(name), input.ParentID, input.SortOrder,
	))
	if err != nil {
		return domain.ProjectModule{}, err
	}
	store.appendActivity(input.ProjectID, actor.ID, "module", id, "created", "", name)
	for _, module := range store.ListModules(input.ProjectID) {
		if module.ID == id {
			return module, nil
		}
	}
	return domain.ProjectModule{}, ErrNotFound
}

func (store *MySQLCLIStore) UpdateModule(projectID int64, moduleID int64, input UpdateModuleInput, actor domain.User) (domain.ProjectModule, error) {
	name := strings.TrimSpace(input.Name)
	if name == "" {
		return domain.ProjectModule{}, errors.New("name is required")
	}
	if !store.HasProjectPermission(actor, projectID, "policy:project-members") {
		return domain.ProjectModule{}, ErrUnauthorized
	}
	module, ok := store.moduleByID(projectID, moduleID)
	if !ok {
		return domain.ProjectModule{}, ErrNotFound
	}
	if err := store.execOnly(fmt.Sprintf(
		"UPDATE project_modules SET name = %s, sort_order = %d WHERE id = %d AND project_id = %d AND deleted_at IS NULL",
		sqlString(name), input.SortOrder, moduleID, projectID,
	)); err != nil {
		return domain.ProjectModule{}, err
	}
	store.appendActivity(projectID, actor.ID, "module", moduleID, "updated", module.Name, name)
	updated, ok := store.moduleByID(projectID, moduleID)
	if !ok {
		return domain.ProjectModule{}, ErrNotFound
	}
	return updated, nil
}

func (store *MySQLCLIStore) ListVersions(projectID int64) []domain.ProjectVersion {
	rows, err := store.queryRows(fmt.Sprintf("SELECT id, project_id, name, description, status, release_date, created_by, created_at, updated_at FROM project_versions WHERE project_id = %d AND deleted_at IS NULL ORDER BY id", projectID))
	if err != nil {
		return nil
	}
	versions := make([]domain.ProjectVersion, 0, len(rows))
	for _, row := range rows {
		versions = append(versions, versionFromRow(row))
	}
	return versions
}

func (store *MySQLCLIStore) CreateVersion(input CreateVersionInput, actor domain.User) (domain.ProjectVersion, error) {
	name := strings.TrimSpace(input.Name)
	if input.ProjectID == 0 || name == "" {
		return domain.ProjectVersion{}, errors.New("project_id and name are required")
	}
	status := input.Status
	if status == "" {
		status = domain.ProjectStatusActive
	}
	if input.DateSetting != nil && input.DateSetting.Version != 0 {
		return domain.ProjectVersion{}, domain.ErrVersionConflict
	}
	setting, hasSetting, err := normalizeVersionDateSetting(input.DateSetting, 1, time.Now())
	if err != nil {
		return domain.ProjectVersion{}, err
	}
	releaseDate := strings.TrimSpace(input.ReleaseDate)
	if hasSetting {
		releaseDate = mysqlDateSettingCalendarDate(setting.EndAt)
	}
	insertSQL := fmt.Sprintf(
		"INSERT INTO project_versions (project_id, name, description, status, release_date, created_by) VALUES (%d, %s, %s, %s, %s, %d); SELECT LAST_INSERT_ID() AS id;",
		input.ProjectID, sqlString(name), sqlString(input.Description), sqlString(status), sqlNullableString(releaseDate), actor.ID,
	)
	var id int64
	if hasSetting {
		rows, queryErr := store.queryRows(buildCreateVersionWithDateSettingSQL(strings.TrimSuffix(insertSQL, "; SELECT LAST_INSERT_ID() AS id;"), input.ProjectID, setting, actor))
		err = normalizeMySQLError(queryErr)
		if err == nil && (len(rows) != 1 || rows[0]["permission_ok"] != "1") {
			err = ErrUnauthorized
		}
		if err == nil {
			id = toInt64(rows[0]["id"])
		}
		if err == nil && id == 0 {
			err = ErrNotFound
		}
		if err == nil {
			created := versionFromRow(rows[0])
			store.appendActivity(input.ProjectID, actor.ID, "version", id, "created", "", name)
			return created, nil
		}
	} else {
		id, err = store.execInsert(insertSQL)
	}
	if err != nil {
		return domain.ProjectVersion{}, err
	}
	store.appendActivity(input.ProjectID, actor.ID, "version", id, "created", "", name)
	for _, version := range store.ListVersions(input.ProjectID) {
		if version.ID == id {
			return version, nil
		}
	}
	return domain.ProjectVersion{}, ErrNotFound
}

func (store *MySQLCLIStore) UpdateVersion(projectID int64, versionID int64, input UpdateVersionInput, actor domain.User) (domain.ProjectVersion, error) {
	name := strings.TrimSpace(input.Name)
	status := strings.TrimSpace(input.Status)
	if name == "" || status == "" {
		return domain.ProjectVersion{}, errors.New("name and status are required")
	}
	if !validProjectStatus(status) {
		return domain.ProjectVersion{}, errors.New("invalid version status")
	}
	if !store.HasProjectPermission(actor, projectID, "policy:project-members") {
		return domain.ProjectVersion{}, ErrUnauthorized
	}
	version, ok := store.versionByID(projectID, versionID)
	if !ok {
		return domain.ProjectVersion{}, ErrNotFound
	}
	setting, hasSetting, err := normalizeVersionDateSetting(input.DateSetting, versionID, time.Now())
	if err != nil {
		return domain.ProjectVersion{}, err
	}
	releaseDate := strings.TrimSpace(input.ReleaseDate)
	if hasSetting {
		releaseDate = mysqlDateSettingCalendarDate(setting.EndAt)
	}
	updateSQL := fmt.Sprintf(
		"UPDATE project_versions SET name = %s, description = %s, status = %s, release_date = %s",
		sqlString(name), sqlString(strings.TrimSpace(input.Description)), sqlString(status), sqlNullableString(releaseDate),
	)
	if hasSetting {
		rows, queryErr := store.queryRows(buildUpdateVersionWithDateSettingSQL(projectID, versionID, updateSQL, setting, actor))
		if queryErr != nil {
			return domain.ProjectVersion{}, normalizeMySQLError(queryErr)
		}
		if len(rows) != 1 || rows[0]["permission_ok"] != "1" {
			return domain.ProjectVersion{}, ErrUnauthorized
		}
		if rows[0]["entity_exists"] != "1" {
			return domain.ProjectVersion{}, ErrNotFound
		}
		if rows[0]["version_ok"] != "1" {
			return domain.ProjectVersion{}, domain.ErrVersionConflict
		}
		updated := versionFromRow(rows[0])
		store.appendActivity(projectID, actor.ID, "version", versionID, "updated", version.Name, name)
		return updated, nil
	} else if err := store.execOnly(updateSQL + fmt.Sprintf(" WHERE id = %d AND project_id = %d AND deleted_at IS NULL", versionID, projectID)); err != nil {
		return domain.ProjectVersion{}, err
	}
	store.appendActivity(projectID, actor.ID, "version", versionID, "updated", version.Name, name)
	updated, ok := store.versionByID(projectID, versionID)
	if !ok {
		return domain.ProjectVersion{}, ErrNotFound
	}
	return updated, nil
}

func (store *MySQLCLIStore) ListTaskLists(projectID int64) []domain.TaskList {
	rows, err := store.queryRows(fmt.Sprintf("SELECT id, project_id, parent_id, name, created_by, owner_id, created_at, updated_at FROM task_lists WHERE project_id = %d ORDER BY id", projectID))
	if err != nil {
		return nil
	}
	items := make([]domain.TaskList, 0, len(rows))
	for _, row := range rows {
		items = append(items, taskListFromRow(row))
	}
	return items
}

// table is the task_lists or bug_lists constant supplied by the caller.
func (store *MySQLCLIStore) checkNewList(table string, projectID, parentID int64, name string) error {
	if parentID < 0 {
		return ErrInvalidState
	}
	rows, err := store.queryRows(fmt.Sprintf(
		"SELECT (%d = 0 OR EXISTS(SELECT 1 FROM %s WHERE project_id = p.id AND id = %d)) AS parent_ok, "+
			"EXISTS(SELECT 1 FROM %s WHERE project_id = p.id AND LOWER(name) = LOWER(%s)) AS duplicate_name "+
			"FROM projects p WHERE p.id = %d AND p.deleted_at IS NULL",
		parentID, table, parentID, table, sqlString(name), projectID))
	if err != nil {
		return err
	}
	if len(rows) == 0 || rows[0]["parent_ok"] != "1" {
		return ErrNotFound
	}
	if rows[0]["duplicate_name"] == "1" {
		return ErrDuplicate
	}
	return nil
}

func (store *MySQLCLIStore) CreateTaskList(input CreateTaskListInput, actor domain.User) (domain.TaskList, error) {
	if !store.HasProjectPermission(actor, input.ProjectID, "task:list_manage") {
		return domain.TaskList{}, ErrUnauthorized
	}
	name := strings.TrimSpace(input.Name)
	if input.ProjectID == 0 || name == "" {
		return domain.TaskList{}, errors.New("project_id and name are required")
	}
	if err := store.checkNewList("task_lists", input.ProjectID, input.ParentID, name); err != nil {
		return domain.TaskList{}, err
	}
	id, err := store.execInsert(createTaskListWithDefaultsSQL(input, actor))
	if err != nil {
		return domain.TaskList{}, err
	}
	if id <= 0 {
		return domain.TaskList{}, ErrNotFound
	}
	rows, err := store.queryRows(fmt.Sprintf("SELECT id, project_id, parent_id, name, created_by, owner_id, created_at, updated_at FROM task_lists WHERE id = %d LIMIT 1", id))
	if err != nil || len(rows) == 0 {
		return domain.TaskList{}, ErrNotFound
	}
	item := taskListFromRow(rows[0])
	store.appendActivity(item.ProjectID, actor.ID, "task_list", item.ID, "created", "", item.Name)
	return item, nil
}

func (store *MySQLCLIStore) UpdateTaskList(projectID int64, taskListID int64, input UpdateTaskListInput, actor domain.User) (domain.TaskList, error) {
	if !store.HasProjectPermission(actor, projectID, "task:list_manage") {
		return domain.TaskList{}, ErrUnauthorized
	}
	name := strings.TrimSpace(input.Name)
	if projectID == 0 || taskListID == 0 || name == "" {
		return domain.TaskList{}, errors.New("project_id, task_list_id and name are required")
	}
	rows, err := store.queryRows(fmt.Sprintf("SELECT id, name FROM task_lists WHERE id = %d AND project_id = %d LIMIT 1", taskListID, projectID))
	if err != nil {
		return domain.TaskList{}, err
	}
	if len(rows) == 0 {
		return domain.TaskList{}, ErrNotFound
	}
	oldName := rows[0]["name"]
	duplicates, err := store.queryRows(fmt.Sprintf("SELECT id FROM task_lists WHERE project_id = %d AND id <> %d AND LOWER(name) = LOWER(%s) LIMIT 1", projectID, taskListID, sqlString(name)))
	if err != nil {
		return domain.TaskList{}, err
	}
	if len(duplicates) > 0 {
		return domain.TaskList{}, ErrDuplicate
	}
	if err := store.execOnly(fmt.Sprintf("UPDATE task_lists SET name = %s WHERE id = %d AND project_id = %d", sqlString(name), taskListID, projectID)); err != nil {
		return domain.TaskList{}, err
	}
	rows, err = store.queryRows(fmt.Sprintf("SELECT id, project_id, parent_id, name, created_by, owner_id, created_at, updated_at FROM task_lists WHERE id = %d AND project_id = %d LIMIT 1", taskListID, projectID))
	if err != nil {
		return domain.TaskList{}, err
	}
	if len(rows) == 0 {
		return domain.TaskList{}, ErrNotFound
	}
	item := taskListFromRow(rows[0])
	if oldName != item.Name {
		store.appendActivity(projectID, actor.ID, "task_list", item.ID, "updated", oldName, item.Name)
	}
	return item, nil
}

func (store *MySQLCLIStore) ListTasks(projectID int64) []domain.Task {
	return listTasksWithQuery(projectID, store.queryRows)
}

func listTasksWithQuery(projectID int64, queryRows func(string) ([]map[string]string, error)) []domain.Task {
	return listProjectTasks(projectID, 0, queryRows)
}

func listProjectTasks(projectID, parentID int64, queryRows func(string) ([]map[string]string, error)) []domain.Task {
	filter := ""
	if parentID > 0 {
		filter = fmt.Sprintf(" AND parent_task_id = %d", parentID)
	}
	rows, err := queryRows(fmt.Sprintf("SELECT %s FROM tasks WHERE project_id = %d AND deleted_at IS NULL%s ORDER BY id", taskReadColumns, projectID, filter))
	if err != nil {
		return nil
	}
	followers := make(map[int64][]int64)
	if len(rows) > 0 {
		followerRows, followerErr := queryRows(fmt.Sprintf("SELECT tf.task_id, tf.user_id FROM task_followers tf JOIN tasks t ON t.id = tf.task_id WHERE t.project_id = %d AND t.deleted_at IS NULL%s ORDER BY tf.task_id, tf.user_id", projectID, filter))
		if followerErr == nil {
			for _, row := range followerRows {
				id := toInt64(row["task_id"])
				followers[id] = append(followers[id], toInt64(row["user_id"]))
			}
		}
	}
	tasks := make([]domain.Task, 0, len(rows))
	for _, row := range rows {
		task := taskFromRow(row)
		task.FollowerIDs = automaticTaskFollowerIDs(task, followers[task.ID])
		tasks = append(tasks, task)
	}
	return tasks
}

func (store *MySQLCLIStore) CreateTask(input CreateTaskInput, actor domain.User) (domain.Task, error) {
	title := strings.TrimSpace(input.Title)
	if input.ProjectID == 0 || title == "" {
		return domain.Task{}, errors.New("project_id and title are required")
	}
	projects, err := store.queryRows(fmt.Sprintf("SELECT id FROM projects WHERE id = %d AND deleted_at IS NULL", input.ProjectID))
	if err != nil {
		return domain.Task{}, err
	}
	if len(projects) == 0 {
		return domain.Task{}, ErrNotFound
	}
	grants, err := store.ProjectPermissions(actor, input.ProjectID)
	if err != nil {
		return domain.Task{}, err
	}
	if !grants["task:create"] || (input.AssigneeID != 0 && !grants["task:assign"]) {
		return domain.Task{}, ErrUnauthorized
	}
	customJSON, customGuard := "JSON_OBJECT()", "1=1"
	if len(input.CustomFields) > 0 {
		if !grants["field:update"] {
			return domain.Task{}, ErrUnauthorized
		}
		if err := validateTaskCustomFields(input.CustomFields); err != nil {
			return domain.Task{}, err
		}
		defs, err := store.ListTaskCustomFieldDefinitions(input.ProjectID, actor)
		if err != nil {
			return domain.Task{}, err
		}
		customGuard, err = taskCreationCustomGuardSQL(input.ProjectID, defs, input.CustomFields)
		if err != nil {
			return domain.Task{}, err
		}
		encoded, err := json.Marshal(input.CustomFields)
		if err != nil {
			return domain.Task{}, err
		}
		customJSON = sqlString(string(encoded))
	}
	fieldConfigurations, err := store.ListProjectFieldConfigurations(input.ProjectID, actor)
	if err != nil {
		return domain.Task{}, err
	}
	if input.ParentTaskID != 0 {
		parent, ok := store.TaskByID(input.ParentTaskID)
		if !ok {
			return domain.Task{}, errors.New("invalid parent_task_id")
		}
		if parent.ProjectID != input.ProjectID {
			return domain.Task{}, errors.New("parent_task_id must belong to the same project")
		}
	}
	if input.AssigneeID != 0 {
		assignee, ok, err := store.AuthenticationUserByID(input.AssigneeID)
		if err != nil {
			return domain.Task{}, err
		}
		if !ok || !store.CanViewProject(assignee, input.ProjectID) {
			return domain.Task{}, ErrUnauthorized
		}
	}
	startDate, dueDate, err := normalizeTaskDates(input.StartDate, input.DueDate, input.DateSettings)
	if err != nil {
		return domain.Task{}, err
	}
	dateSettings, startDate, dueDate, err := normalizeCreateTaskDateSettings(input.DateSettings, startDate, dueDate, time.Now())
	if err != nil {
		return domain.Task{}, err
	}
	taskListID := input.TaskListID
	if !store.validTaskGroup(input.ProjectID, taskListID, input.TaskGroupID, actor) {
		return domain.Task{}, ErrInvalidState
	}
	if taskListID != 0 {
		taskListRows, err := store.queryRows(fmt.Sprintf("SELECT id FROM task_lists WHERE id = %d AND project_id = %d LIMIT 1", taskListID, input.ProjectID))
		if err != nil {
			return domain.Task{}, err
		}
		if len(taskListRows) == 0 {
			return domain.Task{}, errors.New("invalid task_list_id")
		}
	}
	followerIDs := uniquePositiveIDs(input.FollowerIDs)
	for _, followerID := range followerIDs {
		if !store.CanViewProject(domain.User{ID: followerID, CompanyRole: domain.CompanyRoleMember}, input.ProjectID) {
			return domain.Task{}, ErrUnauthorized
		}
	}
	taskType := input.Type
	if taskType == "" {
		taskType = domain.TaskTypeOther
	}
	priority := input.Priority
	if priority == "" {
		priority = "P2"
	}
	status := strings.TrimSpace(input.Status)
	if status == "" {
		status = domain.TaskStatusNew
	}
	var creationGroup domain.TaskGroup
	if taskListID > 0 {
		rows, groupErr := store.queryRows(fmt.Sprintf("SELECT id,project_id,task_list_id,name,sort_order FROM task_groups WHERE project_id=%d AND task_list_id=%d", input.ProjectID, taskListID))
		if groupErr != nil {
			return domain.Task{}, groupErr
		}
		groups := make([]domain.TaskGroup, 0, len(rows))
		for _, row := range rows {
			groups = append(groups, taskGroupFromRow(row))
		}
		if group, found := taskCreationStatusGroup(groups, input.TaskGroupID, status); found {
			creationGroup = group
			input.TaskGroupID, status = group.ID, taskGroupStatus(group)
		}
	}
	if creationGroup.ID == 0 {
		if err := ValidateProjectFieldValue(fieldConfigurations, "task", "status", status); err != nil {
			return domain.Task{}, err
		}
	}
	if err := ValidateProjectFieldValue(fieldConfigurations, "task", "priority", priority); err != nil {
		return domain.Task{}, err
	}
	statusConfiguration, _ := findProjectFieldConfiguration(fieldConfigurations, "task", "status")
	priorityConfiguration, _ := findProjectFieldConfiguration(fieldConfigurations, "task", "priority")
	statusGuard := "1=1"
	if creationGroup.ID == 0 {
		statusGuard, err = buildProjectFieldOptionGuardSQL(statusConfiguration, status, false, "status")
		if err != nil {
			return domain.Task{}, err
		}
	}
	priorityGuard, err := buildProjectFieldOptionGuardSQL(priorityConfiguration, priority, false, "priority")
	if err != nil {
		return domain.Task{}, err
	}
	completedAt := "NULL"
	if dateReminderTaskComplete(domain.Task{Status: status}) {
		completedAt = "NOW()"
	}
	insertTaskSQL := fmt.Sprintf(
		"INSERT INTO tasks (project_id, parent_task_id, module_id, version_id, title, description, type, status, priority, assignee_id, start_date, due_date, task_list_id, task_group_id, created_by, updated_by, completed_at, estimate_hours, custom_fields, reporter_id) SELECT %d, %d, %d, %d, %s, %s, %s, %s, %s, %d, %s, %s, %d, %d, %d, %d, %s, %.2f, %s, %d FROM projects WHERE id = %d AND deleted_at IS NULL AND %s AND %s AND %s",
		input.ProjectID, input.ParentTaskID, input.ModuleID, input.VersionID, sqlString(title), sqlString(input.Description), sqlString(taskType), sqlString(status), sqlString(priority), input.AssigneeID, sqlNullableString(startDate), sqlNullableString(dueDate), taskListID, input.TaskGroupID, actor.ID, actor.ID,
		completedAt, input.EstimateHours, customJSON, actor.ID, input.ProjectID, statusGuard, priorityGuard, customGuard,
	)
	if creationGroup.ID > 0 {
		insertTaskSQL += fmt.Sprintf(" AND EXISTS (SELECT id FROM task_groups WHERE id=%d AND name=%s LOCK IN SHARE MODE)", creationGroup.ID, sqlString(creationGroup.Name))
	}
	if input.AssigneeID != 0 {
		insertTaskSQL += " AND " + assignmentGrantSQL(input.ProjectID, actor.ID, "task", true)
	}
	if input.TaskGroupID > 0 {
		insertTaskSQL += fmt.Sprintf(" AND EXISTS (SELECT id FROM task_groups WHERE id=%d AND project_id=%d AND task_list_id=%d LOCK IN SHARE MODE)", input.TaskGroupID, input.ProjectID, taskListID)
	}
	var id int64
	if len(dateSettings) == 0 {
		id, err = store.execInsert("START TRANSACTION; " + insertTaskSQL + "; SET @created_task_id=IF(ROW_COUNT()=1,LAST_INSERT_ID(),NULL); " + desktopCreationSQL + "; COMMIT; SELECT @created_task_id AS id;")
	} else {
		atomicFollowerIDs := automaticTaskFollowerIDs(domain.Task{CreatedBy: actor.ID, AssigneeID: input.AssigneeID}, followerIDs)
		rows, queryErr := store.queryRows(buildCreateTaskWithDateSettingsSQL(insertTaskSQL, input.ProjectID, dateSettings, atomicFollowerIDs, followerIDs, actor))
		err = normalizeMySQLError(queryErr)
		if err == nil && len(rows) > 0 {
			if rows[0]["project_exists"] == "0" {
				err = ErrNotFound
			} else if rows[0]["permission_ok"] == "0" {
				err = ErrUnauthorized
			} else if rows[0]["definition_ok"] == "0" {
				err = domain.ErrInvalidDateSetting
			}
			id = toInt64(rows[0]["id"])
		}
		if err == nil && id == 0 {
			err = ErrNotFound
		}
	}
	if err != nil {
		return domain.Task{}, err
	}
	if id == 0 {
		return domain.Task{}, ErrInvalidState
	}
	if len(dateSettings) == 0 {
		for _, followerID := range followerIDs {
			if err := store.execOnly(fmt.Sprintf("INSERT INTO task_followers (task_id, user_id) VALUES (%d, %d)", id, followerID)); err != nil {
				return domain.Task{}, err
			}
		}
		if err := store.ensureAutomaticTaskFollowers(domain.Task{ID: id, CreatedBy: actor.ID, AssigneeID: input.AssigneeID}); err != nil {
			return domain.Task{}, err
		}
	}
	store.appendActivity(input.ProjectID, actor.ID, "task", id, "created", "", title)
	if input.AssigneeID != 0 {
		store.appendActivity(input.ProjectID, actor.ID, "task", id, "assignee_changed", "", formatID(input.AssigneeID))
		store.appendNotification(input.AssigneeID, "任务指派", "你被指派任务："+title, "task", id, actor.ID)
	}
	return store.mustTask(id)
}

func (store *MySQLCLIStore) TaskByID(id int64) (domain.Task, bool) {
	rows, err := store.queryRows(fmt.Sprintf("SELECT %s FROM tasks WHERE id = %d AND deleted_at IS NULL LIMIT 1", taskReadColumns, id))
	if err != nil || len(rows) == 0 {
		return domain.Task{}, false
	}
	task := taskFromRow(rows[0])
	task.FollowerIDs = automaticTaskFollowerIDs(task, store.taskFollowerIDs(task.ID))
	return task, true
}

func softDeleteTaskSQL(taskID int64, actorID int64) string {
	return fmt.Sprintf(
		"UPDATE tasks SET deleted_at = NOW(), updated_by = %d, updated_at = NOW() WHERE id = %d AND deleted_at IS NULL; SELECT ROW_COUNT() AS affected",
		actorID,
		taskID,
	)
}

func taskDeleteAffectedRows(rows []map[string]string) (int64, error) {
	if len(rows) != 1 {
		return 0, errors.New("invalid task delete affected rows")
	}
	affected, err := strconv.ParseInt(strings.TrimSpace(rows[0]["affected"]), 10, 64)
	if err != nil || affected < 0 {
		return 0, errors.New("invalid task delete affected rows")
	}
	return affected, nil
}

func checkDeleteTaskResult(rows []map[string]string) error {
	affected, err := taskDeleteAffectedRows(rows)
	if err != nil {
		return err
	}
	switch {
	case rows[0]["entity_exists"] == "0" && rows[0]["permission_ok"] == "0" && affected == 0:
		return ErrNotFound
	case rows[0]["entity_exists"] == "1" && rows[0]["permission_ok"] == "0" && affected == 0:
		return ErrUnauthorized
	case rows[0]["entity_exists"] == "1" && rows[0]["permission_ok"] == "1" && affected == 1:
		return nil
	default:
		return errors.New("inconsistent task delete result")
	}
}

func (store *MySQLCLIStore) DeleteTask(taskID int64, actor domain.User) (domain.Task, error) {
	task, ok := store.TaskByID(taskID)
	if !ok {
		return domain.Task{}, ErrNotFound
	}
	rows, err := store.queryRows(softDeleteTaskWithRemindersSQL(taskID, actor.ID))
	if err != nil {
		return domain.Task{}, normalizeMySQLError(err)
	}
	if err := checkDeleteTaskResult(rows); err != nil {
		return domain.Task{}, err
	}
	return task, nil
}

func (store *MySQLCLIStore) UpdateTask(taskID int64, input UpdateTaskInput, actor domain.User) (domain.Task, error) {
	title := strings.TrimSpace(input.Title)
	if title == "" {
		return domain.Task{}, errors.New("title is required")
	}
	taskType := strings.TrimSpace(input.Type)
	if taskType == "" {
		taskType = domain.TaskTypeOther
	}
	priority := strings.TrimSpace(input.Priority)
	if priority == "" {
		priority = "P2"
	}
	task, ok := store.TaskByID(taskID)
	if !ok {
		return domain.Task{}, ErrNotFound
	}
	grants, err := store.ProjectPermissions(actor, task.ProjectID)
	if err != nil {
		return domain.Task{}, err
	}
	assign := !input.KeepAssignee && input.AssigneeID != task.AssigneeID
	if !grants["field:update"] || (assign && !grants["task:assign"]) {
		return domain.Task{}, ErrUnauthorized
	}
	fieldConfigurations, err := store.ListProjectFieldConfigurations(task.ProjectID, actor)
	if err != nil {
		return domain.Task{}, err
	}
	if err := validateConfiguredFieldValueChange(fieldConfigurations, "task", "priority", task.Priority, priority); err != nil {
		return domain.Task{}, err
	}
	priorityConfiguration, _ := findProjectFieldConfiguration(fieldConfigurations, "task", "priority")
	priorityGuard, err := buildProjectFieldOptionGuardSQL(priorityConfiguration, priority, task.Priority == priority, "priority")
	if err != nil {
		return domain.Task{}, err
	}
	if assign && input.AssigneeID != 0 {
		assignee, ok := store.UserByID(input.AssigneeID)
		if !ok || assignee.Status != "active" || !store.CanViewProject(assignee, task.ProjectID) {
			return domain.Task{}, ErrUnauthorized
		}
	}
	assigneeClause, assignmentGrant := "", ""
	if assign {
		assigneeClause = fmt.Sprintf(", assignee_id = %d", input.AssigneeID)
		assignmentGrant = assignmentGrantSQL(task.ProjectID, actor.ID, "task", false)
	}
	updated, err := store.updateTaskWithDesktopEvents(&task, fmt.Sprintf(
		"UPDATE tasks SET module_id = %d, version_id = %d, title = %s, description = %s, type = %s, priority = %s%s, updated_by = %d WHERE id = %d AND deleted_at IS NULL AND %s",
		input.ModuleID, input.VersionID, sqlString(title), sqlString(strings.TrimSpace(input.Description)), sqlString(taskType), sqlString(priority), assigneeClause, actor.ID, taskID, priorityGuard,
	), nil, assignmentGrant)
	if err != nil {
		return domain.Task{}, err
	}
	if err := store.ensureAutomaticTaskFollowers(updated); err != nil {
		return domain.Task{}, err
	}
	appendTaskFieldActivity(task, updated, actor, nil, store.appendActivity)
	if task.AssigneeID != updated.AssigneeID {
		store.appendActivity(task.ProjectID, actor.ID, "task", task.ID, "assignee_changed", formatID(task.AssigneeID), formatID(updated.AssigneeID))
		if updated.AssigneeID != 0 {
			store.appendNotification(updated.AssigneeID, "任务指派", "你被指派任务："+title, "task", task.ID, actor.ID)
		}
	}
	return store.mustTask(taskID)
}

func (store *MySQLCLIStore) UpdateTaskFields(taskID int64, input UpdateTaskFieldsInput, actor domain.User) (domain.Task, error) {
	if input.Status == nil && input.AssigneeID == nil && input.StartDate == nil && input.DueDate == nil && input.Priority == nil && input.TaskListID == nil && input.Description == nil && input.FollowerIDs == nil && input.CustomFields == nil {
		return domain.Task{}, errors.New("no task fields supplied")
	}
	task, ok := store.TaskByID(taskID)
	if !ok {
		return domain.Task{}, ErrNotFound
	}
	grants, err := store.ProjectPermissions(actor, task.ProjectID)
	if err != nil {
		return domain.Task{}, err
	}
	input.StartDate, input.DueDate = changedWorkItemDates(task.StartDate, task.DueDate, input.StartDate, input.DueDate)
	datesChanged := input.StartDate != nil || input.DueDate != nil
	if !grants["field:update"] || (datesChanged && !store.canEditWorkItemDates(actor, grants, task.ProjectID, task.CreatedBy, task.AssigneeID)) {
		return domain.Task{}, ErrUnauthorized
	}
	fieldConfigurations, err := store.ListProjectFieldConfigurations(task.ProjectID, actor)
	if err != nil {
		return domain.Task{}, err
	}
	fieldGuards := make([]string, 0, 2)
	startDate, dueDate := task.StartDate, task.DueDate
	if input.StartDate != nil {
		if startDate, err = validTaskInlineDate(*input.StartDate, "start_date"); err != nil {
			return domain.Task{}, err
		}
	}
	if input.DueDate != nil {
		if dueDate, err = validTaskInlineDate(*input.DueDate, "due_date"); err != nil {
			return domain.Task{}, err
		}
	}
	if startDate != "" && dueDate != "" && dueDate < startDate {
		return domain.Task{}, errors.New("due_date must not be before start_date")
	}
	var statusGroup domain.TaskGroup
	groupLabels := make(map[int64]string)
	if input.Move != nil {
		move := input.Move
		if !move.matchesTask(task, input) {
			return domain.Task{}, ErrInvalidState
		}
		statusGroup = domain.TaskGroup{ID: move.ToGroupID, ProjectID: task.ProjectID, TaskListID: move.ToListID, Name: move.ToName}
		groupLabels[task.TaskGroupID] = move.FromName
		status := taskGroupStatus(statusGroup)
		input.Status = &status
	} else if input.Status != nil && (task.TaskGroupID > 0 || strings.HasPrefix(*input.Status, "group:")) {
		if input.TaskListID != nil && *input.TaskListID != task.TaskListID {
			return domain.Task{}, ErrInvalidState
		}
		groups, err := store.ListTaskGroups(task.ProjectID, actor)
		if err != nil {
			return domain.Task{}, err
		}
		statusGroup, err = selectedTaskStatusGroup(groups, task, strings.TrimSpace(*input.Status))
		if err != nil {
			return domain.Task{}, err
		}
		for _, group := range groups {
			groupLabels[group.ID] = group.Name
		}
		status := taskGroupStatus(statusGroup)
		input.Status = &status
	}
	if input.Status != nil && statusGroup.ID == 0 {
		*input.Status = strings.TrimSpace(*input.Status)
		if err := validateConfiguredTaskStatusChange(fieldConfigurations, task.Status, *input.Status); err != nil {
			return domain.Task{}, err
		}
		configuration, _ := findProjectFieldConfiguration(fieldConfigurations, "task", "status")
		guard, err := buildProjectFieldOptionGuardSQL(configuration, *input.Status, task.Status == *input.Status, "status")
		if err != nil {
			return domain.Task{}, err
		}
		fieldGuards = append(fieldGuards, guard)
	}
	if input.AssigneeID != nil {
		if !grants["task:assign"] || (*input.AssigneeID != 0 && !store.canAssignProjectUser(task.ProjectID, *input.AssigneeID)) {
			return domain.Task{}, ErrUnauthorized
		}
	}
	patchGrant := workItemPatchGrantSQL(task.ProjectID, actor.ID, "task", input.AssigneeID != nil, datesChanged)
	if input.TaskListID != nil && *input.TaskListID != 0 {
		rows, err := store.queryRows(fmt.Sprintf("SELECT id FROM task_lists WHERE id = %d AND project_id = %d LIMIT 1", *input.TaskListID, task.ProjectID))
		if err != nil {
			return domain.Task{}, err
		}
		if len(rows) == 0 {
			return domain.Task{}, errors.New("invalid task_list_id")
		}
	}
	if input.Priority != nil {
		*input.Priority = strings.TrimSpace(*input.Priority)
		if err := validateConfiguredFieldValueChange(fieldConfigurations, "task", "priority", task.Priority, *input.Priority); err != nil {
			return domain.Task{}, err
		}
		configuration, _ := findProjectFieldConfiguration(fieldConfigurations, "task", "priority")
		guard, err := buildProjectFieldOptionGuardSQL(configuration, *input.Priority, task.Priority == *input.Priority, "priority")
		if err != nil {
			return domain.Task{}, err
		}
		fieldGuards = append(fieldGuards, guard)
	}
	if input.CustomFields != nil {
		if err := validateTaskCustomFields(*input.CustomFields); err != nil {
			return domain.Task{}, err
		}
	}
	followerIDs := []int64(nil)
	if input.FollowerIDs != nil {
		followerIDs = uniquePositiveIDs(*input.FollowerIDs)
		for _, followerID := range followerIDs {
			if !store.CanViewProject(domain.User{ID: followerID, CompanyRole: domain.CompanyRoleMember}, task.ProjectID) {
				return domain.Task{}, ErrUnauthorized
			}
		}
	}
	sets := []string{"updated_by = " + strconv.FormatInt(actor.ID, 10)}
	if input.Status != nil {
		sets = append(sets, "status = "+sqlString(*input.Status))
	}
	if input.AssigneeID != nil {
		sets = append(sets, "assignee_id = "+strconv.FormatInt(*input.AssigneeID, 10))
	}
	if input.StartDate != nil {
		sets = append(sets, "start_date = "+sqlNullableString(startDate))
	}
	if input.DueDate != nil {
		sets = append(sets, "due_date = "+sqlNullableString(dueDate))
	}
	if input.Priority != nil {
		sets = append(sets, "priority = "+sqlString(strings.TrimSpace(*input.Priority)))
	}
	if input.TaskListID != nil {
		sets = append(sets, "task_list_id = "+strconv.FormatInt(*input.TaskListID, 10))
	}
	if input.Description != nil {
		sets = append(sets, "description = "+sqlString(strings.TrimSpace(*input.Description)))
	}
	if input.CustomFields != nil {
		encoded, _ := json.Marshal(*input.CustomFields)
		sets = append(sets, "custom_fields = "+sqlString(string(encoded)))
	}
	updateSQL := "UPDATE tasks SET " + strings.Join(sets, ", ") + " WHERE id = " + strconv.FormatInt(taskID, 10) + " AND deleted_at IS NULL"
	var updated domain.Task
	var followerChanges []string
	if input.FollowerIDs != nil {
		followerChanges = replaceFollowersSQL(true, taskID, followerIDs, actor.ID, "@audit_old_project_id", "@audit_old_created_by", "@desktop_affected=1")
	}
	if len(fieldGuards) > 0 {
		updateSQL += " AND " + strings.Join(fieldGuards, " AND ")
	}
	if statusGroup.ID > 0 {
		// Use the current row's group under the same project/rule lock as the
		// dedicated transition endpoint; do not allow a stale request to bypass rules.
		completedAt := "NULL"
		if *input.Status == "done" || *input.Status == "closed" {
			completedAt = "COALESCE(completed_at, NOW())"
		}
		updateSQL = strings.Replace(updateSQL, "UPDATE tasks SET ", fmt.Sprintf("UPDATE tasks SET task_group_id=%d, completed_at=%s, ", statusGroup.ID, completedAt), 1)
		statements := []string{"START TRANSACTION", groupWorkflowLockSQL(task.ProjectID, "task")}
		if input.Move != nil {
			statements = append(statements, input.Move.lockSQL("task", actor.ID))
			updateSQL += " AND " + input.Move.guardSQL("task")
		} else {
			updateSQL += fmt.Sprintf(" AND project_id=%d AND task_list_id=%d AND EXISTS(SELECT 1 FROM task_groups WHERE id=%d AND project_id=%d AND task_list_id=%d AND name=%s) AND %s", task.ProjectID, task.TaskListID, statusGroup.ID, task.ProjectID, task.TaskListID, sqlString(statusGroup.Name), groupWorkflowAllowedSQL("task_group_id", statusGroup.ID))
		}
		statements = append(statements, taskAuditMutationSQL(taskID, updateSQL, patchGrant)...)
		statements = append(statements, followerChanges...)
		if completedAt != "NULL" {
			statements = append(statements, taskGroupReminderCancelSQL(task.ID, "@desktop_affected=1")...)
		}
		statements = append(statements, taskAuditResultSQL(taskID, "@desktop_affected"), "COMMIT")
		updated, err = store.taskUpdateSnapshots(&task, statements)
	} else {
		updated, err = store.updateTaskWithDesktopEvents(&task, updateSQL, followerChanges, patchGrant)
	}
	if err != nil {
		return domain.Task{}, err
	}
	updatedAssigneeID := task.AssigneeID
	if input.AssigneeID != nil {
		updatedAssigneeID = *input.AssigneeID
	}
	if err := store.ensureAutomaticTaskFollowers(domain.Task{ID: task.ID, CreatedBy: task.CreatedBy, AssigneeID: updatedAssigneeID}); err != nil {
		return domain.Task{}, err
	}
	if statusGroup.ID != 0 && task.TaskGroupID != statusGroup.ID {
		store.appendActivity(task.ProjectID, actor.ID, "task", task.ID, "group_status_changed", groupActivityLabel(groupLabels[task.TaskGroupID], task.Status), statusGroup.Name)
		store.appendTaskStatusNotification(task, task.Status, *input.Status, actor)
	} else if input.Status != nil && task.Status != *input.Status {
		store.appendActivity(task.ProjectID, actor.ID, "task", task.ID, "status_changed", task.Status, *input.Status)
		store.appendTaskStatusNotification(task, task.Status, *input.Status, actor)
	}
	if input.AssigneeID != nil && task.AssigneeID != *input.AssigneeID {
		store.appendActivity(task.ProjectID, actor.ID, "task", task.ID, "assignee_changed", formatID(task.AssigneeID), formatID(*input.AssigneeID))
		if *input.AssigneeID != 0 {
			store.appendNotification(*input.AssigneeID, "任务指派", "你被指派任务："+task.Title, "task", task.ID, actor.ID)
		}
	}
	var definitions []domain.TaskCustomFieldDefinition
	if input.CustomFields != nil {
		definitions, _ = store.ListTaskCustomFieldDefinitions(task.ProjectID, actor)
	}
	appendTaskFieldActivity(task, updated, actor, definitions, store.appendActivity)
	return store.mustTask(taskID)
}

func (store *MySQLCLIStore) UpdateTaskTitle(taskID int64, title string, actor domain.User) (domain.Task, error) {
	title = strings.TrimSpace(title)
	if title == "" {
		return domain.Task{}, errors.New("title is required")
	}
	task, ok := store.TaskByID(taskID)
	if !ok {
		return domain.Task{}, ErrNotFound
	}
	if !store.HasProjectPermission(actor, task.ProjectID, "field:update") {
		return domain.Task{}, ErrUnauthorized
	}
	rows, err := store.queryRows(fmt.Sprintf("START TRANSACTION; SELECT title INTO @old_title FROM tasks WHERE id=%d AND deleted_at IS NULL FOR UPDATE; UPDATE tasks SET title=%s,updated_by=%d WHERE id=%d AND deleted_at IS NULL; COMMIT; SELECT @old_title AS old_title", taskID, sqlString(title), actor.ID, taskID))
	if err != nil {
		return domain.Task{}, err
	}
	if len(rows) == 1 && rows[0]["old_title"] != "" && rows[0]["old_title"] != title {
		store.appendActivity(task.ProjectID, actor.ID, "task", task.ID, "updated", rows[0]["old_title"], title)
	}
	return store.mustTask(taskID)
}

func (store *MySQLCLIStore) UpdateTaskStatus(taskID int64, status string, actor domain.User) (domain.Task, error) {
	status = strings.TrimSpace(status)
	if strings.HasPrefix(status, "group:") {
		return store.updateTaskGroupStatus(taskID, status, actor)
	}
	task, ok := store.TaskByID(taskID)
	if !ok {
		return domain.Task{}, ErrNotFound
	}
	if !store.HasProjectPermission(actor, task.ProjectID, "field:update") {
		return domain.Task{}, ErrUnauthorized
	}
	if task.TaskGroupID > 0 {
		groups, err := store.ListTaskGroups(task.ProjectID, actor)
		if err != nil {
			return domain.Task{}, err
		}
		group, err := selectedTaskStatusGroup(groups, task, status)
		if err != nil {
			return domain.Task{}, err
		}
		return store.updateTaskGroupStatus(taskID, fmt.Sprintf("group:%d", group.ID), actor)
	}
	fieldConfigurations, err := store.ListProjectFieldConfigurations(task.ProjectID, actor)
	if err != nil {
		return domain.Task{}, err
	}
	if err := validateConfiguredTaskStatusChange(fieldConfigurations, task.Status, status); err != nil {
		return domain.Task{}, err
	}
	if task.Status == status {
		return task, nil
	}
	configuration, _ := findProjectFieldConfiguration(fieldConfigurations, "task", "status")
	guard, err := buildProjectFieldOptionGuardSQL(configuration, status, task.Status == status, "status")
	if err != nil {
		return domain.Task{}, err
	}
	rows, err := store.queryRows(updateTaskStatusWithRemindersGuardSQL(taskID, status, actor.ID, guard))
	if err != nil {
		return domain.Task{}, normalizeMySQLError(err)
	}
	if len(rows) != 1 || toInt64(rows[0]["affected"]) != 1 {
		return domain.Task{}, ErrInvalidState
	}
	oldStatus := rows[0]["old_status"]
	if oldStatus != status {
		store.appendActivity(task.ProjectID, actor.ID, "task", task.ID, "status_changed", oldStatus, status)
		store.appendTaskStatusNotification(task, oldStatus, status, actor)
	}
	return store.mustTask(taskID)
}

func (store *MySQLCLIStore) UpdateTaskAssignee(taskID int64, assigneeID int64, actor domain.User) (domain.Task, error) {
	task, ok := store.TaskByID(taskID)
	if !ok {
		return domain.Task{}, ErrNotFound
	}
	grants, err := store.ProjectPermissions(actor, task.ProjectID)
	if err != nil {
		return domain.Task{}, err
	}
	if !grants["field:update"] || !grants["task:assign"] {
		return domain.Task{}, ErrUnauthorized
	}
	if assigneeID != 0 && !store.canAssignProjectUser(task.ProjectID, assigneeID) {
		return domain.Task{}, ErrUnauthorized
	}
	mutation := fmt.Sprintf("UPDATE tasks SET assignee_id = %d, updated_by = %d WHERE id = %d AND deleted_at IS NULL", assigneeID, actor.ID, taskID)
	rows, err := store.queryRows(taskDesktopUpdateSQL(taskID, mutation, assignmentGrantSQL(task.ProjectID, actor.ID, "task", false)))
	if err != nil {
		return domain.Task{}, err
	}
	if len(rows) != 1 {
		return domain.Task{}, ErrInvalidState
	}
	if rows[0]["assignment_allowed"] != "1" {
		return domain.Task{}, ErrUnauthorized
	}
	task.AssigneeID = toInt64(rows[0]["old_assignee"])
	if task.AssigneeID != assigneeID && rows[0]["affected"] != "1" {
		return domain.Task{}, ErrInvalidState
	}
	if err := store.ensureAutomaticTaskFollowers(domain.Task{ID: task.ID, CreatedBy: task.CreatedBy, AssigneeID: assigneeID}); err != nil {
		return domain.Task{}, err
	}
	if task.AssigneeID != assigneeID {
		store.appendActivity(task.ProjectID, actor.ID, "task", task.ID, "assignee_changed", formatID(task.AssigneeID), formatID(assigneeID))
	}
	if assigneeID != 0 && assigneeID != task.AssigneeID {
		store.appendNotification(assigneeID, "任务指派", "你被指派任务："+task.Title, "task", task.ID, actor.ID)
	}
	return store.mustTask(taskID)
}

func (store *MySQLCLIStore) ListTaskWorkLogs(taskID int64) []domain.TaskWorkLog {
	rows, err := store.queryRows(fmt.Sprintf(
		"SELECT id, project_id, task_id, user_id, minutes, work_date, description, created_at FROM task_work_logs WHERE task_id = %d ORDER BY id",
		taskID,
	))
	if err != nil {
		return nil
	}
	logs := make([]domain.TaskWorkLog, 0, len(rows))
	for _, row := range rows {
		logs = append(logs, taskWorkLogFromRow(row))
	}
	return logs
}

func (store *MySQLCLIStore) ListVisibleTaskWorkLogs(user domain.User, query TaskWorkLogQuery) ([]domain.TaskWorkLogEntry, domain.TaskWorkLogSummary, error) {
	if err := normalizeTaskWorkLogQuery(query); err != nil {
		return nil, domain.TaskWorkLogSummary{}, err
	}
	if query.ProjectID != 0 && !store.CanViewProject(user, query.ProjectID) {
		return nil, domain.TaskWorkLogSummary{}, ErrUnauthorized
	}
	where := []string{"1 = 1"}
	if query.ProjectID != 0 {
		where = append(where, fmt.Sprintf("twl.project_id = %d", query.ProjectID))
	}
	if query.TaskID != 0 {
		where = append(where, fmt.Sprintf("twl.task_id = %d", query.TaskID))
	}
	if query.UserID != 0 {
		where = append(where, fmt.Sprintf("twl.user_id = %d", query.UserID))
	}
	if query.DateFrom != "" {
		where = append(where, fmt.Sprintf("twl.work_date >= %s", sqlString(query.DateFrom)))
	}
	if query.DateTo != "" {
		where = append(where, fmt.Sprintf("twl.work_date <= %s", sqlString(query.DateTo)))
	}
	if !domain.IsCompanyAdmin(user.CompanyRole) {
		where = append(where, fmt.Sprintf("EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = twl.project_id AND pm.user_id = %d)", user.ID))
	}
	rows, err := store.queryRows(fmt.Sprintf(
		"SELECT twl.id, twl.project_id, p.name AS project_name, twl.task_id, t.title AS task_title, twl.user_id, u.display_name AS user_name, twl.minutes, twl.work_date, twl.description, twl.created_at FROM task_work_logs twl JOIN tasks t ON t.id = twl.task_id AND t.deleted_at IS NULL JOIN projects p ON p.id = twl.project_id AND p.deleted_at IS NULL JOIN users u ON u.id = twl.user_id WHERE %s ORDER BY twl.id",
		strings.Join(where, " AND "),
	))
	if err != nil {
		return nil, domain.TaskWorkLogSummary{}, err
	}
	entries := make([]domain.TaskWorkLogEntry, 0, len(rows))
	for _, row := range rows {
		entries = append(entries, taskWorkLogEntryFromRow(row))
	}
	return entries, buildTaskWorkLogSummary(entries), nil
}

func (store *MySQLCLIStore) CreateTaskWorkLog(input CreateTaskWorkLogInput, actor domain.User) (domain.TaskWorkLog, error) {
	minutes, workDate, description, err := normalizeTaskWorkLogInput(input)
	if err != nil {
		return domain.TaskWorkLog{}, err
	}
	task, ok := store.TaskByID(input.TaskID)
	if !ok {
		return domain.TaskWorkLog{}, ErrNotFound
	}
	if !store.CanViewProject(actor, task.ProjectID) {
		return domain.TaskWorkLog{}, ErrUnauthorized
	}
	id, err := store.execInsert(fmt.Sprintf(
		"INSERT INTO task_work_logs (project_id, task_id, user_id, minutes, work_date, description) VALUES (%d, %d, %d, %d, %s, %s); SELECT LAST_INSERT_ID() AS id;",
		task.ProjectID, task.ID, actor.ID, minutes, sqlString(workDate), sqlString(description),
	))
	if err != nil {
		return domain.TaskWorkLog{}, err
	}
	store.appendActivity(task.ProjectID, actor.ID, "task", task.ID, "work_logged", "", strconv.Itoa(minutes))
	rows, err := store.queryRows(fmt.Sprintf(
		"SELECT id, project_id, task_id, user_id, minutes, work_date, description, created_at FROM task_work_logs WHERE id = %d LIMIT 1",
		id,
	))
	if err != nil || len(rows) == 0 {
		return domain.TaskWorkLog{}, ErrNotFound
	}
	return taskWorkLogFromRow(rows[0]), nil
}

func (store *MySQLCLIStore) ListBugs(projectID int64) []domain.Bug {
	return listBugsWithDependencies(projectID, store.queryRows, store.loadAttachmentsForTargets)
}

func buildCreateBugSQL(input CreateBugInput, actor domain.User, status string) (string, error) {
	title := strings.TrimSpace(input.Title)
	if input.ProjectID == 0 || title == "" {
		return "", errors.New("project_id and title are required")
	}
	bugType, platforms, err := normalizeBugFixedFields(input.Type, input.Platforms)
	if err != nil {
		return "", err
	}
	startDate, dueDate, err := normalizeBugDates(input.StartDate, input.DueDate)
	if err != nil {
		return "", err
	}
	platformsJSON, err := json.Marshal(platforms)
	if err != nil {
		return "", err
	}
	severity := strings.TrimSpace(input.Severity)
	if severity == "" {
		severity = domain.BugSeverityMajor
	}
	priority := strings.TrimSpace(input.Priority)
	if priority == "" {
		priority = "P2"
	}
	reproducible := 0
	if input.IsReproducible {
		reproducible = 1
	}
	return fmt.Sprintf(
		"INSERT INTO bugs (bug_list_id, bug_group_id, project_id, module_id, found_version_id, fixed_version_id, related_task_id, related_test_case_id, title, description, bug_type, is_reproducible, platforms_json, severity, priority, status, assignee_id, start_date, due_date, reproduce_steps, expected_result, actual_result, environment, created_by, updated_by) VALUES (%d, %d, %d, %d, %d, %d, %d, %d, %s, %s, %s, %d, %s, %s, %s, %s, %d, %s, %s, %s, %s, %s, %s, %d, %d); SELECT LAST_INSERT_ID() AS id;",
		input.BugListID, input.BugGroupID, input.ProjectID, input.ModuleID, input.FoundVersionID, input.FixedVersionID, input.RelatedTaskID, input.RelatedTestCaseID, sqlString(title), sqlString(strings.TrimSpace(input.Description)), sqlString(bugType), reproducible, sqlString(string(platformsJSON)), sqlString(severity), sqlString(priority), sqlString(status), input.AssigneeID, sqlNullableDate(startDate), sqlNullableDate(dueDate), sqlString(strings.TrimSpace(input.ReproduceSteps)), sqlString(strings.TrimSpace(input.ExpectedResult)), sqlString(strings.TrimSpace(input.ActualResult)), sqlString(strings.TrimSpace(input.Environment)), actor.ID, actor.ID,
	), nil
}

func buildCreateConfiguredBugSQL(input CreateBugInput, actor domain.User, status string, guards []string) (string, error) {
	sql, err := buildCreateBugSQL(input, actor, status)
	if err != nil {
		return "", err
	}
	marker := "); SELECT LAST_INSERT_ID() AS id;"
	insert := strings.TrimSuffix(sql, marker)
	insert = strings.Replace(insert, ") VALUES (", ") SELECT ", 1)
	insert = strings.TrimSuffix(insert, ")")
	return insert + fmt.Sprintf(" FROM projects WHERE id = %d AND deleted_at IS NULL AND %s; SELECT LAST_INSERT_ID() AS id;", input.ProjectID, strings.Join(guards, " AND ")), nil
}

func buildUpdateBugSQL(bugID int64, input UpdateBugInput, actor domain.User, statusClause string) (string, error) {
	title := strings.TrimSpace(input.Title)
	if title == "" {
		return "", errors.New("title is required")
	}
	bugType, platforms, err := normalizeBugFixedFields(input.Type, input.Platforms)
	if err != nil {
		return "", err
	}
	platformsJSON, err := json.Marshal(platforms)
	if err != nil {
		return "", err
	}
	severity := strings.TrimSpace(input.Severity)
	if severity == "" {
		severity = domain.BugSeverityMajor
	}
	priority := strings.TrimSpace(input.Priority)
	if priority == "" {
		priority = "P2"
	}
	reproducible := 0
	if input.IsReproducible {
		reproducible = 1
	}
	dateClause := ""
	if input.StartDate != nil {
		dateClause += ", start_date = " + sqlNullableDate(strings.TrimSpace(*input.StartDate))
	}
	if input.DueDate != nil {
		dateClause += ", due_date = " + sqlNullableDate(strings.TrimSpace(*input.DueDate))
	}
	assigneeClause := ""
	if !input.KeepAssignee {
		assigneeClause = bugAssigneeClause(&input.AssigneeID)
	}
	return fmt.Sprintf(
		"UPDATE bugs SET module_id = %d, found_version_id = %d, fixed_version_id = %d, related_task_id = %d, related_test_case_id = %d, title = %s, description = %s, bug_type = %s, is_reproducible = %d, platforms_json = %s, severity = %s, priority = %s%s, reproduce_steps = %s, expected_result = %s, actual_result = %s, updated_by = %d%s%s WHERE id = %d AND deleted_at IS NULL",
		input.ModuleID, input.FoundVersionID, input.FixedVersionID, input.RelatedTaskID, input.RelatedTestCaseID, sqlString(title), sqlString(strings.TrimSpace(input.Description)), sqlString(bugType), reproducible, sqlString(string(platformsJSON)), sqlString(severity), sqlString(priority), assigneeClause, sqlString(strings.TrimSpace(input.ReproduceSteps)), sqlString(strings.TrimSpace(input.ExpectedResult)), sqlString(strings.TrimSpace(input.ActualResult)), actor.ID, dateClause, statusClause, bugID,
	), nil
}

func sqlNullableDate(value string) string {
	if strings.TrimSpace(value) == "" {
		return "NULL"
	}
	return sqlString(strings.TrimSpace(value))
}

func buildAtomicBugUpdateSQL(bugID int64, updateSQL string, assignmentGrant ...string) string {
	oldColumns := auditOldColumns(bugSelectColumns)
	parts := []string{
		"START TRANSACTION",
		"SET @updated_bug_id = NULL",
		fmt.Sprintf("SELECT id INTO @updated_bug_id FROM bugs WHERE id = %d AND deleted_at IS NULL FOR UPDATE", bugID),
		fmt.Sprintf("SELECT %s INTO %s FROM bugs WHERE id = @updated_bug_id", bugSelectColumns, oldColumns),
	}
	guard, grantColumn := "", ""
	if len(assignmentGrant) > 0 && assignmentGrant[0] != "" {
		parts = append(parts, "SET @assignment_allowed = "+assignmentGrant[0])
		guard = " AND @assignment_allowed = 1"
		grantColumn = ",@assignment_allowed AS assignment_allowed"
	}
	parts = append(parts, strings.TrimSuffix(strings.TrimSpace(updateSQL), ";")+" AND @updated_bug_id IS NOT NULL"+guard)
	for _, statement := range bugLegacyDateSettingsSyncSQL(bugID) {
		parts = append(parts, statement+guard)
	}
	parts = append(parts, fmt.Sprintf("SELECT %s,0 AS audit_stage%s FROM bugs WHERE id = @updated_bug_id AND deleted_at IS NULL UNION ALL SELECT %s,0,1%s WHERE @updated_bug_id IS NOT NULL ORDER BY audit_stage", bugReadColumns, grantColumn, oldColumns, grantColumn), "COMMIT")
	return strings.Join(parts, ";\n") + ";"
}

func executeAtomicBugUpdate(before *domain.Bug, updateSQL string, queryRows func(string) ([]map[string]string, error), assignmentGrant ...string) (domain.Bug, error) {
	bugID := before.ID
	rows, err := queryRows(buildAtomicBugUpdateSQL(bugID, updateSQL, assignmentGrant...))
	if err != nil {
		return domain.Bug{}, normalizeMySQLError(err)
	}
	if len(rows) == 0 {
		return domain.Bug{}, ErrNotFound
	}
	if len(rows) != 2 {
		return domain.Bug{}, ErrInvalidState
	}
	if len(assignmentGrant) > 0 && assignmentGrant[0] != "" && rows[0]["assignment_allowed"] != "1" {
		return domain.Bug{}, ErrUnauthorized
	}
	*before = bugFromRow(rows[1])
	return bugFromRow(rows[0]), nil
}

func (store *MySQLCLIStore) loadAttachmentsForTargets(targetType string, targetIDs []int64) map[int64][]domain.Attachment {
	return loadAttachmentsForTargetsWithQuery(targetType, targetIDs, store.queryRows)
}

func loadAttachmentsForTargetsWithQuery(targetType string, targetIDs []int64, queryRows func(string) ([]map[string]string, error)) map[int64][]domain.Attachment {
	grouped := make(map[int64][]domain.Attachment)
	uniqueIDs := make(map[int64]struct{}, len(targetIDs))
	for _, targetID := range targetIDs {
		if targetID > 0 {
			uniqueIDs[targetID] = struct{}{}
		}
	}
	ids := make([]int64, 0, len(uniqueIDs))
	for targetID := range uniqueIDs {
		ids = append(ids, targetID)
	}
	if len(ids) == 0 {
		return grouped
	}
	sort.Slice(ids, func(left, right int) bool { return ids[left] < ids[right] })
	idValues := make([]string, len(ids))
	for index, targetID := range ids {
		idValues[index] = strconv.FormatInt(targetID, 10)
	}
	rows, err := queryRows(fmt.Sprintf(
		"SELECT %s FROM attachments WHERE target_type = %s AND target_id IN (%s) AND comment_id IS NULL AND deleted_at IS NULL ORDER BY target_id, created_at, id",
		attachmentSelectColumns, sqlString(strings.TrimSpace(targetType)), strings.Join(idValues, ","),
	))
	if err != nil {
		return grouped
	}
	for _, row := range rows {
		attachment := attachmentFromRow(row)
		grouped[attachment.TargetID] = append(grouped[attachment.TargetID], attachment)
	}
	for targetID := range grouped {
		sort.Slice(grouped[targetID], func(left, right int) bool {
			leftAttachment := grouped[targetID][left]
			rightAttachment := grouped[targetID][right]
			if leftAttachment.CreatedAt.Equal(rightAttachment.CreatedAt) {
				return leftAttachment.ID < rightAttachment.ID
			}
			return leftAttachment.CreatedAt.Before(rightAttachment.CreatedAt)
		})
	}
	return grouped
}

func listBugsWithDependencies(projectID int64, queryRows func(string) ([]map[string]string, error), loadAttachments func(string, []int64) map[int64][]domain.Attachment) []domain.Bug {
	return listProjectBugs(projectID, 0, queryRows, loadAttachments)
}

func listProjectBugs(projectID, relatedTaskID int64, queryRows func(string) ([]map[string]string, error), loadAttachments func(string, []int64) map[int64][]domain.Attachment) []domain.Bug {
	filter := ""
	if relatedTaskID > 0 {
		filter = fmt.Sprintf(" AND related_task_id = %d", relatedTaskID)
	}
	rows, err := queryRows(fmt.Sprintf("SELECT %s FROM bugs WHERE project_id = %d AND deleted_at IS NULL%s ORDER BY id", bugReadColumns, projectID, filter))
	if err != nil {
		return nil
	}
	bugs := make([]domain.Bug, 0, len(rows))
	bugIDs := make([]int64, 0, len(rows))
	for _, row := range rows {
		bug := bugFromRow(row)
		bug.Attachments = make([]domain.Attachment, 0)
		bugs = append(bugs, bug)
		bugIDs = append(bugIDs, bug.ID)
	}
	if len(bugIDs) == 0 {
		return bugs
	}
	attachmentsByBugID := loadAttachments("bug", bugIDs)
	followersByBugID := make(map[int64][]int64)
	followerRows, followerErr := queryRows(fmt.Sprintf("SELECT bf.bug_id, bf.user_id FROM bug_followers bf JOIN bugs b ON b.id = bf.bug_id WHERE b.project_id = %d AND b.deleted_at IS NULL%s ORDER BY bf.bug_id, bf.user_id", projectID, filter))
	if followerErr != nil {
		return nil
	}
	for _, row := range followerRows {
		id := toInt64(row["bug_id"])
		followersByBugID[id] = append(followersByBugID[id], toInt64(row["user_id"]))
	}
	for index := range bugs {
		bugs[index].Attachments = append([]domain.Attachment{}, attachmentsByBugID[bugs[index].ID]...)
		bugs[index].FollowerIDs = uniquePositiveIDs(append(followersByBugID[bugs[index].ID], bugs[index].CreatedBy))
	}
	return bugs
}

func (store *MySQLCLIStore) CreateBug(input CreateBugInput, actor domain.User) (domain.Bug, error) {
	grants, err := store.ProjectPermissions(actor, input.ProjectID)
	if err != nil {
		return domain.Bug{}, err
	}
	if !grants["bug:create"] {
		return domain.Bug{}, ErrUnauthorized
	}
	group, groupErr := store.bugCreationGroup(input, actor)
	if groupErr != nil {
		return domain.Bug{}, groupErr
	}
	input.BugGroupID = group.ID
	title := strings.TrimSpace(input.Title)
	if input.ProjectID == 0 || title == "" {
		return domain.Bug{}, errors.New("project_id and title are required")
	}
	fieldConfigurations, err := store.ListProjectFieldConfigurations(input.ProjectID, actor)
	if err != nil {
		return domain.Bug{}, err
	}
	bugType, platforms, err := normalizeConfiguredBugFixedFields(fieldConfigurations, input.Type, input.Platforms, "", nil, false)
	if err != nil {
		return domain.Bug{}, err
	}
	input.Type = bugType
	input.Platforms = platforms
	if input.AssigneeID != 0 && !grants["bug:assign"] {
		return domain.Bug{}, ErrUnauthorized
	}
	if input.AssigneeID != 0 && !store.canAssignProjectUser(input.ProjectID, input.AssigneeID) {
		return domain.Bug{}, ErrUnauthorized
	}
	severity := input.Severity
	if severity == "" {
		severity = domain.BugSeverityMajor
	}
	priority := input.Priority
	if priority == "" {
		priority = "P2"
	}
	status := domain.BugStatusNew
	if group.ID > 0 {
		status = bugGroupStatus(group)
	}
	if err := ValidateProjectFieldValue(fieldConfigurations, "bug", "severity", severity); err != nil {
		return domain.Bug{}, err
	}
	if err := ValidateProjectFieldValue(fieldConfigurations, "bug", "priority", priority); err != nil {
		return domain.Bug{}, err
	}
	if group.ID == 0 {
		if err := ValidateProjectFieldValue(fieldConfigurations, "bug", "status", status); err != nil {
			return domain.Bug{}, err
		}
	}
	guards := make([]string, 0, 4+len(platforms))
	if input.AssigneeID != 0 {
		guards = append(guards, assignmentGrantSQL(input.ProjectID, actor.ID, "bug", true))
	}
	for _, field := range []struct{ key, value, column string }{{"severity", severity, "severity"}, {"priority", priority, "priority"}, {"status", status, "status"}} {
		if field.key == "status" && group.ID > 0 {
			continue
		}
		configuration, _ := findProjectFieldConfiguration(fieldConfigurations, "bug", field.key)
		guard, err := buildProjectFieldOptionGuardSQL(configuration, field.value, false, field.column)
		if err != nil {
			return domain.Bug{}, err
		}
		guards = append(guards, guard)
	}
	if bugType != "" {
		configuration, _ := findProjectFieldConfiguration(fieldConfigurations, "bug", "type")
		guard, err := buildProjectFieldOptionGuardSQL(configuration, bugType, false, "bug_type")
		if err != nil {
			return domain.Bug{}, err
		}
		guards = append(guards, guard)
	}
	platformConfiguration, _ := findProjectFieldConfiguration(fieldConfigurations, "bug", "platforms")
	for _, platform := range platforms {
		guard, err := buildProjectFieldOptionGuardSQL(platformConfiguration, platform, false, "severity")
		if err != nil {
			return domain.Bug{}, err
		}
		guards = append(guards, guard)
	}
	input.Title = title
	input.Severity = severity
	input.Priority = priority
	insertSQL, err := buildCreateConfiguredBugSQL(input, actor, status, guards)
	if err != nil {
		return domain.Bug{}, err
	}
	if group.ID > 0 {
		insertSQL = createGroupedBugSQL(insertSQL, group)
	}
	id, err := store.execInsert(insertSQL)
	if err != nil {
		return domain.Bug{}, err
	}
	if id == 0 {
		return domain.Bug{}, ErrInvalidState
	}
	if err := store.execOnly(fmt.Sprintf("UPDATE bugs SET bug_code = %s WHERE id = %d AND (bug_code IS NULL OR bug_code = '')", sqlString(strconv.FormatInt(99999+id, 10)), id)); err != nil {
		return domain.Bug{}, err
	}
	store.appendActivity(input.ProjectID, actor.ID, "bug", id, "created", "", title)
	if input.AssigneeID != 0 {
		store.appendActivity(input.ProjectID, actor.ID, "bug", id, "assignee_changed", "", formatID(input.AssigneeID))
		store.appendNotification(input.AssigneeID, "BUG 指派", "你被指派 BUG："+title, "bug", id, actor.ID)
	}
	return store.mustBug(id)
}

func (store *MySQLCLIStore) BugByID(id int64) (domain.Bug, bool) {
	rows, err := store.queryRows(fmt.Sprintf("SELECT %s FROM bugs WHERE id = %d AND deleted_at IS NULL LIMIT 1", bugReadColumns, id))
	if err != nil || len(rows) == 0 {
		return domain.Bug{}, false
	}
	return bugFromRow(rows[0]), true
}

func buildDeleteBugSQL(bugID int64, actor domain.User) string {
	snapshotProjection := strings.Replace(bugReadColumns, "updated_by", "@delete_bug_updated_by AS updated_by", 1)
	snapshotProjection = strings.Replace(snapshotProjection, "updated_at", "@delete_bug_updated_at AS updated_at", 1)
	nullColumns := make([]string, len(strings.Split(bugReadColumns, ", ")))
	for index := range nullColumns {
		nullColumns[index] = "NULL"
	}
	parts := []string{
		"START TRANSACTION",
		"SET @delete_bug_id = NULL",
		"SET @delete_bug_project_id = NULL",
		"SET @delete_bug_assignee_id = NULL",
		"SET @delete_bug_title = NULL",
		"SET @delete_bug_updated_by = NULL",
		"SET @delete_bug_updated_at = NULL",
		fmt.Sprintf("SELECT id, project_id, assignee_id, title, updated_by, updated_at INTO @delete_bug_id, @delete_bug_project_id, @delete_bug_assignee_id, @delete_bug_title, @delete_bug_updated_by, @delete_bug_updated_at FROM bugs WHERE id = %d AND deleted_at IS NULL FOR UPDATE", bugID),
		"SET @delete_bug_entity_exists = IF(@delete_bug_id IS NULL, 0, 1)",
		"SET @delete_bug_member_role = NULL",
	}
	if domain.IsCompanyAdmin(actor.CompanyRole) {
		parts = append(parts, "SET @delete_bug_permission_ok = @delete_bug_entity_exists")
	} else {
		parts = append(parts,
			fmt.Sprintf("SELECT role INTO @delete_bug_member_role FROM project_members WHERE project_id = @delete_bug_project_id AND user_id = %d AND @delete_bug_entity_exists = 1 FOR UPDATE", actor.ID),
			fmt.Sprintf("SET @delete_bug_permission_ok = IF(@delete_bug_entity_exists = 1 AND (COALESCE(@delete_bug_assignee_id = %d, 0) = 1 OR @delete_bug_member_role = 'owner'), 1, 0)", actor.ID),
		)
	}
	parts = append(parts, lockedDeleteGrantsSQL(actor.ID, "@delete_bug_project_id", "@delete_bug_member_role", "policy:bug-delete")...)
	parts = append(parts,
		"SET @delete_bug_permission_ok = @delete_bug_permission_ok AND @delete_grant_ok",
		fmt.Sprintf("UPDATE bugs SET deleted_at = NOW(), updated_by = %d, updated_at = NOW() WHERE id = @delete_bug_id AND @delete_bug_permission_ok = 1 AND deleted_at IS NULL", actor.ID),
		"SET @delete_bug_affected = ROW_COUNT()",
		fmt.Sprintf("INSERT INTO activity_logs (project_id, actor_id, target_type, target_id, action, old_value, new_value) SELECT @delete_bug_project_id, %d, 'bug', @delete_bug_id, 'deleted', @delete_bug_title, '' WHERE @delete_bug_affected = 1", actor.ID),
		fmt.Sprintf("SELECT %s, @delete_bug_entity_exists AS entity_exists, @delete_bug_permission_ok AS permission_ok, @delete_bug_affected AS affected FROM bugs WHERE id = @delete_bug_id AND @delete_bug_affected = 1 UNION ALL SELECT %s, @delete_bug_entity_exists AS entity_exists, @delete_bug_permission_ok AS permission_ok, @delete_bug_affected AS affected WHERE @delete_bug_affected <> 1", snapshotProjection, strings.Join(nullColumns, ", ")),
		"COMMIT",
	)
	return strings.Join(parts, ";\n") + ";"
}

func parseDeleteBugResult(rows []map[string]string) (domain.Bug, error) {
	if len(rows) != 1 {
		return domain.Bug{}, errors.New("invalid bug delete result")
	}
	parseFlag := func(key string) (int64, error) {
		value, err := strconv.ParseInt(strings.TrimSpace(rows[0][key]), 10, 64)
		if err != nil || (value != 0 && value != 1) {
			return 0, errors.New("invalid bug delete " + key)
		}
		return value, nil
	}
	entityExists, err := parseFlag("entity_exists")
	if err != nil {
		return domain.Bug{}, err
	}
	permissionOK, err := parseFlag("permission_ok")
	if err != nil {
		return domain.Bug{}, err
	}
	affected, err := parseFlag("affected")
	if err != nil {
		return domain.Bug{}, err
	}
	if entityExists == 0 {
		return domain.Bug{}, ErrNotFound
	}
	if permissionOK == 0 {
		return domain.Bug{}, ErrUnauthorized
	}
	if affected != 1 {
		return domain.Bug{}, errors.New("unexpected bug delete affected rows")
	}
	return bugFromRow(rows[0]), nil
}

func deleteBugWithQuery(bugID int64, actor domain.User, queryRows func(string) ([]map[string]string, error)) (domain.Bug, error) {
	rows, err := queryRows(buildDeleteBugSQL(bugID, actor))
	if err != nil {
		return domain.Bug{}, normalizeMySQLError(err)
	}
	return parseDeleteBugResult(rows)
}

func (store *MySQLCLIStore) DeleteBug(bugID int64, actor domain.User) (domain.Bug, error) {
	return deleteBugWithQuery(bugID, actor, store.queryRows)
}

func (store *MySQLCLIStore) UpdateBug(bugID int64, input UpdateBugInput, actor domain.User) (domain.Bug, error) {
	title := strings.TrimSpace(input.Title)
	if title == "" {
		return domain.Bug{}, errors.New("title is required")
	}
	severity := strings.TrimSpace(input.Severity)
	if severity == "" {
		severity = domain.BugSeverityMajor
	}
	priority := strings.TrimSpace(input.Priority)
	if priority == "" {
		priority = "P2"
	}
	bug, ok := store.BugByID(bugID)
	if !ok {
		return domain.Bug{}, ErrNotFound
	}
	grants, err := store.ProjectPermissions(actor, bug.ProjectID)
	if err != nil {
		return domain.Bug{}, err
	}
	input.KeepAssignee = input.KeepAssignee || input.AssigneeID == bug.AssigneeID
	input.StartDate, input.DueDate = changedWorkItemDates(bug.StartDate, bug.DueDate, input.StartDate, input.DueDate)
	datesChanged := input.StartDate != nil || input.DueDate != nil
	if !grants["field:update"] || (!input.KeepAssignee && !grants["bug:assign"]) ||
		(datesChanged && !store.canEditWorkItemDates(actor, grants, bug.ProjectID, bug.CreatedBy, bug.AssigneeID)) {
		return domain.Bug{}, ErrUnauthorized
	}
	fieldConfigurations, err := store.ListProjectFieldConfigurations(bug.ProjectID, actor)
	if err != nil {
		return domain.Bug{}, err
	}
	bugType, platforms, err := normalizeConfiguredBugFixedFields(fieldConfigurations, input.Type, input.Platforms, bug.Type, bug.Platforms, true)
	if err != nil {
		return domain.Bug{}, err
	}
	input.Type = bugType
	input.Platforms = platforms
	if err := validateConfiguredFieldValueChange(fieldConfigurations, "bug", "severity", bug.Severity, severity); err != nil {
		return domain.Bug{}, err
	}
	if err := validateConfiguredFieldValueChange(fieldConfigurations, "bug", "priority", bug.Priority, priority); err != nil {
		return domain.Bug{}, err
	}
	if bugType != "" {
		if err := validateConfiguredFieldValueChange(fieldConfigurations, "bug", "type", bug.Type, bugType); err != nil {
			return domain.Bug{}, err
		}
	}
	if !input.KeepAssignee && input.AssigneeID != 0 && !store.canAssignProjectUser(bug.ProjectID, input.AssigneeID) {
		return domain.Bug{}, ErrUnauthorized
	}
	startDate, dueDate, err := normalizeBugUpdateDates(bug, input)
	if err != nil {
		return domain.Bug{}, err
	}
	if input.StartDate != nil {
		input.StartDate = &startDate
	}
	if input.DueDate != nil {
		input.DueDate = &dueDate
	}
	statusClause := ""
	guards := make([]string, 0, 5+len(platforms))
	for _, field := range []struct{ key, current, value, column string }{{"severity", bug.Severity, severity, "severity"}, {"priority", bug.Priority, priority, "priority"}} {
		configuration, _ := findProjectFieldConfiguration(fieldConfigurations, "bug", field.key)
		guard, err := buildProjectFieldOptionGuardSQL(configuration, field.value, field.current == field.value, field.column)
		if err != nil {
			return domain.Bug{}, err
		}
		guards = append(guards, guard)
	}
	if bugType != "" {
		configuration, _ := findProjectFieldConfiguration(fieldConfigurations, "bug", "type")
		guard, err := buildProjectFieldOptionGuardSQL(configuration, bugType, bug.Type == bugType, "bug_type")
		if err != nil {
			return domain.Bug{}, err
		}
		guards = append(guards, guard)
	}
	platformConfiguration, _ := findProjectFieldConfiguration(fieldConfigurations, "bug", "platforms")
	platformVersionGuard, err := buildProjectFieldVersionGuardSQL(platformConfiguration)
	if err != nil {
		return domain.Bug{}, err
	}
	guards = append(guards, platformVersionGuard)
	oldPlatforms := make(map[string]bool, len(bug.Platforms))
	for _, platform := range bug.Platforms {
		oldPlatforms[platform] = true
	}
	for _, platform := range platforms {
		if oldPlatforms[platform] {
			continue
		}
		guard, err := buildProjectFieldOptionGuardSQL(platformConfiguration, platform, false, "severity")
		if err != nil {
			return domain.Bug{}, err
		}
		guards = append(guards, guard)
	}
	patchGrant := workItemPatchGrantSQL(bug.ProjectID, actor.ID, "bug", !input.KeepAssignee, datesChanged)
	if !input.KeepAssignee && bug.BugListID == 0 && bug.Status == domain.BugStatusNew && input.AssigneeID != 0 {
		if err := validateConfiguredBugStatusChange(fieldConfigurations, bug.Status, domain.BugStatusAssigned); err != nil {
			return domain.Bug{}, err
		}
		configuration, _ := findProjectFieldConfiguration(fieldConfigurations, "bug", "status")
		guard, err := buildProjectFieldOptionGuardSQL(configuration, domain.BugStatusAssigned, false, "status")
		if err != nil {
			return domain.Bug{}, err
		}
		guards = append(guards, guard)
		statusClause = ", status = 'assigned'"
	}
	input.Title = title
	input.Severity = severity
	input.Priority = priority
	updateSQL, err := buildUpdateBugSQL(bugID, input, actor, statusClause)
	if err != nil {
		return domain.Bug{}, err
	}
	updateSQL += " AND " + strings.Join(guards, " AND ")
	updated, err := executeAtomicBugUpdate(&bug, updateSQL, store.queryRows, patchGrant)
	if err != nil {
		return domain.Bug{}, err
	}
	if updated.Title != title || updated.Severity != severity || updated.Priority != priority || updated.Type != bugType || !reflect.DeepEqual(updated.Platforms, platforms) || (!input.KeepAssignee && updated.AssigneeID != input.AssigneeID) {
		return domain.Bug{}, ErrInvalidState
	}
	appendBugFieldActivity(bug, updated, actor, store.appendActivity)
	if bug.AssigneeID != updated.AssigneeID && updated.AssigneeID != 0 {
		store.appendNotification(updated.AssigneeID, "缺陷指派", "你被指派缺陷："+title, "bug", bug.ID, actor.ID)
	}
	return updated, nil
}

func (store *MySQLCLIStore) UpdateBugStatus(bugID int64, status string, actor domain.User) (domain.Bug, error) {
	return store.UpdateBugStatusAndAssignee(bugID, status, nil, actor)
}

func (store *MySQLCLIStore) UpdateBugStatusAndAssignee(bugID int64, status string, assigneeID *int64, actor domain.User) (domain.Bug, error) {
	return store.updateBugStatusAndAssignee(bugID, status, assigneeID, actor, nil)
}

func (store *MySQLCLIStore) MoveBugToGroup(bugID int64, move ListStatusMove, assigneeID *int64, actor domain.User) (domain.Bug, error) {
	return store.updateBugStatusAndAssignee(bugID, move.targetKey(), assigneeID, actor, &move)
}

func (store *MySQLCLIStore) updateBugStatusAndAssignee(bugID int64, status string, assigneeID *int64, actor domain.User, move *ListStatusMove) (domain.Bug, error) {
	status = strings.TrimSpace(status)
	bug, ok := store.BugByID(bugID)
	if !ok {
		return domain.Bug{}, ErrNotFound
	}
	grants, err := store.ProjectPermissions(actor, bug.ProjectID)
	if err != nil {
		return domain.Bug{}, err
	}
	if !grants["field:update"] {
		return domain.Bug{}, ErrUnauthorized
	}
	if assigneeID != nil && (!grants["bug:assign"] || (*assigneeID != 0 && !store.canAssignProjectUser(bug.ProjectID, *assigneeID))) {
		return domain.Bug{}, ErrUnauthorized
	}
	var updated domain.Bug
	if move != nil {
		if !move.matches(bug.ProjectID, bug.BugListID, bug.BugGroupID, bug.Status) {
			return domain.Bug{}, ErrInvalidState
		}
		group := domain.BugGroup{ID: move.ToGroupID, ProjectID: bug.ProjectID, BugListID: move.ToListID, Name: move.ToName}
		updated, err = store.writeBugGroupTransition(&bug, group, assigneeID, actor, move)
	} else {
		updated, err = store.applyBugStatus(&bug, status, assigneeID, actor)
	}
	if err == nil && assigneeID != nil && bug.AssigneeID != *assigneeID {
		store.appendActivity(bug.ProjectID, actor.ID, "bug", bug.ID, "assignee_changed", formatID(bug.AssigneeID), formatID(*assigneeID))
		if *assigneeID != 0 {
			store.appendNotification(*assigneeID, "BUG 指派", "你被指派 BUG："+bug.Title, "bug", bug.ID, actor.ID)
		}
	}
	return updated, err
}

func (store *MySQLCLIStore) applyBugStatus(bug *domain.Bug, status string, assigneeID *int64, actor domain.User) (domain.Bug, error) {
	assignmentGrant := ""
	if assigneeID != nil {
		assignmentGrant = assignmentGrantSQL(bug.ProjectID, actor.ID, "bug", false)
	}
	if status == "" && assigneeID != nil {
		query := fmt.Sprintf("UPDATE bugs SET assignee_id = %d, updated_by = %d WHERE id = %d AND deleted_at IS NULL", *assigneeID, actor.ID, bug.ID)
		return executeAtomicBugUpdate(bug, query, store.queryRows, assignmentGrant)
	}
	if bug.BugListID > 0 {
		return store.updateBugGroupStatus(bug, status, assigneeID, actor)
	}
	fieldConfigurations, err := store.ListProjectFieldConfigurations(bug.ProjectID, actor)
	if err != nil {
		return domain.Bug{}, err
	}
	if err := validateConfiguredBugStatusChange(fieldConfigurations, bug.Status, status); err != nil {
		return domain.Bug{}, err
	}
	configuration, _ := findProjectFieldConfiguration(fieldConfigurations, "bug", "status")
	guard, err := buildProjectFieldOptionGuardSQL(configuration, status, bug.Status == status, "status")
	if err != nil {
		return domain.Bug{}, err
	}
	timestampClause := ""
	if status == domain.BugStatusFixed && bug.Status != status {
		timestampClause += ", fixed_at = UTC_TIMESTAMP(6)"
	}
	if status == domain.BugStatusVerified && bug.Status != status {
		timestampClause += ", verified_at = UTC_TIMESTAMP(6)"
	}
	if status == domain.BugStatusClosed && bug.Status != status {
		timestampClause += ", closed_at = UTC_TIMESTAMP(6)"
	}
	if ProjectFieldStatusSemantic(fieldConfigurations, "bug", bug.Status) == "done" && ProjectFieldStatusSemantic(fieldConfigurations, "bug", status) != "done" {
		timestampClause += ", verified_at = NULL, closed_at = NULL"
	}
	updateSQL := fmt.Sprintf("UPDATE bugs SET status = %s, updated_by = %d%s%s WHERE id = %d AND deleted_at IS NULL AND %s", sqlString(status), actor.ID, timestampClause, bugAssigneeClause(assigneeID), bug.ID, guard)
	updated, err := executeAtomicBugUpdate(bug, updateSQL, store.queryRows, assignmentGrant)
	if err != nil {
		return domain.Bug{}, err
	}
	if updated.Status != status || (assigneeID != nil && updated.AssigneeID != *assigneeID) {
		return domain.Bug{}, ErrInvalidState
	}
	if bug.Status != status {
		store.appendActivity(bug.ProjectID, actor.ID, "bug", bug.ID, "status_changed", bug.Status, status)
		store.appendBugStatusNotification(*bug, bug.Status, status, actor)
	}
	return updated, nil
}

func (store *MySQLCLIStore) UpdateBugAssignee(bugID int64, assigneeID int64, actor domain.User) (domain.Bug, error) {
	bug, ok := store.BugByID(bugID)
	if !ok {
		return domain.Bug{}, ErrNotFound
	}
	grants, err := store.ProjectPermissions(actor, bug.ProjectID)
	if err != nil {
		return domain.Bug{}, err
	}
	if !grants["field:update"] || !grants["bug:assign"] {
		return domain.Bug{}, ErrUnauthorized
	}
	if assigneeID != 0 && !store.canAssignProjectUser(bug.ProjectID, assigneeID) {
		return domain.Bug{}, ErrUnauthorized
	}
	statusClause := ""
	statusGuard := ""
	if bug.BugListID == 0 && bug.Status == domain.BugStatusNew && assigneeID != 0 {
		fieldConfigurations, err := store.ListProjectFieldConfigurations(bug.ProjectID, actor)
		if err != nil {
			return domain.Bug{}, err
		}
		if err := validateConfiguredBugStatusChange(fieldConfigurations, bug.Status, domain.BugStatusAssigned); err != nil {
			return domain.Bug{}, err
		}
		configuration, _ := findProjectFieldConfiguration(fieldConfigurations, "bug", "status")
		guard, err := buildProjectFieldOptionGuardSQL(configuration, domain.BugStatusAssigned, false, "status")
		if err != nil {
			return domain.Bug{}, err
		}
		statusClause = ", status = 'assigned'"
		statusGuard = " AND " + guard
	}
	updateSQL := fmt.Sprintf("UPDATE bugs SET assignee_id = %d, updated_by = %d%s WHERE id = %d AND deleted_at IS NULL%s", assigneeID, actor.ID, statusClause, bugID, statusGuard)
	updated, err := executeAtomicBugUpdate(&bug, updateSQL, store.queryRows, assignmentGrantSQL(bug.ProjectID, actor.ID, "bug", false))
	if err != nil {
		return domain.Bug{}, err
	}
	if updated.AssigneeID != assigneeID || (statusClause != "" && updated.Status != domain.BugStatusAssigned) {
		return domain.Bug{}, ErrInvalidState
	}
	change := changedFields(bug.ProjectID, actor.ID, "bug", bug.ID, store.appendActivity)
	change("status_changed", bug.Status, updated.Status)
	change("assignee_changed", formatID(bug.AssigneeID), formatID(updated.AssigneeID))
	if assigneeID != 0 && assigneeID != bug.AssigneeID {
		store.appendNotification(assigneeID, "BUG 指派", "你被指派 BUG："+bug.Title, "bug", bug.ID, actor.ID)
	}
	return updated, nil
}

func (store *MySQLCLIStore) ListTestCases(projectID int64) []domain.TestCase {
	return store.listProjectCases(projectID, "")
}

func (store *MySQLCLIStore) ListVisibleTestCases(projectID, userID int64) []domain.TestCase {
	return store.listProjectCases(projectID, " AND "+testCaseVisibleSQL("", userID))
}

func (store *MySQLCLIStore) listProjectCases(projectID int64, visibility string) []domain.TestCase {
	rows, err := store.queryRows(fmt.Sprintf("SELECT %s FROM test_cases WHERE project_id = %d AND deleted_at IS NULL%s ORDER BY id", testCaseProjection(""), projectID, visibility))
	if err != nil {
		return nil
	}
	cases := make([]domain.TestCase, 0, len(rows))
	for _, row := range rows {
		cases = append(cases, testCaseFromRow(row))
	}
	return cases
}

func (store *MySQLCLIStore) CreateTestCase(input CreateTestCaseInput, actor domain.User) (domain.TestCase, []domain.TestCaseStep, error) {
	title := strings.TrimSpace(input.Title)
	if input.ProjectID == 0 || title == "" {
		return domain.TestCase{}, nil, errors.New("project_id and title are required")
	}
	if len(input.Steps) == 0 {
		return domain.TestCase{}, nil, errors.New("at least one test step is required")
	}
	if input.AssigneeID != 0 && !store.canAssignProjectUser(input.ProjectID, input.AssigneeID) {
		return domain.TestCase{}, nil, ErrUnauthorized
	}
	priority := input.Priority
	if priority == "" {
		priority = "P2"
	}
	caseType := input.CaseType
	if caseType == "" {
		caseType = "functional"
	}
	source := input.Source
	if source == "" {
		source = domain.TestCaseSourceManual
	}
	type normalizedStep struct {
		order    int
		action   string
		expected string
	}
	normalizedSteps := make([]normalizedStep, 0, len(input.Steps))
	for index, step := range input.Steps {
		action := strings.TrimSpace(step.Action)
		expected := strings.TrimSpace(step.ExpectedResult)
		if action == "" || expected == "" {
			return domain.TestCase{}, nil, errors.New("step action and expected_result are required")
		}
		order := step.StepOrder
		if order <= 0 {
			order = index + 1
		}
		normalizedSteps = append(normalizedSteps, normalizedStep{order: order, action: action, expected: expected})
	}
	stepValues := make([]string, 0, len(normalizedSteps))
	for _, step := range normalizedSteps {
		stepValues = append(stepValues, fmt.Sprintf("(@new_case_id, %d, %s, %s)", step.order, sqlString(step.action), sqlString(step.expected)))
	}
	sql := fmt.Sprintf(
		"START TRANSACTION;\n"+
			"INSERT INTO test_cases (project_id, module_id, import_feature, import_module, version_id, source_task_id, title, precondition, priority, case_type, remark, status, source, ai_job_id, assignee_id, created_by, updated_by) VALUES (%d, %d, %s, %s, %d, %d, %s, %s, %s, %s, %s, 'draft', %s, %d, %d, %d, %d);\n"+
			"SET @new_case_id = LAST_INSERT_ID();\n"+
			"INSERT INTO test_case_steps (test_case_id, step_order, action, expected_result) VALUES %s;\n"+
			"INSERT INTO activity_logs (project_id, actor_id, target_type, target_id, action, old_value, new_value) VALUES (%d, %d, 'test_case', @new_case_id, 'created', '', %s);\n"+
			"SELECT %s, s.id AS step_id, s.step_order, s.action, s.expected_result, s.created_at AS step_created_at, s.updated_at AS step_updated_at FROM test_cases t JOIN test_case_steps s ON s.test_case_id = t.id WHERE t.id = @new_case_id ORDER BY s.step_order, s.id;\n"+
			"COMMIT;",
		input.ProjectID, input.ModuleID, sqlString(input.ImportFeature), sqlString(input.ImportModule), input.VersionID, input.SourceTaskID, sqlString(title), sqlString(input.Precondition), sqlString(priority), sqlString(caseType), sqlStringPointer(input.Remark), sqlString(source), input.AIJobID, input.AssigneeID, actor.ID, actor.ID,
		strings.Join(stepValues, ","),
		input.ProjectID, actor.ID, sqlString(title),
		testCaseProjection("t."),
	)
	rows, err := store.queryRows(sql)
	if err != nil {
		return domain.TestCase{}, nil, normalizeMySQLError(err)
	}
	cases, steps := testCaseBatchFromRows(rows, 1)
	if len(cases) != 1 {
		return domain.TestCase{}, nil, ErrNotFound
	}
	if input.AssigneeID != 0 {
		store.appendNotification(input.AssigneeID, "用例指派", "你被分配测试用例："+title, "test_case", cases[0].ID, actor.ID)
	}
	return cases[0], steps[0], nil
}

func (store *MySQLCLIStore) TestCaseByID(id int64) (domain.TestCase, bool) {
	rows, err := store.queryRows(fmt.Sprintf("SELECT %s FROM test_cases WHERE id = %d AND deleted_at IS NULL LIMIT 1", testCaseProjection(""), id))
	if err != nil || len(rows) == 0 {
		return domain.TestCase{}, false
	}
	return testCaseFromRow(rows[0]), true
}

func (store *MySQLCLIStore) UpdateTestCase(testCaseID int64, input UpdateTestCaseInput, actor domain.User) (domain.TestCase, error) {
	title := strings.TrimSpace(input.Title)
	if title == "" {
		return domain.TestCase{}, errors.New("title is required")
	}
	priority := strings.TrimSpace(input.Priority)
	if priority == "" {
		priority = "P2"
	}
	caseType := strings.TrimSpace(input.CaseType)
	if caseType == "" {
		caseType = "functional"
	}
	testCase, ok := store.TestCaseByID(testCaseID)
	if !ok || !testCase.VisibleTo(actor.ID) {
		return domain.TestCase{}, ErrNotFound
	}
	if !store.CanManageTestCases(actor, testCase.ProjectID) {
		return domain.TestCase{}, ErrUnauthorized
	}
	if input.AssigneeID != 0 && !store.canAssignProjectUser(testCase.ProjectID, input.AssigneeID) {
		return domain.TestCase{}, ErrUnauthorized
	}
	if testCase.PrivateGeneration() && input.AssigneeID != 0 && input.AssigneeID != actor.ID {
		return domain.TestCase{}, ErrInvalidState
	}
	extra := ""
	if input.ImportModule != nil {
		extra += ", import_module = " + sqlString(strings.TrimSpace(*input.ImportModule))
	}
	if input.Remark != nil {
		extra += ", remark = " + sqlString(strings.TrimSpace(*input.Remark))
	}
	if err := store.execOnly(fmt.Sprintf(
		"UPDATE test_cases SET module_id = %d, version_id = %d, title = %s, precondition = %s, priority = %s, case_type = %s, assignee_id = %d, updated_by = %d%s WHERE id = %d",
		input.ModuleID, input.VersionID, sqlString(title), sqlString(strings.TrimSpace(input.Precondition)), sqlString(priority), sqlString(caseType), input.AssigneeID, actor.ID, extra, testCaseID,
	)); err != nil {
		return domain.TestCase{}, err
	}
	store.appendActivity(testCase.ProjectID, actor.ID, "test_case", testCase.ID, "updated", testCase.Title, title)
	if testCase.AssigneeID != input.AssigneeID {
		store.appendActivity(testCase.ProjectID, actor.ID, "test_case", testCase.ID, "assignee_changed", formatID(testCase.AssigneeID), formatID(input.AssigneeID))
		if input.AssigneeID != 0 {
			store.appendNotification(input.AssigneeID, "用例指派", "你被分配测试用例："+title, "test_case", testCase.ID, actor.ID)
		}
	}
	updated, _ := store.TestCaseByID(testCaseID)
	return updated, nil
}

func (store *MySQLCLIStore) ListTestCaseSteps(testCaseID int64) []domain.TestCaseStep {
	rows, err := store.queryRows(fmt.Sprintf("SELECT id, test_case_id, step_order, action, expected_result, created_at, updated_at FROM test_case_steps WHERE test_case_id = %d ORDER BY step_order, id", testCaseID))
	if err != nil {
		return nil
	}
	steps := make([]domain.TestCaseStep, 0, len(rows))
	for _, row := range rows {
		steps = append(steps, testCaseStepFromRow(row))
	}
	return steps
}

func (store *MySQLCLIStore) UpdateTestCaseSteps(testCaseID int64, input UpdateTestCaseStepsInput, actor domain.User) ([]domain.TestCaseStep, error) {
	if len(input.Steps) == 0 {
		return nil, errors.New("at least one test step is required")
	}
	testCase, ok := store.TestCaseByID(testCaseID)
	if !ok || !testCase.VisibleTo(actor.ID) {
		return nil, ErrNotFound
	}
	if !store.CanManageTestCases(actor, testCase.ProjectID) {
		return nil, ErrUnauthorized
	}
	for _, stepInput := range input.Steps {
		if strings.TrimSpace(stepInput.Action) == "" || strings.TrimSpace(stepInput.ExpectedResult) == "" {
			return nil, errors.New("step action and expected_result are required")
		}
	}
	if err := store.execOnly(fmt.Sprintf("DELETE FROM test_case_steps WHERE test_case_id = %d", testCaseID)); err != nil {
		return nil, err
	}
	for index, stepInput := range input.Steps {
		order := stepInput.StepOrder
		if order <= 0 {
			order = index + 1
		}
		if err := store.execOnly(fmt.Sprintf(
			"INSERT INTO test_case_steps (test_case_id, step_order, action, expected_result) VALUES (%d, %d, %s, %s)",
			testCaseID, order, sqlString(strings.TrimSpace(stepInput.Action)), sqlString(strings.TrimSpace(stepInput.ExpectedResult)),
		)); err != nil {
			return nil, err
		}
	}
	if err := store.execOnly(fmt.Sprintf("UPDATE test_cases SET updated_by = %d WHERE id = %d", actor.ID, testCaseID)); err != nil {
		return nil, err
	}
	store.appendActivity(testCase.ProjectID, actor.ID, "test_case", testCase.ID, "steps_updated", "", formatID(int64(len(input.Steps))))
	return store.ListTestCaseSteps(testCaseID), nil
}

func (store *MySQLCLIStore) ReviewTestCase(testCaseID int64, status string, actor domain.User) (domain.TestCase, error) {
	if !validTestCaseReviewStatus(status) {
		return domain.TestCase{}, errors.New("invalid test case status")
	}
	testCase, ok := store.TestCaseByID(testCaseID)
	if !ok || !testCase.VisibleTo(actor.ID) {
		return domain.TestCase{}, ErrNotFound
	}
	if !store.CanManageTestCases(actor, testCase.ProjectID) {
		return domain.TestCase{}, ErrUnauthorized
	}
	if err := validateTestCaseTransition(testCase.Status, status); err != nil {
		return domain.TestCase{}, err
	}
	if err := store.execOnly(fmt.Sprintf("UPDATE test_cases SET status = %s, updated_by = %d WHERE id = %d", sqlString(status), actor.ID, testCaseID)); err != nil {
		return domain.TestCase{}, err
	}
	store.appendActivity(testCase.ProjectID, actor.ID, "test_case", testCase.ID, "reviewed", testCase.Status, status)
	updated, _ := store.TestCaseByID(testCaseID)
	return updated, nil
}

func (store *MySQLCLIStore) DeprecateTestCase(testCaseID int64, actor domain.User) (domain.TestCase, error) {
	testCase, ok := store.TestCaseByID(testCaseID)
	if !ok || !testCase.VisibleTo(actor.ID) {
		return domain.TestCase{}, ErrNotFound
	}
	if testCase.Status == domain.TestCaseStatusInLibrary && !store.HasProjectPermission(actor, testCase.ProjectID, "policy:testcase-delete") {
		return domain.TestCase{}, ErrUnauthorized
	}
	if !store.CanManageTestCases(actor, testCase.ProjectID) {
		return domain.TestCase{}, ErrUnauthorized
	}
	if err := store.execOnly(fmt.Sprintf("UPDATE test_cases SET status = %s, updated_by = %d WHERE id = %d", sqlString(domain.TestCaseStatusDeprecated), actor.ID, testCaseID)); err != nil {
		return domain.TestCase{}, err
	}
	if testCase.Status != domain.TestCaseStatusDeprecated {
		store.appendActivity(testCase.ProjectID, actor.ID, "test_case", testCase.ID, "deprecated", testCase.Status, domain.TestCaseStatusDeprecated)
	}
	updated, _ := store.TestCaseByID(testCaseID)
	return updated, nil
}

func (store *MySQLCLIStore) AssignTestCase(testCaseID int64, assigneeID int64, actor domain.User) (domain.TestCase, error) {
	testCase, ok := store.TestCaseByID(testCaseID)
	if !ok || !testCase.VisibleTo(actor.ID) {
		return domain.TestCase{}, ErrNotFound
	}
	if !store.HasProjectPermission(actor, testCase.ProjectID, "testcase:assign") {
		return domain.TestCase{}, ErrUnauthorized
	}
	if assigneeID != 0 && !store.canAssignProjectUser(testCase.ProjectID, assigneeID) {
		return domain.TestCase{}, ErrUnauthorized
	}
	if testCase.PrivateGeneration() && assigneeID != 0 && assigneeID != actor.ID {
		return domain.TestCase{}, ErrInvalidState
	}
	if testCase.SourceCaseID != 0 {
		return domain.TestCase{}, ErrInvalidState
	}
	if testCase.Status == domain.TestCaseStatusInLibrary {
		if assigneeID == 0 {
			return domain.TestCase{}, ErrInvalidState
		}
		return store.copyTestCaseForExecution(testCase, assigneeID, actor)
	}
	if err := store.execOnly(fmt.Sprintf("UPDATE test_cases SET assignee_id = %d, updated_by = %d WHERE id = %d", assigneeID, actor.ID, testCaseID)); err != nil {
		return domain.TestCase{}, err
	}
	store.appendActivity(testCase.ProjectID, actor.ID, "test_case", testCase.ID, "assignee_changed", formatID(testCase.AssigneeID), formatID(assigneeID))
	if assigneeID != 0 && assigneeID != testCase.AssigneeID {
		store.appendCaseAssignNotification(assigneeID, testCase, actor.ID)
	}
	updated, _ := store.TestCaseByID(testCaseID)
	return updated, nil
}

func (store *MySQLCLIStore) CreateAIGenerationJob(input CreateAIGenerationJobInput, actor domain.User) (domain.AIGenerationJob, error) {
	if input.ProjectID == 0 {
		return domain.AIGenerationJob{}, errors.New("project_id is required")
	}
	sourceType := strings.TrimSpace(input.SourceType)
	if sourceType == "" {
		sourceType = "requirement"
	}
	status := strings.TrimSpace(input.Status)
	if status == "" {
		status = domain.AIGenerationJobStatusRunning
	}
	if !validAIGenerationJobStatus(status) {
		return domain.AIGenerationJob{}, errors.New("invalid ai generation job status")
	}
	id, err := store.execInsert(fmt.Sprintf(
		"INSERT INTO ai_generation_jobs (project_id, module_id, version_id, source_type, source_id, prompt_input, status, created_by, started_at) VALUES (%d, %d, %d, %s, %d, %s, %s, %d, NOW()); SELECT LAST_INSERT_ID() AS id;",
		input.ProjectID, input.ModuleID, input.VersionID, sqlString(sourceType), input.SourceID, sqlNullableString(input.PromptInput), sqlString(status), actor.ID,
	))
	if err != nil {
		return domain.AIGenerationJob{}, err
	}
	store.appendActivity(input.ProjectID, actor.ID, "ai_generation_job", id, "created", "", status)
	job, ok := store.AIGenerationJobByID(id)
	if !ok {
		return domain.AIGenerationJob{}, ErrNotFound
	}
	return job, nil
}

func (store *MySQLCLIStore) AIGenerationJobByID(id int64) (domain.AIGenerationJob, bool) {
	rows, err := store.queryRows(fmt.Sprintf("SELECT id, project_id, module_id, version_id, source_type, source_id, prompt_input, status, result_summary, error_message, created_by, started_at, finished_at, created_at, updated_at FROM ai_generation_jobs WHERE id = %d LIMIT 1", id))
	if err != nil || len(rows) == 0 {
		return domain.AIGenerationJob{}, false
	}
	return aiGenerationJobFromRow(rows[0]), true
}

func (store *MySQLCLIStore) ListAIGenerationJobs(projectID, creatorID int64) []domain.AIGenerationJob {
	rows, err := store.queryRows(fmt.Sprintf("SELECT id, project_id, module_id, version_id, source_type, source_id, prompt_input, status, result_summary, error_message, created_by, started_at, finished_at, created_at, updated_at FROM ai_generation_jobs WHERE project_id = %d AND created_by = %d ORDER BY id", projectID, creatorID))
	if err != nil {
		return nil
	}
	jobs := make([]domain.AIGenerationJob, 0, len(rows))
	for _, row := range rows {
		jobs = append(jobs, aiGenerationJobFromRow(row))
	}
	return jobs
}

func (store *MySQLCLIStore) UpdateAIGenerationJobStatus(jobID int64, status string, resultSummary string, errorMessage string) (domain.AIGenerationJob, error) {
	if !validAIGenerationJobStatus(status) {
		return domain.AIGenerationJob{}, errors.New("invalid ai generation job status")
	}
	current, ok := store.AIGenerationJobByID(jobID)
	if !ok {
		return domain.AIGenerationJob{}, ErrNotFound
	}
	finishedClause := ""
	if status == domain.AIGenerationJobStatusCompleted || status == domain.AIGenerationJobStatusFailed || status == domain.AIGenerationJobStatusCanceled {
		finishedClause = ", finished_at = NOW()"
	}
	if err := store.execOnly(fmt.Sprintf(
		"UPDATE ai_generation_jobs SET status = %s, result_summary = %s, error_message = %s%s WHERE id = %d",
		sqlString(status), sqlNullableString(resultSummary), sqlNullableString(errorMessage), finishedClause, jobID,
	)); err != nil {
		return domain.AIGenerationJob{}, err
	}
	store.appendActivity(current.ProjectID, current.CreatedBy, "ai_generation_job", jobID, "status_changed", current.Status, status)
	if current.Status != status && status == domain.AIGenerationJobStatusCompleted {
		store.appendNotification(current.CreatedBy, "AI generation completed", "AI test case generation completed", "ai_generation_job", jobID)
	}
	updated, _ := store.AIGenerationJobByID(jobID)
	return updated, nil
}

func (store *MySQLCLIStore) ListTestRuns(projectID int64) []domain.TestRun {
	rows, err := store.queryRows(fmt.Sprintf("SELECT id, project_id, version_id, name, status, created_by, started_at, finished_at, created_at, updated_at FROM test_runs WHERE project_id = %d AND deleted_at IS NULL ORDER BY id", projectID))
	if err != nil {
		return nil
	}
	runs := make([]domain.TestRun, 0, len(rows))
	for _, row := range rows {
		runs = append(runs, testRunFromRow(row))
	}
	return runs
}

func (store *MySQLCLIStore) CreateTestRun(input CreateTestRunInput, actor domain.User) (domain.TestRun, error) {
	name := strings.TrimSpace(input.Name)
	if input.ProjectID == 0 || name == "" {
		return domain.TestRun{}, errors.New("project_id and name are required")
	}
	id, err := store.execInsert(fmt.Sprintf(
		"INSERT INTO test_runs (project_id, version_id, name, status, created_by, started_at) VALUES (%d, %d, %s, 'running', %d, NOW()); SELECT LAST_INSERT_ID() AS id;",
		input.ProjectID, input.VersionID, sqlString(name), actor.ID,
	))
	if err != nil {
		return domain.TestRun{}, err
	}
	store.appendActivity(input.ProjectID, actor.ID, "test_run", id, "created", "", name)
	run, ok := store.TestRunByID(id)
	if !ok {
		return domain.TestRun{}, ErrNotFound
	}
	return run, nil
}

func (store *MySQLCLIStore) TestRunByID(id int64) (domain.TestRun, bool) {
	rows, err := store.queryRows(fmt.Sprintf("SELECT id, project_id, version_id, name, status, created_by, started_at, finished_at, created_at, updated_at FROM test_runs WHERE id = %d AND deleted_at IS NULL LIMIT 1", id))
	if err != nil || len(rows) == 0 {
		return domain.TestRun{}, false
	}
	return testRunFromRow(rows[0]), true
}

func (store *MySQLCLIStore) UpdateTestRunStatus(testRunID int64, status string, actor domain.User) (domain.TestRun, error) {
	if !validTestRunStatus(status) {
		return domain.TestRun{}, errors.New("invalid test run status")
	}
	run, ok := store.TestRunByID(testRunID)
	if !ok {
		return domain.TestRun{}, ErrNotFound
	}
	if !store.CanManageTestCases(actor, run.ProjectID) {
		return domain.TestRun{}, ErrUnauthorized
	}
	finishedClause := ", finished_at = NULL"
	if status == domain.TestRunStatusFinished {
		finishedClause = ", finished_at = NOW()"
	}
	if err := store.execOnly(fmt.Sprintf(
		"UPDATE test_runs SET status = %s%s WHERE id = %d",
		sqlString(status), finishedClause, testRunID,
	)); err != nil {
		return domain.TestRun{}, err
	}
	store.appendActivity(run.ProjectID, actor.ID, "test_run", run.ID, "status_changed", run.Status, status)
	updated, _ := store.TestRunByID(testRunID)
	return updated, nil
}

func (store *MySQLCLIStore) ListTestRunResults(testRunID, viewerID int64) []domain.TestRunResult {
	rows, err := store.queryRows(fmt.Sprintf("SELECT id, test_run_id, test_case_id, executor_id, result, actual_result, bug_id, executed_at, created_at, updated_at FROM test_run_results rr WHERE test_run_id = %d AND %s ORDER BY id", testRunID, testResultVisibleSQL(viewerID)))
	if err != nil {
		return nil
	}
	results := make([]domain.TestRunResult, 0, len(rows))
	for _, row := range rows {
		results = append(results, testRunResultFromRow(row))
	}
	return results
}

func (store *MySQLCLIStore) CreateTestRunResult(input CreateTestRunResultInput, actor domain.User) (domain.TestRunResult, error) {
	if !validTestResult(input.Result) {
		return domain.TestRunResult{}, errors.New("invalid test result")
	}
	run, ok := store.TestRunByID(input.TestRunID)
	if !ok {
		return domain.TestRunResult{}, ErrNotFound
	}
	testCase, ok := store.TestCaseByID(input.TestCaseID)
	if !ok || testCase.ProjectID != run.ProjectID || testCase.PrivateGeneration() {
		return domain.TestRunResult{}, ErrNotFound
	}
	if testCase.Status == domain.TestCaseStatusDeprecated {
		return domain.TestRunResult{}, errors.New("deprecated test case cannot be executed")
	}
	if !store.CanManageTestCases(actor, run.ProjectID) && actor.ID != input.ExecutorID {
		return domain.TestRunResult{}, ErrUnauthorized
	}
	if input.ExecutorID != 0 && !store.CanViewProject(domain.User{ID: input.ExecutorID, CompanyRole: domain.CompanyRoleMember}, run.ProjectID) {
		return domain.TestRunResult{}, ErrUnauthorized
	}
	if input.BugID != 0 {
		bug, ok := store.BugByID(input.BugID)
		if !ok || bug.ProjectID != run.ProjectID {
			return domain.TestRunResult{}, ErrNotFound
		}
	}
	id, err := store.execInsert(buildCreateTestRunResultSQL(input, run.ProjectID))
	if err != nil {
		return domain.TestRunResult{}, err
	}
	store.appendActivity(run.ProjectID, actor.ID, "test_run_result", id, "recorded", "", input.Result)
	result, ok := store.TestRunResultByID(id)
	if !ok {
		return domain.TestRunResult{}, ErrNotFound
	}
	return result, nil
}

func (store *MySQLCLIStore) TestRunResultByID(id int64) (domain.TestRunResult, bool) {
	rows, err := store.queryRows(fmt.Sprintf("SELECT id, test_run_id, test_case_id, executor_id, result, actual_result, bug_id, executed_at, created_at, updated_at FROM test_run_results WHERE id = %d LIMIT 1", id))
	if err != nil || len(rows) == 0 {
		return domain.TestRunResult{}, false
	}
	return testRunResultFromRow(rows[0]), true
}

func (store *MySQLCLIStore) UpdateTestRunResult(resultID int64, input UpdateTestRunResultInput, actor domain.User) (domain.TestRunResult, error) {
	current, ok := store.TestRunResultByID(resultID)
	if !ok {
		return domain.TestRunResult{}, ErrNotFound
	}
	if item, exists := store.TestCaseByID(current.TestCaseID); !exists || !item.VisibleTo(actor.ID) {
		return domain.TestRunResult{}, ErrNotFound
	}
	run, ok := store.TestRunByID(current.TestRunID)
	if !ok {
		return domain.TestRunResult{}, ErrNotFound
	}
	if !store.CanManageTestCases(actor, run.ProjectID) && actor.ID != current.ExecutorID {
		return domain.TestRunResult{}, ErrUnauthorized
	}
	result := input.Result
	if result == "" {
		result = current.Result
	}
	if !validTestResult(result) {
		return domain.TestRunResult{}, errors.New("invalid test result")
	}
	if input.BugID != 0 {
		bug, ok := store.BugByID(input.BugID)
		if !ok || bug.ProjectID != run.ProjectID {
			return domain.TestRunResult{}, ErrNotFound
		}
	}
	if _, err := store.execInsert(buildUpdateTestRunResultSQL(resultID, input, result, run.ProjectID)); err != nil {
		return domain.TestRunResult{}, err
	}
	store.appendActivity(run.ProjectID, actor.ID, "test_run_result", resultID, "updated", current.Result, result)
	updated, _ := store.TestRunResultByID(resultID)
	return updated, nil
}

func buildCreateTestRunResultSQL(input CreateTestRunResultInput, projectID int64) string {
	insert := fmt.Sprintf(
		"INSERT INTO test_run_results (test_run_id, test_case_id, executor_id, result, actual_result, bug_id, executed_at) VALUES (%d, %d, %d, %s, %s, %d, NOW()); SELECT LAST_INSERT_ID() AS id;",
		input.TestRunID, input.TestCaseID, input.ExecutorID, sqlString(input.Result), sqlString(input.ActualResult), input.BugID,
	)
	if input.BugID == 0 {
		return insert
	}
	parts := []string{
		"START TRANSACTION",
		"SET @test_result_bug_id = NULL",
		fmt.Sprintf("SELECT id INTO @test_result_bug_id FROM bugs WHERE id = %d AND project_id = %d AND deleted_at IS NULL FOR UPDATE", input.BugID, projectID),
		fmt.Sprintf(
			"INSERT INTO test_run_results (test_run_id, test_case_id, executor_id, result, actual_result, bug_id, executed_at) SELECT %d, %d, %d, %s, %s, %d, NOW() WHERE @test_result_bug_id IS NOT NULL",
			input.TestRunID, input.TestCaseID, input.ExecutorID, sqlString(input.Result), sqlString(input.ActualResult), input.BugID,
		),
		"SET @test_result_id = IF(ROW_COUNT() = 1, LAST_INSERT_ID(), NULL)",
		"COMMIT",
		"SELECT @test_result_id AS id WHERE @test_result_bug_id IS NOT NULL",
	}
	return strings.Join(parts, ";\n") + ";"
}

func buildUpdateTestRunResultSQL(resultID int64, input UpdateTestRunResultInput, result string, projectID int64) string {
	update := fmt.Sprintf(
		"UPDATE test_run_results SET result = %s, actual_result = %s, bug_id = %d, executed_at = NOW() WHERE id = %d",
		sqlString(result), sqlString(input.ActualResult), input.BugID, resultID,
	)
	if input.BugID == 0 {
		return update + fmt.Sprintf("; SELECT %d AS id;", resultID)
	}
	parts := []string{
		"START TRANSACTION",
		"SET @test_result_bug_id = NULL",
		fmt.Sprintf("SELECT id INTO @test_result_bug_id FROM bugs WHERE id = %d AND project_id = %d AND deleted_at IS NULL FOR UPDATE", input.BugID, projectID),
		update + " AND @test_result_bug_id IS NOT NULL",
		"COMMIT",
		fmt.Sprintf("SELECT %d AS id WHERE @test_result_bug_id IS NOT NULL", resultID),
	}
	return strings.Join(parts, ";\n") + ";"
}

func (store *MySQLCLIStore) CreateBugFromTestRunResult(resultID int64, input CreateBugFromTestRunResultInput, actor domain.User) (domain.Bug, domain.TestRunResult, error) {
	title := strings.TrimSpace(input.Title)
	if title == "" {
		return domain.Bug{}, domain.TestRunResult{}, errors.New("title is required")
	}
	current, ok := store.TestRunResultByID(resultID)
	if !ok {
		return domain.Bug{}, domain.TestRunResult{}, ErrNotFound
	}
	run, ok := store.TestRunByID(current.TestRunID)
	if !ok {
		return domain.Bug{}, domain.TestRunResult{}, ErrNotFound
	}
	testCase, ok := store.TestCaseByID(current.TestCaseID)
	if !ok || testCase.ProjectID != run.ProjectID || testCase.PrivateGeneration() {
		return domain.Bug{}, domain.TestRunResult{}, ErrNotFound
	}
	if current.Result != domain.TestResultFailed {
		return domain.Bug{}, domain.TestRunResult{}, ErrInvalidState
	}
	if current.BugID != 0 {
		return domain.Bug{}, domain.TestRunResult{}, ErrDuplicate
	}
	if !store.CanCreateBug(actor, run.ProjectID) && actor.ID != current.ExecutorID {
		return domain.Bug{}, domain.TestRunResult{}, ErrUnauthorized
	}
	if input.AssigneeID != 0 && !store.canAssignProjectUser(run.ProjectID, input.AssigneeID) {
		return domain.Bug{}, domain.TestRunResult{}, ErrUnauthorized
	}
	severity := strings.TrimSpace(input.Severity)
	if severity == "" {
		severity = domain.BugSeverityMajor
	}
	priority := strings.TrimSpace(input.Priority)
	if priority == "" {
		priority = "P2"
	}
	reproduceSteps := strings.TrimSpace(input.ReproduceSteps)
	if reproduceSteps == "" {
		reproduceSteps = "来自测试执行结果 #" + formatID(current.ID)
	}
	bug, err := store.CreateBug(CreateBugInput{
		ProjectID:         run.ProjectID,
		ModuleID:          testCase.ModuleID,
		FoundVersionID:    run.VersionID,
		RelatedTestCaseID: current.TestCaseID,
		Title:             title,
		Description:       strings.TrimSpace(input.Description),
		Severity:          severity,
		Priority:          priority,
		AssigneeID:        input.AssigneeID,
		ReproduceSteps:    reproduceSteps,
		ExpectedResult:    strings.TrimSpace(input.ExpectedResult),
		ActualResult:      strings.TrimSpace(current.ActualResult),
	}, actor)
	if err != nil {
		return domain.Bug{}, domain.TestRunResult{}, err
	}
	if err := store.execOnly(fmt.Sprintf("UPDATE test_run_results SET bug_id = %d WHERE id = %d", bug.ID, resultID)); err != nil {
		return domain.Bug{}, domain.TestRunResult{}, err
	}
	if err := store.execOnly(buildCopyResultAttachmentsSQL(bug.ID, resultID)); err != nil {
		return domain.Bug{}, domain.TestRunResult{}, err
	}
	for _, attachment := range store.ListAttachments("bug", bug.ID) {
		store.appendActivity(run.ProjectID, actor.ID, "bug", bug.ID, "attached", "", attachment.FileName)
	}
	store.appendActivity(run.ProjectID, actor.ID, "test_run_result", resultID, "bug_linked", "", formatID(bug.ID))
	updated, _ := store.TestRunResultByID(resultID)
	return bug, updated, nil
}

func (store *MySQLCLIStore) ListComments(targetType string, targetID int64) []domain.Comment {
	rows, err := store.queryRows(fmt.Sprintf(
		"SELECT id, project_id, target_type, target_id, author_id, content, parent_id, created_at, updated_at FROM comments WHERE target_type = %s AND target_id = %d AND deleted_at IS NULL ORDER BY id",
		sqlString(targetType),
		targetID,
	))
	if err != nil {
		return nil
	}
	comments := make([]domain.Comment, 0, len(rows))
	for _, row := range rows {
		comments = append(comments, commentFromRow(row))
	}
	return hydrateListedComments(comments, store.queryRows)
}

func (store *MySQLCLIStore) ListProjectComments(projectID int64, targetType string) []domain.Comment {
	rows, err := store.queryRows(fmt.Sprintf(
		"SELECT id, project_id, target_type, target_id, author_id, content, parent_id, created_at, updated_at FROM comments WHERE project_id = %d AND target_type = %s AND deleted_at IS NULL ORDER BY id",
		projectID,
		sqlString(targetType),
	))
	if err != nil {
		return nil
	}
	comments := make([]domain.Comment, 0, len(rows))
	for _, row := range rows {
		comments = append(comments, commentFromRow(row))
	}
	return hydrateListedComments(comments, store.queryRows)
}

func (store *MySQLCLIStore) CreateComment(input CreateCommentInput, actor domain.User) (domain.Comment, error) {
	if input.ParentID != 0 {
		parent, err := store.commentByIDWithAttachments(input.ParentID)
		if err != nil || parent.ProjectID != input.ProjectID || parent.TargetType != input.TargetType || parent.TargetID != input.TargetID {
			return domain.Comment{}, ErrNotFound
		}
	}

	return createCommentWithDependencies(input, actor, createCommentDependencies{
		targetExists: func(kind string, id, projectID int64) bool {
			return store.commentTargetExists(kind, id, projectID, actor.ID)
		},
		queryRows:      store.queryRows,
		appendActivity: store.appendActivity,
		appendMentions: store.appendMentionNotifications,
		hydrate:        store.commentByIDWithAttachments,
	})
}

func (store *MySQLCLIStore) ListAttachments(targetType string, targetID int64) []domain.Attachment {
	rows, err := store.queryRows(buildListAttachmentsSQL(targetType, targetID))
	if err != nil {
		return nil
	}
	attachments := make([]domain.Attachment, 0, len(rows))
	for _, row := range rows {
		attachments = append(attachments, attachmentFromRow(row))
	}
	return attachments
}

func (store *MySQLCLIStore) ListProjectAttachments(projectID int64, targetType string) []domain.Attachment {
	columns := attachmentSelectColumns
	if targetType == "document" {
		columns += ", (SELECT v.archived_at FROM document_versions v WHERE v.project_id=attachments.project_id AND v.document_id=attachments.id ORDER BY v.id DESC LIMIT 1) AS updated_at"
	}
	rows, err := store.queryRows(fmt.Sprintf(
		"SELECT %s FROM attachments WHERE project_id = %d AND target_type = %s AND comment_id IS NULL AND deleted_at IS NULL ORDER BY id",
		columns, projectID, sqlString(targetType),
	))
	if err != nil {
		return nil
	}
	attachments := make([]domain.Attachment, 0, len(rows))
	for _, row := range rows {
		attachments = append(attachments, attachmentFromRow(row))
	}
	return attachments
}

func (store *MySQLCLIStore) CreateAttachment(input CreateAttachmentInput, actor domain.User) (domain.Attachment, error) {
	fileName := strings.TrimSpace(input.FileName)
	storageKey := strings.TrimSpace(input.StorageKey)
	if input.ProjectID == 0 || input.TargetID == 0 || strings.TrimSpace(input.TargetType) == "" {
		return domain.Attachment{}, errors.New("project_id, target_type and target_id are required")
	}
	if fileName == "" || input.FileSize <= 0 || storageKey == "" {
		return domain.Attachment{}, errors.New("file_name, file_size and storage_key are required")
	}
	if input.TargetType != "document" && !validCommentTarget(input.TargetType) {
		return domain.Attachment{}, errors.New("invalid attachment target type")
	}
	if !store.commentTargetExists(input.TargetType, input.TargetID, input.ProjectID, actor.ID) {
		return domain.Attachment{}, ErrNotFound
	}
	id, err := store.execInsert(buildCreateAttachmentSQL(input, actor))
	if err != nil {
		return domain.Attachment{}, err
	}
	if input.TargetType == "document" {
		store.appendActivity(input.ProjectID, actor.ID, input.TargetType, id, "document_uploaded", "", fileName)
	} else {
		store.appendActivity(input.ProjectID, actor.ID, input.TargetType, input.TargetID, "attached", "", fileName)
	}
	attachment, ok := store.AttachmentByID(id)
	if !ok {
		return domain.Attachment{}, ErrNotFound
	}
	return attachment, nil
}

func buildCreateAttachmentSQL(input CreateAttachmentInput, actor domain.User) string {
	if input.TargetType == "document" {
		return fmt.Sprintf(`START TRANSACTION; %s;
INSERT INTO attachments (project_id,target_type,target_id,file_name,file_size,content_type,storage_key,uploaded_by,document_path)
 SELECT %d,'document',%d,%s,%d,%s,%s,%d,%s WHERE @acl_project IS NOT NULL AND %s;
 SET @doc=IF(ROW_COUNT()=1,LAST_INSERT_ID(),NULL); COMMIT; SELECT @doc AS id WHERE @doc IS NOT NULL;`,
			documentProjectLockSQL(input.ProjectID), input.ProjectID, input.TargetID, sqlString(input.FileName), input.FileSize, sqlString(input.ContentType), sqlString(input.StorageKey), actor.ID, sqlString(input.DocumentPath), writableFolderSQL(input.ProjectID, input.DocumentPath, actor.ID))
	}
	values := fmt.Sprintf(
		"%d, %s, %d, %s, %d, %s, %s, %d",
		input.ProjectID,
		sqlString(input.TargetType),
		input.TargetID,
		sqlString(strings.TrimSpace(input.FileName)),
		input.FileSize,
		sqlString(strings.TrimSpace(input.ContentType)),
		sqlString(strings.TrimSpace(input.StorageKey)),
		actor.ID,
	)
	if input.TargetType != "bug" {
		return "INSERT INTO attachments (project_id, target_type, target_id, file_name, file_size, content_type, storage_key, uploaded_by) VALUES (" + values + "); SELECT LAST_INSERT_ID() AS id;"
	}
	parts := []string{
		"START TRANSACTION",
		"SET @attachment_bug_id = NULL",
		fmt.Sprintf("SELECT id INTO @attachment_bug_id FROM bugs WHERE id = %d AND project_id = %d AND deleted_at IS NULL FOR UPDATE", input.TargetID, input.ProjectID),
		"INSERT INTO attachments (project_id, target_type, target_id, file_name, file_size, content_type, storage_key, uploaded_by) SELECT " + values + " WHERE @attachment_bug_id IS NOT NULL",
		"SET @attachment_id = IF(ROW_COUNT() = 1, LAST_INSERT_ID(), NULL)",
		"COMMIT",
		"SELECT @attachment_id AS id WHERE @attachment_bug_id IS NOT NULL",
	}
	return strings.Join(parts, ";\n") + ";"
}

func (store *MySQLCLIStore) DeleteAttachment(id int64, actor domain.User) (domain.Attachment, error) {
	return deleteTaskAttachmentWithDependencies(id, actor, deleteTaskAttachmentDependencies{
		attachmentByID:   store.attachmentByIDWithError,
		canManageProject: store.CanManageProject,
		queryRows:        store.queryRows,
	})
}

func (store *MySQLCLIStore) AttachmentByID(id int64) (domain.Attachment, bool) {
	rows, err := store.queryRows(fmt.Sprintf(
		"SELECT %s FROM attachments WHERE id = %d AND deleted_at IS NULL LIMIT 1",
		attachmentSelectColumns, id,
	))
	if err != nil || len(rows) == 0 {
		return domain.Attachment{}, false
	}
	return attachmentFromRow(rows[0]), true
}

func (store *MySQLCLIStore) attachmentByIDWithError(id int64) (domain.Attachment, bool, error) {
	rows, err := store.queryRows(fmt.Sprintf(
		"SELECT %s FROM attachments WHERE id = %d AND deleted_at IS NULL LIMIT 1",
		attachmentSelectColumns, id,
	))
	if err != nil {
		return domain.Attachment{}, false, err
	}
	if len(rows) == 0 {
		return domain.Attachment{}, false, nil
	}
	return attachmentFromRow(rows[0]), true, nil
}

type deleteTaskAttachmentDependencies struct {
	attachmentByID   func(int64) (domain.Attachment, bool, error)
	canManageProject func(domain.User, int64) bool
	queryRows        func(string) ([]map[string]string, error)
}

func deleteTaskAttachmentWithDependencies(id int64, actor domain.User, dependencies deleteTaskAttachmentDependencies) (domain.Attachment, error) {
	attachment, ok, err := dependencies.attachmentByID(id)
	if err != nil {
		return domain.Attachment{}, err
	}
	if !ok || (attachment.TargetType != "task" && attachment.TargetType != "bug") || attachment.CommentID != 0 {
		return domain.Attachment{}, ErrNotFound
	}
	if attachment.UploadedBy != actor.ID && !dependencies.canManageProject(actor, attachment.ProjectID) {
		return domain.Attachment{}, ErrUnauthorized
	}
	rows, err := dependencies.queryRows(buildDeleteTaskAttachmentSQL(attachment, actor))
	if err != nil {
		return domain.Attachment{}, err
	}
	if len(rows) == 0 || toInt64(rows[0]["deleted"]) != 1 {
		return domain.Attachment{}, ErrNotFound
	}
	return attachment, nil
}

func validateCreateCommentInput(input CreateCommentInput) error {
	if input.ProjectID == 0 || input.TargetID == 0 || strings.TrimSpace(input.TargetType) == "" {
		return errors.New("project_id, target_type and target_id are required")
	}
	if !validCommentTarget(input.TargetType) {
		return errors.New("invalid comment target type")
	}
	if strings.TrimSpace(input.Content) == "" && len(input.Attachments) == 0 {
		return errors.New("comment content or attachments are required")
	}
	for _, attachment := range input.Attachments {
		if strings.TrimSpace(attachment.FileName) == "" || attachment.FileSize <= 0 || strings.TrimSpace(attachment.StorageKey) == "" {
			return errors.New("file_name, file_size and storage_key are required")
		}
	}
	return nil
}

type createCommentDependencies struct {
	targetExists   func(string, int64, int64) bool
	queryRows      func(string) ([]map[string]string, error)
	appendActivity func(int64, int64, string, int64, string, string, string)
	appendMentions func(int64, int64, string, int64, string)
	hydrate        func(int64) (domain.Comment, error)
}

func createCommentWithDependencies(input CreateCommentInput, actor domain.User, dependencies createCommentDependencies) (domain.Comment, error) {
	if err := validateCreateCommentInput(input); err != nil {
		return domain.Comment{}, err
	}
	if !dependencies.targetExists(input.TargetType, input.TargetID, input.ProjectID) {
		return domain.Comment{}, ErrNotFound
	}
	sql, err := buildCreateCommentSQL(input, actor)
	if err != nil {
		return domain.Comment{}, err
	}
	rows, err := dependencies.queryRows(sql)
	if err != nil {
		return domain.Comment{}, normalizeMySQLError(err)
	}
	if len(rows) == 0 {
		return domain.Comment{}, ErrNotFound
	}
	id := toInt64(rows[0]["id"])
	content := strings.TrimSpace(input.Content)
	fallback := committedCommentFallback(id, input, actor)
	dependencies.appendActivity(input.ProjectID, actor.ID, input.TargetType, input.TargetID, "commented", formatID(id), content)
	dependencies.appendMentions(input.ProjectID, actor.ID, input.TargetType, input.TargetID, content)
	comment, err := dependencies.hydrate(id)
	if err != nil {
		// The transaction is already committed; returning the fallback prevents a client retry from duplicating the comment.
		return fallback, nil
	}
	return comment, nil
}

func committedCommentFallback(id int64, input CreateCommentInput, actor domain.User) domain.Comment {
	comment := domain.Comment{
		ID:          id,
		ParentID:    input.ParentID,
		ProjectID:   input.ProjectID,
		TargetType:  input.TargetType,
		TargetID:    input.TargetID,
		AuthorID:    actor.ID,
		Content:     strings.TrimSpace(input.Content),
		Attachments: make([]domain.Attachment, 0, len(input.Attachments)),
	}
	for _, inputAttachment := range input.Attachments {
		comment.Attachments = append(comment.Attachments, domain.Attachment{
			ProjectID:   input.ProjectID,
			TargetType:  input.TargetType,
			TargetID:    input.TargetID,
			CommentID:   id,
			FileName:    strings.TrimSpace(inputAttachment.FileName),
			FileSize:    inputAttachment.FileSize,
			ContentType: strings.TrimSpace(inputAttachment.ContentType),
			StorageKey:  strings.TrimSpace(inputAttachment.StorageKey),
			UploadedBy:  actor.ID,
		})
	}
	return comment
}

func (store *MySQLCLIStore) commentByIDWithAttachments(id int64) (domain.Comment, error) {
	rows, err := store.queryRows(fmt.Sprintf("SELECT id, project_id, target_type, target_id, author_id, content, parent_id, created_at, updated_at FROM comments WHERE id = %d AND deleted_at IS NULL LIMIT 1", id))
	if err != nil || len(rows) == 0 {
		return domain.Comment{}, ErrNotFound
	}
	comments := []domain.Comment{commentFromRow(rows[0])}
	if err := loadCommentAttachments(comments, store.queryRows); err != nil {
		return domain.Comment{}, err
	}
	return comments[0], nil
}

func buildCreateCommentSQL(input CreateCommentInput, actor domain.User) (string, error) {
	if err := validateCreateCommentInput(input); err != nil {
		return "", err
	}
	parts := []string{"START TRANSACTION"}
	if input.ParentID != 0 {
		parts = append(parts, "SET @reply_parent_id = NULL", fmt.Sprintf("SELECT id INTO @reply_parent_id FROM comments WHERE id=%d AND project_id=%d AND target_type=%s AND target_id=%d AND deleted_at IS NULL FOR UPDATE", input.ParentID, input.ProjectID, sqlString(input.TargetType), input.TargetID))
	}

	if input.TargetType == "bug" {
		parts = append(parts,
			"SET @comment_bug_id = NULL",
			fmt.Sprintf("SELECT id INTO @comment_bug_id FROM bugs WHERE id = %d AND project_id = %d AND deleted_at IS NULL FOR UPDATE", input.TargetID, input.ProjectID),
			fmt.Sprintf(
				"INSERT INTO comments (project_id, target_type, target_id, author_id, content) SELECT %d, %s, %d, %d, %s WHERE @comment_bug_id IS NOT NULL",
				input.ProjectID, sqlString(input.TargetType), input.TargetID, actor.ID, sqlString(strings.TrimSpace(input.Content)),
			),
			"SET @comment_id = IF(ROW_COUNT() = 1, LAST_INSERT_ID(), NULL)",
		)
	} else {
		parts = append(parts, fmt.Sprintf(
			"INSERT INTO comments (project_id, target_type, target_id, author_id, content) VALUES (%d, %s, %d, %d, %s)",
			input.ProjectID, sqlString(input.TargetType), input.TargetID, actor.ID, sqlString(strings.TrimSpace(input.Content)),
		), "SET @comment_id = LAST_INSERT_ID()")
	}
	if input.ParentID != 0 {
		parts = append(parts, fmt.Sprintf("UPDATE comments SET parent_id = %d WHERE id = @comment_id", input.ParentID))
	}
	if len(input.Attachments) > 0 {
		tuples := make([]string, 0, len(input.Attachments))
		selects := make([]string, 0, len(input.Attachments))
		for _, attachment := range input.Attachments {
			values := fmt.Sprintf(
				"%d, %s, %d, @comment_id, %s, %d, %s, %s, %d",
				input.ProjectID,
				sqlString(input.TargetType),
				input.TargetID,
				sqlString(strings.TrimSpace(attachment.FileName)),
				attachment.FileSize,
				sqlString(strings.TrimSpace(attachment.ContentType)),
				sqlString(strings.TrimSpace(attachment.StorageKey)),
				actor.ID,
			)
			tuples = append(tuples, "("+values+")")
			selects = append(selects, "SELECT "+values+" WHERE @comment_bug_id IS NOT NULL")
		}
		attachmentInsert := "INSERT INTO attachments (project_id, target_type, target_id, comment_id, file_name, file_size, content_type, storage_key, uploaded_by) VALUES " + strings.Join(tuples, ", ")
		if input.TargetType == "bug" {
			attachmentInsert = "INSERT INTO attachments (project_id, target_type, target_id, comment_id, file_name, file_size, content_type, storage_key, uploaded_by) " + strings.Join(selects, " UNION ALL ")
		}
		parts = append(parts, attachmentInsert)
	}
	if input.TargetType == "bug" {
		parts = append(parts, "COMMIT", "SELECT @comment_id AS id WHERE @comment_bug_id IS NOT NULL")
	} else {
		parts = append(parts, "COMMIT", "SELECT @comment_id AS id")
	}
	query := strings.Join(parts, ";\n") + ";"
	if input.ParentID != 0 && input.TargetType == "bug" {
		query = strings.ReplaceAll(query, "WHERE @comment_bug_id IS NOT NULL", "WHERE @comment_bug_id IS NOT NULL AND @reply_parent_id IS NOT NULL")
	}
	return query, nil
}

func buildDeleteTaskAttachmentSQL(attachment domain.Attachment, actor domain.User) string {
	permission := fmt.Sprintf("(a.uploaded_by = %d OR EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = a.project_id AND pm.user_id = %d AND pm.role = 'owner'))", actor.ID, actor.ID)
	if domain.IsCompanyAdmin(actor.CompanyRole) {
		permission = fmt.Sprintf("(a.uploaded_by = %d OR 1 = 1)", actor.ID)
	}
	parts := []string{
		"START TRANSACTION",
		fmt.Sprintf("UPDATE attachments AS a SET deleted_at = NOW() WHERE a.id = %d AND a.deleted_at IS NULL AND %s", attachment.ID, permission),
		"SET @attachment_deleted = ROW_COUNT()",
		fmt.Sprintf(
			"INSERT INTO activity_logs (project_id, actor_id, target_type, target_id, action, old_value, new_value) SELECT %d, %d, %s, %d, 'attachment_deleted', '', %s WHERE @attachment_deleted = 1",
			attachment.ProjectID, actor.ID, sqlString(attachment.TargetType), attachment.TargetID, sqlString(attachment.FileName),
		),
		"COMMIT",
		"SELECT @attachment_deleted AS deleted",
	}
	return strings.Join(parts, ";\n") + ";"
}

func buildListAttachmentsSQL(targetType string, targetID int64) string {
	return fmt.Sprintf(
		"SELECT %s FROM attachments WHERE target_type = %s AND target_id = %d AND comment_id IS NULL AND deleted_at IS NULL ORDER BY id",
		attachmentSelectColumns, sqlString(targetType), targetID,
	)
}

func buildCommentAttachmentsSQL(commentIDs []int64) string {
	ids := uniquePositiveIDs(commentIDs)
	if len(ids) == 0 {
		return fmt.Sprintf("SELECT %s FROM attachments WHERE 1 = 0 ORDER BY id", attachmentSelectColumns)
	}
	texts := make([]string, len(ids))
	for index, id := range ids {
		texts[index] = strconv.FormatInt(id, 10)
	}
	return fmt.Sprintf(
		"SELECT %s FROM attachments WHERE comment_id IN (%s) AND deleted_at IS NULL ORDER BY id",
		attachmentSelectColumns, strings.Join(texts, ","),
	)
}

func attachCommentAttachments(comments []domain.Comment, rows []map[string]string) {
	commentIndexes := make(map[int64]int, len(comments))
	for index := range comments {
		comments[index].Attachments = make([]domain.Attachment, 0)
		commentIndexes[comments[index].ID] = index
	}
	for _, row := range rows {
		attachment := attachmentFromRow(row)
		index, ok := commentIndexes[attachment.CommentID]
		if !ok {
			continue
		}
		comments[index].Attachments = append(comments[index].Attachments, attachment)
	}
	for index := range comments {
		sort.Slice(comments[index].Attachments, func(left, right int) bool {
			return comments[index].Attachments[left].ID < comments[index].Attachments[right].ID
		})
	}
}

func loadCommentAttachments(comments []domain.Comment, query func(string) ([]map[string]string, error)) error {
	if len(comments) == 0 {
		return nil
	}
	commentIDs := make([]int64, 0, len(comments))
	for _, comment := range comments {
		commentIDs = append(commentIDs, comment.ID)
	}
	rows, err := query(buildCommentAttachmentsSQL(commentIDs))
	if err != nil {
		return err
	}
	attachCommentAttachments(comments, rows)
	return nil
}

func hydrateListedComments(comments []domain.Comment, query func(string) ([]map[string]string, error)) []domain.Comment {
	for index := range comments {
		comments[index].Attachments = make([]domain.Attachment, 0)
	}
	if err := loadCommentAttachments(comments, query); err != nil {
		// ListComments cannot return an error, so preserve the base comments when attachment hydration fails.
		return comments
	}
	return comments
}

func buildCopyResultAttachmentsSQL(bugID int64, resultID int64) string {
	return fmt.Sprintf(
		"INSERT INTO attachments (project_id, target_type, target_id, comment_id, file_name, file_size, content_type, storage_key, uploaded_by) SELECT project_id, 'bug', %d, NULL, file_name, file_size, content_type, storage_key, uploaded_by FROM attachments WHERE target_type = 'test_run_result' AND target_id = %d AND comment_id IS NULL AND deleted_at IS NULL",
		bugID, resultID,
	)
}

func (store *MySQLCLIStore) ListActivityLogs(projectID int64) []domain.ActivityLog {
	return store.VisibleActivityLogs(projectID, 0)
}

func (store *MySQLCLIStore) VisibleActivityLogs(projectID, userID int64) []domain.ActivityLog {
	return readVisibleActivityLogs(projectID, userID, "ORDER BY id", store.queryRows)
}

func readVisibleActivityLogs(projectID, userID int64, order string, query func(string) ([]map[string]string, error)) []domain.ActivityLog {
	rows, err := query(fmt.Sprintf("SELECT id, project_id, actor_id, target_type, target_id, action, old_value, new_value, created_at FROM activity_logs WHERE project_id = %d AND %s %s", projectID, activityVisibleSQL(userID), order))
	if err != nil {
		return nil
	}
	logs := make([]domain.ActivityLog, 0, len(rows))
	for _, row := range rows {
		logs = append(logs, activityFromRow(row))
	}
	return logs
}

func (store *MySQLCLIStore) ProjectStats(projectID int64) domain.ProjectStats {
	stats, _ := readProjectStats(projectID, store.queryRows)
	return stats
}

func (store *MySQLCLIStore) ListNotifications(receiverID int64) []domain.Notification {
	rows, err := store.queryRows(fmt.Sprintf("SELECT n.id,n.actor_id,n.receiver_id,n.title,n.content,n.target_type,n.target_id,n.read_at,n.created_at FROM notifications n WHERE n.receiver_id=%d AND %s ORDER BY n.id DESC", receiverID, visibleNotificationSQL(receiverID)))
	if err != nil {
		return nil
	}
	notifications := make([]domain.Notification, 0, len(rows))
	for _, row := range rows {
		notifications = append(notifications, notificationFromRow(row))
	}
	return notifications
}

func (store *MySQLCLIStore) MarkNotificationRead(notificationID int64, receiverID int64) (domain.Notification, error) {
	query := fmt.Sprintf("SELECT n.id,n.actor_id,n.receiver_id,n.title,n.content,n.target_type,n.target_id,n.read_at,n.created_at FROM notifications n WHERE n.id=%d AND %s LIMIT 1", notificationID, visibleNotificationSQL(receiverID))
	rows, err := store.queryRows(query)
	if err != nil || len(rows) == 0 {
		return domain.Notification{}, ErrNotFound
	}
	notification := notificationFromRow(rows[0])
	if notification.ReceiverID != receiverID {
		return domain.Notification{}, ErrUnauthorized
	}
	if notification.ReadAt == nil {
		if err := store.execOnly(fmt.Sprintf("UPDATE notifications SET read_at = NOW() WHERE id = %d", notificationID)); err != nil {
			return domain.Notification{}, err
		}
	}
	rows, err = store.queryRows(query)
	if err != nil || len(rows) == 0 {
		return domain.Notification{}, ErrNotFound
	}
	return notificationFromRow(rows[0]), nil
}

func (store *MySQLCLIStore) MarkAllNotificationsRead(receiverID int64) []domain.Notification {
	_ = store.execOnly(fmt.Sprintf("UPDATE notifications n SET read_at = NOW() WHERE n.receiver_id = %d AND n.read_at IS NULL AND %s", receiverID, visibleNotificationSQL(receiverID)))
	return store.ListNotifications(receiverID)
}

func (store *MySQLCLIStore) projectRole(projectID int64, userID int64) string {
	rows, err := store.queryRows(fmt.Sprintf("SELECT role FROM project_members WHERE project_id = %d AND user_id = %d LIMIT 1", projectID, userID))
	if err != nil || len(rows) == 0 {
		return ""
	}
	return rows[0]["role"]
}

func (store *MySQLCLIStore) projectOwnerCount(projectID int64) int {
	rows, err := store.queryRows(fmt.Sprintf(
		"SELECT COUNT(*) AS count FROM project_members WHERE project_id = %d AND role = %s",
		projectID, sqlString(domain.ProjectRoleOwner),
	))
	if err != nil || len(rows) == 0 {
		return 0
	}
	return int(toInt64(rows[0]["count"]))
}

func (store *MySQLCLIStore) moduleByID(projectID int64, moduleID int64) (domain.ProjectModule, bool) {
	rows, err := store.queryRows(fmt.Sprintf(
		"SELECT id, project_id, name, parent_id, sort_order, created_at, updated_at FROM project_modules WHERE id = %d AND project_id = %d AND deleted_at IS NULL LIMIT 1",
		moduleID, projectID,
	))
	if err != nil || len(rows) == 0 {
		return domain.ProjectModule{}, false
	}
	return moduleFromRow(rows[0]), true
}

func (store *MySQLCLIStore) versionByID(projectID int64, versionID int64) (domain.ProjectVersion, bool) {
	rows, err := store.queryRows(fmt.Sprintf(
		"SELECT id, project_id, name, description, status, release_date, created_by, created_at, updated_at FROM project_versions WHERE id = %d AND project_id = %d AND deleted_at IS NULL LIMIT 1",
		versionID, projectID,
	))
	if err != nil || len(rows) == 0 {
		return domain.ProjectVersion{}, false
	}
	return versionFromRow(rows[0]), true
}

func (store *MySQLCLIStore) projectGroupByID(groupID int64) (domain.ProjectGroup, bool) {
	rows, err := store.queryRows(fmt.Sprintf(
		"SELECT id, name, code, description, status, owner_id, created_at, updated_at FROM project_groups WHERE id = %d AND deleted_at IS NULL LIMIT 1",
		groupID,
	))
	if err != nil || len(rows) == 0 {
		return domain.ProjectGroup{}, false
	}
	return projectGroupFromRow(rows[0]), true
}

func (store *MySQLCLIStore) projectApprovalByID(approvalID int64) (domain.ProjectApproval, bool) {
	rows, err := store.queryRows(fmt.Sprintf(
		"SELECT id, name, code, description, applicant_id, status, reviewer_id, review_comment, project_id, created_at, reviewed_at FROM project_approvals WHERE id = %d LIMIT 1",
		approvalID,
	))
	if err != nil || len(rows) == 0 {
		return domain.ProjectApproval{}, false
	}
	return projectApprovalFromRow(rows[0]), true
}

func (store *MySQLCLIStore) canUpdateWorkItem(user domain.User, projectID int64, assigneeID int64) bool {
	return store.CanManageProject(user, projectID) || assigneeID == user.ID
}

func (store *MySQLCLIStore) commentTargetExists(targetType string, targetID, projectID, userID int64) bool {
	switch targetType {
	case "document":
		_, ok := store.ProjectByID(projectID)
		return ok && targetID == projectID
	case "task":
		task, ok := store.TaskByID(targetID)
		return ok && task.ProjectID == projectID
	case "bug":
		bug, ok := store.BugByID(targetID)
		return ok && bug.ProjectID == projectID
	case "test_case":
		testCase, ok := store.TestCaseByID(targetID)
		return ok && testCase.ProjectID == projectID && testCase.VisibleTo(userID)
	case "test_run_result":
		result, ok := store.TestRunResultByID(targetID)
		if !ok {
			return false
		}
		if testCase, ok := store.TestCaseByID(result.TestCaseID); !ok || !testCase.VisibleTo(userID) {
			return false
		}
		run, ok := store.TestRunByID(result.TestRunID)
		return ok && run.ProjectID == projectID
	default:
		return false
	}
}

func (store *MySQLCLIStore) NotificationBelongsToProject(notification domain.Notification, projectID int64) bool {
	switch notification.TargetType {
	case "document_report":
		rows, err := store.queryRows(fmt.Sprintf("SELECT id FROM document_reports WHERE id=%d AND project_id=%d", notification.TargetID, projectID))
		return err == nil && len(rows) == 1
	case "document":
		if !documentNoticeTitle(notification.Title) {
			return false
		}
		item, found := store.AttachmentByID(notification.TargetID)
		return found && item.TargetType == "document" && item.ProjectID == projectID
	case "document_folder":
		rows, err := store.queryRows(fmt.Sprintf("SELECT id FROM document_folders WHERE id=%d AND project_id=%d", notification.TargetID, projectID))
		return err == nil && len(rows) == 1
	case "task":
		task, ok := store.TaskByID(notification.TargetID)
		return ok && task.ProjectID == projectID
	case "bug":
		bug, ok := store.BugByID(notification.TargetID)
		return ok && bug.ProjectID == projectID
	case "test_case":
		testCase, ok := store.TestCaseByID(notification.TargetID)
		return ok && testCase.ProjectID == projectID
	case "ai_generation_job":
		job, ok := store.AIGenerationJobByID(notification.TargetID)
		return ok && job.ProjectID == projectID
	case "test_run_result":
		result, ok := store.TestRunResultByID(notification.TargetID)
		if !ok {
			return false
		}
		run, ok := store.TestRunByID(result.TestRunID)
		return ok && run.ProjectID == projectID
	default:
		return false
	}
}

func (store *MySQLCLIStore) appendActivity(projectID int64, actorID int64, targetType string, targetID int64, action string, oldValue string, newValue string) {
	_ = store.execOnly(fmt.Sprintf(
		"INSERT INTO activity_logs (project_id, actor_id, target_type, target_id, action, old_value, new_value) VALUES (%d, %d, %s, %d, %s, %s, %s)",
		projectID, actorID, sqlString(targetType), targetID, sqlString(action), sqlString(oldValue), sqlString(newValue),
	))
}

func (store *MySQLCLIStore) appendNotification(receiverID int64, title string, content string, targetType string, targetID int64, actorIDs ...int64) {
	var actorID int64
	if len(actorIDs) > 0 {
		actorID = actorIDs[0]
	}
	_ = store.execOnly(fmt.Sprintf(
		"INSERT INTO notifications (receiver_id, title, content, target_type, target_id, actor_id) VALUES (%d, %s, %s, %s, %d, %d)",
		receiverID, sqlString(title), sqlString(content), sqlString(targetType), targetID, actorID,
	))
	store.enqueueDesktopNotification(receiverID, targetID, actorID, targetType, title)
}

func (store *MySQLCLIStore) appendMentionNotifications(projectID int64, actorID int64, targetType string, targetID int64, content string) {
	if !strings.Contains(content, "@") {
		return
	}
	users := store.ListUsers()
	candidates := make([]domain.User, 0, len(users))
	for _, user := range users {
		if user.ID == actorID || store.projectRole(projectID, user.ID) == "" {
			continue
		}
		candidates = append(candidates, user)
	}
	for _, userID := range mentionedUserIDs(candidates, content) {
		store.appendNotification(userID, MentionTitle, content, targetType, targetID, actorID)
	}
}

func (store *MySQLCLIStore) appendBugStatusNotification(bug domain.Bug, oldStatus string, nextStatus string, actor domain.User) {
	if oldStatus == nextStatus {
		return
	}
	if nextStatus == domain.BugStatusFixed && bug.CreatedBy != 0 && bug.CreatedBy != actor.ID {
		store.appendNotification(bug.CreatedBy, "BUG 待验证", "BUG 已修复，等待你验证："+bug.Title, "bug", bug.ID, actor.ID)
	}
	if nextStatus == domain.BugStatusReopened && bug.AssigneeID != 0 && bug.AssigneeID != actor.ID {
		store.appendNotification(bug.AssigneeID, "BUG 重新打开", "BUG 被重新打开，请继续处理："+bug.Title, "bug", bug.ID, actor.ID)
	}
}

func (store *MySQLCLIStore) taskFollowerIDs(taskID int64) []int64 {
	rows, err := store.queryRows(fmt.Sprintf("SELECT user_id FROM task_followers WHERE task_id = %d ORDER BY user_id", taskID))
	if err != nil {
		return []int64{}
	}
	ids := make([]int64, 0, len(rows))
	for _, row := range rows {
		ids = append(ids, toInt64(row["user_id"]))
	}
	return ids
}

func (store *MySQLCLIStore) ensureAutomaticTaskFollowers(task domain.Task) error {
	for _, userID := range automaticTaskFollowerIDs(task, nil) {
		if err := store.execOnly(fmt.Sprintf("INSERT IGNORE INTO task_followers (task_id, user_id) VALUES (%d, %d)", task.ID, userID)); err != nil {
			return err
		}
	}
	return nil
}

func (store *MySQLCLIStore) mustTask(id int64) (domain.Task, error) {
	task, ok := store.TaskByID(id)
	if !ok {
		return domain.Task{}, ErrNotFound
	}
	return task, nil
}

func (store *MySQLCLIStore) mustBug(id int64) (domain.Bug, error) {
	bug, ok := store.BugByID(id)
	if !ok {
		return domain.Bug{}, ErrNotFound
	}
	return bug, nil
}

func (store *MySQLCLIStore) execInsert(sql string) (int64, error) {
	rows, err := store.queryRows(sql)
	if err != nil {
		return 0, normalizeMySQLError(err)
	}
	if len(rows) == 0 {
		return 0, ErrNotFound
	}
	return toInt64(rows[0]["id"]), nil
}

func (store *MySQLCLIStore) execOnly(sql string) error {
	_, err := store.queryRows(sql)
	return normalizeMySQLError(err)
}

var duplicateKeyDiagnostic = regexp.MustCompile(`(?m)^(?:exit status [0-9]+: )?ERROR 1062 \(23000\)(?: at line [0-9]+)?:`)

func normalizeMySQLError(err error) error {
	if err == nil {
		return nil
	}
	message := err.Error()
	if duplicateKeyDiagnostic.MatchString(message) {
		return ErrDuplicate
	}
	if strings.Contains(message, "Cannot add or update a child row") {
		return ErrUnauthorized
	}
	return err
}

func sqlString(value string) string {
	escaped := strings.NewReplacer(`\`, `\\`, `'`, `\'`, "\n", `\n`, "\r", `\r`, "\t", `\t`).Replace(value)
	return "'" + escaped + "'"
}

func sqlNullableString(value string) string {
	if strings.TrimSpace(value) == "" {
		return "NULL"
	}
	return sqlString(value)
}

func sqlStringPointer(value *string) string {
	if value == nil {
		return "NULL"
	}
	return sqlString(*value)
}

func sqlNullableInt(value int64) string {
	if value == 0 {
		return "NULL"
	}
	return strconv.FormatInt(value, 10)
}

func validDateSettingKey(entityType string, fieldKey string) bool {
	switch strings.TrimSpace(entityType) {
	case "bug":
		return fieldKey == "start_date" || fieldKey == "due_date" || fieldKey == "closed_at"
	case "task":
		_, custom := taskCustomDateFieldID(fieldKey)
		return fieldKey == "start_date" || fieldKey == "due_date" || custom
	case "project_version":
		return fieldKey == "release_date"
	case "worklog":
		return fieldKey == "work_date"
	default:
		return false
	}
}

func mysqlDateSettingCalendarDate(value string) string {
	if strings.TrimSpace(value) == "" {
		return ""
	}
	parsed, err := time.Parse(time.RFC3339, value)
	if err != nil {
		return ""
	}
	location, err := domain.ChinaLocation()
	if err != nil {
		return ""
	}
	return parsed.In(location).Format("2006-01-02")
}

func buildCreateTaskWithDateSettingsSQL(insertTaskSQL string, projectID int64, settings map[string]domain.DateSetting, followerIDs, explicitFollowerIDs []int64, actor domain.User) string {
	parts := []string{
		"START TRANSACTION",
		"SET @created_task_project_id = NULL",
		fmt.Sprintf("SELECT id INTO @created_task_project_id FROM projects WHERE id = %d AND deleted_at IS NULL FOR UPDATE", projectID),
		"SET @created_task_project_exists = IF(@created_task_project_id IS NULL, 0, 1)",
	}
	if domain.IsCompanyAdmin(actor.CompanyRole) {
		parts = append(parts, "SET @created_task_permission_ok = @created_task_project_exists")
	} else {
		parts = append(parts,
			"SET @created_task_member_role = NULL",
			fmt.Sprintf("SELECT role INTO @created_task_member_role FROM project_members WHERE project_id = %d AND user_id = %d AND @created_task_project_exists = 1 FOR UPDATE", projectID, actor.ID),
			"SET @created_task_permission_ok = (@created_task_project_exists = 1 AND @created_task_member_role IN ('owner', 'product', 'developer', 'tester'))",
		)
	}
	parts = append(parts, "SET @created_task_custom_definition_ok = 1")
	keys := make([]string, 0, len(settings))
	for key := range settings {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	for _, key := range keys {
		if fieldID, custom := taskCustomDateFieldID(key); custom {
			parts = append(parts,
				"SET @created_task_custom_definition_id = NULL",
				fmt.Sprintf("SELECT id INTO @created_task_custom_definition_id FROM task_custom_field_definitions WHERE project_id = %d AND field_id = %s AND field_type = 'date' AND deleted_at IS NULL FOR UPDATE", projectID, sqlString(fieldID)),
				"SET @created_task_custom_definition_ok = (@created_task_custom_definition_ok = 1 AND @created_task_custom_definition_id IS NOT NULL)",
			)
		}
	}
	parts = append(parts,
		"SET @created_task_mutation_ok = (@created_task_permission_ok = 1 AND @created_task_custom_definition_ok = 1)",
		guardTaskInsertSQL(insertTaskSQL, "@created_task_mutation_ok = 1"),
		"SET @created_task_id = IF(@created_task_mutation_ok = 1 AND ROW_COUNT() = 1, LAST_INSERT_ID(), NULL)",
		desktopCreationSQL,
	)
	for _, key := range keys {
		setting, ok := settings[key]
		if !ok {
			continue
		}
		parts = append(parts, fmt.Sprintf(
			"INSERT INTO date_settings (entity_type, entity_id, field_key, start_at, end_at, remind_at, set_by, timezone, version) SELECT 'task', @created_task_id, %s, %s, %s, %s, %d, %s, 1 WHERE @created_task_mutation_ok = 1 AND @created_task_id IS NOT NULL",
			sqlString(key), mysqlDateTime(setting.StartAt), mysqlDateTime(setting.EndAt), mysqlDateTime(setting.RemindAt), actor.ID, sqlString(domain.ChinaTimezone),
		))
		if fieldID, custom := taskCustomDateFieldID(key); custom {
			value := mysqlDateSettingCalendarDate(setting.EndAt)
			if value == "" {
				parts = append(parts, fmt.Sprintf("UPDATE tasks SET custom_fields = JSON_REMOVE(COALESCE(custom_fields, JSON_OBJECT()), %s) WHERE id = @created_task_id AND @created_task_mutation_ok = 1", mysqlJSONFieldPath(fieldID)))
			} else {
				parts = append(parts, fmt.Sprintf("UPDATE tasks SET custom_fields = JSON_SET(COALESCE(custom_fields, JSON_OBJECT()), %s, %s) WHERE id = @created_task_id AND @created_task_mutation_ok = 1", mysqlJSONFieldPath(fieldID), sqlString(value)))
			}
		}
	}
	explicitFollowers := make(map[int64]struct{}, len(explicitFollowerIDs))
	for _, followerID := range explicitFollowerIDs {
		explicitFollowers[followerID] = struct{}{}
	}
	for _, followerID := range followerIDs {
		if _, explicit := explicitFollowers[followerID]; explicit {
			parts = append(parts,
				"SET @created_task_follower_member = NULL",
				fmt.Sprintf("SELECT user_id INTO @created_task_follower_member FROM project_members WHERE project_id = %d AND user_id = %d AND @created_task_mutation_ok = 1 FOR UPDATE", projectID, followerID),
				"INSERT INTO task_followers (task_id, user_id) SELECT @created_task_id, @created_task_follower_member WHERE @created_task_mutation_ok = 1 AND @created_task_id IS NOT NULL AND @created_task_follower_member IS NOT NULL",
			)
			continue
		}
		parts = append(parts, fmt.Sprintf("INSERT INTO task_followers (task_id, user_id) SELECT @created_task_id, %d WHERE @created_task_mutation_ok = 1 AND @created_task_id IS NOT NULL", followerID))
	}
	parts = append(parts, "SELECT @created_task_id AS id, @created_task_project_exists AS project_exists, @created_task_permission_ok AS permission_ok, @created_task_custom_definition_ok AS definition_ok", "COMMIT")
	return strings.Join(parts, ";\n") + ";"
}

func mysqlJSONFieldPath(fieldID string) string {
	return sqlString(`$."` + fieldID + `"`)
}

func guardTaskInsertSQL(insertTaskSQL, condition string) string {
	sql := strings.TrimSpace(strings.TrimSuffix(insertTaskSQL, ";"))
	// CreateTask now uses INSERT ... SELECT with project/field checks. Its
	// outer WHERE already exists; a second WHERE makes dated creation invalid.
	if strings.Contains(sql, " FROM projects WHERE ") {
		return sql + " AND " + condition
	}
	marker := " VALUES ("
	index := strings.Index(sql, marker)
	if index < 0 || !strings.HasSuffix(sql, ")") {
		return sql + " WHERE " + condition
	}
	return sql[:index] + " SELECT " + sql[index+len(marker):len(sql)-1] + " WHERE " + condition
}

func buildCreateVersionWithDateSettingSQL(insertVersionSQL string, projectID int64, setting domain.DateSetting, actor domain.User) string {
	parts := []string{
		"START TRANSACTION",
		"SET @version_date_project_id = NULL",
		fmt.Sprintf("SELECT id INTO @version_date_project_id FROM projects WHERE id = %d AND deleted_at IS NULL FOR UPDATE", projectID),
		"SET @version_date_project_exists = IF(@version_date_project_id IS NULL, 0, 1)",
	}
	parts = append(parts, versionDateManagePermissionSQL(projectID, actor, "@version_date_project_exists = 1")...)
	parts = append(parts,
		guardVersionInsertSQL(insertVersionSQL),
		"SET @created_version_id = IF(@version_date_permission_ok = 1, LAST_INSERT_ID(), NULL)",
		fmt.Sprintf(
			"INSERT INTO date_settings (entity_type, entity_id, field_key, start_at, end_at, remind_at, set_by, timezone, version) SELECT 'project_version', @created_version_id, 'release_date', %s, %s, %s, %d, %s, 1 WHERE @version_date_permission_ok = 1 AND @created_version_id IS NOT NULL",
			mysqlDateTime(setting.StartAt), mysqlDateTime(setting.EndAt), mysqlDateTime(setting.RemindAt), actor.ID, sqlString(domain.ChinaTimezone),
		),
		versionDateResultSQL("@created_version_id", "1", "1", "@version_date_permission_ok"),
		"COMMIT",
	)
	return strings.Join(parts, ";\n") + ";"
}

func buildUpdateVersionWithDateSettingSQL(projectID, versionID int64, updateVersionSQL string, setting domain.DateSetting, actor domain.User) string {
	parts := []string{
		"START TRANSACTION",
		"SET @version_date_entity_id = NULL",
		fmt.Sprintf("SELECT id INTO @version_date_entity_id FROM project_versions WHERE id = %d AND project_id = %d AND deleted_at IS NULL FOR UPDATE", versionID, projectID),
		"SET @version_date_entity_exists = IF(@version_date_entity_id IS NULL, 0, 1)",
	}
	parts = append(parts, versionDateManagePermissionSQL(projectID, actor, "@version_date_entity_exists = 1")...)
	parts = append(parts,
		"SET @version_date_setting_id = NULL",
		"SET @version_date_setting_version = NULL",
		"SET @version_date_setting_remind_at = NULL",
		fmt.Sprintf("SELECT id, version, remind_at INTO @version_date_setting_id, @version_date_setting_version, @version_date_setting_remind_at FROM date_settings WHERE entity_type = 'project_version' AND entity_id = %d AND field_key = 'release_date' AND @version_date_permission_ok = 1 AND @version_date_entity_exists = 1 FOR UPDATE", versionID),
		"SET @version_date_setting_exists = IF(@version_date_setting_id IS NULL, 0, 1)",
		"SET @version_date_expected_version = "+strconv.FormatInt(setting.Version, 10),
		"SET @version_date_version_ok = ((@version_date_setting_exists = 0 AND @version_date_expected_version = 0) OR (@version_date_setting_exists = 1 AND @version_date_setting_version = @version_date_expected_version))",
		"SET @version_date_mutation_ok = (@version_date_permission_ok = 1 AND @version_date_entity_exists = 1 AND @version_date_version_ok = 1)",
		fmt.Sprintf("INSERT INTO date_settings (entity_type, entity_id, field_key, start_at, end_at, remind_at, set_by, timezone, version) SELECT 'project_version', %d, 'release_date', %s, %s, %s, %d, %s, 1 WHERE @version_date_mutation_ok = 1 AND @version_date_setting_exists = 0", versionID, mysqlDateTime(setting.StartAt), mysqlDateTime(setting.EndAt), mysqlDateTime(setting.RemindAt), actor.ID, sqlString(domain.ChinaTimezone)),
		fmt.Sprintf("UPDATE date_settings SET start_at = %s, end_at = %s, remind_at = %s, reminder_attempt_count = IF(@version_date_setting_remind_at <=> %s, reminder_attempt_count, 0), reminder_processed_at = IF(@version_date_setting_remind_at <=> %s, reminder_processed_at, NULL), set_by = %d, timezone = %s, version = version + 1 WHERE @version_date_mutation_ok = 1 AND @version_date_setting_exists = 1 AND id = @version_date_setting_id AND version = @version_date_expected_version", mysqlDateTime(setting.StartAt), mysqlDateTime(setting.EndAt), mysqlDateTime(setting.RemindAt), mysqlDateTime(setting.RemindAt), mysqlDateTime(setting.RemindAt), actor.ID, sqlString(domain.ChinaTimezone)),
		fmt.Sprintf("DELETE FROM date_reminder_deliveries WHERE date_setting_id = @version_date_setting_id AND NOT (@version_date_setting_remind_at <=> %s) AND @version_date_mutation_ok = 1", mysqlDateTime(setting.RemindAt)),
		updateVersionSQL+" WHERE id = "+strconv.FormatInt(versionID, 10)+" AND project_id = "+strconv.FormatInt(projectID, 10)+" AND deleted_at IS NULL AND @version_date_mutation_ok = 1",
		versionDateResultSQL(strconv.FormatInt(versionID, 10), "@version_date_entity_exists", "@version_date_version_ok", "@version_date_permission_ok"),
		"COMMIT",
	)
	return strings.Join(parts, ";\n") + ";"
}

func versionDateManagePermissionSQL(projectID int64, actor domain.User, entityExistsSQL string) []string {
	if domain.IsCompanyAdmin(actor.CompanyRole) {
		return []string{"SET @version_date_permission_ok = (" + entityExistsSQL + ")"}
	}
	return []string{
		"SET @version_date_member_role = NULL",
		fmt.Sprintf("SELECT role INTO @version_date_member_role FROM project_members WHERE project_id = %d AND user_id = %d FOR UPDATE", projectID, actor.ID),
		"SET @version_date_permission_ok = (" + entityExistsSQL + " AND @version_date_member_role = " + sqlString(domain.ProjectRoleOwner) + ")",
	}
}

func guardVersionInsertSQL(insertVersionSQL string) string {
	sql := strings.TrimSpace(strings.TrimSuffix(insertVersionSQL, ";"))
	marker := " VALUES ("
	index := strings.Index(sql, marker)
	if index < 0 || !strings.HasSuffix(sql, ")") {
		return sql + " WHERE @version_date_permission_ok = 1"
	}
	return sql[:index] + " SELECT " + sql[index+len(marker):len(sql)-1] + " WHERE @version_date_permission_ok = 1"
}

func versionDateResultSQL(versionIDSQL, entityExistsSQL, versionOKSQL, permissionOKSQL string) string {
	projection := "pv.id, pv.project_id, pv.name, pv.description, pv.status, pv.release_date, pv.created_by, pv.created_at, pv.updated_at"
	return fmt.Sprintf(
		"SELECT %s, %s AS entity_exists, %s AS version_ok, %s AS permission_ok FROM project_versions pv WHERE pv.id = %s AND %s = 1 AND %s = 1 AND %s = 1 UNION ALL SELECT NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, %s, %s, %s WHERE NOT (%s = 1 AND %s = 1 AND %s = 1)",
		projection, entityExistsSQL, versionOKSQL, permissionOKSQL, versionIDSQL, entityExistsSQL, versionOKSQL, permissionOKSQL,
		entityExistsSQL, versionOKSQL, permissionOKSQL, entityExistsSQL, versionOKSQL, permissionOKSQL,
	)
}

func mysqlDateTime(value string) string {
	if strings.TrimSpace(value) == "" {
		return "NULL"
	}
	parsed, err := time.Parse(time.RFC3339, value)
	if err != nil {
		return "NULL"
	}
	location, err := domain.ChinaLocation()
	if err != nil {
		return "NULL"
	}
	return sqlString(parsed.In(location).Format("2006-01-02 15:04:05"))
}

func mysqlTime(value time.Time) string {
	location, _ := domain.ChinaLocation()
	return sqlString(value.In(location).Format("2006-01-02 15:04:05"))
}

func buildResolveDateReminderRecipientsSQL(setting domain.DateSetting) (string, error) {
	if setting.ID <= 0 || setting.EntityID <= 0 {
		return "", domain.ErrInvalidDateSetting
	}
	parts := []string{"START TRANSACTION", "SET @reminder_setting_id = NULL", fmt.Sprintf("SELECT id INTO @reminder_setting_id FROM date_settings WHERE id = %d FOR UPDATE", setting.ID)}
	candidates := ""
	switch setting.EntityType {
	case "bug":
		parts = append(parts, bugDateReminderLockSQL(setting.EntityID)...)
		candidates = fmt.Sprintf("SELECT assignee_id AS user_id FROM bugs WHERE id = %d AND deleted_at IS NULL AND status NOT IN ('verified','closed','rejected') AND assignee_id > 0 UNION SELECT set_by FROM date_settings WHERE id = %d AND EXISTS (SELECT 1 FROM bugs WHERE id = %d AND deleted_at IS NULL AND status NOT IN ('verified','closed','rejected') AND assignee_id = 0)", setting.EntityID, setting.ID, setting.EntityID)
	case "task":
		parts = append(parts,
			fmt.Sprintf("SELECT project_id, assignee_id, status INTO @reminder_project_id, @reminder_entity_user_id, @reminder_entity_status FROM tasks WHERE id = %d AND deleted_at IS NULL FOR UPDATE", setting.EntityID),
			"SELECT GROUP_CONCAT(id ORDER BY id) INTO @reminder_member_locks FROM project_members WHERE project_id = @reminder_project_id FOR UPDATE",
			fmt.Sprintf("SELECT GROUP_CONCAT(user_id ORDER BY user_id) INTO @reminder_follower_locks FROM task_followers WHERE task_id = %d FOR UPDATE", setting.EntityID))
		candidates = fmt.Sprintf("SELECT assignee_id AS user_id FROM tasks WHERE id = %d AND assignee_id > 0 UNION SELECT user_id FROM task_followers WHERE task_id = %d UNION SELECT set_by FROM date_settings WHERE id = %d AND NOT EXISTS (SELECT 1 FROM tasks WHERE id = %d AND assignee_id > 0 UNION SELECT 1 FROM task_followers WHERE task_id = %d)", setting.EntityID, setting.EntityID, setting.ID, setting.EntityID, setting.EntityID)
	case "project_version":
		parts = append(parts,
			fmt.Sprintf("SELECT project_id, created_by INTO @reminder_project_id, @reminder_entity_user_id FROM project_versions WHERE id = %d AND deleted_at IS NULL FOR UPDATE", setting.EntityID),
			"SELECT GROUP_CONCAT(id ORDER BY id) INTO @reminder_member_locks FROM project_members WHERE project_id = @reminder_project_id FOR UPDATE")
		candidates = fmt.Sprintf("SELECT created_by AS user_id FROM project_versions WHERE id = %d UNION SELECT u.id FROM users u WHERE u.company_role IN ('admin', 'super_admin')", setting.EntityID)
	case "worklog":
		parts = append(parts,
			fmt.Sprintf("SELECT project_id, user_id INTO @reminder_project_id, @reminder_entity_user_id FROM task_work_logs WHERE id = %d FOR UPDATE", setting.EntityID),
			"SELECT GROUP_CONCAT(id ORDER BY id) INTO @reminder_member_locks FROM project_members WHERE project_id = @reminder_project_id FOR UPDATE")
		candidates = fmt.Sprintf("SELECT user_id FROM task_work_logs WHERE id = %d UNION SELECT u.id FROM users u WHERE u.company_role IN ('admin', 'super_admin')", setting.EntityID)
	default:
		return "", domain.ErrInvalidDateSetting
	}
	parts = append(parts, "SELECT id, username, display_name, email, COALESCE(avatar_url, '') AS avatar_url, status, company_role FROM users WHERE id IN ("+candidates+") AND status = 'active' AND deleted_at IS NULL AND (company_role IN ('admin', 'super_admin') OR EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = @reminder_project_id AND pm.user_id = users.id)) FOR UPDATE", "COMMIT")
	return strings.Join(parts, ";\n") + ";", nil
}

func buildEnsureDateReminderDeliveriesSQL(setting domain.DateSetting, receiverIDs []int64) (string, error) {
	if setting.ID <= 0 || strings.TrimSpace(setting.RemindAt) == "" {
		return "", domain.ErrInvalidDateSetting
	}
	ids := uniquePositiveIDs(receiverIDs)
	if len(ids) == 0 {
		return strings.Join([]string{"START TRANSACTION", fmt.Sprintf("SELECT id FROM date_settings WHERE id = %d AND remind_at = %s FOR UPDATE", setting.ID, mysqlDateTime(setting.RemindAt)), fmt.Sprintf("UPDATE date_settings SET reminder_processed_at = UTC_TIMESTAMP() WHERE id = %d AND remind_at = %s", setting.ID, mysqlDateTime(setting.RemindAt)), "COMMIT"}, ";\n") + ";", nil
	}
	texts := make([]string, len(ids))
	for i, id := range ids {
		texts[i] = strconv.FormatInt(id, 10)
	}
	idList := strings.Join(texts, ",")
	parts := []string{
		"START TRANSACTION",
		fmt.Sprintf("SELECT id, entity_type, entity_id, set_by INTO @reminder_setting_id, @reminder_entity_type, @reminder_entity_id, @reminder_set_by FROM date_settings WHERE id = %d AND remind_at IS NOT NULL FOR UPDATE", setting.ID),
	}
	relationship := "FALSE"
	switch setting.EntityType {
	case "bug":
		parts = append(parts, bugDateReminderLockSQL(setting.EntityID)...)
		relationship = bugDateReminderRelationshipSQL(setting.EntityID)
	case "task":
		parts = append(parts,
			fmt.Sprintf("SELECT project_id, assignee_id, status INTO @reminder_project_id, @reminder_entity_user_id, @reminder_entity_status FROM tasks WHERE id = %d AND deleted_at IS NULL FOR UPDATE", setting.EntityID),
			"SELECT GROUP_CONCAT(id ORDER BY id) INTO @reminder_member_locks FROM project_members WHERE project_id = @reminder_project_id FOR UPDATE",
			fmt.Sprintf("SELECT GROUP_CONCAT(user_id ORDER BY user_id) INTO @reminder_follower_locks FROM task_followers WHERE task_id = %d FOR UPDATE", setting.EntityID))
		relationship = fmt.Sprintf("EXISTS (SELECT 1 FROM tasks t WHERE t.id = %d AND t.deleted_at IS NULL AND t.status NOT IN ('done','closed','cancelled') AND ((t.assignee_id = u.id) OR EXISTS (SELECT 1 FROM task_followers tf WHERE tf.task_id = t.id AND tf.user_id = u.id) OR (t.assignee_id = 0 AND NOT EXISTS (SELECT 1 FROM task_followers empty_tf WHERE empty_tf.task_id = t.id) AND ds.set_by = u.id)))", setting.EntityID)
	case "project_version":
		parts = append(parts,
			fmt.Sprintf("SELECT project_id, created_by INTO @reminder_project_id, @reminder_entity_user_id FROM project_versions WHERE id = %d AND deleted_at IS NULL FOR UPDATE", setting.EntityID),
			"SELECT GROUP_CONCAT(id ORDER BY id) INTO @reminder_member_locks FROM project_members WHERE project_id = @reminder_project_id FOR UPDATE")
		relationship = fmt.Sprintf("EXISTS (SELECT 1 FROM project_versions pv WHERE pv.id = %d AND pv.deleted_at IS NULL AND (pv.created_by = u.id OR u.company_role IN ('admin', 'super_admin') OR EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = pv.project_id AND pm.user_id = u.id AND pm.role = 'owner')))", setting.EntityID)
	case "worklog":
		parts = append(parts,
			fmt.Sprintf("SELECT project_id, user_id INTO @reminder_project_id, @reminder_entity_user_id FROM task_work_logs WHERE id = %d FOR UPDATE", setting.EntityID),
			"SELECT GROUP_CONCAT(id ORDER BY id) INTO @reminder_member_locks FROM project_members WHERE project_id = @reminder_project_id FOR UPDATE")
		relationship = fmt.Sprintf("EXISTS (SELECT 1 FROM task_work_logs twl WHERE twl.id = %d AND (twl.user_id = u.id OR u.company_role IN ('admin', 'super_admin') OR EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = twl.project_id AND pm.user_id = u.id AND pm.role = 'owner')))", setting.EntityID)
	default:
		return "", domain.ErrInvalidDateSetting
	}
	parts = append(parts,
		"SELECT GROUP_CONCAT(id ORDER BY id) INTO @reminder_receiver_locks FROM users WHERE id IN ("+idList+") AND status = 'active' AND deleted_at IS NULL FOR UPDATE",
		fmt.Sprintf("INSERT IGNORE INTO date_reminder_deliveries (date_setting_id, receiver_id, due_at, status) SELECT ds.id, u.id, ds.remind_at, 'pending' FROM date_settings ds JOIN users u ON u.id IN (%s) AND u.status = 'active' AND u.deleted_at IS NULL WHERE ds.id = %d AND ds.entity_type = %s AND ds.entity_id = %d AND ds.remind_at IS NOT NULL AND (u.company_role IN ('admin', 'super_admin') OR EXISTS (SELECT 1 FROM project_members access_pm WHERE access_pm.project_id = @reminder_project_id AND access_pm.user_id = u.id)) AND %s", idList, setting.ID, sqlString(setting.EntityType), setting.EntityID, relationship),
		fmt.Sprintf("UPDATE date_settings SET reminder_processed_at = UTC_TIMESTAMP() WHERE id = %d AND remind_at = %s", setting.ID, mysqlDateTime(setting.RemindAt)),
		"COMMIT",
	)
	return strings.Join(parts, ";\n") + ";", nil
}

func buildMaterializeDateReminderSQL(setting domain.DateSetting) (string, error) {
	if setting.ID <= 0 || strings.TrimSpace(setting.RemindAt) == "" {
		return "", domain.ErrInvalidDateSetting
	}
	parts := []string{"START TRANSACTION", fmt.Sprintf("SELECT id, entity_type, entity_id, set_by INTO @reminder_setting_id, @reminder_entity_type, @reminder_entity_id, @reminder_set_by FROM date_settings WHERE id = %d AND remind_at = %s AND reminder_processed_at IS NULL FOR UPDATE", setting.ID, mysqlDateTime(setting.RemindAt))}
	relationship := "FALSE"
	switch setting.EntityType {
	case "bug":
		parts = append(parts, bugDateReminderLockSQL(setting.EntityID)...)
		relationship = bugDateReminderRelationshipSQL(setting.EntityID)
	case "task":
		parts = append(parts, fmt.Sprintf("SELECT project_id, assignee_id, status INTO @reminder_project_id, @reminder_entity_user_id, @reminder_entity_status FROM tasks WHERE id = %d AND deleted_at IS NULL FOR UPDATE", setting.EntityID), "SELECT GROUP_CONCAT(id ORDER BY id) INTO @reminder_member_locks FROM project_members WHERE project_id = @reminder_project_id FOR UPDATE", fmt.Sprintf("SELECT GROUP_CONCAT(user_id ORDER BY user_id) INTO @reminder_follower_locks FROM task_followers WHERE task_id = %d FOR UPDATE", setting.EntityID))
		relationship = fmt.Sprintf("EXISTS (SELECT 1 FROM tasks t WHERE t.id = %d AND t.deleted_at IS NULL AND t.status NOT IN ('done','closed','cancelled') AND (t.assignee_id = u.id OR EXISTS (SELECT 1 FROM task_followers tf WHERE tf.task_id = t.id AND tf.user_id = u.id) OR (t.assignee_id = 0 AND NOT EXISTS (SELECT 1 FROM task_followers empty_tf WHERE empty_tf.task_id = t.id) AND ds.set_by = u.id)))", setting.EntityID)
	case "project_version":
		parts = append(parts, fmt.Sprintf("SELECT project_id, created_by INTO @reminder_project_id, @reminder_entity_user_id FROM project_versions WHERE id = %d AND deleted_at IS NULL FOR UPDATE", setting.EntityID), "SELECT GROUP_CONCAT(id ORDER BY id) INTO @reminder_member_locks FROM project_members WHERE project_id = @reminder_project_id FOR UPDATE")
		relationship = fmt.Sprintf("EXISTS (SELECT 1 FROM project_versions pv WHERE pv.id = %d AND pv.deleted_at IS NULL AND (pv.created_by = u.id OR u.company_role IN ('admin', 'super_admin') OR EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = pv.project_id AND pm.user_id = u.id AND pm.role = 'owner')))", setting.EntityID)
	case "worklog":
		parts = append(parts, fmt.Sprintf("SELECT project_id, user_id INTO @reminder_project_id, @reminder_entity_user_id FROM task_work_logs WHERE id = %d FOR UPDATE", setting.EntityID), "SELECT GROUP_CONCAT(id ORDER BY id) INTO @reminder_member_locks FROM project_members WHERE project_id = @reminder_project_id FOR UPDATE")
		relationship = fmt.Sprintf("EXISTS (SELECT 1 FROM task_work_logs twl WHERE twl.id = %d AND (twl.user_id = u.id OR u.company_role IN ('admin', 'super_admin') OR EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = twl.project_id AND pm.user_id = u.id AND pm.role = 'owner')))", setting.EntityID)
	default:
		return "", domain.ErrInvalidDateSetting
	}
	parts = append(parts, "SELECT GROUP_CONCAT(id ORDER BY id) INTO @reminder_receiver_locks FROM users WHERE status = 'active' AND deleted_at IS NULL FOR UPDATE", fmt.Sprintf("INSERT IGNORE INTO date_reminder_deliveries (date_setting_id, receiver_id, due_at, status) SELECT ds.id, u.id, ds.remind_at, 'pending' FROM date_settings ds JOIN users u ON u.status = 'active' AND u.deleted_at IS NULL WHERE ds.id = %d AND ds.remind_at = %s AND (u.company_role IN ('admin', 'super_admin') OR EXISTS (SELECT 1 FROM project_members access_pm WHERE access_pm.project_id = @reminder_project_id AND access_pm.user_id = u.id)) AND %s", setting.ID, mysqlDateTime(setting.RemindAt), relationship), fmt.Sprintf("UPDATE date_settings SET reminder_processed_at = %s WHERE id = %d AND remind_at = %s", mysqlTime(time.Now()), setting.ID, mysqlDateTime(setting.RemindAt)), "COMMIT")
	return strings.Join(parts, ";\n") + ";", nil
}

func buildCancelDateRemindersForEntitySQL(entityType string, entityID int64) string {
	return strings.Join([]string{"START TRANSACTION", fmt.Sprintf("SELECT GROUP_CONCAT(id ORDER BY id) INTO @reminder_setting_locks FROM date_settings WHERE entity_type = %s AND entity_id = %d FOR UPDATE", sqlString(entityType), entityID), fmt.Sprintf("SELECT GROUP_CONCAT(drd.id ORDER BY drd.id) INTO @reminder_delivery_locks FROM date_reminder_deliveries drd JOIN date_settings ds ON ds.id = drd.date_setting_id WHERE ds.entity_type = %s AND ds.entity_id = %d AND drd.status <> 'displayed' FOR UPDATE", sqlString(entityType), entityID), fmt.Sprintf("DELETE drd FROM date_reminder_deliveries drd JOIN date_settings ds ON ds.id = drd.date_setting_id WHERE ds.entity_type = %s AND ds.entity_id = %d AND drd.status <> 'displayed'", sqlString(entityType), entityID), "COMMIT"}, ";\n") + ";"
}

func reminderCancelStatements(entityType string, entityID int64) []string {
	return []string{fmt.Sprintf("SELECT GROUP_CONCAT(ds.id ORDER BY ds.id) INTO @reminder_setting_locks FROM date_settings ds WHERE ds.entity_type = %s AND ds.entity_id = %d FOR UPDATE", sqlString(entityType), entityID), fmt.Sprintf("SELECT GROUP_CONCAT(drd.id ORDER BY drd.id) INTO @reminder_delivery_locks FROM date_reminder_deliveries drd JOIN date_settings ds ON ds.id = drd.date_setting_id WHERE ds.entity_type = %s AND ds.entity_id = %d AND drd.status <> 'displayed' FOR UPDATE", sqlString(entityType), entityID), fmt.Sprintf("DELETE drd FROM date_reminder_deliveries drd JOIN date_settings ds ON ds.id = drd.date_setting_id WHERE ds.entity_type = %s AND ds.entity_id = %d AND drd.status <> 'displayed'", sqlString(entityType), entityID)}
}

func softDeleteTaskWithRemindersSQL(taskID, actorID int64) string {
	parts := []string{
		"START TRANSACTION",
		"SET @task_delete_lock = NULL, @delete_task_project_id = NULL, @delete_task_assignee_id = NULL, @delete_task_title = NULL, @delete_task_member_role = NULL",
		fmt.Sprintf("SELECT id, project_id, assignee_id, title INTO @task_delete_lock, @delete_task_project_id, @delete_task_assignee_id, @delete_task_title FROM tasks WHERE id = %d AND deleted_at IS NULL FOR UPDATE", taskID),
		fmt.Sprintf("SELECT role INTO @delete_task_member_role FROM project_members WHERE project_id = @delete_task_project_id AND user_id = %d FOR UPDATE", actorID),
	}
	parts = append(parts, lockedDeleteGrantsSQL(actorID, "@delete_task_project_id", "@delete_task_member_role", "task:update")...)
	parts = append(parts,
		fmt.Sprintf("SET @delete_task_permission_ok = IF(@task_delete_lock IS NOT NULL AND @delete_grant_ok AND (@delete_company_role IN ('admin','super_admin') OR @delete_task_member_role = 'owner' OR @delete_task_assignee_id = %d), 1, 0)", actorID),
		fmt.Sprintf("UPDATE tasks SET deleted_at = NOW(), updated_by = %d, updated_at = NOW() WHERE id = @task_delete_lock AND @delete_task_permission_ok = 1 AND deleted_at IS NULL", actorID),
		"SET @task_affected = ROW_COUNT()",
	)
	parts = append(parts, guardedTaskReminderCancellationSQL(taskID, "@task_affected")...)
	parts = append(parts,
		fmt.Sprintf("INSERT INTO activity_logs (project_id, actor_id, target_type, target_id, action, old_value, new_value) SELECT @delete_task_project_id, %d, 'task', @task_delete_lock, 'deleted', @delete_task_title, '' WHERE @task_affected = 1", actorID),
		"SELECT @task_affected AS affected, (@task_delete_lock IS NOT NULL) AS entity_exists, @delete_task_permission_ok AS permission_ok",
		"COMMIT",
	)
	return strings.Join(parts, ";\n") + ";"
}

func guardedTaskReminderCancellationSQL(taskID int64, affected string) []string {
	parts := reminderCancelStatements("task", taskID)
	for i, statement := range parts {
		base, locked := strings.CutSuffix(statement, " FOR UPDATE")
		parts[i] = base + " AND " + affected + " = 1"
		if locked {
			parts[i] += " FOR UPDATE"
		}
	}
	return parts
}

func updateTaskStatusWithRemindersSQL(taskID int64, status string, actorID int64) string {
	parts := []string{"START TRANSACTION", fmt.Sprintf("SELECT id FROM tasks WHERE id = %d AND deleted_at IS NULL FOR UPDATE", taskID), fmt.Sprintf("UPDATE tasks SET status = %s, updated_by = %d WHERE id = %d", sqlString(status), actorID, taskID)}
	if dateReminderTaskComplete(domain.Task{Status: status}) {
		parts = append(parts, reminderCancelStatements("task", taskID)...)
	}
	parts = append(parts, "COMMIT")
	return strings.Join(parts, ";\n") + ";"
}

func updateTaskStatusWithRemindersGuardSQL(taskID int64, status string, actorID int64, guard string) string {
	parts := []string{
		"START TRANSACTION", desktopSnapshotSQL(taskID),
		fmt.Sprintf("UPDATE tasks SET status = %s, updated_by = %d WHERE id = %d AND deleted_at IS NULL AND %s", sqlString(status), actorID, taskID, guard),
		"SET @task_status_affected = ROW_COUNT()", desktopEventsSQL(taskID),
	}
	if dateReminderTaskComplete(domain.Task{Status: status}) {
		parts = append(parts, guardedTaskReminderCancellationSQL(taskID, "@task_status_affected")...)
	}
	parts = append(parts, "SELECT @task_status_affected AS affected,@desktop_previous_status AS old_status", "COMMIT")
	return strings.Join(parts, ";\n") + ";"
}

func buildDueDateSettingsSQL(now time.Time, limit int) (string, error) {
	if now.IsZero() || limit <= 0 {
		return "", domain.ErrInvalidDateSetting
	}
	eligible := "((entity_type = 'bug' AND EXISTS (SELECT 1 FROM bugs b WHERE b.id = ds.entity_id AND b.deleted_at IS NULL AND b.status NOT IN ('verified','closed','rejected'))) OR (entity_type = 'task' AND EXISTS (SELECT 1 FROM tasks t WHERE t.id = ds.entity_id AND t.deleted_at IS NULL AND t.status NOT IN ('done','closed','cancelled'))) OR (entity_type = 'project_version' AND EXISTS (SELECT 1 FROM project_versions pv WHERE pv.id = ds.entity_id AND pv.deleted_at IS NULL)) OR (entity_type = 'worklog' AND EXISTS (SELECT 1 FROM task_work_logs twl WHERE twl.id = ds.entity_id)))"
	return strings.Join([]string{"START TRANSACTION", "DROP TEMPORARY TABLE IF EXISTS due_date_setting_ids", "CREATE TEMPORARY TABLE due_date_setting_ids (id BIGINT PRIMARY KEY)", fmt.Sprintf("INSERT INTO due_date_setting_ids SELECT ds.id FROM date_settings ds WHERE ds.remind_at IS NOT NULL AND ds.remind_at <= %s AND ds.reminder_processed_at IS NULL AND %s ORDER BY ds.reminder_attempt_count, ds.remind_at, ds.id LIMIT %d FOR UPDATE", mysqlTime(now), eligible, limit), "UPDATE date_settings ds JOIN due_date_setting_ids picked ON picked.id = ds.id SET ds.reminder_attempt_count = ds.reminder_attempt_count + 1", fmt.Sprintf("SELECT ds.%s FROM date_settings ds JOIN due_date_setting_ids picked ON picked.id = ds.id ORDER BY ds.reminder_attempt_count, ds.remind_at, ds.id", strings.ReplaceAll(dateSettingSelectColumns, ", ", ", ds.")), "COMMIT"}, ";\n") + ";", nil
}

func buildClaimDateReminderDeliveriesSQL(receiverID int64, limit int, token string, now time.Time, ttl time.Duration) (string, error) {
	if receiverID <= 0 || limit <= 0 || strings.TrimSpace(token) == "" || now.IsZero() || ttl <= 0 {
		return "", domain.ErrInvalidDateReminderTransition
	}
	eligible := fmt.Sprintf("((ds.entity_type = 'task' AND EXISTS (SELECT 1 FROM tasks t LEFT JOIN task_followers tf ON tf.task_id = t.id AND tf.user_id = %d LEFT JOIN project_members pm ON pm.project_id = t.project_id AND pm.user_id = %d JOIN users receiver ON receiver.id = %d AND receiver.status = 'active' AND receiver.deleted_at IS NULL WHERE t.id = ds.entity_id AND t.deleted_at IS NULL AND t.status NOT IN ('done','closed','cancelled') AND (receiver.company_role IN ('admin', 'super_admin') OR pm.user_id IS NOT NULL) AND (t.assignee_id = %d OR tf.user_id = %d OR (t.assignee_id = 0 AND NOT EXISTS (SELECT 1 FROM task_followers empty_tf WHERE empty_tf.task_id = t.id) AND ds.set_by = %d)))) OR (ds.entity_type = 'project_version' AND EXISTS (SELECT 1 FROM project_versions pv JOIN users receiver ON receiver.id = %d AND receiver.status = 'active' AND receiver.deleted_at IS NULL LEFT JOIN project_members pm ON pm.project_id = pv.project_id AND pm.user_id = %d WHERE pv.id = ds.entity_id AND pv.deleted_at IS NULL AND (receiver.company_role IN ('admin', 'super_admin') OR pm.user_id IS NOT NULL) AND (pv.created_by = %d OR receiver.company_role IN ('admin', 'super_admin') OR pm.role = 'owner'))) OR (ds.entity_type = 'worklog' AND EXISTS (SELECT 1 FROM task_work_logs twl JOIN users receiver ON receiver.id = %d AND receiver.status = 'active' AND receiver.deleted_at IS NULL LEFT JOIN project_members pm ON pm.project_id = twl.project_id AND pm.user_id = %d WHERE twl.id = ds.entity_id AND (receiver.company_role IN ('admin', 'super_admin') OR pm.user_id IS NOT NULL) AND (twl.user_id = %d OR receiver.company_role IN ('admin', 'super_admin') OR pm.role = 'owner'))))", receiverID, receiverID, receiverID, receiverID, receiverID, receiverID, receiverID, receiverID, receiverID, receiverID, receiverID, receiverID)
	eligible = "(" + eligible + fmt.Sprintf(" OR (ds.entity_type = 'bug' AND EXISTS (SELECT 1 FROM bugs b JOIN users receiver ON receiver.id = %d AND receiver.status = 'active' AND receiver.deleted_at IS NULL LEFT JOIN project_members pm ON pm.project_id = b.project_id AND pm.user_id = receiver.id WHERE b.id = ds.entity_id AND b.deleted_at IS NULL AND b.status NOT IN ('verified','closed','rejected') AND (receiver.company_role IN ('admin', 'super_admin') OR pm.user_id IS NOT NULL) AND (b.assignee_id = receiver.id OR (b.assignee_id = 0 AND ds.set_by = receiver.id)))))", receiverID)
	projection := "drd." + strings.ReplaceAll(dateReminderDeliverySelectColumns, ", ", ", drd.") + ", ds.entity_type, ds.entity_id, ds.field_key, ds.start_at, ds.end_at, ds.remind_at, CASE WHEN ds.entity_type = 'bug' THEN (SELECT project_id FROM bugs WHERE id = ds.entity_id) WHEN ds.entity_type = 'task' THEN (SELECT project_id FROM tasks WHERE id = ds.entity_id) WHEN ds.entity_type = 'project_version' THEN (SELECT project_id FROM project_versions WHERE id = ds.entity_id) WHEN ds.entity_type = 'worklog' THEN (SELECT project_id FROM task_work_logs WHERE id = ds.entity_id) ELSE 0 END AS project_id, CASE WHEN ds.entity_type = 'bug' THEN (SELECT title FROM bugs WHERE id = ds.entity_id) WHEN ds.entity_type = 'task' THEN (SELECT title FROM tasks WHERE id = ds.entity_id) WHEN ds.entity_type = 'project_version' THEN (SELECT name FROM project_versions WHERE id = ds.entity_id) WHEN ds.entity_type = 'worklog' THEN (SELECT t.title FROM task_work_logs twl JOIN tasks t ON t.id = twl.task_id WHERE twl.id = ds.entity_id) ELSE '' END AS title"
	return strings.Join([]string{"START TRANSACTION", "DROP TEMPORARY TABLE IF EXISTS claim_date_reminder_ids", "CREATE TEMPORARY TABLE claim_date_reminder_ids (id BIGINT PRIMARY KEY)", fmt.Sprintf("INSERT INTO claim_date_reminder_ids SELECT drd.id FROM date_reminder_deliveries drd JOIN date_settings ds ON ds.id = drd.date_setting_id WHERE drd.receiver_id = %d AND drd.due_at <= %s AND (drd.status = 'pending' OR (drd.status = 'claimed' AND drd.claim_expires_at <= %s)) AND %s ORDER BY drd.due_at, drd.id LIMIT %d FOR UPDATE", receiverID, mysqlTime(now), mysqlTime(now), eligible, limit), fmt.Sprintf("UPDATE date_reminder_deliveries drd JOIN claim_date_reminder_ids picked ON picked.id = drd.id SET drd.status = 'claimed', drd.claim_token = %s, drd.claimed_at = %s, drd.claim_expires_at = %s, drd.displayed_at = NULL, drd.cleanup_at = NULL WHERE drd.receiver_id = %d AND (drd.status = 'pending' OR (drd.status = 'claimed' AND drd.claim_expires_at <= %s))", sqlString(token), mysqlTime(now), mysqlTime(now.Add(ttl)), receiverID, mysqlTime(now)), fmt.Sprintf("SELECT %s FROM date_reminder_deliveries drd JOIN date_settings ds ON ds.id = drd.date_setting_id WHERE drd.receiver_id = %d AND drd.claim_token = %s AND drd.claimed_at = %s ORDER BY drd.due_at, drd.id", projection, receiverID, sqlString(token), mysqlTime(now)), "COMMIT"}, ";\n") + ";", nil
}

func buildAcknowledgeDateReminderDeliverySQL(receiverID, deliveryID int64, token string, now time.Time, cleanupAfter time.Duration) (string, error) {
	if receiverID <= 0 || deliveryID <= 0 || strings.TrimSpace(token) == "" || now.IsZero() || cleanupAfter <= 0 {
		return "", domain.ErrInvalidDateReminderTransition
	}
	guard := fmt.Sprintf("id = %d AND receiver_id = %d AND status = 'claimed' AND claim_token = %s AND claim_expires_at >= %s", deliveryID, receiverID, sqlString(token), mysqlTime(now))
	return strings.Join([]string{"START TRANSACTION", fmt.Sprintf("SELECT id INTO @reminder_delivery_id FROM date_reminder_deliveries WHERE %s FOR UPDATE", guard), fmt.Sprintf("UPDATE date_reminder_deliveries SET status = 'displayed', displayed_at = %s, cleanup_at = %s WHERE %s", mysqlTime(now), mysqlTime(now.Add(cleanupAfter)), guard), fmt.Sprintf("SELECT %s FROM date_reminder_deliveries WHERE id = %d AND receiver_id = %d AND status = 'displayed' AND claim_token = %s AND displayed_at = %s", dateReminderDeliverySelectColumns, deliveryID, receiverID, sqlString(token), mysqlTime(now)), "COMMIT"}, ";\n") + ";", nil
}

func buildCleanupDateReminderDeliveriesSQL(now time.Time, limit int) (string, error) {
	if now.IsZero() || limit <= 0 {
		return "", domain.ErrInvalidDateReminderTransition
	}
	return strings.Join([]string{"START TRANSACTION", "DROP TEMPORARY TABLE IF EXISTS cleanup_date_reminder_ids", "CREATE TEMPORARY TABLE cleanup_date_reminder_ids (id BIGINT PRIMARY KEY)", fmt.Sprintf("INSERT INTO cleanup_date_reminder_ids SELECT id FROM date_reminder_deliveries WHERE status = 'displayed' AND cleanup_at <= %s ORDER BY cleanup_at, id LIMIT %d FOR UPDATE", mysqlTime(now), limit), "DELETE drd FROM date_reminder_deliveries drd JOIN cleanup_date_reminder_ids picked ON picked.id = drd.id", "SELECT ROW_COUNT() AS deleted_count", "COMMIT"}, ";\n") + ";", nil
}

func buildUpsertOfficialWorkCalendarSQL(days []domain.WorkCalendarDay) (string, error) {
	if len(days) == 0 {
		return "", domain.ErrInvalidWorkCalendarDay
	}
	seen := map[string]bool{}
	dates := make([]string, 0, len(days))
	values := make([]string, 0, len(days))
	for _, day := range days {
		if !domain.ValidateWorkCalendarDate(day.Date, day.Year) || !domain.ValidateWorkCalendarKind(day.Kind) || day.Source != domain.WorkCalendarSourceOfficial || seen[day.Date] {
			return "", domain.ErrInvalidWorkCalendarDay
		}
		seen[day.Date] = true
		dates = append(dates, sqlString(day.Date))
		values = append(values, fmt.Sprintf("(%s,%s,%s,%s,%d)", sqlString(day.Date), sqlString(day.Kind), sqlString(day.Source), sqlString(day.SourceRef), day.Year))
	}
	sort.Strings(dates)
	sort.Strings(values)
	dateList := strings.Join(dates, ",")
	return strings.Join([]string{"START TRANSACTION", fmt.Sprintf("SELECT date FROM china_work_calendar_days WHERE date IN (%s) ORDER BY date FOR UPDATE", dateList), fmt.Sprintf("INSERT INTO china_work_calendar_days (date, official_kind, official_source, official_source_ref, year) VALUES %s ON DUPLICATE KEY UPDATE official_kind = VALUES(official_kind), official_source = VALUES(official_source), official_source_ref = VALUES(official_source_ref), year = VALUES(year)", strings.Join(values, ",")), fmt.Sprintf("SELECT %s FROM china_work_calendar_days WHERE date IN (%s) ORDER BY date", workCalendarSelectColumns, dateList), "COMMIT"}, ";\n") + ";", nil
}

func buildSetWorkCalendarOverrideSQL(date, kind string, actor domain.User) string {
	parsed, _ := time.Parse("2006-01-02", date)
	return strings.Join([]string{"START TRANSACTION", fmt.Sprintf("SELECT company_role INTO @calendar_company_role FROM users WHERE id = %d AND status = 'active' AND deleted_at IS NULL FOR UPDATE", actor.ID), "SET @calendar_admin_ok = (@calendar_company_role IN ('admin', 'super_admin'))", fmt.Sprintf("SELECT date FROM china_work_calendar_days WHERE date = %s FOR UPDATE", sqlString(date)), fmt.Sprintf("INSERT INTO china_work_calendar_days (date, year, override_kind, override_by, override_at) SELECT %s, %d, %s, %d, %s WHERE @calendar_admin_ok = 1 ON DUPLICATE KEY UPDATE override_kind = VALUES(override_kind), override_by = VALUES(override_by), override_at = VALUES(override_at)", sqlString(date), parsed.Year(), sqlString(kind), actor.ID, mysqlTime(time.Now())), fmt.Sprintf("UPDATE china_work_calendar_days SET override_kind = %s, override_by = %d, override_at = %s WHERE date = %s AND @calendar_admin_ok = 1", sqlString(kind), actor.ID, mysqlTime(time.Now()), sqlString(date)), fmt.Sprintf("SELECT %s FROM china_work_calendar_days WHERE date = %s AND @calendar_admin_ok = 1", workCalendarSelectColumns, sqlString(date)), "COMMIT"}, ";\n") + ";"
}

func buildClearWorkCalendarOverrideSQL(date string, actor domain.User) string {
	return strings.Join([]string{"START TRANSACTION", fmt.Sprintf("SELECT company_role INTO @calendar_company_role FROM users WHERE id = %d AND status = 'active' AND deleted_at IS NULL FOR UPDATE", actor.ID), "SET @calendar_admin_ok = (@calendar_company_role IN ('admin', 'super_admin'))", fmt.Sprintf("SELECT date FROM china_work_calendar_days WHERE date = %s FOR UPDATE", sqlString(date)), fmt.Sprintf("UPDATE china_work_calendar_days SET override_kind = NULL, override_by = NULL, override_at = NULL WHERE date = %s AND @calendar_admin_ok = 1", sqlString(date)), fmt.Sprintf("SELECT %s FROM china_work_calendar_days WHERE date = %s AND @calendar_admin_ok = 1", workCalendarSelectColumns, sqlString(date)), fmt.Sprintf("DELETE FROM china_work_calendar_days WHERE date = %s AND official_kind IS NULL AND override_kind IS NULL AND @calendar_admin_ok = 1", sqlString(date)), "COMMIT"}, ";\n") + ";"
}

func buildDateSettingUpsertSQL(setting domain.DateSetting, expectedVersion int64, actor domain.User) (string, error) {
	if actor.ID <= 0 || setting.EntityID <= 0 || !validDateSettingKey(setting.EntityType, setting.FieldKey) {
		return "", domain.ErrInvalidDateSetting
	}
	startDate := mysqlDateSettingCalendarDate(setting.StartAt)
	endDate := mysqlDateSettingCalendarDate(setting.EndAt)
	if setting.EntityType == "worklog" && startDate != "" && endDate != "" && startDate != endDate {
		return "", domain.ErrDateRange
	}
	entityTypeSQL := sqlString(setting.EntityType)
	fieldKeySQL := sqlString(setting.FieldKey)
	entityIDSQL := strconv.FormatInt(setting.EntityID, 10)
	actorSQL := strconv.FormatInt(actor.ID, 10)

	entityLock := ""
	siblingLock := "SET @date_sibling_time = NULL"
	rangeSQL := "SET @date_range_ok = 1"
	legacySQL := ""
	switch setting.EntityType {
	case "task", "bug":
		entityLock = fmt.Sprintf("SELECT project_id, assignee_id, created_by, start_date, due_date INTO @date_project_id, @date_entity_user_id, @date_entity_creator_id, @date_task_start, @date_task_due FROM tasks WHERE id = %d AND deleted_at IS NULL FOR UPDATE", setting.EntityID)
		if fieldID, custom := taskCustomDateFieldID(setting.FieldKey); custom {
			value := sqlNullableString(endDate)
			if endDate == "" {
				legacySQL = fmt.Sprintf("UPDATE tasks SET custom_fields = JSON_REMOVE(COALESCE(custom_fields, JSON_OBJECT()), %s), updated_by = %d WHERE id = %d AND @date_mutation_ok = 1", mysqlJSONFieldPath(fieldID), actor.ID, setting.EntityID)
			} else {
				legacySQL = fmt.Sprintf("UPDATE tasks SET custom_fields = JSON_SET(COALESCE(custom_fields, JSON_OBJECT()), %s, %s), updated_by = %d WHERE id = %d AND @date_mutation_ok = 1", mysqlJSONFieldPath(fieldID), value, actor.ID, setting.EntityID)
			}
		} else if setting.FieldKey == "start_date" {
			value := sqlNullableString(startDate)
			siblingLock = fmt.Sprintf("SET @date_sibling_time = NULL;\nSELECT end_at INTO @date_sibling_time FROM date_settings WHERE entity_type = 'task' AND entity_id = %d AND field_key = 'due_date' FOR UPDATE", setting.EntityID)
			legacySQL = fmt.Sprintf("UPDATE tasks SET start_date = %s, updated_by = %d WHERE id = %d AND @date_mutation_ok = 1", value, actor.ID, setting.EntityID)
		} else {
			value := sqlNullableString(endDate)
			siblingLock = fmt.Sprintf("SET @date_sibling_time = NULL;\nSELECT start_at INTO @date_sibling_time FROM date_settings WHERE entity_type = 'task' AND entity_id = %d AND field_key = 'start_date' FOR UPDATE", setting.EntityID)
			legacySQL = fmt.Sprintf("UPDATE tasks SET due_date = %s, updated_by = %d WHERE id = %d AND @date_mutation_ok = 1", value, actor.ID, setting.EntityID)
		}
	case "project_version":
		entityLock = fmt.Sprintf("SELECT project_id INTO @date_project_id FROM project_versions WHERE id = %d AND deleted_at IS NULL FOR UPDATE", setting.EntityID)
		legacySQL = fmt.Sprintf("UPDATE project_versions SET release_date = %s WHERE id = %d AND @date_mutation_ok = 1", sqlNullableString(endDate), setting.EntityID)
	case "worklog":
		entityLock = fmt.Sprintf("SELECT project_id, user_id INTO @date_project_id, @date_entity_user_id FROM task_work_logs WHERE id = %d FOR UPDATE", setting.EntityID)
		workDate := startDate
		if workDate == "" {
			workDate = endDate
		}
		legacySQL = fmt.Sprintf("UPDATE task_work_logs SET work_date = COALESCE(%s, work_date) WHERE id = %d AND @date_mutation_ok = 1", sqlNullableString(workDate), setting.EntityID)
	}
	if setting.EntityType == "bug" {
		if setting.FieldKey == "closed_at" {
			siblingLock = "SET @date_sibling_time = NULL"
			rangeSQL = "SET @date_range_ok = 1"
			legacySQL = fmt.Sprintf("UPDATE bugs SET closed_at = %s, updated_by = %d WHERE id = %d AND @date_mutation_ok = 1", mysqlDateTime(setting.EndAt), actor.ID, setting.EntityID)
		}
		entityLock = strings.ReplaceAll(entityLock, "FROM tasks", "FROM bugs")
		legacySQL = strings.ReplaceAll(legacySQL, "UPDATE tasks", "UPDATE bugs")
		siblingLock = strings.ReplaceAll(siblingLock, "entity_type = 'task'", "entity_type = 'bug'")
	}
	permissionSQL := "SET @date_permission_ok = 1"
	if (setting.EntityType == "task" || setting.EntityType == "bug") && (setting.FieldKey == "start_date" || setting.FieldKey == "due_date") {
		permissionSQL = "SET @date_permission_ok = " + deadlineGrantSQL(actor.ID, "@date_project_id", "@date_entity_creator_id", "@date_entity_user_id")
	} else if !domain.IsCompanyAdmin(actor.CompanyRole) {
		permissionCheck := "@date_role = 'owner'"
		switch setting.EntityType {
		case "task", "bug":
			permissionCheck = fmt.Sprintf("((@date_entity_user_id = %d AND @date_role IS NOT NULL) OR @date_role = 'owner')", actor.ID)
		case "worklog":
			permissionCheck = fmt.Sprintf("(@date_entity_user_id = %d AND @date_role IS NOT NULL)", actor.ID)
		}
		permissionSQL = strings.Join([]string{
			"SET @date_role = NULL",
			fmt.Sprintf("SELECT role INTO @date_role FROM project_members WHERE project_id = @date_project_id AND user_id = %d FOR UPDATE", actor.ID),
			"SET @date_permission_ok = " + permissionCheck,
		}, ";\n")
	}
	definitionLock := "SET @date_definition_ok = 1"
	if fieldID, custom := taskCustomDateFieldID(setting.FieldKey); custom {
		definitionLock = strings.Join([]string{
			"SET @date_definition_id = NULL",
			fmt.Sprintf("SELECT id INTO @date_definition_id FROM task_custom_field_definitions WHERE project_id = @date_project_id AND field_id = %s AND field_type = 'date' AND deleted_at IS NULL FOR UPDATE", sqlString(fieldID)),
			"SET @date_definition_ok = IF(@date_definition_id IS NULL, 0, 1)",
		}, ";\n")
	}

	parts := []string{
		"START TRANSACTION",
		"SET @date_expected_version = " + strconv.FormatInt(expectedVersion, 10),
		"SET @date_project_id = NULL",
		entityLock,
		"SET @date_entity_exists = IF(@date_project_id IS NULL, 0, 1)",
		permissionSQL,
		definitionLock,
		"SET @date_setting_id = NULL",
		"SET @date_setting_version = NULL",
		"SET @date_setting_remind_at = NULL",
		fmt.Sprintf("SELECT id, version, remind_at INTO @date_setting_id, @date_setting_version, @date_setting_remind_at FROM date_settings WHERE entity_type = %s AND entity_id = %s AND field_key = %s FOR UPDATE", entityTypeSQL, entityIDSQL, fieldKeySQL),
		"SET @date_setting_exists = IF(@date_setting_id IS NULL, 0, 1)",
		"SET @date_version_ok = ((@date_setting_exists = 0 AND @date_expected_version = 0) OR (@date_setting_exists = 1 AND @date_setting_version = @date_expected_version))",
		siblingLock,
		rangeSQL,
		"SET @date_mutation_ok = (@date_entity_exists = 1 AND @date_permission_ok = 1 AND @date_definition_ok = 1 AND @date_version_ok = 1 AND @date_range_ok = 1)",
		fmt.Sprintf("INSERT INTO date_settings (entity_type, entity_id, field_key, start_at, end_at, remind_at, set_by, timezone, version) SELECT %s, %s, %s, %s, %s, %s, %s, %s, 1 WHERE @date_mutation_ok = 1 AND @date_setting_exists = 0", entityTypeSQL, entityIDSQL, fieldKeySQL, mysqlDateTime(setting.StartAt), mysqlDateTime(setting.EndAt), mysqlDateTime(setting.RemindAt), actorSQL, sqlString(domain.ChinaTimezone)),
		fmt.Sprintf("UPDATE date_settings SET start_at = %s, end_at = %s, remind_at = %s, reminder_attempt_count = IF(@date_setting_remind_at <=> %s, reminder_attempt_count, 0), reminder_processed_at = IF(@date_setting_remind_at <=> %s, reminder_processed_at, NULL), set_by = %s, timezone = %s, version = version + 1 WHERE @date_mutation_ok = 1 AND @date_setting_exists = 1 AND id = @date_setting_id AND version = @date_expected_version", mysqlDateTime(setting.StartAt), mysqlDateTime(setting.EndAt), mysqlDateTime(setting.RemindAt), mysqlDateTime(setting.RemindAt), mysqlDateTime(setting.RemindAt), actorSQL, sqlString(domain.ChinaTimezone)),
		fmt.Sprintf("DELETE FROM date_reminder_deliveries WHERE date_setting_id = @date_setting_id AND NOT (@date_setting_remind_at <=> %s) AND @date_mutation_ok = 1", mysqlDateTime(setting.RemindAt)),
		legacySQL,
		fmt.Sprintf("SELECT ds.%s, @date_version_ok AS version_ok, @date_range_ok AS range_ok, @date_permission_ok AS permission_ok, @date_definition_ok AS definition_ok FROM date_settings ds WHERE ds.entity_type = %s AND ds.entity_id = %s AND ds.field_key = %s AND @date_mutation_ok = 1 UNION ALL SELECT NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, @date_version_ok, @date_range_ok, @date_permission_ok, @date_definition_ok WHERE @date_mutation_ok = 0", strings.ReplaceAll(dateSettingSelectColumns, ", ", ", ds."), entityTypeSQL, entityIDSQL, fieldKeySQL),
		"COMMIT",
	}
	return strings.Join(parts, ";\n") + ";", nil
}

func dateSettingTimeText(value string) string {
	if strings.TrimSpace(value) == "" {
		return ""
	}
	location, err := domain.ChinaLocation()
	if err != nil {
		return ""
	}
	for _, layout := range []string{"2006-01-02", "2006-01-02 15:04:05", time.RFC3339} {
		parsed, parseErr := time.ParseInLocation(layout, value, location)
		if parseErr == nil {
			return parsed.In(location).Format(time.RFC3339)
		}
	}
	return ""
}

func dateSettingFromRow(row map[string]string) domain.DateSetting {
	location, _ := domain.ChinaLocation()
	parseAudit := func(value string) time.Time {
		if value == "" {
			return time.Time{}
		}
		parsed, err := time.ParseInLocation("2006-01-02 15:04:05", value, location)
		if err != nil {
			return parseTime(value)
		}
		return parsed
	}
	return domain.DateSetting{
		ID: toInt64(row["id"]), EntityType: row["entity_type"], EntityID: toInt64(row["entity_id"]), FieldKey: row["field_key"],
		StartAt: dateSettingTimeText(row["start_at"]), EndAt: dateSettingTimeText(row["end_at"]), RemindAt: dateSettingTimeText(row["remind_at"]),
		SetBy: toInt64(row["set_by"]), Timezone: row["timezone"], Version: toInt64(row["version"]),
		ReminderAttemptCount: int(toInt64(row["reminder_attempt_count"])), ReminderProcessedAt: parseTimePtr(row["reminder_processed_at"]),
		CreatedAt: parseAudit(row["created_at"]), UpdatedAt: parseAudit(row["updated_at"]),
	}
}

func dateReminderDeliveryFromRow(row map[string]string) domain.DateReminderDelivery {
	return domain.DateReminderDelivery{ID: toInt64(row["id"]), DateSettingID: toInt64(row["date_setting_id"]), ReceiverID: toInt64(row["receiver_id"]), DueAt: parseTime(row["due_at"]), Status: row["status"], ClaimToken: row["claim_token"], ClaimedAt: parseTimePtr(row["claimed_at"]), ClaimExpiresAt: parseTimePtr(row["claim_expires_at"]), DisplayedAt: parseTimePtr(row["displayed_at"]), CleanupAt: parseTimePtr(row["cleanup_at"]), CreatedAt: parseTime(row["created_at"]), UpdatedAt: parseTime(row["updated_at"]), ProjectID: toInt64(row["project_id"]), EntityType: row["entity_type"], EntityID: toInt64(row["entity_id"]), FieldKey: row["field_key"], Title: row["title"], StartAt: dateSettingTimeText(row["start_at"]), EndAt: dateSettingTimeText(row["end_at"]), RemindAt: dateSettingTimeText(row["remind_at"])}
}

func workCalendarDayFromRow(row map[string]string) domain.WorkCalendarDay {
	official, override := row["official_kind"], row["override_kind"]
	kind := official
	if override != "" {
		kind = override
	}
	return domain.WorkCalendarDay{Date: row["date"], Kind: kind, OfficialKind: official, OverrideKind: override, Source: row["official_source"], SourceRef: row["official_source_ref"], Year: toInt(row["year"]), AdminOverride: override != "", UpdatedBy: toInt64(row["override_by"]), UpdatedAt: parseTimePtr(row["override_at"])}
}

func userFromRow(row map[string]string) domain.User {
	return domain.User{
		ID:          toInt64(row["id"]),
		Username:    row["username"],
		DisplayName: row["display_name"],
		Email:       row["email"],
		AvatarURL:   row["avatar_url"],
		Status:      row["status"],
		CompanyRole: row["company_role"],
	}
}

func projectFromRow(row map[string]string) domain.Project {
	return domain.Project{
		ID:          toInt64(row["id"]),
		Name:        row["name"],
		Code:        row["code"],
		Description: row["description"],
		ImageData:   row["image_data"],
		Status:      row["status"],
		OwnerID:     toInt64(row["owner_id"]),
		CreatedAt:   parseTime(row["created_at"]),
		UpdatedAt:   parseTime(row["updated_at"]),
	}
}

func projectGroupFromRow(row map[string]string) domain.ProjectGroup {
	return domain.ProjectGroup{
		ID:          toInt64(row["id"]),
		Name:        row["name"],
		Code:        row["code"],
		Description: row["description"],
		Status:      row["status"],
		OwnerID:     toInt64(row["owner_id"]),
		CreatedAt:   parseTime(row["created_at"]),
		UpdatedAt:   parseTime(row["updated_at"]),
	}
}

func projectGroupProjectFromRow(row map[string]string) domain.ProjectGroupProject {
	return domain.ProjectGroupProject{
		ID:             toInt64(row["id"]),
		ProjectGroupID: toInt64(row["project_group_id"]),
		ProjectID:      toInt64(row["project_id"]),
		AddedBy:        toInt64(row["added_by"]),
		AddedAt:        parseTime(row["added_at"]),
	}
}

func projectApprovalFromRow(row map[string]string) domain.ProjectApproval {
	return domain.ProjectApproval{
		ID:            toInt64(row["id"]),
		Name:          row["name"],
		Code:          row["code"],
		Description:   row["description"],
		ApplicantID:   toInt64(row["applicant_id"]),
		Status:        row["status"],
		ReviewerID:    toInt64(row["reviewer_id"]),
		ReviewComment: row["review_comment"],
		ProjectID:     toInt64(row["project_id"]),
		CreatedAt:     parseTime(row["created_at"]),
		ReviewedAt:    parseTimePtr(row["reviewed_at"]),
	}
}

func memberFromRow(row map[string]string) domain.ProjectMember {
	return domain.ProjectMember{
		ID:        toInt64(row["id"]),
		ProjectID: toInt64(row["project_id"]),
		UserID:    toInt64(row["user_id"]),
		Role:      row["role"],
		JoinedAt:  parseTime(row["joined_at"]),
	}
}

func moduleFromRow(row map[string]string) domain.ProjectModule {
	return domain.ProjectModule{
		ID:        toInt64(row["id"]),
		ProjectID: toInt64(row["project_id"]),
		Name:      row["name"],
		ParentID:  toInt64(row["parent_id"]),
		SortOrder: int(toInt64(row["sort_order"])),
		CreatedAt: parseTime(row["created_at"]),
		UpdatedAt: parseTime(row["updated_at"]),
	}
}

func taskCustomFieldDefinitionFromRow(row map[string]string) domain.TaskCustomFieldDefinition {
	options := []string{}
	if raw := strings.TrimSpace(row["options"]); raw != "" {
		_ = json.Unmarshal([]byte(raw), &options)
	}
	definition := domain.TaskCustomFieldDefinition{
		ID: toInt64(row["id"]), ProjectID: toInt64(row["project_id"]), FieldID: row["field_id"],
		Description: row["description"], Title: row["title"], FieldType: row["field_type"], Options: options, CreatedBy: toInt64(row["created_by"]),
		CreatedAt: parseTime(row["created_at"]), UpdatedAt: parseTime(row["updated_at"]),
	}
	if deletedAt := parseTime(row["deleted_at"]); !deletedAt.IsZero() {
		definition.DeletedAt = &deletedAt
	}
	return definition
}

func versionFromRow(row map[string]string) domain.ProjectVersion {
	return domain.ProjectVersion{
		ID:          toInt64(row["id"]),
		ProjectID:   toInt64(row["project_id"]),
		Name:        row["name"],
		Description: row["description"],
		Status:      row["status"],
		ReleaseDate: row["release_date"],
		CreatedBy:   toInt64(row["created_by"]),
		CreatedAt:   parseTime(row["created_at"]),
		UpdatedAt:   parseTime(row["updated_at"]),
	}
}

func taskFromRow(row map[string]string) domain.Task {
	estimateHours, _ := strconv.ParseFloat(row["estimate_hours"], 64)
	return domain.Task{
		ID:           toInt64(row["id"]),
		ProjectID:    toInt64(row["project_id"]),
		ParentTaskID: toInt64(row["parent_task_id"]),
		ModuleID:     toInt64(row["module_id"]),
		VersionID:    toInt64(row["version_id"]),
		Title:        row["title"],
		Description:  row["description"],
		Type:         row["type"],
		Status:       row["status"],
		Priority:     row["priority"],
		AssigneeID:   toInt64(row["assignee_id"]),
		ReporterID:   toInt64(row["reporter_id"]),
		StartDate:    row["start_date"],
		DueDate:      row["due_date"],
		TaskListID:   toInt64(row["task_list_id"]),
		TaskGroupID:  toInt64(row["task_group_id"]),
		CustomFields: taskCustomFieldsFromRow(row["custom_fields"]),
		EstimateHours: estimateHours,
		CreatedBy:    toInt64(row["created_by"]),
		UpdatedBy:    toInt64(row["updated_by"]),
		CompletedAt:  parseTimePtr(row["completed_at"]),
		CreatedAt:    parseTime(row["created_at"]),
		UpdatedAt:    parseTime(row["updated_at"]),
		CommentCount: toInt(row["comment_count"]),
	}
}

func taskCustomFieldsFromRow(raw string) map[string]any {
	values := map[string]any{}
	if strings.TrimSpace(raw) == "" || strings.EqualFold(strings.TrimSpace(raw), "null") {
		return values
	}
	if json.Unmarshal([]byte(raw), &values) != nil {
		return map[string]any{}
	}
	return values
}

func taskListFromRow(row map[string]string) domain.TaskList {
	return domain.TaskList{
		ID:        toInt64(row["id"]),
		ProjectID: toInt64(row["project_id"]),
		ParentID:  toInt64(row["parent_id"]),
		OwnerID:   toInt64(row["owner_id"]),
		Name:      row["name"],
		CreatedBy: toInt64(row["created_by"]),
		CreatedAt: parseTime(row["created_at"]),
		UpdatedAt: parseTime(row["updated_at"]),
	}
}

func taskWorkLogFromRow(row map[string]string) domain.TaskWorkLog {
	return domain.TaskWorkLog{
		ID:          toInt64(row["id"]),
		ProjectID:   toInt64(row["project_id"]),
		TaskID:      toInt64(row["task_id"]),
		UserID:      toInt64(row["user_id"]),
		Minutes:     int(toInt64(row["minutes"])),
		WorkDate:    row["work_date"],
		Description: row["description"],
		CreatedAt:   parseTime(row["created_at"]),
	}
}

func taskWorkLogEntryFromRow(row map[string]string) domain.TaskWorkLogEntry {
	return domain.TaskWorkLogEntry{
		ID:          toInt64(row["id"]),
		ProjectID:   toInt64(row["project_id"]),
		ProjectName: row["project_name"],
		TaskID:      toInt64(row["task_id"]),
		TaskTitle:   row["task_title"],
		UserID:      toInt64(row["user_id"]),
		UserName:    row["user_name"],
		Minutes:     int(toInt64(row["minutes"])),
		WorkDate:    row["work_date"],
		Description: row["description"],
		CreatedAt:   parseTime(row["created_at"]),
	}
}

func bugFromRow(row map[string]string) domain.Bug {
	bugType, platforms := normalizeStoredBugFixedFields(row["bug_type"], row["platforms_json"])
	return domain.Bug{
		CommentCount: toInt(row["comment_count"]),
		BugCode:      row["bug_code"],
		BugListID:    toInt64(row["bug_list_id"]), BugGroupID: toInt64(row["bug_group_id"]),
		ID:                toInt64(row["id"]),
		ProjectID:         toInt64(row["project_id"]),
		ModuleID:          toInt64(row["module_id"]),
		FoundVersionID:    toInt64(row["found_version_id"]),
		FixedVersionID:    toInt64(row["fixed_version_id"]),
		RelatedTaskID:     toInt64(row["related_task_id"]),
		RelatedTestCaseID: toInt64(row["related_test_case_id"]),
		Title:             row["title"],
		Description:       row["description"],
		Type:              bugType,
		IsReproducible:    row["is_reproducible"] == "1" || strings.EqualFold(row["is_reproducible"], "true"),
		Platforms:         platforms,
		Attachments:       make([]domain.Attachment, 0),
		Severity:          row["severity"],
		Priority:          row["priority"],
		Status:            row["status"],
		AssigneeID:        toInt64(row["assignee_id"]),
		StartDate:         row["start_date"],
		DueDate:           row["due_date"],
		ClosedAt:          parseTimePtr(row["closed_at"]),
		ReproduceSteps:    row["reproduce_steps"],
		ExpectedResult:    row["expected_result"],
		ActualResult:      row["actual_result"],
		Environment:       row["environment"],
		CreatedBy:         toInt64(row["created_by"]),
		UpdatedBy:         toInt64(row["updated_by"]),
		CreatedAt:         parseTime(row["created_at"]),
		UpdatedAt:         parseTime(row["updated_at"]),
	}
}

func normalizeStoredBugFixedFields(rawType string, platformsJSON string) (string, []string) {
	bugType, _, err := normalizeBugFixedFields(rawType, nil)
	if err != nil {
		bugType = ""
	}
	decodedPlatforms := make([]string, 0)
	if err := json.Unmarshal([]byte(platformsJSON), &decodedPlatforms); err != nil {
		return bugType, make([]string, 0)
	}
	validPlatforms := make([]string, 0, len(decodedPlatforms))
	for _, platform := range decodedPlatforms {
		_, normalized, err := normalizeBugFixedFields("", []string{platform})
		if err == nil {
			validPlatforms = append(validPlatforms, normalized...)
		}
	}
	_, normalizedPlatforms, _ := normalizeBugFixedFields("", validPlatforms)
	return bugType, normalizedPlatforms
}

func testCaseFromRow(row map[string]string) domain.TestCase {
	var remark *string
	if raw := row["remark_json"]; raw != "" {
		_ = json.Unmarshal([]byte(raw), &remark)
	}
	return domain.TestCase{Remark: remark,
		ImportModule:  row["import_module"],
		ImportFeature: row["import_feature"],
		SourceCaseID:  toInt64(row["source_case_id"]), AssignedBy: toInt64(row["assigned_by"]), ExecutionResult: row["execution_result"], ActualResult: row["actual_result"], CompletedAt: parseTimePtr(row["completed_at"]),
		CaseCode: row["case_code"], ReviewedBy: toInt64(row["reviewed_by"]), ReviewedAt: parseTimePtr(row["reviewed_at"]), RejectReason: row["reject_reason"], LibraryAt: parseTimePtr(row["library_at"]), VersionNo: int(toInt64(row["version_no"])),
		ID:           toInt64(row["id"]),
		ProjectID:    toInt64(row["project_id"]),
		ModuleID:     toInt64(row["module_id"]),
		VersionID:    toInt64(row["version_id"]),
		SourceTaskID: toInt64(row["source_task_id"]),
		Title:        row["title"],
		Precondition: row["precondition"],
		Priority:     row["priority"],
		CaseType:     row["case_type"],
		Status:       row["status"],
		Source:       row["source"],
		AIJobID:      toInt64(row["ai_job_id"]),
		AssigneeID:   toInt64(row["assignee_id"]),
		CreatedBy:    toInt64(row["created_by"]),
		UpdatedBy:    toInt64(row["updated_by"]),
		CreatedAt:    parseTime(row["created_at"]),
		UpdatedAt:    parseTime(row["updated_at"]),
	}
}

func testCaseStepFromRow(row map[string]string) domain.TestCaseStep {
	return domain.TestCaseStep{
		ID:             toInt64(row["id"]),
		TestCaseID:     toInt64(row["test_case_id"]),
		StepOrder:      int(toInt64(row["step_order"])),
		Action:         row["action"],
		ExpectedResult: row["expected_result"],
		CreatedAt:      parseTime(row["created_at"]),
		UpdatedAt:      parseTime(row["updated_at"]),
	}
}

func aiGenerationJobFromRow(row map[string]string) domain.AIGenerationJob {
	return domain.AIGenerationJob{
		ID:            toInt64(row["id"]),
		ProjectID:     toInt64(row["project_id"]),
		ModuleID:      toInt64(row["module_id"]),
		VersionID:     toInt64(row["version_id"]),
		SourceType:    row["source_type"],
		SourceID:      toInt64(row["source_id"]),
		PromptInput:   row["prompt_input"],
		Status:        row["status"],
		ResultSummary: row["result_summary"],
		ErrorMessage:  row["error_message"],
		CreatedBy:     toInt64(row["created_by"]),
		StartedAt:     parseTimePtr(row["started_at"]),
		FinishedAt:    parseTimePtr(row["finished_at"]),
		CreatedAt:     parseTime(row["created_at"]),
		UpdatedAt:     parseTime(row["updated_at"]),
	}
}

func testRunFromRow(row map[string]string) domain.TestRun {
	return domain.TestRun{
		ID:         toInt64(row["id"]),
		ProjectID:  toInt64(row["project_id"]),
		VersionID:  toInt64(row["version_id"]),
		Name:       row["name"],
		Status:     row["status"],
		CreatedBy:  toInt64(row["created_by"]),
		StartedAt:  parseTimePtr(row["started_at"]),
		FinishedAt: parseTimePtr(row["finished_at"]),
		CreatedAt:  parseTime(row["created_at"]),
		UpdatedAt:  parseTime(row["updated_at"]),
	}
}

func testRunResultFromRow(row map[string]string) domain.TestRunResult {
	return domain.TestRunResult{
		ID:           toInt64(row["id"]),
		TestRunID:    toInt64(row["test_run_id"]),
		TestCaseID:   toInt64(row["test_case_id"]),
		ExecutorID:   toInt64(row["executor_id"]),
		Result:       row["result"],
		ActualResult: row["actual_result"],
		BugID:        toInt64(row["bug_id"]),
		ExecutedAt:   parseTime(row["executed_at"]),
		CreatedAt:    parseTime(row["created_at"]),
		UpdatedAt:    parseTime(row["updated_at"]),
	}
}

func activityFromRow(row map[string]string) domain.ActivityLog {
	return domain.ActivityLog{
		ID:         toInt64(row["id"]),
		ProjectID:  toInt64(row["project_id"]),
		ActorID:    toInt64(row["actor_id"]),
		TargetType: row["target_type"],
		TargetID:   toInt64(row["target_id"]),
		Action:     row["action"],
		OldValue:   row["old_value"],
		NewValue:   row["new_value"],
		CreatedAt:  parseTime(row["created_at"]),
	}
}

func commentFromRow(row map[string]string) domain.Comment {
	return domain.Comment{
		ID:         toInt64(row["id"]),
		ProjectID:  toInt64(row["project_id"]),
		TargetType: row["target_type"],
		TargetID:   toInt64(row["target_id"]),
		AuthorID:   toInt64(row["author_id"]),
		Content:    row["content"],
		ParentID:   toInt64(row["parent_id"]),
		CreatedAt:  parseTime(row["created_at"]),
		UpdatedAt:  parseTime(row["updated_at"]),
	}
}

func attachmentFromRow(row map[string]string) domain.Attachment {
	return domain.Attachment{
		OwnerProjectRoot: row["owner_project_root"] == "1",
		UpdatedAt:        parseTimePtr(row["updated_at"]),
		DocumentPath:     row["document_path"],
		ID:               toInt64(row["id"]),
		ProjectID:        toInt64(row["project_id"]),
		TargetType:       row["target_type"],
		TargetID:         toInt64(row["target_id"]),
		CommentID:        toInt64(row["comment_id"]),
		FileName:         row["file_name"],
		FileSize:         toInt64(row["file_size"]),
		ContentType:      row["content_type"],
		StorageKey:       row["storage_key"],
		UploadedBy:       toInt64(row["uploaded_by"]),
		CreatedAt:        parseTime(row["created_at"]),
	}
}

func notificationFromRow(row map[string]string) domain.Notification {
	return domain.Notification{
		ActorID:    toInt64(row["actor_id"]),
		ID:         toInt64(row["id"]),
		ReceiverID: toInt64(row["receiver_id"]),
		Title:      row["title"],
		Content:    row["content"],
		TargetType: row["target_type"],
		TargetID:   toInt64(row["target_id"]),
		ReadAt:     parseTimePtr(row["read_at"]),
		CreatedAt:  parseTime(row["created_at"]),
	}
}

func toInt64(value string) int64 {
	if value == "" {
		return 0
	}
	number, _ := strconv.ParseInt(value, 10, 64)
	return number
}

func toInt(value string) int {
	number, _ := strconv.Atoi(strings.TrimSpace(value))
	return number
}

func parseTime(value string) time.Time {
	if value == "" {
		return time.Time{}
	}
	location, _ := domain.ChinaLocation()
	for _, layout := range []string{"2006-01-02 15:04:05", time.RFC3339} {
		parsed, err := time.ParseInLocation(layout, value, location)
		if err == nil {
			return parsed
		}
	}
	return time.Time{}
}

func parseTimePtr(value string) *time.Time {
	parsed := parseTime(value)
	if parsed.IsZero() {
		return nil
	}
	return &parsed
}

func sortProjects(projects []domain.Project) {
	sort.Slice(projects, func(left int, right int) bool {
		return projects[left].ID < projects[right].ID
	})
}

func (store *MySQLCLIStore) appendTaskStatusNotification(task domain.Task, oldStatus string, nextStatus string, actor domain.User) {
	if oldStatus == nextStatus {
		return
	}
	// Task blocked → notify project owner
	if nextStatus == domain.TaskStatusBlocked && task.CreatedBy != 0 && task.CreatedBy != actor.ID {
		store.appendNotification(task.CreatedBy, "任务阻塞", "任务被标记为阻塞："+task.Title, "task", task.ID, actor.ID)
	}
	// Task submitted for review → notify creator
	if nextStatus == domain.TaskStatusReview && task.CreatedBy != 0 && task.CreatedBy != actor.ID {
		store.appendNotification(task.CreatedBy, "任务待验收", "任务已提交验收："+task.Title, "task", task.ID, actor.ID)
	}
	// Task completed → notify creator
	if nextStatus == domain.TaskStatusDone && task.CreatedBy != 0 && task.CreatedBy != actor.ID {
		store.appendNotification(task.CreatedBy, "任务已完成", "任务已完成："+task.Title, "task", task.ID, actor.ID)
	}
	// Task closed → notify assignee
	if nextStatus == domain.TaskStatusClosed && task.AssigneeID != 0 && task.AssigneeID != actor.ID {
		store.appendNotification(task.AssigneeID, "任务已关闭", "任务已关闭："+task.Title, "task", task.ID, actor.ID)
	}
}
