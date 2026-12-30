package app

import (
	"bytes"
	"crypto/rand"
	"encoding/csv"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"mime"
	"mime/multipart"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"project-management-system/backend/internal/auth"
	"project-management-system/backend/internal/cache"
	"project-management-system/backend/internal/docs"
	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/storage"
	"project-management-system/backend/internal/store"
)

type App struct {
	mux             *http.ServeMux
	store           store.Store
	tokens          *auth.TokenService
	redis           *cache.RedisClient
	minio           *storage.MinIOClient
	aiClient        *http.Client
	publicBaseURL   *url.URL
	activityChanges activityChangeSignal
	blockFiles      nativeBlockCache
	feishu          feishuBotClient
	avatarThumbs    notificationAvatarCache
}

type testRunReportSummary struct {
	Total    int     `json:"total"`
	Passed   int     `json:"passed"`
	Failed   int     `json:"failed"`
	Blocked  int     `json:"blocked"`
	Skipped  int     `json:"skipped"`
	PassRate float64 `json:"pass_rate"`
}

type testRunReportData struct {
	TestRun  domain.TestRun         `json:"test_run"`
	Summary  testRunReportSummary   `json:"summary"`
	BugCount int                    `json:"bug_count"`
	Results  []domain.TestRunResult `json:"results"`
}

type projectReportItem struct {
	Key     string  `json:"key"`
	Label   string  `json:"label"`
	Count   int     `json:"count"`
	Percent float64 `json:"percent"`
}

type projectReportSection struct {
	Key   string              `json:"key"`
	Title string              `json:"title"`
	Items []projectReportItem `json:"items"`
}

type projectReportData struct {
	ResolvedFields bool                   `json:"resolved_fields"`
	ProjectID      int64                  `json:"project_id"`
	Summary        domain.ProjectStats    `json:"summary"`
	TotalWorkItems int                    `json:"total_work_items"`
	OpenWorkItems  int                    `json:"open_work_items"`
	PassRate       float64                `json:"pass_rate"`
	BugCloseRate   float64                `json:"bug_close_rate"`
	TaskDoneRate   float64                `json:"task_done_rate"`
	Sections       []projectReportSection `json:"sections"`
}

type searchResult struct {
	Type        string `json:"type"`
	ID          int64  `json:"id"`
	ProjectID   int64  `json:"project_id"`
	ProjectName string `json:"project_name"`
	Title       string `json:"title"`
	Description string `json:"description"`
	Status      string `json:"status"`
}

type projectListMember struct {
	UserID      int64  `json:"user_id"`
	DisplayName string `json:"display_name"`
	AvatarURL   string `json:"avatar_url"`
}

type projectListItem struct {
	PermissionActorID    int64           `json:"permission_actor_id"`
	EffectivePermissions map[string]bool `json:"effective_permissions"`
	domain.Project
	Members     []projectListMember `json:"members"`
	MemberCount int                 `json:"member_count"`
}

type taskActivityActor struct {
	ID          int64  `json:"id"`
	DisplayName string `json:"display_name"`
}

type taskActivityTask struct {
	ID           int64  `json:"id"`
	Title        string `json:"title"`
	TaskListID   int64  `json:"task_list_id"`
	TaskListName string `json:"task_list_name"`
}

type taskActivityLog struct {
	domain.ActivityLog
	TargetTitle        string              `json:"target_title,omitempty"`
	TargetDeleted      bool                `json:"target_deleted,omitempty"`
	Actor              taskActivityActor   `json:"actor"`
	Task               taskActivityTask    `json:"task"`
	Attachment         *domain.Attachment  `json:"attachment,omitempty"`
	CommentID          int64               `json:"comment_id,omitempty"`
	CommentAttachments []domain.Attachment `json:"comment_attachments,omitempty"`
	OldValueLabel      string              `json:"old_value_label"`
	NewValueLabel      string              `json:"new_value_label"`
}

type bugActivityBug struct {
	ID          int64  `json:"id"`
	Title       string `json:"title"`
	ProjectName string `json:"project_name"`
}

type bugActivityLog struct {
	TargetTitle   string `json:"target_title,omitempty"`
	TargetDeleted bool   `json:"target_deleted,omitempty"`
	domain.ActivityLog
	Actor              taskActivityActor   `json:"actor"`
	Bug                bugActivityBug      `json:"bug"`
	Attachment         *domain.Attachment  `json:"attachment,omitempty"`
	CommentID          int64               `json:"comment_id,omitempty"`
	CommentAttachments []domain.Attachment `json:"comment_attachments,omitempty"`
	OldValueLabel      string              `json:"old_value_label"`
	NewValueLabel      string              `json:"new_value_label"`
}

type bugDetailPerson struct {
	ID          int64  `json:"id"`
	Username    string `json:"username"`
	DisplayName string `json:"display_name"`
	AvatarURL   string `json:"avatar_url"`
}

type testRunResultDetail struct {
	domain.TestRunResult
	Attachments []domain.Attachment `json:"attachments"`
}

func NewTestServer(options ...Option) http.Handler {
	return New(store.NewMemoryStore(), auth.NewTokenService("local-test-secret"), "", nil, nil, options...).Routes()
}

func New(data store.Store, tokens *auth.TokenService, frontendDir string, redisClient *cache.RedisClient, minioClient *storage.MinIOClient, options ...Option) *App {
	app := &App{
		mux:      http.NewServeMux(),
		store:    data,
		tokens:   tokens,
		redis:    redisClient,
		minio:    minioClient,
		aiClient: &http.Client{Timeout: 480 * time.Second},
	}
	for _, option := range options {
		option(app)
	}
	app.routes(frontendDir)
	return app
}

func (app *App) Routes() http.Handler {
	return app.notifyActivityChanges(app.mux)
}

func (app *App) routes(frontendDir string) {
	app.mux.HandleFunc("POST /api/v1/group-bot/{project}/messages", app.groupGatewayMessage)
	app.mux.HandleFunc("POST /api/v1/group-bot/{project}/feishu", app.groupFeishuMessage)
	app.mux.HandleFunc("POST /api/v1/group-bot/{project}/dingtalk", app.groupDingTalkMessage)
	app.mux.HandleFunc("/api/v1/health", app.health)
	app.mux.HandleFunc("/api/v1/openapi.json", app.openapi)
	app.mux.HandleFunc("/api/v1/docs", app.swaggerUI)
	app.mux.HandleFunc("/api/v1/auth/login", app.login)
	app.mux.HandleFunc("/api/v1/auth/refresh", app.refreshToken)
	app.mux.HandleFunc("/api/v1/auth/me", app.me)
	app.mux.HandleFunc("/api/v1/auth/me/profile", app.updateMyProfile)
	app.mux.HandleFunc("/api/v1/auth/me/password", app.changeMyPassword)
	app.mux.HandleFunc("/api/v1/auth/me/avatar", app.updateMyAvatar)
	app.mux.HandleFunc("/api/v1/enterprise/invitations", app.enterpriseInvitations)
	app.mux.HandleFunc("/api/v1/enterprise/register", app.enterpriseRegister)
	app.mux.HandleFunc("/api/v1/users", app.users)
	app.mux.HandleFunc("/api/v1/users/", app.userResource)
	app.mux.HandleFunc("/api/v1/notifications", app.notifications)
	app.mux.HandleFunc("/api/v1/notifications/", app.notificationResource)
	app.mux.HandleFunc("/api/v1/dashboard/my-work", app.myWorkDashboard)
	app.mux.HandleFunc("/api/v1/dashboard/activity", app.activityHistory)
	app.mux.HandleFunc("/api/v1/work-item-followers", app.workItemFollowers)
	app.mux.HandleFunc("/api/v1/search", app.search)
	app.mux.HandleFunc("/api/v1/project-approvals", app.projectApprovals)
	app.mux.HandleFunc("/api/v1/project-approvals/", app.projectApprovalResource)
	app.mux.HandleFunc("/api/v1/project-groups", app.projectGroups)
	app.mux.HandleFunc("/api/v1/project-groups/", app.projectGroupResource)
	app.mux.HandleFunc("/api/v1/projects", app.projects)
	app.mux.HandleFunc("/api/v1/projects/", app.projectResource)
	app.mux.HandleFunc("/api/v1/work-logs", app.workLogCenter)
	app.mux.HandleFunc("/api/v1/date-settings/", app.dateSettingResource)
	app.mux.HandleFunc("/api/v1/task-desktop-reminders/claim", app.taskDesktopClaim)
	app.mux.HandleFunc("/api/v1/task-desktop-reminders/ack", app.taskDesktopAck)
	app.mux.HandleFunc("/api/v1/date-reminders/pending", app.dateReminderPending)
	app.mux.HandleFunc("/api/v1/date-reminders/ack", app.dateReminderAck)
	app.mux.HandleFunc("/api/v1/admin/work-calendar/", app.adminWorkCalendar)
	app.mux.HandleFunc("/api/v1/tasks/", app.taskResource)
	app.mux.HandleFunc("/api/v1/bugs/", app.bugResource)
	app.mux.HandleFunc("/api/v1/test-cases/", app.testCaseResource)
	app.mux.HandleFunc("/api/v1/attachments/", app.attachmentResource)
	app.mux.HandleFunc("/api/v1/document-reports/", app.documentReportResource)
	app.mux.HandleFunc("/api/v1/shared-sheets/", app.sharedSheet)
	app.mux.HandleFunc("/api/v1/permissions", app.permissions)
	app.mux.HandleFunc("/api/v1/ai/jobs/", app.aiJobResource)
	app.mux.HandleFunc("/api/v1/test-runs/", app.testRunResource)
	app.mux.HandleFunc("/api/v1/test-run-results/", app.testRunResultResource)
	if frontendDir != "" {
		app.mux.Handle("/", http.FileServer(http.Dir(frontendDir)))
	}
}

const (
	dateReminderDefaultLimit = 3
	dateReminderMaxLimit     = 3
	dateReminderClaimTTL     = time.Minute
	dateReminderCleanupAfter = 24 * time.Hour
)

type workCalendarMutation struct {
	Date string `json:"date"`
	Kind string `json:"kind"`
}
type workCalendarClear struct {
	Date string `json:"date"`
}

func (app *App) adminWorkCalendar(w http.ResponseWriter, r *http.Request) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	if !domain.IsCompanyAdmin(user.CompanyRole) {
		writeError(w, http.StatusForbidden, "admin role required")
		return
	}
	raw := strings.TrimPrefix(r.URL.Path, "/api/v1/admin/work-calendar/")
	if strings.Contains(raw, "/") {
		writeError(w, http.StatusNotFound, "not found")
		return
	}
	year, err := strconv.Atoi(raw)
	if err != nil || year < 1900 || year > 9999 {
		writeDateSettingResponseError(w, http.StatusBadRequest, "work_calendar_invalid", "工作日历年份不正确")
		return
	}
	switch r.Method {
	case http.MethodGet:
		days, err := app.store.ListWorkCalendarYear(year)
		if err != nil {
			writeWorkCalendarError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"year": year, "days": days})
	case http.MethodPut:
		var input workCalendarMutation
		if err := decodeDateSettingJSON(r, &input); err != nil || !domain.ValidateWorkCalendarDate(input.Date, year) || !domain.ValidateWorkCalendarKind(input.Kind) {
			writeDateSettingResponseError(w, http.StatusBadRequest, "work_calendar_invalid", "工作日历设置不正确")
			return
		}
		day, err := app.store.SetWorkCalendarOverride(input.Date, input.Kind, user)
		if err != nil {
			writeWorkCalendarError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"day": day})
	case http.MethodDelete:
		var input workCalendarClear
		if err := decodeDateSettingJSON(r, &input); err != nil || !domain.ValidateWorkCalendarDate(input.Date, year) {
			writeDateSettingResponseError(w, http.StatusBadRequest, "work_calendar_invalid", "工作日历日期不正确")
			return
		}
		day, err := app.store.ClearWorkCalendarOverride(input.Date, user)
		if err != nil {
			writeWorkCalendarError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"day": day})
	default:
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
	}
}

func writeWorkCalendarError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, domain.ErrInvalidWorkCalendarDay):
		writeDateSettingResponseError(w, http.StatusBadRequest, "work_calendar_invalid", "工作日历设置不正确")
	case errors.Is(err, store.ErrUnauthorized):
		writeError(w, http.StatusForbidden, "admin role required")
	case errors.Is(err, store.ErrNotFound):
		writeError(w, http.StatusNotFound, "not found")
	default:
		writeError(w, http.StatusInternalServerError, "work calendar unavailable")
	}
}

func (app *App) dateReminderPending(w http.ResponseWriter, r *http.Request) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	limit := dateReminderDefaultLimit
	if raw := strings.TrimSpace(r.URL.Query().Get("limit")); raw != "" {
		parsed, err := strconv.Atoi(raw)
		if err != nil || parsed < 1 || parsed > dateReminderMaxLimit {
			writeDateSettingResponseError(w, http.StatusBadRequest, "reminder_limit_invalid", "提醒数量必须在 1 到 3 之间")
			return
		}
		limit = parsed
	}
	tokenBytes := make([]byte, 16)
	if _, err := rand.Read(tokenBytes); err != nil {
		writeDateSettingResponseError(w, http.StatusInternalServerError, "internal_error", "提醒服务暂时不可用，请稍后重试")
		return
	}
	claimToken := hex.EncodeToString(tokenBytes)
	deliveries, err := app.store.ClaimDateReminderDeliveries(user.ID, limit, claimToken, time.Now(), dateReminderClaimTTL)
	if err != nil {
		writeDateReminderError(w, err)
		return
	}
	cards := make([]dateReminderCard, 0, len(deliveries))
	for _, delivery := range deliveries {
		cards = append(cards, dateReminderCardFromDelivery(delivery))
	}
	writeJSON(w, http.StatusOK, map[string]any{"date_reminders": cards})
}

type dateReminderAckRequest struct {
	DeliveryID int64  `json:"delivery_id"`
	ClaimToken string `json:"claim_token"`
}

func (app *App) dateReminderAck(w http.ResponseWriter, r *http.Request) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	var input dateReminderAckRequest
	if err := decodeDateSettingJSON(r, &input); err != nil || input.DeliveryID <= 0 || strings.TrimSpace(input.ClaimToken) == "" {
		writeDateSettingResponseError(w, http.StatusBadRequest, "reminder_ack_invalid", "提醒确认参数不正确")
		return
	}
	delivery, err := app.store.AcknowledgeDateReminderDelivery(user.ID, input.DeliveryID, input.ClaimToken, time.Now(), dateReminderCleanupAfter)
	if err != nil {
		writeDateReminderError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"delivery_id": delivery.ID, "status": delivery.Status, "displayed_at": delivery.DisplayedAt, "cleanup_at": delivery.CleanupAt})
}

type dateReminderCard struct {
	DeliveryID       int64  `json:"delivery_id"`
	ClaimToken       string `json:"claim_token"`
	ProjectID        int64  `json:"project_id"`
	EntityType       string `json:"entity_type"`
	EntityID         int64  `json:"entity_id"`
	FieldKey         string `json:"field_key"`
	Title            string `json:"title"`
	DueAt            string `json:"due_at"`
	RemindAt         string `json:"remind_at"`
	NavigationTarget string `json:"navigation_target"`
}

func dateReminderCardFromDelivery(d domain.DateReminderDelivery) dateReminderCard {
	return dateReminderCard{DeliveryID: d.ID, ClaimToken: d.ClaimToken, ProjectID: d.ProjectID, EntityType: d.EntityType, EntityID: d.EntityID, FieldKey: d.FieldKey, Title: d.Title, DueAt: d.DueAt.Format(time.RFC3339), RemindAt: d.RemindAt, NavigationTarget: dateReminderNavigationTarget(d.EntityType, d.EntityID)}
}
func dateReminderNavigationTarget(entityType string, entityID int64) string {
	switch entityType {
	case "bug":
		return fmt.Sprintf("/bugs/%d", entityID)
	case "task":
		return fmt.Sprintf("/tasks/%d", entityID)
	case "project_version":
		return fmt.Sprintf("/project-versions/%d", entityID)
	case "worklog":
		return fmt.Sprintf("/work-logs/%d", entityID)
	default:
		return ""
	}
}
func writeDateReminderError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, domain.ErrDateReminderClaimToken), errors.Is(err, domain.ErrInvalidDateReminderTransition):
		writeDateSettingResponseError(w, http.StatusConflict, "reminder_claim_invalid", "提醒已失效，请刷新后重试")
	default:
		writeDateSettingResponseError(w, http.StatusInternalServerError, "internal_error", "提醒服务暂时不可用，请稍后重试")
	}
}

func (app *App) dateSettingResource(w http.ResponseWriter, r *http.Request) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	entityType, entityID, fieldKey, ok := parseDateSettingPath(w, r)
	if !ok {
		return
	}

	switch r.Method {
	case http.MethodGet:
		setting, _, err := app.store.DateSettingOrLegacy(entityType, entityID, fieldKey, user)
		if err != nil {
			writeDateSettingError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"date_setting": setting})
	case http.MethodPut:
		var input domain.DateSettingInput
		if err := decodeDateSettingJSON(r, &input); err != nil {
			writeDateSettingResponseError(w, http.StatusBadRequest, "date_setting_invalid", "日期设置不正确")
			return
		}
		if (input.EntityType != "" && input.EntityType != entityType) ||
			(input.EntityID != 0 && input.EntityID != entityID) ||
			(input.FieldKey != "" && input.FieldKey != fieldKey) {
			writeDateSettingResponseError(w, http.StatusBadRequest, "date_setting_invalid", "日期设置不正确")
			return
		}
		input.EntityType, input.EntityID, input.FieldKey = entityType, entityID, fieldKey
		setting, err := app.store.UpsertDateSetting(input, user, time.Now())
		if err != nil {
			writeDateSettingError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"date_setting": setting})
	default:
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
	}
}

func parseDateSettingPath(w http.ResponseWriter, r *http.Request) (string, int64, string, bool) {
	const prefix = "/api/v1/date-settings/"
	escaped := r.URL.EscapedPath()
	if !strings.HasPrefix(escaped, prefix) {
		writeError(w, http.StatusNotFound, "not found")
		return "", 0, "", false
	}
	parts := strings.Split(strings.TrimPrefix(escaped, prefix), "/")
	if len(parts) != 3 || parts[0] == "" || parts[1] == "" || parts[2] == "" {
		writeError(w, http.StatusNotFound, "not found")
		return "", 0, "", false
	}
	for index := range parts {
		decoded, err := url.PathUnescape(parts[index])
		if err != nil || strings.Contains(decoded, "/") {
			writeDateSettingResponseError(w, http.StatusBadRequest, "date_setting_invalid", "日期设置不正确")
			return "", 0, "", false
		}
		parts[index] = decoded
	}
	if !validDateSettingRouteKey(parts[0], parts[2]) {
		writeDateSettingResponseError(w, http.StatusBadRequest, "date_setting_invalid", "日期设置不正确")
		return "", 0, "", false
	}
	entityID, err := strconv.ParseInt(parts[1], 10, 64)
	if err != nil || entityID <= 0 {
		writeDateSettingResponseError(w, http.StatusBadRequest, "date_setting_invalid", "日期设置不正确")
		return "", 0, "", false
	}
	return parts[0], entityID, parts[2], true
}

func validDateSettingRouteKey(entityType, fieldKey string) bool {
	switch entityType {
	case "bug":
		return fieldKey == "start_date" || fieldKey == "due_date" || fieldKey == "closed_at"
	case "task":
		if fieldKey == "start_date" || fieldKey == "due_date" {
			return true
		}
		const customPrefix = "custom:"
		if !strings.HasPrefix(fieldKey, customPrefix) {
			return false
		}
		fieldID := strings.TrimPrefix(fieldKey, customPrefix)
		if fieldID == "" || len(fieldID) > 128 {
			return false
		}
		for _, char := range fieldID {
			if (char < 'a' || char > 'z') && (char < '0' || char > '9') && char != '.' && char != '_' && char != '-' {
				return false
			}
		}
		return true
	case "project_version":
		return fieldKey == "release_date"
	case "worklog":
		return fieldKey == "work_date"
	default:
		return false
	}
}

func writeDateSettingError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, domain.ErrDateRange):
		writeDateSettingResponseError(w, http.StatusBadRequest, "date_range_invalid", "结束时间不能早于开始时间")
	case errors.Is(err, domain.ErrPastReminder):
		writeDateSettingResponseError(w, http.StatusBadRequest, "reminder_in_past", "提醒时间必须晚于当前时间")
	case errors.Is(err, domain.ErrVersionConflict):
		writeDateSettingResponseError(w, http.StatusConflict, "date_setting_conflict", "日期设置已被其他人修改，请刷新后重试")
	case errors.Is(err, domain.ErrInvalidDateSetting):
		writeDateSettingResponseError(w, http.StatusBadRequest, "date_setting_invalid", "日期设置不正确")
	case errors.Is(err, store.ErrUnauthorized):
		writeDateSettingResponseError(w, http.StatusForbidden, "forbidden", "没有权限查看或修改此日期设置")
	case errors.Is(err, store.ErrNotFound):
		writeError(w, http.StatusNotFound, "not found")
	default:
		writeDateSettingResponseError(w, http.StatusInternalServerError, "internal_error", "日期设置服务暂时不可用，请稍后重试")
	}
}

func decodeDateSettingJSON(r *http.Request, target any) error {
	defer r.Body.Close()
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(target); err != nil {
		return err
	}
	var extra any
	if err := decoder.Decode(&extra); !errors.Is(err, io.EOF) {
		return fmt.Errorf("trailing json value")
	}
	return nil
}

func writeDateSettingResponseError(w http.ResponseWriter, status int, code, message string) {
	writeJSON(w, status, map[string]any{"error": code, "message": message})
}

func (app *App) health(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	healthData := map[string]any{
		"status":  "ok",
		"service": "project-management-api",
		"redis":   app.redis != nil,
		"minio":   app.minio != nil,
		"capabilities": map[string]bool{
			"worklog_date_range":     false,
			"group_workflow_matrix":  true,
			"feishu_document_import": true,
		},
	}
	// Quick connectivity check
	if app.redis != nil {
		if err := app.redis.Ping(); err != nil {
			healthData["redis"] = "error: " + err.Error()
		}
	}
	writeJSON(w, http.StatusOK, healthData)
}

func (app *App) openapi(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.WriteHeader(http.StatusOK)
	enc := json.NewEncoder(w)
	enc.SetIndent("", "  ")
	_ = enc.Encode(docs.OpenAPISpec())
}

func (app *App) swaggerUI(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write([]byte(swaggerUIHTML))
}

func (app *App) login(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	var input struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if err := decodeJSON(r, &input); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	user, ok := app.store.Authenticate(input.Username, input.Password)
	if !ok {
		writeError(w, http.StatusUnauthorized, "invalid username or password")
		return
	}
	token, err := app.tokens.Sign(auth.Claims{
		UserID:      user.ID,
		Username:    user.Username,
		CompanyRole: user.CompanyRole,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not sign token")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"token": token,
		"user":  user,
	})
}

func (app *App) me(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	user, ok = app.sessionProfile(w, user)
	if !ok {
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"user": user})
}

// Session responses contain the full profile; ordinary authorization stays lightweight.
func (app *App) sessionProfile(w http.ResponseWriter, user domain.User) (domain.User, bool) {
	if profiles, supported := app.store.(interface {
		UserByIDWithError(int64) (domain.User, bool, error)
	}); supported {
		profile, found, err := profiles.UserByIDWithError(user.ID)
		if err != nil {
			w.Header().Set("Retry-After", "1")
			writeError(w, http.StatusServiceUnavailable, "用户资料暂时无法读取，请稍后重试")
			return domain.User{}, false
		}
		if !found || profile.Status != domain.ProjectStatusActive || profile.Username != user.Username {
			writeError(w, http.StatusUnauthorized, "user not found")
			return domain.User{}, false
		}
		user = profile
	}
	return user, true
}

func (app *App) updateMyProfile(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPatch {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	var input struct {
		DisplayName string `json:"display_name"`
	}
	if err := decodeJSON(r, &input); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	updated, err := app.store.UpdateUserDisplayName(user.ID, input.DisplayName)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"user": updated})
}

func (app *App) changeMyPassword(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPatch {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	var input struct {
		OldPassword string `json:"old_password"`
		NewPassword string `json:"new_password"`
	}
	if err := decodeJSON(r, &input); err != nil {
		writePasswordInputError(w, "invalid_password_request", "密码修改请求格式不正确")
		return
	}
	if err := app.store.ChangePassword(user.ID, input.OldPassword, input.NewPassword); err != nil {
		switch {
		case errors.Is(err, store.ErrOldPasswordIncorrect):
			writePasswordInputError(w, "incorrect_old_password", store.ErrOldPasswordIncorrect.Error())
		case errors.Is(err, store.ErrPasswordUnchanged):
			writePasswordInputError(w, "password_unchanged", store.ErrPasswordUnchanged.Error())
		case errors.Is(err, store.ErrNewPasswordEmpty):
			writePasswordInputError(w, "new_password_required", store.ErrNewPasswordEmpty.Error())
		default:
			writeStoreError(w, err)
		}
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"updated": true})
}

func writePasswordInputError(w http.ResponseWriter, code, message string) {
	writeJSON(w, http.StatusBadRequest, map[string]string{"code": code, "error": message})
}

