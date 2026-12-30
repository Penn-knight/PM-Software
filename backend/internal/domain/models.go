package domain

import "time"

const (
	CompanyRoleSuperAdmin   = "super_admin"
	CompanyRoleProjectAdmin = "project_admin"
	CompanyRoleAdmin        = "admin"
	CompanyRoleMember       = "member"
	CompanyRoleGuest        = "guest"

	ProjectRoleOwner     = "owner"
	ProjectRoleProduct   = "product"
	ProjectRoleDeveloper = "developer"
	ProjectRoleTester    = "tester"
	ProjectRoleObserver  = "observer"

	ProjectStatusPlanning = "planning"
	ProjectStatusActive   = "active"
	ProjectStatusArchived = "archived"

	ProjectApprovalStatusPending  = "pending"
	ProjectApprovalStatusApproved = "approved"
	ProjectApprovalStatusRejected = "rejected"

	TaskTypeRequirement   = "requirement"
	TaskTypeDevelopment   = "development"
	TaskTypeTesting       = "testing"
	TaskTypeDocumentation = "documentation"
	TaskTypeDeployment    = "deployment"
	TaskTypeOther         = "other"
	TaskStatusNew         = "new"
	TaskStatusTodo        = "todo"
	TaskStatusAssigned    = "assigned"
	TaskStatusInProgress  = "in_progress"
	TaskStatusBlocked     = "blocked"
	TaskStatusFixed       = "fixed"
	TaskStatusReview      = "review"
	TaskStatusVerified    = "verified"
	TaskStatusDone        = "done"
	TaskStatusClosed      = "closed"
	TaskStatusReopened    = "reopened"
	TaskStatusRejected    = "rejected"
	TaskStatusDeferred    = "deferred"
	TaskStatusCancelled   = "cancelled"
	TaskPriorityP0        = "P0"
	TaskPriorityP1        = "P1"
	TaskPriorityP2        = "P2"
	TaskPriorityP3        = "P3"
	TaskPriorityP4        = "P4"

	BugStatusNew          = "new"
	BugStatusAssigned     = "assigned"
	BugStatusInProgress   = "in_progress"
	BugStatusFixed        = "fixed"
	BugStatusReadyForTest = "ready_for_test"
	BugStatusVerified     = "verified"
	BugStatusClosed       = "closed"
	BugStatusReopened     = "reopened"
	BugStatusRejected     = "rejected"
	BugStatusDeferred     = "deferred"
	BugSeverityBlocker    = "blocker"
	BugSeverityCritical   = "critical"
	BugSeverityMajor      = "major"
	BugSeverityMinor      = "minor"
	BugSeveritySuggestion = "suggestion"

	TestCaseStatusDraft         = "draft"
	TestCaseStatusPendingReview = "pending_review"
	TestCaseStatusApproved      = "approved"
	TestCaseStatusRejected      = "rejected"
	TestCaseStatusInLibrary     = "in_library"
	TestCaseStatusDeprecated    = "deprecated"
	TestCaseSourceManual        = "manual"
	TestCaseSourceAI            = "ai"
	TestCaseSourceImport        = "import"

	TestRunStatusPlanned  = "planned"
	TestRunStatusRunning  = "running"
	TestRunStatusFinished = "finished"
	TestResultNotRun      = "not_run"
	TestResultPassed      = "passed"
	TestResultFailed      = "failed"
	TestResultBlocked     = "blocked"
	TestResultSkipped     = "skipped"

	AIGenerationJobStatusPending   = "pending"
	AIGenerationJobStatusRunning   = "running"
	AIGenerationJobStatusCompleted = "completed"
	AIGenerationJobStatusFailed    = "failed"
	AIGenerationJobStatusCanceled  = "canceled"
)

type User struct {
	ID          int64      `json:"id"`
	Username    string     `json:"username"`
	DisplayName string     `json:"display_name"`
	Email       string     `json:"email"`
	AvatarURL   string     `json:"avatar_url"`
	Status      string     `json:"status"`
	CompanyRole string     `json:"company_role"`
	LastLoginAt *time.Time `json:"last_login_at,omitempty"`
}

