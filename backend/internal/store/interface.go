package store

import (
	"context"
	"time"

	"project-management-system/backend/internal/domain"
)

type Store interface {
	GroupBotStore
	CalendarEventStore
	DashboardLayout(context.Context, int64, int64) (DashboardLayout, error)
	InstrumentItems(context.Context, int64, string) ([]InstrumentItem, error)
	InstrumentBugHistory(context.Context, int64) ([]domain.ActivityLog, error)
	ExpandedTaskDisclosures(userID, projectID int64) ([]TaskDisclosure, error)
	SetTaskDisclosure(userID, projectID int64, item TaskDisclosure, expanded bool) error
	DocumentInfoStore
	DocumentLibraryStore
	DocumentVersionStore
	MaterializeTaskDesktopDates(time.Time) error
	ClaimTaskDesktopReminder(int64, []int64, string, time.Time) (*TaskDesktopReminder, error)
	AckTaskDesktopReminder(int64, int64, string) error
	ProjectAPISettings(projectID int64) (map[string]string, error)
	PatchProjectAPISettings(projectID int64, changes map[string]string) error
	GroupWorkflow(projectID int64, target string, actor domain.User) (GroupWorkflow, error)
	GroupWorkflowMatrix(projectID int64, target string, actor domain.User) (WorkflowMatrix, error)
	UpdateGroupWorkflow(projectID int64, target string, input UpdateGroupWorkflowInput, actor domain.User) (GroupWorkflow, error)
	ImportTestCases(projectID int64, inputs []CreateTestCaseInput, review bool, actor domain.User) ([]domain.TestCase, [][]domain.TestCaseStep, error)
	CreateTestCaseBatch(projectID int64, inputs []CreateTestCaseInput, actor domain.User) ([]domain.TestCase, error)
	DeleteTestCaseBatch(projectID int64, ids []int64, actor domain.User, generated bool) ([]domain.TestCase, error)
	MoveTestCases(projectID int64, ids []int64, destination string, actor domain.User) ([]domain.TestCase, error)
	ListBugLists(projectID int64, actor domain.User) ([]domain.BugList, error)
	CreateBugList(input CreateBugListInput, actor domain.User) (domain.BugList, error)
	UpdateBugList(projectID, listID int64, input UpdateBugListInput, actor domain.User) (domain.BugList, error)
	DeleteBugList(projectID, listID int64, actor domain.User) error
	ListBugGroups(projectID int64, actor domain.User) ([]domain.BugGroup, error)
	CreateBugGroup(projectID, listID int64, name string, actor domain.User) (domain.BugGroup, error)
	UpdateBugGroup(projectID, groupID int64, name string, actor domain.User) (domain.BugGroup, error)
	DeleteBugGroup(projectID, groupID int64, actor domain.User) error
	ReorderBugGroups(projectID, listID int64, ids []int64, actor domain.User) error
	AdoptUngroupedBugs(projectID, listID int64, actor domain.User) error

	WorkItemFollowers(kind string, id int64, actor domain.User) (WorkItemFollowers, error)
	UpdateBugFollowers(id int64, ids []int64, actor domain.User) error
	UpdateTaskFollowers(id int64, ids []int64, actor domain.User) error
	PermissionMatrix(projectID int64) (PermissionMatrix, error)
	ProjectPermissions(user domain.User, projectID int64) (map[string]bool, error)
	ProjectPermissionDirectory(userID int64, projectIDs []int64) map[int64]map[string]bool
	HasProjectPermission(user domain.User, projectID int64, code string) bool
	SavePermissionMatrix(projectID int64, version int64, changes map[string]map[string]bool, actor domain.User) (PermissionMatrix, error)
	ProjectFieldConfigurationStore
	Authenticate(username string, password string) (domain.User, bool)
	ChangePassword(userID int64, oldPassword, newPassword string) error
	UserByID(id int64) (domain.User, bool)
	ListUsers() []domain.User
	ListUserSummaries() []domain.User
	ProjectMemberDirectory(projectIDs []int64) (ProjectMemberDirectory, error)
	CreateUser(input CreateUserInput) (domain.User, error)
	UpdateUser(userID int64, input UpdateUserInput) (domain.User, error)
	DeleteUser(userID int64) error
	UpdateUserStatus(userID int64, status string) (domain.User, error)
	UpdateUserDisplayName(userID int64, displayName string) (domain.User, error)
	UpdateUserAvatar(userID int64, avatarURL string) (domain.User, error)
	DateSetting(entityType string, entityID int64, fieldKey string, actor domain.User) (domain.DateSetting, bool, error)
	DateSettingOrLegacy(entityType string, entityID int64, fieldKey string, actor domain.User) (domain.DateSetting, bool, error)
	UpsertDateSetting(input domain.DateSettingInput, actor domain.User, now time.Time) (domain.DateSetting, error)
	DeleteDateSettingsForEntity(entityType string, entityID int64) error
	DueDateSettings(now time.Time, limit int) ([]domain.DateSetting, error)
	ResolveDateReminderRecipients(setting domain.DateSetting) ([]domain.User, error)
	EnsureDateReminderDeliveries(setting domain.DateSetting, recipients []domain.User) error
	MaterializeDateReminder(setting domain.DateSetting) error
	CancelDateRemindersForEntity(entityType string, entityID int64) error
	ClaimDateReminderDeliveries(receiverID int64, limit int, claimToken string, now time.Time, claimTTL time.Duration) ([]domain.DateReminderDelivery, error)
	AcknowledgeDateReminderDelivery(receiverID int64, deliveryID int64, claimToken string, now time.Time, cleanupAfter time.Duration) (domain.DateReminderDelivery, error)
	CleanupDateReminderDeliveries(now time.Time, limit int) (int, error)
	ListWorkCalendarYear(year int) ([]domain.WorkCalendarDay, error)
	UpsertOfficialWorkCalendar(days []domain.WorkCalendarDay) ([]domain.WorkCalendarDay, error)
	SetWorkCalendarOverride(date, kind string, actor domain.User) (domain.WorkCalendarDay, error)
	ClearWorkCalendarOverride(date string, actor domain.User) (domain.WorkCalendarDay, error)
	ListVisibleProjects(user domain.User) []domain.Project
	ProjectByID(id int64) (domain.Project, bool)
	CanViewProject(user domain.User, projectID int64) bool
	CanManageProjectMembers(user domain.User, projectID int64) bool
	CanManageProject(user domain.User, projectID int64) bool
	CanCreateTask(user domain.User, projectID int64) bool
	CanCreateBug(user domain.User, projectID int64) bool
	CanManageTestCases(user domain.User, projectID int64) bool
	ListVisibleProjectGroups(user domain.User) []domain.ProjectGroupSummary
	ProjectGroupDetail(groupID int64, user domain.User) (domain.ProjectGroupSummary, []domain.Project, error)
	CreateProjectGroup(input CreateProjectGroupInput, actor domain.User) (domain.ProjectGroup, error)
	AddProjectToGroup(groupID int64, input AddProjectToGroupInput, actor domain.User) (domain.ProjectGroupProject, error)
	ListProjectApprovals(user domain.User) []domain.ProjectApproval
	CreateProjectApproval(input CreateProjectApprovalInput, applicant domain.User) (domain.ProjectApproval, error)
	ReviewProjectApproval(approvalID int64, input ReviewProjectApprovalInput, reviewer domain.User) (domain.ProjectApproval, domain.Project, error)
	CreateProject(input CreateProjectInput, owner domain.User) (domain.Project, error)
	UpdateProject(projectID int64, input UpdateProjectInput, actor domain.User) (domain.Project, error)
	DeleteProject(projectID int64, actor domain.User) (domain.Project, error)
	AddProjectMember(input AddProjectMemberInput) (domain.ProjectMember, error)
	ListProjectMembers(projectID int64) []domain.ProjectMember
	ListTaskCustomFieldDefinitions(projectID int64, actor domain.User) ([]domain.TaskCustomFieldDefinition, error)
	DeleteTaskCustomFieldDefinition(projectID int64, fieldID string, actor domain.User) error
	CreateTaskCustomFieldDefinition(input CreateTaskCustomFieldDefinitionInput, actor domain.User) (domain.TaskCustomFieldDefinition, error)
	UpdateTaskCustomFieldDefinition(projectID int64, fieldID string, input UpdateTaskCustomFieldDefinitionInput, actor domain.User) (domain.TaskCustomFieldDefinition, error)
	UpdateProjectMemberRole(projectID int64, memberID int64, role string) (domain.ProjectMember, error)
	RemoveProjectMember(projectID int64, memberID int64) (domain.ProjectMember, error)
	ListModules(projectID int64) []domain.ProjectModule
	CreateModule(input CreateModuleInput, actor domain.User) (domain.ProjectModule, error)
	UpdateModule(projectID int64, moduleID int64, input UpdateModuleInput, actor domain.User) (domain.ProjectModule, error)
	ListVersions(projectID int64) []domain.ProjectVersion
	CreateVersion(input CreateVersionInput, actor domain.User) (domain.ProjectVersion, error)
	UpdateVersion(projectID int64, versionID int64, input UpdateVersionInput, actor domain.User) (domain.ProjectVersion, error)
	ListTaskLists(projectID int64) []domain.TaskList
	ListVisibleTaskLists(projectID, userID int64) ([]domain.TaskList, error)
	TaskListCollaborators(projectID, taskListID int64) ([]int64, error)
	AddTaskListCollaborators(projectID, taskListID int64, userIDs []int64) error
	TaskListCollaboratorRoles(projectID, taskListID int64) (map[int64]string, error)
	ListTaskGroups(projectID int64, actor domain.User) ([]domain.TaskGroup, error)
	CreateTaskGroup(projectID, listID int64, name string, actor domain.User) (domain.TaskGroup, error)
	UpdateTaskGroup(projectID, groupID int64, name string, actor domain.User) (domain.TaskGroup, error)
	DeleteTaskGroup(projectID, groupID int64, actor domain.User) error
	ReorderTaskGroups(projectID, listID int64, ids []int64, actor domain.User) error
	AdoptUngroupedTasks(projectID, listID int64, actor domain.User) error
	ChangeTaskListCollaborator(projectID, taskListID, userID int64, action string, actor domain.User) error
	CreateTaskList(input CreateTaskListInput, actor domain.User) (domain.TaskList, error)
	UpdateTaskList(projectID int64, taskListID int64, input UpdateTaskListInput, actor domain.User) (domain.TaskList, error)
	DeleteTaskList(projectID, taskListID int64, actor domain.User) error
	ListTasks(projectID int64) []domain.Task
	ListActivityTargets(projectID int64, targetType string) []ActivityTarget
	CreateTask(input CreateTaskInput, actor domain.User) (domain.Task, error)
	TaskByID(id int64) (domain.Task, bool)
	UpdateTask(taskID int64, input UpdateTaskInput, actor domain.User) (domain.Task, error)
	UpdateTaskFields(taskID int64, input UpdateTaskFieldsInput, actor domain.User) (domain.Task, error)
	MoveTasksToList(projectID, listID int64, taskIDs []int64, actor domain.User) ([]MovedTask, error)
	UpdateTaskTitle(taskID int64, title string, actor domain.User) (domain.Task, error)
	DeleteTask(taskID int64, actor domain.User) (domain.Task, error)
	UpdateTaskStatus(taskID int64, status string, actor domain.User) (domain.Task, error)
	UpdateTaskAssignee(taskID int64, assigneeID int64, actor domain.User) (domain.Task, error)
	ListTaskWorkLogs(taskID int64) []domain.TaskWorkLog
	ListVisibleTaskWorkLogs(user domain.User, query TaskWorkLogQuery) ([]domain.TaskWorkLogEntry, domain.TaskWorkLogSummary, error)
	CreateTaskWorkLog(input CreateTaskWorkLogInput, actor domain.User) (domain.TaskWorkLog, error)
	ListBugs(projectID int64) []domain.Bug
	CreateBug(input CreateBugInput, actor domain.User) (domain.Bug, error)
	BugByID(id int64) (domain.Bug, bool)
	UpdateBug(bugID int64, input UpdateBugInput, actor domain.User) (domain.Bug, error)
	DeleteBug(bugID int64, actor domain.User) (domain.Bug, error)
	UpdateBugStatus(bugID int64, status string, actor domain.User) (domain.Bug, error)
	UpdateBugStatusAndAssignee(bugID int64, status string, assigneeID *int64, actor domain.User) (domain.Bug, error)
	MoveBugToGroup(bugID int64, move ListStatusMove, assigneeID *int64, actor domain.User) (domain.Bug, error)
	UpdateBugAssignee(bugID int64, assigneeID int64, actor domain.User) (domain.Bug, error)
	ListTestCases(projectID int64) []domain.TestCase
	CreateTestCase(input CreateTestCaseInput, actor domain.User) (domain.TestCase, []domain.TestCaseStep, error)
	TestCaseByID(id int64) (domain.TestCase, bool)
	UpdateTestCase(testCaseID int64, input UpdateTestCaseInput, actor domain.User) (domain.TestCase, error)
	ListTestCaseSteps(testCaseID int64) []domain.TestCaseStep
	UpdateTestCaseSteps(testCaseID int64, input UpdateTestCaseStepsInput, actor domain.User) ([]domain.TestCaseStep, error)
	ReviewTestCase(testCaseID int64, status string, actor domain.User) (domain.TestCase, error)
	DeprecateTestCase(testCaseID int64, actor domain.User) (domain.TestCase, error)
	CompleteTestCaseExecution(testCaseID int64, result string, actualResult string, actor domain.User) (domain.TestCase, error)
	CompleteTestCaseExecutions(projectID int64, items []CaseExecutionInput, actualResult string, actor domain.User) ([]CaseExecutionReceipt, error)
	AssignTestCase(testCaseID int64, assigneeID int64, actor domain.User) (domain.TestCase, error)
	AssignTestCases(projectID int64, ids []int64, assigneeID int64, actor domain.User) ([]domain.TestCase, [][]domain.TestCaseStep, error)
	CreateAIGenerationJob(input CreateAIGenerationJobInput, actor domain.User) (domain.AIGenerationJob, error)
	AIGenerationJobByID(id int64) (domain.AIGenerationJob, bool)
	ListAIGenerationJobs(projectID, creatorID int64) []domain.AIGenerationJob
	UpdateAIGenerationJobStatus(jobID int64, status string, resultSummary string, errorMessage string) (domain.AIGenerationJob, error)
	ListTestRuns(projectID int64) []domain.TestRun
	CreateTestRun(input CreateTestRunInput, actor domain.User) (domain.TestRun, error)
	TestRunByID(id int64) (domain.TestRun, bool)
	UpdateTestRunStatus(testRunID int64, status string, actor domain.User) (domain.TestRun, error)
	ListTestRunResults(testRunID, viewerID int64) []domain.TestRunResult
	CreateTestRunResult(input CreateTestRunResultInput, actor domain.User) (domain.TestRunResult, error)
	TestRunResultByID(id int64) (domain.TestRunResult, bool)
	UpdateTestRunResult(resultID int64, input UpdateTestRunResultInput, actor domain.User) (domain.TestRunResult, error)
	CreateBugFromTestRunResult(resultID int64, input CreateBugFromTestRunResultInput, actor domain.User) (domain.Bug, domain.TestRunResult, error)
	ListComments(targetType string, targetID int64) []domain.Comment
	ListProjectComments(projectID int64, targetType string) []domain.Comment
	CreateComment(input CreateCommentInput, actor domain.User) (domain.Comment, error)
	UpdateComment(id int64, content string, actor domain.User) (domain.Comment, error)
	DeleteComment(id int64, actor domain.User) error
	ListAttachments(targetType string, targetID int64) []domain.Attachment
	ListProjectAttachments(projectID int64, targetType string) []domain.Attachment
	CreateAttachment(input CreateAttachmentInput, actor domain.User) (domain.Attachment, error)
	DeleteAttachment(attachmentID int64, actor domain.User) (domain.Attachment, error)
	AttachmentByID(id int64) (domain.Attachment, bool)
	ManageDocument(projectID, id int64, folder, name string, remove bool, actor domain.User) error
	ReplaceDocument(projectID, id int64, expectedKey string, input CreateAttachmentInput, actor domain.User) error
	ImportDocumentShortcut(projectID, id int64, expectedKey string, input CreateAttachmentInput, actor domain.User) error
	DocumentEditorContent(projectID, id int64, storageKey string) ([]byte, error)
	DocumentReferences(projectID, id int64, host string) (DocumentReferenceList, error)
	DocumentShareLink(projectID, id int64, role *string) (DocumentShareLink, error)
	ConfigureDocumentLink(projectID, id, userID int64, update DocumentLinkUpdate) (DocumentShareLink, error)
	DocumentLinkByToken(token string) (domain.Attachment, DocumentShareLink, error)
	ResolveDocumentShareLink(token string, userID int64) (projectID, documentID int64, err error)
	DocumentResourceAccess(projectID, id int64, folder string, userID int64) (DocumentAccess, error)
	DocumentLibraryAccess(projectID, userID int64) (map[int64]DocumentAccess, []DocumentFolder, error)
	DocumentFolderByPath(projectID int64, path string) (DocumentFolder, error)
	CreateDocumentFolder(projectID int64, path string, actor domain.User, description ...string) error
	DocumentResourceGrants(projectID, id int64, folder string) (map[int64]DocumentGrant, error)
	DocumentCollaboratorPreview(projectID, id, actorID int64) (CollaboratorPreview, error)
	DocumentInheritedGrants(projectID, id int64, folder string) (map[int64]DocumentAccess, error)
	SetDocumentResourceGrant(projectID, id int64, folder string, memberID int64, grant DocumentGrant, actor domain.User) error
	TransferDocumentResourceOwner(projectID, id int64, folder string, memberID int64, actor domain.User) error
	NotifyDocumentCollaborator(projectID, id int64, folder string, receiverID int64, role DocumentCollaboratorRole, note string, actor domain.User) error
	DocumentSubscription(projectID, id, userID int64, topic string, subscribed *bool) (bool, error)
	DocumentNotifications(projectID, id, userID int64, readIDs []int64) ([]domain.Notification, error)
	DocumentNotificationBadge(projectID, id, userID, afterID int64) (DocumentNotificationBadge, error)
	DocumentReminder(projectID, id int64, key string, userID int64, change bool, at *time.Time, native *NativeReminderDefinition) (*time.Time, error)
	DeliverDocumentReminders(now time.Time, limit int) error
	DocumentReadReceipt(projectID, id, userID int64, receiptID string, mark bool) (DocumentReadReceiptResult, error)
	DocumentPoll(projectID, id int64, pollID string, userID int64, vote *DocumentPollVote, native *NativePollDefinition) (DocumentPollResult, error)
	SaveDocumentEditor(projectID, id int64, expectedKey string, input CreateAttachmentInput, content []byte, actor domain.User) error
	ListActivityLogs(projectID int64) []domain.ActivityLog
	VisibleActivityLogs(projectID, userID int64) []domain.ActivityLog
	RecordTaskViewChange(projectID int64, scope string, actor domain.User) error
	ListActivityPage(filter ActivityPageFilter) (ActivityPage, error)
	ProjectStats(projectID int64) domain.ProjectStats
	ListNotifications(receiverID int64) []domain.Notification
	ProjectMentionDetails(receiverID, projectID int64, mentions []domain.Notification) map[int64]MentionDetails
	NotificationBelongsToProject(notification domain.Notification, projectID int64) bool
	MarkNotificationRead(notificationID int64, receiverID int64) (domain.Notification, error)
	MarkAllNotificationsRead(receiverID int64) []domain.Notification
}