func (app *App) updateMyAvatar(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPatch {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	var input struct {
		AvatarURL string `json:"avatar_url"`
	}
	if err := decodeJSON(r, &input); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	updated, err := app.store.UpdateUserAvatar(user.ID, input.AvatarURL)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"user": updated})
}

func (app *App) refreshToken(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	claims, ok := app.requestClaims(w, r)
	if !ok {
		return
	}
	if r.Header.Get("X-Session-Activity") == "1" {
		claims = claims.WithActivity(time.Now())
	}
	user, ok := app.userForClaims(w, claims)
	if !ok {
		return
	}
	if user.Status != "active" {
		writeError(w, http.StatusUnauthorized, "user is disabled")
		return
	}
	user, ok = app.sessionProfile(w, user)
	if !ok {
		return
	}
	claims.CompanyRole = user.CompanyRole
	token, err := app.tokens.Sign(claims)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not sign token")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"token": token,
		"user":  user,
	})
}

func (app *App) users(w http.ResponseWriter, r *http.Request) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	if !domain.IsCompanyAdmin(user.CompanyRole) {
		writeError(w, http.StatusForbidden, "admin role required")
		return
	}
	switch r.Method {
	case http.MethodGet:
		writeJSON(w, http.StatusOK, map[string]any{"users": app.store.ListUsers()})
	case http.MethodPost:
		var input store.CreateUserInput
		if err := decodeJSON(r, &input); err != nil {
			writeError(w, http.StatusBadRequest, "invalid json")
			return
		}
		created, err := app.store.CreateUser(input)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		writeJSON(w, http.StatusCreated, map[string]any{"user": created})
	default:
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
	}
}

func (app *App) userResource(w http.ResponseWriter, r *http.Request) {
	parts, id, ok := parseResourcePath(w, r, "/api/v1/users/")
	if !ok {
		return
	}
	if target, exists := app.store.UserByID(id); exists && target.CompanyRole == domain.CompanyRoleSuperAdmin {
		actor, authenticated := app.currentUser(w, r)
		if !authenticated {
			return
		}
		if r.Method == http.MethodDelete || actor.ID != target.ID {
			writeError(w, http.StatusForbidden, "超级管理员仅可由本人编辑，且不可删除")
			return
		}
	}
	if len(parts) == 2 && parts[1] == "status" && r.Method == http.MethodPatch {
		app.userStatus(w, r, id)
		return
	}
	if len(parts) == 1 {
		switch r.Method {
		case http.MethodPatch:
			app.updateUser(w, r, id)
		case http.MethodDelete:
			app.deleteUser(w, r, id)
		default:
			writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		}
		return
	}
	writeError(w, http.StatusNotFound, "not found")
}

func (app *App) updateUser(w http.ResponseWriter, r *http.Request, userID int64) {
	claims, ok := app.requestClaims(w, r)
	if !ok {
		return
	}
	user, ok := app.userForClaims(w, claims)
	if !ok {
		return
	}
	if !domain.IsCompanyAdmin(user.CompanyRole) {
		writeError(w, http.StatusForbidden, "admin role required")
		return
	}
	var input store.UpdateUserInput
	if err := decodeJSON(r, &input); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	updated, err := app.store.UpdateUser(userID, input)
	if err != nil {
		if errors.Is(err, store.ErrDuplicate) {
			writeJSON(w, http.StatusConflict, map[string]string{"code": "username_taken", "error": "该用户名已被使用，请更换用户名"})
			return
		}
		writeStoreError(w, err)
		return
	}
	result := map[string]any{"user": updated}
	if updated.ID == user.ID && updated.Username != claims.Username {
		claims.Username = updated.Username
		claims.CompanyRole = updated.CompanyRole
		token, err := app.tokens.Sign(claims)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "could not sign token")
			return
		}
		result["token"] = token
	}
	writeJSON(w, http.StatusOK, result)
}

func (app *App) deleteUser(w http.ResponseWriter, r *http.Request, userID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	if !domain.IsCompanyAdmin(user.CompanyRole) {
		writeError(w, http.StatusForbidden, "admin role required")
		return
	}
	if user.ID == userID {
		writeError(w, http.StatusBadRequest, "cannot delete current user")
		return
	}
	if err := app.store.DeleteUser(userID); err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"deleted": true})
}

func (app *App) userStatus(w http.ResponseWriter, r *http.Request, userID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	if !domain.IsCompanyAdmin(user.CompanyRole) {
		writeError(w, http.StatusForbidden, "admin role required")
		return
	}
	var input struct {
		Status string `json:"status"`
	}
	if err := decodeJSON(r, &input); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	if user.ID == userID && input.Status == "disabled" {
		writeError(w, http.StatusBadRequest, "cannot disable current user")
		return
	}
	updated, err := app.store.UpdateUserStatus(userID, input.Status)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"user": updated})
}

func (app *App) projects(w http.ResponseWriter, r *http.Request) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	switch r.Method {
	case http.MethodGet:
		scope := strings.TrimSpace(r.URL.Query().Get("scope"))
		if scope != "" && scope != "participating" {
			writeError(w, http.StatusBadRequest, "invalid project scope")
			return
		}
		projects := app.store.ListVisibleProjects(user)
		items, err := app.projectListItems(projects)
		if err != nil {
			writeError(w, http.StatusServiceUnavailable, "项目成员资料暂时无法读取，请稍后重试")
			return
		}
		if scope == "participating" {
			items = participatingProjects(items, user.ID)
		}
		projectIDs := make([]int64, len(items))
		for i := range items {
			projectIDs[i] = items[i].ID
		}
		grants := app.store.ProjectPermissionDirectory(user.ID, projectIDs)
		for i := range items {
			items[i].PermissionActorID = user.ID
			items[i].EffectivePermissions = grants[items[i].ID]
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"projects":            items,
			"permission_actor_id": user.ID,
			"account_permissions": map[string]bool{"project:create": domain.IsCompanyAdmin(user.CompanyRole)},
		})
	case http.MethodPost:
		if !domain.IsCompanyAdmin(user.CompanyRole) {
			writeError(w, http.StatusForbidden, "admin role required")
			return
		}
		var input store.CreateProjectInput
		if err := decodeJSON(r, &input); err != nil {
			writeError(w, http.StatusBadRequest, "invalid json")
			return
		}
		project, err := app.store.CreateProject(input, user)
		if err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		writeJSON(w, http.StatusCreated, map[string]any{"project": project})
	default:
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
	}
}

// System administrators are implicit members of every project.
func (app *App) effectiveProjectMembers(projectID int64) []domain.ProjectMember {
	users := app.store.ListUserSummaries()
	return effectiveProjectMembersWithUsers(projectID, app.store.ListProjectMembers(projectID), activeSuperAdmins(users), indexProjectUsers(users))
}

func indexProjectUsers(users []domain.User) map[int64]domain.User {
	byID := make(map[int64]domain.User, len(users))
	for _, user := range users {
		byID[user.ID] = user
	}
	return byID
}

func activeSuperAdmins(users []domain.User) []domain.User {
	var admins []domain.User
	for _, user := range users {
		if user.CompanyRole == domain.CompanyRoleSuperAdmin && user.Status == "active" {
			admins = append(admins, user)
		}
	}
	return admins
}

func effectiveProjectMembersWithUsers(projectID int64, stored []domain.ProjectMember, admins []domain.User, usersByID map[int64]domain.User) []domain.ProjectMember {
	members := make([]domain.ProjectMember, 0)
	seen := make(map[int64]bool)
	for _, member := range stored {
		if _, exists := usersByID[member.UserID]; !exists || seen[member.UserID] {
			continue
		}
		members = append(members, member)
		seen[member.UserID] = true
	}
	for _, user := range admins {
		if !seen[user.ID] {
			members = append(members, domain.ProjectMember{ID: -user.ID, ProjectID: projectID, UserID: user.ID, Role: domain.ProjectRoleOwner})
			seen[user.ID] = true
		}
	}
	sort.SliceStable(members, func(i, j int) bool {
		return usersByID[members[i].UserID].CompanyRole == domain.CompanyRoleSuperAdmin &&
			usersByID[members[j].UserID].CompanyRole != domain.CompanyRoleSuperAdmin
	})
	return members
}

func (app *App) projectListItems(projects []domain.Project) ([]projectListItem, error) {
	items := make([]projectListItem, 0, len(projects))
	if len(projects) == 0 {
		return items, nil
	}
	projectIDs := make([]int64, len(projects))
	for i, project := range projects {
		projectIDs[i] = project.ID
	}
	directory, err := app.store.ProjectMemberDirectory(projectIDs)
	if err != nil {
		return nil, err
	}
	usersByID := indexProjectUsers(directory.Users)
	admins := activeSuperAdmins(directory.Users)
	for _, project := range projects {
		stored, exists := directory.Members[project.ID]
		if !exists {
			continue
		}
		members := effectiveProjectMembersWithUsers(project.ID, stored, admins, usersByID)
		summaries := make([]projectListMember, 0, len(members))
		for _, member := range members {
			user, ok := usersByID[member.UserID]
			if ok {
				summaries = append(summaries, projectListMember{
					UserID:      member.UserID,
					DisplayName: user.DisplayName,
					AvatarURL:   user.AvatarURL,
				})
			}
		}
		items = append(items, projectListItem{
			Project:     project,
			Members:     summaries,
			MemberCount: len(members),
		})
	}
	return items, nil
}

func participatingProjects(projects []projectListItem, userID int64) []projectListItem {
	filtered := make([]projectListItem, 0, len(projects))
	for _, project := range projects {
		for _, member := range project.Members {
			if member.UserID == userID {
				filtered = append(filtered, project)
				break
			}
		}
	}
	return filtered
}

func (app *App) projectApprovals(w http.ResponseWriter, r *http.Request) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	switch r.Method {
	case http.MethodGet:
		writeJSON(w, http.StatusOK, map[string]any{"approvals": app.store.ListProjectApprovals(user)})
	case http.MethodPost:
		var input store.CreateProjectApprovalInput
		if err := decodeJSON(r, &input); err != nil {
			writeError(w, http.StatusBadRequest, "invalid json")
			return
		}
		approval, err := app.store.CreateProjectApproval(input, user)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		writeJSON(w, http.StatusCreated, map[string]any{"approval": approval})
	default:
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
	}
}

func (app *App) projectApprovalResource(w http.ResponseWriter, r *http.Request) {
	parts, id, ok := parseResourcePath(w, r, "/api/v1/project-approvals/")
	if !ok {
		return
	}
	if len(parts) != 2 || parts[1] != "review" || r.Method != http.MethodPost {
		writeError(w, http.StatusNotFound, "not found")
		return
	}
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	var input store.ReviewProjectApprovalInput
	if err := decodeJSON(r, &input); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	approval, project, err := app.store.ReviewProjectApproval(id, input, user)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"approval": approval, "project": project})
}

func (app *App) projectGroups(w http.ResponseWriter, r *http.Request) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	switch r.Method {
	case http.MethodGet:
		writeJSON(w, http.StatusOK, map[string]any{"project_groups": app.store.ListVisibleProjectGroups(user)})
	case http.MethodPost:
		if !domain.IsCompanyAdmin(user.CompanyRole) {
			writeError(w, http.StatusForbidden, "admin role required")
			return
		}
		var input store.CreateProjectGroupInput
		if err := decodeJSON(r, &input); err != nil {
			writeError(w, http.StatusBadRequest, "invalid json")
			return
		}
		group, err := app.store.CreateProjectGroup(input, user)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		writeJSON(w, http.StatusCreated, map[string]any{"project_group": group})
	default:
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
	}
}

func (app *App) projectGroupResource(w http.ResponseWriter, r *http.Request) {
	parts, groupID, ok := parseResourcePath(w, r, "/api/v1/project-groups/")
	if !ok {
		return
	}
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	if len(parts) == 1 && r.Method == http.MethodGet {
		summary, projects, err := app.store.ProjectGroupDetail(groupID, user)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"project_group": summary,
			"projects":      projects,
		})
		return
	}
	if len(parts) == 2 && parts[1] == "projects" && r.Method == http.MethodPost {
		if !domain.IsCompanyAdmin(user.CompanyRole) {
			writeError(w, http.StatusForbidden, "admin role required")
			return
		}
		var input store.AddProjectToGroupInput
		if err := decodeJSON(r, &input); err != nil {
			writeError(w, http.StatusBadRequest, "invalid json")
			return
		}
		link, err := app.store.AddProjectToGroup(groupID, input, user)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		writeJSON(w, http.StatusCreated, map[string]any{"project_group_project": link})
		return
	}
	writeError(w, http.StatusNotFound, "not found")
}

func (app *App) workLogCenter(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	query, ok := parseTaskWorkLogQuery(w, r)
	if !ok {
		return
	}
	logs, summary, err := app.store.ListVisibleTaskWorkLogs(user, query)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"work_logs": logs,
		"summary":   summary,
	})
}

func (app *App) search(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	keyword := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("q")))
	results := make([]searchResult, 0)
	if keyword == "" {
		writeJSON(w, http.StatusOK, map[string]any{"results": results})
		return
	}
	for _, project := range app.store.ListVisibleProjects(user) {
		if containsKeyword(project.Name, project.Code, project.Description, keyword) {
			results = append(results, searchResult{
				Type:        "project",
				ID:          project.ID,
				ProjectID:   project.ID,
				ProjectName: project.Name,
				Title:       project.Name,
				Description: project.Description,
				Status:      project.Status,
			})
		}
		projectTasks, loaded := app.readTasks(w, r, project.ID)
		if !loaded {
			return
		}
		for _, task := range projectTasks {
			if !containsKeyword(task.Title, task.Description, keyword) {
				continue
			}
			results = append(results, searchResult{
				Type:        "task",
				ID:          task.ID,
				ProjectID:   project.ID,
				ProjectName: project.Name,
				Title:       task.Title,
				Description: task.Description,
				Status:      task.Status,
			})
		}
		projectBugs, loaded := app.readBugs(w, r, project.ID)
		if !loaded {
			return
		}
		for _, bug := range projectBugs {
			description := bugRichTextPlainText(bug.Description)
			reproduceSteps := bugRichTextPlainText(bug.ReproduceSteps)
			if !containsKeyword(bug.Title, description, reproduceSteps, keyword) {
				continue
			}
			results = append(results, searchResult{
				Type:        "bug",
				ID:          bug.ID,
				ProjectID:   project.ID,
				ProjectName: project.Name,
				Title:       bug.Title,
				Description: description,
				Status:      bug.Status,
			})
		}
		for _, testCase := range app.visibleTestCases(project.ID, user.ID) {
			if !containsKeyword(testCase.Title, testCase.Precondition, keyword) {
				continue
			}
			results = append(results, searchResult{
				Type:        "test_case",
				ID:          testCase.ID,
				ProjectID:   project.ID,
				ProjectName: project.Name,
				Title:       testCase.Title,
				Description: testCase.Precondition,
				Status:      testCase.Status,
			})
		}
		if len(results) >= 50 {
			results = results[:50]
			break
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"results": results})
}

func (app *App) projectResource(w http.ResponseWriter, r *http.Request) {
	trimmed := strings.TrimPrefix(r.URL.Path, "/api/v1/projects/")
	parts := strings.Split(strings.Trim(trimmed, "/"), "/")
	if len(parts) == 0 || parts[0] == "" {
		writeError(w, http.StatusNotFound, "not found")
		return
	}
	projectID, err := strconv.ParseInt(parts[0], 10, 64)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid project id")
		return
	}
	if len(parts) == 2 && parts[1] == "api-settings" {
		app.projectAPISettings(w, r, projectID)
		return
	}
	if len(parts) == 2 && parts[1] == "task-disclosures" {
		app.taskDisclosures(w, r, projectID)
		return
	}
	if len(parts) == 2 && parts[1] == "dashboard-layout" {
		app.dashboardLayout(w, r, projectID)
		return
	}
	if len(parts) >= 2 && parts[1] == "calendar-events" {
		app.projectCalendarEvents(w, r, projectID, parts[2:])
		return
	}
	if len(parts) >= 2 && parts[1] == "calendars" {
		app.projectCalendars(w, r, projectID, parts[2:])
		return
	}
	if len(parts) == 1 && r.Method == http.MethodGet {
		app.projectDetail(w, r, projectID)
		return
	}
	if len(parts) == 1 && r.Method == http.MethodPatch {
		app.projectUpdate(w, r, projectID)
		return
	}
	if len(parts) == 1 && r.Method == http.MethodDelete {
		user, ok := app.currentUser(w, r)
		if !ok {
			return
		}
		project, err := app.store.DeleteProject(projectID, user)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"project": project})
		return
	}
	if len(parts) == 3 && parts[1] == "group-workflow" {
		app.groupWorkflowResource(w, r, projectID, parts[2])
		return
	}
	if len(parts) >= 2 && parts[1] == "field-configurations" {
		if strings.HasSuffix(r.URL.Path, "/") || strings.Contains(strings.ToLower(r.URL.EscapedPath()), "%2f") {
			writeError(w, http.StatusBadRequest, "invalid field configuration path")
			return
		}
		app.projectFieldConfigurationResource(w, r, projectID, parts[2:])
		return
	}
	if len(parts) == 2 && parts[1] == "members" {
		app.projectMembers(w, r, projectID)
		return
	}
	if len(parts) >= 2 && parts[1] == "documents" {
		app.projectDocumentResource(w, r, projectID, parts[2:])
		return
	}
	if len(parts) == 2 && parts[1] == "permissions" {
		app.projectPermissionMatrix(w, r, projectID)
		return
	}
	if len(parts) == 2 && parts[1] == "task-custom-fields" {
		app.projectTaskCustomFields(w, r, projectID)
		return
	}
	if len(parts) >= 3 && parts[1] == "task-custom-fields" {
		if len(parts) != 3 {
			writeError(w, http.StatusBadRequest, "invalid field id")
			return
		}
		app.projectTaskCustomFieldResource(w, r, projectID, parts[2])
		return
	}
	if len(parts) == 3 && parts[1] == "members" {
		memberID, err := strconv.ParseInt(parts[2], 10, 64)
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid member id")
			return
		}
		app.projectMemberResource(w, r, projectID, memberID)
		return
	}
	if len(parts) == 2 && parts[1] == "modules" {
		app.projectModules(w, r, projectID)
		return
	}
	if len(parts) == 3 && parts[1] == "modules" {
		moduleID, err := strconv.ParseInt(parts[2], 10, 64)
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid module id")
			return
		}
		app.projectModuleResource(w, r, projectID, moduleID)
		return
	}
	if len(parts) == 2 && parts[1] == "versions" {
		app.projectVersions(w, r, projectID)
		return
	}
	if len(parts) == 3 && parts[1] == "versions" {
		versionID, err := strconv.ParseInt(parts[2], 10, 64)
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid version id")
			return
		}
		app.projectVersionResource(w, r, projectID, versionID)
		return
	}
	if len(parts) == 3 && parts[1] == "tasks" && parts[2] == "export.csv" {
		app.exportTasksCSV(w, r, projectID)
		return
	}
	if len(parts) == 3 && parts[1] == "tasks" && parts[2] == "board" {
		app.projectTaskBoard(w, r, projectID)
		return
	}
	if len(parts) == 3 && parts[1] == "tasks" && parts[2] == "batch-move" {
		app.moveTasksToList(w, r, projectID)
		return
	}
	if len(parts) >= 2 && (parts[1] == "bug-lists" || parts[1] == "bug-groups") {
		if parts[1] == "bug-lists" {
			app.projectBugLists(w, r, projectID, parts[2:])
			return
		}
		if len(parts) == 2 {
			app.projectBugGroups(w, r, projectID)
			return
		}
		if len(parts) == 3 {
			app.projectBugGroupAction(w, r, projectID, parts[2])
			return
		}
	}
	if len(parts) == 2 && parts[1] == "task-lists" {
		app.projectTaskLists(w, r, projectID)
		return
	}
	if len(parts) == 2 && parts[1] == "task-groups" {
		app.projectTaskGroups(w, r, projectID)
		return
	}
	if len(parts) == 3 && parts[1] == "task-groups" {
		app.projectTaskGroupAction(w, r, projectID, parts[2])
		return
	}
	if len(parts) == 3 && parts[1] == "task-lists" {
		taskListID, err := strconv.ParseInt(parts[2], 10, 64)
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid task list id")
			return
		}
		app.projectTaskListResource(w, r, projectID, taskListID)
		return
	}
	if len(parts) == 4 && parts[1] == "task-lists" && parts[3] == "collaborators" {
		listID, err := strconv.ParseInt(parts[2], 10, 64)
		if err != nil || listID <= 0 {
			writeError(w, http.StatusBadRequest, "invalid task list id")
			return
		}
		app.projectTaskListCollaborators(w, r, projectID, listID)
		return
	}
	if len(parts) == 2 && parts[1] == "tasks" {
		app.projectTasks(w, r, projectID)
		return
	}
	if len(parts) == 2 && parts[1] == "bugs" {
		app.projectBugs(w, r, projectID)
		return
	}
	if len(parts) == 3 && parts[1] == "bugs" && parts[2] == "import.csv" {
		app.importBugsCSV(w, r, projectID)
		return
	}
	if len(parts) == 3 && parts[1] == "bugs" && parts[2] == "export.csv" {
		app.exportBugsCSV(w, r, projectID)
		return
	}
	if len(parts) == 3 && parts[1] == "bugs" && parts[2] == "board" {
		app.projectBugBoard(w, r, projectID)
		return
	}
	if len(parts) == 2 && parts[1] == "test-cases" {
		app.projectTestCases(w, r, projectID)
		return
	}
	if len(parts) == 3 && parts[1] == "test-cases" && parts[2] == "import.csv" {
		app.importTestCasesCSV(w, r, projectID)
		return
	}
	if len(parts) == 3 && parts[1] == "test-cases" && (parts[2] == "delete" || parts[2] == "delete-generated") {
		app.deleteProjectTestCases(w, r, projectID, parts[2] == "delete-generated")
		return
	}
	if len(parts) == 3 && parts[1] == "test-cases" && parts[2] == "assign" {
		app.assignTestCases(w, r, projectID)
		return
	}
	if len(parts) == 3 && parts[1] == "test-cases" && parts[2] == "complete" {
		app.completeTestCases(w, r, projectID)
		return
	}
	if len(parts) == 3 && parts[1] == "test-cases" && parts[2] == "move" {
		app.moveTestCases(w, r, projectID)
		return
	}
	if len(parts) == 3 && parts[1] == "test-cases" && parts[2] == "export.csv" {
		app.exportTestCasesCSV(w, r, projectID)
		return
	}
	if len(parts) == 2 && parts[1] == "test-runs" {
		app.projectTestRuns(w, r, projectID)
		return
	}
	if len(parts) == 2 && parts[1] == "stats" {
		app.projectStats(w, r, projectID)
		return
	}
	if len(parts) == 2 && parts[1] == "report" {
		app.projectReport(w, r, projectID)
		return
	}
	if len(parts) == 4 && parts[1] == "ai" && parts[2] == "test-cases" && parts[3] == "generate" {
		app.projectAIGenerateTestCases(w, r, projectID)
		return
	}
	if len(parts) == 3 && parts[1] == "ai" && parts[2] == "status" {
		app.projectAIStatus(w, r, projectID)
		return
	}
	if len(parts) == 3 && parts[1] == "ai" && parts[2] == "jobs" {
		app.projectAIJobs(w, r, projectID)
		return
	}
	if len(parts) == 2 && parts[1] == "activity-changes" {
		app.projectActivityChanges(w, r, projectID)
		return
	}
	if len(parts) == 2 && parts[1] == "activity-logs" {
		app.projectActivityLogs(w, r, projectID)
		return
	}
	if len(parts) == 2 && parts[1] == "task-activity-logs" {
		app.projectTaskActivityLogs(w, r, projectID)
		return
	}
	if len(parts) == 2 && parts[1] == "task-view-activity" {
		app.taskViewActivity(w, r, projectID)
		return
	}
	if len(parts) == 2 && parts[1] == "bug-activity-logs" {
		app.projectBugActivityLogs(w, r, projectID)
		return
	}
	writeError(w, http.StatusNotFound, "not found")
}

var projectFieldConfigurationPaths = map[string]struct{}{
	"task/status":      {},
	"task/priority":    {},
	"bug/type":         {},
	"bug/severity":     {},
	"bug/reproducible": {},
	"bug/priority":     {},
	"bug/platforms":    {},
	"bug/status":       {},
}

const projectFieldConfigurationMaxRequestBytes = 256 * 1024