type Project struct {
	ID          int64     `json:"id"`
	Name        string    `json:"name"`
	Code        string    `json:"code"`
	Description string    `json:"description"`
	ImageData   string    `json:"image_data"`
	Status      string    `json:"status"`
	OwnerID     int64     `json:"owner_id"`
	CreatedAt   time.Time `json:"created_at"`
	UpdatedAt   time.Time `json:"updated_at"`
}

type ProjectGroup struct {
	ID          int64     `json:"id"`
	Name        string    `json:"name"`
	Code        string    `json:"code"`
	Description string    `json:"description"`
	Status      string    `json:"status"`
	OwnerID     int64     `json:"owner_id"`
	CreatedAt   time.Time `json:"created_at"`
	UpdatedAt   time.Time `json:"updated_at"`
}

type ProjectGroupProject struct {
	ID             int64     `json:"id"`
	ProjectGroupID int64     `json:"project_group_id"`
	ProjectID      int64     `json:"project_id"`
	AddedBy        int64     `json:"added_by"`
	AddedAt        time.Time `json:"added_at"`
}

type ProjectGroupSummary struct {
	ProjectGroup
	ProjectCount       int `json:"project_count"`
	ActiveProjectCount int `json:"active_project_count"`
	OpenTaskCount      int `json:"open_task_count"`
	OpenBugCount       int `json:"open_bug_count"`
	CriticalBugCount   int `json:"critical_bug_count"`
}

type ProjectApproval struct {
	ID            int64      `json:"id"`
	Name          string     `json:"name"`
	Code          string     `json:"code"`
	Description   string     `json:"description"`
	ApplicantID   int64      `json:"applicant_id"`
	Status        string     `json:"status"`
	ReviewerID    int64      `json:"reviewer_id"`
	ReviewComment string     `json:"review_comment"`
	ProjectID     int64      `json:"project_id"`
	CreatedAt     time.Time  `json:"created_at"`
	ReviewedAt    *time.Time `json:"reviewed_at,omitempty"`
}

type ProjectMember struct {
	ID        int64     `json:"id"`
	ProjectID int64     `json:"project_id"`
	UserID    int64     `json:"user_id"`
	Role      string    `json:"role"`
	JoinedAt  time.Time `json:"joined_at"`
}

type DateReminderDelivery struct {
	ID             int64      `json:"id"`
	DateSettingID  int64      `json:"date_setting_id"`
	ReceiverID     int64      `json:"receiver_id"`
	DueAt          time.Time  `json:"due_at"`
	Status         string     `json:"status"`
	ClaimToken     string     `json:"claim_token"`
	ClaimedAt      *time.Time `json:"claimed_at,omitempty"`
	ClaimExpiresAt *time.Time `json:"claim_expires_at,omitempty"`
	DisplayedAt    *time.Time `json:"displayed_at,omitempty"`
	CleanupAt      *time.Time `json:"cleanup_at,omitempty"`
	CreatedAt      time.Time  `json:"created_at"`
	UpdatedAt      time.Time  `json:"updated_at"`
	// The following fields are transient claim projections joined from the
	// current date setting/entity. They are not persisted in the delivery row.
	ProjectID  int64  `json:"project_id,omitempty"`
	EntityType string `json:"entity_type,omitempty"`
	EntityID   int64  `json:"entity_id,omitempty"`
	FieldKey   string `json:"field_key,omitempty"`
	Title      string `json:"title,omitempty"`
	StartAt    string `json:"start_at,omitempty"`
	EndAt      string `json:"end_at,omitempty"`
	RemindAt   string `json:"remind_at,omitempty"`
}

type WorkCalendarDay struct {
	Date          string     `json:"date"`
	Kind          string     `json:"kind"`
	OfficialKind  string     `json:"official_kind,omitempty"`
	OverrideKind  string     `json:"override_kind,omitempty"`
	Source        string     `json:"source"`
	SourceRef     string     `json:"source_ref,omitempty"`
	Year          int        `json:"year"`
	AdminOverride bool       `json:"admin_override"`
	UpdatedBy     int64      `json:"updated_by,omitempty"`
	UpdatedAt     *time.Time `json:"updated_at,omitempty"`
}

