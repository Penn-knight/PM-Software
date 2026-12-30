package store

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"

	"project-management-system/backend/internal/domain"
)

var (
	ErrNotFound        = errors.New("not found")
	ErrDuplicate       = errors.New("duplicate")
	ErrUnauthorized    = errors.New("unauthorized")
	ErrInvalidState    = errors.New("invalid state")
	ErrStateTransition = errors.New("invalid state transition")
)

var allowedBugTypes = map[string]struct{}{
	"功能": {}, "界面": {}, "性能": {}, "安全": {}, "兼容": {},
	"协议": {}, "弱网": {}, "接口": {}, "SDK": {},
}

var allowedBugPlatforms = []string{"iOS", "Android", "PC"}

// ── State Machine Transition Maps ─────────────────────────────────────────

var taskCenterStatuses = []string{
	domain.TaskStatusNew,
	domain.TaskStatusInProgress,
	domain.TaskStatusFixed,
	domain.TaskStatusVerified,
	domain.TaskStatusDone,
	domain.TaskStatusReopened,
	domain.TaskStatusRejected,
	domain.TaskStatusDeferred,
}

var legacyTaskCenterStatuses = []string{
	domain.TaskStatusTodo,
	domain.TaskStatusReview,
	domain.TaskStatusClosed,
}

// taskTransitions mirrors the task-center dropdown: every listed status can be
// selected directly. Legacy statuses remain valid only so existing records can
// be moved into the current task-center workflow.
var taskTransitions = buildTaskTransitions()

func buildTaskTransitions() map[string]map[string]bool {
	allowed := make(map[string]bool, len(taskCenterStatuses))
	for _, status := range taskCenterStatuses {
		allowed[status] = true
	}

	transitionSources := append(append([]string{}, taskCenterStatuses...), legacyTaskCenterStatuses...)
	transitionSources = append(transitionSources, domain.TaskStatusAssigned, domain.TaskStatusBlocked, domain.TaskStatusCancelled)
	transitions := make(map[string]map[string]bool, len(transitionSources))
	for _, status := range transitionSources {
		transitions[status] = make(map[string]bool, len(allowed))
		for nextStatus := range allowed {
			transitions[status][nextStatus] = true
		}
	}
	return transitions
}

// testCaseTransitions defines allowed test case status transitions.
var testCaseTransitions = map[string]map[string]bool{
	domain.TestCaseStatusDraft: {
		domain.TestCaseStatusPendingReview: true,
		domain.TestCaseStatusDeprecated:    true,
	},
	domain.TestCaseStatusPendingReview: {
		domain.TestCaseStatusApproved: true,
		domain.TestCaseStatusRejected: true,
	},
	domain.TestCaseStatusApproved: {
		domain.TestCaseStatusInLibrary: true,
	},
	domain.TestCaseStatusRejected: {
		domain.TestCaseStatusDraft:         true,
		domain.TestCaseStatusPendingReview: true,
		domain.TestCaseStatusApproved:      true,
	},
	domain.TestCaseStatusInLibrary: {
		domain.TestCaseStatusDeprecated: true,
	},
	domain.TestCaseStatusDeprecated: {},
}

// validateTaskTransition checks if a task status transition is allowed.
func validateTaskTransition(from, to string) error {
	if from == to {
		return nil
	}
	if !validTaskStatus(from) || !isTaskCenterStatus(to) {
		return ErrInvalidState
	}
	allowed, ok := taskTransitions[from]
	if !ok || !allowed[to] {
		return ErrStateTransition
	}
	return nil
}

// validateBugTransition checks if a bug status transition is allowed.
func validateBugTransition(from, to string) error {
	if from == to {
		return nil
	}
	if !validBugStatus(from) || !validBugStatus(to) {
		return ErrInvalidState
	}
	return nil
}

// validateTestCaseTransition checks if a test case status transition is allowed.
func validateTestCaseTransition(from, to string) error {
	if from == to {
		return nil
	}
	if !validTestCaseStatus(from) || !validTestCaseStatus(to) {
		return ErrInvalidState
	}
	allowed, ok := testCaseTransitions[from]
	if !ok || !allowed[to] {
		return ErrStateTransition
	}
	return nil
}

type UserRecord struct {
	User         domain.User
	PasswordHash string
}

type dateSettingKey struct {
	entityType string
	entityID   int64
	fieldKey   string
}

type MemoryStore struct {
	groupBotRecords                 map[groupBotRecordKey]groupBotRecord
	taskDisclosures                 map[[2]int64]map[TaskDisclosure]bool
	documentPresence                map[int64]map[documentPresenceKey]time.Time
	documentVisits                  map[int64]map[string]documentVisit
	documentPrivacy                 map[int64]DocumentPrivacy
	documentReports                 map[int64]DocumentReport
	libraryMarks                    map[documentLibraryKey]bool
	libraryTemplates                map[int64]domain.Attachment
	nextTemplateID                  int64
	desktopQueue                    []taskDesktopEntry
	desktopDateSeen                 map[desktopOccurrence]bool
	projectAPISettings              map[int64]map[string]string
	taskListCollaborators           map[int64]map[int64]bool
	taskListCollaboratorRoles       map[int64]map[int64]string
	calendarEvents                  map[int64]domain.CalendarEvent
	nextCalendarEventID             int64
	projectCalendars                map[int64]domain.ProjectCalendar
	nextProjectCalendarID           int64
	mu                              sync.RWMutex
	permissionMatrices              map[int64]PermissionMatrix
	users                           map[int64]UserRecord
	usersByName                     map[string]int64
	dateSettings                    map[dateSettingKey]domain.DateSetting
	dateReminderDeliveries          map[int64]domain.DateReminderDelivery
	workCalendarDays                map[string]domain.WorkCalendarDay
	projects                        map[int64]domain.Project
	projectGroups                   map[int64]domain.ProjectGroup
	projectGroupProjects            map[int64]domain.ProjectGroupProject
	projectApprovals                map[int64]domain.ProjectApproval
	members                         map[int64]domain.ProjectMember
	projectFieldConfigurations      map[string]domain.ProjectFieldConfiguration
	groupWorkflows                  map[string]GroupWorkflow
	taskCustomFieldDefinitions      map[string]domain.TaskCustomFieldDefinition
	modules                         map[int64]domain.ProjectModule
	versions                        map[int64]domain.ProjectVersion
	taskLists                       map[int64]domain.TaskList
	taskGroups                      map[int64]domain.TaskGroup
	bugGroups                       map[int64]domain.BugGroup
	lastTaskGroupID                 int64 // Never reuse deleted IDs referenced by drafts or workflow edges.
	lastBugGroupID                  int64
	bugLists                        map[int64]domain.BugList
	nextBugListID                   int64
	tasks                           map[int64]domain.Task
	deletedTaskIDs                  map[int64]time.Time
	taskFollowers                   map[int64]map[int64]domain.TaskFollower
	taskWorkLogs                    map[int64]domain.TaskWorkLog
	bugs                            map[int64]domain.Bug
	deletedBugIDs                   map[int64]time.Time
	testCases                       map[int64]domain.TestCase
	testCaseSteps                   map[int64]domain.TestCaseStep
	aiGenerationJobs                map[int64]domain.AIGenerationJob
	testRuns                        map[int64]domain.TestRun
	testRunResults                  map[int64]domain.TestRunResult
	comments                        map[int64]domain.Comment
	attachments                     map[int64]domain.Attachment
	documentVersions                map[int64][]DocumentVersion
	documentSheetChanges            map[documentContentKey]SheetRevisionSummary
	documentEditorContent           map[documentContentKey][]byte
	documentReferences              map[documentContentKey][]documentLink
	documentCollaborators           map[int64]map[int64]DocumentGrant // attachment ID -> project membership IDs
	documentFolders                 map[documentFolderKey]*memoryDocumentFolder
	nextDocumentFolderID            int64
	documentShareLinks              map[int64]DocumentShareLink
	sharedSheetIDs                  map[string]int64
	documentSubscriptions           map[int64]map[string]map[int64]bool // attachment ID -> topic -> user IDs
	documentReminders               map[int64]map[documentReminderKey]documentReminderSetting
	documentReadReceipts            map[int64]map[string]map[int64]bool
	documentPollBallots             map[documentPollKey]map[int64]pollBallot
	activityLogs                    map[int64]domain.ActivityLog
	notifications                   map[int64]domain.Notification
	taskFlowLogs                    map[int64]domain.TaskFlowLog
	bugFlowLogs                     map[int64]domain.BugFlowLog
	bugFollowers                    map[int64][]int64
	nextProjectID                   int64
	nextDateSettingID               int64
	nextDateReminderDeliveryID      int64
	nextProjectGroupID              int64
	nextProjectGroupProjectID       int64
	nextMemberID                    int64
	nextTaskCustomFieldDefinitionID int64
	nextModuleID                    int64
	nextVersionID                   int64
	nextTaskListID                  int64
	nextTaskID                      int64
	nextTaskWorkLogID               int64
	nextBugID                       int64
	nextTestCaseID                  int64
	nextTestCaseStepID              int64
	nextAIJobID                     int64
	nextTestRunID                   int64
	nextTestRunResultID             int64
	nextCommentID                   int64
	nextAttachmentID                int64
	nextLogID                       int64
	nextNotificationID              int64
	nextTaskFlowLogID               int64
	nextBugFlowLogID                int64
	nextApprovalID                  int64
}

func NewMemoryStore() *MemoryStore {
	now := time.Date(2026, 7, 2, 9, 0, 0, 0, time.UTC)
	store := &MemoryStore{
		users:                           make(map[int64]UserRecord),
		usersByName:                     make(map[string]int64),
		dateSettings:                    make(map[dateSettingKey]domain.DateSetting),
		dateReminderDeliveries:          make(map[int64]domain.DateReminderDelivery),
		workCalendarDays:                make(map[string]domain.WorkCalendarDay),
		calendarEvents:                  make(map[int64]domain.CalendarEvent),
		projectCalendars:                make(map[int64]domain.ProjectCalendar),
		projects:                        make(map[int64]domain.Project),
		projectGroups:                   make(map[int64]domain.ProjectGroup),
		projectGroupProjects:            make(map[int64]domain.ProjectGroupProject),
		projectApprovals:                make(map[int64]domain.ProjectApproval),
		members:                         make(map[int64]domain.ProjectMember),
		projectFieldConfigurations:      make(map[string]domain.ProjectFieldConfiguration),
		taskCustomFieldDefinitions:      make(map[string]domain.TaskCustomFieldDefinition),
		modules:                         make(map[int64]domain.ProjectModule),
		versions:                        make(map[int64]domain.ProjectVersion),
		taskLists:                       make(map[int64]domain.TaskList),
		tasks:                           make(map[int64]domain.Task),
		deletedTaskIDs:                  make(map[int64]time.Time),
		taskFollowers:                   make(map[int64]map[int64]domain.TaskFollower),
		taskWorkLogs:                    make(map[int64]domain.TaskWorkLog),
		bugs:                            make(map[int64]domain.Bug),
		deletedBugIDs:                   make(map[int64]time.Time),
		testCases:                       make(map[int64]domain.TestCase),
		testCaseSteps:                   make(map[int64]domain.TestCaseStep),
		aiGenerationJobs:                make(map[int64]domain.AIGenerationJob),
		testRuns:                        make(map[int64]domain.TestRun),
		testRunResults:                  make(map[int64]domain.TestRunResult),
		comments:                        make(map[int64]domain.Comment),
		attachments:                     make(map[int64]domain.Attachment),
		documentCollaborators:           make(map[int64]map[int64]DocumentGrant),
		documentFolders:                 make(map[documentFolderKey]*memoryDocumentFolder),
		documentSubscriptions:           make(map[int64]map[string]map[int64]bool),
		documentReminders:               make(map[int64]map[documentReminderKey]documentReminderSetting),
		documentReadReceipts:            make(map[int64]map[string]map[int64]bool),
		documentPollBallots:             make(map[documentPollKey]map[int64]pollBallot),
		activityLogs:                    make(map[int64]domain.ActivityLog),
		notifications:                   make(map[int64]domain.Notification),
		taskFlowLogs:                    make(map[int64]domain.TaskFlowLog),
		bugFlowLogs:                     make(map[int64]domain.BugFlowLog),
		nextProjectID:                   2,
		nextDateSettingID:               1,
		nextDateReminderDeliveryID:      1,
		nextProjectGroupID:              1,
		nextProjectGroupProjectID:       1,
		nextMemberID:                    2,
		nextTaskCustomFieldDefinitionID: 1,
		nextModuleID:                    2,
		nextVersionID:                   2,
		nextTaskListID:                  1,
		nextTaskID:                      1,
		nextTaskWorkLogID:               1,
		nextBugID:                       1,
		nextTestCaseID:                  1,
		nextTestCaseStepID:              1,
		nextAIJobID:                     1,
		nextTestRunID:                   1,
		nextTestRunResultID:             1,
		nextCommentID:                   1,
		nextAttachmentID:                1,
		nextLogID:                       1,
		nextNotificationID:              1,
		nextTaskFlowLogID:               1,
		nextBugFlowLogID:                1,
		nextApprovalID:                  1,
	}

	store.seedUser(domain.User{
		ID:          1,
		Username:    "admin",
		DisplayName: "系统管理员",
		Email:       "admin@example.local",
		Status:      "active",
		CompanyRole: domain.CompanyRoleAdmin,
	}, "admin123")
	store.seedUser(domain.User{
		ID:          2,
		Username:    "alice",
		DisplayName: "项目负责人 Alice",
		Email:       "alice@example.local",
		Status:      "active",
		CompanyRole: domain.CompanyRoleMember,
	}, "alice123")
	store.seedUser(domain.User{
		ID:          3,
		Username:    "bob",
		DisplayName: "开发人员 Bob",
		Email:       "bob@example.local",
		Status:      "active",
		CompanyRole: domain.CompanyRoleMember,
	}, "bob123")

	store.projects[1] = domain.Project{
		ID:          1,
		Name:        "内部项目管理系统",
		Code:        "IPMS",
		Description: "第一阶段本地研发管理平台",
		Status:      domain.ProjectStatusActive,
		OwnerID:     2,
		CreatedAt:   now,
		UpdatedAt:   now,
	}
	store.members[1] = domain.ProjectMember{
		ID:        1,
		ProjectID: 1,
		UserID:    2,
		Role:      domain.ProjectRoleOwner,
		JoinedAt:  now,
	}
	store.modules[1] = domain.ProjectModule{
		ID:        1,
		ProjectID: 1,
		Name:      "核心流程",
		SortOrder: 1,
		CreatedAt: now,
		UpdatedAt: now,
	}
	store.versions[1] = domain.ProjectVersion{
		ID:          1,
		ProjectID:   1,
		Name:        "v0.1",
		Description: "本地阶段 1",
		Status:      domain.ProjectStatusActive,
		CreatedBy:   2,
		CreatedAt:   now,
		UpdatedAt:   now,
	}
	return store
}

func (store *MemoryStore) seedUser(user domain.User, password string) {
	store.users[user.ID] = UserRecord{User: user, PasswordHash: seedPasswordHash(password)}
	store.usersByName[strings.ToLower(user.Username)] = user.ID
}

func (store *MemoryStore) Authenticate(username string, password string) (domain.User, bool) {
	store.mu.RLock()
	defer store.mu.RUnlock()
	id, ok := store.usersByName[strings.ToLower(strings.TrimSpace(username))]
	if !ok {
		return domain.User{}, false
	}
	record := store.users[id]
	if !verifyPassword(record.PasswordHash, password) || record.User.Status != "active" {
		return domain.User{}, false
	}
	return record.User, true
}

func (store *MemoryStore) UserByID(id int64) (domain.User, bool) {
	store.mu.RLock()
	defer store.mu.RUnlock()
	record, ok := store.users[id]
	return record.User, ok
}

func (store *MemoryStore) DateSetting(entityType string, entityID int64, fieldKey string, actor domain.User) (domain.DateSetting, bool, error) {
	key := dateSettingKey{entityType: strings.TrimSpace(entityType), entityID: entityID, fieldKey: strings.TrimSpace(fieldKey)}
	store.mu.RLock()
	defer store.mu.RUnlock()
	projectID, _, err := store.dateSettingEntityProjectLocked(key)
	if err != nil {
		return domain.DateSetting{}, false, err
	}
	if !store.canViewProjectLocked(actor, projectID) {
		return domain.DateSetting{}, false, ErrUnauthorized
	}
	setting, ok := store.dateSettings[key]
	return setting, ok, nil
}

func (store *MemoryStore) DateSettingOrLegacy(entityType string, entityID int64, fieldKey string, actor domain.User) (domain.DateSetting, bool, error) {
	key := dateSettingKey{entityType: strings.TrimSpace(entityType), entityID: entityID, fieldKey: strings.TrimSpace(fieldKey)}
	store.mu.RLock()
	defer store.mu.RUnlock()
	projectID, entity, err := store.dateSettingEntityProjectLocked(key)
	if err != nil {
		return domain.DateSetting{}, false, err
	}
	if !store.canViewProjectLocked(actor, projectID) {
		return domain.DateSetting{}, false, ErrUnauthorized
	}
	if setting, ok := store.dateSettings[key]; ok {
		return setting, true, nil
	}
	return memoryLegacyDateSetting(key, entity), false, nil
}

func memoryLegacyDateSetting(key dateSettingKey, entity any) domain.DateSetting {
	setting := domain.DateSetting{EntityType: key.entityType, EntityID: key.entityID, FieldKey: key.fieldKey, Timezone: domain.ChinaTimezone}
	switch typed := entity.(type) {
	case domain.Bug:
		if key.fieldKey == "closed_at" {
			if typed.ClosedAt != nil {
				setting.EndAt = typed.ClosedAt.Format(time.RFC3339)
			}
			return setting
		}
		if key.fieldKey == "start_date" {
			setting.StartAt = legacyDateSettingMidnight(typed.StartDate)
		} else {
			setting.EndAt = legacyDateSettingMidnight(typed.DueDate)
		}
	case domain.Task:
		if key.fieldKey == "start_date" {
			setting.StartAt = legacyDateSettingMidnight(typed.StartDate)
		} else if fieldID, ok := taskCustomDateFieldID(key.fieldKey); ok {
			setting.EndAt = legacyDateSettingMidnight(fmt.Sprint(typed.CustomFields[fieldID]))
		} else {
			setting.EndAt = legacyDateSettingMidnight(typed.DueDate)
		}
	case domain.ProjectVersion:
		setting.EndAt = legacyDateSettingMidnight(typed.ReleaseDate)
	case domain.TaskWorkLog:
		setting.StartAt = legacyDateSettingMidnight(typed.WorkDate)
		setting.EndAt = setting.StartAt
	}
	return setting
}

func legacyDateSettingMidnight(value string) string {
	if strings.TrimSpace(value) == "" {
		return ""
	}
	location, err := domain.ChinaLocation()
	if err != nil {
		return ""
	}
	parsed, err := time.ParseInLocation("2006-01-02", value, location)
	if err != nil {
		return ""
	}
	return parsed.Format(time.RFC3339)
}

func (store *MemoryStore) UpsertDateSetting(input domain.DateSettingInput, actor domain.User, now time.Time) (domain.DateSetting, error) {
	normalized, err := domain.NormalizeDateSetting(input, now)
	if err != nil {
		return domain.DateSetting{}, err
	}
	key := dateSettingKey{entityType: normalized.EntityType, entityID: normalized.EntityID, fieldKey: normalized.FieldKey}

	store.mu.Lock()
	defer store.mu.Unlock()
	projectID, entity, err := store.dateSettingEntityProjectLocked(key)
	if err != nil {
		return domain.DateSetting{}, err
	}
	canEdit := store.canEditDateSettingEntityLocked(actor, projectID, entity)
	if normalized.FieldKey == "start_date" || normalized.FieldKey == "due_date" {
		switch item := entity.(type) {
		case domain.Task:
			canEdit = store.canEditWorkItemDatesLocked(actor, projectID, item.CreatedBy, item.AssigneeID)
		case domain.Bug:
			canEdit = store.canEditWorkItemDatesLocked(actor, projectID, item.CreatedBy, item.AssigneeID)
		}
	}
	if !canEdit {
		return domain.DateSetting{}, ErrUnauthorized
	}
	current, exists := store.dateSettings[key]
	if exists {
		if input.Version != current.Version {
			return domain.DateSetting{}, domain.ErrVersionConflict
		}
		normalized.ID = current.ID
		normalized.CreatedAt = current.CreatedAt
		normalized.Version = current.Version + 1
		if normalized.RemindAt == current.RemindAt {
			normalized.ReminderAttemptCount = current.ReminderAttemptCount
			normalized.ReminderProcessedAt = current.ReminderProcessedAt
		}
	} else {
		if input.Version != 0 {
			return domain.DateSetting{}, domain.ErrVersionConflict
		}
		normalized.ID = store.nextDateSettingID
		normalized.Version = 1
		current = memoryLegacyDateSetting(key, entity)
	}
	normalized.SetBy = actor.ID
	if err := store.syncDateSettingLegacyLocked(key, normalized, entity); err != nil {
		return domain.DateSetting{}, err
	}
	if exists && normalized.RemindAt != current.RemindAt {
		for id, delivery := range store.dateReminderDeliveries {
			if delivery.DateSettingID == current.ID {
				delete(store.dateReminderDeliveries, id)
			}
		}
	}
	if !exists {
		store.nextDateSettingID++
	}
	store.dateSettings[key] = normalized
	if normalized.EntityType == "task" || normalized.EntityType == "bug" {
		change := changedFields(projectID, actor.ID, normalized.EntityType, normalized.EntityID, store.appendActivityLocked)
		change("date_setting_changed", taskDateActivityValue(current), taskDateActivityValue(normalized))
	}
	return normalized, nil
}