func (app *App) projectFieldConfigurationResource(w http.ResponseWriter, r *http.Request, projectID int64, parts []string) {
	if len(parts) == 0 {
		if r.Method != http.MethodGet {
			w.Header().Set("Allow", http.MethodGet)
			writeError(w, http.StatusMethodNotAllowed, "method not allowed")
			return
		}
		user, ok := app.currentUser(w, r)
		if !ok {
			return
		}
		configurations, err := app.store.ListProjectFieldConfigurations(projectID, user)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"field_configurations": configurations, "can_manage_workflow": app.store.CanManageProject(user, projectID)})
		return
	}
	if len(parts) != 2 {
		writeError(w, http.StatusBadRequest, "invalid field configuration path")
		return
	}
	target, fieldKey := parts[0], parts[1]
	if _, ok := projectFieldConfigurationPaths[store.ProjectFieldConfigurationKey(target, fieldKey)]; !ok {
		writeError(w, http.StatusBadRequest, "invalid field configuration path")
		return
	}
	if r.Method != http.MethodPatch {
		w.Header().Set("Allow", http.MethodPatch)
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, projectFieldConfigurationMaxRequestBytes)
	var input struct {
		ExpectedVersion *int64                       `json:"expected_version"`
		Options         *[]domain.ProjectFieldOption `json:"options"`
	}
	if err := decodeJSON(r, &input); err != nil || input.ExpectedVersion == nil || *input.ExpectedVersion < 0 || input.Options == nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	updated, err := app.store.UpdateProjectFieldConfiguration(projectID, target, fieldKey, store.UpdateProjectFieldConfigurationInput{
		ExpectedVersion: *input.ExpectedVersion,
		Options:         *input.Options,
	}, user)
	if err != nil {
		if current, ok := projectFieldVersionConflictCurrent(err); ok {
			writeJSON(w, http.StatusConflict, map[string]any{"error": "version conflict", "field_configuration": current})
			return
		}
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"field_configuration": updated})
}

func projectFieldVersionConflictCurrent(err error) (domain.ProjectFieldConfiguration, bool) {
	var pointer *store.ProjectFieldVersionConflict
	if errors.As(err, &pointer) && pointer != nil {
		return pointer.Current, true
	}
	var value store.ProjectFieldVersionConflict
	if errors.As(err, &value) {
		return value.Current, true
	}
	return domain.ProjectFieldConfiguration{}, false
}

func (app *App) notifications(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	project, ok := app.requestedVisibleProject(w, r, user)
	if !ok {
		return
	}
	projectID := project.ID
	switch r.Method {
	case http.MethodGet:
		notifications := app.projectScopedNotifications(user.ID, projectID)
		unreadCount, _ := summarizeUnreadNotifications(notifications, 0)
		// Cache unread count in Redis if available
		if app.redis != nil && projectID == 0 {
			_ = app.redis.Set(fmt.Sprintf("unread:%d", user.ID), strconv.Itoa(unreadCount), 300)
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"notifications": notifications,
			"unread_count":  unreadCount,
		})
	case http.MethodPost:
		if strings.Trim(r.URL.Path, "/") != "api/v1/notifications/read-all" {
			writeError(w, http.StatusNotFound, "not found")
			return
		}
		if projectID == 0 {
			app.store.MarkAllNotificationsRead(user.ID)
		} else {
			for _, notification := range app.listScopedNotifications(user.ID, projectID) {
				_, _ = app.store.MarkNotificationRead(notification.ID, user.ID)
			}
		}
		notifications := app.projectScopedNotifications(user.ID, projectID)
		unreadCount, _ := summarizeUnreadNotifications(notifications, 0)
		// Update cache
		if app.redis != nil && projectID == 0 {
			_ = app.redis.Set(fmt.Sprintf("unread:%d", user.ID), "0", 300)
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"notifications": notifications,
			"unread_count":  unreadCount,
		})
	default:
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
	}
}

func (app *App) requestedVisibleProject(w http.ResponseWriter, r *http.Request, user domain.User) (domain.Project, bool) {
	projectID, ok := parseOptionalIntQuery(w, r.URL.Query().Get("project_id"), "project_id")
	if !ok || projectID == 0 {
		return domain.Project{}, ok
	}
	if !app.store.CanViewProject(user, projectID) {
		writeError(w, http.StatusForbidden, "project membership required")
		return domain.Project{}, false
	}
	project, found := app.store.ProjectByID(projectID)
	if !found {
		writeError(w, http.StatusNotFound, "project not found")
	}
	return project, found
}

func (app *App) projectScopedNotifications(receiverID int64, projectID int64) []domain.Notification {
	items := app.listScopedNotifications(receiverID, projectID)
	app.fillNotificationActors(items)
	return items
}

func (app *App) listScopedNotifications(receiverID int64, projectID int64) []domain.Notification {
	notifications := app.store.ListNotifications(receiverID)
	var mentions []domain.Notification
	for i, n := range notifications {
		if n.TargetType == "document" {
			// The file inbox owns the comment preview. Other notification surfaces
			// keep its summary and use the normal document ACL and project filter.
			notifications[i] = redactMentionDetail(n)
			continue
		}
		if n.Title == store.MentionTitle {
			if projectID > 0 {
				mentions = append(mentions, n)
			}
			notifications[i] = redactMentionDetail(n)
		}
	}
	var mentionDetails map[int64]store.MentionDetails
	if len(mentions) > 0 {
		mentionDetails = app.store.ProjectMentionDetails(receiverID, projectID, mentions)
	}
	if projectID == 0 {
		return notifications
	}
	filtered := make([]domain.Notification, 0, len(notifications))
	type targetKey struct {
		kind string
		id   int64
	}
	belongsToProject := make(map[targetKey]bool)
	for _, notification := range notifications {
		if notification.Title == store.MentionTitle && notification.TargetType != "document" {
			if detail, ok := mentionDetails[notification.ID]; ok {
				notification.TargetTitle = detail.TargetTitle
				notification.CommentContent = detail.CommentContent
				filtered = append(filtered, notification)
			}
			continue
		}
		key := targetKey{notification.TargetType, notification.TargetID}
		belongs, checked := belongsToProject[key]
		if !checked {
			belongs = app.store.NotificationBelongsToProject(notification, projectID)
			belongsToProject[key] = belongs
		}
		if belongs {
			filtered = append(filtered, notification)
		}
	}
	return filtered
}

func (app *App) fillNotificationActors(notifications []domain.Notification) {
	actors := map[int64]*domain.NotificationActor{}
	for i := range notifications {
		id := notifications[i].ActorID
		if id <= 0 {
			continue
		}
		actor, cached := actors[id]
		if !cached {
			if u, ok := app.store.UserByID(id); ok {
				actor = &domain.NotificationActor{ID: u.ID, DisplayName: u.DisplayName, AvatarURL: app.avatarThumbs.compact(u.AvatarURL)}
			}
			actors[id] = actor
		}
		notifications[i].Actor = actor
	}
}

func redactMentionDetail(n domain.Notification) domain.Notification {
	if n.Title == store.MentionTitle {
		n.Content = store.LegacyMentionContent
		n.CommentContent = ""
		n.TargetTitle = ""
	}
	if n.TargetType == "document" && n.Title == store.DocumentReplyTitle {
		n.Content = "有人回复了你的文档评论"
		n.CommentContent = ""
	}
	return n
}

func (app *App) notificationResource(w http.ResponseWriter, r *http.Request) {
	if strings.Trim(r.URL.Path, "/") == "api/v1/notifications/read-all" {
		app.notifications(w, r)
		return
	}
	parts, id, ok := parseResourcePath(w, r, "/api/v1/notifications/")
	if !ok {
		return
	}
	if len(parts) != 2 || parts[1] != "read" || r.Method != http.MethodPost {
		writeError(w, http.StatusNotFound, "not found")
		return
	}
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	notification, err := app.store.MarkNotificationRead(id, user.ID)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	notifications := app.projectScopedNotifications(user.ID, 0)
	unreadCount, _ := summarizeUnreadNotifications(notifications, 0)
	writeJSON(w, http.StatusOK, map[string]any{
		"notification":  redactMentionDetail(notification),
		"notifications": notifications,
		"unread_count":  unreadCount,
	})
}

func (app *App) myWorkDashboard(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	project, ok := app.requestedVisibleProject(w, r, user)
	if !ok {
		return
	}
	projectID := project.ID
	if projectID != 0 && r.URL.Query().Get("view") == "todo" {
		app.writeProjectTodo(w, r, projectID, user)
		return
	}
	var projects []domain.Project
	if projectID != 0 {
		projects = []domain.Project{project}
	} else {
		projects = app.store.ListVisibleProjects(user)
	}
	work := newDashboardWork(dashboardTaskFields, dashboardBugFields)
	testCases := make([]domain.TestCase, 0)
	activityLogs := make([]domain.ActivityLog, 0)
	const activityLimit = 20
	recent, supportsRecent := app.store.(interface {
		DashboardActivityCandidates(projectID, viewerID int64, limit int) []domain.ActivityLog
	})
	for _, project := range projects {
		projectTasks, loaded := app.readTasks(w, r, project.ID)
		if !loaded {
			return
		}
		projectBugs, loaded := app.readBugs(w, r, project.ID)
		if !loaded {
			return
		}
		if err := work.addProject(r.Context(), app.store, project.ID, user, projectTasks, projectBugs); err != nil {
			writeStoreError(w, err)
			return
		}
		for _, testCase := range app.store.ListTestCases(project.ID) {
			if testCase.AssigneeID == user.ID && testCase.Status == domain.TestCaseStatusPendingReview {
				testCases = append(testCases, testCase)
			}
		}
		if projectID != 0 && supportsRecent {
			activityLogs = append(activityLogs, recent.DashboardActivityCandidates(project.ID, user.ID, activityLimit)...)
		} else {
			activityLogs = append(activityLogs, app.store.VisibleActivityLogs(project.ID, user.ID)...)
		}
	}
	tasks, bugs, verifyBugs := work.tasks, work.bugs, work.verifyBugs
	sort.Slice(tasks, func(left int, right int) bool {
		return tasks[left].UpdatedAt.After(tasks[right].UpdatedAt)
	})
	sort.Slice(bugs, func(left int, right int) bool {
		return bugs[left].UpdatedAt.After(bugs[right].UpdatedAt)
	})
	sort.Slice(verifyBugs, func(left int, right int) bool {
		return verifyBugs[left].UpdatedAt.After(verifyBugs[right].UpdatedAt)
	})
	sort.Slice(testCases, func(left int, right int) bool {
		return testCases[left].UpdatedAt.After(testCases[right].UpdatedAt)
	})
	sort.Slice(activityLogs, func(left int, right int) bool {
		return activityLogs[left].CreatedAt.After(activityLogs[right].CreatedAt)
	})
	unreadCount, notifications := summarizeUnreadNotifications(app.listScopedNotifications(user.ID, projectID), 20)
	app.fillNotificationActors(notifications)
	writeJSON(w, http.StatusOK, map[string]any{
		"projects":                  projects,
		"tasks":                     tasks,
		"bugs":                      bugs,
		"verify_bugs":               verifyBugs,
		"task_groups":               work.taskGroups,
		"bug_groups":                work.bugGroups,
		"test_cases":                testCases,
		"notifications":             notifications,
		"activity_logs":             limitActivityLogs(activityLogs, activityLimit),
		"visible_project_count":     len(projects),
		"assigned_task_count":       len(tasks),
		"assigned_bug_count":        len(bugs),
		"verify_bug_count":          len(verifyBugs),
		"assigned_test_case_count":  len(testCases),
		"unread_notification_count": unreadCount,
	})
}

func (app *App) projectDetail(w http.ResponseWriter, r *http.Request, projectID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	if !app.store.CanViewProject(user, projectID) {
		writeError(w, http.StatusForbidden, "project membership required")
		return
	}
	project, ok := app.store.ProjectByID(projectID)
	if !ok {
		writeError(w, http.StatusNotFound, "project not found")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"project": project,
		"members": app.effectiveProjectMembers(projectID),
	})
}

func (app *App) projectUpdate(w http.ResponseWriter, r *http.Request, projectID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	var input store.UpdateProjectInput
	if err := decodeJSON(r, &input); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	project, err := app.store.UpdateProject(projectID, input, user)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"project": project})
}

func (app *App) projectMembers(w http.ResponseWriter, r *http.Request, projectID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	switch r.Method {
	case http.MethodGet:
		if !app.store.CanViewProject(user, projectID) {
			writeError(w, http.StatusForbidden, "project membership required")
			return
		}
		directory, err := app.store.ProjectMemberDirectory([]int64{projectID})
		if err != nil {
			writeError(w, http.StatusServiceUnavailable, "项目成员资料暂时无法读取，请稍后重试")
			return
		}
		stored, exists := directory.Members[projectID]
		if !exists {
			writeError(w, http.StatusNotFound, "project not found")
			return
		}
		usersByID := indexProjectUsers(directory.Users)
		members := effectiveProjectMembersWithUsers(projectID, stored, activeSuperAdmins(directory.Users), usersByID)
		// Project participants need member identities for assignment, without
		// access to the enterprise user directory or private account details.
		people := make([]map[string]any, 0, len(members))
		for _, member := range members {
			person := usersByID[member.UserID]
			people = append(people, map[string]any{
				"id": person.ID, "username": person.Username,
				"display_name": person.DisplayName, "avatar_url": person.AvatarURL,
				"status": person.Status, "company_role": person.CompanyRole,
			})
		}
		writeJSON(w, http.StatusOK, map[string]any{"members": members, "users": people})
	case http.MethodPost:
		if !app.store.CanManageProjectMembers(user, projectID) {
			writeError(w, http.StatusForbidden, "project owner or admin role required")
			return
		}
		var input store.AddProjectMemberInput
		if err := decodeJSON(r, &input); err != nil {
			writeError(w, http.StatusBadRequest, "invalid json")
			return
		}
		if !app.store.CanManageProject(user, projectID) {
			if strings.TrimSpace(input.Role) == domain.ProjectRoleOwner {
				writeError(w, http.StatusForbidden, "only project owners can appoint owners")
				return
			}
			for _, member := range app.store.ListProjectMembers(projectID) {
				if member.UserID == input.UserID && member.Role == domain.ProjectRoleOwner {
					writeError(w, http.StatusForbidden, "cannot change project owner")
					return
				}
			}
		}
		input.ProjectID = projectID
		member, err := app.store.AddProjectMember(input)
		if err != nil {
			status := http.StatusBadRequest
			if errors.Is(err, store.ErrNotFound) {
				status = http.StatusNotFound
			}
			if errors.Is(err, store.ErrDuplicate) {
				status = http.StatusConflict
			}
			writeError(w, status, err.Error())
			return
		}
		writeJSON(w, http.StatusCreated, map[string]any{"member": member})
	default:
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
	}
}

func (app *App) projectTaskCustomFields(w http.ResponseWriter, r *http.Request, projectID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	switch r.Method {
	case http.MethodGet:
		definitions, err := app.store.ListTaskCustomFieldDefinitions(projectID, user)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"task_custom_fields": definitions})
	case http.MethodPost:
		if !app.store.HasProjectPermission(user, projectID, "field:manage") {
			writeError(w, http.StatusForbidden, "project owner or admin role required")
			return
		}
		var input store.CreateTaskCustomFieldDefinitionInput
		if err := decodeTaskCustomFieldJSON(r, &input); err != nil {
			writeError(w, http.StatusBadRequest, "invalid json")
			return
		}
		input.ProjectID = projectID
		definition, err := app.store.CreateTaskCustomFieldDefinition(input, user)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		writeJSON(w, http.StatusCreated, map[string]any{"task_custom_field": definition})
	default:
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
	}
}

func (app *App) projectTaskCustomFieldResource(w http.ResponseWriter, r *http.Request, projectID int64, fieldID string) {
	if r.Method != http.MethodPatch && r.Method != http.MethodDelete {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	if !app.store.HasProjectPermission(user, projectID, "field:manage") {
		writeError(w, http.StatusForbidden, "project owner or admin role required")
		return
	}
	fieldID, err := url.PathUnescape(fieldID)
	if err != nil || strings.TrimSpace(fieldID) == "" {
		writeError(w, http.StatusBadRequest, "invalid field id")
		return
	}
	if r.Method == http.MethodDelete {
		if err := app.store.DeleteTaskCustomFieldDefinition(projectID, fieldID, user); err != nil {
			writeStoreError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"deleted": true})
		return
	}
	var input store.UpdateTaskCustomFieldDefinitionInput
	if err := decodeTaskCustomFieldJSON(r, &input); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	definition, err := app.store.UpdateTaskCustomFieldDefinition(projectID, fieldID, input, user)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"task_custom_field": definition})
}

func (app *App) projectMemberResource(w http.ResponseWriter, r *http.Request, projectID int64, memberID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	if !app.store.CanManageProjectMembers(user, projectID) {
		writeError(w, http.StatusForbidden, "project owner or admin role required")
		return
	}
	manager := app.store.CanManageProject(user, projectID)
	if !manager {
		for _, member := range app.store.ListProjectMembers(projectID) {
			if member.ID == memberID && member.Role == domain.ProjectRoleOwner {
				writeError(w, http.StatusForbidden, "cannot change project owner")
				return
			}
		}
	}
	switch r.Method {
	case http.MethodPatch:
		var input struct {
			Role string `json:"role"`
		}
		if err := decodeJSON(r, &input); err != nil {
			writeError(w, http.StatusBadRequest, "invalid json")
			return
		}
		if !manager && strings.TrimSpace(input.Role) == domain.ProjectRoleOwner {
			writeError(w, http.StatusForbidden, "only project owners can appoint owners")
			return
		}
		member, err := app.store.UpdateProjectMemberRole(projectID, memberID, input.Role)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"member": member})
	case http.MethodDelete:
		member, err := app.store.RemoveProjectMember(projectID, memberID)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"member": member})
	default:
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
	}
}

func (app *App) projectModules(w http.ResponseWriter, r *http.Request, projectID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	switch r.Method {
	case http.MethodGet:
		if !app.store.CanViewProject(user, projectID) {
			writeError(w, http.StatusForbidden, "project membership required")
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"modules": app.store.ListModules(projectID)})
	case http.MethodPost:
		if !app.store.HasProjectPermission(user, projectID, "policy:project-members") {
			writeError(w, http.StatusForbidden, "project owner or admin role required")
			return
		}
		var input store.CreateModuleInput
		if err := decodeJSON(r, &input); err != nil {
			writeError(w, http.StatusBadRequest, "invalid json")
			return
		}
		input.ProjectID = projectID
		module, err := app.store.CreateModule(input, user)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		writeJSON(w, http.StatusCreated, map[string]any{"module": module})
	default:
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
	}
}

func (app *App) projectModuleResource(w http.ResponseWriter, r *http.Request, projectID int64, moduleID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	if r.Method != http.MethodPatch {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	var input store.UpdateModuleInput
	if err := decodeJSON(r, &input); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	module, err := app.store.UpdateModule(projectID, moduleID, input, user)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"module": module})
}

func (app *App) projectVersions(w http.ResponseWriter, r *http.Request, projectID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	switch r.Method {
	case http.MethodGet:
		if !app.store.CanViewProject(user, projectID) {
			writeError(w, http.StatusForbidden, "project membership required")
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"versions": app.store.ListVersions(projectID)})
	case http.MethodPost:
		if !app.store.HasProjectPermission(user, projectID, "policy:project-members") {
			writeError(w, http.StatusForbidden, "project owner or admin role required")
			return
		}
		var input store.CreateVersionInput
		if err := decodeJSON(r, &input); err != nil {
			writeError(w, http.StatusBadRequest, "invalid json")
			return
		}
		input.ProjectID = projectID
		version, err := app.store.CreateVersion(input, user)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		writeJSON(w, http.StatusCreated, map[string]any{"version": version})
	default:
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
	}
}

func (app *App) projectVersionResource(w http.ResponseWriter, r *http.Request, projectID int64, versionID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	if r.Method != http.MethodPatch {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	var input store.UpdateVersionInput
	if err := decodeJSON(r, &input); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	version, err := app.store.UpdateVersion(projectID, versionID, input, user)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"version": version})
}

func (app *App) projectTasks(w http.ResponseWriter, r *http.Request, projectID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	switch r.Method {
	case http.MethodGet:
		if !app.store.CanViewProject(user, projectID) {
			writeError(w, http.StatusForbidden, "project membership required")
			return
		}
		if app.writeInstrumentView(w, r, projectID, "tasks") {
			return
		}
		tasks, loaded := app.readTasks(w, r, projectID)
		if !loaded {
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"tasks": filterTasks(tasks, r)})
	case http.MethodPost:
		if !app.store.CanCreateTask(user, projectID) {
			writeError(w, http.StatusForbidden, "project task permission required")
			return
		}
		var input store.CreateTaskInput
		supplied, err := decodeWorkCreate(r, &input)
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid json")
			return
		}
		input.ProjectID = projectID
		task, err := app.createTaskWithDefaults(input, user, supplied)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		writeJSON(w, http.StatusCreated, map[string]any{"task": task})
	default:
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
	}
}

func (app *App) projectTaskLists(w http.ResponseWriter, r *http.Request, projectID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	switch r.Method {
	case http.MethodGet:
		if !app.store.CanViewProject(user, projectID) {
			writeError(w, http.StatusForbidden, "project membership required")
			return
		}
		items, err := app.store.ListVisibleTaskLists(projectID, user.ID)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"task_lists": taskListNavigation(items, app.store.ListTaskLists(projectID))})
	case http.MethodPost:
		if !app.store.HasProjectPermission(user, projectID, "task:list_manage") {
			writeError(w, http.StatusForbidden, "project task permission required")
			return
		}
		var input store.CreateTaskListInput
		if err := decodeJSON(r, &input); err != nil {
			writeError(w, http.StatusBadRequest, "invalid json")
			return
		}
		input.ProjectID = projectID
		if input.ParentID < 0 {
			writeError(w, http.StatusBadRequest, "invalid parent task list")
			return
		}
		if input.ParentID > 0 {
			lists, err := app.store.ListVisibleTaskLists(projectID, user.ID)
			if err != nil {
				writeStoreError(w, err)
				return
			}
			visible := false
			for _, list := range lists {
				if list.ID == input.ParentID {
					visible = true
					break
				}
			}
			if !visible {
				writeError(w, http.StatusForbidden, "parent task list is not accessible")
				return
			}
		}
		item, err := app.store.CreateTaskList(input, user)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		writeJSON(w, http.StatusCreated, map[string]any{"task_list": item})
	default:
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
	}
}

func (app *App) projectTaskListResource(w http.ResponseWriter, r *http.Request, projectID int64, taskListID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	if r.Method != http.MethodPatch && r.Method != http.MethodDelete {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	if (r.Method == http.MethodPatch && !app.store.HasProjectPermission(user, projectID, "task:list_manage")) || (r.Method == http.MethodDelete && !app.store.CanCreateTask(user, projectID)) {
		writeError(w, http.StatusForbidden, "project task permission required")
		return
	}
	visible, err := app.store.ListVisibleTaskLists(projectID, user.ID)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	allowed := false
	for _, list := range visible {
		if list.ID == taskListID {
			allowed = true
			break
		}
	}
	if !allowed {
		writeError(w, http.StatusForbidden, "task list is not accessible")
		return
	}
	if r.Method == http.MethodDelete {
		for _, list := range visible {
			if list.ID == taskListID && list.OwnerUserID() != user.ID {
				writeError(w, http.StatusForbidden, "仅所有者可移除任务清单")
				return
			}
		}
		if err := app.store.DeleteTaskList(projectID, taskListID, user); err != nil {
			writeStoreError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"removed": true})
		return
	}
	var input store.UpdateTaskListInput
	if err := decodeJSON(r, &input); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	item, err := app.store.UpdateTaskList(projectID, taskListID, input, user)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"task_list": item})
}

func (app *App) projectTaskBoard(w http.ResponseWriter, r *http.Request, projectID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	if !app.store.CanViewProject(user, projectID) {
		writeError(w, http.StatusForbidden, "project membership required")
		return
	}
	tasks, loaded := app.readTasks(w, r, projectID)
	if !loaded {
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"columns": buildTaskBoardColumns(tasks)})
}

func (app *App) projectBugBoard(w http.ResponseWriter, r *http.Request, projectID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	if !app.store.CanViewProject(user, projectID) {
		writeError(w, http.StatusForbidden, "project membership required")
		return
	}
	bugs, loaded := app.readBugs(w, r, projectID)
	if !loaded {
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"columns": buildBugBoardColumns(bugs)})
}

func (app *App) projectBugs(w http.ResponseWriter, r *http.Request, projectID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	switch r.Method {
	case http.MethodGet:
		if !app.store.CanViewProject(user, projectID) {
			writeError(w, http.StatusForbidden, "project membership required")
			return
		}
		if app.writeInstrumentView(w, r, projectID, "bugs") {
			return
		}
		bugs, loaded := app.readBugs(w, r, projectID)
		if !loaded {
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"bugs": filterBugsForUser(bugs, r, user.ID)})
	case http.MethodPost:
		if !app.store.CanCreateBug(user, projectID) {
			writeError(w, http.StatusForbidden, "project bug permission required")
			return
		}
		var input store.CreateBugInput
		supplied, err := decodeWorkCreate(r, &input)
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid json")
			return
		}
		if _, _, err := normalizeBugDateRange(input.StartDate, input.DueDate); err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		input.ProjectID = projectID
		bug, err := app.createBugWithDefaults(input, user, supplied, "")
		if err != nil {
			writeStoreError(w, err)
			return
		}
		writeJSON(w, http.StatusCreated, map[string]any{"bug": bug})
	default:
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
	}
}