type ProjectModule struct {
	ID        int64     `json:"id"`
	ProjectID int64     `json:"project_id"`
	Name      string    `json:"name"`
	ParentID  int64     `json:"parent_id"`
	SortOrder int       `json:"sort_order"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
}

type ProjectVersion struct {
	ID          int64     `json:"id"`
	ProjectID   int64     `json:"project_id"`
	Name        string    `json:"name"`
	Description string    `json:"description"`
	Status      string    `json:"status"`
	ReleaseDate string    `json:"release_date"`
	CreatedBy   int64     `json:"created_by"`
	CreatedAt   time.Time `json:"created_at"`
	UpdatedAt   time.Time `json:"updated_at"`
}

type TaskCustomFieldDefinition struct {
	ID          int64      `json:"id"`
	ProjectID   int64      `json:"project_id"`
	FieldID     string     `json:"field_id"`
	Description string     `json:"description"`
	Title       string     `json:"title"`
	FieldType   string     `json:"field_type"`
	Options     []string   `json:"options"`
	CreatedBy   int64      `json:"created_by"`
	CreatedAt   time.Time  `json:"created_at"`
	UpdatedAt   time.Time  `json:"updated_at"`
	DeletedAt   *time.Time `json:"deleted_at,omitempty"`
}

type Task struct {
	TaskGroupID   int64          `json:"task_group_id"`
	ID            int64          `json:"id"`
	ProjectID     int64          `json:"project_id"`
	ParentTaskID  int64          `json:"parent_task_id"`
	CommentCount  int            `json:"comment_count"`
	ModuleID      int64          `json:"module_id"`
	VersionID     int64          `json:"version_id"`
	Title         string         `json:"title"`
	Description   string         `json:"description"`
	Type          string         `json:"type"`
	Status        string         `json:"status"`
	Priority      string         `json:"priority"`
	AssigneeID    int64          `json:"assignee_id"`
	ReporterID    int64          `json:"reporter_id"`
	StartDate     string         `json:"start_date"`
	DueDate       string         `json:"due_date"`
	TaskListID    int64          `json:"task_list_id"`
	CustomFields  map[string]any `json:"custom_fields"`
	FollowerIDs   []int64        `json:"follower_ids"`
	EstimateHours float64        `json:"estimate_hours"`
	ActualHours   float64        `json:"actual_hours"`
	Progress      int            `json:"progress"`
	CloseReason   string         `json:"close_reason"`
	BlockReason   string         `json:"block_reason"`
	CancelReason  string         `json:"cancel_reason"`
	StartedAt     *time.Time     `json:"started_at,omitempty"`
	CompletedAt   *time.Time     `json:"completed_at,omitempty"`
	ClosedAt      *time.Time     `json:"closed_at,omitempty"`
	CreatedBy     int64          `json:"created_by"`
	UpdatedBy     int64          `json:"updated_by"`
	CreatedAt     time.Time      `json:"created_at"`
	UpdatedAt     time.Time      `json:"updated_at"`
}

type TaskList struct {
	ID        int64     `json:"id"`
	ProjectID int64     `json:"project_id"`
	ParentID  int64     `json:"parent_id"`
	OwnerID   int64     `json:"owner_id"`
	Name      string    `json:"name"`
	CreatedBy int64     `json:"created_by"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
}

func (list TaskList) OwnerUserID() int64 {
	if list.OwnerID > 0 {
		return list.OwnerID
	}
	return list.CreatedBy
}

type TaskFollower struct {
	TaskID    int64     `json:"task_id"`
	UserID    int64     `json:"user_id"`
	CreatedAt time.Time `json:"created_at"`
}

type TaskWorkLog struct {
	ID          int64     `json:"id"`
	ProjectID   int64     `json:"project_id"`
	TaskID      int64     `json:"task_id"`
	UserID      int64     `json:"user_id"`
	Minutes     int       `json:"minutes"`
	WorkDate    string    `json:"work_date"`
	Description string    `json:"description"`
	CreatedAt   time.Time `json:"created_at"`
}

type TaskWorkLogEntry struct {
	ID          int64     `json:"id"`
	ProjectID   int64     `json:"project_id"`
	ProjectName string    `json:"project_name"`
	TaskID      int64     `json:"task_id"`
	TaskTitle   string    `json:"task_title"`
	UserID      int64     `json:"user_id"`
	UserName    string    `json:"user_name"`
	Minutes     int       `json:"minutes"`
	WorkDate    string    `json:"work_date"`
	Description string    `json:"description"`
	CreatedAt   time.Time `json:"created_at"`
}

