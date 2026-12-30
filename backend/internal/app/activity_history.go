package app

import (
	"net/http"
	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
	"strconv"
	"time"
)

func (app *App) activityHistory(w http.ResponseWriter, r *http.Request) {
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
	filter := store.ActivityPageFilter{Limit: 50, ViewerID: user.ID}
	if project.ID > 0 {
		filter.ProjectIDs = []int64{project.ID}
	} else {
		for _, p := range app.store.ListVisibleProjects(user) {
			filter.ProjectIDs = append(filter.ProjectIDs, p.ID)
		}
	}
	query := r.URL.Query()
	filter.TargetType = query.Get("type")
	switch filter.TargetType {
	case "", "task", "bug", "document", "test_case", "ai_generation_job", "project", "module", "version", "test_run", "test_run_result":
	default:
		writeError(w, http.StatusBadRequest, "invalid activity type")
		return
	}
	if raw := query.Get("before_id"); raw != "" {
		id, err := strconv.ParseInt(raw, 10, 64)
		if err != nil || id < 1 {
			writeError(w, http.StatusBadRequest, "invalid activity cursor")
			return
		}
		filter.BeforeID = id
	}
	zone := time.FixedZone("Asia/Shanghai", 8*60*60)
	if raw := query.Get("from"); raw != "" {
		date, err := time.ParseInLocation("2006-01-02", raw, zone)
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid start date")
			return
		}
		filter.From = date
	}
	if raw := query.Get("to"); raw != "" {
		date, err := time.ParseInLocation("2006-01-02", raw, zone)
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid end date")
			return
		}
		filter.Until = date.AddDate(0, 0, 1)
	}
	if !filter.From.IsZero() && !filter.Until.IsZero() && !filter.From.Before(filter.Until) {
		writeError(w, http.StatusBadRequest, "end date must not precede start date")
		return
	}
	page, err := app.store.ListActivityPage(filter)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "activity history could not be loaded")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"activity_logs": app.projectActivityPageDetails(page.Logs),
		"next_cursor":   page.NextCursor, "has_more": page.HasMore,
	})
}

// Enrich only the requested page, without loading the project's complete history.
// Group by project and target type so attachments can never cross project boundaries.
func (app *App) projectActivityPageDetails(logs []domain.ActivityLog) []taskActivityLog {
	type scope struct {
		projectID  int64
		targetType string
	}
	groups := make(map[scope][]domain.ActivityLog)
	for _, log := range logs {
		key := scope{log.ProjectID, log.TargetType}
		groups[key] = append(groups[key], log)
	}
	users := make(map[int64]domain.User)
	if len(logs) > 0 {
		for _, user := range app.store.ListUserSummaries() {
			users[user.ID] = user
		}
	}
	details := make(map[int64]taskActivityLog)
	for key, entries := range groups {
		titles := make(map[int64]string)
		for _, target := range app.store.ListActivityTargets(key.projectID, key.targetType) {
			titles[target.ID] = target.Title
		}
		needComments, needAttachments := false, false
		for _, log := range entries {
			needComments = needComments || log.Action == "commented"
			needAttachments = needAttachments || (log.Action == "attached" && key.targetType != "document")
		}
		comments := make(map[int64]domain.Comment)
		if needComments {
			comments = assignActivityComments(entries, app.store.ListProjectComments(key.projectID, key.targetType), key.targetType)
		}
		attachments := make(map[int64][]domain.Attachment)
		if needAttachments {
			for _, attachment := range app.store.ListProjectAttachments(key.projectID, key.targetType) {
				attachments[attachment.TargetID] = append(attachments[attachment.TargetID], attachment)
			}
		}
		for _, log := range entries {
			actor := taskActivityActor{ID: log.ActorID, DisplayName: activityMemberName(log.ActorID, users)}
			title := titles[log.TargetID]
			if title == "" && log.Action == "deleted" {
				title = log.OldValue
			}
			comment := comments[log.ID]
			details[log.ID] = taskActivityLog{ActivityLog: log, Actor: actor, TargetTitle: title,
				Attachment: taskActivityAttachment(log, attachments[log.TargetID]), CommentID: comment.ID, CommentAttachments: comment.Attachments,
				OldValueLabel: taskActivityValueLabel(log.Action, log.OldValue, users), NewValueLabel: taskActivityValueLabel(log.Action, log.NewValue, users)}
		}
	}
	result := make([]taskActivityLog, 0, len(logs))
	for _, log := range logs {
		result = append(result, details[log.ID])
	}
	return result
}