func (app *App) projectTestCases(w http.ResponseWriter, r *http.Request, projectID int64) {
	w.Header().Set("Cache-Control", "private, no-store")
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	switch r.Method {
	case http.MethodGet:
		if !app.store.CanViewProject(user, projectID) {
			writeError(w, http.StatusForbidden, "project membership required")
			return
		}
		if app.writeInstrumentView(w, r.WithContext(store.WithTestCaseViewer(r.Context(), user.ID)), projectID, "test_cases") {
			return
		}
		testCases := filterTestCases(app.visibleTestCases(projectID, user.ID), r)
		stepsByTestCase := app.testCaseStepsForList(projectID, testCases)
		writeJSON(w, http.StatusOK, map[string]any{
			"test_cases":         testCases,
			"steps_by_test_case": stepsByTestCase,
		})
	case http.MethodPost:
		if !app.store.CanManageTestCases(user, projectID) {
			writeError(w, http.StatusForbidden, "project test case permission required")
			return
		}
		var input store.CreateTestCaseInput
		if err := decodeJSON(r, &input); err != nil {
			writeError(w, http.StatusBadRequest, "invalid json")
			return
		}
		// Only the generation endpoint can associate cases with a model request.
		if input.AIJobID != 0 || strings.EqualFold(strings.TrimSpace(input.Source), domain.TestCaseSourceAI) {
			writeError(w, http.StatusBadRequest, "AI 用例只能由用例生成接口创建")
			return
		}
		input.ProjectID = projectID
		testCase, steps, err := app.store.CreateTestCase(input, user)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		writeJSON(w, http.StatusCreated, map[string]any{"test_case": testCase, "steps": steps})
	default:
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
	}
}

func (app *App) exportTasksCSV(w http.ResponseWriter, r *http.Request, projectID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	if !app.store.CanViewProject(user, projectID) {
		writeError(w, http.StatusForbidden, "project membership required")
		return
	}
	rows := [][]string{{"ID", "Title", "Type", "Status", "Priority", "Assignee ID", "Created By", "Updated At"}}
	items, loaded := app.readTasks(w, r, projectID)
	if !loaded {
		return
	}
	for _, task := range filterTasks(items, r) {
		rows = append(rows, []string{
			formatInt(task.ID),
			task.Title,
			task.Type,
			task.Status,
			task.Priority,
			formatInt(task.AssigneeID),
			formatInt(task.CreatedBy),
			formatTime(task.UpdatedAt),
		})
	}
	writeCSV(w, "tasks.csv", rows)
}

func (app *App) exportBugsCSV(w http.ResponseWriter, r *http.Request, projectID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	if !app.store.CanViewProject(user, projectID) {
		writeError(w, http.StatusForbidden, "project membership required")
		return
	}
	if r.URL.Query().Get("format") == "full" {
		app.exportFullBugsCSV(w, r, projectID)
		return
	}
	rows := [][]string{{"ID", "Title", "Severity", "Status", "Priority", "Assignee ID", "Created By", "Updated At"}}
	items, loaded := app.readBugs(w, r, projectID)
	if !loaded {
		return
	}
	for _, bug := range filterBugs(items, r) {
		rows = append(rows, []string{
			formatInt(bug.ID),
			bug.Title,
			bug.Severity,
			bug.Status,
			bug.Priority,
			formatInt(bug.AssigneeID),
			formatInt(bug.CreatedBy),
			formatTime(bug.UpdatedAt),
		})
	}
	writeCSV(w, "bugs.csv", rows)
}

func (app *App) exportTestCasesCSV(w http.ResponseWriter, r *http.Request, projectID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	if !app.store.CanViewProject(user, projectID) {
		writeError(w, http.StatusForbidden, "project membership required")
		return
	}
	rows := [][]string{{"ID", "Title", "Case Type", "Status", "Priority", "Assignee ID", "Created By", "Updated At"}}
	for _, testCase := range filterTestCases(app.visibleTestCases(projectID, user.ID), r) {
		rows = append(rows, []string{
			formatInt(testCase.ID),
			testCase.Title,
			testCase.CaseType,
			testCase.Status,
			testCase.Priority,
			formatInt(testCase.AssigneeID),
			formatInt(testCase.CreatedBy),
			formatTime(testCase.UpdatedAt),
		})
	}
	writeCSV(w, "test-cases.csv", rows)
}