type TaskWorkLogUserSummary struct {
	UserID   int64  `json:"user_id"`
	UserName string `json:"user_name"`
	Minutes  int    `json:"minutes"`
}

type TaskWorkLogSummary struct {
	TotalMinutes int                      `json:"total_minutes"`
	LogCount     int                      `json:"log_count"`
	UserMinutes  []TaskWorkLogUserSummary `json:"user_minutes"`
}

type Bug struct {
	CommentCount           int          `json:"comment_count"`
	BugListID              int64        `json:"bug_list_id"`
	BugGroupID             int64        `json:"bug_group_id"`
	FollowerIDs            []int64      `json:"follower_ids,omitempty"`
	ID                     int64        `json:"id"`
	BugCode                string       `json:"bug_code"`
	ProjectID              int64        `json:"project_id"`
	ModuleID               int64        `json:"module_id"`
	FoundVersionID         int64        `json:"found_version_id"`
	FixedVersionID         int64        `json:"fixed_version_id"`
	RelatedTaskID          int64        `json:"related_task_id"`
	RelatedTestCaseID      int64        `json:"related_test_case_id"`
	RelatedTestRunResultID int64        `json:"related_test_run_result_id"`
	Title                  string       `json:"title"`
	Description            string       `json:"description"`
	Type                   string       `json:"type"`
	IsReproducible         bool         `json:"is_reproducible"`
	Platforms              []string     `json:"platforms"`
	Attachments            []Attachment `json:"attachments"`
	Severity               string       `json:"severity"`
	Priority               string       `json:"priority"`
	Status                 string       `json:"status"`
	AssigneeID             int64        `json:"assignee_id"`
	ReporterID             int64        `json:"reporter_id"`
	StartDate              string       `json:"start_date"`
	DueDate                string       `json:"due_date"`
	ReproduceSteps         string       `json:"reproduce_steps"`
	ExpectedResult         string       `json:"expected_result"`
	ActualResult           string       `json:"actual_result"`
	Environment            string       `json:"environment"`
	FixNote                string       `json:"fix_note"`
	VerifyNote             string       `json:"verify_note"`
	RejectReason           string       `json:"reject_reason"`
	ReopenReason           string       `json:"reopen_reason"`
	CloseReason            string       `json:"close_reason"`
	DeferReason            string       `json:"defer_reason"`
	ReopenCount            int          `json:"reopen_count"`
	FixedAt                *time.Time   `json:"fixed_at,omitempty"`
	VerifiedAt             *time.Time   `json:"verified_at,omitempty"`
	ClosedAt               *time.Time   `json:"closed_at,omitempty"`
	CreatedBy              int64        `json:"created_by"`
	UpdatedBy              int64        `json:"updated_by"`
	CreatedAt              time.Time    `json:"created_at"`
	UpdatedAt              time.Time    `json:"updated_at"`
}

type TestCase struct {
	Remark          *string    `json:"remark,omitempty"`
	ImportModule    string     `json:"import_module,omitempty"`
	ImportFeature   string     `json:"import_feature,omitempty"`
	SourceCaseID    int64      `json:"source_case_id"`
	AssignedBy      int64      `json:"assigned_by"`
	ExecutionResult string     `json:"execution_result"`
	ActualResult    string     `json:"actual_result"`
	CompletedAt     *time.Time `json:"completed_at,omitempty"`
	ID              int64      `json:"id"`
	CaseCode        string     `json:"case_code"`
	ProjectID       int64      `json:"project_id"`
	ModuleID        int64      `json:"module_id"`
	VersionID       int64      `json:"version_id"`
	SourceTaskID    int64      `json:"source_task_id"`
	Title           string     `json:"title"`
	Precondition    string     `json:"precondition"`
	Priority        string     `json:"priority"`
	CaseType        string     `json:"case_type"`
	Status          string     `json:"status"`
	Source          string     `json:"source"`
	AIJobID         int64      `json:"ai_job_id"`
	AssigneeID      int64      `json:"assignee_id"`
	ReviewedBy      int64      `json:"reviewed_by"`
	ReviewedAt      *time.Time `json:"reviewed_at,omitempty"`
	RejectReason    string     `json:"reject_reason"`
	LibraryAt       *time.Time `json:"library_at,omitempty"`
	VersionNo       int        `json:"version_no"`
	CreatedBy       int64      `json:"created_by"`
	UpdatedBy       int64      `json:"updated_by"`
	CreatedAt       time.Time  `json:"created_at"`
	UpdatedAt       time.Time  `json:"updated_at"`
}