func (store *MemoryStore) DeleteDateSettingsForEntity(entityType string, entityID int64) error {
	entityType = strings.TrimSpace(entityType)
	if entityID <= 0 || (entityType != "task" && entityType != "bug" && entityType != "project_version" && entityType != "worklog") {
		return domain.ErrInvalidDateSetting
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	for key := range store.dateSettings {
		if key.entityType == entityType && key.entityID == entityID {
			delete(store.dateSettings, key)
		}
	}
	return nil
}

func (store *MemoryStore) DueDateSettings(now time.Time, limit int) ([]domain.DateSetting, error) {
	if now.IsZero() || limit <= 0 {
		return nil, domain.ErrInvalidDateSetting
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	settings := make([]domain.DateSetting, 0)
	for _, setting := range store.dateSettings {
		dueAt, err := time.Parse(time.RFC3339, setting.RemindAt)
		if err != nil || dueAt.After(now) || setting.ReminderProcessedAt != nil || !store.dateReminderEntityActiveLocked(setting) {
			continue
		}
		settings = append(settings, setting)
	}
	sort.Slice(settings, func(i, j int) bool {
		if settings[i].ReminderAttemptCount != settings[j].ReminderAttemptCount {
			return settings[i].ReminderAttemptCount < settings[j].ReminderAttemptCount
		}
		left, _ := time.Parse(time.RFC3339, settings[i].RemindAt)
		right, _ := time.Parse(time.RFC3339, settings[j].RemindAt)
		if left.Equal(right) {
			return settings[i].ID < settings[j].ID
		}
		return left.Before(right)
	})
	if len(settings) > limit {
		settings = settings[:limit]
	}
	for index := range settings {
		key := dateSettingKey{entityType: settings[index].EntityType, entityID: settings[index].EntityID, fieldKey: settings[index].FieldKey}
		current := store.dateSettings[key]
		current.ReminderAttemptCount++
		store.dateSettings[key] = current
		settings[index].ReminderAttemptCount = current.ReminderAttemptCount
	}
	return settings, nil
}

func (store *MemoryStore) ResolveDateReminderRecipients(setting domain.DateSetting) ([]domain.User, error) {
	store.mu.RLock()
	defer store.mu.RUnlock()
	return store.resolveDateReminderRecipientsLocked(setting)
}

func (store *MemoryStore) resolveDateReminderRecipientsLocked(setting domain.DateSetting) ([]domain.User, error) {
	current, ok := store.dateSettings[dateSettingKey{entityType: setting.EntityType, entityID: setting.EntityID, fieldKey: setting.FieldKey}]
	if !ok || current.ID != setting.ID || !store.dateReminderEntityActiveLocked(current) {
		return nil, ErrNotFound
	}
	projectID := int64(0)
	candidates := map[int64]bool{}
	switch current.EntityType {
	case "bug":
		bug, ok := store.bugByIDLocked(current.EntityID)
		if !ok || dateReminderBugComplete(bug) {
			return nil, ErrNotFound
		}
		projectID = bug.ProjectID
		if bug.AssigneeID > 0 {
			candidates[bug.AssigneeID] = true
		} else {
			candidates[current.SetBy] = true
		}
	case "task":
		task, ok := store.taskByIDLocked(current.EntityID)
		if !ok || dateReminderTaskComplete(task) {
			return nil, ErrNotFound
		}
		projectID = task.ProjectID
		if task.AssigneeID > 0 {
			candidates[task.AssigneeID] = true
		}
		for userID := range store.taskFollowers[task.ID] {
			candidates[userID] = true
		}
		if len(candidates) == 0 {
			candidates[current.SetBy] = true
		}
	case "project_version":
		version, ok := store.versions[current.EntityID]
		if !ok {
			return nil, ErrNotFound
		}
		projectID = version.ProjectID
		candidates[version.CreatedBy] = true
		for userID, record := range store.users {
			if store.canManageProjectLocked(record.User, projectID) {
				candidates[userID] = true
			}
		}
	case "worklog":
		worklog, ok := store.taskWorkLogs[current.EntityID]
		if !ok {
			return nil, ErrNotFound
		}
		projectID = worklog.ProjectID
		candidates[worklog.UserID] = true
		for userID, record := range store.users {
			if store.canManageProjectLocked(record.User, projectID) {
				candidates[userID] = true
			}
		}
	default:
		return nil, domain.ErrInvalidDateSetting
	}
	users := make([]domain.User, 0, len(candidates))
	for userID := range candidates {
		record, ok := store.users[userID]
		if !ok || record.User.Status != "active" || !store.canViewProjectLocked(record.User, projectID) {
			continue
		}
		users = append(users, record.User)
	}
	if len(users) == 0 && current.SetBy > 0 {
		if record, ok := store.users[current.SetBy]; ok && record.User.Status == "active" && store.canViewProjectLocked(record.User, projectID) {
			users = append(users, record.User)
		}
	}
	sort.Slice(users, func(i, j int) bool { return users[i].ID < users[j].ID })
	return users, nil
}

func (store *MemoryStore) EnsureDateReminderDeliveries(setting domain.DateSetting, recipients []domain.User) error {
	dueAt, err := time.Parse(time.RFC3339, setting.RemindAt)
	if err != nil {
		return domain.ErrInvalidDateSetting
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	current, ok := store.dateSettings[dateSettingKey{entityType: setting.EntityType, entityID: setting.EntityID, fieldKey: setting.FieldKey}]
	if !ok || current.ID != setting.ID || current.RemindAt != setting.RemindAt || !store.dateReminderEntityActiveLocked(current) {
		return ErrNotFound
	}
	valid, err := store.resolveDateReminderRecipientsLocked(current)
	if err != nil {
		return err
	}
	allowed := map[int64]bool{}
	for _, user := range valid {
		allowed[user.ID] = true
	}
	for _, recipient := range recipients {
		if !allowed[recipient.ID] {
			continue
		}
		exists := false
		for _, delivery := range store.dateReminderDeliveries {
			if delivery.DateSettingID == current.ID && delivery.ReceiverID == recipient.ID {
				exists = true
				break
			}
		}
		if exists {
			continue
		}
		now := time.Now().UTC()
		delivery := domain.DateReminderDelivery{ID: store.nextDateReminderDeliveryID, DateSettingID: current.ID, ReceiverID: recipient.ID, DueAt: dueAt, Status: domain.DateReminderDeliveryPending, CreatedAt: now, UpdatedAt: now}
		store.nextDateReminderDeliveryID++
		store.dateReminderDeliveries[delivery.ID] = delivery
	}
	processedAt := time.Now().UTC()
	current.ReminderProcessedAt = &processedAt
	store.dateSettings[dateSettingKey{entityType: current.EntityType, entityID: current.EntityID, fieldKey: current.FieldKey}] = current
	return nil
}

func (store *MemoryStore) MaterializeDateReminder(setting domain.DateSetting) error {
	store.mu.Lock()
	defer store.mu.Unlock()
	current, ok := store.dateSettings[dateSettingKey{entityType: setting.EntityType, entityID: setting.EntityID, fieldKey: setting.FieldKey}]
	if !ok || current.ID != setting.ID || current.RemindAt != setting.RemindAt || !store.dateReminderEntityActiveLocked(current) {
		return ErrNotFound
	}
	recipients, err := store.resolveDateReminderRecipientsLocked(current)
	if err != nil {
		return err
	}
	dueAt, err := time.Parse(time.RFC3339, current.RemindAt)
	if err != nil {
		return domain.ErrInvalidDateSetting
	}
	for _, recipient := range recipients {
		exists := false
		for _, delivery := range store.dateReminderDeliveries {
			if delivery.DateSettingID == current.ID && delivery.ReceiverID == recipient.ID {
				exists = true
				break
			}
		}
		if exists {
			continue
		}
		now := time.Now().UTC()
		delivery := domain.DateReminderDelivery{ID: store.nextDateReminderDeliveryID, DateSettingID: current.ID, ReceiverID: recipient.ID, DueAt: dueAt, Status: domain.DateReminderDeliveryPending, CreatedAt: now, UpdatedAt: now}
		store.nextDateReminderDeliveryID++
		store.dateReminderDeliveries[delivery.ID] = delivery
	}
	processedAt := time.Now().UTC()
	current.ReminderProcessedAt = &processedAt
	store.dateSettings[dateSettingKey{entityType: current.EntityType, entityID: current.EntityID, fieldKey: current.FieldKey}] = current
	return nil
}

func (store *MemoryStore) CancelDateRemindersForEntity(entityType string, entityID int64) error {
	if entityID <= 0 {
		return domain.ErrInvalidDateSetting
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	store.cancelDateRemindersForEntityLocked(entityType, entityID)
	return nil
}

func (store *MemoryStore) cancelDateRemindersForEntityLocked(entityType string, entityID int64) {
	settingIDs := map[int64]bool{}
	for key, setting := range store.dateSettings {
		if key.entityType == entityType && key.entityID == entityID {
			settingIDs[setting.ID] = true
		}
	}
	for id, delivery := range store.dateReminderDeliveries {
		if settingIDs[delivery.DateSettingID] && delivery.Status != domain.DateReminderDeliveryDisplayed {
			delete(store.dateReminderDeliveries, id)
		}
	}
}

func (store *MemoryStore) ClaimDateReminderDeliveries(receiverID int64, limit int, claimToken string, now time.Time, claimTTL time.Duration) ([]domain.DateReminderDelivery, error) {
	if receiverID <= 0 || limit <= 0 {
		return nil, domain.ErrInvalidDateReminderTransition
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	candidates := make([]domain.DateReminderDelivery, 0)
	for _, delivery := range store.dateReminderDeliveries {
		if delivery.ReceiverID != receiverID || delivery.DueAt.After(now) || delivery.Status == domain.DateReminderDeliveryDisplayed {
			continue
		}
		if delivery.Status == domain.DateReminderDeliveryClaimed && (delivery.ClaimedAt == nil || now.Before(delivery.ClaimedAt.Add(claimTTL))) {
			continue
		}
		setting, ok := store.dateSettingByIDLocked(delivery.DateSettingID)
		if !ok || !store.dateReminderEntityActiveLocked(setting) {
			delete(store.dateReminderDeliveries, delivery.ID)
			continue
		}
		currentRecipients, err := store.resolveDateReminderRecipientsLocked(setting)
		if err != nil || !containsReminderRecipient(currentRecipients, receiverID) {
			delete(store.dateReminderDeliveries, delivery.ID)
			continue
		}
		delivery = store.hydrateDateReminderDeliveryLocked(delivery, setting)
		candidates = append(candidates, delivery)
	}
	sort.Slice(candidates, func(i, j int) bool {
		if candidates[i].DueAt.Equal(candidates[j].DueAt) {
			return candidates[i].ID < candidates[j].ID
		}
		return candidates[i].DueAt.Before(candidates[j].DueAt)
	})
	if len(candidates) > limit {
		candidates = candidates[:limit]
	}
	claimed := make([]domain.DateReminderDelivery, 0, len(candidates))
	for _, delivery := range candidates {
		next, err := domain.ClaimDateReminderDelivery(delivery, claimToken, now, claimTTL)
		if err != nil {
			return nil, err
		}
		store.dateReminderDeliveries[next.ID] = next
		claimed = append(claimed, next)
	}
	return claimed, nil
}

func (store *MemoryStore) dateSettingByIDLocked(id int64) (domain.DateSetting, bool) {
	for _, setting := range store.dateSettings {
		if setting.ID == id {
			return setting, true
		}
	}
	return domain.DateSetting{}, false
}
func containsReminderRecipient(users []domain.User, id int64) bool {
	for _, user := range users {
		if user.ID == id {
			return true
		}
	}
	return false
}
func (store *MemoryStore) hydrateDateReminderDeliveryLocked(delivery domain.DateReminderDelivery, setting domain.DateSetting) domain.DateReminderDelivery {
	delivery.EntityType, delivery.EntityID, delivery.FieldKey = setting.EntityType, setting.EntityID, setting.FieldKey
	delivery.StartAt, delivery.EndAt, delivery.RemindAt = setting.StartAt, setting.EndAt, setting.RemindAt
	switch setting.EntityType {
	case "bug":
		if bug, ok := store.bugByIDLocked(setting.EntityID); ok {
			delivery.ProjectID, delivery.Title = bug.ProjectID, bug.Title
		}
	case "task":
		if task, ok := store.taskByIDLocked(setting.EntityID); ok {
			delivery.ProjectID = task.ProjectID
			delivery.Title = task.Title
		}
	case "project_version":
		if version, ok := store.versions[setting.EntityID]; ok {
			delivery.ProjectID = version.ProjectID
			delivery.Title = version.Name
		}
	case "worklog":
		if log, ok := store.taskWorkLogs[setting.EntityID]; ok {
			delivery.ProjectID = log.ProjectID
			if task, found := store.taskByIDLocked(log.TaskID); found {
				delivery.Title = task.Title
			}
		}
	}
	return delivery
}

func (store *MemoryStore) AcknowledgeDateReminderDelivery(receiverID int64, deliveryID int64, claimToken string, now time.Time, cleanupAfter time.Duration) (domain.DateReminderDelivery, error) {
	store.mu.Lock()
	defer store.mu.Unlock()
	delivery, ok := store.dateReminderDeliveries[deliveryID]
	if !ok || delivery.ReceiverID != receiverID {
		return domain.DateReminderDelivery{}, domain.ErrDateReminderClaimToken
	}
	displayed, err := domain.DisplayDateReminderDelivery(delivery, claimToken, now, cleanupAfter)
	if err != nil {
		return domain.DateReminderDelivery{}, err
	}
	store.dateReminderDeliveries[deliveryID] = displayed
	return displayed, nil
}

func (store *MemoryStore) CleanupDateReminderDeliveries(now time.Time, limit int) (int, error) {
	if now.IsZero() || limit <= 0 {
		return 0, domain.ErrInvalidDateReminderTransition
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	ids := make([]int64, 0)
	for id, delivery := range store.dateReminderDeliveries {
		if delivery.Status == domain.DateReminderDeliveryDisplayed && delivery.CleanupAt != nil && !delivery.CleanupAt.After(now) {
			ids = append(ids, id)
		}
	}
	sort.Slice(ids, func(i, j int) bool { return ids[i] < ids[j] })
	if len(ids) > limit {
		ids = ids[:limit]
	}
	for _, id := range ids {
		delete(store.dateReminderDeliveries, id)
	}
	return len(ids), nil
}

func (store *MemoryStore) ListWorkCalendarYear(year int) ([]domain.WorkCalendarDay, error) {
	if year < 1900 || year > 9999 {
		return nil, domain.ErrInvalidWorkCalendarDay
	}
	store.mu.RLock()
	defer store.mu.RUnlock()
	days := make([]domain.WorkCalendarDay, 0)
	for _, day := range store.workCalendarDays {
		if day.Year == year {
			days = append(days, day)
		}
	}
	sort.Slice(days, func(i, j int) bool { return days[i].Date < days[j].Date })
	return days, nil
}

func (store *MemoryStore) UpsertOfficialWorkCalendar(days []domain.WorkCalendarDay) ([]domain.WorkCalendarDay, error) {
	store.mu.Lock()
	defer store.mu.Unlock()
	seen := map[string]bool{}
	for _, input := range days {
		if !domain.ValidateWorkCalendarDate(input.Date, input.Year) || !domain.ValidateWorkCalendarKind(input.Kind) || input.Source != domain.WorkCalendarSourceOfficial || seen[input.Date] {
			return nil, domain.ErrInvalidWorkCalendarDay
		}
		seen[input.Date] = true
	}
	for _, input := range days {
		current := store.workCalendarDays[input.Date]
		current.Date, current.Year, current.OfficialKind = input.Date, input.Year, input.Kind
		current.Source, current.SourceRef = input.Source, input.SourceRef
		current.Kind = current.EffectiveKind()
		store.workCalendarDays[input.Date] = current
	}
	result := make([]domain.WorkCalendarDay, 0, len(days))
	for _, input := range days {
		result = append(result, store.workCalendarDays[input.Date])
	}
	sort.Slice(result, func(i, j int) bool { return result[i].Date < result[j].Date })
	return result, nil
}

func (store *MemoryStore) SetWorkCalendarOverride(date, kind string, actor domain.User) (domain.WorkCalendarDay, error) {
	if !domain.IsCompanyAdmin(actor.CompanyRole) {
		return domain.WorkCalendarDay{}, ErrUnauthorized
	}
	if !domain.ValidateWorkCalendarKind(kind) {
		return domain.WorkCalendarDay{}, domain.ErrInvalidWorkCalendarDay
	}
	parsed, err := time.Parse("2006-01-02", date)
	if err != nil || !domain.ValidateWorkCalendarDate(date, parsed.Year()) {
		return domain.WorkCalendarDay{}, domain.ErrInvalidWorkCalendarDay
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	day := store.workCalendarDays[date]
	day.Date, day.Year = date, parsed.Year()
	day.OverrideKind, day.AdminOverride, day.UpdatedBy = kind, true, actor.ID
	day.Kind = day.EffectiveKind()
	now := time.Now().UTC()
	day.UpdatedAt = &now
	store.workCalendarDays[date] = day
	return day, nil
}

func (store *MemoryStore) ClearWorkCalendarOverride(date string, actor domain.User) (domain.WorkCalendarDay, error) {
	if !domain.IsCompanyAdmin(actor.CompanyRole) {
		return domain.WorkCalendarDay{}, ErrUnauthorized
	}
	parsed, err := time.Parse("2006-01-02", date)
	if err != nil || !domain.ValidateWorkCalendarDate(date, parsed.Year()) {
		return domain.WorkCalendarDay{}, domain.ErrInvalidWorkCalendarDay
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	day, ok := store.workCalendarDays[date]
	if !ok {
		return domain.WorkCalendarDay{}, ErrNotFound
	}
	day.OverrideKind, day.AdminOverride, day.UpdatedBy, day.UpdatedAt = "", false, 0, nil
	if day.OfficialKind == "" {
		delete(store.workCalendarDays, date)
		return day, nil
	}
	day.Kind = day.OfficialKind
	store.workCalendarDays[date] = day
	return day, nil
}

func (store *MemoryStore) dateReminderEntityActiveLocked(setting domain.DateSetting) bool {
	switch setting.EntityType {
	case "bug":
		bug, ok := store.bugByIDLocked(setting.EntityID)
		return ok && !dateReminderBugComplete(bug)
	case "task":
		task, ok := store.taskByIDLocked(setting.EntityID)
		return ok && !dateReminderTaskComplete(task)
	case "project_version":
		_, ok := store.versions[setting.EntityID]
		return ok
	case "worklog":
		_, ok := store.taskWorkLogs[setting.EntityID]
		return ok
	default:
		return false
	}
}

func dateReminderTaskComplete(task domain.Task) bool {
	return task.Status == domain.TaskStatusDone || task.Status == domain.TaskStatusClosed || task.Status == domain.TaskStatusCancelled
}

func (store *MemoryStore) canViewProjectLocked(user domain.User, projectID int64) bool {
	if domain.IsCompanyAdmin(user.CompanyRole) {
		return true
	}
	role := store.projectRoleLocked(projectID, user.ID)
	if role == "" {
		return false
	}
	if role == domain.ProjectRoleOwner {
		return true
	}
	matrix := store.permissionMatrices[projectID]
	allowed, configured := matrix.Grants[permissionRole(user, role)]["policy:project-view"]
	return !configured || allowed
}

func (store *MemoryStore) dateSettingEntityProjectLocked(key dateSettingKey) (int64, any, error) {
	if key.entityType == "" || key.entityID <= 0 || key.fieldKey == "" {
		return 0, nil, domain.ErrInvalidDateSetting
	}
	switch key.entityType {
	case "bug":
		if key.fieldKey != "start_date" && key.fieldKey != "due_date" && key.fieldKey != "closed_at" {
			return 0, nil, domain.ErrInvalidDateSetting
		}
		bug, ok := store.bugByIDLocked(key.entityID)
		if !ok {
			return 0, nil, ErrNotFound
		}
		return bug.ProjectID, bug, nil
	case "task":
		fieldID, custom := taskCustomDateFieldID(key.fieldKey)
		if key.fieldKey != "start_date" && key.fieldKey != "due_date" && !custom {
			return 0, nil, domain.ErrInvalidDateSetting
		}
		task, ok := store.taskByIDLocked(key.entityID)
		if !ok {
			return 0, nil, ErrNotFound
		}
		if custom {
			definition, exists := store.taskCustomFieldDefinitions[taskCustomFieldDefinitionKey(task.ProjectID, fieldID)]
			if !exists || definition.DeletedAt != nil || definition.FieldType != "date" {
				return 0, nil, domain.ErrInvalidDateSetting
			}
		}
		return task.ProjectID, task, nil
	case "project_version":
		if key.fieldKey != "release_date" {
			return 0, nil, domain.ErrInvalidDateSetting
		}
		version, ok := store.versions[key.entityID]
		if !ok {
			return 0, nil, ErrNotFound
		}
		return version.ProjectID, version, nil
	case "worklog":
		if key.fieldKey != "work_date" {
			return 0, nil, domain.ErrInvalidDateSetting
		}
		worklog, ok := store.taskWorkLogs[key.entityID]
		if !ok {
			return 0, nil, ErrNotFound
		}
		return worklog.ProjectID, worklog, nil
	default:
		return 0, nil, domain.ErrInvalidDateSetting
	}
}

func (store *MemoryStore) canEditDateSettingEntityLocked(actor domain.User, projectID int64, entity any) bool {
	switch typed := entity.(type) {
	case domain.Bug:
		return store.hasProjectPermissionLocked(actor, projectID, "field:update")
	case domain.Task:
		return store.hasProjectPermissionLocked(actor, projectID, "field:update")
	case domain.ProjectVersion:
		return store.canManageProjectLocked(actor, projectID)
	case domain.TaskWorkLog:
		return domain.IsCompanyAdmin(actor.CompanyRole) || (typed.UserID == actor.ID && store.isMemberLocked(projectID, actor.ID))
	default:
		return false
	}
}

func dateSettingCalendarDate(value string) string {
	if value == "" {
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

func (store *MemoryStore) syncDateSettingLegacyLocked(key dateSettingKey, setting domain.DateSetting, entity any) error {
	switch typed := entity.(type) {
	case domain.Bug:
		if key.fieldKey == "closed_at" {
			typed.ClosedAt = nil
			if setting.EndAt != "" {
				parsed, err := time.Parse(time.RFC3339, setting.EndAt)
				if err != nil {
					return err
				}
				typed.ClosedAt = &parsed
			}
			typed.UpdatedBy, typed.UpdatedAt = setting.SetBy, setting.UpdatedAt
			store.bugs[typed.ID] = typed
			return nil
		}
		if key.fieldKey == "start_date" {
			typed.StartDate = dateSettingCalendarDate(setting.StartAt)
		} else {
			typed.DueDate = dateSettingCalendarDate(setting.EndAt)
		}
		typed.UpdatedBy, typed.UpdatedAt = setting.SetBy, setting.UpdatedAt
		store.bugs[typed.ID] = typed
	case domain.Task:
		if fieldID, custom := taskCustomDateFieldID(key.fieldKey); custom {
			if typed.CustomFields == nil {
				typed.CustomFields = map[string]any{}
			} else {
				typed.CustomFields = cloneTaskCustomFields(typed.CustomFields)
			}
			if value := dateSettingCalendarDate(setting.EndAt); value == "" {
				delete(typed.CustomFields, fieldID)
			} else {
				typed.CustomFields[fieldID] = value
			}
			typed.UpdatedBy = setting.SetBy
			typed.UpdatedAt = setting.UpdatedAt
			store.tasks[typed.ID] = typed
			return nil
		}
		if key.fieldKey == "start_date" {
			typed.StartDate = dateSettingCalendarDate(setting.StartAt)
		} else {
			typed.DueDate = dateSettingCalendarDate(setting.EndAt)
		}
		typed.UpdatedBy = setting.SetBy
		typed.UpdatedAt = setting.UpdatedAt
		store.tasks[typed.ID] = typed
	case domain.ProjectVersion:
		typed.ReleaseDate = dateSettingCalendarDate(setting.EndAt)
		typed.UpdatedAt = setting.UpdatedAt
		store.versions[typed.ID] = typed
	case domain.TaskWorkLog:
		startDate := dateSettingCalendarDate(setting.StartAt)
		endDate := dateSettingCalendarDate(setting.EndAt)
		if startDate != "" && endDate != "" && startDate != endDate {
			return domain.ErrDateRange
		}
		if startDate != "" {
			typed.WorkDate = startDate
		} else if endDate != "" {
			typed.WorkDate = endDate
		}
		store.taskWorkLogs[typed.ID] = typed
	default:
		return domain.ErrInvalidDateSetting
	}
	return nil
}

func (store *MemoryStore) ListUsers() []domain.User {
	store.mu.RLock()
	defer store.mu.RUnlock()
	users := make([]domain.User, 0, len(store.users))
	for _, record := range store.users {
		users = append(users, record.User)
	}
	sort.Slice(users, func(left int, right int) bool {
		return users[left].ID < users[right].ID
	})
	return users
}

func (store *MemoryStore) ListUserSummaries() []domain.User {
	users := store.ListUsers()
	for index := range users {
		users[index].AvatarURL = ""
	}
	return users
}

func (store *MemoryStore) CreateUser(input CreateUserInput) (domain.User, error) {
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
	store.mu.Lock()
	defer store.mu.Unlock()
	if _, ok := store.usersByName[username]; ok {
		return domain.User{}, ErrDuplicate
	}
	var nextID int64 = 1
	for id := range store.users {
		if id >= nextID {
			nextID = id + 1
		}
	}
	user := domain.User{
		ID:          nextID,
		Username:    username,
		DisplayName: displayName,
		Email:       email,
		Status:      "active",
		CompanyRole: companyRole,
	}
	passwordHash, err := hashPassword(password)
	if err != nil {
		return domain.User{}, err
	}
	store.users[user.ID] = UserRecord{User: user, PasswordHash: passwordHash}
	store.usersByName[user.Username] = user.ID
	return user, nil
}

func (store *MemoryStore) UpdateUserStatus(userID int64, status string) (domain.User, error) {
	status = strings.TrimSpace(status)
	if !validUserStatus(status) {
		return domain.User{}, errors.New("invalid user status")
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	record, ok := store.users[userID]
	if !ok {
		return domain.User{}, ErrNotFound
	}
	record.User.Status = status
	store.users[userID] = record
	return record.User, nil
}

func (store *MemoryStore) UpdateUser(userID int64, input UpdateUserInput) (domain.User, error) {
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
	store.mu.Lock()
	defer store.mu.Unlock()
	record, ok := store.users[userID]
	if !ok {
		return domain.User{}, ErrNotFound
	}
	if existingID, ok := store.usersByName[username]; ok && existingID != userID {
		return domain.User{}, ErrDuplicate
	}
	delete(store.usersByName, record.User.Username)
	record.User.Username = username
	record.User.DisplayName = displayName
	record.User.Email = email
	record.User.CompanyRole = companyRole
	store.users[userID] = record
	store.usersByName[username] = userID
	return record.User, nil
}

func (store *MemoryStore) DeleteUser(userID int64) error {
	store.mu.Lock()
	defer store.mu.Unlock()
	record, ok := store.users[userID]
	if !ok {
		return ErrNotFound
	}
	delete(store.usersByName, record.User.Username)
	delete(store.users, userID)
	return nil
}

func (store *MemoryStore) UpdateUserDisplayName(userID int64, displayName string) (domain.User, error) {
	displayName = strings.TrimSpace(displayName)
	if displayName == "" {
		return domain.User{}, errors.New("display_name is required")
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	record, ok := store.users[userID]
	if !ok {
		return domain.User{}, ErrNotFound
	}
	record.User.DisplayName = displayName
	store.users[userID] = record
	return record.User, nil
}

func (store *MemoryStore) UpdateUserAvatar(userID int64, avatarURL string) (domain.User, error) {
	avatarURL, err := normalizeAvatarURL(avatarURL)
	if err != nil {
		return domain.User{}, err
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	record, ok := store.users[userID]
	if !ok {
		return domain.User{}, ErrNotFound
	}
	record.User.AvatarURL = avatarURL
	store.users[userID] = record
	return record.User, nil
}

func (store *MemoryStore) ListVisibleProjects(user domain.User) []domain.Project {
	store.mu.RLock()
	defer store.mu.RUnlock()
	projects := make([]domain.Project, 0, len(store.projects))
	for _, project := range store.projects {
		if store.canViewProjectLocked(user, project.ID) {
			projects = append(projects, project)
		}
	}
	sort.Slice(projects, func(left int, right int) bool {
		return projects[left].ID < projects[right].ID
	})
	return projects
}

func (store *MemoryStore) ProjectByID(id int64) (domain.Project, bool) {
	store.mu.RLock()
	defer store.mu.RUnlock()
	project, ok := store.projects[id]
	return project, ok
}

func (store *MemoryStore) CanViewProject(user domain.User, projectID int64) bool {
	store.mu.RLock()
	defer store.mu.RUnlock()
	return store.canViewProjectLocked(user, projectID)
}

func (store *MemoryStore) CanManageProjectMembers(user domain.User, projectID int64) bool {
	store.mu.RLock()
	defer store.mu.RUnlock()
	return store.hasProjectPermissionLocked(user, projectID, "policy:project-members")
}

func (store *MemoryStore) ListProjectApprovals(user domain.User) []domain.ProjectApproval {
	store.mu.RLock()
	defer store.mu.RUnlock()
	approvals := make([]domain.ProjectApproval, 0)
	for _, approval := range store.projectApprovals {
		if domain.IsCompanyAdmin(user.CompanyRole) || approval.ApplicantID == user.ID {
			approvals = append(approvals, approval)
		}
	}
	sort.Slice(approvals, func(left int, right int) bool {
		return approvals[left].ID > approvals[right].ID
	})
	return approvals
}

func (store *MemoryStore) CreateProjectApproval(input CreateProjectApprovalInput, applicant domain.User) (domain.ProjectApproval, error) {
	name, code, description, err := normalizeProjectApprovalInput(input)
	if err != nil {
		return domain.ProjectApproval{}, err
	}
	now := time.Now().UTC()
	store.mu.Lock()
	defer store.mu.Unlock()
	approval := domain.ProjectApproval{
		ID:          store.nextApprovalID,
		Name:        name,
		Code:        code,
		Description: description,
		ApplicantID: applicant.ID,
		Status:      domain.ProjectApprovalStatusPending,
		CreatedAt:   now,
	}
	store.nextApprovalID++
	store.projectApprovals[approval.ID] = approval
	return approval, nil
}

func (store *MemoryStore) ReviewProjectApproval(approvalID int64, input ReviewProjectApprovalInput, reviewer domain.User) (domain.ProjectApproval, domain.Project, error) {
	status := strings.TrimSpace(input.Status)
	if !validProjectApprovalReviewStatus(status) {
		return domain.ProjectApproval{}, domain.Project{}, errors.New("invalid approval status")
	}
	if !domain.IsCompanyAdmin(reviewer.CompanyRole) {
		return domain.ProjectApproval{}, domain.Project{}, ErrUnauthorized
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	approval, ok := store.projectApprovals[approvalID]
	if !ok {
		return domain.ProjectApproval{}, domain.Project{}, ErrNotFound
	}
	if approval.Status != domain.ProjectApprovalStatusPending {
		return domain.ProjectApproval{}, domain.Project{}, ErrInvalidState
	}
	applicant, ok := store.users[approval.ApplicantID]
	if !ok {
		return domain.ProjectApproval{}, domain.Project{}, ErrNotFound
	}
	now := time.Now().UTC()
	approval.Status = status
	approval.ReviewerID = reviewer.ID
	approval.ReviewComment = strings.TrimSpace(input.ReviewComment)
	approval.ReviewedAt = &now
	var project domain.Project
	if status == domain.ProjectApprovalStatusApproved {
		project = store.createProjectLocked(CreateProjectInput{
			Name:        approval.Name,
			Code:        approval.Code,
			Description: approval.Description,
		}, applicant.User, now)
		approval.ProjectID = project.ID
	}
	store.projectApprovals[approval.ID] = approval
	return approval, project, nil
}

func (store *MemoryStore) CreateProject(input CreateProjectInput, owner domain.User) (domain.Project, error) {
	name := strings.TrimSpace(input.Name)
	code := strings.TrimSpace(input.Code)
	if name == "" || code == "" {
		return domain.Project{}, errors.New("name and code are required")
	}
	imageData, err := normalizeProjectImageData(input.ImageData)
	if err != nil {
		return domain.Project{}, err
	}
	now := time.Now().UTC()
	store.mu.Lock()
	defer store.mu.Unlock()
	return store.createProjectLocked(CreateProjectInput{Name: name, Code: code, Description: input.Description, ImageData: imageData}, owner, now), nil
}

func (store *MemoryStore) createProjectLocked(input CreateProjectInput, owner domain.User, now time.Time) domain.Project {
	project := domain.Project{
		ID:          store.nextProjectID,
		Name:        strings.TrimSpace(input.Name),
		Code:        strings.ToUpper(strings.TrimSpace(input.Code)),
		Description: strings.TrimSpace(input.Description),
		ImageData:   strings.TrimSpace(input.ImageData),
		Status:      domain.ProjectStatusActive,
		OwnerID:     owner.ID,
		CreatedAt:   now,
		UpdatedAt:   now,
	}
	store.nextProjectID++
	store.projects[project.ID] = project
	member := domain.ProjectMember{
		ID:        store.nextMemberID,
		ProjectID: project.ID,
		UserID:    owner.ID,
		Role:      domain.ProjectRoleOwner,
		JoinedAt:  now,
	}
	store.nextMemberID++
	store.members[member.ID] = member
	return project
}

func (store *MemoryStore) UpdateProject(projectID int64, input UpdateProjectInput, actor domain.User) (domain.Project, error) {
	name := strings.TrimSpace(input.Name)
	code := strings.TrimSpace(input.Code)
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
	store.mu.Lock()
	defer store.mu.Unlock()
	if !store.hasProjectPermissionLocked(actor, projectID, "project:update") {
		return domain.Project{}, ErrUnauthorized
	}
	project, ok := store.projects[projectID]
	if !ok {
		return domain.Project{}, ErrNotFound
	}
	project.Name = name
	project.Code = strings.ToUpper(code)
	project.Description = strings.TrimSpace(input.Description)
	project.ImageData = imageData
	project.Status = status
	project.UpdatedAt = time.Now().UTC()
	store.projects[projectID] = project
	store.appendActivityLocked(projectID, actor.ID, "project", projectID, "updated", "", status)
	return project, nil
}

func (store *MemoryStore) DeleteProject(projectID int64, actor domain.User) (domain.Project, error) {
	store.mu.Lock()
	defer store.mu.Unlock()
	if !store.hasProjectPermissionLocked(actor, projectID, "project:delete") {
		return domain.Project{}, ErrUnauthorized
	}
	project, ok := store.projects[projectID]
	if !ok {
		return domain.Project{}, ErrNotFound
	}
	delete(store.projects, projectID)
	for id, member := range store.members {
		if member.ProjectID == projectID {
			delete(store.members, id)
		}
	}
	for id, link := range store.projectGroupProjects {
		if link.ProjectID == projectID {
			delete(store.projectGroupProjects, id)
		}
	}
	return project, nil
}

func (store *MemoryStore) AddProjectMember(input AddProjectMemberInput) (domain.ProjectMember, error) {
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
	store.mu.Lock()
	defer store.mu.Unlock()
	if _, ok := store.projects[input.ProjectID]; !ok {
		return domain.ProjectMember{}, ErrNotFound
	}
	if _, ok := store.users[input.UserID]; !ok {
		return domain.ProjectMember{}, ErrNotFound
	}
	for _, member := range store.members {
		if member.ProjectID == input.ProjectID && member.UserID == input.UserID {
			return domain.ProjectMember{}, ErrDuplicate
		}
	}
	member := domain.ProjectMember{
		ID:        store.nextMemberID,
		ProjectID: input.ProjectID,
		UserID:    input.UserID,
		Role:      role,
		JoinedAt:  time.Now().UTC(),
	}
	store.nextMemberID++
	store.members[member.ID] = member
	return member, nil
}

func (store *MemoryStore) ListProjectMembers(projectID int64) []domain.ProjectMember {
	store.mu.RLock()
	defer store.mu.RUnlock()
	members := make([]domain.ProjectMember, 0)
	for _, member := range store.members {
		if member.ProjectID == projectID {
			members = append(members, member)
		}
	}
	sort.Slice(members, func(left int, right int) bool {
		return members[left].ID < members[right].ID
	})
	return members
}

var taskCustomFieldTypes = map[string]bool{
	"single-select": true,
	"multi-select":  true,
	"person":        true,
	"number":        true,
	"date":          true,
	"text":          true,
	"multiline":     true,
	"radio":         true,
	"checkbox":      true,
}

var taskCustomFieldIDPattern = regexp.MustCompile(`^[a-z0-9][a-z0-9._-]{0,127}$`)

type CreateTaskCustomFieldDefinitionInput struct {
	Description string   `json:"description"`
	ProjectID   int64    `json:"project_id"`
	FieldID     string   `json:"field_id"`
	Title       string   `json:"title"`
	FieldType   string   `json:"field_type"`
	Options     []string `json:"options"`
}

type UpdateTaskCustomFieldDefinitionInput struct {
	Description *string  `json:"description,omitempty"`
	Title       string   `json:"title"`
	FieldType   string   `json:"field_type"`
	Options     []string `json:"options"`
}

func normalizeTaskCustomFieldDefinition(fieldID, title, fieldType string, options []string) (string, string, string, []string, error) {
	rawFieldID := fieldID
	fieldID = strings.TrimSpace(fieldID)
	title = strings.TrimSpace(title)
	fieldType = strings.TrimSpace(fieldType)
	if fieldID != rawFieldID || !taskCustomFieldIDPattern.MatchString(fieldID) || title == "" || utf8.RuneCountInString(title) > 255 || !taskCustomFieldTypes[fieldType] {
		return "", "", "", nil, ErrInvalidState
	}
	if fieldType != "single-select" && fieldType != "multi-select" && fieldType != "radio" && fieldType != "checkbox" {
		if len(options) != 0 {
			return "", "", "", nil, ErrInvalidState
		}
		return fieldID, title, fieldType, []string{}, nil
	}
	if len(options) == 0 || len(options) > 100 {
		return "", "", "", nil, ErrInvalidState
	}
	normalized := make([]string, 0, len(options))
	seen := make(map[string]bool, len(options))
	for _, option := range options {
		option = strings.TrimSpace(option)
		if option == "" || utf8.RuneCountInString(option) > 128 || seen[option] {
			return "", "", "", nil, ErrInvalidState
		}
		seen[option] = true
		normalized = append(normalized, option)
	}
	return fieldID, title, fieldType, normalized, nil
}

func taskCustomFieldDefinitionKey(projectID int64, fieldID string) string {
	return strconv.FormatInt(projectID, 10) + "\x00" + fieldID
}

func cloneTaskCustomFieldDefinition(definition domain.TaskCustomFieldDefinition) domain.TaskCustomFieldDefinition {
	definition.Options = append([]string{}, definition.Options...)
	return definition
}

func (store *MemoryStore) canManageTaskCustomFieldsLocked(actor domain.User, projectID int64) bool {
	return store.hasProjectPermissionLocked(actor, projectID, "field:manage")
}

func (store *MemoryStore) ListTaskCustomFieldDefinitions(projectID int64, actor domain.User) ([]domain.TaskCustomFieldDefinition, error) {
	store.mu.RLock()
	defer store.mu.RUnlock()
	if _, exists := store.projects[projectID]; !exists {
		return nil, ErrNotFound
	}
	if !domain.IsCompanyAdmin(actor.CompanyRole) && !store.isMemberLocked(projectID, actor.ID) {
		return nil, ErrUnauthorized
	}
	definitions := make([]domain.TaskCustomFieldDefinition, 0)
	for _, definition := range store.taskCustomFieldDefinitions {
		if definition.ProjectID == projectID && definition.DeletedAt == nil {
			definitions = append(definitions, cloneTaskCustomFieldDefinition(definition))
		}
	}
	sort.Slice(definitions, func(left, right int) bool { return definitions[left].ID < definitions[right].ID })
	return definitions, nil
}

func (store *MemoryStore) CreateTaskCustomFieldDefinition(input CreateTaskCustomFieldDefinitionInput, actor domain.User) (domain.TaskCustomFieldDefinition, error) {
	fieldID, title, fieldType, options, err := normalizeTaskCustomFieldDefinition(input.FieldID, input.Title, input.FieldType, input.Options)
	if err != nil || input.ProjectID <= 0 || utf8.RuneCountInString(input.Description) > 2000 {
		return domain.TaskCustomFieldDefinition{}, ErrInvalidState
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	if _, exists := store.projects[input.ProjectID]; !exists {
		return domain.TaskCustomFieldDefinition{}, ErrNotFound
	}
	if !store.canManageTaskCustomFieldsLocked(actor, input.ProjectID) {
		return domain.TaskCustomFieldDefinition{}, ErrUnauthorized
	}
	key := taskCustomFieldDefinitionKey(input.ProjectID, fieldID)
	if _, exists := store.taskCustomFieldDefinitions[key]; exists {
		return domain.TaskCustomFieldDefinition{}, ErrDuplicate
	}
	if reservedTaskCustomFieldName(title) || store.taskCustomFieldNameExistsLocked(input.ProjectID, title, "") {
		return domain.TaskCustomFieldDefinition{}, ErrDuplicate
	}
	now := time.Now().UTC()
	definition := domain.TaskCustomFieldDefinition{
		ID: store.nextTaskCustomFieldDefinitionID, ProjectID: input.ProjectID, FieldID: fieldID,
		Description: strings.TrimSpace(input.Description), Title: title, FieldType: fieldType, Options: options, CreatedBy: actor.ID, CreatedAt: now, UpdatedAt: now,
	}
	store.nextTaskCustomFieldDefinitionID++
	store.taskCustomFieldDefinitions[key] = definition
	store.appendActivityLocked(definition.ProjectID, actor.ID, "task_field", definition.ID, "created", "", definition.Title)
	return cloneTaskCustomFieldDefinition(definition), nil
}

func (store *MemoryStore) UpdateTaskCustomFieldDefinition(projectID int64, fieldID string, input UpdateTaskCustomFieldDefinitionInput, actor domain.User) (domain.TaskCustomFieldDefinition, error) {
	fieldID, title, fieldType, options, err := normalizeTaskCustomFieldDefinition(fieldID, input.Title, input.FieldType, input.Options)
	if err != nil || projectID <= 0 || (input.Description != nil && utf8.RuneCountInString(*input.Description) > 2000) {
		return domain.TaskCustomFieldDefinition{}, ErrInvalidState
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	if _, exists := store.projects[projectID]; !exists {
		return domain.TaskCustomFieldDefinition{}, ErrNotFound
	}
	if !store.canManageTaskCustomFieldsLocked(actor, projectID) {
		return domain.TaskCustomFieldDefinition{}, ErrUnauthorized
	}
	key := taskCustomFieldDefinitionKey(projectID, fieldID)
	definition, exists := store.taskCustomFieldDefinitions[key]
	if !exists || definition.DeletedAt != nil {
		return domain.TaskCustomFieldDefinition{}, ErrNotFound
	}
	if store.taskCustomFieldNameExistsLocked(projectID, title, fieldID) ||
		(reservedTaskCustomFieldName(title) && normalizeTaskCustomFieldName(title) != normalizeTaskCustomFieldName(definition.Title)) {
		return domain.TaskCustomFieldDefinition{}, ErrDuplicate
	}
	definition.Title, definition.FieldType, definition.Options = title, fieldType, options
	if input.Description != nil {
		definition.Description = strings.TrimSpace(*input.Description)
	}
	definition.UpdatedAt = time.Now().UTC()
	if !definition.UpdatedAt.After(definition.CreatedAt) {
		definition.UpdatedAt = definition.CreatedAt.Add(time.Nanosecond)
	}
	store.taskCustomFieldDefinitions[key] = definition
	store.appendActivityLocked(definition.ProjectID, actor.ID, "task_field", definition.ID, "updated", "", definition.Title)
	return cloneTaskCustomFieldDefinition(definition), nil
}

func (store *MemoryStore) UpdateProjectMemberRole(projectID int64, memberID int64, role string) (domain.ProjectMember, error) {
	role = strings.TrimSpace(role)
	if !validProjectRole(role) {
		return domain.ProjectMember{}, errors.New("invalid project role")
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	member, ok := store.members[memberID]
	if !ok || member.ProjectID != projectID {
		return domain.ProjectMember{}, ErrNotFound
	}
	if member.Role == domain.ProjectRoleOwner && role != domain.ProjectRoleOwner && store.ownerCountLocked(projectID) <= 1 {
		return domain.ProjectMember{}, errors.New("project must have at least one owner")
	}
	member.Role = role
	store.members[memberID] = member
	return member, nil
}

func (store *MemoryStore) RemoveProjectMember(projectID int64, memberID int64) (domain.ProjectMember, error) {
	store.mu.Lock()
	defer store.mu.Unlock()
	member, ok := store.members[memberID]
	if !ok || member.ProjectID != projectID {
		return domain.ProjectMember{}, ErrNotFound
	}
	if member.Role == domain.ProjectRoleOwner && store.ownerCountLocked(projectID) <= 1 {
		return domain.ProjectMember{}, errors.New("project must have at least one owner")
	}
	delete(store.members, memberID)
	for _, folder := range store.documentFolders {
		delete(folder.grants, memberID)
	}
	for _, grants := range store.documentCollaborators {
		delete(grants, memberID)
	}
	return member, nil
}

func (store *MemoryStore) ListModules(projectID int64) []domain.ProjectModule {
	store.mu.RLock()
	defer store.mu.RUnlock()
	modules := make([]domain.ProjectModule, 0)
	for _, module := range store.modules {
		if module.ProjectID == projectID {
			modules = append(modules, module)
		}
	}
	sort.Slice(modules, func(left int, right int) bool {
		return modules[left].SortOrder < modules[right].SortOrder || modules[left].ID < modules[right].ID
	})
	return modules
}

func (store *MemoryStore) CreateModule(input CreateModuleInput, actor domain.User) (domain.ProjectModule, error) {
	name := strings.TrimSpace(input.Name)
	if name == "" || input.ProjectID == 0 {
		return domain.ProjectModule{}, errors.New("project_id and name are required")
	}
	now := time.Now().UTC()
	store.mu.Lock()
	defer store.mu.Unlock()
	if _, ok := store.projects[input.ProjectID]; !ok {
		return domain.ProjectModule{}, ErrNotFound
	}
	for _, module := range store.modules {
		if module.ProjectID == input.ProjectID && strings.EqualFold(module.Name, name) {
			return domain.ProjectModule{}, ErrDuplicate
		}
	}
	module := domain.ProjectModule{
		ID:        store.nextModuleID,
		ProjectID: input.ProjectID,
		Name:      name,
		ParentID:  input.ParentID,
		SortOrder: input.SortOrder,
		CreatedAt: now,
		UpdatedAt: now,
	}
	store.nextModuleID++
	store.modules[module.ID] = module
	store.appendActivityLocked(input.ProjectID, actor.ID, "module", module.ID, "created", "", module.Name)
	return module, nil
}

func (store *MemoryStore) UpdateModule(projectID int64, moduleID int64, input UpdateModuleInput, actor domain.User) (domain.ProjectModule, error) {
	name := strings.TrimSpace(input.Name)
	if name == "" {
		return domain.ProjectModule{}, errors.New("name is required")
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	if !store.hasProjectPermissionLocked(actor, projectID, "policy:project-members") {
		return domain.ProjectModule{}, ErrUnauthorized
	}
	module, ok := store.modules[moduleID]
	if !ok || module.ProjectID != projectID {
		return domain.ProjectModule{}, ErrNotFound
	}
	for _, existing := range store.modules {
		if existing.ProjectID == projectID && existing.ID != moduleID && strings.EqualFold(existing.Name, name) {
			return domain.ProjectModule{}, ErrDuplicate
		}
	}
	oldName := module.Name
	module.Name = name
	module.SortOrder = input.SortOrder
	module.UpdatedAt = time.Now().UTC()
	store.modules[moduleID] = module
	store.appendActivityLocked(projectID, actor.ID, "module", module.ID, "updated", oldName, module.Name)
	return module, nil
}

func (store *MemoryStore) ListVersions(projectID int64) []domain.ProjectVersion {
	store.mu.RLock()
	defer store.mu.RUnlock()
	versions := make([]domain.ProjectVersion, 0)
	for _, version := range store.versions {
		if version.ProjectID == projectID {
			versions = append(versions, version)
		}
	}
	sort.Slice(versions, func(left int, right int) bool {
		return versions[left].ID < versions[right].ID
	})
	return versions
}

func (store *MemoryStore) CreateVersion(input CreateVersionInput, actor domain.User) (domain.ProjectVersion, error) {
	name := strings.TrimSpace(input.Name)
	if name == "" || input.ProjectID == 0 {
		return domain.ProjectVersion{}, errors.New("project_id and name are required")
	}
	now := time.Now().UTC()
	store.mu.Lock()
	defer store.mu.Unlock()
	if _, ok := store.projects[input.ProjectID]; !ok {
		return domain.ProjectVersion{}, ErrNotFound
	}
	for _, version := range store.versions {
		if version.ProjectID == input.ProjectID && strings.EqualFold(version.Name, name) {
			return domain.ProjectVersion{}, ErrDuplicate
		}
	}
	status := strings.TrimSpace(input.Status)
	if status == "" {
		status = domain.ProjectStatusActive
	}
	if input.DateSetting != nil && input.DateSetting.Version != 0 {
		return domain.ProjectVersion{}, domain.ErrVersionConflict
	}
	setting, hasSetting, err := normalizeVersionDateSetting(input.DateSetting, 1, now)
	if err != nil {
		return domain.ProjectVersion{}, err
	}
	releaseDate := strings.TrimSpace(input.ReleaseDate)
	if hasSetting {
		releaseDate = dateSettingCalendarDate(setting.EndAt)
	}
	version := domain.ProjectVersion{
		ID:          store.nextVersionID,
		ProjectID:   input.ProjectID,
		Name:        name,
		Description: strings.TrimSpace(input.Description),
		Status:      status,
		ReleaseDate: releaseDate,
		CreatedBy:   actor.ID,
		CreatedAt:   now,
		UpdatedAt:   now,
	}
	store.nextVersionID++
	store.versions[version.ID] = version
	if hasSetting {
		setting.ID = store.nextDateSettingID
		setting.EntityID = version.ID
		setting.SetBy = actor.ID
		setting.Version = 1
		store.nextDateSettingID++
		store.dateSettings[dateSettingKey{entityType: "project_version", entityID: version.ID, fieldKey: "release_date"}] = setting
	}
	store.appendActivityLocked(input.ProjectID, actor.ID, "version", version.ID, "created", "", version.Name)
	return version, nil
}

func (store *MemoryStore) UpdateVersion(projectID int64, versionID int64, input UpdateVersionInput, actor domain.User) (domain.ProjectVersion, error) {
	name := strings.TrimSpace(input.Name)
	status := strings.TrimSpace(input.Status)
	if name == "" || status == "" {
		return domain.ProjectVersion{}, errors.New("name and status are required")
	}
	if !validProjectStatus(status) {
		return domain.ProjectVersion{}, errors.New("invalid version status")
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	if !store.hasProjectPermissionLocked(actor, projectID, "policy:project-members") {
		return domain.ProjectVersion{}, ErrUnauthorized
	}
	version, ok := store.versions[versionID]
	if !ok || version.ProjectID != projectID {
		return domain.ProjectVersion{}, ErrNotFound
	}
	for _, existing := range store.versions {
		if existing.ProjectID == projectID && existing.ID != versionID && strings.EqualFold(existing.Name, name) {
			return domain.ProjectVersion{}, ErrDuplicate
		}
	}
	now := time.Now().UTC()
	setting, hasSetting, err := normalizeVersionDateSetting(input.DateSetting, versionID, now)
	if err != nil {
		return domain.ProjectVersion{}, err
	}
	key := dateSettingKey{entityType: "project_version", entityID: versionID, fieldKey: "release_date"}
	if hasSetting {
		current, exists := store.dateSettings[key]
		if exists {
			if input.DateSetting.Version != current.Version {
				return domain.ProjectVersion{}, domain.ErrVersionConflict
			}
			setting.ID = current.ID
			setting.CreatedAt = current.CreatedAt
			setting.Version = current.Version + 1
		} else {
			if input.DateSetting.Version != 0 {
				return domain.ProjectVersion{}, domain.ErrVersionConflict
			}
			setting.ID = store.nextDateSettingID
			setting.Version = 1
		}
		setting.SetBy = actor.ID
	}
	oldName := version.Name
	version.Name = name
	version.Description = strings.TrimSpace(input.Description)
	version.Status = status
	version.ReleaseDate = strings.TrimSpace(input.ReleaseDate)
	if hasSetting {
		version.ReleaseDate = dateSettingCalendarDate(setting.EndAt)
	}
	version.UpdatedAt = now
	store.versions[versionID] = version
	if hasSetting {
		if _, exists := store.dateSettings[key]; !exists {
			store.nextDateSettingID++
		}
		store.dateSettings[key] = setting
	}
	store.appendActivityLocked(projectID, actor.ID, "version", version.ID, "updated", oldName, version.Name)
	return version, nil
}

func normalizeVersionDateSetting(input *CreateDateSettingInput, entityID int64, now time.Time) (domain.DateSetting, bool, error) {
	if input == nil {
		return domain.DateSetting{}, false, nil
	}
	setting, err := domain.NormalizeDateSetting(domain.DateSettingInput{
		EntityType: "project_version", EntityID: entityID, FieldKey: "release_date",
		StartAt: input.StartAt, EndAt: input.EndAt, RemindAt: input.RemindAt, Version: input.Version,
	}, now)
	if err != nil {
		return domain.DateSetting{}, false, err
	}
	return setting, true, nil
}

func (store *MemoryStore) ListTaskLists(projectID int64) []domain.TaskList {
	store.mu.RLock()
	defer store.mu.RUnlock()
	items := make([]domain.TaskList, 0)
	for _, item := range store.taskLists {
		if item.ProjectID == projectID {
			items = append(items, item)
		}
	}
	sort.Slice(items, func(left, right int) bool {
		return items[left].ID < items[right].ID
	})
	return items
}

func (store *MemoryStore) CreateTaskList(input CreateTaskListInput, actor domain.User) (domain.TaskList, error) {
	if !store.HasProjectPermission(actor, input.ProjectID, "task:list_manage") {
		return domain.TaskList{}, ErrUnauthorized
	}
	name := strings.TrimSpace(input.Name)
	if input.ProjectID == 0 || name == "" {
		return domain.TaskList{}, errors.New("project_id and name are required")
	}
	now := time.Now().UTC()
	store.mu.Lock()
	defer store.mu.Unlock()
	if _, ok := store.projects[input.ProjectID]; !ok {
		return domain.TaskList{}, ErrNotFound
	}
	if input.ParentID < 0 {
		return domain.TaskList{}, ErrInvalidState
	}
	if input.ParentID > 0 {
		parent, ok := store.taskLists[input.ParentID]
		if !ok || parent.ProjectID != input.ProjectID {
			return domain.TaskList{}, ErrNotFound
		}
	}
	for _, item := range store.taskLists {
		if item.ProjectID == input.ProjectID && strings.EqualFold(item.Name, name) {
			return domain.TaskList{}, ErrDuplicate
		}
	}
	item := domain.TaskList{
		ID:        store.nextTaskListID,
		ProjectID: input.ProjectID,
		ParentID:  input.ParentID,
		Name:      name,
		CreatedBy: actor.ID,
		CreatedAt: now,
		UpdatedAt: now,
	}
	store.nextTaskListID++
	store.taskLists[item.ID] = item
	store.seedTaskListGroupsLocked(item, actor)
	store.appendActivityLocked(item.ProjectID, actor.ID, "task_list", item.ID, "created", "", item.Name)
	return item, nil
}

func (store *MemoryStore) UpdateTaskList(projectID int64, taskListID int64, input UpdateTaskListInput, actor domain.User) (domain.TaskList, error) {
	if !store.HasProjectPermission(actor, projectID, "task:list_manage") {
		return domain.TaskList{}, ErrUnauthorized
	}
	name := strings.TrimSpace(input.Name)
	if projectID == 0 || taskListID == 0 || name == "" {
		return domain.TaskList{}, errors.New("project_id, task_list_id and name are required")
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	item, ok := store.taskLists[taskListID]
	if !ok || item.ProjectID != projectID {
		return domain.TaskList{}, ErrNotFound
	}
	for id, other := range store.taskLists {
		if id != taskListID && other.ProjectID == projectID && strings.EqualFold(other.Name, name) {
			return domain.TaskList{}, ErrDuplicate
		}
	}
	oldName := item.Name
	item.Name = name
	item.UpdatedAt = time.Now().UTC()
	store.taskLists[taskListID] = item
	if oldName != item.Name {
		store.appendActivityLocked(projectID, actor.ID, "task_list", item.ID, "updated", oldName, item.Name)
	}
	return item, nil
}

func (store *MemoryStore) hydrateTaskFollowersLocked(task *domain.Task) {
	followers := store.taskFollowers[task.ID]
	task.FollowerIDs = make([]int64, 0, len(followers))
	for userID := range followers {
		task.FollowerIDs = append(task.FollowerIDs, userID)
	}
	task.FollowerIDs = automaticTaskFollowerIDs(*task, task.FollowerIDs)
}

func uniquePositiveIDs(ids []int64) []int64 {
	seen := make(map[int64]struct{}, len(ids))
	unique := make([]int64, 0, len(ids))
	for _, id := range ids {
		if id <= 0 {
			continue
		}
		if _, ok := seen[id]; ok {
			continue
		}
		seen[id] = struct{}{}
		unique = append(unique, id)
	}
	sort.Slice(unique, func(left, right int) bool { return unique[left] < unique[right] })
	return unique
}

func automaticTaskFollowerIDs(task domain.Task, followerIDs []int64) []int64 {
	return uniquePositiveIDs(append(followerIDs, task.CreatedBy))
}

func (store *MemoryStore) ensureAutomaticTaskFollowersLocked(task domain.Task) {
	automaticIDs := automaticTaskFollowerIDs(task, nil)
	if len(automaticIDs) == 0 {
		return
	}
	if store.taskFollowers[task.ID] == nil {
		store.taskFollowers[task.ID] = make(map[int64]domain.TaskFollower, len(automaticIDs))
	}
	for _, userID := range automaticIDs {
		store.taskFollowers[task.ID][userID] = domain.TaskFollower{TaskID: task.ID, UserID: userID, CreatedAt: task.UpdatedAt}
	}
}

func normalizeTaskDates(startDate, dueDate string, settings map[string]CreateDateSettingInput) (string, string, error) {
	startDate = strings.TrimSpace(startDate)
	dueDate = strings.TrimSpace(dueDate)
	if _, hasStartSetting := settings["start_date"]; startDate == "" && !hasStartSetting {
		startDate = time.Now().UTC().Format("2006-01-02")
	}
	if startDate != "" {
		if _, err := time.Parse(time.DateOnly, startDate); err != nil {
			return "", "", errors.New("invalid start_date")
		}
	}
	if dueDate == "" {
		return startDate, "", nil
	}
	if _, err := time.Parse(time.DateOnly, dueDate); err != nil || dueDate < startDate {
		return "", "", errors.New("due_date must not be before start_date")
	}
	return startDate, dueDate, nil
}

func normalizeCreateTaskDateSettings(inputs map[string]CreateDateSettingInput, legacyStart, legacyDue string, now time.Time) (map[string]domain.DateSetting, string, string, error) {
	if len(inputs) == 0 {
		return nil, legacyStart, legacyDue, nil
	}
	settings := make(map[string]domain.DateSetting, len(inputs))
	for key, draft := range inputs {
		_, custom := taskCustomDateFieldID(key)
		if (key != "start_date" && key != "due_date" && !custom) || draft.Version != 0 {
			return nil, "", "", domain.ErrInvalidDateSetting
		}
		setting, err := domain.NormalizeDateSetting(domain.DateSettingInput{
			EntityType: "task", EntityID: 1, FieldKey: key,
			StartAt: draft.StartAt, EndAt: draft.EndAt, RemindAt: draft.RemindAt,
		}, now)
		if err != nil {
			return nil, "", "", err
		}
		settings[key] = setting
	}
	if setting, ok := settings["start_date"]; ok {
		legacyStart = dateSettingCalendarDate(setting.StartAt)
	}
	if setting, ok := settings["due_date"]; ok {
		legacyDue = dateSettingCalendarDate(setting.EndAt)
	}
	startAt := legacyDateSettingMidnight(legacyStart)
	if setting, ok := settings["start_date"]; ok && setting.StartAt != "" {
		startAt = setting.StartAt
	}
	dueAt := legacyDateSettingMidnight(legacyDue)
	if setting, ok := settings["due_date"]; ok && setting.EndAt != "" {
		dueAt = setting.EndAt
	}
	if startAt != "" && dueAt != "" {
		start, _ := time.Parse(time.RFC3339, startAt)
		due, _ := time.Parse(time.RFC3339, dueAt)
		if due.Before(start) {
			return nil, "", "", domain.ErrDateRange
		}
	}
	return settings, legacyStart, legacyDue, nil
}

func taskCustomDateFieldID(fieldKey string) (string, bool) {
	const prefix = "custom:"
	if !strings.HasPrefix(fieldKey, prefix) {
		return "", false
	}
	fieldID := strings.TrimPrefix(fieldKey, prefix)
	return fieldID, taskCustomFieldIDPattern.MatchString(fieldID)
}

func (store *MemoryStore) ListTasks(projectID int64) []domain.Task {
	store.mu.RLock()
	defer store.mu.RUnlock()
	tasks := make([]domain.Task, 0)
	for taskID, task := range store.tasks {
		if _, deleted := store.deletedTaskIDs[taskID]; !deleted && task.ProjectID == projectID {
			store.hydrateTaskFollowersLocked(&task)
			tasks = append(tasks, task)
		}
	}
	sort.Slice(tasks, func(left int, right int) bool {
		return tasks[left].ID < tasks[right].ID
	})
	return tasks
}

func (store *MemoryStore) CreateTask(input CreateTaskInput, actor domain.User) (domain.Task, error) {
	title := strings.TrimSpace(input.Title)
	if title == "" || input.ProjectID == 0 {
		return domain.Task{}, errors.New("project_id and title are required")
	}
	startDate, dueDate, err := normalizeTaskDates(input.StartDate, input.DueDate, input.DateSettings)
	if err != nil {
		return domain.Task{}, err
	}
	now := time.Now().UTC()
	dateSettings, startDate, dueDate, err := normalizeCreateTaskDateSettings(input.DateSettings, startDate, dueDate, now)
	if err != nil {
		return domain.Task{}, err
	}
	taskType := strings.TrimSpace(input.Type)
	if taskType == "" {
		taskType = domain.TaskTypeOther
	}
	priority := strings.TrimSpace(input.Priority)
	if priority == "" {
		priority = "P2"
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	if _, ok := store.projects[input.ProjectID]; !ok {
		return domain.Task{}, ErrNotFound
	}
	if !store.hasProjectPermissionLocked(actor, input.ProjectID, "task:create") || (input.AssigneeID != 0 && !store.hasProjectPermissionLocked(actor, input.ProjectID, "task:assign")) {
		return domain.Task{}, ErrUnauthorized
	}
	fieldConfigurations := store.projectFieldConfigurationsLocked(input.ProjectID)
	if len(input.CustomFields) > 0 {
		if !store.hasProjectPermissionLocked(actor, input.ProjectID, "field:update") {
			return domain.Task{}, ErrUnauthorized
		}
		if err := validateTaskCustomFields(input.CustomFields); err != nil {
			return domain.Task{}, err
		}
		for fieldID, value := range input.CustomFields {
			def, found := store.taskCustomFieldDefinitions[taskCustomFieldDefinitionKey(input.ProjectID, fieldID)]
			if !found || def.DeletedAt != nil || !ValidTaskCreationCustomValue(def, value) {
				return domain.Task{}, ErrInvalidState
			}
		}
	}
	for key := range dateSettings {
		fieldID, custom := taskCustomDateFieldID(key)
		if !custom {
			continue
		}
		definition, exists := store.taskCustomFieldDefinitions[taskCustomFieldDefinitionKey(input.ProjectID, fieldID)]
		if !exists || definition.DeletedAt != nil || definition.FieldType != "date" {
			return domain.Task{}, domain.ErrInvalidDateSetting
		}
	}
	if input.ParentTaskID != 0 {
		parent, ok := store.taskByIDLocked(input.ParentTaskID)
		if !ok {
			return domain.Task{}, errors.New("invalid parent_task_id")
		}
		if parent.ProjectID != input.ProjectID {
			return domain.Task{}, errors.New("parent_task_id must belong to the same project")
		}
	}
	taskListID := input.TaskListID
	if !store.validTaskGroupLocked(input.ProjectID, taskListID, input.TaskGroupID, actor.ID) {
		return domain.Task{}, ErrInvalidState
	}
	if taskListID != 0 {
		taskList, ok := store.taskLists[taskListID]
		if !ok || taskList.ProjectID != input.ProjectID {
			return domain.Task{}, errors.New("invalid task_list_id")
		}
	}
	if input.AssigneeID != 0 {
		assignee, ok := store.users[input.AssigneeID]
		if !ok || (!domain.IsCompanyAdmin(assignee.User.CompanyRole) && !store.canAssignProjectUserLocked(input.ProjectID, input.AssigneeID)) {
			return domain.Task{}, ErrUnauthorized
		}
	}
	followerIDs := uniquePositiveIDs(input.FollowerIDs)
	for _, followerID := range followerIDs {
		if !store.isMemberLocked(input.ProjectID, followerID) {
			return domain.Task{}, ErrUnauthorized
		}
	}
	taskStatus := strings.TrimSpace(input.Status)
	if taskStatus == "" {
		taskStatus = domain.TaskStatusNew
	}
	var statusGroups []domain.TaskGroup
	if taskListID > 0 {
		for _, group := range store.taskGroups {
			if group.ProjectID == input.ProjectID && group.TaskListID == taskListID {
				statusGroups = append(statusGroups, group)
			}
		}
	}
	if group, found := taskCreationStatusGroup(statusGroups, input.TaskGroupID, taskStatus); found {
		input.TaskGroupID, taskStatus = group.ID, taskGroupStatus(group)
	} else {
		if err := ValidateProjectFieldValue(fieldConfigurations, "task", "status", taskStatus); err != nil {
			return domain.Task{}, err
		}
	}
	if err := ValidateProjectFieldValue(fieldConfigurations, "task", "priority", priority); err != nil {
		return domain.Task{}, err
	}
	task := domain.Task{
		ID:            store.nextTaskID,
		ProjectID:     input.ProjectID,
		ParentTaskID:  input.ParentTaskID,
		ModuleID:      input.ModuleID,
		VersionID:     input.VersionID,
		Title:         title,
		Description:   strings.TrimSpace(input.Description),
		Type:          taskType,
		Status:        taskStatus,
		Priority:      priority,
		AssigneeID:    input.AssigneeID,
		ReporterID:    actor.ID,
		StartDate:     startDate,
		DueDate:       dueDate,
		TaskListID:    taskListID,
		TaskGroupID:   input.TaskGroupID,
		EstimateHours: input.EstimateHours,
		CreatedBy:     actor.ID,
		UpdatedBy:     actor.ID,
		CreatedAt:     now,
		UpdatedAt:     now,
		CustomFields:  cloneTaskCustomFields(input.CustomFields),
	}
	applyTaskStatusSemanticTimestamps(fieldConfigurations, &task, "", now)
	if dateReminderTaskComplete(task) {
		task.CompletedAt = &now
	}
	for key, setting := range dateSettings {
		if fieldID, custom := taskCustomDateFieldID(key); custom {
			if value := dateSettingCalendarDate(setting.EndAt); value != "" {
				task.CustomFields[fieldID] = value
			}
		}
	}
	store.nextTaskID++
	store.tasks[task.ID] = task
	for key, setting := range dateSettings {
		setting.ID = store.nextDateSettingID
		setting.EntityID = task.ID
		setting.SetBy = actor.ID
		setting.Version = 1
		store.nextDateSettingID++
		store.dateSettings[dateSettingKey{entityType: "task", entityID: task.ID, fieldKey: key}] = setting
	}
	if len(followerIDs) > 0 {
		store.taskFollowers[task.ID] = make(map[int64]domain.TaskFollower, len(followerIDs))
		for _, followerID := range followerIDs {
			store.taskFollowers[task.ID][followerID] = domain.TaskFollower{TaskID: task.ID, UserID: followerID, CreatedAt: now}
		}
	}
	store.ensureAutomaticTaskFollowersLocked(task)
	store.hydrateTaskFollowersLocked(&task)
	store.appendActivityLocked(input.ProjectID, actor.ID, "task", task.ID, "created", "", task.Title)
	if task.AssigneeID != 0 {
		store.appendActivityLocked(input.ProjectID, actor.ID, "task", task.ID, "assignee_changed", "", formatID(task.AssigneeID))
		store.appendNotificationLocked(task.AssigneeID, "任务指派", "你被指派任务："+task.Title, "task", task.ID, actor.ID)
	}
	return task, nil
}

func (store *MemoryStore) TaskByID(id int64) (domain.Task, bool) {
	store.mu.RLock()
	defer store.mu.RUnlock()
	task, ok := store.taskByIDLocked(id)
	if ok {
		store.hydrateTaskFollowersLocked(&task)
	}
	return task, ok
}

func (store *MemoryStore) taskByIDLocked(id int64) (domain.Task, bool) {
	if _, deleted := store.deletedTaskIDs[id]; deleted {
		return domain.Task{}, false
	}
	task, ok := store.tasks[id]
	return task, ok
}

func (store *MemoryStore) UpdateTask(taskID int64, input UpdateTaskInput, actor domain.User) (domain.Task, error) {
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
	store.mu.Lock()
	defer store.mu.Unlock()
	task, ok := store.taskByIDLocked(taskID)
	if !ok {
		return domain.Task{}, ErrNotFound
	}
	if input.KeepAssignee {
		input.AssigneeID = task.AssigneeID
	}
	grants, err := store.projectPermissionsLocked(actor, task.ProjectID)
	if err != nil || !grants["field:update"] || (input.AssigneeID != task.AssigneeID && !grants["task:assign"]) {
		return domain.Task{}, ErrUnauthorized
	}
	if err := store.validateProjectFieldValueChangeLocked(task.ProjectID, "task", "priority", task.Priority, priority); err != nil {
		return domain.Task{}, err
	}
	if input.AssigneeID != task.AssigneeID && input.AssigneeID != 0 && !store.canAssignProjectUserLocked(task.ProjectID, input.AssigneeID) {
		return domain.Task{}, ErrUnauthorized
	}
	before := task
	oldAssignee := task.AssigneeID
	task.ModuleID = input.ModuleID
	task.VersionID = input.VersionID
	task.Title = title
	task.Description = strings.TrimSpace(input.Description)
	task.Type = taskType
	task.Priority = priority
	task.AssigneeID = input.AssigneeID
	task.UpdatedBy = actor.ID
	task.UpdatedAt = time.Now().UTC()
	store.tasks[task.ID] = task
	store.ensureAutomaticTaskFollowersLocked(task)
	appendTaskFieldActivity(before, task, actor, nil, store.appendActivityLocked)
	if oldAssignee != task.AssigneeID {
		store.appendActivityLocked(task.ProjectID, actor.ID, "task", task.ID, "assignee_changed", formatID(oldAssignee), formatID(task.AssigneeID))
		if task.AssigneeID != 0 {
			store.appendNotificationLocked(task.AssigneeID, "任务指派", "你被指派任务："+task.Title, "task", task.ID, actor.ID)
		}
	}
	store.hydrateTaskFollowersLocked(&task)
	return task, nil
}

func validTaskInlineDate(value, field string) (string, error) {
	value = strings.TrimSpace(value)
	if value == "" {
		return "", nil
	}
	parsed, err := time.Parse("2006-01-02", value)
	if err != nil {
		return "", errors.New("invalid " + field)
	}
	return parsed.Format("2006-01-02"), nil
}

func validTaskCustomFieldValue(value any) bool {
	switch typed := value.(type) {
	case nil, bool, float64:
		return true
	case string:
		return len(typed) <= 4096
	case []any:
		if len(typed) > 100 {
			return false
		}
		for _, item := range typed {
			if !validTaskCustomFieldValue(item) {
				return false
			}
		}
		return true
	default:
		return false
	}
}

func cloneTaskCustomFields(values map[string]any) map[string]any {
	if len(values) == 0 {
		return map[string]any{}
	}
	encoded, err := json.Marshal(values)
	if err != nil {
		return map[string]any{}
	}
	cloned := map[string]any{}
	if json.Unmarshal(encoded, &cloned) != nil {
		return map[string]any{}
	}
	return cloned
}

func validateTaskCustomFields(values map[string]any) error {
	if len(values) > 100 {
		return errors.New("too many custom fields")
	}
	for key, value := range values {
		if len(strings.TrimSpace(key)) == 0 || len(key) > 128 || !validTaskCustomFieldValue(value) {
			return errors.New("invalid custom fields")
		}
	}
	return nil
}

func (store *MemoryStore) UpdateTaskFields(taskID int64, input UpdateTaskFieldsInput, actor domain.User) (domain.Task, error) {
	if input.Status == nil && input.AssigneeID == nil && input.StartDate == nil && input.DueDate == nil && input.Priority == nil && input.TaskListID == nil && input.Description == nil && input.FollowerIDs == nil && input.CustomFields == nil {
		return domain.Task{}, errors.New("no task fields supplied")
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	task, ok := store.taskByIDLocked(taskID)
	if !ok {
		return domain.Task{}, ErrNotFound
	}
	input.StartDate, input.DueDate = changedWorkItemDates(task.StartDate, task.DueDate, input.StartDate, input.DueDate)
	if (input.StartDate != nil || input.DueDate != nil) && !store.canEditWorkItemDatesLocked(actor, task.ProjectID, task.CreatedBy, task.AssigneeID) {
		return domain.Task{}, ErrUnauthorized
	}
	if !store.hasProjectPermissionLocked(actor, task.ProjectID, "field:update") {
		return domain.Task{}, ErrUnauthorized
	}
	startDate, dueDate := task.StartDate, task.DueDate
	var err error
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
	if input.Move != nil {
		if !input.Move.matchesTask(task, input) {
			return domain.Task{}, ErrInvalidState
		}
		if err := store.checkListMoveLocked("task", *input.Move); err != nil {
			return domain.Task{}, err
		}
		statusGroup = store.taskGroups[input.Move.ToGroupID]
	} else if input.Status != nil {
		if task.TaskGroupID > 0 || strings.HasPrefix(*input.Status, "group:") {
			if input.TaskListID != nil && *input.TaskListID != task.TaskListID {
				return domain.Task{}, ErrInvalidState
			}
			statusGroup, err = store.selectedTaskStatusGroupLocked(task, strings.TrimSpace(*input.Status))
			if err != nil {
				return domain.Task{}, err
			}
			if !workflowAllows(store.groupWorkflowLocked(task.ProjectID, "task"), task.TaskGroupID, statusGroup.ID) {
				return domain.Task{}, ErrInvalidState
			}
		} else if err := store.validateTaskStatusChangeLocked(task, strings.TrimSpace(*input.Status)); err != nil {
			return domain.Task{}, err
		}
	}
	if input.AssigneeID != nil && !store.hasProjectPermissionLocked(actor, task.ProjectID, "task:assign") {
		return domain.Task{}, ErrUnauthorized
	}
	if input.AssigneeID != nil && *input.AssigneeID != 0 && !store.canAssignProjectUserLocked(task.ProjectID, *input.AssigneeID) {
		return domain.Task{}, ErrUnauthorized
	}
	if input.TaskListID != nil && *input.TaskListID != 0 {
		item, found := store.taskLists[*input.TaskListID]
		if !found || item.ProjectID != task.ProjectID {
			return domain.Task{}, errors.New("invalid task_list_id")
		}
	}
	if input.Priority != nil {
		if err := store.validateProjectFieldValueChangeLocked(task.ProjectID, "task", "priority", task.Priority, strings.TrimSpace(*input.Priority)); err != nil {
			return domain.Task{}, err
		}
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
			if !store.isMemberLocked(task.ProjectID, followerID) {
				return domain.Task{}, ErrUnauthorized
			}
		}
	}
	before := task
	store.hydrateTaskFollowersLocked(&before)
	oldStatus, oldAssignee := task.Status, task.AssigneeID
	if input.Status != nil {
		task.Status = strings.TrimSpace(*input.Status)
		if statusGroup.ID > 0 {
			task.Status = taskGroupStatus(statusGroup)
			task.TaskGroupID = statusGroup.ID
		}
	}
	if input.AssigneeID != nil {
		task.AssigneeID = *input.AssigneeID
	}
	if input.StartDate != nil {
		task.StartDate = startDate
	}
	if input.DueDate != nil {
		task.DueDate = dueDate
	}
	if input.Priority != nil {
		task.Priority = strings.TrimSpace(*input.Priority)
	}
	if input.TaskListID != nil {
		task.TaskListID = *input.TaskListID
	}
	if input.Description != nil {
		task.Description = strings.TrimSpace(*input.Description)
	}
	if input.CustomFields != nil {
		task.CustomFields = cloneTaskCustomFields(*input.CustomFields)
	}
	task.UpdatedBy, task.UpdatedAt = actor.ID, time.Now().UTC()
	groupChanged := statusGroup.ID != 0 && before.TaskGroupID != statusGroup.ID
	if groupChanged {
		if dateReminderTaskComplete(task) {
			if task.CompletedAt == nil || input.Move == nil {
				completed := task.UpdatedAt
				task.CompletedAt = &completed
			}
			store.cancelDateRemindersForEntityLocked("task", task.ID)
		} else {
			task.CompletedAt = nil
		}
		store.recordTaskFlowLocked(task.ID, oldStatus, task.Status, actor.ID)
	} else if oldStatus != task.Status {
		applyTaskStatusSemanticTimestamps(store.projectFieldConfigurationsLocked(task.ProjectID), &task, oldStatus, task.UpdatedAt)
	}
	store.tasks[task.ID] = task
	if input.FollowerIDs != nil {
		store.taskFollowers[task.ID] = make(map[int64]domain.TaskFollower, len(followerIDs))
		for _, followerID := range followerIDs {
			store.taskFollowers[task.ID][followerID] = domain.TaskFollower{TaskID: task.ID, UserID: followerID, CreatedAt: task.UpdatedAt}
		}
	}
	store.ensureAutomaticTaskFollowersLocked(task)
	if groupChanged {
		store.appendActivityLocked(task.ProjectID, actor.ID, "task", task.ID, "group_status_changed", groupActivityLabel(store.taskGroups[before.TaskGroupID].Name, oldStatus), statusGroup.Name)
		store.appendTaskStatusNotificationLocked(task, oldStatus, task.Status, actor)
	} else if oldStatus != task.Status {
		store.appendActivityLocked(task.ProjectID, actor.ID, "task", task.ID, "status_changed", oldStatus, task.Status)
		store.appendTaskStatusNotificationLocked(task, oldStatus, task.Status, actor)
	}
	if oldAssignee != task.AssigneeID {
		store.appendActivityLocked(task.ProjectID, actor.ID, "task", task.ID, "assignee_changed", formatID(oldAssignee), formatID(task.AssigneeID))
		if task.AssigneeID != 0 {
			store.appendNotificationLocked(task.AssigneeID, "任务指派", "你被指派任务："+task.Title, "task", task.ID, actor.ID)
		}
	}
	store.hydrateTaskFollowersLocked(&task)
	definitions := []domain.TaskCustomFieldDefinition{}
	for _, field := range store.taskCustomFieldDefinitions {
		if field.ProjectID == task.ProjectID {
			definitions = append(definitions, field)
		}
	}
	appendTaskFieldActivity(before, task, actor, definitions, store.appendActivityLocked)
	return task, nil
}

func (store *MemoryStore) UpdateTaskTitle(taskID int64, title string, actor domain.User) (domain.Task, error) {
	title = strings.TrimSpace(title)
	if title == "" {
		return domain.Task{}, errors.New("title is required")
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	task, ok := store.taskByIDLocked(taskID)
	if !ok {
		return domain.Task{}, ErrNotFound
	}
	if !store.hasProjectPermissionLocked(actor, task.ProjectID, "field:update") {
		return domain.Task{}, ErrUnauthorized
	}
	oldTitle := task.Title
	if oldTitle == title {
		return task, nil
	}
	task.Title = title
	task.UpdatedBy = actor.ID
	task.UpdatedAt = time.Now().UTC()
	store.tasks[task.ID] = task
	store.appendActivityLocked(task.ProjectID, actor.ID, "task", task.ID, "updated", oldTitle, title)
	return task, nil
}

func (store *MemoryStore) DeleteTask(taskID int64, actor domain.User) (domain.Task, error) {
	store.mu.Lock()
	defer store.mu.Unlock()
	task, ok := store.taskByIDLocked(taskID)
	if !ok {
		return domain.Task{}, ErrNotFound
	}
	if !store.canUpdateTaskLocked(actor, task) {
		return domain.Task{}, ErrUnauthorized
	}
	store.deletedTaskIDs[taskID] = time.Now().UTC()
	store.cancelDateRemindersForEntityLocked("task", taskID)
	store.appendActivityLocked(task.ProjectID, actor.ID, "task", task.ID, "deleted", task.Title, "")
	return task, nil
}

func (store *MemoryStore) UpdateTaskStatus(taskID int64, status string, actor domain.User) (domain.Task, error) {
	status = strings.TrimSpace(status)
	if strings.HasPrefix(status, "group:") {
		return store.updateTaskGroupStatus(taskID, status, actor)
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	task, ok := store.taskByIDLocked(taskID)
	if !ok {
		return domain.Task{}, ErrNotFound
	}
	if !store.hasProjectPermissionLocked(actor, task.ProjectID, "field:update") {
		return domain.Task{}, ErrUnauthorized
	}
	if task.TaskGroupID > 0 {
		group, err := store.selectedTaskStatusGroupLocked(task, status)
		if err != nil {
			return domain.Task{}, err
		}
		return store.applyTaskGroupStatusLocked(task, group, actor)
	}
	if err := store.validateTaskStatusChangeLocked(task, status); err != nil {
		return domain.Task{}, err
	}
	if task.Status == status {
		return task, nil
	}
	old := task.Status
	task.Status = status
	task.UpdatedBy = actor.ID
	task.UpdatedAt = time.Now().UTC()
	applyTaskStatusSemanticTimestamps(store.projectFieldConfigurationsLocked(task.ProjectID), &task, old, task.UpdatedAt)
	store.tasks[task.ID] = task
	if dateReminderTaskComplete(task) {
		store.cancelDateRemindersForEntityLocked("task", task.ID)
	}
	store.appendActivityLocked(task.ProjectID, actor.ID, "task", task.ID, "status_changed", old, status)
	store.appendTaskStatusNotificationLocked(task, old, status, actor)
	store.recordTaskFlowLocked(task.ID, old, status, actor.ID)
	return task, nil
}

func (store *MemoryStore) UpdateTaskAssignee(taskID int64, assigneeID int64, actor domain.User) (domain.Task, error) {
	store.mu.Lock()
	defer store.mu.Unlock()
	task, ok := store.taskByIDLocked(taskID)
	if !ok {
		return domain.Task{}, ErrNotFound
	}
	grants, err := store.projectPermissionsLocked(actor, task.ProjectID)
	if err != nil || !grants["field:update"] || !grants["task:assign"] {
		return domain.Task{}, ErrUnauthorized
	}
	if assigneeID != 0 && !store.canAssignProjectUserLocked(task.ProjectID, assigneeID) {
		return domain.Task{}, ErrUnauthorized
	}
	old := task.AssigneeID
	if old == assigneeID {
		store.hydrateTaskFollowersLocked(&task)
		return task, nil
	}
	task.AssigneeID = assigneeID
	task.UpdatedBy = actor.ID
	task.UpdatedAt = time.Now().UTC()
	store.tasks[task.ID] = task
	store.ensureAutomaticTaskFollowersLocked(task)
	store.appendActivityLocked(task.ProjectID, actor.ID, "task", task.ID, "assignee_changed", formatID(old), formatID(assigneeID))
	if assigneeID != 0 && assigneeID != old {
		store.appendNotificationLocked(assigneeID, "任务指派", "你被指派任务："+task.Title, "task", task.ID, actor.ID)
	}
	store.hydrateTaskFollowersLocked(&task)
	return task, nil
}

func (store *MemoryStore) ListTaskWorkLogs(taskID int64) []domain.TaskWorkLog {
	store.mu.RLock()
	defer store.mu.RUnlock()
	logs := make([]domain.TaskWorkLog, 0)
	for _, log := range store.taskWorkLogs {
		if log.TaskID == taskID {
			logs = append(logs, log)
		}
	}
	sort.Slice(logs, func(left int, right int) bool {
		return logs[left].ID < logs[right].ID
	})
	return logs
}

func (store *MemoryStore) ListVisibleTaskWorkLogs(user domain.User, query TaskWorkLogQuery) ([]domain.TaskWorkLogEntry, domain.TaskWorkLogSummary, error) {
	if err := normalizeTaskWorkLogQuery(query); err != nil {
		return nil, domain.TaskWorkLogSummary{}, err
	}
	store.mu.RLock()
	defer store.mu.RUnlock()
	if query.ProjectID != 0 && !domain.IsCompanyAdmin(user.CompanyRole) && !store.isMemberLocked(query.ProjectID, user.ID) {
		return nil, domain.TaskWorkLogSummary{}, ErrUnauthorized
	}
	entries := make([]domain.TaskWorkLogEntry, 0)
	for _, log := range store.taskWorkLogs {
		if query.ProjectID != 0 && log.ProjectID != query.ProjectID {
			continue
		}
		if query.TaskID != 0 && log.TaskID != query.TaskID {
			continue
		}
		if query.UserID != 0 && log.UserID != query.UserID {
			continue
		}
		if query.DateFrom != "" && log.WorkDate < query.DateFrom {
			continue
		}
		if query.DateTo != "" && log.WorkDate > query.DateTo {
			continue
		}
		if !domain.IsCompanyAdmin(user.CompanyRole) && !store.isMemberLocked(log.ProjectID, user.ID) {
			continue
		}
		task, ok := store.taskByIDLocked(log.TaskID)
		if !ok {
			continue
		}
		project := store.projects[log.ProjectID]
		userName := formatID(log.UserID)
		if record, ok := store.users[log.UserID]; ok {
			userName = record.User.DisplayName
		}
		entries = append(entries, domain.TaskWorkLogEntry{
			ID:          log.ID,
			ProjectID:   log.ProjectID,
			ProjectName: project.Name,
			TaskID:      log.TaskID,
			TaskTitle:   task.Title,
			UserID:      log.UserID,
			UserName:    userName,
			Minutes:     log.Minutes,
			WorkDate:    log.WorkDate,
			Description: log.Description,
			CreatedAt:   log.CreatedAt,
		})
	}
	sort.Slice(entries, func(left int, right int) bool {
		return entries[left].ID < entries[right].ID
	})
	return entries, buildTaskWorkLogSummary(entries), nil
}

func (store *MemoryStore) CreateTaskWorkLog(input CreateTaskWorkLogInput, actor domain.User) (domain.TaskWorkLog, error) {
	minutes, workDate, description, err := normalizeTaskWorkLogInput(input)
	if err != nil {
		return domain.TaskWorkLog{}, err
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	task, ok := store.taskByIDLocked(input.TaskID)
	if !ok {
		return domain.TaskWorkLog{}, ErrNotFound
	}
	if !domain.IsCompanyAdmin(actor.CompanyRole) && !store.isMemberLocked(task.ProjectID, actor.ID) {
		return domain.TaskWorkLog{}, ErrUnauthorized
	}
	log := domain.TaskWorkLog{
		ID:          store.nextTaskWorkLogID,
		ProjectID:   task.ProjectID,
		TaskID:      task.ID,
		UserID:      actor.ID,
		Minutes:     minutes,
		WorkDate:    workDate,
		Description: description,
		CreatedAt:   time.Now().UTC(),
	}
	store.nextTaskWorkLogID++
	store.taskWorkLogs[log.ID] = log
	store.appendActivityLocked(task.ProjectID, actor.ID, "task", task.ID, "work_logged", "", strconv.Itoa(minutes))
	return log, nil
}

func (store *MemoryStore) ListBugs(projectID int64) []domain.Bug {
	store.mu.RLock()
	defer store.mu.RUnlock()
	attachmentsByBugID := make(map[int64][]domain.Attachment)
	for _, attachment := range store.attachments {
		if attachment.ProjectID == projectID && attachment.TargetType == "bug" && attachment.CommentID == 0 {
			attachmentsByBugID[attachment.TargetID] = append(attachmentsByBugID[attachment.TargetID], attachment)
		}
	}
	for bugID := range attachmentsByBugID {
		sort.Slice(attachmentsByBugID[bugID], func(left int, right int) bool {
			leftAttachment := attachmentsByBugID[bugID][left]
			rightAttachment := attachmentsByBugID[bugID][right]
			if leftAttachment.CreatedAt.Equal(rightAttachment.CreatedAt) {
				return leftAttachment.ID < rightAttachment.ID
			}
			return leftAttachment.CreatedAt.Before(rightAttachment.CreatedAt)
		})
	}
	bugs := make([]domain.Bug, 0)
	for _, bug := range store.bugs {
		if bug.ProjectID == projectID {
			if _, deleted := store.deletedBugIDs[bug.ID]; deleted {
				continue
			}
			copied := cloneBug(bug)
			copied.FollowerIDs = uniquePositiveIDs(append(append([]int64{}, store.bugFollowers[bug.ID]...), bug.CreatedBy))
			copied.Attachments = append([]domain.Attachment{}, attachmentsByBugID[bug.ID]...)
			bugs = append(bugs, copied)
		}
	}
	sort.Slice(bugs, func(left int, right int) bool {
		return bugs[left].ID < bugs[right].ID
	})
	return bugs
}

func (store *MemoryStore) CreateBug(input CreateBugInput, actor domain.User) (domain.Bug, error) {
	if !store.CanCreateBug(actor, input.ProjectID) {
		return domain.Bug{}, ErrUnauthorized
	}
	title := strings.TrimSpace(input.Title)
	if title == "" || input.ProjectID == 0 {
		return domain.Bug{}, errors.New("project_id and title are required")
	}
	startDate, dueDate, err := normalizeBugDates(input.StartDate, input.DueDate)
	if err != nil {
		return domain.Bug{}, err
	}
	now := time.Now().UTC()
	severity := strings.TrimSpace(input.Severity)
	if severity == "" {
		severity = domain.BugSeverityMajor
	}
	priority := strings.TrimSpace(input.Priority)
	if priority == "" {
		priority = "P2"
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	if _, ok := store.projects[input.ProjectID]; !ok {
		return domain.Bug{}, ErrNotFound
	}
	fieldConfigurations := store.projectFieldConfigurationsLocked(input.ProjectID)
	bugType, platforms, err := normalizeConfiguredBugFixedFields(fieldConfigurations, input.Type, input.Platforms, "", nil, false)
	if err != nil {
		return domain.Bug{}, err
	}
	if err := ValidateProjectFieldValue(fieldConfigurations, "bug", "severity", severity); err != nil {
		return domain.Bug{}, err
	}
	if err := ValidateProjectFieldValue(fieldConfigurations, "bug", "priority", priority); err != nil {
		return domain.Bug{}, err
	}
	if input.AssigneeID != 0 && !store.hasProjectPermissionLocked(actor, input.ProjectID, "bug:assign") {
		return domain.Bug{}, ErrUnauthorized
	}
	if input.AssigneeID != 0 && !store.canAssignProjectUserLocked(input.ProjectID, input.AssigneeID) {
		return domain.Bug{}, ErrUnauthorized
	}
	group, err := store.bugCreationGroupLocked(input, actor)
	if err != nil {
		return domain.Bug{}, err
	}
	bug := domain.Bug{
		BugListID: input.BugListID, BugGroupID: group.ID,
		ID:                store.nextBugID,
		BugCode:           strconv.FormatInt(99999+store.nextBugID, 10),
		ProjectID:         input.ProjectID,
		ModuleID:          input.ModuleID,
		FoundVersionID:    input.FoundVersionID,
		FixedVersionID:    input.FixedVersionID,
		RelatedTaskID:     input.RelatedTaskID,
		RelatedTestCaseID: input.RelatedTestCaseID,
		Title:             title,
		Description:       strings.TrimSpace(input.Description),
		Type:              bugType,
		IsReproducible:    input.IsReproducible,
		Platforms:         platforms,
		Severity:          severity,
		Priority:          priority,
		Status:            domain.BugStatusNew,
		AssigneeID:        input.AssigneeID,
		StartDate:         startDate,
		DueDate:           dueDate,
		ReproduceSteps:    strings.TrimSpace(input.ReproduceSteps),
		ExpectedResult:    strings.TrimSpace(input.ExpectedResult),
		ActualResult:      strings.TrimSpace(input.ActualResult),
		Environment:       strings.TrimSpace(input.Environment),
		CreatedBy:         actor.ID,
		UpdatedBy:         actor.ID,
		CreatedAt:         now,
		UpdatedAt:         now,
	}
	if group.ID > 0 {
		bug.Status = bugGroupStatus(group)
		if bug.Status == domain.BugStatusFixed {
			bug.FixedAt = &now
		}
		if bug.Status == domain.BugStatusVerified {
			bug.VerifiedAt = &now
		}
		if bug.Status == domain.BugStatusClosed || bug.Status == domain.BugStatusVerified {
			bug.ClosedAt = &now
		}
	} else if err := ValidateProjectFieldValue(fieldConfigurations, "bug", "status", bug.Status); err != nil {
		return domain.Bug{}, err
	}
	store.nextBugID++
	store.bugs[bug.ID] = bug
	store.appendActivityLocked(input.ProjectID, actor.ID, "bug", bug.ID, "created", "", bug.Title)
	if bug.AssigneeID != 0 {
		store.appendActivityLocked(input.ProjectID, actor.ID, "bug", bug.ID, "assignee_changed", "", formatID(bug.AssigneeID))
		store.appendNotificationLocked(bug.AssigneeID, "BUG 指派", "你被指派 BUG："+bug.Title, "bug", bug.ID, actor.ID)
	}
	return cloneBug(bug), nil
}

func (store *MemoryStore) BugByID(id int64) (domain.Bug, bool) {
	store.mu.RLock()
	defer store.mu.RUnlock()
	bug, ok := store.bugByIDLocked(id)
	return cloneBug(bug), ok
}

func (store *MemoryStore) bugByIDLocked(id int64) (domain.Bug, bool) {
	if _, deleted := store.deletedBugIDs[id]; deleted {
		return domain.Bug{}, false
	}
	bug, ok := store.bugs[id]
	return bug, ok
}

func (store *MemoryStore) UpdateBug(bugID int64, input UpdateBugInput, actor domain.User) (domain.Bug, error) {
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
	var err error
	store.mu.Lock()
	defer store.mu.Unlock()
	bug, ok := store.bugByIDLocked(bugID)
	if !ok {
		return domain.Bug{}, ErrNotFound
	}
	input.StartDate, input.DueDate = changedWorkItemDates(bug.StartDate, bug.DueDate, input.StartDate, input.DueDate)
	if (input.StartDate != nil || input.DueDate != nil) && !store.canEditWorkItemDatesLocked(actor, bug.ProjectID, bug.CreatedBy, bug.AssigneeID) {
		return domain.Bug{}, ErrUnauthorized
	}
	if input.KeepAssignee {
		input.AssigneeID = bug.AssigneeID
	}
	grants, err := store.projectPermissionsLocked(actor, bug.ProjectID)
	if err != nil || !grants["field:update"] || (input.AssigneeID != bug.AssigneeID && !grants["bug:assign"]) {
		return domain.Bug{}, ErrUnauthorized
	}
	fieldConfigurations := store.projectFieldConfigurationsLocked(bug.ProjectID)
	bugType, platforms, err := normalizeConfiguredBugFixedFields(fieldConfigurations, input.Type, input.Platforms, bug.Type, bug.Platforms, true)
	if err != nil {
		return domain.Bug{}, err
	}
	if err := store.validateProjectFieldValueChangeLocked(bug.ProjectID, "bug", "severity", bug.Severity, severity); err != nil {
		return domain.Bug{}, err
	}
	if err := store.validateProjectFieldValueChangeLocked(bug.ProjectID, "bug", "priority", bug.Priority, priority); err != nil {
		return domain.Bug{}, err
	}
	if input.AssigneeID != bug.AssigneeID && input.AssigneeID != 0 && !store.canAssignProjectUserLocked(bug.ProjectID, input.AssigneeID) {
		return domain.Bug{}, ErrUnauthorized
	}
	startDate, dueDate, err := normalizeBugUpdateDates(bug, input)
	if err != nil {
		return domain.Bug{}, err
	}
	before := bug
	oldAssignee := bug.AssigneeID
	bug.ModuleID = input.ModuleID
	bug.FoundVersionID = input.FoundVersionID
	bug.FixedVersionID = input.FixedVersionID
	bug.RelatedTaskID = input.RelatedTaskID
	bug.RelatedTestCaseID = input.RelatedTestCaseID
	bug.Title = title
	bug.Description = strings.TrimSpace(input.Description)
	bug.Type = bugType
	bug.IsReproducible = input.IsReproducible
	bug.Platforms = platforms
	bug.Severity = severity
	bug.Priority = priority
	bug.AssigneeID = input.AssigneeID
	bug.StartDate = startDate
	bug.DueDate = dueDate
	bug.ReproduceSteps = strings.TrimSpace(input.ReproduceSteps)
	bug.ExpectedResult = strings.TrimSpace(input.ExpectedResult)
	bug.ActualResult = strings.TrimSpace(input.ActualResult)
	bug.UpdatedBy = actor.ID
	bug.UpdatedAt = time.Now().UTC()
	if bug.BugListID == 0 && bug.Status == domain.BugStatusNew && bug.AssigneeID != 0 && bug.AssigneeID != oldAssignee {
		if err := store.validateBugStatusChangeLocked(bug, domain.BugStatusAssigned); err != nil {
			return domain.Bug{}, err
		}
		bug.Status = domain.BugStatusAssigned
	}
	store.bugs[bug.ID] = bug
	store.syncBugLegacyDateSettingsLocked(bug)
	appendBugFieldActivity(before, bug, actor, store.appendActivityLocked)
	if oldAssignee != bug.AssigneeID {
		if bug.AssigneeID != 0 {
			store.appendNotificationLocked(bug.AssigneeID, "缺陷指派", "你被指派缺陷："+bug.Title, "bug", bug.ID, actor.ID)
		}
	}
	return cloneBug(bug), nil
}

func (store *MemoryStore) DeleteBug(bugID int64, actor domain.User) (domain.Bug, error) {
	store.mu.Lock()
	defer store.mu.Unlock()
	bug, ok := store.bugByIDLocked(bugID)
	if !ok {
		return domain.Bug{}, ErrNotFound
	}
	if !store.hasProjectPermissionLocked(actor, bug.ProjectID, "policy:bug-delete") || !store.canUpdateWorkItemLocked(actor, bug.ProjectID, bug.AssigneeID) {
		return domain.Bug{}, ErrUnauthorized
	}
	store.deletedBugIDs[bugID] = time.Now().UTC()
	store.appendActivityLocked(bug.ProjectID, actor.ID, "bug", bug.ID, "deleted", bug.Title, "")
	return cloneBug(bug), nil
}

func (store *MemoryStore) UpdateBugStatus(bugID int64, status string, actor domain.User) (domain.Bug, error) {
	return store.UpdateBugStatusAndAssignee(bugID, status, nil, actor)
}

func (store *MemoryStore) UpdateBugStatusAndAssignee(bugID int64, status string, assigneeID *int64, actor domain.User) (domain.Bug, error) {
	return store.updateBugStatusAndAssignee(bugID, status, assigneeID, actor, nil)
}

func (store *MemoryStore) MoveBugToGroup(bugID int64, move ListStatusMove, assigneeID *int64, actor domain.User) (domain.Bug, error) {
	return store.updateBugStatusAndAssignee(bugID, move.targetKey(), assigneeID, actor, &move)
}

func (store *MemoryStore) updateBugStatusAndAssignee(bugID int64, status string, assigneeID *int64, actor domain.User, move *ListStatusMove) (domain.Bug, error) {
	status = strings.TrimSpace(status)
	store.mu.Lock()
	defer store.mu.Unlock()
	bug, ok := store.bugByIDLocked(bugID)
	if !ok {
		return domain.Bug{}, ErrNotFound
	}
	if !store.hasProjectPermissionLocked(actor, bug.ProjectID, "field:update") {
		return domain.Bug{}, ErrUnauthorized
	}
	oldAssignee := bug.AssigneeID
	if assigneeID != nil {
		if !store.hasProjectPermissionLocked(actor, bug.ProjectID, "bug:assign") || (*assigneeID != 0 && !store.canAssignProjectUserLocked(bug.ProjectID, *assigneeID)) {
			return domain.Bug{}, ErrUnauthorized
		}
		bug.AssigneeID = *assigneeID
	}
	if move != nil {
		if !move.matches(bug.ProjectID, bug.BugListID, bug.BugGroupID, bug.Status) {
			return domain.Bug{}, ErrInvalidState
		}
		if err := store.checkListMoveLocked("bug", *move); err != nil {
			return domain.Bug{}, err
		}
		bug.BugListID = move.ToListID
	}
	updated := bug
	var err error
	if status != "" || assigneeID == nil {
		updated, err = store.applyBugStatusLocked(bug, status, actor)
	}
	if err == nil && move != nil {
		store.appendActivityLocked(bug.ProjectID, actor.ID, "bug", bug.ID, "bug_list_changed", formatID(move.FromListID), formatID(move.ToListID))
	}
	if err == nil && oldAssignee != updated.AssigneeID {
		updated.UpdatedAt = time.Now().UTC()
		updated.UpdatedBy = actor.ID
		store.bugs[bug.ID] = updated
		store.appendActivityLocked(bug.ProjectID, actor.ID, "bug", bug.ID, "assignee_changed", formatID(oldAssignee), formatID(updated.AssigneeID))
		if updated.AssigneeID != 0 {
			store.appendNotificationLocked(updated.AssigneeID, "BUG 指派", "你被指派 BUG："+bug.Title, "bug", bug.ID, actor.ID)
		}
	}
	return cloneBug(updated), err
}

func (store *MemoryStore) applyBugStatusLocked(bug domain.Bug, status string, actor domain.User) (domain.Bug, error) {
	if bug.BugListID > 0 {
		return store.updateBugGroupStatusLocked(bug, status, actor)
	}
	if err := store.validateBugStatusChangeLocked(bug, status); err != nil {
		return domain.Bug{}, err
	}
	if bug.Status == status {
		return cloneBug(bug), nil
	}
	old := bug.Status
	now := time.Now().UTC()
	bug.Status = status
	bug.UpdatedBy = actor.ID
	bug.UpdatedAt = now

	// Track reopen count and timestamps
	if status == domain.BugStatusReopened {
		bug.ReopenCount++
	}
	if status == domain.BugStatusFixed && old != domain.BugStatusFixed {
		fixedAt := now
		bug.FixedAt = &fixedAt
	}
	if status == domain.BugStatusVerified && old != domain.BugStatusVerified {
		verifiedAt := now
		bug.VerifiedAt = &verifiedAt
	}
	if status == domain.BugStatusClosed && old != domain.BugStatusClosed {
		closedAt := now
		bug.ClosedAt = &closedAt
	}
	if ProjectFieldStatusSemantic(store.projectFieldConfigurationsLocked(bug.ProjectID), "bug", old) == "done" && ProjectFieldStatusSemantic(store.projectFieldConfigurationsLocked(bug.ProjectID), "bug", status) != "done" {
		bug.VerifiedAt = nil
		bug.ClosedAt = nil
	}

	store.bugs[bug.ID] = bug
	store.appendActivityLocked(bug.ProjectID, actor.ID, "bug", bug.ID, "status_changed", old, status)
	store.appendBugStatusNotificationLocked(bug, old, status, actor)
	store.recordBugFlowLocked(bug.ID, old, status, actor.ID)

	// High reopen count alert
	if bug.ReopenCount > 2 && status == domain.BugStatusReopened {
		// Notify all project owners (simplified: notify bug creator)
		if bug.CreatedBy != 0 && bug.CreatedBy != actor.ID {
			store.appendNotificationLocked(bug.CreatedBy, "BUG 高风险",
				fmt.Sprintf("BUG 已被重新激活 %d 次，请关注："+bug.Title, bug.ReopenCount, actor.ID), "bug", bug.ID)
		}
	}

	return cloneBug(bug), nil
}

func (store *MemoryStore) UpdateBugAssignee(bugID int64, assigneeID int64, actor domain.User) (domain.Bug, error) {
	store.mu.Lock()
	defer store.mu.Unlock()
	bug, ok := store.bugByIDLocked(bugID)
	if !ok {
		return domain.Bug{}, ErrNotFound
	}
	grants, err := store.projectPermissionsLocked(actor, bug.ProjectID)
	if err != nil || !grants["field:update"] || !grants["bug:assign"] {
		return domain.Bug{}, ErrUnauthorized
	}
	if assigneeID != 0 && !store.canAssignProjectUserLocked(bug.ProjectID, assigneeID) {
		return domain.Bug{}, ErrUnauthorized
	}
	if bug.BugListID == 0 && bug.Status == domain.BugStatusNew && assigneeID != 0 {
		if err := store.validateBugStatusChangeLocked(bug, domain.BugStatusAssigned); err != nil {
			return domain.Bug{}, err
		}
	}
	old := bug.AssigneeID
	before := bug
	bug.AssigneeID = assigneeID
	if bug.BugListID == 0 && bug.Status == domain.BugStatusNew && assigneeID != 0 {
		bug.Status = domain.BugStatusAssigned
	}
	bug.UpdatedBy = actor.ID
	bug.UpdatedAt = time.Now().UTC()
	store.bugs[bug.ID] = bug
	appendBugFieldActivity(before, bug, actor, store.appendActivityLocked)
	if assigneeID != 0 && assigneeID != old {
		store.appendNotificationLocked(assigneeID, "BUG 指派", "你被指派 BUG："+bug.Title, "bug", bug.ID, actor.ID)
	}
	return cloneBug(bug), nil
}

func (store *MemoryStore) ListTestCases(projectID int64) []domain.TestCase {
	store.mu.RLock()
	defer store.mu.RUnlock()
	cases := make([]domain.TestCase, 0)
	for _, testCase := range store.testCases {
		if testCase.ProjectID == projectID {
			cases = append(cases, testCase)
		}
	}
	sort.Slice(cases, func(left int, right int) bool {
		return cases[left].ID < cases[right].ID
	})
	return cases
}

func (store *MemoryStore) CreateTestCase(input CreateTestCaseInput, actor domain.User) (domain.TestCase, []domain.TestCaseStep, error) {
	store.mu.Lock()
	defer store.mu.Unlock()
	return store.createTestCaseLocked(input, actor)
}

func (store *MemoryStore) createTestCaseLocked(input CreateTestCaseInput, actor domain.User) (domain.TestCase, []domain.TestCaseStep, error) {
	title := strings.TrimSpace(input.Title)
	if input.ProjectID == 0 || title == "" {
		return domain.TestCase{}, nil, errors.New("project_id and title are required")
	}
	if len(input.Steps) == 0 {
		return domain.TestCase{}, nil, errors.New("at least one test step is required")
	}
	now := time.Now().UTC()
	priority := strings.TrimSpace(input.Priority)
	if priority == "" {
		priority = "P2"
	}
	caseType := strings.TrimSpace(input.CaseType)
	if caseType == "" {
		caseType = "functional"
	}
	source := strings.TrimSpace(input.Source)
	if source == "" {
		source = domain.TestCaseSourceManual
	}
	if _, ok := store.projects[input.ProjectID]; !ok {
		return domain.TestCase{}, nil, ErrNotFound
	}
	if input.AssigneeID != 0 && !store.canAssignProjectUserLocked(input.ProjectID, input.AssigneeID) {
		return domain.TestCase{}, nil, ErrUnauthorized
	}
	type normalizedStep struct {
		order    int
		action   string
		expected string
	}
	normalizedSteps := make([]normalizedStep, 0, len(input.Steps))
	for index, stepInput := range input.Steps {
		action := strings.TrimSpace(stepInput.Action)
		expected := strings.TrimSpace(stepInput.ExpectedResult)
		if action == "" || expected == "" {
			return domain.TestCase{}, nil, errors.New("step action and expected_result are required")
		}
		order := stepInput.StepOrder
		if order <= 0 {
			order = index + 1
		}
		normalizedSteps = append(normalizedSteps, normalizedStep{order: order, action: action, expected: expected})
	}
	testCase := domain.TestCase{
		ImportModule:  input.ImportModule,
		ImportFeature: input.ImportFeature,
		Remark:        input.Remark,
		ID:            store.nextTestCaseID,
		ProjectID:     input.ProjectID,
		ModuleID:      input.ModuleID,
		VersionID:     input.VersionID,
		SourceTaskID:  input.SourceTaskID,
		Title:         title,
		Precondition:  strings.TrimSpace(input.Precondition),
		Priority:      priority,
		CaseType:      caseType,
		Status:        domain.TestCaseStatusDraft,
		Source:        source,
		AIJobID:       input.AIJobID,
		AssigneeID:    input.AssigneeID,
		CreatedBy:     actor.ID,
		UpdatedBy:     actor.ID,
		CreatedAt:     now,
		UpdatedAt:     now,
	}
	store.nextTestCaseID++
	store.testCases[testCase.ID] = testCase
	steps := make([]domain.TestCaseStep, 0, len(normalizedSteps))
	for _, stepInput := range normalizedSteps {
		step := domain.TestCaseStep{
			ID:             store.nextTestCaseStepID,
			TestCaseID:     testCase.ID,
			StepOrder:      stepInput.order,
			Action:         stepInput.action,
			ExpectedResult: stepInput.expected,
			CreatedAt:      now,
			UpdatedAt:      now,
		}
		store.nextTestCaseStepID++
		store.testCaseSteps[step.ID] = step
		steps = append(steps, step)
	}
	store.appendActivityLocked(input.ProjectID, actor.ID, "test_case", testCase.ID, "created", "", testCase.Title)
	if testCase.AssigneeID != 0 {
		store.appendNotificationLocked(testCase.AssigneeID, "用例指派", "你被分配测试用例："+testCase.Title, "test_case", testCase.ID, actor.ID)
	}
	return testCase, steps, nil
}

func (store *MemoryStore) TestCaseByID(id int64) (domain.TestCase, bool) {
	store.mu.RLock()
	defer store.mu.RUnlock()
	testCase, ok := store.testCases[id]
	return testCase, ok
}

func (store *MemoryStore) UpdateTestCase(testCaseID int64, input UpdateTestCaseInput, actor domain.User) (domain.TestCase, error) {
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
	store.mu.Lock()
	defer store.mu.Unlock()
	testCase, ok := store.testCases[testCaseID]
	if !ok || !testCase.VisibleTo(actor.ID) {
		return domain.TestCase{}, ErrNotFound
	}
	if !store.canManageTestCasesLocked(actor, testCase.ProjectID) {
		return domain.TestCase{}, ErrUnauthorized
	}
	if input.AssigneeID != 0 && !store.canAssignProjectUserLocked(testCase.ProjectID, input.AssigneeID) {
		return domain.TestCase{}, ErrUnauthorized
	}
	if testCase.PrivateGeneration() && input.AssigneeID != 0 && input.AssigneeID != actor.ID {
		return domain.TestCase{}, ErrInvalidState
	}
	oldTitle := testCase.Title
	oldAssignee := testCase.AssigneeID
	if input.ImportModule != nil {
		testCase.ImportModule = strings.TrimSpace(*input.ImportModule)
	}
	if input.Remark != nil {
		remark := strings.TrimSpace(*input.Remark)
		testCase.Remark = &remark
	}
	testCase.ModuleID = input.ModuleID
	testCase.VersionID = input.VersionID
	testCase.Title = title
	testCase.Precondition = strings.TrimSpace(input.Precondition)
	testCase.Priority = priority
	testCase.CaseType = caseType
	testCase.AssigneeID = input.AssigneeID
	testCase.UpdatedBy = actor.ID
	testCase.UpdatedAt = time.Now().UTC()
	store.testCases[testCase.ID] = testCase
	store.appendActivityLocked(testCase.ProjectID, actor.ID, "test_case", testCase.ID, "updated", oldTitle, testCase.Title)
	if oldAssignee != testCase.AssigneeID {
		store.appendActivityLocked(testCase.ProjectID, actor.ID, "test_case", testCase.ID, "assignee_changed", formatID(oldAssignee), formatID(testCase.AssigneeID))
		if testCase.AssigneeID != 0 {
			store.appendNotificationLocked(testCase.AssigneeID, "用例指派", "你被分配测试用例："+testCase.Title, "test_case", testCase.ID, actor.ID)
		}
	}
	return testCase, nil
}

func (store *MemoryStore) ListTestCaseSteps(testCaseID int64) []domain.TestCaseStep {
	store.mu.RLock()
	defer store.mu.RUnlock()
	steps := store.listTestCaseStepsLocked(testCaseID)
	return steps
}

func (store *MemoryStore) UpdateTestCaseSteps(testCaseID int64, input UpdateTestCaseStepsInput, actor domain.User) ([]domain.TestCaseStep, error) {
	if len(input.Steps) == 0 {
		return nil, errors.New("at least one test step is required")
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	testCase, ok := store.testCases[testCaseID]
	if !ok || !testCase.VisibleTo(actor.ID) {
		return nil, ErrNotFound
	}
	if !store.canManageTestCasesLocked(actor, testCase.ProjectID) {
		return nil, ErrUnauthorized
	}
	now := time.Now().UTC()
	for id, step := range store.testCaseSteps {
		if step.TestCaseID == testCaseID {
			delete(store.testCaseSteps, id)
		}
	}
	steps := make([]domain.TestCaseStep, 0, len(input.Steps))
	for index, stepInput := range input.Steps {
		action := strings.TrimSpace(stepInput.Action)
		expected := strings.TrimSpace(stepInput.ExpectedResult)
		if action == "" || expected == "" {
			return nil, errors.New("step action and expected_result are required")
		}
		order := stepInput.StepOrder
		if order <= 0 {
			order = index + 1
		}
		step := domain.TestCaseStep{
			ID:             store.nextTestCaseStepID,
			TestCaseID:     testCaseID,
			StepOrder:      order,
			Action:         action,
			ExpectedResult: expected,
			CreatedAt:      now,
			UpdatedAt:      now,
		}
		store.nextTestCaseStepID++
		store.testCaseSteps[step.ID] = step
		steps = append(steps, step)
	}
	testCase.UpdatedBy = actor.ID
	testCase.UpdatedAt = now
	store.testCases[testCase.ID] = testCase
	store.appendActivityLocked(testCase.ProjectID, actor.ID, "test_case", testCase.ID, "steps_updated", "", formatID(int64(len(steps))))
	return store.listTestCaseStepsLocked(testCaseID), nil
}

func (store *MemoryStore) ReviewTestCase(testCaseID int64, status string, actor domain.User) (domain.TestCase, error) {
	if !validTestCaseReviewStatus(status) {
		return domain.TestCase{}, errors.New("invalid test case status")
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	return store.reviewTestCaseLocked(testCaseID, status, actor)
}

func (store *MemoryStore) reviewTestCaseLocked(testCaseID int64, status string, actor domain.User) (domain.TestCase, error) {
	testCase, ok := store.testCases[testCaseID]
	if !ok || !testCase.VisibleTo(actor.ID) {
		return domain.TestCase{}, ErrNotFound
	}
	if !store.canManageTestCasesLocked(actor, testCase.ProjectID) {
		return domain.TestCase{}, ErrUnauthorized
	}
	if err := validateTestCaseTransition(testCase.Status, status); err != nil {
		return domain.TestCase{}, err
	}
	old := testCase.Status
	testCase.Status = status
	testCase.UpdatedBy = actor.ID
	testCase.UpdatedAt = time.Now().UTC()
	store.testCases[testCase.ID] = testCase
	store.appendActivityLocked(testCase.ProjectID, actor.ID, "test_case", testCase.ID, "reviewed", old, status)
	// Notification for review actions
	if status == domain.TestCaseStatusRejected && testCase.CreatedBy != 0 && testCase.CreatedBy != actor.ID {
		store.appendNotificationLocked(testCase.CreatedBy, "用例已驳回", "测试用例已被驳回："+testCase.Title, "test_case", testCase.ID, actor.ID)
	}
	if status == domain.TestCaseStatusApproved && testCase.CreatedBy != 0 && testCase.CreatedBy != actor.ID {
		store.appendNotificationLocked(testCase.CreatedBy, "用例已通过", "测试用例审核已通过："+testCase.Title, "test_case", testCase.ID, actor.ID)
	}
	if status == domain.TestCaseStatusPendingReview {
		// Notify testers in the project (simplified: notify creator if different from actor)
		if testCase.CreatedBy != 0 && testCase.CreatedBy != actor.ID {
			store.appendNotificationLocked(testCase.CreatedBy, "用例待审核", "测试用例已提交审核："+testCase.Title, "test_case", testCase.ID, actor.ID)
		}
	}
	return testCase, nil
}

func (store *MemoryStore) DeprecateTestCase(testCaseID int64, actor domain.User) (domain.TestCase, error) {
	store.mu.Lock()
	defer store.mu.Unlock()
	testCase, ok := store.testCases[testCaseID]
	if !ok || !testCase.VisibleTo(actor.ID) {
		return domain.TestCase{}, ErrNotFound
	}
	if testCase.Status == domain.TestCaseStatusInLibrary && !store.hasProjectPermissionLocked(actor, testCase.ProjectID, "policy:testcase-delete") {
		return domain.TestCase{}, ErrUnauthorized
	}
	if !store.canManageTestCasesLocked(actor, testCase.ProjectID) {
		return domain.TestCase{}, ErrUnauthorized
	}
	if err := validateTestCaseTransition(testCase.Status, domain.TestCaseStatusDeprecated); err != nil {
		return domain.TestCase{}, err
	}
	old := testCase.Status
	testCase.Status = domain.TestCaseStatusDeprecated
	testCase.UpdatedBy = actor.ID
	testCase.UpdatedAt = time.Now().UTC()
	store.testCases[testCase.ID] = testCase
	if old != testCase.Status {
		store.appendActivityLocked(testCase.ProjectID, actor.ID, "test_case", testCase.ID, "deprecated", old, testCase.Status)
	}
	return testCase, nil
}

func (store *MemoryStore) AssignTestCase(testCaseID int64, assigneeID int64, actor domain.User) (domain.TestCase, error) {
	store.mu.Lock()
	defer store.mu.Unlock()
	testCase, ok := store.testCases[testCaseID]
	if !ok || !testCase.VisibleTo(actor.ID) {
		return domain.TestCase{}, ErrNotFound
	}
	if !store.hasProjectPermissionLocked(actor, testCase.ProjectID, "testcase:assign") {
		return domain.TestCase{}, ErrUnauthorized
	}
	if assigneeID != 0 && !store.canAssignProjectUserLocked(testCase.ProjectID, assigneeID) {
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
		return store.copyTestCaseForExecutionLocked(testCase, store.listTestCaseStepsLocked(testCaseID), assigneeID, actor), nil
	}
	old := testCase.AssigneeID
	testCase.AssigneeID = assigneeID
	testCase.UpdatedBy = actor.ID
	testCase.UpdatedAt = time.Now().UTC()
	store.testCases[testCase.ID] = testCase
	store.appendActivityLocked(testCase.ProjectID, actor.ID, "test_case", testCase.ID, "assignee_changed", formatID(old), formatID(assigneeID))
	if assigneeID != 0 && assigneeID != old {
		store.appendCaseAssignNotificationLocked(assigneeID, testCase, actor.ID)
	}
	return testCase, nil
}

func (store *MemoryStore) CreateAIGenerationJob(input CreateAIGenerationJobInput, actor domain.User) (domain.AIGenerationJob, error) {
	if input.ProjectID == 0 {
		return domain.AIGenerationJob{}, errors.New("project_id is required")
	}
	now := time.Now().UTC()
	sourceType := strings.TrimSpace(input.SourceType)
	if sourceType == "" {
		sourceType = "requirement"
	}
	status := strings.TrimSpace(input.Status)
	if status == "" {
		status = domain.AIGenerationJobStatusRunning
	}
	startedAt := now
	store.mu.Lock()
	defer store.mu.Unlock()
	if _, ok := store.projects[input.ProjectID]; !ok {
		return domain.AIGenerationJob{}, ErrNotFound
	}
	job := domain.AIGenerationJob{
		ID:          store.nextAIJobID,
		ProjectID:   input.ProjectID,
		ModuleID:    input.ModuleID,
		VersionID:   input.VersionID,
		SourceType:  sourceType,
		SourceID:    input.SourceID,
		PromptInput: strings.TrimSpace(input.PromptInput),
		Status:      status,
		CreatedBy:   actor.ID,
		StartedAt:   &startedAt,
		CreatedAt:   now,
		UpdatedAt:   now,
	}
	store.nextAIJobID++
	store.aiGenerationJobs[job.ID] = job
	store.appendActivityLocked(input.ProjectID, actor.ID, "ai_generation_job", job.ID, "created", "", job.Status)
	return job, nil
}

func (store *MemoryStore) AIGenerationJobByID(id int64) (domain.AIGenerationJob, bool) {
	store.mu.RLock()
	defer store.mu.RUnlock()
	job, ok := store.aiGenerationJobs[id]
	return job, ok
}

func (store *MemoryStore) ListAIGenerationJobs(projectID, creatorID int64) []domain.AIGenerationJob {
	store.mu.RLock()
	defer store.mu.RUnlock()
	jobs := make([]domain.AIGenerationJob, 0)
	for _, job := range store.aiGenerationJobs {
		if job.ProjectID == projectID && job.CreatedBy == creatorID {
			jobs = append(jobs, job)
		}
	}
	sort.Slice(jobs, func(left int, right int) bool {
		return jobs[left].ID < jobs[right].ID
	})
	return jobs
}

func (store *MemoryStore) UpdateAIGenerationJobStatus(jobID int64, status string, resultSummary string, errorMessage string) (domain.AIGenerationJob, error) {
	if !validAIGenerationJobStatus(status) {
		return domain.AIGenerationJob{}, errors.New("invalid ai generation job status")
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	job, ok := store.aiGenerationJobs[jobID]
	if !ok {
		return domain.AIGenerationJob{}, ErrNotFound
	}
	old := job.Status
	now := time.Now().UTC()
	job.Status = status
	job.ResultSummary = strings.TrimSpace(resultSummary)
	job.ErrorMessage = strings.TrimSpace(errorMessage)
	job.UpdatedAt = now
	if status == domain.AIGenerationJobStatusCompleted || status == domain.AIGenerationJobStatusFailed || status == domain.AIGenerationJobStatusCanceled {
		job.FinishedAt = &now
	}
	store.aiGenerationJobs[job.ID] = job
	store.appendActivityLocked(job.ProjectID, job.CreatedBy, "ai_generation_job", job.ID, "status_changed", old, status)
	if old != status && status == domain.AIGenerationJobStatusCompleted {
		store.appendNotificationLocked(job.CreatedBy, "AI generation completed", "AI test case generation completed", "ai_generation_job", job.ID)
	}
	return job, nil
}

func (store *MemoryStore) ListTestRuns(projectID int64) []domain.TestRun {
	store.mu.RLock()
	defer store.mu.RUnlock()
	runs := make([]domain.TestRun, 0)
	for _, run := range store.testRuns {
		if run.ProjectID == projectID {
			runs = append(runs, run)
		}
	}
	sort.Slice(runs, func(left int, right int) bool {
		return runs[left].ID < runs[right].ID
	})
	return runs
}

func (store *MemoryStore) CreateTestRun(input CreateTestRunInput, actor domain.User) (domain.TestRun, error) {
	name := strings.TrimSpace(input.Name)
	if input.ProjectID == 0 || name == "" {
		return domain.TestRun{}, errors.New("project_id and name are required")
	}
	now := time.Now().UTC()
	startedAt := now
	store.mu.Lock()
	defer store.mu.Unlock()
	if _, ok := store.projects[input.ProjectID]; !ok {
		return domain.TestRun{}, ErrNotFound
	}
	run := domain.TestRun{
		ID:        store.nextTestRunID,
		ProjectID: input.ProjectID,
		VersionID: input.VersionID,
		Name:      name,
		Status:    domain.TestRunStatusRunning,
		CreatedBy: actor.ID,
		StartedAt: &startedAt,
		CreatedAt: now,
		UpdatedAt: now,
	}
	store.nextTestRunID++
	store.testRuns[run.ID] = run
	store.appendActivityLocked(run.ProjectID, actor.ID, "test_run", run.ID, "created", "", run.Name)
	return run, nil
}

func (store *MemoryStore) TestRunByID(id int64) (domain.TestRun, bool) {
	store.mu.RLock()
	defer store.mu.RUnlock()
	run, ok := store.testRuns[id]
	return run, ok
}

func (store *MemoryStore) UpdateTestRunStatus(testRunID int64, status string, actor domain.User) (domain.TestRun, error) {
	if !validTestRunStatus(status) {
		return domain.TestRun{}, errors.New("invalid test run status")
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	run, ok := store.testRuns[testRunID]
	if !ok {
		return domain.TestRun{}, ErrNotFound
	}
	if !store.canManageTestCasesLocked(actor, run.ProjectID) {
		return domain.TestRun{}, ErrUnauthorized
	}
	old := run.Status
	now := time.Now().UTC()
	run.Status = status
	run.UpdatedAt = now
	if status == domain.TestRunStatusFinished {
		finishedAt := now
		run.FinishedAt = &finishedAt
	}
	if status == domain.TestRunStatusRunning {
		run.FinishedAt = nil
	}
	store.testRuns[run.ID] = run
	store.appendActivityLocked(run.ProjectID, actor.ID, "test_run", run.ID, "status_changed", old, status)
	return run, nil
}

func (store *MemoryStore) ListTestRunResults(testRunID, viewerID int64) []domain.TestRunResult {
	store.mu.RLock()
	defer store.mu.RUnlock()
	results := make([]domain.TestRunResult, 0)
	for _, result := range store.testRunResults {
		if result.TestRunID == testRunID && store.testCases[result.TestCaseID].VisibleTo(viewerID) {
			results = append(results, result)
		}
	}
	sort.Slice(results, func(left int, right int) bool {
		return results[left].ID < results[right].ID
	})
	return results
}

func (store *MemoryStore) CreateTestRunResult(input CreateTestRunResultInput, actor domain.User) (domain.TestRunResult, error) {
	if !validTestResult(input.Result) {
		return domain.TestRunResult{}, errors.New("invalid test result")
	}
	now := time.Now().UTC()
	store.mu.Lock()
	defer store.mu.Unlock()
	run, ok := store.testRuns[input.TestRunID]
	if !ok {
		return domain.TestRunResult{}, ErrNotFound
	}
	testCase, ok := store.testCases[input.TestCaseID]
	if !ok || testCase.ProjectID != run.ProjectID || testCase.PrivateGeneration() {
		return domain.TestRunResult{}, ErrNotFound
	}
	if testCase.Status == domain.TestCaseStatusDeprecated {
		return domain.TestRunResult{}, errors.New("deprecated test case cannot be executed")
	}
	if !store.canManageTestCasesLocked(actor, run.ProjectID) && actor.ID != input.ExecutorID {
		return domain.TestRunResult{}, ErrUnauthorized
	}
	if input.ExecutorID != 0 && !store.isMemberLocked(run.ProjectID, input.ExecutorID) {
		return domain.TestRunResult{}, ErrUnauthorized
	}
	if input.BugID != 0 {
		bug, ok := store.bugByIDLocked(input.BugID)
		if !ok || bug.ProjectID != run.ProjectID {
			return domain.TestRunResult{}, ErrNotFound
		}
	}
	result := domain.TestRunResult{
		ID:           store.nextTestRunResultID,
		TestRunID:    input.TestRunID,
		TestCaseID:   input.TestCaseID,
		ExecutorID:   input.ExecutorID,
		Result:       input.Result,
		ActualResult: strings.TrimSpace(input.ActualResult),
		BugID:        input.BugID,
		ExecutedAt:   now,
		CreatedAt:    now,
		UpdatedAt:    now,
	}
	store.nextTestRunResultID++
	store.testRunResults[result.ID] = result
	store.appendActivityLocked(run.ProjectID, actor.ID, "test_run_result", result.ID, "recorded", "", result.Result)
	return result, nil
}

func (store *MemoryStore) TestRunResultByID(id int64) (domain.TestRunResult, bool) {
	store.mu.RLock()
	defer store.mu.RUnlock()
	result, ok := store.testRunResults[id]
	return result, ok
}

func (store *MemoryStore) UpdateTestRunResult(resultID int64, input UpdateTestRunResultInput, actor domain.User) (domain.TestRunResult, error) {
	if input.Result != "" && !validTestResult(input.Result) {
		return domain.TestRunResult{}, errors.New("invalid test result")
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	result, ok := store.testRunResults[resultID]
	if !ok || !store.testCases[result.TestCaseID].VisibleTo(actor.ID) {
		return domain.TestRunResult{}, ErrNotFound
	}
	run, ok := store.testRuns[result.TestRunID]
	if !ok {
		return domain.TestRunResult{}, ErrNotFound
	}
	if !store.canManageTestCasesLocked(actor, run.ProjectID) && actor.ID != result.ExecutorID {
		return domain.TestRunResult{}, ErrUnauthorized
	}
	if input.BugID != 0 {
		bug, ok := store.bugByIDLocked(input.BugID)
		if !ok || bug.ProjectID != run.ProjectID {
			return domain.TestRunResult{}, ErrNotFound
		}
	}
	old := result.Result
	if input.Result != "" {
		result.Result = input.Result
	}
	result.ActualResult = strings.TrimSpace(input.ActualResult)
	result.BugID = input.BugID
	result.ExecutedAt = time.Now().UTC()
	result.UpdatedAt = result.ExecutedAt
	store.testRunResults[result.ID] = result
	store.appendActivityLocked(run.ProjectID, actor.ID, "test_run_result", result.ID, "updated", old, result.Result)
	return result, nil
}

func (store *MemoryStore) CreateBugFromTestRunResult(resultID int64, input CreateBugFromTestRunResultInput, actor domain.User) (domain.Bug, domain.TestRunResult, error) {
	title := strings.TrimSpace(input.Title)
	if title == "" {
		return domain.Bug{}, domain.TestRunResult{}, errors.New("title is required")
	}
	now := time.Now().UTC()
	severity := strings.TrimSpace(input.Severity)
	if severity == "" {
		severity = domain.BugSeverityMajor
	}
	priority := strings.TrimSpace(input.Priority)
	if priority == "" {
		priority = "P2"
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	result, ok := store.testRunResults[resultID]
	if !ok {
		return domain.Bug{}, domain.TestRunResult{}, ErrNotFound
	}
	run, ok := store.testRuns[result.TestRunID]
	if !ok {
		return domain.Bug{}, domain.TestRunResult{}, ErrNotFound
	}
	testCase, ok := store.testCases[result.TestCaseID]
	if !ok || testCase.ProjectID != run.ProjectID || testCase.PrivateGeneration() {
		return domain.Bug{}, domain.TestRunResult{}, ErrNotFound
	}
	if result.Result != domain.TestResultFailed {
		return domain.Bug{}, domain.TestRunResult{}, ErrInvalidState
	}
	if result.BugID != 0 {
		return domain.Bug{}, domain.TestRunResult{}, ErrDuplicate
	}
	if !store.canCreateBugLocked(actor, run.ProjectID) && actor.ID != result.ExecutorID {
		return domain.Bug{}, domain.TestRunResult{}, ErrUnauthorized
	}
	if input.AssigneeID != 0 && (!store.hasProjectPermissionLocked(actor, run.ProjectID, "bug:assign") || !store.canAssignProjectUserLocked(run.ProjectID, input.AssigneeID)) {
		return domain.Bug{}, domain.TestRunResult{}, ErrUnauthorized
	}
	status := domain.BugStatusNew
	reproduceSteps := strings.TrimSpace(input.ReproduceSteps)
	if reproduceSteps == "" {
		reproduceSteps = "来自测试执行结果 #" + formatID(result.ID)
	}
	bug := domain.Bug{
		ID:                store.nextBugID,
		BugCode:           strconv.FormatInt(99999+store.nextBugID, 10),
		ProjectID:         run.ProjectID,
		ModuleID:          testCase.ModuleID,
		FoundVersionID:    run.VersionID,
		RelatedTestCaseID: result.TestCaseID,
		Title:             title,
		Description:       strings.TrimSpace(input.Description),
		Platforms:         make([]string, 0),
		Severity:          severity,
		Priority:          priority,
		Status:            status,
		AssigneeID:        input.AssigneeID,
		ReproduceSteps:    reproduceSteps,
		ExpectedResult:    strings.TrimSpace(input.ExpectedResult),
		ActualResult:      strings.TrimSpace(result.ActualResult),
		CreatedBy:         actor.ID,
		UpdatedBy:         actor.ID,
		CreatedAt:         now,
		UpdatedAt:         now,
	}
	store.nextBugID++
	store.bugs[bug.ID] = bug
	for _, attachment := range store.attachments {
		if attachment.CommentID != 0 || attachment.TargetType != "test_run_result" || attachment.TargetID != result.ID {
			continue
		}
		copied := attachment
		copied.ID = store.nextAttachmentID
		copied.TargetType = "bug"
		copied.TargetID = bug.ID
		copied.CreatedAt = now
		store.nextAttachmentID++
		store.attachments[copied.ID] = copied
		store.appendActivityLocked(run.ProjectID, actor.ID, "bug", bug.ID, "attached", "", copied.FileName)
	}
	result.BugID = bug.ID
	result.UpdatedAt = now
	store.testRunResults[result.ID] = result
	store.appendActivityLocked(run.ProjectID, actor.ID, "bug", bug.ID, "created_from_test_run_result", formatID(result.ID), bug.Title)
	store.appendActivityLocked(run.ProjectID, actor.ID, "test_run_result", result.ID, "bug_linked", "", formatID(bug.ID))
	if bug.AssigneeID != 0 {
		store.appendActivityLocked(run.ProjectID, actor.ID, "bug", bug.ID, "assignee_changed", "", formatID(bug.AssigneeID))
		store.appendNotificationLocked(bug.AssigneeID, "BUG 指派", "你被指派 BUG："+bug.Title, "bug", bug.ID, actor.ID)
	}
	return cloneBug(bug), result, nil
}

func (store *MemoryStore) ListComments(targetType string, targetID int64) []domain.Comment {
	store.mu.RLock()
	defer store.mu.RUnlock()
	comments := make([]domain.Comment, 0)
	for _, comment := range store.comments {
		if comment.TargetType == targetType && comment.TargetID == targetID {
			comment.Attachments = make([]domain.Attachment, 0)
			for _, attachment := range store.attachments {
				if attachment.CommentID == comment.ID {
					comment.Attachments = append(comment.Attachments, attachment)
				}
			}
			sort.Slice(comment.Attachments, func(left int, right int) bool {
				return comment.Attachments[left].ID < comment.Attachments[right].ID
			})
			comments = append(comments, comment)
		}
	}
	sort.Slice(comments, func(left int, right int) bool {
		return comments[left].ID < comments[right].ID
	})
	return comments
}

func (store *MemoryStore) ListProjectComments(projectID int64, targetType string) []domain.Comment {
	store.mu.RLock()
	defer store.mu.RUnlock()
	attachmentsByCommentID := make(map[int64][]domain.Attachment)
	for _, attachment := range store.attachments {
		if attachment.CommentID == 0 || attachment.ProjectID != projectID || attachment.TargetType != targetType {
			continue
		}
		attachmentsByCommentID[attachment.CommentID] = append(attachmentsByCommentID[attachment.CommentID], attachment)
	}
	for commentID := range attachmentsByCommentID {
		sort.Slice(attachmentsByCommentID[commentID], func(left int, right int) bool {
			return attachmentsByCommentID[commentID][left].ID < attachmentsByCommentID[commentID][right].ID
		})
	}
	comments := make([]domain.Comment, 0)
	for _, comment := range store.comments {
		if comment.ProjectID != projectID || comment.TargetType != targetType {
			continue
		}
		comment.Attachments = append([]domain.Attachment(nil), attachmentsByCommentID[comment.ID]...)
		if comment.Attachments == nil {
			comment.Attachments = make([]domain.Attachment, 0)
		}
		comments = append(comments, comment)
	}
	sort.Slice(comments, func(left int, right int) bool {
		return comments[left].ID < comments[right].ID
	})
	return comments
}

func (store *MemoryStore) CreateComment(input CreateCommentInput, actor domain.User) (domain.Comment, error) {
	store.mu.Lock()
	defer store.mu.Unlock()
	content := strings.TrimSpace(input.Content)
	if input.ProjectID == 0 || input.TargetID == 0 || strings.TrimSpace(input.TargetType) == "" {
		return domain.Comment{}, errors.New("project_id, target_type and target_id are required")
	}
	if content == "" && len(input.Attachments) == 0 {
		return domain.Comment{}, errors.New("comment content or attachments are required")
	}
	if !validCommentTarget(input.TargetType) {
		return domain.Comment{}, errors.New("invalid comment target type")
	}
	if !store.commentTargetExistsLocked(input.TargetType, input.TargetID, input.ProjectID) ||
		!store.testEventVisibleLocked(input.TargetType, input.TargetID, actor.ID, input.ProjectID) {
		return domain.Comment{}, ErrNotFound
	}
	if input.ParentID != 0 {
		parent, ok := store.comments[input.ParentID]
		if !ok || parent.ProjectID != input.ProjectID || parent.TargetType != input.TargetType || parent.TargetID != input.TargetID {
			return domain.Comment{}, ErrNotFound
		}
	}
	attachments := make([]domain.Attachment, len(input.Attachments))
	for index, inputAttachment := range input.Attachments {
		fileName := strings.TrimSpace(inputAttachment.FileName)
		storageKey := strings.TrimSpace(inputAttachment.StorageKey)
		if fileName == "" || inputAttachment.FileSize <= 0 || storageKey == "" {
			return domain.Comment{}, errors.New("file_name, file_size and storage_key are required")
		}
		attachments[index] = domain.Attachment{
			FileName:    fileName,
			FileSize:    inputAttachment.FileSize,
			ContentType: strings.TrimSpace(inputAttachment.ContentType),
			StorageKey:  storageKey,
		}
	}
	now := time.Now().UTC()
	comment := domain.Comment{
		ID:         store.nextCommentID,
		ParentID:   input.ParentID,
		ProjectID:  input.ProjectID,
		TargetType: input.TargetType,
		TargetID:   input.TargetID,
		AuthorID:   actor.ID,
		Content:    content,
		CreatedAt:  now,
		UpdatedAt:  now,
	}
	for index := range attachments {
		attachments[index].ID = store.nextAttachmentID + int64(index)
		attachments[index].ProjectID = input.ProjectID
		attachments[index].TargetType = input.TargetType
		attachments[index].TargetID = input.TargetID
		attachments[index].CommentID = comment.ID
		attachments[index].UploadedBy = actor.ID
		attachments[index].CreatedAt = now
	}
	store.nextCommentID++
	store.nextAttachmentID += int64(len(attachments))
	store.comments[comment.ID] = comment
	store.adjustWorkItemCommentCountLocked(comment, 1)
	for _, attachment := range attachments {
		store.attachments[attachment.ID] = attachment
	}
	store.appendActivityLocked(input.ProjectID, actor.ID, input.TargetType, input.TargetID, "commented", formatID(comment.ID), content)
	store.appendMentionNotificationsLocked(input.ProjectID, actor.ID, input.TargetType, input.TargetID, content)
	comment.Attachments = append([]domain.Attachment(nil), attachments...)
	return comment, nil
}

func (store *MemoryStore) adjustWorkItemCommentCountLocked(comment domain.Comment, change int) {
	switch comment.TargetType {
	case "task":
		if task, ok := store.tasks[comment.TargetID]; ok {
			task.CommentCount += change
			store.tasks[comment.TargetID] = task
		}
	case "bug":
		if bug, ok := store.bugs[comment.TargetID]; ok {
			bug.CommentCount += change
			store.bugs[comment.TargetID] = bug
		}
	}
}

func (store *MemoryStore) ListAttachments(targetType string, targetID int64) []domain.Attachment {
	store.mu.RLock()
	defer store.mu.RUnlock()
	attachments := make([]domain.Attachment, 0)
	for _, attachment := range store.attachments {
		if attachment.CommentID == 0 && attachment.TargetType == targetType && attachment.TargetID == targetID {
			attachments = append(attachments, attachment)
		}
	}
	sort.Slice(attachments, func(left int, right int) bool {
		return attachments[left].ID < attachments[right].ID
	})
	return attachments
}

func (store *MemoryStore) ListProjectAttachments(projectID int64, targetType string) []domain.Attachment {
	store.mu.RLock()
	defer store.mu.RUnlock()
	attachments := make([]domain.Attachment, 0)
	for _, attachment := range store.attachments {
		if attachment.ProjectID == projectID && attachment.TargetType == targetType && attachment.CommentID == 0 {
			if versions := store.documentVersions[attachment.ID]; len(versions) > 0 {
				updated := versions[len(versions)-1].ArchivedAt
				attachment.UpdatedAt = &updated
			}
			attachments = append(attachments, attachment)
		}
	}
	sort.Slice(attachments, func(left int, right int) bool { return attachments[left].ID < attachments[right].ID })
	return attachments
}

func (store *MemoryStore) CreateAttachment(input CreateAttachmentInput, actor domain.User) (domain.Attachment, error) {
	store.mu.Lock()
	defer store.mu.Unlock()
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
	if !store.commentTargetExistsLocked(input.TargetType, input.TargetID, input.ProjectID) ||
		!store.testEventVisibleLocked(input.TargetType, input.TargetID, actor.ID, input.ProjectID) {
		return domain.Attachment{}, ErrNotFound
	}
	if input.TargetType == "document" && !store.writableFolderLocked(input.ProjectID, input.DocumentPath, actor) {
		return domain.Attachment{}, ErrUnauthorized
	}
	attachment := domain.Attachment{
		DocumentPath: input.DocumentPath,
		ID:           store.nextAttachmentID,
		ProjectID:    input.ProjectID,
		TargetType:   input.TargetType,
		TargetID:     input.TargetID,
		FileName:     fileName,
		FileSize:     input.FileSize,
		ContentType:  strings.TrimSpace(input.ContentType),
		StorageKey:   storageKey,
		UploadedBy:   actor.ID,
		CreatedAt:    time.Now().UTC(),
	}
	store.nextAttachmentID++
	store.attachments[attachment.ID] = attachment
	if input.TargetType == "document" {
		store.appendActivityLocked(input.ProjectID, actor.ID, input.TargetType, attachment.ID, "document_uploaded", "", fileName)
	} else {
		store.appendActivityLocked(input.ProjectID, actor.ID, input.TargetType, input.TargetID, "attached", "", fileName)
	}
	return attachment, nil
}

func (store *MemoryStore) DeleteAttachment(attachmentID int64, actor domain.User) (domain.Attachment, error) {
	store.mu.Lock()
	defer store.mu.Unlock()
	attachment, ok := store.attachments[attachmentID]
	if !ok || (attachment.TargetType != "task" && attachment.TargetType != "bug") || attachment.CommentID != 0 {
		return domain.Attachment{}, ErrNotFound
	}
	if attachment.UploadedBy != actor.ID && !store.canManageProjectLocked(actor, attachment.ProjectID) {
		return domain.Attachment{}, ErrUnauthorized
	}
	delete(store.attachments, attachmentID)
	delete(store.documentCollaborators, attachmentID)
	delete(store.documentSubscriptions, attachmentID)
	delete(store.documentReminders, attachmentID)
	store.appendActivityLocked(attachment.ProjectID, actor.ID, attachment.TargetType, attachment.TargetID, "attachment_deleted", "", attachment.FileName)
	return attachment, nil
}

func (store *MemoryStore) AttachmentByID(id int64) (domain.Attachment, bool) {
	store.mu.RLock()
	defer store.mu.RUnlock()
	attachment, ok := store.attachments[id]
	return attachment, ok
}

func (store *MemoryStore) ListActivityLogs(projectID int64) []domain.ActivityLog {
	return store.VisibleActivityLogs(projectID, 0)
}

func (store *MemoryStore) VisibleActivityLogs(projectID, userID int64) []domain.ActivityLog {
	store.mu.RLock()
	defer store.mu.RUnlock()
	logs := make([]domain.ActivityLog, 0)
	for _, log := range store.activityLogs {
		if log.ProjectID == projectID && store.activityVisibleLocked(log, userID) {
			logs = append(logs, log)
		}
	}
	sort.Slice(logs, func(left int, right int) bool {
		return logs[left].ID < logs[right].ID
	})
	return logs
}

func (store *MemoryStore) ProjectStats(projectID int64) domain.ProjectStats {
	return store.projectStatsForViewer(projectID, 0)
}

func (store *MemoryStore) projectStatsForViewer(projectID, userID int64) domain.ProjectStats {
	store.mu.RLock()
	defer store.mu.RUnlock()
	stats := newProjectStats(projectID)
	for _, task := range store.tasks {
		if _, deleted := store.deletedTaskIDs[task.ID]; deleted || task.ProjectID != projectID {
			continue
		}
		countReportTasks(&stats, task.TaskListID, task.TaskGroupID, task.Status, 1)
	}
	for _, bug := range store.bugs {
		if _, deleted := store.deletedBugIDs[bug.ID]; deleted || bug.ProjectID != projectID {
			continue
		}
		countReportBugs(&stats, bug.BugListID, bug.BugGroupID, bug.Status, bug.Severity, 1)
	}
	for _, testCase := range store.testCases {
		if testCase.ProjectID == projectID && testCase.VisibleTo(userID) {
			countReportTestCases(&stats, testCase.SourceCaseID > 0, testCase.Status, testCase.ExecutionResult, 1)
		}
	}
	runIDs := make(map[int64]bool)
	for _, run := range store.testRuns {
		if run.ProjectID == projectID {
			stats.TestRunsTotal++
			runIDs[run.ID] = true
		}
	}
	for _, result := range store.testRunResults {
		if !runIDs[result.TestRunID] || !store.testCases[result.TestCaseID].VisibleTo(userID) {
			continue
		}
		countExecutionResults(&stats, result.Result, 1)
	}
	for _, log := range store.taskWorkLogs {
		if log.ProjectID == projectID {
			stats.WorkLogMinutesTotal += log.Minutes
		}
	}
	return stats
}

func (store *MemoryStore) ListNotifications(receiverID int64) []domain.Notification {
	store.mu.RLock()
	defer store.mu.RUnlock()
	notifications := make([]domain.Notification, 0)
	for _, notification := range store.notifications {
		if notification.ReceiverID == receiverID && store.visibleNotificationLocked(notification) {
			notifications = append(notifications, notification)
		}
	}
	sort.Slice(notifications, func(left int, right int) bool {
		return notifications[left].ID > notifications[right].ID
	})
	return notifications
}

func (store *MemoryStore) NotificationBelongsToProject(notification domain.Notification, projectID int64) bool {
	store.mu.RLock()
	defer store.mu.RUnlock()
	switch notification.TargetType {
	case "document_report":
		item, found := store.documentReports[notification.TargetID]
		return found && item.ProjectID == projectID
	case "document":
		item, found := store.attachments[notification.TargetID]
		return documentNoticeTitle(notification.Title) && found && item.TargetType == "document" && item.ProjectID == projectID
	case "document_folder":
		for k, folder := range store.documentFolders {
			if folder.ID == notification.TargetID {
				return k.projectID == projectID
			}
		}
		return false
	case "task":
		task, ok := store.taskByIDLocked(notification.TargetID)
		return ok && task.ProjectID == projectID
	case "bug":
		bug, ok := store.bugByIDLocked(notification.TargetID)
		return ok && bug.ProjectID == projectID
	case "test_case":
		testCase, ok := store.testCases[notification.TargetID]
		return ok && testCase.ProjectID == projectID
	case "ai_generation_job":
		job, ok := store.aiGenerationJobs[notification.TargetID]
		return ok && job.ProjectID == projectID
	case "test_run_result":
		result, ok := store.testRunResults[notification.TargetID]
		if !ok {
			return false
		}
		run, ok := store.testRuns[result.TestRunID]
		return ok && run.ProjectID == projectID
	default:
		return false
	}
}

func (store *MemoryStore) MarkNotificationRead(notificationID int64, receiverID int64) (domain.Notification, error) {
	store.mu.Lock()
	defer store.mu.Unlock()
	notification, ok := store.notifications[notificationID]
	if !ok {
		return domain.Notification{}, ErrNotFound
	}
	if notification.ReceiverID != receiverID {
		return domain.Notification{}, ErrUnauthorized
	}
	if !store.visibleNotificationLocked(notification) {
		return domain.Notification{}, ErrNotFound
	}
	if notification.ReadAt == nil {
		now := time.Now().UTC()
		notification.ReadAt = &now
		store.notifications[notification.ID] = notification
	}
	return notification, nil
}

func (store *MemoryStore) MarkAllNotificationsRead(receiverID int64) []domain.Notification {
	store.mu.Lock()
	defer store.mu.Unlock()
	now := time.Now().UTC()
	notifications := make([]domain.Notification, 0)
	for id, notification := range store.notifications {
		if notification.ReceiverID != receiverID || !store.visibleNotificationLocked(notification) {
			continue
		}
		if notification.ReadAt == nil {
			readAt := now
			notification.ReadAt = &readAt
			store.notifications[id] = notification
		}
		notifications = append(notifications, notification)
	}
	sort.Slice(notifications, func(left int, right int) bool {
		return notifications[left].ID > notifications[right].ID
	})
	return notifications
}

func (store *MemoryStore) CanManageProject(user domain.User, projectID int64) bool {
	store.mu.RLock()
	defer store.mu.RUnlock()
	return store.canManageProjectLocked(user, projectID)
}

func (store *MemoryStore) CanCreateTask(user domain.User, projectID int64) bool {
	store.mu.RLock()
	defer store.mu.RUnlock()
	return store.hasProjectPermissionLocked(user, projectID, "task:create")
}

func (store *MemoryStore) CanCreateBug(user domain.User, projectID int64) bool {
	store.mu.RLock()
	defer store.mu.RUnlock()
	return store.canCreateBugLocked(user, projectID)
}

func (store *MemoryStore) canCreateBugLocked(user domain.User, projectID int64) bool {
	return store.hasProjectPermissionLocked(user, projectID, "bug:create")
}

func (store *MemoryStore) CanManageTestCases(user domain.User, projectID int64) bool {
	store.mu.RLock()
	defer store.mu.RUnlock()
	return store.canManageTestCasesLocked(user, projectID)
}

func (store *MemoryStore) ListVisibleProjectGroups(user domain.User) []domain.ProjectGroupSummary {
	store.mu.RLock()
	defer store.mu.RUnlock()
	groups := make([]domain.ProjectGroupSummary, 0)
	for _, group := range store.projectGroups {
		summary, projects := store.projectGroupSummaryLocked(group, user)
		if domain.IsCompanyAdmin(user.CompanyRole) || len(projects) > 0 {
			groups = append(groups, summary)
		}
	}
	sort.Slice(groups, func(left int, right int) bool {
		return groups[left].ID < groups[right].ID
	})
	return groups
}

func (store *MemoryStore) ProjectGroupDetail(groupID int64, user domain.User) (domain.ProjectGroupSummary, []domain.Project, error) {
	store.mu.RLock()
	defer store.mu.RUnlock()
	group, ok := store.projectGroups[groupID]
	if !ok {
		return domain.ProjectGroupSummary{}, nil, ErrNotFound
	}
	summary, projects := store.projectGroupSummaryLocked(group, user)
	if !domain.IsCompanyAdmin(user.CompanyRole) && len(projects) == 0 {
		return domain.ProjectGroupSummary{}, nil, ErrUnauthorized
	}
	return summary, projects, nil
}

func (store *MemoryStore) CreateProjectGroup(input CreateProjectGroupInput, actor domain.User) (domain.ProjectGroup, error) {
	name, code, description, err := normalizeProjectGroupInput(input)
	if err != nil {
		return domain.ProjectGroup{}, err
	}
	if !domain.IsCompanyAdmin(actor.CompanyRole) {
		return domain.ProjectGroup{}, ErrUnauthorized
	}
	now := time.Now().UTC()
	store.mu.Lock()
	defer store.mu.Unlock()
	for _, existing := range store.projectGroups {
		if strings.EqualFold(existing.Code, code) {
			return domain.ProjectGroup{}, ErrDuplicate
		}
	}
	group := domain.ProjectGroup{
		ID:          store.nextProjectGroupID,
		Name:        name,
		Code:        code,
		Description: description,
		Status:      domain.ProjectStatusActive,
		OwnerID:     actor.ID,
		CreatedAt:   now,
		UpdatedAt:   now,
	}
	store.nextProjectGroupID++
	store.projectGroups[group.ID] = group
	return group, nil
}

func (store *MemoryStore) AddProjectToGroup(groupID int64, input AddProjectToGroupInput, actor domain.User) (domain.ProjectGroupProject, error) {
	if !domain.IsCompanyAdmin(actor.CompanyRole) {
		return domain.ProjectGroupProject{}, ErrUnauthorized
	}
	if input.ProjectID == 0 {
		return domain.ProjectGroupProject{}, errors.New("project_id is required")
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	if _, ok := store.projectGroups[groupID]; !ok {
		return domain.ProjectGroupProject{}, ErrNotFound
	}
	if _, ok := store.projects[input.ProjectID]; !ok {
		return domain.ProjectGroupProject{}, ErrNotFound
	}
	for _, link := range store.projectGroupProjects {
		if link.ProjectGroupID == groupID && link.ProjectID == input.ProjectID {
			return domain.ProjectGroupProject{}, ErrDuplicate
		}
	}
	link := domain.ProjectGroupProject{
		ID:             store.nextProjectGroupProjectID,
		ProjectGroupID: groupID,
		ProjectID:      input.ProjectID,
		AddedBy:        actor.ID,
		AddedAt:        time.Now().UTC(),
	}
	store.nextProjectGroupProjectID++
	store.projectGroupProjects[link.ID] = link
	return link, nil
}

func (store *MemoryStore) canAssignProjectUserLocked(projectID, userID int64) bool {
	record, found := store.users[userID]
	return found && record.User.Status == "active" && store.canViewProjectLocked(record.User, projectID)
}

func (store *MemoryStore) isMemberLocked(projectID int64, userID int64) bool {
	for _, member := range store.members {
		if member.ProjectID == projectID && member.UserID == userID {
			return true
		}
	}
	return false
}

func (store *MemoryStore) projectGroupSummaryLocked(group domain.ProjectGroup, user domain.User) (domain.ProjectGroupSummary, []domain.Project) {
	projects := make([]domain.Project, 0)
	for _, link := range store.projectGroupProjects {
		if link.ProjectGroupID != group.ID {
			continue
		}
		project, ok := store.projects[link.ProjectID]
		if !ok {
			continue
		}
		if !domain.IsCompanyAdmin(user.CompanyRole) && !store.isMemberLocked(project.ID, user.ID) {
			continue
		}
		projects = append(projects, project)
	}
	sort.Slice(projects, func(left int, right int) bool {
		return projects[left].ID < projects[right].ID
	})
	summary := domain.ProjectGroupSummary{ProjectGroup: group, ProjectCount: len(projects)}
	for _, project := range projects {
		if project.Status == domain.ProjectStatusActive {
			summary.ActiveProjectCount++
		}
		for _, task := range store.tasks {
			if task.ProjectID == project.ID && task.Status != domain.TaskStatusDone && task.Status != domain.TaskStatusClosed {
				summary.OpenTaskCount++
			}
		}
		for _, bug := range store.bugs {
			if bug.ProjectID != project.ID {
				continue
			}
			if bug.Status != domain.BugStatusVerified && bug.Status != domain.BugStatusClosed {
				summary.OpenBugCount++
			}
			if bug.Severity == domain.BugSeverityBlocker || bug.Severity == domain.BugSeverityCritical {
				summary.CriticalBugCount++
			}
		}
	}
	return summary, projects
}

func (store *MemoryStore) projectRoleLocked(projectID int64, userID int64) string {
	for _, member := range store.members {
		if member.ProjectID == projectID && member.UserID == userID {
			return member.Role
		}
	}
	return ""
}

func (store *MemoryStore) ownerCountLocked(projectID int64) int {
	count := 0
	for _, member := range store.members {
		if member.ProjectID == projectID && member.Role == domain.ProjectRoleOwner {
			count++
		}
	}
	return count
}

func (store *MemoryStore) canManageProjectLocked(user domain.User, projectID int64) bool {
	if domain.IsCompanyAdmin(user.CompanyRole) {
		return true
	}
	return store.projectRoleLocked(projectID, user.ID) == domain.ProjectRoleOwner
}

func (store *MemoryStore) canUpdateWorkItemLocked(user domain.User, projectID int64, assigneeID int64) bool {
	return store.canManageProjectLocked(user, projectID) || assigneeID == user.ID
}

func (store *MemoryStore) canManageTestCasesLocked(user domain.User, projectID int64) bool {
	if !store.hasProjectPermissionLocked(user, projectID, "policy:testcase-manage") {
		return false
	}
	if domain.IsCompanyAdmin(user.CompanyRole) {
		return true
	}
	role := store.projectRoleLocked(projectID, user.ID)
	return role == domain.ProjectRoleOwner || role == domain.ProjectRoleTester
}

func (store *MemoryStore) commentTargetExistsLocked(targetType string, targetID int64, projectID int64) bool {
	switch targetType {
	case "document":
		_, ok := store.projects[projectID]
		return ok && targetID == projectID
	case "task":
		task, ok := store.taskByIDLocked(targetID)
		return ok && task.ProjectID == projectID
	case "bug":
		bug, ok := store.bugByIDLocked(targetID)
		return ok && bug.ProjectID == projectID
	case "test_case":
		testCase, ok := store.testCases[targetID]
		return ok && testCase.ProjectID == projectID
	case "test_run_result":
		result, ok := store.testRunResults[targetID]
		if !ok {
			return false
		}
		run, ok := store.testRuns[result.TestRunID]
		return ok && run.ProjectID == projectID
	default:
		return false
	}
}

func (store *MemoryStore) listTestCaseStepsLocked(testCaseID int64) []domain.TestCaseStep {
	steps := make([]domain.TestCaseStep, 0)
	for _, step := range store.testCaseSteps {
		if step.TestCaseID == testCaseID {
			steps = append(steps, step)
		}
	}
	sortTestCaseSteps(steps)
	return steps
}

func sortTestCaseSteps(steps []domain.TestCaseStep) {
	sort.Slice(steps, func(left int, right int) bool {
		if steps[left].StepOrder != steps[right].StepOrder {
			return steps[left].StepOrder < steps[right].StepOrder
		}
		return steps[left].ID < steps[right].ID
	})
}

func (store *MemoryStore) appendActivityLocked(projectID int64, actorID int64, targetType string, targetID int64, action string, oldValue string, newValue string) {
	log := domain.ActivityLog{
		ID:         store.nextLogID,
		ProjectID:  projectID,
		ActorID:    actorID,
		TargetType: targetType,
		TargetID:   targetID,
		Action:     action,
		OldValue:   oldValue,
		NewValue:   newValue,
		CreatedAt:  time.Now().UTC(),
	}
	store.nextLogID++
	store.activityLogs[log.ID] = log
}

func (store *MemoryStore) appendNotificationLocked(receiverID int64, title string, content string, targetType string, targetID int64, actorIDs ...int64) {
	var actorID int64
	if len(actorIDs) > 0 {
		actorID = actorIDs[0]
	}
	if targetType == "task" && title == "任务指派" {
		store.enqueueDesktopLocked(receiverID, targetID, actorID, "assigned", time.Now())
	} else if kind := desktopKindForNotification(targetType, title); kind != "" {
		switch kind {
		case "case_assigned":
			store.enqueueDesktopCaseAssignedLocked(receiverID, targetID, actorID, time.Now())
		case "task_mention", "bug_mention", "doc_mention":
			store.enqueueDesktopDetailLocked(receiverID, targetID, actorID, kind, content, time.Now())
		default:
			store.enqueueDesktopLocked(receiverID, targetID, actorID, kind, time.Now())
		}
	}
	notification := domain.Notification{
		ActorID:    actorID,
		ID:         store.nextNotificationID,
		ReceiverID: receiverID,
		Title:      title,
		Content:    content,
		TargetType: targetType,
		TargetID:   targetID,
		CreatedAt:  time.Now().UTC(),
	}
	store.nextNotificationID++
	store.notifications[notification.ID] = notification
}

func (store *MemoryStore) recordTaskFlowLocked(taskID int64, from, to string, operatorID int64) {
	log := domain.TaskFlowLog{
		ID:         store.nextTaskFlowLogID,
		TaskID:     taskID,
		FromStatus: from,
		ToStatus:   to,
		OperatorID: operatorID,
		CreatedAt:  time.Now().UTC(),
	}
	store.nextTaskFlowLogID++
	store.taskFlowLogs[log.ID] = log
}

func (store *MemoryStore) recordBugFlowLocked(bugID int64, from, to string, operatorID int64) {
	log := domain.BugFlowLog{
		ID:         store.nextBugFlowLogID,
		BugID:      bugID,
		FromStatus: from,
		ToStatus:   to,
		OperatorID: operatorID,
		CreatedAt:  time.Now().UTC(),
	}
	store.nextBugFlowLogID++
	store.bugFlowLogs[log.ID] = log
}

func (store *MemoryStore) appendMentionNotificationsLocked(projectID int64, actorID int64, targetType string, targetID int64, content string) {
	candidates := make([]domain.User, 0, len(store.users))
	for _, account := range store.users {
		if account.User.ID == actorID || !store.isMemberLocked(projectID, account.User.ID) {
			continue
		}
		candidates = append(candidates, account.User)
	}
	for _, userID := range mentionedUserIDs(candidates, content) {
		store.appendNotificationLocked(userID, MentionTitle, content, targetType, targetID, actorID)
	}
}

func (store *MemoryStore) appendBugStatusNotificationLocked(bug domain.Bug, oldStatus string, nextStatus string, actor domain.User) {
	if oldStatus == nextStatus {
		return
	}
	// Bug fixed → notify creator to verify
	if nextStatus == domain.BugStatusFixed && bug.CreatedBy != 0 && bug.CreatedBy != actor.ID {
		store.appendNotificationLocked(bug.CreatedBy, "BUG 待验证", "BUG 已修复，等待你验证："+bug.Title, "bug", bug.ID, actor.ID)
	}
	// Bug ready for test → notify creator and test lead
	if nextStatus == domain.BugStatusReadyForTest && bug.CreatedBy != 0 && bug.CreatedBy != actor.ID {
		store.appendNotificationLocked(bug.CreatedBy, "BUG 待验证", "BUG 已提交验证："+bug.Title, "bug", bug.ID, actor.ID)
	}
	// Bug reopened → notify assignee
	if nextStatus == domain.BugStatusReopened && bug.AssigneeID != 0 && bug.AssigneeID != actor.ID {
		store.appendNotificationLocked(bug.AssigneeID, "BUG 重新激活", "BUG 被重新激活，请继续处理："+bug.Title, "bug", bug.ID, actor.ID)
	}
	// Bug rejected → notify creator
	if nextStatus == domain.BugStatusRejected && bug.CreatedBy != 0 && bug.CreatedBy != actor.ID {
		store.appendNotificationLocked(bug.CreatedBy, "BUG 已驳回", "BUG 已被驳回："+bug.Title, "bug", bug.ID, actor.ID)
	}
	// Bug verified → notify fixer
	if nextStatus == domain.BugStatusVerified && bug.AssigneeID != 0 && bug.AssigneeID != actor.ID {
		store.appendNotificationLocked(bug.AssigneeID, "BUG 已验证", "BUG 已通过验证："+bug.Title, "bug", bug.ID, actor.ID)
	}
	// Bug closed → notify creator and assignee
	if nextStatus == domain.BugStatusClosed {
		if bug.CreatedBy != 0 && bug.CreatedBy != actor.ID {
			store.appendNotificationLocked(bug.CreatedBy, "BUG 已关闭", "BUG 已关闭："+bug.Title, "bug", bug.ID, actor.ID)
		}
		if bug.AssigneeID != 0 && bug.AssigneeID != actor.ID && bug.AssigneeID != bug.CreatedBy {
			store.appendNotificationLocked(bug.AssigneeID, "BUG 已关闭", "BUG 已关闭："+bug.Title, "bug", bug.ID, actor.ID)
		}
	}
}

func (store *MemoryStore) appendTaskStatusNotificationLocked(task domain.Task, oldStatus string, nextStatus string, actor domain.User) {
	if oldStatus == nextStatus {
		return
	}
	fields := store.projectFieldConfigurationsLocked(task.ProjectID)
	becameComplete := (desktopCompleted(nextStatus) || ProjectFieldStatusSemantic(fields, "task", nextStatus) == "done") && !desktopCompleted(oldStatus) && ProjectFieldStatusSemantic(fields, "task", oldStatus) != "done"
	if nextStatus != domain.TaskStatusCancelled && becameComplete && task.AssigneeID > 0 && task.AssigneeID != actor.ID &&
		(store.canManageProjectLocked(actor, task.ProjectID) || (actor.CompanyRole == "project_admin" && store.projectRoleLocked(task.ProjectID, actor.ID) != "")) {
		store.enqueueDesktopLocked(task.AssigneeID, task.ID, actor.ID, "completed", time.Now())
	}
	// Task blocked → notify project owner
	if nextStatus == domain.TaskStatusBlocked && task.CreatedBy != 0 && task.CreatedBy != actor.ID {
		store.appendNotificationLocked(task.CreatedBy, "任务阻塞", "任务被标记为阻塞："+task.Title, "task", task.ID, actor.ID)
	}
	// Task submitted for review → notify creator
	if nextStatus == domain.TaskStatusReview && task.CreatedBy != 0 && task.CreatedBy != actor.ID {
		store.appendNotificationLocked(task.CreatedBy, "任务待验收", "任务已提交验收："+task.Title, "task", task.ID, actor.ID)
	}
	// Task completed → notify creator
	if nextStatus == domain.TaskStatusDone && task.CreatedBy != 0 && task.CreatedBy != actor.ID {
		store.appendNotificationLocked(task.CreatedBy, "任务已完成", "任务已完成："+task.Title, "task", task.ID, actor.ID)
	}
	// Task closed → notify assignee
	if nextStatus == domain.TaskStatusClosed && task.AssigneeID != 0 && task.AssigneeID != actor.ID {
		store.appendNotificationLocked(task.AssigneeID, "任务已关闭", "任务已关闭："+task.Title, "task", task.ID, actor.ID)
	}
}

func validTaskStatus(status string) bool {
	switch status {
	case domain.TaskStatusNew, domain.TaskStatusTodo, domain.TaskStatusAssigned, domain.TaskStatusInProgress, domain.TaskStatusBlocked, domain.TaskStatusFixed, domain.TaskStatusReview, domain.TaskStatusVerified, domain.TaskStatusDone, domain.TaskStatusClosed, domain.TaskStatusReopened, domain.TaskStatusRejected, domain.TaskStatusDeferred, domain.TaskStatusCancelled:
		return true
	default:
		return false
	}
}

func (store *MemoryStore) validateProjectFieldValueChangeLocked(projectID int64, target, fieldKey, current, candidate string) error {
	configurations := store.projectFieldConfigurationsLocked(projectID)
	if candidate == current {
		if _, ok := ResolveProjectFieldOption(configurations, target, fieldKey, candidate, true); ok {
			return nil
		}
		return ErrInvalidState
	}
	return ValidateProjectFieldValue(configurations, target, fieldKey, candidate)
}

func (store *MemoryStore) validateTaskStatusChangeLocked(task domain.Task, status string) error {
	return validateConfiguredTaskStatusChange(store.projectFieldConfigurationsLocked(task.ProjectID), task.Status, status)
}
func (store *MemoryStore) validateBugStatusChangeLocked(bug domain.Bug, status string) error {
	return validateConfiguredBugStatusChange(store.projectFieldConfigurationsLocked(bug.ProjectID), bug.Status, status)
}

func applyTaskStatusSemanticTimestamps(configurations []domain.ProjectFieldConfiguration, task *domain.Task, oldStatus string, now time.Time) {
	oldSemantic := ProjectFieldStatusSemantic(configurations, "task", oldStatus)
	newSemantic := ProjectFieldStatusSemantic(configurations, "task", task.Status)
	if newSemantic == "done" && oldSemantic != "done" {
		completedAt := now
		task.CompletedAt = &completedAt
	}
	if oldSemantic == "done" && newSemantic != "done" {
		task.CompletedAt = nil
		task.ClosedAt = nil
	}
}

func isTaskCenterStatus(status string) bool {
	for _, candidate := range taskCenterStatuses {
		if status == candidate {
			return true
		}
	}
	return false
}

func validBugStatus(status string) bool {
	switch status {
	case domain.BugStatusNew, domain.BugStatusAssigned, domain.BugStatusInProgress, domain.BugStatusFixed, domain.BugStatusReadyForTest, domain.BugStatusVerified, domain.BugStatusClosed, domain.BugStatusReopened, domain.BugStatusRejected, domain.BugStatusDeferred:
		return true
	default:
		return false
	}
}

func normalizeBugFixedFields(bugType string, platforms []string) (string, []string, error) {
	bugType = strings.TrimSpace(bugType)
	if bugType != "" {
		if _, ok := allowedBugTypes[bugType]; !ok && !isGeneratedProjectFieldOptionID(bugType) {
			return "", nil, errors.New("invalid bug type")
		}
	}
	wantedPlatforms := make(map[string]struct{}, len(platforms))
	for _, platform := range platforms {
		platform = strings.TrimSpace(platform)
		valid := false
		for _, allowed := range allowedBugPlatforms {
			if platform == allowed {
				valid = true
				break
			}
		}
		if !valid && !isGeneratedProjectFieldOptionID(platform) {
			return "", nil, errors.New("invalid bug platform")
		}
		wantedPlatforms[platform] = struct{}{}
	}
	normalizedPlatforms := make([]string, 0, len(wantedPlatforms))
	for _, platform := range allowedBugPlatforms {
		if _, ok := wantedPlatforms[platform]; ok {
			normalizedPlatforms = append(normalizedPlatforms, platform)
			delete(wantedPlatforms, platform)
		}
	}
	customPlatforms := make([]string, 0, len(wantedPlatforms))
	for platform := range wantedPlatforms {
		customPlatforms = append(customPlatforms, platform)
	}
	sort.Strings(customPlatforms)
	normalizedPlatforms = append(normalizedPlatforms, customPlatforms...)
	return bugType, normalizedPlatforms, nil
}

func isGeneratedProjectFieldOptionID(value string) bool {
	return regexp.MustCompile(`^custom-[0-9a-f]{32}$`).MatchString(value)
}

func normalizeConfiguredBugFixedFields(configurations []domain.ProjectFieldConfiguration, bugType string, platforms []string, currentType string, currentPlatforms []string, allowHistorical bool) (string, []string, error) {
	bugType = strings.TrimSpace(bugType)
	if bugType != "" {
		allowInactive := allowHistorical && bugType == currentType
		if _, ok := ResolveProjectFieldOption(configurations, "bug", "type", bugType, allowInactive); !ok {
			return "", nil, ErrInvalidState
		}
	}

	current := make(map[string]struct{}, len(currentPlatforms))
	for _, value := range currentPlatforms {
		current[value] = struct{}{}
	}
	wanted := make(map[string]struct{}, len(platforms))
	for _, value := range platforms {
		value = strings.TrimSpace(value)
		if value == "" {
			return "", nil, ErrInvalidState
		}
		_, unchanged := current[value]
		if _, ok := ResolveProjectFieldOption(configurations, "bug", "platforms", value, allowHistorical && unchanged); !ok {
			return "", nil, ErrInvalidState
		}
		wanted[value] = struct{}{}
	}

	normalized := make([]string, 0, len(wanted))
	for _, configuration := range configurations {
		if configuration.Target != "bug" || configuration.FieldKey != "platforms" {
			continue
		}
		for _, option := range configuration.Options {
			if _, ok := wanted[option.ID]; ok {
				normalized = append(normalized, option.ID)
			}
		}
		break
	}
	if len(normalized) != len(wanted) {
		return "", nil, ErrInvalidState
	}
	return bugType, normalized, nil
}

func cloneBug(bug domain.Bug) domain.Bug {
	bug.FollowerIDs = append([]int64{}, bug.FollowerIDs...)
	bug.Platforms = append([]string{}, bug.Platforms...)
	bug.Attachments = append([]domain.Attachment{}, bug.Attachments...)
	return bug
}

func validTestCaseStatus(status string) bool {
	switch status {
	case domain.TestCaseStatusDraft, domain.TestCaseStatusPendingReview, domain.TestCaseStatusApproved, domain.TestCaseStatusRejected, domain.TestCaseStatusInLibrary, domain.TestCaseStatusDeprecated:
		return true
	default:
		return false
	}
}

func canVerifyFixedBug(user domain.User, bug domain.Bug, nextStatus string) bool {
	if user.ID == 0 || user.ID != bug.CreatedBy {
		return false
	}
	if bug.Status != domain.BugStatusFixed && bug.Status != domain.BugStatusReadyForTest {
		return false
	}
	switch nextStatus {
	case domain.BugStatusVerified, domain.BugStatusClosed, domain.BugStatusReopened:
		return true
	default:
		return false
	}
}

func validTestCaseReviewStatus(status string) bool {
	switch status {
	case domain.TestCaseStatusPendingReview, domain.TestCaseStatusApproved, domain.TestCaseStatusRejected, domain.TestCaseStatusInLibrary, domain.TestCaseStatusDeprecated:
		return true
	default:
		return false
	}
}

func validAIGenerationJobStatus(status string) bool {
	switch status {
	case domain.AIGenerationJobStatusPending, domain.AIGenerationJobStatusRunning, domain.AIGenerationJobStatusCompleted, domain.AIGenerationJobStatusFailed, domain.AIGenerationJobStatusCanceled:
		return true
	default:
		return false
	}
}

func validTestResult(result string) bool {
	switch result {
	case domain.TestResultPassed, domain.TestResultFailed, domain.TestResultBlocked, domain.TestResultSkipped:
		return true
	default:
		return false
	}
}

func validTestRunStatus(status string) bool {
	switch status {
	case domain.TestRunStatusRunning, domain.TestRunStatusFinished:
		return true
	default:
		return false
	}
}

func validCommentTarget(targetType string) bool {
	switch targetType {
	case "task", "bug", "test_case", "test_run_result":
		return true
	default:
		return false
	}
}

func isMentionBoundary(rest string) bool {
	if rest == "" {
		return true
	}
	r, _ := utf8.DecodeRuneInString(rest)
	return unicode.IsSpace(r) || strings.ContainsRune(".,;:!?，。；：！？()[]{}<>\"'`、", r)
}

func mentionedUserIDs(users []domain.User, content string) []int64 {
	if len(users) == 0 || !strings.Contains(content, "@") {
		return nil
	}
	type target struct {
		id   int64
		name string
	}
	var targets []target
	for _, u := range users {
		if dn := strings.TrimSpace(u.DisplayName); dn != "" {
			targets = append(targets, target{id: u.ID, name: dn})
		}
		if un := strings.TrimSpace(u.Username); un != "" && !strings.EqualFold(un, strings.TrimSpace(u.DisplayName)) {
			targets = append(targets, target{id: u.ID, name: un})
		}
	}
	sort.SliceStable(targets, func(i, j int) bool {
		return len(targets[i].name) > len(targets[j].name)
	})
	seen := make(map[int64]bool)
	result := make([]int64, 0)
	lowerContent := strings.ToLower(content)
	for i := 0; i < len(content); i++ {
		if content[i] != '@' {
			continue
		}
		if i > 0 && emailCharacter(content[i-1]) {
			continue
		}
		after := content[i+1:]
		lowerAfter := lowerContent[i+1:]
		for _, t := range targets {
			lowerName := strings.ToLower(t.name)
			if len(lowerAfter) >= len(lowerName) && strings.HasPrefix(lowerAfter, lowerName) && isMentionBoundary(after[len(t.name):]) {
				if !seen[t.id] {
					seen[t.id] = true
					result = append(result, t.id)
				}
				break
			}
		}
	}
	return result
}

func mentionedUsernames(content string) []string {
	seen := make(map[string]bool)
	usernames := make([]string, 0)
	for _, field := range strings.Fields(content) {
		if !strings.HasPrefix(field, "@") {
			continue
		}
		username := strings.Trim(strings.TrimPrefix(field, "@"), ".,;:!?，。；：！？()[]{}<>\"'`")
		if username == "" {
			continue
		}
		key := strings.ToLower(username)
		if seen[key] {
			continue
		}
		seen[key] = true
		usernames = append(usernames, username)
	}
	return usernames
}

func validCompanyRole(role string) bool {
	switch role {
	case domain.CompanyRoleSuperAdmin, domain.CompanyRoleAdmin, domain.CompanyRoleProjectAdmin, domain.CompanyRoleMember, domain.CompanyRoleGuest:
		return true
	default:
		return false
	}
}

func validProjectRole(role string) bool {
	switch role {
	case domain.ProjectRoleOwner, domain.ProjectRoleProduct, domain.ProjectRoleDeveloper, domain.ProjectRoleTester, domain.ProjectRoleObserver:
		return true
	default:
		return false
	}
}

func validProjectStatus(status string) bool {
	switch status {
	case domain.ProjectStatusPlanning, domain.ProjectStatusActive, domain.ProjectStatusArchived:
		return true
	default:
		return false
	}
}

const maxProfileImageBytes = 20 << 20

func normalizeProjectImageData(value string) (string, error) {
	return normalizeProfileImage(value, "project image is too large", "invalid project image format")
}

func normalizeAvatarURL(value string) (string, error) {
	return normalizeProfileImage(value, "avatar image is too large", "invalid avatar image format")
}

func normalizeProfileImage(value, sizeError, formatError string) (string, error) {
	value = strings.TrimSpace(value)
	if value == "" {
		return "", nil
	}
	for _, prefix := range []string{
		"data:image/png;base64,",
		"data:image/jpeg;base64,",
		"data:image/webp;base64,",
	} {
		if payload, ok := strings.CutPrefix(value, prefix); ok {
			// Ignore Base64 padding so a file one byte over the limit is rejected
			// even when its padded encoding has the same length as an allowed file.
			unpadded := strings.TrimSuffix(strings.TrimSuffix(payload, "="), "=")
			if len(unpadded) > base64.RawStdEncoding.EncodedLen(maxProfileImageBytes) {
				return "", errors.New(sizeError)
			}
			return value, nil
		}
	}
	return "", errors.New(formatError)
}

func validProjectApprovalReviewStatus(status string) bool {
	switch status {
	case domain.ProjectApprovalStatusApproved, domain.ProjectApprovalStatusRejected:
		return true
	default:
		return false
	}
}

func validUserStatus(status string) bool {
	switch status {
	case "active", "disabled":
		return true
	default:
		return false
	}
}

func formatID(id int64) string {
	if id == 0 {
		return ""
	}
	return strconv.FormatInt(id, 10)
}

func countReportTasks(stats *domain.ProjectStats, listID, groupID int64, status string, count int) {
	stats.TasksTotal += count
	stats.TaskStatusDistribution[status] += count
	stats.TaskReportStatuses[domain.ReportStatus{ListID: listID, GroupID: groupID, Status: status}] += count
	if status == domain.TaskStatusDone || status == domain.TaskStatusClosed {
		stats.TasksDone += count
	} else {
		stats.TasksActive += count
	}
}

func countReportBugs(stats *domain.ProjectStats, listID, groupID int64, status, severity string, count int) {
	stats.BugsTotal += count
	stats.BugStatusDistribution[status] += count
	stats.BugReportStatuses[domain.ReportStatus{ListID: listID, GroupID: groupID, Status: status}] += count
	stats.BugSeverityDistribution[severity] += count
	if status == domain.BugStatusClosed {
		stats.BugsClosed += count
	} else {
		stats.BugsOpen += count
	}
	if severity == domain.BugSeverityBlocker || severity == domain.BugSeverityCritical {
		stats.CriticalBugs += count
	}
}

func countReportTestCases(stats *domain.ProjectStats, hasSource bool, status, result string, count int) {
	stats.TestCasesTotal += count
	if hasSource {
		switch status {
		case executionPending:
			stats.CaseExecutionStatuses[domain.TestResultNotRun] += count
		case executionCompleted:
			if result == domain.TestResultPassed || result == domain.TestResultFailed {
				stats.CaseExecutionStatuses[result] += count
			}
		}
	}
	if status == executionCompleted && result != "" {
		countExecutionResults(stats, result, count)
	}
}

func countExecutionResults(stats *domain.ProjectStats, result string, count int) {
	stats.TestResultsTotal += count
	stats.TestResultDistribution[result] += count
	switch result {
	case domain.TestResultPassed:
		stats.TestResultsPassed += count
	case domain.TestResultFailed:
		stats.TestResultsFailed += count
	case domain.TestResultBlocked:
		stats.TestResultsBlocked += count
	case domain.TestResultSkipped:
		stats.TestResultsSkipped += count
	}
}

func newProjectStats(projectID int64) domain.ProjectStats {
	return domain.ProjectStats{
		ProjectID:               projectID,
		TaskReportStatuses:      make(map[domain.ReportStatus]int),
		BugReportStatuses:       make(map[domain.ReportStatus]int),
		CaseExecutionStatuses:   make(map[string]int),
		TaskStatusDistribution:  make(map[string]int),
		BugStatusDistribution:   make(map[string]int),
		BugSeverityDistribution: make(map[string]int),
		TestResultDistribution:  make(map[string]int),
	}
}

func normalizeTaskWorkLogInput(input CreateTaskWorkLogInput) (int, string, string, error) {
	if input.TaskID == 0 {
		return 0, "", "", errors.New("task_id is required")
	}
	if input.Minutes <= 0 || input.Minutes > 1440 {
		return 0, "", "", errors.New("minutes must be between 1 and 1440")
	}
	workDate := strings.TrimSpace(input.WorkDate)
	if workDate == "" {
		workDate = time.Now().Format("2006-01-02")
	}
	if _, err := time.Parse("2006-01-02", workDate); err != nil {
		return 0, "", "", errors.New("work_date must use YYYY-MM-DD")
	}
	return input.Minutes, workDate, strings.TrimSpace(input.Description), nil
}

func normalizeTaskWorkLogQuery(query TaskWorkLogQuery) error {
	if query.DateFrom != "" {
		if _, err := time.Parse("2006-01-02", query.DateFrom); err != nil {
			return errors.New("date_from must use YYYY-MM-DD")
		}
	}
	if query.DateTo != "" {
		if _, err := time.Parse("2006-01-02", query.DateTo); err != nil {
			return errors.New("date_to must use YYYY-MM-DD")
		}
	}
	if query.DateFrom != "" && query.DateTo != "" && query.DateFrom > query.DateTo {
		return errors.New("date_from must be before date_to")
	}
	return nil
}

func buildTaskWorkLogSummary(entries []domain.TaskWorkLogEntry) domain.TaskWorkLogSummary {
	summary := domain.TaskWorkLogSummary{
		LogCount:    len(entries),
		UserMinutes: make([]domain.TaskWorkLogUserSummary, 0),
	}
	byUser := make(map[int64]*domain.TaskWorkLogUserSummary)
	for _, entry := range entries {
		summary.TotalMinutes += entry.Minutes
		if _, ok := byUser[entry.UserID]; !ok {
			byUser[entry.UserID] = &domain.TaskWorkLogUserSummary{UserID: entry.UserID, UserName: entry.UserName}
		}
		byUser[entry.UserID].Minutes += entry.Minutes
	}
	for _, item := range byUser {
		summary.UserMinutes = append(summary.UserMinutes, *item)
	}
	sort.Slice(summary.UserMinutes, func(left int, right int) bool {
		return summary.UserMinutes[left].UserID < summary.UserMinutes[right].UserID
	})
	return summary
}

func normalizeProjectApprovalInput(input CreateProjectApprovalInput) (string, string, string, error) {
	name := strings.TrimSpace(input.Name)
	code := strings.ToUpper(strings.TrimSpace(input.Code))
	if name == "" || code == "" {
		return "", "", "", errors.New("name and code are required")
	}
	return name, code, strings.TrimSpace(input.Description), nil
}

func normalizeProjectGroupInput(input CreateProjectGroupInput) (string, string, string, error) {
	name := strings.TrimSpace(input.Name)
	code := strings.ToUpper(strings.TrimSpace(input.Code))
	if name == "" || code == "" {
		return "", "", "", errors.New("name and code are required")
	}
	return name, code, strings.TrimSpace(input.Description), nil
}

type CreateProjectInput struct {
	Name        string `json:"name"`
	Code        string `json:"code"`
	Description string `json:"description"`
	ImageData   string `json:"image_data"`
}

type CreateProjectGroupInput struct {
	Name        string `json:"name"`
	Code        string `json:"code"`
	Description string `json:"description"`
}

type AddProjectToGroupInput struct {
	ProjectID int64 `json:"project_id"`
}

type CreateProjectApprovalInput struct {
	Name        string `json:"name"`
	Code        string `json:"code"`
	Description string `json:"description"`
}

type ReviewProjectApprovalInput struct {
	Status        string `json:"status"`
	ReviewComment string `json:"review_comment"`
}

type UpdateProjectInput struct {
	Name        string `json:"name"`
	Code        string `json:"code"`
	Description string `json:"description"`
	ImageData   string `json:"image_data"`
	Status      string `json:"status"`
}

type CreateUserInput struct {
	Username    string `json:"username"`
	DisplayName string `json:"display_name"`
	Email       string `json:"email"`
	Password    string `json:"password"`
	CompanyRole string `json:"company_role"`
}

type UpdateUserInput struct {
	Username    string `json:"username"`
	DisplayName string `json:"display_name"`
	Email       string `json:"email"`
	CompanyRole string `json:"company_role"`
}

type AddProjectMemberInput struct {
	ProjectID int64  `json:"project_id"`
	UserID    int64  `json:"user_id"`
	Role      string `json:"role"`
}

type CreateModuleInput struct {
	ProjectID int64  `json:"project_id"`
	Name      string `json:"name"`
	ParentID  int64  `json:"parent_id"`
	SortOrder int    `json:"sort_order"`
}

type UpdateModuleInput struct {
	Name      string `json:"name"`
	SortOrder int    `json:"sort_order"`
}

type CreateVersionInput struct {
	ProjectID   int64                   `json:"project_id"`
	Name        string                  `json:"name"`
	Description string                  `json:"description"`
	Status      string                  `json:"status"`
	ReleaseDate string                  `json:"release_date"`
	DateSetting *CreateDateSettingInput `json:"date_setting"`
}

type CreateTaskListInput struct {
	ProjectID int64  `json:"project_id"`
	ParentID  int64  `json:"parent_id"`
	Name      string `json:"name"`
}

type UpdateTaskListInput struct {
	Name string `json:"name"`
}

type UpdateVersionInput struct {
	Name        string                  `json:"name"`
	Description string                  `json:"description"`
	Status      string                  `json:"status"`
	ReleaseDate string                  `json:"release_date"`
	DateSetting *CreateDateSettingInput `json:"date_setting"`
}

type CreateTaskInput struct {
	CustomFields  map[string]any                    `json:"custom_fields,omitempty"`
	TaskGroupID   int64                             `json:"task_group_id"`
	ProjectID     int64                             `json:"project_id"`
	ParentTaskID  int64                             `json:"parent_task_id"`
	ModuleID      int64                             `json:"module_id"`
	VersionID     int64                             `json:"version_id"`
	Title         string                            `json:"title"`
	Status        string                            `json:"status"`
	Description   string                            `json:"description"`
	Type          string                            `json:"type"`
	Priority      string                            `json:"priority"`
	AssigneeID    int64                             `json:"assignee_id"`
	StartDate     string                            `json:"start_date"`
	DueDate       string                            `json:"due_date"`
	TaskListID    int64                             `json:"task_list_id"`
	FollowerIDs   []int64                           `json:"follower_ids"`
	EstimateHours float64                           `json:"estimate_hours"`
	DateSettings  map[string]CreateDateSettingInput `json:"date_settings"`
}

type CreateDateSettingInput struct {
	StartAt  string `json:"start_at"`
	EndAt    string `json:"end_at"`
	RemindAt string `json:"remind_at"`
	Version  int64  `json:"version"`
}

type UpdateTaskInput struct {
	KeepAssignee  bool    `json:"-"`
	ModuleID      int64   `json:"module_id"`
	VersionID     int64   `json:"version_id"`
	Title         string  `json:"title"`
	Description   string  `json:"description"`
	Type          string  `json:"type"`
	Priority      string  `json:"priority"`
	AssigneeID    int64   `json:"assignee_id"`
	DueDate       string  `json:"due_date"`
	EstimateHours float64 `json:"estimate_hours"`
	ActualHours   float64 `json:"actual_hours"`
	Progress      int     `json:"progress"`
}

type UpdateTaskFieldsInput struct {
	Move         *ListStatusMove `json:"-"`
	Status       *string         `json:"status"`
	AssigneeID   *int64          `json:"assignee_id"`
	StartDate    *string         `json:"start_date"`
	DueDate      *string         `json:"due_date"`
	Priority     *string         `json:"priority"`
	TaskListID   *int64          `json:"task_list_id"`
	Description  *string         `json:"description"`
	FollowerIDs  *[]int64        `json:"follower_ids"`
	CustomFields *map[string]any `json:"custom_fields"`
}

type CreateTaskWorkLogInput struct {
	TaskID      int64  `json:"task_id"`
	Minutes     int    `json:"minutes"`
	WorkDate    string `json:"work_date"`
	Description string `json:"description"`
}

type TaskWorkLogQuery struct {
	ProjectID int64
	TaskID    int64
	UserID    int64
	DateFrom  string
	DateTo    string
}

type CreateBugInput struct {
	BugListID              int64    `json:"bug_list_id"`
	BugGroupID             int64    `json:"bug_group_id"`
	ProjectID              int64    `json:"project_id"`
	ModuleID               int64    `json:"module_id"`
	FoundVersionID         int64    `json:"found_version_id"`
	FixedVersionID         int64    `json:"fixed_version_id"`
	RelatedTaskID          int64    `json:"related_task_id"`
	RelatedTestCaseID      int64    `json:"related_test_case_id"`
	RelatedTestRunResultID int64    `json:"related_test_run_result_id"`
	Title                  string   `json:"title"`
	Description            string   `json:"description"`
	Type                   string   `json:"type"`
	IsReproducible         bool     `json:"is_reproducible"`
	Platforms              []string `json:"platforms"`
	Severity               string   `json:"severity"`
	Priority               string   `json:"priority"`
	AssigneeID             int64    `json:"assignee_id"`
	StartDate              string   `json:"start_date"`
	DueDate                string   `json:"due_date"`
	ReproduceSteps         string   `json:"reproduce_steps"`
	ExpectedResult         string   `json:"expected_result"`
	ActualResult           string   `json:"actual_result"`
	Environment            string   `json:"environment"`
}

type UpdateBugInput struct {
	KeepAssignee           bool     `json:"-"`
	ProjectID              *int64   `json:"project_id"`
	ModuleID               int64    `json:"module_id"`
	FoundVersionID         int64    `json:"found_version_id"`
	FixedVersionID         int64    `json:"fixed_version_id"`
	RelatedTaskID          int64    `json:"related_task_id"`
	RelatedTestCaseID      int64    `json:"related_test_case_id"`
	RelatedTestRunResultID int64    `json:"related_test_run_result_id"`
	Title                  string   `json:"title"`
	Description            string   `json:"description"`
	Type                   string   `json:"type"`
	IsReproducible         bool     `json:"is_reproducible"`
	Platforms              []string `json:"platforms"`
	Severity               string   `json:"severity"`
	Priority               string   `json:"priority"`
	AssigneeID             int64    `json:"assignee_id"`
	StartDate              *string  `json:"start_date"`
	DueDate                *string  `json:"due_date"`
	ReproduceSteps         string   `json:"reproduce_steps"`
	ExpectedResult         string   `json:"expected_result"`
	ActualResult           string   `json:"actual_result"`
	Environment            string   `json:"environment"`
	FixNote                string   `json:"fix_note"`
}

func normalizeBugDates(startDate string, dueDate string) (string, string, error) {
	start := strings.TrimSpace(startDate)
	due := strings.TrimSpace(dueDate)
	for field, value := range map[string]string{"start_date": start, "due_date": due} {
		if value == "" {
			continue
		}
		if _, err := time.Parse("2006-01-02", value); err != nil {
			return "", "", fmt.Errorf("%s must use YYYY-MM-DD", field)
		}
	}
	if start != "" && due != "" && due < start {
		return "", "", errors.New("due_date must be on or after start_date")
	}
	return start, due, nil
}

type CreateTestCaseInput struct {
	Remark        *string                   `json:"remark,omitempty"`
	ImportModule  string                    `json:"-"`
	ImportFeature string                    `json:"-"`
	ProjectID     int64                     `json:"project_id"`
	ModuleID      int64                     `json:"module_id"`
	VersionID     int64                     `json:"version_id"`
	SourceTaskID  int64                     `json:"source_task_id"`
	Title         string                    `json:"title"`
	Precondition  string                    `json:"precondition"`
	Priority      string                    `json:"priority"`
	CaseType      string                    `json:"case_type"`
	Source        string                    `json:"source"`
	AIJobID       int64                     `json:"ai_job_id"`
	AssigneeID    int64                     `json:"assignee_id"`
	Steps         []CreateTestCaseStepInput `json:"steps"`
}

type UpdateTestCaseInput struct {
	ImportModule *string `json:"import_module"`
	Remark       *string `json:"remark"`
	ModuleID     int64   `json:"module_id"`
	VersionID    int64   `json:"version_id"`
	Title        string  `json:"title"`
	Precondition string  `json:"precondition"`
	Priority     string  `json:"priority"`
	CaseType     string  `json:"case_type"`
	AssigneeID   int64   `json:"assignee_id"`
}

type UpdateTestCaseStepsInput struct {
	Steps []CreateTestCaseStepInput `json:"steps"`
}

type CreateTestCaseStepInput struct {
	StepOrder      int    `json:"step_order"`
	Action         string `json:"action"`
	ExpectedResult string `json:"expected_result"`
}

type CreateAIGenerationJobInput struct {
	ProjectID   int64  `json:"project_id"`
	ModuleID    int64  `json:"module_id"`
	VersionID   int64  `json:"version_id"`
	SourceType  string `json:"source_type"`
	SourceID    int64  `json:"source_id"`
	PromptInput string `json:"prompt_input"`
	Status      string `json:"status"`
}

type CreateTestRunInput struct {
	ProjectID int64  `json:"project_id"`
	VersionID int64  `json:"version_id"`
	Name      string `json:"name"`
}

type CreateTestRunResultInput struct {
	TestRunID    int64  `json:"test_run_id"`
	TestCaseID   int64  `json:"test_case_id"`
	ExecutorID   int64  `json:"executor_id"`
	Result       string `json:"result"`
	ActualResult string `json:"actual_result"`
	BugID        int64  `json:"bug_id"`
}

type UpdateTestRunResultInput struct {
	Result       string `json:"result"`
	ActualResult string `json:"actual_result"`
	BugID        int64  `json:"bug_id"`
}

type CreateBugFromTestRunResultInput struct {
	Title          string `json:"title"`
	Description    string `json:"description"`
	Severity       string `json:"severity"`
	Priority       string `json:"priority"`
	AssigneeID     int64  `json:"assignee_id"`
	ReproduceSteps string `json:"reproduce_steps"`
	ExpectedResult string `json:"expected_result"`
}

type CreateCommentInput struct {
	ParentID    int64                          `json:"parent_id"`
	ProjectID   int64                          `json:"project_id"`
	TargetType  string                         `json:"target_type"`
	TargetID    int64                          `json:"target_id"`
	Content     string                         `json:"content"`
	Attachments []CreateCommentAttachmentInput `json:"attachments"`
}

type CreateCommentAttachmentInput struct {
	FileName    string `json:"file_name"`
	FileSize    int64  `json:"file_size"`
	ContentType string `json:"content_type"`
	StorageKey  string `json:"storage_key"`
}

type CreateAttachmentInput struct {
	LinkToken             string                 `json:"-"`
	LinkPasswordHash      string                 `json:"-"`
	NewDocumentComment    bool                   `json:"-"`
	DocumentCommentEvents []DocumentCommentEvent `json:"-"`
	SheetChanges          []SheetVersionChange   `json:"-"`
	DocumentPath          string                 `json:"document_path"`
	ProjectID             int64                  `json:"project_id"`
	TargetType            string                 `json:"target_type"`
	TargetID              int64                  `json:"target_id"`
	FileName              string                 `json:"file_name"`
	FileSize              int64                  `json:"file_size"`
	ContentType           string                 `json:"content_type"`
	StorageKey            string                 `json:"storage_key"`
}