func (app *App) importTestCasesCSV(w http.ResponseWriter, r *http.Request, projectID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	if !app.store.CanManageTestCases(user, projectID) {
		writeError(w, http.StatusForbidden, "project test case permission required")
		return
	}
	if err := r.ParseMultipartForm(10 << 20); err != nil {
		writeError(w, http.StatusBadRequest, "invalid multipart form")
		return
	}
	file, header, err := r.FormFile("file")
	if err != nil {
		writeError(w, http.StatusBadRequest, "file is required")
		return
	}
	defer file.Close()
	inputs, err := parseTestCaseCSV(projectID, file)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	name := filepath.Base(strings.ReplaceAll(header.Filename, `\`, "/"))
	feature := strings.TrimSpace(strings.TrimSuffix(name, filepath.Ext(name)))
	for i := range inputs {
		inputs[i].ImportFeature = feature
	}
	createdCases, createdSteps, err := app.store.ImportTestCases(projectID, inputs, r.FormValue("submit_review") == "true", user)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{
		"imported_count": len(createdCases),
		"test_cases":     createdCases,
		"steps":          createdSteps,
	})
}

func (app *App) projectAIGenerateTestCases(w http.ResponseWriter, r *http.Request, projectID int64) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	if !app.store.CanManageTestCases(user, projectID) {
		writeError(w, http.StatusForbidden, "project test case permission required")
		return
	}
	project, ok := app.store.ProjectByID(projectID)
	if !ok {
		writeError(w, http.StatusNotFound, "project not found")
		return
	}
	var input aiGenerateTestCasesRequest
	if err := decodeJSON(r, &input); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	if strings.TrimSpace(input.RequirementTitle) == "" {
		writeError(w, http.StatusBadRequest, "requirement_title is required")
		return
	}
	if input.MaxCases <= 0 {
		input.MaxCases = 3
	}
	if input.MaxCases > 200 {
		input.MaxCases = 200
	}

	promptInput, payload, err := app.buildAIGenerationPayload(project, input)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	aiConfig, err := app.resolveProjectAIConfig(projectID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "读取项目 AI 密钥配置失败")
		return
	}
	hasProjectKey := aiConfig != nil && strings.TrimSpace(aiConfig.APIKey) != ""
	hasEnvKey := strings.TrimSpace(os.Getenv("AI_API_KEY")) != ""
	if strings.EqualFold(strings.TrimSpace(os.Getenv("REQUIRE_DATABASE")), "true") && !hasProjectKey && !hasEnvKey {
		writeError(w, http.StatusBadRequest, fmt.Sprintf("当前项目「%s」尚未保存 AI API Key，无法调用大模型生成用例。请先前往「系统管理 → API设置」填写 AI 名称（如 DeepSeek）和 API Key，并点击「保存设置」后再试。", project.Name))
		return
	}
	payload.AIConfig = aiConfig
	job, err := app.store.CreateAIGenerationJob(store.CreateAIGenerationJobInput{
		ProjectID:   projectID,
		ModuleID:    input.ModuleID,
		VersionID:   input.VersionID,
		SourceType:  input.SourceType,
		SourceID:    input.SourceID,
		PromptInput: promptInput,
		Status:      domain.AIGenerationJobStatusRunning,
	}, user)
	if err != nil {
		writeStoreError(w, err)
		return
	}

	aiResult, err := app.callAITestCaseGeneration(payload)
	if err != nil {
		failedJob, updateErr := app.store.UpdateAIGenerationJobStatus(job.ID, domain.AIGenerationJobStatusFailed, "", err.Error())
		if updateErr == nil {
			job = failedJob
		}
		writeJSON(w, http.StatusBadGateway, map[string]any{"job": job, "error": err.Error()})
		return
	}

	type numberedCase struct {
		domain.TestCase
		Serial int `json:"serial"`
	}
	batchInputs := make([]store.CreateTestCaseInput, 0, len(aiResult.TestCases))
	for _, generated := range aiResult.TestCases {
		remark := generated.Remark
		batchInputs = append(batchInputs, store.CreateTestCaseInput{
			ProjectID:     projectID,
			ModuleID:      input.ModuleID,
			ImportFeature: payload.FeatureName,
			ImportModule:  strings.TrimSpace(generated.ModuleName),
			VersionID:     input.VersionID,
			Title:         generated.Title,
			Precondition:  generated.Precondition,
			Priority:      generated.Priority,
			CaseType:      generated.CaseType,
			Remark:        &remark,
			Source:        domain.TestCaseSourceAI,
			AIJobID:       job.ID,
			Steps:         generated.toStoreSteps(),
		})
	}
	createdCases, err := app.store.CreateTestCaseBatch(projectID, batchInputs, user)
	if err != nil {
		failedJob, updateErr := app.store.UpdateAIGenerationJobStatus(job.ID, domain.AIGenerationJobStatusFailed, "", err.Error())
		if updateErr == nil {
			job = failedJob
		}
		writeJSON(w, http.StatusBadGateway, map[string]any{"job": job, "error": err.Error()})
		return
	}
	testCases := make([]numberedCase, 0, len(createdCases))
	for index, created := range createdCases {
		testCases = append(testCases, numberedCase{TestCase: created, Serial: index + 1})
	}

	summary := fmt.Sprintf("generated %d test cases from %s", len(testCases), aiResult.Source)
	completedJob, err := app.store.UpdateAIGenerationJobStatus(job.ID, domain.AIGenerationJobStatusCompleted, summary, "")
	if err != nil {
		writeStoreError(w, err)
		return
	}
	aiName := ""
	if aiConfig != nil {
		aiName = strings.TrimSpace(aiConfig.AIName)
	}
	writeJSON(w, http.StatusCreated, map[string]any{
		"job":        completedJob,
		"test_cases": testCases,
		"source":     aiResult.Source,
		"ai_name":    aiName,
	})
}

func (app *App) projectAIStatus(w http.ResponseWriter, r *http.Request, projectID int64) {
	w.Header().Set("Cache-Control", "no-store")
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	if !app.store.CanViewProject(user, projectID) {
		writeError(w, http.StatusForbidden, "project membership required")
		return
	}
	if _, ok := app.store.ProjectByID(projectID); !ok {
		writeError(w, http.StatusNotFound, "project not found")
		return
	}
	settings, err := app.store.ProjectAPISettings(projectID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "读取项目 AI 配置状态失败")
		return
	}
	hasProjectKey := strings.TrimSpace(settings["ai_key"]) != ""
	hasEnvKey := strings.TrimSpace(os.Getenv("AI_API_KEY")) != ""
	aiName := strings.TrimSpace(settings["ai_name"])
	if aiName == "" {
		aiName = strings.TrimSpace(settings["ai_provider"])
	}
	source := "none"
	if hasProjectKey {
		source = "project"
		if aiName == "" {
			aiName = "DeepSeek"
		}
	} else if hasEnvKey {
		source = "env"
		if aiName == "" {
			aiName = strings.TrimSpace(os.Getenv("AI_PROVIDER"))
		}
		if aiName == "" {
			aiName = "默认大模型"
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"configured":     hasProjectKey || hasEnvKey,
		"ai_name":        aiName,
		"source":         source,
		"can_manage_api": app.store.CanManageProject(user, projectID),
	})
}

func (app *App) projectAIJobs(w http.ResponseWriter, r *http.Request, projectID int64) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	if !app.store.CanViewProject(user, projectID) {
		writeError(w, http.StatusForbidden, "project membership required")
		return
	}
	if _, ok := app.store.ProjectByID(projectID); !ok {
		writeError(w, http.StatusNotFound, "project not found")
		return
	}
	w.Header().Set("Cache-Control", "private, no-store")
	writeJSON(w, http.StatusOK, map[string]any{
		"jobs": app.store.ListAIGenerationJobs(projectID, user.ID),
	})
}

func (app *App) aiJobResource(w http.ResponseWriter, r *http.Request) {
	parts, id, ok := parseResourcePath(w, r, "/api/v1/ai/jobs/")
	if !ok {
		return
	}
	if len(parts) == 1 && r.Method == http.MethodGet {
		app.aiJobDetail(w, r, id)
		return
	}
	if len(parts) == 2 && parts[1] == "cancel" && r.Method == http.MethodPost {
		app.cancelAIJob(w, r, id)
		return
	}
	writeError(w, http.StatusNotFound, "not found")
}

func (app *App) aiJobDetail(w http.ResponseWriter, r *http.Request, jobID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	job, found := app.store.AIGenerationJobByID(jobID)
	if !found {
		writeError(w, http.StatusNotFound, "ai generation job not found")
		return
	}
	if job.CreatedBy != user.ID || !app.store.CanViewProject(user, job.ProjectID) {
		writeError(w, http.StatusForbidden, "无权查看此生成任务")
		return
	}
	w.Header().Set("Cache-Control", "private, no-store")
	writeJSON(w, http.StatusOK, map[string]any{"job": job})
}

func (app *App) cancelAIJob(w http.ResponseWriter, r *http.Request, jobID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	job, found := app.store.AIGenerationJobByID(jobID)
	if !found {
		writeError(w, http.StatusNotFound, "ai generation job not found")
		return
	}
	if job.CreatedBy != user.ID || !app.store.CanViewProject(user, job.ProjectID) {
		writeError(w, http.StatusForbidden, "无权取消此生成任务")
		return
	}
	switch job.Status {
	case domain.AIGenerationJobStatusPending, domain.AIGenerationJobStatusRunning:
	default:
		writeError(w, http.StatusBadRequest, "ai generation job cannot be canceled")
		return
	}
	updated, err := app.store.UpdateAIGenerationJobStatus(jobID, domain.AIGenerationJobStatusCanceled, job.ResultSummary, "")
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"job": updated})
}

func (app *App) buildAIGenerationPayload(project domain.Project, input aiGenerateTestCasesRequest) (string, aiGenerateTestCasesPayload, error) {
	expertRole := strings.TrimSpace(input.ExpertRole)
	switch expertRole {
	case "", "mobile_game", "game_platform", "h5_web", "indie_game":
	default:
		return "", aiGenerateTestCasesPayload{}, fmt.Errorf("invalid expert_role")
	}
	moduleName := strings.TrimSpace(input.ModuleName)
	if input.ModuleID != 0 {
		found := false
		for _, module := range app.store.ListModules(project.ID) {
			if module.ID == input.ModuleID {
				moduleName = module.Name
				found = true
				break
			}
		}
		if !found {
			return "", aiGenerateTestCasesPayload{}, fmt.Errorf("module_id does not belong to project")
		}
	}
	versionName := strings.TrimSpace(input.VersionName)
	if input.VersionID != 0 {
		found := false
		for _, version := range app.store.ListVersions(project.ID) {
			if version.ID == input.VersionID {
				versionName = version.Name
				found = true
				break
			}
		}
		if !found {
			return "", aiGenerateTestCasesPayload{}, fmt.Errorf("version_id does not belong to project")
		}
	}
	sourceContent := strings.TrimSpace(input.SourceContent)
	if len([]rune(sourceContent)) > 120000 {
		sourceContent = string([]rune(sourceContent)[:120000])
	}
	sourceFileBase64 := strings.TrimSpace(input.SourceFileBase64)
	if len(sourceFileBase64) > 22*1024*1024 {
		return "", aiGenerateTestCasesPayload{}, errors.New("上传文件内容超过 15MB 限制")
	}
	payload := aiGenerateTestCasesPayload{
		ExpertRole:             expertRole,
		GenerationType:         strings.TrimSpace(input.GenerationType),
		FeatureName:            strings.TrimSpace(input.FeatureName),
		SourceModules:          trimStrings(input.SourceModules),
		SourceFileName:         strings.TrimSpace(input.SourceFileName),
		SourceURL:              strings.TrimSpace(input.SourceURL),
		SourceContent:          sourceContent,
		SourceFileBase64:       sourceFileBase64,
		ProjectName:            project.Name,
		ModuleName:             moduleName,
		VersionName:            versionName,
		RequirementTitle:       strings.TrimSpace(input.RequirementTitle),
		RequirementDescription: strings.TrimSpace(input.RequirementDescription),
		AcceptanceCriteria:     trimStrings(input.AcceptanceCriteria),
		Preferences: aiGenerationPreferences{
			MaxCases: input.MaxCases,
		},
	}
	for _, module := range payload.SourceModules {
		if len([]rune(module)) > 255 {
			return "", aiGenerateTestCasesPayload{}, errors.New("模块名称不能超过 255 个字符")
		}
	}
	// Persist a compact, secret-free summary in job history (never store API keys or raw binary files).
	auditPayload := payload
	auditPayload.AIConfig = nil
	auditPayload.SourceFileBase64 = ""
	if len([]rune(auditPayload.SourceContent)) > 2000 {
		auditPayload.SourceContent = string([]rune(auditPayload.SourceContent)[:2000]) + "…"
	}
	raw, err := json.Marshal(auditPayload)
	if err != nil {
		return "", aiGenerateTestCasesPayload{}, err
	}
	return string(raw), payload, nil
}

func (app *App) resolveProjectAIConfig(projectID int64) (*aiServiceConfig, error) {
	settings, err := app.store.ProjectAPISettings(projectID)
	if err != nil {
		return nil, err
	}
	if len(settings) == 0 {
		return nil, nil
	}
	cfg := &aiServiceConfig{
		AIName:   strings.TrimSpace(settings["ai_name"]),
		Provider: strings.TrimSpace(settings["ai_provider"]),
		Model:    strings.TrimSpace(settings["ai_model"]),
		BaseURL:  strings.TrimSpace(settings["ai_base_url"]),
	}
	if sealedKey := strings.TrimSpace(settings["ai_key"]); sealedKey != "" {
		plainKey, err := app.tokens.OpenIntegrationSecret(fmt.Sprintf("%d/ai_key", projectID), sealedKey)
		if err != nil {
			return nil, err
		}
		cfg.APIKey = strings.TrimSpace(plainKey)
	}
	if cfg.APIKey == "" && cfg.AIName == "" && cfg.Provider == "" && cfg.Model == "" && cfg.BaseURL == "" {
		return nil, nil
	}
	return cfg, nil
}

func (app *App) buildAIBugReproduceStepsPayload(project domain.Project, bug domain.Bug) aiBugReproduceStepsPayload {
	moduleName := ""
	if bug.ModuleID != 0 {
		for _, module := range app.store.ListModules(project.ID) {
			if module.ID == bug.ModuleID {
				moduleName = module.Name
				break
			}
		}
	}
	return aiBugReproduceStepsPayload{
		ProjectName:    project.Name,
		ModuleName:     moduleName,
		BugTitle:       strings.TrimSpace(bug.Title),
		BugDescription: bugRichTextPlainText(bug.Description),
		ExistingSteps:  bugRichTextPlainText(bug.ReproduceSteps),
		ExpectedResult: strings.TrimSpace(bug.ExpectedResult),
		ActualResult:   strings.TrimSpace(bug.ActualResult),
		Severity:       bug.Severity,
		Priority:       bug.Priority,
	}
}

func (app *App) projectTestRuns(w http.ResponseWriter, r *http.Request, projectID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	switch r.Method {
	case http.MethodGet:
		if !app.store.CanViewProject(user, projectID) {
			writeError(w, http.StatusForbidden, "project membership required")
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"test_runs": app.store.ListTestRuns(projectID)})
	case http.MethodPost:
		if !app.store.CanManageTestCases(user, projectID) {
			writeError(w, http.StatusForbidden, "project test run permission required")
			return
		}
		var input store.CreateTestRunInput
		if err := decodeJSON(r, &input); err != nil {
			writeError(w, http.StatusBadRequest, "invalid json")
			return
		}
		input.ProjectID = projectID
		run, err := app.store.CreateTestRun(input, user)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		writeJSON(w, http.StatusCreated, map[string]any{"test_run": run})
	default:
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
	}
}

func (app *App) projectActivityLogs(w http.ResponseWriter, r *http.Request, projectID int64) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	if !app.store.CanViewProject(user, projectID) {
		writeError(w, http.StatusForbidden, "project membership required")
		return
	}
	if app.writeInstrumentView(w, r, projectID, "activity_logs") {
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"activity_logs": app.store.VisibleActivityLogs(projectID, user.ID)})
}

func (app *App) projectTaskActivityLogs(w http.ResponseWriter, r *http.Request, projectID int64) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	if !app.store.CanViewProject(user, projectID) {
		writeError(w, http.StatusForbidden, "project membership required")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"activity_logs": app.taskActivityLogs(projectID)})
}

func (app *App) projectBugActivityLogs(w http.ResponseWriter, r *http.Request, projectID int64) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	if !app.store.CanViewProject(user, projectID) {
		writeError(w, http.StatusForbidden, "project membership required")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"activity_logs": app.bugActivityLogs(projectID)})
}

func (app *App) bugActivityLogs(projectID int64) []bugActivityLog {
	type activityDependencies struct {
		project     domain.Project
		users       []domain.User
		logs        []domain.ActivityLog
		bugs        []store.ActivityTarget
		attachments []domain.Attachment
		comments    []domain.Comment
	}
	var dependencies activityDependencies
	var wait sync.WaitGroup
	wait.Add(6)
	go func() { defer wait.Done(); dependencies.project, _ = app.store.ProjectByID(projectID) }()
	go func() { defer wait.Done(); dependencies.users = app.store.ListUserSummaries() }()
	go func() { defer wait.Done(); dependencies.logs = app.store.ListActivityLogs(projectID) }()
	go func() { defer wait.Done(); dependencies.bugs = app.store.ListActivityTargets(projectID, "bug") }()
	go func() {
		defer wait.Done()
		dependencies.attachments = app.store.ListProjectAttachments(projectID, "bug")
	}()
	go func() { defer wait.Done(); dependencies.comments = app.store.ListProjectComments(projectID, "bug") }()
	wait.Wait()

	users := make(map[int64]domain.User)
	for _, user := range dependencies.users {
		users[user.ID] = user
	}
	bugs := make(map[int64]store.ActivityTarget)
	for _, bug := range dependencies.bugs {
		bugs[bug.ID] = bug
	}
	attachmentsByBugID := make(map[int64][]domain.Attachment)
	for _, attachment := range dependencies.attachments {
		attachmentsByBugID[attachment.TargetID] = append(attachmentsByBugID[attachment.TargetID], attachment)
	}
	commentMatches := assignActivityComments(dependencies.logs, dependencies.comments, "bug")

	activities := make([]bugActivityLog, 0)
	for _, log := range dependencies.logs {
		if log.TargetType != "bug" && log.TargetType != "bug_list" && log.TargetType != "bug_group" {
			continue
		}
		actor := taskActivityActor{ID: log.ActorID, DisplayName: activityMemberName(log.ActorID, users)}
		if log.TargetType != "bug" {
			title := log.NewValue
			if log.Action == "deleted" {
				title = log.OldValue
			}
			if log.Action == "groups_reordered" {
				title = "缺陷清单"
			}
			activities = append(activities, bugActivityLog{ActivityLog: log, Actor: actor, TargetTitle: title})
			continue
		}
		bugSummary := bugActivityBug{
			ID:          log.TargetID,
			Title:       "已删除缺陷",
			ProjectName: dependencies.project.Name,
		}
		if bug, found := bugs[log.TargetID]; found {
			bugSummary.Title = bug.Title
		} else if log.Action == "deleted" && strings.TrimSpace(log.OldValue) != "" {
			bugSummary.Title = log.OldValue
		}
		matchedComment := commentMatches[log.ID]
		activities = append(activities, bugActivityLog{
			ActivityLog:        log,
			TargetDeleted:      bugs[log.TargetID].ID == 0,
			Actor:              actor,
			Bug:                bugSummary,
			Attachment:         taskActivityAttachment(log, attachmentsByBugID[log.TargetID]),
			CommentID:          matchedComment.ID,
			CommentAttachments: matchedComment.Attachments,
			OldValueLabel:      taskActivityValueLabel(log.Action, log.OldValue, users),
			NewValueLabel:      taskActivityValueLabel(log.Action, log.NewValue, users),
		})
	}
	return activities
}

func (app *App) taskActivityLogs(projectID int64) []taskActivityLog {
	type activityDependencies struct {
		taskLists   []domain.TaskList
		users       []domain.User
		logs        []domain.ActivityLog
		tasks       []store.ActivityTarget
		attachments []domain.Attachment
		comments    []domain.Comment
	}
	var dependencies activityDependencies
	var wait sync.WaitGroup
	wait.Add(6)
	go func() { defer wait.Done(); dependencies.taskLists = app.store.ListTaskLists(projectID) }()
	go func() { defer wait.Done(); dependencies.users = app.store.ListUserSummaries() }()
	go func() { defer wait.Done(); dependencies.logs = app.store.ListActivityLogs(projectID) }()
	go func() { defer wait.Done(); dependencies.tasks = app.store.ListActivityTargets(projectID, "task") }()
	go func() {
		defer wait.Done()
		dependencies.attachments = app.store.ListProjectAttachments(projectID, "task")
	}()
	go func() { defer wait.Done(); dependencies.comments = app.store.ListProjectComments(projectID, "task") }()
	wait.Wait()

	taskLists := make(map[int64]string)
	for _, taskList := range dependencies.taskLists {
		taskLists[taskList.ID] = taskList.Name
	}
	users := make(map[int64]domain.User)
	for _, user := range dependencies.users {
		users[user.ID] = user
	}

	logs := dependencies.logs
	tasks := make(map[int64]store.ActivityTarget)
	deletedTitles := make(map[int64]string)
	for _, log := range logs {
		if log.TargetType == "task" && log.Action == "deleted" {
			deletedTitles[log.TargetID] = log.OldValue
		}
	}
	for _, task := range dependencies.tasks {
		tasks[task.ID] = task
	}
	attachmentsByTaskID := make(map[int64][]domain.Attachment)
	for _, attachment := range dependencies.attachments {
		attachmentsByTaskID[attachment.TargetID] = append(attachmentsByTaskID[attachment.TargetID], attachment)
	}
	commentMatches := assignTaskActivityComments(logs, dependencies.comments)

	activities := make([]taskActivityLog, 0)
	for _, log := range logs {
		if !store.IsTaskCenterActivity(log.TargetType) {
			continue
		}
		actor := taskActivityActor{ID: log.ActorID, DisplayName: activityMemberName(log.ActorID, users)}
		if log.TargetType != "task" {
			title := log.NewValue
			if log.Action == "deleted" {
				title = log.OldValue
			}
			if log.Action == "groups_reordered" {
				title = taskLists[log.TargetID]
			}
			if title == "" {
				title = "任务中心"
			}
			activities = append(activities, taskActivityLog{ActivityLog: log, Actor: actor, TargetTitle: title})
			continue
		}

		taskSummary := taskActivityTask{ID: log.TargetID, Title: "已删除任务", TaskListName: "未归属清单"}
		if task, found := tasks[log.TargetID]; found {
			taskSummary.Title = task.Title
			taskSummary.TaskListID = task.TaskListID
			if name := taskLists[task.TaskListID]; name != "" {
				taskSummary.TaskListName = name
			}
		} else if title := deletedTitles[log.TargetID]; strings.TrimSpace(title) != "" {
			taskSummary.Title = title
		}

		matchedComment := commentMatches[log.ID]
		nextLabel := taskActivityValueLabel(log.Action, log.NewValue, users)
		if log.Action == "task_list_changed" {
			id, _ := strconv.ParseInt(log.NewValue, 10, 64)
			nextLabel = taskLists[id]
			if nextLabel == "" {
				nextLabel = "未归属清单"
			}
		}
		activities = append(activities, taskActivityLog{
			ActivityLog:        log,
			TargetDeleted:      tasks[log.TargetID].ID == 0,
			Actor:              actor,
			Task:               taskSummary,
			Attachment:         taskActivityAttachment(log, attachmentsByTaskID[log.TargetID]),
			CommentID:          matchedComment.ID,
			CommentAttachments: matchedComment.Attachments,
			OldValueLabel:      taskActivityValueLabel(log.Action, log.OldValue, users),
			NewValueLabel:      nextLabel,
		})
	}
	return activities
}

func taskActivityComment(log domain.ActivityLog, comments []domain.Comment) (int64, []domain.Attachment) {
	matches := assignTaskActivityComments([]domain.ActivityLog{log}, comments)
	matched := matches[log.ID]
	return matched.ID, matched.Attachments
}

func assignTaskActivityComments(logs []domain.ActivityLog, comments []domain.Comment) map[int64]domain.Comment {
	return assignActivityComments(logs, comments, "task")
}

func assignActivityComments(logs []domain.ActivityLog, comments []domain.Comment, targetType string) map[int64]domain.Comment {
	matches := make(map[int64]domain.Comment)
	commentsByID := make(map[int64]domain.Comment, len(comments))
	used := make(map[int64]bool, len(comments))
	for _, comment := range comments {
		commentsByID[comment.ID] = comment
	}

	legacyLogs := make([]domain.ActivityLog, 0)
	for _, log := range logs {
		if log.TargetType != targetType || log.Action != "commented" {
			continue
		}
		commentID, err := strconv.ParseInt(strings.TrimSpace(log.OldValue), 10, 64)
		if err == nil && commentID > 0 {
			if comment, found := commentsByID[commentID]; found && comment.TargetID == log.TargetID {
				matches[log.ID] = comment
				used[comment.ID] = true
				continue
			}
		}
		legacyLogs = append(legacyLogs, log)
	}
	sort.SliceStable(legacyLogs, func(left int, right int) bool {
		if legacyLogs[left].CreatedAt.Equal(legacyLogs[right].CreatedAt) {
			return legacyLogs[left].ID < legacyLogs[right].ID
		}
		return legacyLogs[left].CreatedAt.Before(legacyLogs[right].CreatedAt)
	})
	sortedComments := append([]domain.Comment(nil), comments...)
	sort.SliceStable(sortedComments, func(left int, right int) bool {
		if sortedComments[left].CreatedAt.Equal(sortedComments[right].CreatedAt) {
			return sortedComments[left].ID < sortedComments[right].ID
		}
		return sortedComments[left].CreatedAt.Before(sortedComments[right].CreatedAt)
	})
	for _, log := range legacyLogs {
		matchedIndex := -1
		var matchedDelta time.Duration
		for index, comment := range sortedComments {
			if used[comment.ID] || comment.TargetID != log.TargetID || comment.AuthorID != log.ActorID || strings.TrimSpace(comment.Content) != strings.TrimSpace(log.NewValue) {
				continue
			}
			delta := comment.CreatedAt.Sub(log.CreatedAt)
			if delta < 0 {
				delta = -delta
			}
			if delta > 10*time.Second || (matchedIndex >= 0 && delta >= matchedDelta) {
				continue
			}
			matchedIndex = index
			matchedDelta = delta
		}
		if matchedIndex >= 0 {
			comment := sortedComments[matchedIndex]
			matches[log.ID] = comment
			used[comment.ID] = true
		}
	}
	return matches
}

func taskActivityAttachment(log domain.ActivityLog, attachments []domain.Attachment) *domain.Attachment {
	if log.Action != "attached" {
		return nil
	}
	fileName := strings.TrimSpace(log.NewValue)
	if fileName == "" {
		return nil
	}

	var matched *domain.Attachment
	for _, attachment := range attachments {
		if attachment.FileName != fileName {
			continue
		}
		candidate := attachment
		if matched == nil || candidate.CreatedAt.After(matched.CreatedAt) {
			matched = &candidate
		}
	}
	return matched
}

func activityMemberName(id int64, users map[int64]domain.User) string {
	user := users[id]
	if user.DisplayName != "" {
		return user.DisplayName
	}
	if user.Username != "" {
		return user.Username
	}
	if id <= 0 {
		return "未知成员"
	}
	return fmt.Sprintf("成员 #%d", id)
}

func taskActivityValueLabel(action string, value string, users map[int64]domain.User) string {
	if action == "followers_changed" {
		var ids []int64
		if json.Unmarshal([]byte(value), &ids) == nil {
			names := []string{}
			for _, id := range ids {
				names = append(names, activityMemberName(id, users))
			}
			return strings.Join(names, "、")
		}
	}
	if action != "assignee_changed" {
		return value
	}
	userID, err := strconv.ParseInt(strings.TrimSpace(value), 10, 64)
	if strings.TrimSpace(value) == "" || (err == nil && userID == 0) {
		return "未分配"
	}
	if err != nil {
		return value
	}
	return activityMemberName(userID, users)
}

func (app *App) projectStats(w http.ResponseWriter, r *http.Request, projectID int64) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	if !app.store.CanViewProject(user, projectID) {
		writeError(w, http.StatusForbidden, "project membership required")
		return
	}
	if _, ok := app.store.ProjectByID(projectID); !ok {
		writeError(w, http.StatusNotFound, "project not found")
		return
	}
	stats, ok := app.readProjectStats(w, r, projectID, user.ID)
	if !ok {
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"stats": stats})
}

func (app *App) projectReport(w http.ResponseWriter, r *http.Request, projectID int64) {
	w.Header().Set("Cache-Control", "private, no-store")
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	if !app.store.CanViewProject(user, projectID) {
		writeError(w, http.StatusForbidden, "project membership required")
		return
	}
	if _, ok := app.store.ProjectByID(projectID); !ok {
		writeError(w, http.StatusNotFound, "project not found")
		return
	}
	configs, err := app.store.ListProjectFieldConfigurations(projectID, user)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	taskGroups, bugGroups, err := dashboardGroups(r.Context(), app.store, projectID, user, true, true)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	stats, ok := app.readProjectStats(w, r, projectID, user.ID)
	if !ok {
		return
	}
	report := buildProjectReport(stats, configs, taskGroups, bugGroups)
	writeJSON(w, http.StatusOK, map[string]any{"report": report})
}

func (app *App) taskResource(w http.ResponseWriter, r *http.Request) {
	parts, id, ok := parseResourcePath(w, r, "/api/v1/tasks/")
	if !ok {
		return
	}
	if len(parts) == 1 && r.Method == http.MethodGet {
		app.taskDetail(w, r, id)
		return
	}
	if len(parts) == 1 && r.Method == http.MethodPatch {
		app.taskUpdate(w, r, id)
		return
	}
	if len(parts) == 1 && r.Method == http.MethodDelete {
		app.taskDelete(w, r, id)
		return
	}
	if len(parts) == 3 && parts[1] == "comments" && (r.Method == http.MethodPatch || r.Method == http.MethodDelete) {
		user, ok := app.currentUser(w, r)
		if !ok {
			return
		}
		task, found := app.store.TaskByID(id)
		if !found {
			writeError(w, http.StatusNotFound, "task not found")
			return
		}
		if !app.store.CanViewProject(user, task.ProjectID) {
			writeError(w, http.StatusForbidden, "project membership required")
			return
		}
		commentID, err := strconv.ParseInt(parts[2], 10, 64)
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid comment")
			return
		}
		found = false
		for _, c := range app.store.ListComments("task", id) {
			if c.ID == commentID {
				found = true
				if c.AuthorID != user.ID && user.CompanyRole != "admin" {
					writeError(w, http.StatusForbidden, "无权修改此评论")
					return
				}
				break
			}
		}
		if !found {
			writeError(w, http.StatusNotFound, "comment not found")
			return
		}
		if r.Method == http.MethodDelete {
			if err := app.store.DeleteComment(commentID, user); err != nil {
				writeStoreError(w, err)
				return
			}
			writeJSON(w, http.StatusOK, map[string]any{"deleted": true})
			return
		}
		var input struct {
			Content string `json:"content"`
		}
		if decodeJSON(r, &input) != nil {
			writeError(w, http.StatusBadRequest, "invalid json")
			return
		}
		comment, err := app.store.UpdateComment(commentID, input.Content, user)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"comment": comment})
		return
	}
	if len(parts) == 2 && parts[1] == "title" && r.Method == http.MethodPatch {
		app.taskTitleUpdate(w, r, id)
		return
	}
	if len(parts) == 2 && parts[1] == "status" && r.Method == http.MethodPatch {
		app.taskStatus(w, r, id)
		return
	}
	if len(parts) == 2 && parts[1] == "assignee" && r.Method == http.MethodPatch {
		app.taskAssignee(w, r, id)
		return
	}
	if len(parts) == 2 && parts[1] == "fields" && r.Method == http.MethodPatch {
		app.taskFieldsUpdate(w, r, id)
		return
	}
	if len(parts) == 2 && parts[1] == "work-logs" && r.Method == http.MethodGet {
		app.taskWorkLogs(w, r, id)
		return
	}
	if len(parts) == 2 && parts[1] == "work-logs" && r.Method == http.MethodPost {
		app.taskWorkLogCreate(w, r, id)
		return
	}
	if len(parts) == 2 && parts[1] == "comments" && r.Method == http.MethodPost {
		app.taskCommentCreate(w, r, id)
		return
	}
	if len(parts) == 2 && parts[1] == "attachments" && r.Method == http.MethodPost {
		app.taskAttachmentCreate(w, r, id)
		return
	}
	// Flow action endpoints (per spec)
	if len(parts) == 2 && parts[1] == "assign" && r.Method == http.MethodPost {
		app.taskFlowAssign(w, r, id)
		return
	}
	if len(parts) == 2 && parts[1] == "start" && r.Method == http.MethodPost {
		app.taskFlowStart(w, r, id)
		return
	}
	if len(parts) == 2 && parts[1] == "block" && r.Method == http.MethodPost {
		app.taskFlowBlock(w, r, id)
		return
	}
	if len(parts) == 2 && parts[1] == "unblock" && r.Method == http.MethodPost {
		app.taskFlowUnblock(w, r, id)
		return
	}
	if len(parts) == 2 && parts[1] == "submit-review" && r.Method == http.MethodPost {
		app.taskFlowSubmitReview(w, r, id)
		return
	}
	if len(parts) == 2 && parts[1] == "complete" && r.Method == http.MethodPost {
		app.taskFlowComplete(w, r, id)
		return
	}
	if len(parts) == 2 && parts[1] == "close" && r.Method == http.MethodPost {
		app.taskFlowClose(w, r, id)
		return
	}
	if len(parts) == 2 && parts[1] == "cancel" && r.Method == http.MethodPost {
		app.taskFlowCancel(w, r, id)
		return
	}
	writeError(w, http.StatusNotFound, "not found")
}

func (app *App) workItemActivityLogs(projectID int64, targetType string, targetID int64) []domain.ActivityLog {
	all := app.store.ListActivityLogs(projectID)
	out := make([]domain.ActivityLog, 0)
	for _, entry := range all {
		if entry.TargetType == targetType && entry.TargetID == targetID {
			out = append(out, entry)
		}
	}
	sort.SliceStable(out, func(i, j int) bool {
		if !out[i].CreatedAt.Equal(out[j].CreatedAt) {
			return out[i].CreatedAt.Before(out[j].CreatedAt)
		}
		return out[i].ID < out[j].ID
	})
	return out
}

func (app *App) taskDetail(w http.ResponseWriter, r *http.Request, taskID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	task, found := app.store.TaskByID(taskID)
	if !found {
		writeError(w, http.StatusNotFound, "task not found")
		return
	}
	if !app.store.CanViewProject(user, task.ProjectID) {
		writeError(w, http.StatusForbidden, "project membership required")
		return
	}
	subtasks, bugs, cases, loaded := app.readTaskRelations(w, r, task)
	if !loaded {
		return
	}
	comments := app.store.ListComments("task", taskID)
	task.CommentCount = len(comments)
	attachments := app.store.ListAttachments("task", taskID)
	activityLogs := app.workItemActivityLogs(task.ProjectID, "task", taskID)
	peopleIDs := []int64{task.CreatedBy, task.AssigneeID}
	for _, entry := range activityLogs {
		peopleIDs = append(peopleIDs, entry.ActorID)
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"task":               task,
		"users":              app.workItemPeople(r.Context(), comments, attachments, peopleIDs...),
		"subtasks":           subtasks,
		"related_test_cases": visibleCases(cases, user.ID),
		"related_bugs":       bugs,
		"comments":           comments,
		"activity_logs":      activityLogs,
		"work_logs":          app.store.ListTaskWorkLogs(taskID),
		"attachments":        attachments,
	})
}

func directSubtasks(tasks []domain.Task, parentTaskID int64) []domain.Task {
	subtasks := make([]domain.Task, 0)
	for _, task := range tasks {
		if task.ParentTaskID == parentTaskID {
			subtasks = append(subtasks, task)
		}
	}
	return subtasks
}

func (app *App) taskUpdate(w http.ResponseWriter, r *http.Request, taskID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	// A partial edit may omit the assignee. Only an explicit zero or null clears it.
	var patch struct {
		store.UpdateTaskInput
		Assignee json.RawMessage `json:"assignee_id"`
	}
	if err := decodeJSON(r, &patch); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	input := patch.UpdateTaskInput
	input.KeepAssignee = patch.Assignee == nil
	if !input.KeepAssignee && json.Unmarshal(patch.Assignee, &input.AssigneeID) != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	task, err := app.store.UpdateTask(taskID, input, user)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"task": task})
}

func (app *App) taskFieldsUpdate(w http.ResponseWriter, r *http.Request, taskID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	var input store.UpdateTaskFieldsInput
	if err := decodeJSON(r, &input); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	task, err := app.store.UpdateTaskFields(taskID, input, user)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"task": task})
}

func (app *App) taskTitleUpdate(w http.ResponseWriter, r *http.Request, taskID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	var input struct {
		Title string `json:"title"`
	}
	if err := decodeJSON(r, &input); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	task, err := app.store.UpdateTaskTitle(taskID, input.Title, user)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"task": task})
}

func (app *App) taskDelete(w http.ResponseWriter, r *http.Request, taskID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	task, err := app.store.DeleteTask(taskID, user)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"task": task})
}

func (app *App) taskStatus(w http.ResponseWriter, r *http.Request, taskID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	var input struct {
		Status string `json:"status"`
	}
	if err := decodeJSON(r, &input); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	task, err := app.store.UpdateTaskStatus(taskID, input.Status, user)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"task": task})
}

func (app *App) taskAssignee(w http.ResponseWriter, r *http.Request, taskID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	var input struct {
		AssigneeID int64 `json:"assignee_id"`
	}
	if err := decodeJSON(r, &input); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	task, err := app.store.UpdateTaskAssignee(taskID, input.AssigneeID, user)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"task": task})
}

func (app *App) taskWorkLogs(w http.ResponseWriter, r *http.Request, taskID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	task, found := app.store.TaskByID(taskID)
	if !found {
		writeError(w, http.StatusNotFound, "task not found")
		return
	}
	if !app.store.CanViewProject(user, task.ProjectID) {
		writeError(w, http.StatusForbidden, "project membership required")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"work_logs": app.store.ListTaskWorkLogs(taskID)})
}

func (app *App) taskWorkLogCreate(w http.ResponseWriter, r *http.Request, taskID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	task, found := app.store.TaskByID(taskID)
	if !found {
		writeError(w, http.StatusNotFound, "task not found")
		return
	}
	if !app.store.CanViewProject(user, task.ProjectID) {
		writeError(w, http.StatusForbidden, "project membership required")
		return
	}
	var input store.CreateTaskWorkLogInput
	if err := decodeJSON(r, &input); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	input.TaskID = taskID
	log, err := app.store.CreateTaskWorkLog(input, user)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"work_log": log})
}

func (app *App) taskCommentCreate(w http.ResponseWriter, r *http.Request, taskID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	task, found := app.store.TaskByID(taskID)
	if !found {
		writeError(w, http.StatusNotFound, "task not found")
		return
	}
	app.commentCreate(w, r, user, task.ProjectID, "task", taskID)
}

func (app *App) taskAttachmentCreate(w http.ResponseWriter, r *http.Request, taskID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	task, found := app.store.TaskByID(taskID)
	if !found {
		writeError(w, http.StatusNotFound, "task not found")
		return
	}
	app.attachmentCreate(w, r, user, task.ProjectID, "task", taskID)
}

// ── Task Flow Action Handlers ─────────────────────────────────────────────

func (app *App) taskFlowAssign(w http.ResponseWriter, r *http.Request, taskID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	var input struct {
		AssigneeID int64  `json:"assignee_id"`
		Comment    string `json:"comment"`
	}
	if err := decodeJSON(r, &input); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	task, err := app.store.UpdateTaskAssignee(taskID, input.AssigneeID, user)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"task": task, "comment": input.Comment})
}

func (app *App) taskFlowStart(w http.ResponseWriter, r *http.Request, taskID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	var input struct {
		Comment string `json:"comment"`
	}
	_ = decodeJSON(r, &input)
	task, err := app.store.UpdateTaskStatus(taskID, domain.TaskStatusInProgress, user)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"task": task})
}

func (app *App) taskFlowBlock(w http.ResponseWriter, r *http.Request, taskID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	var input struct {
		BlockReason string `json:"block_reason"`
	}
	if err := decodeJSON(r, &input); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	if strings.TrimSpace(input.BlockReason) == "" {
		writeError(w, http.StatusBadRequest, "block_reason is required")
		return
	}
	task, err := app.store.UpdateTaskStatus(taskID, domain.TaskStatusDeferred, user)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"task": task})
}

func (app *App) taskFlowUnblock(w http.ResponseWriter, r *http.Request, taskID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	var input struct {
		Comment string `json:"comment"`
	}
	_ = decodeJSON(r, &input)
	task, err := app.store.UpdateTaskStatus(taskID, domain.TaskStatusInProgress, user)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"task": task})
}

func (app *App) taskFlowSubmitReview(w http.ResponseWriter, r *http.Request, taskID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	var input struct {
		Comment string `json:"comment"`
	}
	_ = decodeJSON(r, &input)
	task, err := app.store.UpdateTaskStatus(taskID, domain.TaskStatusFixed, user)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"task": task})
}

func (app *App) taskFlowComplete(w http.ResponseWriter, r *http.Request, taskID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	var input struct {
		Comment string `json:"comment"`
	}
	_ = decodeJSON(r, &input)
	task, err := app.store.UpdateTaskStatus(taskID, domain.TaskStatusDone, user)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"task": task})
}

func (app *App) taskFlowClose(w http.ResponseWriter, r *http.Request, taskID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	var input struct {
		CloseReason string `json:"close_reason"`
	}
	if err := decodeJSON(r, &input); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	if strings.TrimSpace(input.CloseReason) == "" {
		writeError(w, http.StatusBadRequest, "close_reason is required")
		return
	}
	task, err := app.store.UpdateTaskStatus(taskID, domain.TaskStatusDone, user)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"task": task})
}

func (app *App) taskFlowCancel(w http.ResponseWriter, r *http.Request, taskID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	var input struct {
		CancelReason string `json:"cancel_reason"`
	}
	if err := decodeJSON(r, &input); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	if strings.TrimSpace(input.CancelReason) == "" {
		writeError(w, http.StatusBadRequest, "cancel_reason is required")
		return
	}
	task, err := app.store.UpdateTaskStatus(taskID, domain.TaskStatusRejected, user)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"task": task})
}

// ── Bug Resource ──────────────────────────────────────────────────────────

func (app *App) bugResource(w http.ResponseWriter, r *http.Request) {
	parts, id, ok := parseResourcePath(w, r, "/api/v1/bugs/")
	if !ok {
		return
	}
	if len(parts) == 1 && r.Method == http.MethodGet {
		app.bugDetail(w, r, id)
		return
	}
	if len(parts) == 1 && r.Method == http.MethodPatch {
		app.bugUpdate(w, r, id)
		return
	}
	if len(parts) == 1 && r.Method == http.MethodDelete {
		app.bugDelete(w, r, id)
		return
	}
	if len(parts) == 2 && parts[1] == "status" && r.Method == http.MethodPatch {
		app.bugStatus(w, r, id)
		return
	}
	if len(parts) == 2 && parts[1] == "assignee" && r.Method == http.MethodPatch {
		app.bugAssignee(w, r, id)
		return
	}
	if len(parts) == 3 && parts[1] == "comments" && (r.Method == http.MethodPatch || r.Method == http.MethodDelete) {
		user, ok := app.currentUser(w, r)
		if !ok {
			return
		}
		bug, found := app.store.BugByID(id)
		if !found {
			writeError(w, http.StatusNotFound, "bug not found")
			return
		}
		if !app.store.CanViewProject(user, bug.ProjectID) {
			writeError(w, http.StatusForbidden, "project membership required")
			return
		}
		commentID, err := strconv.ParseInt(parts[2], 10, 64)
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid comment")
			return
		}
		found = false
		for _, c := range app.store.ListComments("bug", id) {
			if c.ID == commentID {
				found = true
				if c.AuthorID != user.ID && user.CompanyRole != "admin" {
					writeError(w, http.StatusForbidden, "无权修改此评论")
					return
				}
				break
			}
		}
		if !found {
			writeError(w, http.StatusNotFound, "comment not found")
			return
		}
		if r.Method == http.MethodDelete {
			if err := app.store.DeleteComment(commentID, user); err != nil {
				writeStoreError(w, err)
				return
			}
			writeJSON(w, http.StatusOK, map[string]any{"deleted": true})
			return
		}
		var input struct {
			Content string `json:"content"`
		}
		if decodeJSON(r, &input) != nil {
			writeError(w, http.StatusBadRequest, "invalid json")
			return
		}
		comment, err := app.store.UpdateComment(commentID, input.Content, user)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"comment": comment})
		return
	}
	if len(parts) == 2 && parts[1] == "comments" && r.Method == http.MethodPost {
		app.bugCommentCreate(w, r, id)
		return
	}
	if len(parts) == 2 && parts[1] == "attachments" && r.Method == http.MethodPost {
		app.bugAttachmentCreate(w, r, id)
		return
	}
	if len(parts) == 3 && parts[1] == "ai" && parts[2] == "reproduce-steps" && r.Method == http.MethodPost {
		app.bugAISuggestReproduceSteps(w, r, id)
		return
	}
	// Flow action endpoints (per spec)
	if len(parts) == 2 && parts[1] == "assign" && r.Method == http.MethodPost {
		app.bugFlowAssign(w, r, id)
		return
	}
	if len(parts) == 2 && parts[1] == "start" && r.Method == http.MethodPost {
		app.bugFlowStart(w, r, id)
		return
	}
	if len(parts) == 2 && parts[1] == "fix" && r.Method == http.MethodPost {
		app.bugFlowFix(w, r, id)
		return
	}
	if len(parts) == 2 && parts[1] == "submit-test" && r.Method == http.MethodPost {
		app.bugFlowSubmitTest(w, r, id)
		return
	}
	if len(parts) == 2 && parts[1] == "verify" && r.Method == http.MethodPost {
		app.bugFlowVerify(w, r, id)
		return
	}
	if len(parts) == 2 && parts[1] == "close" && r.Method == http.MethodPost {
		app.bugFlowClose(w, r, id)
		return
	}
	if len(parts) == 2 && parts[1] == "reject" && r.Method == http.MethodPost {
		app.bugFlowReject(w, r, id)
		return
	}
	if len(parts) == 2 && parts[1] == "defer" && r.Method == http.MethodPost {
		app.bugFlowDefer(w, r, id)
		return
	}
	if len(parts) == 2 && parts[1] == "reopen" && r.Method == http.MethodPost {
		app.bugFlowReopen(w, r, id)
		return
	}
	writeError(w, http.StatusNotFound, "not found")
}

func (app *App) bugDetail(w http.ResponseWriter, r *http.Request, bugID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	bug, found := app.store.BugByID(bugID)
	if !found {
		writeError(w, http.StatusNotFound, "bug not found")
		return
	}
	if !app.store.CanViewProject(user, bug.ProjectID) {
		writeError(w, http.StatusForbidden, "project membership required")
		return
	}
	comments := app.store.ListComments("bug", bugID)
	bug.CommentCount = len(comments)
	attachments := app.store.ListAttachments("bug", bugID)
	activityLogs := app.workItemActivityLogs(bug.ProjectID, "bug", bugID)
	peopleIDs := []int64{bug.CreatedBy, bug.AssigneeID}
	for _, entry := range activityLogs {
		peopleIDs = append(peopleIDs, entry.ActorID)
	}
	users := app.workItemPeople(r.Context(), comments, attachments, peopleIDs...)
	people := map[string]*bugDetailPerson{"assignee": nil, "creator": nil}
	for _, person := range users {
		if person.ID == bug.AssigneeID {
			people["assignee"] = person
		}
		if person.ID == bug.CreatedBy {
			people["creator"] = person
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"bug":               bug,
		"people":            people,
		"users":             users,
		"related_task":      app.relatedTaskForID(bug.RelatedTaskID, bug.ProjectID),
		"related_test_case": app.relatedTestCaseForID(bug.RelatedTestCaseID, bug.ProjectID, user.ID),
		"comments":          comments,
		"activity_logs":     activityLogs,
		"attachments":       attachments,
	})
}

func (app *App) bugUpdate(w http.ResponseWriter, r *http.Request, bugID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	current, found := app.store.BugByID(bugID)
	var raw map[string]json.RawMessage
	if err := decodeJSON(r, &raw); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	encoded, err := json.Marshal(raw)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	var input store.UpdateBugInput
	decoder := json.NewDecoder(bytes.NewReader(encoded))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&input); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	if found {
		mergeBugUpdateInput(&input, raw, current)
	}
	if found && input.ProjectID != nil && *input.ProjectID != current.ProjectID {
		writeError(w, http.StatusConflict, "moving a bug between projects requires related-data migration")
		return
	}
	if !validBugFixedFields(input.Type, input.Platforms) {
		if !found {
			writeStoreError(w, store.ErrNotFound)
			return
		}
		configs, err := app.store.ListProjectFieldConfigurations(current.ProjectID, user)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		if !configuredBugFixedFieldsValid(configs, input.Type, input.Platforms, current) {
			writeStoreError(w, errInvalidBugFixedFields)
			return
		}
	}
	// The store validates changed dates against the current record, after permissions.
	bug, err := app.store.UpdateBug(bugID, input, user)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"bug": bug})
}

func mergeBugUpdateInput(input *store.UpdateBugInput, raw map[string]json.RawMessage, current domain.Bug) {
	if _, ok := raw["module_id"]; !ok {
		input.ModuleID = current.ModuleID
	}
	if _, ok := raw["found_version_id"]; !ok {
		input.FoundVersionID = current.FoundVersionID
	}
	if _, ok := raw["fixed_version_id"]; !ok {
		input.FixedVersionID = current.FixedVersionID
	}
	if _, ok := raw["related_task_id"]; !ok {
		input.RelatedTaskID = current.RelatedTaskID
	}
	if _, ok := raw["related_test_case_id"]; !ok {
		input.RelatedTestCaseID = current.RelatedTestCaseID
	}
	if _, ok := raw["related_test_run_result_id"]; !ok {
		input.RelatedTestRunResultID = current.RelatedTestRunResultID
	}
	if _, ok := raw["title"]; !ok {
		input.Title = current.Title
	}
	if _, ok := raw["description"]; !ok {
		input.Description = current.Description
	}
	if _, ok := raw["type"]; !ok {
		input.Type = current.Type
	}
	if _, ok := raw["is_reproducible"]; !ok {
		input.IsReproducible = current.IsReproducible
	}
	if _, ok := raw["platforms"]; !ok {
		input.Platforms = append([]string{}, current.Platforms...)
	}
	if _, ok := raw["severity"]; !ok {
		input.Severity = current.Severity
	}
	if _, ok := raw["priority"]; !ok {
		input.Priority = current.Priority
	}
	if _, ok := raw["assignee_id"]; !ok {
		input.KeepAssignee = true
		input.AssigneeID = current.AssigneeID
	}
	if _, ok := raw["reproduce_steps"]; !ok {
		input.ReproduceSteps = current.ReproduceSteps
	}
	if _, ok := raw["expected_result"]; !ok {
		input.ExpectedResult = current.ExpectedResult
	}
	if _, ok := raw["actual_result"]; !ok {
		input.ActualResult = current.ActualResult
	}
	if _, ok := raw["environment"]; !ok {
		input.Environment = current.Environment
	}
	if _, ok := raw["fix_note"]; !ok {
		input.FixNote = current.FixNote
	}
}

func normalizeBugDateRange(startDate string, dueDate string) (string, string, error) {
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

func (app *App) bugDelete(w http.ResponseWriter, r *http.Request, bugID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	bug, err := app.store.DeleteBug(bugID, user)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"bug": bug})
}

func validBugFixedFields(bugType string, platforms []string) bool {
	switch strings.TrimSpace(bugType) {
	case "", "功能", "界面", "性能", "安全", "兼容", "协议", "弱网", "接口", "SDK":
	default:
		return false
	}
	for _, platform := range platforms {
		switch strings.TrimSpace(platform) {
		case "iOS", "Android", "PC":
		default:
			return false
		}
	}
	return true
}

func (app *App) bugStatus(w http.ResponseWriter, r *http.Request, bugID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	var input struct {
		Status     string `json:"status"`
		AssigneeID *int64 `json:"assignee_id"`
	}
	if err := decodeJSON(r, &input); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	bug, err := app.store.UpdateBugStatusAndAssignee(bugID, input.Status, input.AssigneeID, user)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"bug": bug})
}

func (app *App) bugAssignee(w http.ResponseWriter, r *http.Request, bugID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	var input struct {
		AssigneeID int64 `json:"assignee_id"`
	}
	if err := decodeJSON(r, &input); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	bug, err := app.store.UpdateBugAssignee(bugID, input.AssigneeID, user)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"bug": bug})
}

func (app *App) bugCommentCreate(w http.ResponseWriter, r *http.Request, bugID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	bug, found := app.store.BugByID(bugID)
	if !found {
		writeError(w, http.StatusNotFound, "bug not found")
		return
	}
	app.commentCreate(w, r, user, bug.ProjectID, "bug", bugID)
}

func (app *App) bugAttachmentCreate(w http.ResponseWriter, r *http.Request, bugID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	bug, found := app.store.BugByID(bugID)
	if !found {
		writeError(w, http.StatusNotFound, "bug not found")
		return
	}
	app.attachmentCreate(w, r, user, bug.ProjectID, "bug", bugID)
}

func (app *App) bugAISuggestReproduceSteps(w http.ResponseWriter, r *http.Request, bugID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	bug, found := app.store.BugByID(bugID)
	if !found {
		writeError(w, http.StatusNotFound, "bug not found")
		return
	}
	if !app.store.CanCreateBug(user, bug.ProjectID) && user.ID != bug.CreatedBy && user.ID != bug.AssigneeID {
		writeError(w, http.StatusForbidden, "project bug permission required")
		return
	}
	project, found := app.store.ProjectByID(bug.ProjectID)
	if !found {
		writeError(w, http.StatusNotFound, "project not found")
		return
	}
	payload := app.buildAIBugReproduceStepsPayload(project, bug)
	suggestion, err := app.callAIBugReproduceSteps(payload)
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]any{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"source":     suggestion.Source,
		"suggestion": suggestion,
	})
}

// ── Bug Flow Action Handlers ──────────────────────────────────────────────

func (app *App) bugFlowAssign(w http.ResponseWriter, r *http.Request, bugID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	var input struct {
		AssigneeID int64  `json:"assignee_id"`
		Comment    string `json:"comment"`
	}
	if err := decodeJSON(r, &input); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	bug, err := app.store.UpdateBugAssignee(bugID, input.AssigneeID, user)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"bug": bug})
}

func (app *App) bugFlowStart(w http.ResponseWriter, r *http.Request, bugID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	var input struct {
		Comment string `json:"comment"`
	}
	_ = decodeJSON(r, &input)
	bug, err := app.store.UpdateBugStatus(bugID, domain.BugStatusInProgress, user)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"bug": bug})
}

func (app *App) bugFlowFix(w http.ResponseWriter, r *http.Request, bugID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	var input struct {
		FixNote        string `json:"fix_note"`
		FixedVersionID int64  `json:"fixed_version_id"`
	}
	if err := decodeJSON(r, &input); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	if strings.TrimSpace(input.FixNote) == "" {
		writeError(w, http.StatusBadRequest, "fix_note is required")
		return
	}
	bug, err := app.store.UpdateBugStatus(bugID, domain.BugStatusFixed, user)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"bug": bug})
}

func (app *App) bugFlowSubmitTest(w http.ResponseWriter, r *http.Request, bugID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	var input struct {
		Comment string `json:"comment"`
	}
	_ = decodeJSON(r, &input)
	bug, err := app.store.UpdateBugStatus(bugID, domain.BugStatusReadyForTest, user)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"bug": bug})
}

func (app *App) bugFlowVerify(w http.ResponseWriter, r *http.Request, bugID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	var input struct {
		VerifyNote string `json:"verify_note"`
		Passed     bool   `json:"passed"`
	}
	if err := decodeJSON(r, &input); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	nextStatus := domain.BugStatusReopened
	if input.Passed {
		nextStatus = domain.BugStatusVerified
	}
	bug, err := app.store.UpdateBugStatus(bugID, nextStatus, user)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"bug": bug})
}

func (app *App) bugFlowClose(w http.ResponseWriter, r *http.Request, bugID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	var input struct {
		CloseReason string `json:"close_reason"`
	}
	_ = decodeJSON(r, &input)
	bug, err := app.store.UpdateBugStatus(bugID, domain.BugStatusClosed, user)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"bug": bug})
}

func (app *App) bugFlowReject(w http.ResponseWriter, r *http.Request, bugID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	var input struct {
		RejectReason string `json:"reject_reason"`
	}
	if err := decodeJSON(r, &input); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	if strings.TrimSpace(input.RejectReason) == "" {
		writeError(w, http.StatusBadRequest, "reject_reason is required")
		return
	}
	bug, err := app.store.UpdateBugStatus(bugID, domain.BugStatusRejected, user)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"bug": bug})
}

func (app *App) bugFlowDefer(w http.ResponseWriter, r *http.Request, bugID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	var input struct {
		DeferReason string `json:"defer_reason"`
	}
	if err := decodeJSON(r, &input); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	if strings.TrimSpace(input.DeferReason) == "" {
		writeError(w, http.StatusBadRequest, "defer_reason is required")
		return
	}
	bug, err := app.store.UpdateBugStatus(bugID, domain.BugStatusDeferred, user)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"bug": bug})
}

func (app *App) bugFlowReopen(w http.ResponseWriter, r *http.Request, bugID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	var input struct {
		ReopenReason string `json:"reopen_reason"`
	}
	if err := decodeJSON(r, &input); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	if strings.TrimSpace(input.ReopenReason) == "" {
		writeError(w, http.StatusBadRequest, "reopen_reason is required")
		return
	}
	bug, err := app.store.UpdateBugStatus(bugID, domain.BugStatusReopened, user)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"bug": bug})
}

// ── Test Case Resource ────────────────────────────────────────────────────

func (app *App) testCaseResource(w http.ResponseWriter, r *http.Request) {
	parts, id, ok := parseResourcePath(w, r, "/api/v1/test-cases/")
	if !ok {
		return
	}
	if len(parts) == 1 && r.Method == http.MethodGet {
		app.testCaseDetail(w, r, id)
		return
	}
	if len(parts) == 1 && r.Method == http.MethodPatch {
		app.testCaseUpdate(w, r, id)
		return
	}
	if len(parts) == 1 && r.Method == http.MethodDelete {
		app.testCaseDelete(w, r, id)
		return
	}
	if len(parts) == 2 && parts[1] == "review" && r.Method == http.MethodPost {
		app.testCaseReview(w, r, id)
		return
	}
	if len(parts) == 2 && parts[1] == "assign" && r.Method == http.MethodPost {
		app.testCaseAssign(w, r, id)
		return
	}
	if len(parts) == 2 && parts[1] == "complete" && r.Method == http.MethodPost {
		app.testCaseExecutionComplete(w, r, id)
		return
	}
	if len(parts) == 2 && parts[1] == "steps" && r.Method == http.MethodPatch {
		app.testCaseStepsUpdate(w, r, id)
		return
	}
	if len(parts) == 2 && parts[1] == "comments" && r.Method == http.MethodPost {
		app.testCaseCommentCreate(w, r, id)
		return
	}
	if len(parts) == 2 && parts[1] == "attachments" && r.Method == http.MethodPost {
		app.testCaseAttachmentCreate(w, r, id)
		return
	}
	// Flow action endpoints (per spec)
	if len(parts) == 2 && parts[1] == "submit-review" && r.Method == http.MethodPost {
		app.testCaseSubmitReview(w, r, id)
		return
	}
	if len(parts) == 2 && parts[1] == "add-to-library" && r.Method == http.MethodPost {
		app.testCaseAddToLibrary(w, r, id)
		return
	}
	if len(parts) == 2 && parts[1] == "deprecate" && r.Method == http.MethodPost {
		app.testCaseDeprecate(w, r, id)
		return
	}
	writeError(w, http.StatusNotFound, "not found")
}

func (app *App) testCaseDetail(w http.ResponseWriter, r *http.Request, testCaseID int64) {
	w.Header().Set("Cache-Control", "private, no-store")
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	testCase, found := app.store.TestCaseByID(testCaseID)
	if !found || !testCase.VisibleTo(user.ID) {
		writeError(w, http.StatusNotFound, "test case not found")
		return
	}
	if !app.store.CanViewProject(user, testCase.ProjectID) {
		writeError(w, http.StatusForbidden, "project membership required")
		return
	}
	bugs, loaded := app.readBugs(w, r, testCase.ProjectID)
	if !loaded {
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"test_case":    testCase,
		"source_task":  app.relatedTaskForID(testCase.SourceTaskID, testCase.ProjectID),
		"related_bugs": relatedBugsForTestCase(testCase, bugs),
		"steps":        app.store.ListTestCaseSteps(testCaseID),
		"comments":     app.store.ListComments("test_case", testCaseID),
		"attachments":  app.store.ListAttachments("test_case", testCaseID),
	})
}

func (app *App) testCaseUpdate(w http.ResponseWriter, r *http.Request, testCaseID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	var input store.UpdateTestCaseInput
	if err := decodeJSON(r, &input); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	testCase, err := app.store.UpdateTestCase(testCaseID, input, user)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"test_case": testCase})
}

func (app *App) testCaseDelete(w http.ResponseWriter, r *http.Request, testCaseID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	testCase, err := app.store.DeprecateTestCase(testCaseID, user)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"test_case": testCase})
}

func (app *App) testCaseStepsUpdate(w http.ResponseWriter, r *http.Request, testCaseID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	var input store.UpdateTestCaseStepsInput
	if err := decodeJSON(r, &input); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	steps, err := app.store.UpdateTestCaseSteps(testCaseID, input, user)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"steps": steps})
}

func (app *App) testCaseReview(w http.ResponseWriter, r *http.Request, testCaseID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	var input struct {
		Status string `json:"status"`
	}
	if err := decodeJSON(r, &input); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	testCase, err := app.store.ReviewTestCase(testCaseID, input.Status, user)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"test_case": testCase})
}

func (app *App) testCaseAssign(w http.ResponseWriter, r *http.Request, testCaseID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	var input struct {
		AssigneeID int64 `json:"assignee_id"`
	}
	if err := decodeJSON(r, &input); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	testCase, err := app.store.AssignTestCase(testCaseID, input.AssigneeID, user)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"test_case": testCase, "steps": app.store.ListTestCaseSteps(testCase.ID)})
}

func (app *App) testCaseExecutionComplete(w http.ResponseWriter, r *http.Request, testCaseID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	var input struct {
		Result       string `json:"result"`
		ActualResult string `json:"actual_result"`
	}
	if err := decodeJSON(r, &input); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	item, err := app.store.CompleteTestCaseExecution(testCaseID, input.Result, input.ActualResult, user)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"test_case": item})
}

func (app *App) testCaseCommentCreate(w http.ResponseWriter, r *http.Request, testCaseID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	testCase, found := app.store.TestCaseByID(testCaseID)
	if !found || !testCase.VisibleTo(user.ID) {
		writeError(w, http.StatusNotFound, "test case not found")
		return
	}
	app.commentCreate(w, r, user, testCase.ProjectID, "test_case", testCaseID)
}

func (app *App) testCaseAttachmentCreate(w http.ResponseWriter, r *http.Request, testCaseID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	testCase, found := app.store.TestCaseByID(testCaseID)
	if !found || !testCase.VisibleTo(user.ID) {
		writeError(w, http.StatusNotFound, "test case not found")
		return
	}
	app.attachmentCreate(w, r, user, testCase.ProjectID, "test_case", testCaseID)
}

// ── Test Case Flow Action Handlers ────────────────────────────────────────

func (app *App) testCaseSubmitReview(w http.ResponseWriter, r *http.Request, testCaseID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	if item, found := app.store.TestCaseByID(testCaseID); !found || !item.VisibleTo(user.ID) {
		writeError(w, http.StatusNotFound, "test case not found")
		return
	}
	// Validate case has steps before allowing review submission
	steps := app.store.ListTestCaseSteps(testCaseID)
	if len(steps) == 0 {
		writeError(w, http.StatusBadRequest, "test case must have at least one step before submitting for review")
		return
	}
	testCase, err := app.store.ReviewTestCase(testCaseID, domain.TestCaseStatusPendingReview, user)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"test_case": testCase})
}

func (app *App) testCaseAddToLibrary(w http.ResponseWriter, r *http.Request, testCaseID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	testCase, err := app.store.ReviewTestCase(testCaseID, domain.TestCaseStatusInLibrary, user)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"test_case": testCase})
}

func (app *App) testCaseDeprecate(w http.ResponseWriter, r *http.Request, testCaseID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	testCase, err := app.store.DeprecateTestCase(testCaseID, user)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"test_case": testCase})
}

// ── Comment ───────────────────────────────────────────────────────────────

const maxMultipartUploadSize = 16 << 20
const maxCommentMultipartUploadSize = 100 << 20
const maxMultipartMemory = 32 << 20

type stagedAttachment struct {
	Input   store.CreateCommentAttachmentInput
	cleanup func()
}

func (app *App) commentCreate(w http.ResponseWriter, r *http.Request, user domain.User, projectID int64, targetType string, targetID int64) {
	if !app.store.CanViewProject(user, projectID) {
		writeError(w, http.StatusForbidden, "project membership required")
		return
	}
	var input store.CreateCommentInput
	var staged []stagedAttachment
	mediaType, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if mediaType == "multipart/form-data" {
		var ok bool
		input, staged, ok = app.multipartCommentRequest(w, r, projectID, targetType, targetID)
		if !ok {
			return
		}
	} else {
		if err := decodeJSON(r, &input); err != nil {
			writeError(w, http.StatusBadRequest, "invalid json")
			return
		}
	}
	input.ProjectID = projectID
	input.TargetType = targetType
	input.TargetID = targetID
	comment, err := app.store.CreateComment(input, user)
	if err != nil {
		cleanupStagedAttachments(staged)
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"comment": comment})
}

func (app *App) multipartCommentRequest(w http.ResponseWriter, r *http.Request, projectID int64, targetType string, targetID int64) (store.CreateCommentInput, []stagedAttachment, bool) {
	r.Body = http.MaxBytesReader(w, r.Body, maxCommentMultipartUploadSize)
	defer func() {
		if r.MultipartForm != nil {
			_ = r.MultipartForm.RemoveAll()
		}
	}()
	if err := r.ParseMultipartForm(maxMultipartMemory); err != nil {
		var maxBytesErr *http.MaxBytesError
		if errors.As(err, &maxBytesErr) {
			writeError(w, http.StatusRequestEntityTooLarge, "附件过大，单次上传需小于 100 MB")
			return store.CreateCommentInput{}, nil, false
		}
		writeError(w, http.StatusBadRequest, "invalid multipart form")
		return store.CreateCommentInput{}, nil, false
	}

	input := store.CreateCommentInput{
		ProjectID:  projectID,
		TargetType: targetType,
		TargetID:   targetID,
		Content:    r.FormValue("content"),
	}
	staged := make([]stagedAttachment, 0, len(r.MultipartForm.File["attachments"]))
	for _, header := range r.MultipartForm.File["attachments"] {
		attachment, status, message := app.stageAttachment(header, projectID, targetID)
		if status != 0 {
			cleanupStagedAttachments(staged)
			writeError(w, status, message)
			return store.CreateCommentInput{}, nil, false
		}
		staged = append(staged, attachment)
		input.Attachments = append(input.Attachments, attachment.Input)
	}
	return input, staged, true
}

func cleanupStagedAttachments(staged []stagedAttachment) {
	for _, attachment := range staged {
		attachment.cleanup()
	}
}

func (app *App) stageAttachment(header *multipart.FileHeader, projectID int64, targetID int64) (stagedAttachment, int, string) {
	fileName := filepath.Base(strings.ReplaceAll(strings.TrimSpace(header.Filename), "\\", "/"))
	if fileName == "" || fileName == "." {
		return stagedAttachment{}, http.StatusBadRequest, "file name is required"
	}
	if header.Size <= 0 {
		return stagedAttachment{}, http.StatusBadRequest, "file is empty"
	}
	file, err := header.Open()
	if err != nil {
		return stagedAttachment{}, http.StatusInternalServerError, "could not read file"
	}
	fileData, err := io.ReadAll(file)
	closeErr := file.Close()
	if err != nil || closeErr != nil {
		return stagedAttachment{}, http.StatusInternalServerError, "could not read file"
	}
	return app.stageAttachmentBytes(fileName, fileData, projectID, targetID)
}

func (app *App) stageAttachmentBytes(fileName string, fileData []byte, projectID, targetID int64) (stagedAttachment, int, string) {
	if len(fileData) == 0 {
		return stagedAttachment{}, http.StatusBadRequest, "file is empty"
	}

	storageKey := fmt.Sprintf("%d-%d-%s", projectID, targetID, rand.Text())
	contentType := http.DetectContentType(fileData)
	var cleanup func()
	if app.minio != nil {
		if err := app.minio.PutObject(storageKey, fileData, contentType); err == nil {
			cleanup = func() { _ = app.minio.DeleteObject(storageKey) }
		} else {
			log.Printf("MinIO upload failed for %s: %v, falling back to local", storageKey, err)
			_ = app.minio.DeleteObject(storageKey)
		}
	}
	if cleanup == nil {
		uploadDir := uploadDirectory()
		if err := os.MkdirAll(uploadDir, 0700); err != nil {
			return stagedAttachment{}, http.StatusInternalServerError, "could not prepare upload directory"
		}
		targetPath := filepath.Join(uploadDir, storageKey)
		if err := os.WriteFile(targetPath, fileData, 0600); err != nil {
			_ = os.Remove(targetPath)
			return stagedAttachment{}, http.StatusInternalServerError, "could not save attachment"
		}
		cleanup = func() { _ = os.Remove(targetPath) }
	}

	var once sync.Once
	return stagedAttachment{
		Input: store.CreateCommentAttachmentInput{
			FileName:    fileName,
			FileSize:    int64(len(fileData)),
			ContentType: contentType,
			StorageKey:  storageKey,
		},
		cleanup: func() { once.Do(cleanup) },
	}, 0, ""
}

func (app *App) attachmentCreate(w http.ResponseWriter, r *http.Request, user domain.User, projectID int64, targetType string, targetID int64) {
	if !app.store.CanViewProject(user, projectID) {
		writeError(w, http.StatusForbidden, "project membership required")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxCommentMultipartUploadSize)
	defer func() {
		if r.MultipartForm != nil {
			_ = r.MultipartForm.RemoveAll()
		}
	}()
	if err := r.ParseMultipartForm(maxMultipartMemory); err != nil {
		var maxBytesErr *http.MaxBytesError
		if errors.As(err, &maxBytesErr) {
			writeError(w, http.StatusRequestEntityTooLarge, "附件过大，单次上传需小于 100 MB")
			return
		}
		writeError(w, http.StatusBadRequest, "invalid multipart form")
		return
	}
	headers := r.MultipartForm.File["file"]
	if len(headers) == 0 {
		writeError(w, http.StatusBadRequest, "file is required")
		return
	}
	staged, status, message := app.stageAttachment(headers[0], projectID, targetID)
	if status != 0 {
		writeError(w, status, message)
		return
	}

	attachment, err := app.store.CreateAttachment(store.CreateAttachmentInput{
		ProjectID:   projectID,
		TargetType:  targetType,
		TargetID:    targetID,
		FileName:    staged.Input.FileName,
		FileSize:    staged.Input.FileSize,
		ContentType: staged.Input.ContentType,
		StorageKey:  staged.Input.StorageKey,
	}, user)
	if err != nil {
		staged.cleanup()
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"attachment": attachment})
}

func (app *App) attachmentResource(w http.ResponseWriter, r *http.Request) {
	parts, id, ok := parseResourcePath(w, r, "/api/v1/attachments/")
	if !ok {
		return
	}
	if len(parts) == 1 && r.Method == http.MethodDelete {
		app.attachmentDelete(w, r, id)
		return
	}
	if len(parts) == 2 && parts[1] == "download" && r.Method == http.MethodGet {
		app.attachmentDownload(w, r, id)
		return
	}
	writeError(w, http.StatusNotFound, "not found")
}

func (app *App) attachmentDelete(w http.ResponseWriter, r *http.Request, attachmentID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	attachment, err := app.store.DeleteAttachment(attachmentID, user)
	if err != nil {
		writeAttachmentDeleteStoreError(w, err)
		return
	}
	app.cleanupDeletedAttachment(attachment.StorageKey)
	w.WriteHeader(http.StatusNoContent)
}

func writeAttachmentDeleteStoreError(w http.ResponseWriter, err error) {
	if errors.Is(err, store.ErrNotFound) || errors.Is(err, store.ErrUnauthorized) {
		writeStoreError(w, err)
		return
	}
	log.Printf("attachment delete failed: %v", err)
	writeError(w, http.StatusInternalServerError, "could not delete attachment")
}

func (app *App) cleanupDeletedAttachment(storageKey string) {
	var deleteObject func(string) error
	if app.minio != nil {
		deleteObject = app.minio.DeleteObject
	}
	path, err := localAttachmentPath(storageKey)
	if err != nil {
		log.Printf("unsafe attachment storage key %q: %v", storageKey, err)
		return
	}
	cleanupDeletedAttachmentWithDependencies(storageKey, deleteObject, func(string) error { return os.Remove(path) }, log.Printf)
}

func cleanupDeletedAttachmentWithDependencies(storageKey string, deleteObject func(string) error, removeLocal func(string) error, logf func(string, ...any)) {
	if deleteObject != nil {
		if err := deleteObject(storageKey); err != nil {
			logf("MinIO attachment delete failed for %s: %v", storageKey, err)
		}
	}
	if removeLocal != nil {
		if err := removeLocal(storageKey); err != nil && !os.IsNotExist(err) {
			logf("local attachment delete failed for %s: %v", storageKey, err)
		}
	}
}

func localAttachmentPath(storageKey string) (string, error) {
	storageKey = strings.TrimSpace(storageKey)
	if storageKey == "" || filepath.IsAbs(storageKey) {
		return "", errors.New("must be a relative file name")
	}
	cleaned := filepath.Clean(storageKey)
	cleanedSlash := strings.ReplaceAll(cleaned, "\\", "/")
	if cleanedSlash == "." || cleanedSlash == ".." || strings.HasPrefix(cleanedSlash, "../") {
		return "", errors.New("must remain under the upload directory")
	}
	root, err := filepath.Abs(uploadDirectory())
	if err != nil {
		return "", err
	}
	path, err := filepath.Abs(filepath.Join(root, cleaned))
	if err != nil {
		return "", err
	}
	relative, err := filepath.Rel(root, path)
	if err != nil {
		return "", err
	}
	relativeSlash := strings.ReplaceAll(relative, "\\", "/")
	if relativeSlash == ".." || strings.HasPrefix(relativeSlash, "../") || filepath.IsAbs(relative) {
		return "", errors.New("must remain under the upload directory")
	}
	return path, nil
}

func (app *App) attachmentDownload(w http.ResponseWriter, r *http.Request, attachmentID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	attachment, found := app.store.AttachmentByID(attachmentID)
	if found && attachment.TargetType == "test_case" {
		found = app.relatedTestCaseForID(attachment.TargetID, attachment.ProjectID, user.ID) != nil
	} else if found && attachment.TargetType == "test_run_result" {
		result, exists := app.store.TestRunResultByID(attachment.TargetID)
		found = exists && app.relatedTestCaseForID(result.TestCaseID, attachment.ProjectID, user.ID) != nil
	}
	if !found {
		writeError(w, http.StatusNotFound, "attachment not found")
		return
	}
	if attachment.TargetType == "document" {
		if _, ok := app.readableOfficeFile(w, attachment, user); !ok {
			return
		}
	} else if !app.store.CanViewProject(user, attachment.ProjectID) {
		writeError(w, http.StatusForbidden, "project membership required")
		return
	}

	app.streamAttachment(w, r, attachment)
}

func (app *App) streamAttachment(w http.ResponseWriter, r *http.Request, attachment domain.Attachment) {
	contentType := attachment.ContentType
	if contentType == "" {
		contentType = "application/octet-stream"
	}
	setHeaders := func() {
		w.Header().Set("Content-Type", contentType)
		w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, strings.ReplaceAll(attachment.FileName, `"`, "")))
	}
	// Preserve the local fallback, but never buffer the complete object in RAM.
	if app.minio != nil {
		response, err := app.minio.OpenObject(r.Context(), attachment.StorageKey, r.Header.Get("Range"), r.Header.Get("If-Range"))
		if err == nil {
			defer response.Body.Close()
			setHeaders()
			for _, header := range []string{"Content-Range", "Accept-Ranges", "ETag", "Last-Modified"} {
				if value := response.Header.Get(header); value != "" {
					w.Header().Set(header, value)
				}
			}
			if response.ContentLength >= 0 {
				w.Header().Set("Content-Length", strconv.FormatInt(response.ContentLength, 10))
			}
			w.WriteHeader(response.StatusCode)
			if _, err := io.Copy(w, response.Body); err != nil && r.Context().Err() == nil {
				log.Printf("attachment %d stream failed: %v", attachment.ID, err)
			}
			return
		}
		if r.Context().Err() != nil {
			return
		}
	}
	path, err := localAttachmentPath(attachment.StorageKey)
	if err != nil {
		writeError(w, http.StatusNotFound, "attachment file not found")
		return
	}
	file, err := os.Open(path)
	if err != nil {
		writeError(w, http.StatusNotFound, "attachment file not found")
		return
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil || !info.Mode().IsRegular() {
		writeError(w, http.StatusNotFound, "attachment file not found")
		return
	}
	setHeaders()
	http.ServeContent(w, r, attachment.FileName, info.ModTime(), file)
}

func (app *App) testRunResource(w http.ResponseWriter, r *http.Request) {
	parts, id, ok := parseResourcePath(w, r, "/api/v1/test-runs/")
	if !ok {
		return
	}
	if len(parts) == 1 && r.Method == http.MethodGet {
		app.testRunDetail(w, r, id)
		return
	}
	if len(parts) == 2 && parts[1] == "report" && r.Method == http.MethodGet {
		app.testRunReport(w, r, id)
		return
	}
	if len(parts) == 2 && parts[1] == "report.csv" && r.Method == http.MethodGet {
		app.testRunReportCSV(w, r, id)
		return
	}
	if len(parts) == 2 && parts[1] == "status" && r.Method == http.MethodPatch {
		app.testRunStatus(w, r, id)
		return
	}
	if len(parts) == 2 && parts[1] == "results" && r.Method == http.MethodPost {
		app.testRunResultCreate(w, r, id)
		return
	}
	writeError(w, http.StatusNotFound, "not found")
}

func (app *App) testRunDetail(w http.ResponseWriter, r *http.Request, testRunID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	run, found := app.store.TestRunByID(testRunID)
	if !found {
		writeError(w, http.StatusNotFound, "test run not found")
		return
	}
	if !app.store.CanViewProject(user, run.ProjectID) {
		writeError(w, http.StatusForbidden, "project membership required")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"test_run": run,
		"results":  app.testRunResultDetails(testRunID, user.ID),
	})
}

func (app *App) testRunReport(w http.ResponseWriter, r *http.Request, testRunID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	report, handled := app.buildTestRunReport(w, testRunID, user)
	if !handled {
		return
	}
	writeJSON(w, http.StatusOK, report)
}

func (app *App) testRunReportCSV(w http.ResponseWriter, r *http.Request, testRunID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	report, handled := app.buildTestRunReport(w, testRunID, user)
	if !handled {
		return
	}
	rows := [][]string{
		{"Report", "Test Run ID", "Name", "Status", "Total", "Passed", "Failed", "Blocked", "Skipped", "Pass Rate", "Bug Count"},
		{
			"Summary",
			formatInt(report.TestRun.ID),
			report.TestRun.Name,
			report.TestRun.Status,
			strconv.Itoa(report.Summary.Total),
			strconv.Itoa(report.Summary.Passed),
			strconv.Itoa(report.Summary.Failed),
			strconv.Itoa(report.Summary.Blocked),
			strconv.Itoa(report.Summary.Skipped),
			fmt.Sprintf("%.2f%%", report.Summary.PassRate),
			strconv.Itoa(report.BugCount),
		},
		{"Results"},
		{"Result ID", "Test Case ID", "Executor ID", "Result", "Bug ID", "Actual Result", "Executed At"},
	}
	for _, result := range report.Results {
		rows = append(rows, []string{
			formatInt(result.ID),
			formatInt(result.TestCaseID),
			formatInt(result.ExecutorID),
			result.Result,
			formatInt(result.BugID),
			result.ActualResult,
			formatTime(result.ExecutedAt),
		})
	}
	writeCSV(w, fmt.Sprintf("test-run-report-%d.csv", report.TestRun.ID), rows)
}

func (app *App) testRunResultDetails(testRunID, viewerID int64) []testRunResultDetail {
	results := app.store.ListTestRunResults(testRunID, viewerID)
	details := make([]testRunResultDetail, 0, len(results))
	for _, result := range results {
		details = append(details, testRunResultDetail{
			TestRunResult: result,
			Attachments:   app.store.ListAttachments("test_run_result", result.ID),
		})
	}
	return details
}

func (app *App) buildTestRunReport(w http.ResponseWriter, testRunID int64, user domain.User) (testRunReportData, bool) {
	run, found := app.store.TestRunByID(testRunID)
	if !found {
		writeError(w, http.StatusNotFound, "test run not found")
		return testRunReportData{}, false
	}
	if !app.store.CanViewProject(user, run.ProjectID) {
		writeError(w, http.StatusForbidden, "project membership required")
		return testRunReportData{}, false
	}
	report := testRunReportData{
		TestRun: run,
		Results: app.store.ListTestRunResults(testRunID, user.ID),
	}
	report.Summary.Total = len(report.Results)
	bugIDs := make(map[int64]bool)
	for _, result := range report.Results {
		switch result.Result {
		case domain.TestResultPassed:
			report.Summary.Passed++
		case domain.TestResultFailed:
			report.Summary.Failed++
		case domain.TestResultBlocked:
			report.Summary.Blocked++
		case domain.TestResultSkipped:
			report.Summary.Skipped++
		}
		if result.BugID != 0 {
			bugIDs[result.BugID] = true
		}
	}
	if report.Summary.Total > 0 {
		report.Summary.PassRate = float64(report.Summary.Passed) * 100 / float64(report.Summary.Total)
	}
	report.BugCount = len(bugIDs)
	return report, true
}

func (app *App) testRunStatus(w http.ResponseWriter, r *http.Request, testRunID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	var input struct {
		Status string `json:"status"`
	}
	if err := decodeJSON(r, &input); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	run, err := app.store.UpdateTestRunStatus(testRunID, input.Status, user)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"test_run": run})
}