type TestCaseStep struct {
	ID             int64     `json:"id"`
	TestCaseID     int64     `json:"test_case_id"`
	StepOrder      int       `json:"step_order"`
	Action         string    `json:"action"`
	ExpectedResult string    `json:"expected_result"`
	CreatedAt      time.Time `json:"created_at"`
	UpdatedAt      time.Time `json:"updated_at"`
}

type AIGenerationJob struct {
	ID             int64      `json:"id"`
	ProjectID      int64      `json:"project_id"`
	ModuleID       int64      `json:"module_id"`
	VersionID      int64      `json:"version_id"`
	SourceType     string     `json:"source_type"`
	SourceID       int64      `json:"source_id"`
	PromptInput    string     `json:"prompt_input"`
	RawResponse    string     `json:"raw_response"`
	ParsedResponse string     `json:"parsed_response"`
	Status         string     `json:"status"`
	ResultSummary  string     `json:"result_summary"`
	ErrorMessage   string     `json:"error_message"`
	CreatedBy      int64      `json:"created_by"`
	StartedAt      *time.Time `json:"started_at,omitempty"`
	FinishedAt     *time.Time `json:"finished_at,omitempty"`
	CreatedAt      time.Time  `json:"created_at"`
	UpdatedAt      time.Time  `json:"updated_at"`
}

type TaskFlowLog struct {
	ID         int64     `json:"id"`
	TaskID     int64     `json:"task_id"`
	FromStatus string    `json:"from_status"`
	ToStatus   string    `json:"to_status"`
	OperatorID int64     `json:"operator_id"`
	Comment    string    `json:"comment"`
	CreatedAt  time.Time `json:"created_at"`
}

type BugFlowLog struct {
	ID         int64     `json:"id"`
	BugID      int64     `json:"bug_id"`
	FromStatus string    `json:"from_status"`
	ToStatus   string    `json:"to_status"`
	OperatorID int64     `json:"operator_id"`
	Comment    string    `json:"comment"`
	CreatedAt  time.Time `json:"created_at"`
}

type TestCaseReviewLog struct {
	ID         int64     `json:"id"`
	TestCaseID int64     `json:"test_case_id"`
	Action     string    `json:"action"`
	ReviewerID int64     `json:"reviewer_id"`
	Comment    string    `json:"comment"`
	CreatedAt  time.Time `json:"created_at"`
}

type TestCaseVersion struct {
	ID           int64     `json:"id"`
	TestCaseID   int64     `json:"test_case_id"`
	VersionNo    int       `json:"version_no"`
	SnapshotJSON string    `json:"snapshot_json"`
	CreatedBy    int64     `json:"created_by"`
	CreatedAt    time.Time `json:"created_at"`
}

type TestRun struct {
	ID         int64      `json:"id"`
	ProjectID  int64      `json:"project_id"`
	VersionID  int64      `json:"version_id"`
	Name       string     `json:"name"`
	Status     string     `json:"status"`
	CreatedBy  int64      `json:"created_by"`
	StartedAt  *time.Time `json:"started_at,omitempty"`
	FinishedAt *time.Time `json:"finished_at,omitempty"`
	CreatedAt  time.Time  `json:"created_at"`
	UpdatedAt  time.Time  `json:"updated_at"`
}

type TestRunResult struct {
	ID           int64     `json:"id"`
	TestRunID    int64     `json:"test_run_id"`
	TestCaseID   int64     `json:"test_case_id"`
	ExecutorID   int64     `json:"executor_id"`
	Result       string    `json:"result"`
	ActualResult string    `json:"actual_result"`
	BugID        int64     `json:"bug_id"`
	ExecutedAt   time.Time `json:"executed_at"`
	CreatedAt    time.Time `json:"created_at"`
	UpdatedAt    time.Time `json:"updated_at"`
}