func (app *App) testRunResultCreate(w http.ResponseWriter, r *http.Request, testRunID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	var input store.CreateTestRunResultInput
	if err := decodeJSON(r, &input); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	input.TestRunID = testRunID
	result, err := app.store.CreateTestRunResult(input, user)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"result": result})
}

func (app *App) testRunResultResource(w http.ResponseWriter, r *http.Request) {
	parts, id, ok := parseResourcePath(w, r, "/api/v1/test-run-results/")
	if !ok {
		return
	}
	if len(parts) == 1 && r.Method == http.MethodPatch {
		app.testRunResultUpdate(w, r, id)
		return
	}
	if len(parts) == 2 && parts[1] == "bug" && r.Method == http.MethodPost {
		app.testRunResultBugCreate(w, r, id)
		return
	}
	if len(parts) == 2 && parts[1] == "attachments" && r.Method == http.MethodPost {
		app.testRunResultAttachmentCreate(w, r, id)
		return
	}
	writeError(w, http.StatusNotFound, "not found")
}

func (app *App) testRunResultUpdate(w http.ResponseWriter, r *http.Request, resultID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	var input store.UpdateTestRunResultInput
	if err := decodeJSON(r, &input); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	result, err := app.store.UpdateTestRunResult(resultID, input, user)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"result": result})
}

func (app *App) testRunResultBugCreate(w http.ResponseWriter, r *http.Request, resultID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	var input store.CreateBugFromTestRunResultInput
	if err := decodeJSON(r, &input); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json")
		return
	}
	bug, result, err := app.store.CreateBugFromTestRunResult(resultID, input, user)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{
		"bug":    bug,
		"result": result,
	})
}

func (app *App) testRunResultAttachmentCreate(w http.ResponseWriter, r *http.Request, resultID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	result, found := app.store.TestRunResultByID(resultID)
	if !found {
		writeError(w, http.StatusNotFound, "test run result not found")
		return
	}
	run, found := app.store.TestRunByID(result.TestRunID)
	if !found {
		writeError(w, http.StatusNotFound, "test run not found")
		return
	}
	app.attachmentCreate(w, r, user, run.ProjectID, "test_run_result", resultID)
}

func (app *App) currentUser(w http.ResponseWriter, r *http.Request) (domain.User, bool) {
	claims, ok := app.requestClaims(w, r)
	if !ok {
		return domain.User{}, false
	}
	return app.userForClaims(w, claims)
}

func (app *App) requestClaims(w http.ResponseWriter, r *http.Request) (auth.Claims, bool) {
	header := r.Header.Get("Authorization")
	if !strings.HasPrefix(header, "Bearer ") {
		writeError(w, http.StatusUnauthorized, "bearer token required")
		return auth.Claims{}, false
	}
	claims, err := app.tokens.Verify(strings.TrimPrefix(header, "Bearer "))
	if err != nil || claims.SessionID == "" || (claims.AbsoluteExpiry != 0 && claims.AbsoluteExpiry < claims.ExpiresAt) {
		writeError(w, http.StatusUnauthorized, "invalid token")
		return auth.Claims{}, false
	}
	return claims, true
}

func (app *App) userForClaims(w http.ResponseWriter, claims auth.Claims) (domain.User, bool) {
	var user domain.User
	var ok bool
	var err error
	if lookup, supported := app.store.(interface {
		AuthenticationUserByID(int64) (domain.User, bool, error)
	}); supported {
		user, ok, err = lookup.AuthenticationUserByID(claims.UserID)
		if err != nil {
			w.Header().Set("Retry-After", "1")
			writeError(w, http.StatusServiceUnavailable, "用户信息暂时无法读取，请稍后重试")
			return domain.User{}, false
		}
	} else {
		user, ok = app.store.UserByID(claims.UserID)
	}
	if !ok || user.Status != domain.ProjectStatusActive || user.Username != claims.Username {
		log.Printf("authentication identity rejected: user_id=%d found=%t active=%t username_matches=%t", claims.UserID, ok, user.Status == domain.ProjectStatusActive, user.Username == claims.Username)
		writeError(w, http.StatusUnauthorized, "user not found")
		return domain.User{}, false
	}
	return user, true
}

func parseResourcePath(w http.ResponseWriter, r *http.Request, prefix string) ([]string, int64, bool) {
	trimmed := strings.TrimPrefix(r.URL.Path, prefix)
	parts := strings.Split(strings.Trim(trimmed, "/"), "/")
	if len(parts) == 0 || parts[0] == "" {
		writeError(w, http.StatusNotFound, "not found")
		return nil, 0, false
	}
	id, err := strconv.ParseInt(parts[0], 10, 64)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid id")
		return nil, 0, false
	}
	return parts, id, true
}

func parseTaskWorkLogQuery(w http.ResponseWriter, r *http.Request) (store.TaskWorkLogQuery, bool) {
	values := r.URL.Query()
	projectID, ok := parseOptionalIntQuery(w, values.Get("project_id"), "project_id")
	if !ok {
		return store.TaskWorkLogQuery{}, false
	}
	taskID, ok := parseOptionalIntQuery(w, values.Get("task_id"), "task_id")
	if !ok {
		return store.TaskWorkLogQuery{}, false
	}
	userID, ok := parseOptionalIntQuery(w, values.Get("user_id"), "user_id")
	if !ok {
		return store.TaskWorkLogQuery{}, false
	}
	return store.TaskWorkLogQuery{
		ProjectID: projectID,
		TaskID:    taskID,
		UserID:    userID,
		DateFrom:  strings.TrimSpace(values.Get("date_from")),
		DateTo:    strings.TrimSpace(values.Get("date_to")),
	}, true
}

func parseOptionalIntQuery(w http.ResponseWriter, value string, name string) (int64, bool) {
	value = strings.TrimSpace(value)
	if value == "" {
		return 0, true
	}
	id, err := strconv.ParseInt(value, 10, 64)
	if err != nil || id < 0 {
		writeError(w, http.StatusBadRequest, "invalid "+name)
		return 0, false
	}
	return id, true
}

func writeStoreError(w http.ResponseWriter, err error) {
	if errors.Is(err, domain.ErrVersionConflict) {
		writeDateSettingResponseError(w, http.StatusConflict, "date_setting_conflict", "日期设置已被其他人修改，请刷新后重试")
		return
	}
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, store.ErrNotFound.Error())
		return
	}
	if errors.Is(err, store.ErrVersionConflict) {
		writeError(w, http.StatusConflict, store.ErrVersionConflict.Error())
		return
	}
	if errors.Is(err, store.ErrDuplicate) {
		writeError(w, http.StatusConflict, store.ErrDuplicate.Error())
		return
	}
	if errors.Is(err, store.ErrUnauthorized) {
		writeError(w, http.StatusForbidden, store.ErrUnauthorized.Error())
		return
	}
	if errors.Is(err, store.ErrInvalidState) {
		writeError(w, http.StatusBadRequest, store.ErrInvalidState.Error())
		return
	}
	if errors.Is(err, store.ErrStateTransition) {
		writeError(w, http.StatusBadRequest, store.ErrStateTransition.Error())
		return
	}
	if isPublicStoreValidationError(err) {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	log.Printf("store operation failed: %v", err)
	writeError(w, http.StatusInternalServerError, "internal server error")
}

func isPublicStoreValidationError(err error) bool {
	switch {
	case errors.Is(err, errInvalidBugFixedFields),
		errors.Is(err, domain.ErrInvalidDateSetting),
		errors.Is(err, domain.ErrDateRange),
		errors.Is(err, domain.ErrPastReminder),
		errors.Is(err, domain.ErrInvalidWorkCalendarDay),
		errors.Is(err, domain.ErrInvalidDateReminderTransition),
		errors.Is(err, domain.ErrDateReminderClaimToken):
		return true
	}
	switch err.Error() {
	case "username, display_name, email and password are required",
		"invalid company role",
		"invalid user status",
		"display_name is required",
		"invalid approval status",
		"name and code are required",
		"name, code and status are required",
		"invalid project status",
		"project_id and user_id are required",
		"invalid project role",
		"project must have at least one owner",
		"project_id and name are required",
		"name is required",
		"name and status are required",
		"invalid version status",
		"project_id, task_list_id and name are required",
		"invalid start_date",
		"invalid due_date",
		"due_date must not be before start_date",
		"due_date must be on or after start_date",
		"start_date must use YYYY-MM-DD",
		"due_date must use YYYY-MM-DD",
		"project_id and title are required",
		"invalid parent_task_id",
		"parent_task_id must belong to the same project",
		"invalid task_list_id",
		"invalid task status",
		"title is required",
		"too many custom fields",
		"invalid custom fields",
		"no task fields supplied",
		"invalid priority",
		"invalid bug status",
		"invalid bug type",
		"invalid bug platform",
		"at least one test step is required",
		"step action and expected_result are required",
		"invalid test case status",
		"project_id is required",
		"invalid ai generation job status",
		"invalid test run status",
		"invalid test result",
		"deprecated test case cannot be executed",
		"project_id, target_type and target_id are required",
		"comment content or attachments are required",
		"invalid comment target type",
		"file_name, file_size and storage_key are required",
		"invalid attachment target type",
		"project image is too large",
		"invalid project image format",
		"avatar image is too large",
		"invalid avatar image format",
		"task_id is required",
		"minutes must be between 1 and 1440",
		"work_date must use YYYY-MM-DD",
		"date_from must use YYYY-MM-DD",
		"date_to must use YYYY-MM-DD",
		"date_from must be before date_to":
		return true
	default:
		return false
	}
}

func decodeJSON(r *http.Request, target any) error {
	// Match the reverse proxy limit, including requests sent directly to Go.
	r.Body = http.MaxBytesReader(nil, r.Body, 50<<20)
	defer r.Body.Close()
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(target); err != nil {
		return err
	}
	var extra any
	if err := decoder.Decode(&extra); err != io.EOF {
		if err == nil {
			return errors.New("multiple json values")
		}
		return err
	}
	return nil
}

func decodeTaskCustomFieldJSON(r *http.Request, target any) error {
	defer r.Body.Close()
	const maxTaskCustomFieldRequestBytes = 64 * 1024
	body, err := io.ReadAll(io.LimitReader(r.Body, maxTaskCustomFieldRequestBytes+1))
	if err != nil {
		return err
	}
	if len(body) > maxTaskCustomFieldRequestBytes {
		return errors.New("request body too large")
	}
	decoder := json.NewDecoder(bytes.NewReader(body))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(target); err != nil {
		return err
	}
	var extra any
	if err := decoder.Decode(&extra); err != io.EOF {
		if err == nil {
			return errors.New("multiple json values")
		}
		return err
	}
	return nil
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}

func writeCSV(w http.ResponseWriter, filename string, rows [][]string) {
	w.Header().Set("Content-Type", "text/csv; charset=utf-8")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, filename))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write([]byte{0xEF, 0xBB, 0xBF})
	writer := csv.NewWriter(w)
	_ = writer.WriteAll(rows)
}

func parseTestCaseCSV(projectID int64, reader io.Reader) ([]store.CreateTestCaseInput, error) {
	csvReader := csv.NewReader(reader)
	csvReader.FieldsPerRecord = -1
	records, err := csvReader.ReadAll()
	if err != nil {
		return nil, fmt.Errorf("invalid csv")
	}
	if len(records) < 2 {
		return nil, fmt.Errorf("csv must include a header and at least one row")
	}
	headers := make(map[string]int)
	for index, header := range records[0] {
		key := strings.ToLower(strings.TrimSpace(strings.TrimPrefix(header, "\ufeff")))
		switch key {
		case "模块", "module":
			key = "module_name"
		case "标题", "用例标题", "用例名称", "测试点":
			key = "title"
		case "前提条件", "前置条件":
			key = "precondition"
		case "测试步骤", "操作步骤":
			key = "step_1_action"
		case "预期结果", "期望结果":
			key = "step_1_expected"
		case "等级", "优先级":
			key = "priority"
		case "用例类型":
			key = "case_type"
		}
		headers[key] = index
	}
	titleIndex, ok := headers["title"]
	if !ok {
		return nil, fmt.Errorf("missing title column")
	}
	if !hasFirstStepColumns(headers) {
		return nil, fmt.Errorf("missing step_1_action or step_1_expected column")
	}
	inputs := make([]store.CreateTestCaseInput, 0, len(records)-1)
	for rowIndex, record := range records[1:] {
		title := cell(record, titleIndex)
		if title == "" {
			return nil, fmt.Errorf("row %d title is required", rowIndex+2)
		}
		steps := collectCSVSteps(record, headers)
		if len(steps) == 0 {
			return nil, fmt.Errorf("row %d must include at least one complete step", rowIndex+2)
		}
		inputs = append(inputs, store.CreateTestCaseInput{
			ProjectID:    projectID,
			ImportModule: cellByHeader(record, headers, "module_name"),
			Title:        title,
			Precondition: cellByHeader(record, headers, "precondition"),
			Priority:     defaultString(cellByHeader(record, headers, "priority"), "P2"),
			CaseType:     defaultString(cellByHeader(record, headers, "case_type"), "functional"),
			Steps:        steps,
		})
	}
	return inputs, nil
}

func hasFirstStepColumns(headers map[string]int) bool {
	_, hasAction := headers["step_1_action"]
	_, hasExpected := headers["step_1_expected"]
	return hasAction && hasExpected
}

func collectCSVSteps(record []string, headers map[string]int) []store.CreateTestCaseStepInput {
	steps := make([]store.CreateTestCaseStepInput, 0)
	for index := 1; index <= 10; index++ {
		action := cellByHeader(record, headers, fmt.Sprintf("step_%d_action", index))
		expected := cellByHeader(record, headers, fmt.Sprintf("step_%d_expected", index))
		if action == "" && expected == "" {
			continue
		}
		if action == "" || expected == "" {
			return nil
		}
		steps = append(steps, store.CreateTestCaseStepInput{
			StepOrder:      len(steps) + 1,
			Action:         action,
			ExpectedResult: expected,
		})
	}
	return steps
}