type ActivityLog struct {
	ID         int64     `json:"id"`
	ProjectID  int64     `json:"project_id"`
	ActorID    int64     `json:"actor_id"`
	TargetType string    `json:"target_type"`
	TargetID   int64     `json:"target_id"`
	Action     string    `json:"action"`
	OldValue   string    `json:"old_value"`
	NewValue   string    `json:"new_value"`
	CreatedAt  time.Time `json:"created_at"`
}

type Comment struct {
	ParentID    int64        `json:"parent_id"`
	ID          int64        `json:"id"`
	ProjectID   int64        `json:"project_id"`
	TargetType  string       `json:"target_type"`
	TargetID    int64        `json:"target_id"`
	AuthorID    int64        `json:"author_id"`
	Content     string       `json:"content"`
	Attachments []Attachment `json:"attachments"`
	CreatedAt   time.Time    `json:"created_at"`
	UpdatedAt   time.Time    `json:"updated_at"`
}

type Attachment struct {
	OwnerProjectRoot bool       `json:"-"`
	UpdatedAt        *time.Time `json:"updated_at,omitempty"`
	DocumentPath     string     `json:"document_path,omitempty"`
	ID               int64      `json:"id"`
	ProjectID        int64      `json:"project_id"`
	TargetType       string     `json:"target_type"`
	TargetID         int64      `json:"target_id"`
	CommentID        int64      `json:"comment_id,omitempty"`
	FileName         string     `json:"file_name"`
	FileSize         int64      `json:"file_size"`
	ContentType      string     `json:"content_type"`
	StorageKey       string     `json:"storage_key"`
	UploadedBy       int64      `json:"uploaded_by"`
	CreatedAt        time.Time  `json:"created_at"`
}

// ReportStatus retains the workflow value until the matching project's
// list and group have been resolved, including when a group was removed.
type ReportStatus struct {
	ListID, GroupID int64
	Status          string
}

type ProjectStats struct {
	// Report buckets distinguish a list's visible group from the underlying workflow code.
	TaskReportStatuses map[ReportStatus]int `json:"-"`
	BugReportStatuses  map[ReportStatus]int `json:"-"`

	CaseExecutionStatuses   map[string]int `json:"-"`
	ProjectID               int64          `json:"project_id"`
	TasksTotal              int            `json:"tasks_total"`
	TasksDone               int            `json:"tasks_done"`
	TasksActive             int            `json:"tasks_active"`
	BugsTotal               int            `json:"bugs_total"`
	BugsOpen                int            `json:"bugs_open"`
	BugsClosed              int            `json:"bugs_closed"`
	CriticalBugs            int            `json:"critical_bugs"`
	TestCasesTotal          int            `json:"test_cases_total"`
	TestRunsTotal           int            `json:"test_runs_total"`
	TestResultsTotal        int            `json:"test_results_total"`
	TestResultsPassed       int            `json:"test_results_passed"`
	TestResultsFailed       int            `json:"test_results_failed"`
	TestResultsBlocked      int            `json:"test_results_blocked"`
	TestResultsSkipped      int            `json:"test_results_skipped"`
	WorkLogMinutesTotal     int            `json:"work_log_minutes_total"`
	TaskStatusDistribution  map[string]int `json:"task_status_distribution"`
	BugStatusDistribution   map[string]int `json:"bug_status_distribution"`
	BugSeverityDistribution map[string]int `json:"bug_severity_distribution"`
	TestResultDistribution  map[string]int `json:"test_result_distribution"`
}

type NotificationActor struct {
	ID          int64  `json:"id"`
	DisplayName string `json:"display_name"`
	AvatarURL   string `json:"avatar_url,omitempty"`
}

type Notification struct {
	ActorID        int64              `json:"actor_id"`
	Actor          *NotificationActor `json:"actor,omitempty"`
	ID             int64              `json:"id"`
	ReceiverID     int64              `json:"receiver_id"`
	Title          string             `json:"title"`
	Content        string             `json:"content"`
	TargetType     string             `json:"target_type"`
	TargetID       int64              `json:"target_id"`
	TargetTitle    string             `json:"target_title,omitempty"`
	CommentContent string             `json:"comment_content,omitempty"`
	ReadAt         *time.Time         `json:"read_at,omitempty"`
	CreatedAt      time.Time          `json:"created_at"`
}

func IsCompanyAdmin(role string) bool {
	return role == CompanyRoleAdmin || role == CompanyRoleSuperAdmin
}