func cellByHeader(record []string, headers map[string]int, header string) string {
	index, ok := headers[header]
	if !ok {
		return ""
	}
	return cell(record, index)
}

func cell(record []string, index int) string {
	if index < 0 || index >= len(record) {
		return ""
	}
	return strings.TrimSpace(record[index])
}

func defaultString(value string, fallback string) string {
	if strings.TrimSpace(value) == "" {
		return fallback
	}
	return strings.TrimSpace(value)
}

func writeError(w http.ResponseWriter, status int, message string) {
	writeJSON(w, status, map[string]any{"error": message})
}

func formatInt(value int64) string {
	if value == 0 {
		return ""
	}
	return strconv.FormatInt(value, 10)
}

func formatTime(value time.Time) string {
	if value.IsZero() {
		return ""
	}
	return value.Format(time.RFC3339)
}

func uploadDirectory() string {
	dir := strings.TrimSpace(os.Getenv("UPLOAD_DIR"))
	if dir == "" {
		dir = ".cache/uploads"
	}
	workingDirectory, err := os.Getwd()
	if err != nil {
		return dir
	}
	return resolveUploadDirectory(dir, workingDirectory)
}

func resolveUploadDirectory(directory string, workingDirectory string) string {
	if filepath.IsAbs(directory) {
		return filepath.Clean(directory)
	}
	base := workingDirectory
	if filepath.Base(filepath.Clean(base)) != "backend" {
		base = filepath.Join(base, "backend")
	}
	return filepath.Clean(filepath.Join(base, filepath.FromSlash(directory)))
}

func summarizeUnreadNotifications(notifications []domain.Notification, previewLimit int) (int, []domain.Notification) {
	count := 0
	preview := make([]domain.Notification, 0, min(len(notifications), previewLimit))
	for _, notification := range notifications {
		if notification.ReadAt == nil {
			count++
			if len(preview) < previewLimit {
				preview = append(preview, notification)
			}
		}
	}
	return count, preview
}

func limitTasks(items []domain.Task, limit int) []domain.Task {
	if len(items) <= limit {
		return items
	}
	return items[:limit]
}

func limitBugs(items []domain.Bug, limit int) []domain.Bug {
	if len(items) <= limit {
		return items
	}
	return items[:limit]
}

func limitTestCases(items []domain.TestCase, limit int) []domain.TestCase {
	if len(items) <= limit {
		return items
	}
	return items[:limit]
}

func limitActivityLogs(items []domain.ActivityLog, limit int) []domain.ActivityLog {
	if len(items) <= limit {
		return items
	}
	return items[:limit]
}

type aiGenerateTestCasesRequest struct {
	SourceModules          []string `json:"source_modules,omitempty"`
	SourceFileName         string   `json:"source_file_name,omitempty"`
	SourceURL              string   `json:"source_url,omitempty"`
	SourceContent          string   `json:"source_content,omitempty"`
	SourceFileBase64       string   `json:"source_file_base64,omitempty"`
	FeatureName            string   `json:"feature_name"`
	ExpertRole             string   `json:"expert_role"`
	GenerationType         string   `json:"generation_type,omitempty"`
	ModuleID               int64    `json:"module_id"`
	ModuleName             string   `json:"module_name"`
	VersionID              int64    `json:"version_id"`
	VersionName            string   `json:"version_name"`
	SourceType             string   `json:"source_type"`
	SourceID               int64    `json:"source_id"`
	RequirementTitle       string   `json:"requirement_title"`
	RequirementDescription string   `json:"requirement_description"`
	AcceptanceCriteria     []string `json:"acceptance_criteria"`
	MaxCases               int      `json:"max_cases"`
}

type aiServiceConfig struct {
	AIName   string `json:"ai_name,omitempty"`
	Provider string `json:"provider,omitempty"`
	Model    string `json:"model,omitempty"`
	BaseURL  string `json:"base_url,omitempty"`
	APIKey   string `json:"api_key,omitempty"`
}

type aiGenerateTestCasesPayload struct {
	SourceModules          []string                `json:"source_modules,omitempty"`
	SourceFileName         string                  `json:"source_file_name,omitempty"`
	SourceURL              string                  `json:"source_url,omitempty"`
	SourceContent          string                  `json:"source_content,omitempty"`
	SourceFileBase64       string                  `json:"source_file_base64,omitempty"`
	FeatureName            string                  `json:"feature_name,omitempty"`
	ExpertRole             string                  `json:"expert_role,omitempty"`
	GenerationType         string                  `json:"generation_type,omitempty"`
	ProjectName            string                  `json:"project_name"`
	ModuleName             string                  `json:"module_name"`
	VersionName            string                  `json:"version_name"`
	RequirementTitle       string                  `json:"requirement_title"`
	RequirementDescription string                  `json:"requirement_description"`
	AcceptanceCriteria     []string                `json:"acceptance_criteria"`
	Preferences            aiGenerationPreferences `json:"preferences"`
	AIConfig               *aiServiceConfig        `json:"ai_config,omitempty"`
}

type aiGenerationPreferences struct {
	MaxCases int `json:"max_cases"`
}

type aiGenerateTestCasesResponse struct {
	Source     string                `json:"source"`
	TestPoints []string              `json:"test_points"`
	TestCases  []aiGeneratedTestCase `json:"test_cases"`
}

type aiGeneratedTestCase struct {
	Remark       string                `json:"remark"`
	ModuleName   string                `json:"module_name"`
	Title        string                `json:"title"`
	Priority     string                `json:"priority"`
	CaseType     string                `json:"case_type"`
	Precondition string                `json:"precondition"`
	Steps        []aiGeneratedTestStep `json:"steps"`
}

type aiGeneratedTestStep struct {
	Action         string `json:"action"`
	ExpectedResult string `json:"expected_result"`
}

type aiBugReproduceStepsPayload struct {
	ProjectName    string `json:"project_name"`
	ModuleName     string `json:"module_name"`
	BugTitle       string `json:"bug_title"`
	BugDescription string `json:"bug_description"`
	ExistingSteps  string `json:"existing_steps"`
	ExpectedResult string `json:"expected_result"`
	ActualResult   string `json:"actual_result"`
	Severity       string `json:"severity"`
	Priority       string `json:"priority"`
}

type aiBugReproduceStepsResponse struct {
	Source          string   `json:"source"`
	ReproduceSteps  string   `json:"reproduce_steps"`
	ExpectedResult  string   `json:"expected_result"`
	ActualResult    string   `json:"actual_result"`
	ConfidenceNotes []string `json:"confidence_notes"`
}

func (testCase aiGeneratedTestCase) toStoreSteps() []store.CreateTestCaseStepInput {
	steps := make([]store.CreateTestCaseStepInput, 0, len(testCase.Steps))
	for index, step := range testCase.Steps {
		steps = append(steps, store.CreateTestCaseStepInput{
			StepOrder:      index + 1,
			Action:         step.Action,
			ExpectedResult: step.ExpectedResult,
		})
	}
	return steps
}

func (app *App) callAITestCaseGeneration(payload aiGenerateTestCasesPayload) (aiGenerateTestCasesResponse, error) {
	raw, err := json.Marshal(payload)
	if err != nil {
		return aiGenerateTestCasesResponse{}, err
	}
	baseURL := strings.TrimRight(os.Getenv("AI_SERVICE_URL"), "/")
	if baseURL == "" {
		baseURL = "http://127.0.0.1:8090"
	}
	request, err := http.NewRequest(http.MethodPost, baseURL+"/internal/v1/test-cases/generate", bytes.NewReader(raw))
	if err != nil {
		return aiGenerateTestCasesResponse{}, err
	}
	request.Header.Set("Content-Type", "application/json")
	response, err := app.aiClient.Do(request)
	if err != nil {
		return aiGenerateTestCasesResponse{}, err
	}
	defer response.Body.Close()
	body, err := io.ReadAll(response.Body)
	if err != nil {
		return aiGenerateTestCasesResponse{}, err
	}
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		message := extractAIError(body)
		if message == "" {
			message = fmt.Sprintf("ai service returned status %d", response.StatusCode)
		}
		return aiGenerateTestCasesResponse{}, errors.New(message)
	}
	var result aiGenerateTestCasesResponse
	if err := json.Unmarshal(body, &result); err != nil {
		return aiGenerateTestCasesResponse{}, err
	}
	if len(result.TestCases) == 0 {
		return aiGenerateTestCasesResponse{}, errors.New("ai service returned no test cases")
	}
	if strings.EqualFold(strings.TrimSpace(result.Source), "local-mock") {
		if payload.AIConfig != nil && strings.TrimSpace(payload.AIConfig.APIKey) != "" {
			return aiGenerateTestCasesResponse{}, errors.New("当前运行的 AI 服务版本过旧（未启用已配置的 API Key，返回了本地模拟结果），请重启 ai-service 后重试")
		}
		if strings.EqualFold(strings.TrimSpace(os.Getenv("REQUIRE_DATABASE")), "true") {
			return aiGenerateTestCasesResponse{}, errors.New("AI 服务返回了本地模拟结果，请先在「系统管理 → API设置」中保存有效的 AI API Key 并确认已启动最新 ai-service")
		}
	}
	for index, generated := range result.TestCases {
		if len(payload.SourceModules) > 0 && !slices.Contains(payload.SourceModules, strings.TrimSpace(generated.ModuleName)) {
			return aiGenerateTestCasesResponse{}, errors.New("生成服务未返回表格中的模块名称，请确认已启动最新的 AI 服务")
		}
		if strings.TrimSpace(generated.Title) == "" {
			return aiGenerateTestCasesResponse{}, fmt.Errorf("ai test case %d title is required", index+1)
		}
		if len(generated.Steps) == 0 {
			return aiGenerateTestCasesResponse{}, fmt.Errorf("ai test case %d steps are required", index+1)
		}
	}
	return result, nil
}

func (app *App) callAIBugReproduceSteps(payload aiBugReproduceStepsPayload) (aiBugReproduceStepsResponse, error) {
	if strings.TrimSpace(payload.BugTitle) == "" {
		return aiBugReproduceStepsResponse{}, errors.New("bug title is required")
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		return aiBugReproduceStepsResponse{}, err
	}
	baseURL := strings.TrimRight(os.Getenv("AI_SERVICE_URL"), "/")
	if baseURL == "" {
		baseURL = "http://127.0.0.1:8090"
	}
	request, err := http.NewRequest(http.MethodPost, baseURL+"/internal/v1/bugs/suggest-reproduce-steps", bytes.NewReader(raw))
	if err != nil {
		return aiBugReproduceStepsResponse{}, err
	}
	request.Header.Set("Content-Type", "application/json")
	response, err := app.aiClient.Do(request)
	if err != nil {
		return aiBugReproduceStepsResponse{}, err
	}
	defer response.Body.Close()
	body, err := io.ReadAll(response.Body)
	if err != nil {
		return aiBugReproduceStepsResponse{}, err
	}
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		message := extractAIError(body)
		if message == "" {
			message = fmt.Sprintf("ai service returned status %d", response.StatusCode)
		}
		return aiBugReproduceStepsResponse{}, errors.New(message)
	}
	var result aiBugReproduceStepsResponse
	if err := json.Unmarshal(body, &result); err != nil {
		return aiBugReproduceStepsResponse{}, err
	}
	if strings.TrimSpace(result.ReproduceSteps) == "" {
		return aiBugReproduceStepsResponse{}, errors.New("ai service returned no reproduce steps")
	}
	if result.Source == "" {
		result.Source = "ai-service"
	}
	return result, nil
}

func extractAIError(raw []byte) string {
	var body map[string]any
	if err := json.Unmarshal(raw, &body); err != nil {
		return strings.TrimSpace(string(raw))
	}
	for _, key := range []string{"error", "detail"} {
		if message, ok := body[key].(string); ok && strings.TrimSpace(message) != "" {
			cleaned := strings.TrimSpace(message)
			cleaned = strings.TrimPrefix(cleaned, "AI generation failed: ")
			return strings.TrimSpace(cleaned)
		}
	}
	return strings.TrimSpace(string(raw))
}

func trimStrings(values []string) []string {
	result := make([]string, 0, len(values))
	for _, value := range values {
		trimmed := strings.TrimSpace(value)
		if trimmed != "" {
			result = append(result, trimmed)
		}
	}
	return result
}

func buildTaskBoardColumns(tasks []domain.Task) []map[string]any {
	statuses := []struct {
		status string
		label  string
	}{
		{domain.TaskStatusNew, "新建"},
		{domain.TaskStatusInProgress, "处理中"},
		{domain.TaskStatusFixed, "已解决"},
		{domain.TaskStatusVerified, "已验收"},
		{domain.TaskStatusDone, "已完成"},
		{domain.TaskStatusReopened, "重新激活"},
		{domain.TaskStatusRejected, "已驳回"},
		{domain.TaskStatusDeferred, "延期中"},
	}
	grouped := make(map[string][]domain.Task)
	for _, task := range tasks {
		grouped[canonicalTaskCenterStatus(task.Status)] = append(grouped[canonicalTaskCenterStatus(task.Status)], task)
	}
	columns := make([]map[string]any, 0, len(statuses))
	for _, item := range statuses {
		items := grouped[item.status]
		if items == nil {
			items = []domain.Task{}
		}
		columns = append(columns, map[string]any{
			"status": item.status,
			"label":  item.label,
			"count":  len(items),
			"tasks":  items,
		})
	}
	return columns
}

func canonicalTaskCenterStatus(status string) string {
	switch status {
	case domain.TaskStatusTodo, domain.TaskStatusAssigned:
		return domain.TaskStatusNew
	case domain.TaskStatusReview:
		return domain.TaskStatusFixed
	case domain.TaskStatusClosed:
		return domain.TaskStatusDone
	case domain.TaskStatusBlocked:
		return domain.TaskStatusDeferred
	case domain.TaskStatusCancelled:
		return domain.TaskStatusRejected
	default:
		return status
	}
}

func buildBugBoardColumns(bugs []domain.Bug) []map[string]any {
	statuses := []struct {
		status string
		label  string
	}{
		{domain.BugStatusNew, "新建"},
		{domain.BugStatusAssigned, "已指派"},
		{domain.BugStatusInProgress, "处理中"},
		{domain.BugStatusFixed, "已修复"},
		{domain.BugStatusReadyForTest, "待验证"},
		{domain.BugStatusVerified, "已验证"},
		{domain.BugStatusReopened, "重新激活"},
	}
	grouped := make(map[string][]domain.Bug)
	for _, bug := range bugs {
		grouped[bug.Status] = append(grouped[bug.Status], bug)
	}
	columns := make([]map[string]any, 0, len(statuses))
	for _, item := range statuses {
		items := grouped[item.status]
		if items == nil {
			items = []domain.Bug{}
		}
		columns = append(columns, map[string]any{
			"status": item.status,
			"label":  item.label,
			"count":  len(items),
			"bugs":   items,
		})
	}
	return columns
}

func buildProjectReport(stats domain.ProjectStats, configs []domain.ProjectFieldConfiguration, taskGroups []domain.TaskGroup, bugGroups []domain.BugGroup) projectReportData {
	var taskOptions, bugOptions []reportGroup
	for _, g := range taskGroups {
		if g.ProjectID == stats.ProjectID && g.TaskListID > 0 && g.ID > 0 {
			taskOptions = append(taskOptions, reportGroup{g.TaskListID, g.ID, g.Name})
		}
	}
	for _, g := range bugGroups {
		if g.ProjectID == stats.ProjectID && g.BugListID > 0 && g.ID > 0 {
			bugOptions = append(bugOptions, reportGroup{g.BugListID, g.ID, g.Name})
		}
	}
	taskBuckets, bugBuckets := stats.TaskStatusDistribution, stats.BugStatusDistribution
	if stats.TaskReportStatuses != nil {
		taskBuckets, stats.TaskStatusDistribution, stats.TasksDone = reportStatuses(stats.TaskReportStatuses, taskOptions, dashboardTaskCompleted)
		stats.TasksActive = stats.TasksTotal - stats.TasksDone
	}
	if stats.BugReportStatuses != nil {
		bugBuckets, stats.BugStatusDistribution, stats.BugsClosed = reportStatuses(stats.BugReportStatuses, bugOptions, dashboardBugCompleted)
		stats.BugsOpen = stats.BugsTotal - stats.BugsClosed
	}
	passRate := 0.0
	passed := stats.CaseExecutionStatuses[domain.TestResultPassed]
	if completed := passed + stats.CaseExecutionStatuses[domain.TestResultFailed]; completed > 0 {
		passRate = float64(passed) * 100 / float64(completed)
	}
	bugCloseRate := 0.0
	if stats.BugsTotal > 0 {
		bugCloseRate = float64(stats.BugsClosed) * 100 / float64(stats.BugsTotal)
	}
	taskDoneRate := 0.0
	if stats.TasksTotal > 0 {
		taskDoneRate = float64(stats.TasksDone) * 100 / float64(stats.TasksTotal)
	}
	fields := make(map[string][]domain.ProjectFieldOption)
	for _, config := range configs {
		fields[config.Target+"_"+config.FieldKey] = config.Options
	}
	return projectReportData{
		ResolvedFields: true,
		ProjectID:      stats.ProjectID,
		Summary:        stats,
		TotalWorkItems: stats.TasksTotal + stats.BugsTotal + stats.TestCasesTotal,
		OpenWorkItems:  stats.TasksActive + stats.BugsOpen,
		PassRate:       passRate,
		BugCloseRate:   bugCloseRate,
		TaskDoneRate:   taskDoneRate,
		Sections: []projectReportSection{
			reportDistribution("task_status", "任务状态分布", taskBuckets, fields["task_status"], taskOptions),
			reportDistribution("bug_status", "BUG 状态分布", bugBuckets, fields["bug_status"], bugOptions),
			reportDistribution("bug_severity", "BUG 严重级别", stats.BugSeverityDistribution, fields["bug_severity"], nil),
			reportDistribution("test_result", "测试执行结果", stats.CaseExecutionStatuses, []domain.ProjectFieldOption{
				{ID: domain.TestResultNotRun, Label: "未执行", Active: true},
				{ID: domain.TestResultPassed, Label: "通过", Active: true}, {ID: domain.TestResultFailed, Label: "失败", Active: true},
			}, nil),
		},
	}
}

func (app *App) relatedTestCasesForTask(task domain.Task) []domain.TestCase {
	related := make([]domain.TestCase, 0)
	for _, testCase := range app.store.ListTestCases(task.ProjectID) {
		if testCase.SourceTaskID == task.ID {
			related = append(related, testCase)
		}
	}
	return related
}

func relatedBugsForTask(task domain.Task, bugs []domain.Bug) []domain.Bug {
	related := make([]domain.Bug, 0)
	for _, bug := range bugs {
		if bug.RelatedTaskID == task.ID {
			related = append(related, bug)
		}
	}
	return related
}

func relatedBugsForTestCase(testCase domain.TestCase, bugs []domain.Bug) []domain.Bug {
	related := make([]domain.Bug, 0)
	for _, bug := range bugs {
		if bug.RelatedTestCaseID == testCase.ID {
			related = append(related, bug)
		}
	}
	return related
}

func (app *App) relatedTaskForID(taskID int64, projectID int64) any {
	if taskID == 0 {
		return nil
	}
	task, found := app.store.TaskByID(taskID)
	if !found || task.ProjectID != projectID {
		return nil
	}
	return task
}

func (app *App) relatedTestCaseForID(testCaseID, projectID, userID int64) any {
	if testCaseID == 0 {
		return nil
	}
	testCase, found := app.store.TestCaseByID(testCaseID)
	if !found || testCase.ProjectID != projectID || !testCase.VisibleTo(userID) {
		return nil
	}
	return testCase
}

func filterTasks(tasks []domain.Task, r *http.Request) []domain.Task {
	query := r.URL.Query()
	status := strings.TrimSpace(query.Get("status"))
	taskType := strings.TrimSpace(query.Get("type"))
	priority := strings.TrimSpace(query.Get("priority"))
	assigneeID := queryInt64(query.Get("assignee_id"))
	keyword := strings.ToLower(strings.TrimSpace(query.Get("q")))
	filtered := make([]domain.Task, 0, len(tasks))
	for _, task := range tasks {
		if status != "" && task.Status != status {
			continue
		}
		if taskType != "" && task.Type != taskType {
			continue
		}
		if priority != "" && task.Priority != priority {
			continue
		}
		if assigneeID != 0 && task.AssigneeID != assigneeID {
			continue
		}
		if keyword != "" && !containsKeyword(task.Title, task.Description, keyword) {
			continue
		}
		filtered = append(filtered, task)
	}
	return filtered
}

func filterBugs(bugs []domain.Bug, r *http.Request) []domain.Bug {
	return filterBugsForUser(bugs, r, 0)
}

func filterBugsForUser(bugs []domain.Bug, r *http.Request, currentUserID int64) []domain.Bug {
	query := r.URL.Query()
	status := strings.TrimSpace(query.Get("status"))
	severity := strings.TrimSpace(query.Get("severity"))
	priority := strings.TrimSpace(query.Get("priority"))
	assigneeID := queryInt64(query.Get("assignee_id"))
	relatedTaskID := queryInt64(query.Get("related_task_id"))
	relatedTestCaseID := queryInt64(query.Get("related_test_case_id"))
	verifyByMe := query.Get("verify_by_me") == "1" || strings.EqualFold(query.Get("verify_by_me"), "true")
	keyword := strings.ToLower(strings.TrimSpace(query.Get("q")))
	filtered := make([]domain.Bug, 0, len(bugs))
	for _, bug := range bugs {
		if verifyByMe && (bug.Status != domain.BugStatusFixed || bug.CreatedBy != currentUserID) {
			continue
		}
		if status != "" && bug.Status != status {
			continue
		}
		if severity != "" && bug.Severity != severity {
			continue
		}
		if priority != "" && bug.Priority != priority {
			continue
		}
		if assigneeID != 0 && bug.AssigneeID != assigneeID {
			continue
		}
		if relatedTaskID != 0 && bug.RelatedTaskID != relatedTaskID {
			continue
		}
		if relatedTestCaseID != 0 && bug.RelatedTestCaseID != relatedTestCaseID {
			continue
		}
		if keyword != "" && !containsKeyword(
			bug.Title,
			bugRichTextPlainText(bug.Description),
			bugRichTextPlainText(bug.ReproduceSteps),
			keyword,
		) {
			continue
		}
		filtered = append(filtered, bug)
	}
	return filtered
}

func filterTestCases(testCases []domain.TestCase, r *http.Request) []domain.TestCase {
	query := r.URL.Query()
	status := strings.TrimSpace(query.Get("status"))
	priority := strings.TrimSpace(query.Get("priority"))
	caseType := strings.TrimSpace(query.Get("case_type"))
	assigneeID := queryInt64(query.Get("assignee_id"))
	sourceTaskID := queryInt64(query.Get("source_task_id"))
	keyword := strings.ToLower(strings.TrimSpace(query.Get("q")))
	filtered := make([]domain.TestCase, 0, len(testCases))
	for _, testCase := range testCases {
		if status != "" && testCase.Status != status {
			continue
		}
		if priority != "" && testCase.Priority != priority {
			continue
		}
		if caseType != "" && testCase.CaseType != caseType {
			continue
		}
		if assigneeID != 0 && testCase.AssigneeID != assigneeID {
			continue
		}
		if sourceTaskID != 0 && testCase.SourceTaskID != sourceTaskID {
			continue
		}
		if keyword != "" && !containsKeyword(testCase.Title, testCase.Precondition, keyword) {
			continue
		}
		filtered = append(filtered, testCase)
	}
	return filtered
}

func queryInt64(value string) int64 {
	parsed, _ := strconv.ParseInt(strings.TrimSpace(value), 10, 64)
	return parsed
}

func containsKeyword(values ...string) bool {
	if len(values) == 0 {
		return false
	}
	keyword := values[len(values)-1]
	for _, value := range values[:len(values)-1] {
		if strings.Contains(strings.ToLower(value), keyword) {
			return true
		}
	}
	return false
}

func DefaultFrontendDir() string {
	candidates := []string{
		os.Getenv("FRONTEND_DIR"),
		filepath.Join("..", "frontend"),
		"frontend",
	}
	for _, candidate := range candidates {
		if candidate == "" {
			continue
		}
		if info, err := os.Stat(candidate); err == nil && info.IsDir() {
			return candidate
		}
	}
	return ""
}

// ── Permissions ───────────────────────────────────────────────────────────

func (app *App) permissions(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"permissions": store.PermissionCatalog, "rules": store.PermissionPolicies})
}

// swaggerUIHTML is a minimal Swagger UI page served at /api/v1/docs.
const swaggerUIHTML = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <title>项目管理系统 API 文档</title>
  <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css">
  <style>html{box-sizing:border-box;overflow:-moz-scrollbars-vertical;overflow-y:scroll}*,:after,:before{box-sizing:inherit}body{margin:0;background:#fafafa}.swagger-ui .topbar{display:none}</style>
</head>
<body>
  <div id="swagger-ui"></div>
  <script src="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js" crossorigin></script>
  <script>
    SwaggerUIBundle({
      url: "/api/v1/openapi.json",
      dom_id: "#swagger-ui",
      deepLinking: true,
      presets: [SwaggerUIBundle.presets.apis, SwaggerUIBundle.SwaggerUIStandalonePreset],
      layout: "BaseLayout",
      defaultModelsExpandDepth: -1,
      docExpansion: "list",
    });
  </script>
</body>
</html>`
