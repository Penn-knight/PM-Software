package store

import (
	"encoding/json"
	"fmt"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"time"

	"project-management-system/backend/internal/domain"
)

type CalendarEventStore interface {
	ListCalendarEvents(projectID int64, actor domain.User) ([]domain.CalendarEvent, error)
	CreateCalendarEvent(input CreateCalendarEventInput, actor domain.User) (domain.CalendarEvent, error)
	UpdateCalendarEvent(projectID, eventID int64, input UpdateCalendarEventInput, actor domain.User) (domain.CalendarEvent, error)
	DeleteCalendarEvent(projectID, eventID int64, actor domain.User) error
	ListProjectCalendars(projectID int64, actor domain.User) ([]domain.ProjectCalendar, error)
	CreateProjectCalendar(input CreateProjectCalendarInput, actor domain.User) (domain.ProjectCalendar, error)
	UpdateProjectCalendar(projectID, calendarID int64, input UpdateProjectCalendarInput, actor domain.User) (domain.ProjectCalendar, error)
	DeleteProjectCalendar(projectID, calendarID int64, actor domain.User) error
}

type CreateCalendarEventInput struct {
	ProjectID      int64
	CalendarID     int64
	Title          string
	Icon           string
	Category       string
	AllDay         bool
	EventDate      string
	EndDate        string
	StartMinute    int
	EndMinute      int
	RepeatRule     string
	Color          string
	Visibility     string
	Bucket         string
	Completed      bool
	ParticipantIDs []int64
	ActionLabel    string
	ActionURL      string
	ActionTone     string
	LinkedType     string
	LinkedID       int64
	ReminderMin    int
	Reminders      []int
	Attachments    []domain.CalendarAttachment
	Notes          string
}

type UpdateCalendarEventInput struct {
	CalendarID     *int64
	Title          *string
	Icon           *string
	Category       *string
	AllDay         *bool
	EventDate      *string
	EndDate        *string
	StartMinute    *int
	EndMinute      *int
	RepeatRule     *string
	Color          *string
	Visibility     *string
	Bucket         *string
	Completed      *bool
	ParticipantIDs *[]int64
	ActionLabel    *string
	ActionURL      *string
	ActionTone     *string
	LinkedType     *string
	LinkedID       *int64
	ReminderMin    *int
	Reminders      *[]int
	Attachments    *[]domain.CalendarAttachment
	Notes          *string
}

var (
	validCalendarCategories = map[string]bool{"event": true, "todo": true, "personal": true}
	validCalendarBuckets    = map[string]bool{"": true, "this_week": true, "this_month": true, "unscheduled": true, "personal": true}
	validCalendarTones      = map[string]bool{"": true, "blue": true, "orange": true}
	validCalendarLinks      = map[string]bool{"": true, "task": true, "bug": true, "testcase": true}
	validCalendarRepeats    = map[string]bool{"": true, "none": true, "daily": true, "weekly": true, "weekday": true, "monthly": true}
	validCalendarVisibility = map[string]bool{"": true, "default": true, "public": true, "private": true}
)

func normalizeCalendarDate(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", nil
	}
	parsed, err := time.Parse("2006-01-02", trimmed)
	if err != nil || parsed.Format("2006-01-02") != trimmed {
		return "", fmt.Errorf("%w: event_date must be YYYY-MM-DD", ErrInvalidState)
	}
	return trimmed, nil
}

func normalizeCalendarActionURL(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", nil
	}
	parsed, err := url.Parse(trimmed)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		return "", fmt.Errorf("%w: action_url must be a valid http or https URL", ErrInvalidState)
	}
	return trimmed, nil
}

func normalizeParticipantIDs(ids []int64) []int64 {
	if len(ids) == 0 {
		return []int64{}
	}
	seen := make(map[int64]bool, len(ids))
	out := make([]int64, 0, len(ids))
	for _, id := range ids {
		if id > 0 && !seen[id] {
			seen[id] = true
			out = append(out, id)
		}
	}
	return out
}

func normalizeAndValidateCalendarEvent(ev *domain.CalendarEvent) error {
	ev.Title = strings.TrimSpace(ev.Title)
	if ev.Title == "" {
		return fmt.Errorf("%w: title is required", ErrInvalidState)
	}
	if len([]rune(ev.Title)) > 200 {
		return fmt.Errorf("%w: title is too long", ErrInvalidState)
	}
	ev.Icon = strings.TrimSpace(ev.Icon)
	if ev.Icon == "" {
		ev.Icon = "📅"
	}
	if len([]rune(ev.Icon)) > 8 {
		ev.Icon = string([]rune(ev.Icon)[:8])
	}
	ev.Category = strings.TrimSpace(ev.Category)
	if ev.Category == "" {
		ev.Category = "event"
	}
	if !validCalendarCategories[ev.Category] {
		return fmt.Errorf("%w: invalid category", ErrInvalidState)
	}
	ev.Bucket = strings.TrimSpace(ev.Bucket)
	if !validCalendarBuckets[ev.Bucket] {
		return fmt.Errorf("%w: invalid bucket", ErrInvalidState)
	}
	if ev.Category == "personal" {
		ev.Bucket = "personal"
	}
	dateStr, err := normalizeCalendarDate(ev.EventDate)
	if err != nil {
		return err
	}
	ev.EventDate = dateStr
	endDateStr, err := normalizeCalendarDate(ev.EndDate)
	if err != nil {
		return err
	}
	if endDateStr == "" {
		endDateStr = ev.EventDate
	}
	if ev.EventDate != "" && endDateStr != "" && endDateStr < ev.EventDate {
		return fmt.Errorf("%w: end_date cannot be before event_date", ErrInvalidState)
	}
	ev.EndDate = endDateStr
	ev.RepeatRule = strings.TrimSpace(strings.ToLower(ev.RepeatRule))
	if !validCalendarRepeats[ev.RepeatRule] {
		return fmt.Errorf("%w: invalid repeat_rule", ErrInvalidState)
	}
	if ev.RepeatRule == "" {
		ev.RepeatRule = "none"
	}
	ev.Color = strings.TrimSpace(ev.Color)
	if ev.Color != "" {
		if !validCalendarHexColor.MatchString(ev.Color) {
			return fmt.Errorf("%w: invalid event color", ErrInvalidState)
		}
		ev.Color = strings.ToUpper(ev.Color)
	}
	ev.Visibility = strings.TrimSpace(strings.ToLower(ev.Visibility))
	if !validCalendarVisibility[ev.Visibility] {
		return fmt.Errorf("%w: invalid visibility", ErrInvalidState)
	}
	if ev.Visibility == "" {
		if ev.Category == "personal" || ev.Bucket == "personal" {
			ev.Visibility = "private"
		} else {
			ev.Visibility = "default"
		}
	}
	if ev.Visibility == "private" {
		ev.Category = "personal"
		ev.Bucket = "personal"
	}
	if ev.EventDate != "" && !ev.AllDay {
		sameDay := ev.EndDate == "" || ev.EndDate == ev.EventDate
		if ev.StartMinute < 0 || ev.StartMinute >= 1440 || ev.EndMinute < 0 || ev.EndMinute > 1440 || (sameDay && ev.EndMinute <= ev.StartMinute) {
			return fmt.Errorf("%w: invalid start_minute or end_minute", ErrInvalidState)
		}
	} else if ev.AllDay || ev.EventDate == "" {
		if ev.StartMinute < 0 {
			ev.StartMinute = 0
		}
		if ev.EndMinute < 0 || ev.EndMinute > 1440 {
			ev.EndMinute = 0
		}
	}
	ev.ActionLabel = strings.TrimSpace(ev.ActionLabel)
	if len([]rune(ev.ActionLabel)) > 60 {
		return fmt.Errorf("%w: action_label is too long", ErrInvalidState)
	}
	cleanURL, err := normalizeCalendarActionURL(ev.ActionURL)
	if err != nil {
		return err
	}
	ev.ActionURL = cleanURL
	ev.ActionTone = strings.TrimSpace(ev.ActionTone)
	if !validCalendarTones[ev.ActionTone] {
		return fmt.Errorf("%w: invalid action_tone", ErrInvalidState)
	}
	if ev.ActionTone == "" {
		ev.ActionTone = "blue"
	}
	ev.LinkedType = strings.TrimSpace(ev.LinkedType)
	if !validCalendarLinks[ev.LinkedType] {
		return fmt.Errorf("%w: invalid linked_type", ErrInvalidState)
	}
	if ev.LinkedType == "" || ev.LinkedID <= 0 {
		ev.LinkedType = ""
		ev.LinkedID = 0
	}
	if ev.ReminderMin < 0 || ev.ReminderMin > 10080 {
		return fmt.Errorf("%w: invalid reminder_min", ErrInvalidState)
	}
	if len(ev.Reminders) > 0 {
		seenRem := map[int]bool{}
		cleanRem := make([]int, 0, len(ev.Reminders))
		for _, m := range ev.Reminders {
			if m < 0 || m > 10080 {
				return fmt.Errorf("%w: invalid reminder value", ErrInvalidState)
			}
			if !seenRem[m] {
				seenRem[m] = true
				cleanRem = append(cleanRem, m)
			}
			if len(cleanRem) >= 5 {
				break
			}
		}
		ev.Reminders = cleanRem
		ev.ReminderMin = cleanRem[0]
	} else if ev.ReminderMin > 0 {
		ev.Reminders = []int{ev.ReminderMin}
	} else {
		ev.Reminders = []int{}
	}
	cleanAtts := make([]domain.CalendarAttachment, 0, len(ev.Attachments))
	for _, att := range ev.Attachments {
		name := strings.TrimSpace(att.Name)
		if name == "" {
			continue
		}
		if len([]rune(name)) > 200 {
			name = string([]rune(name)[:200])
		}
		attURL := strings.TrimSpace(att.URL)
		if attURL != "" && !strings.HasPrefix(attURL, "/api/v1/attachments/") {
			if _, err := normalizeCalendarActionURL(attURL); err != nil {
				return fmt.Errorf("%w: invalid attachment url", ErrInvalidState)
			}
		}
		cleanAtts = append(cleanAtts, domain.CalendarAttachment{
			ID:   att.ID,
			Name: name,
			Size: att.Size,
			URL:  attURL,
		})
		if len(cleanAtts) >= 20 {
			break
		}
	}
	ev.Attachments = cleanAtts
	ev.Notes = strings.TrimSpace(ev.Notes)
	if len([]rune(ev.Notes)) > 2000 {
		return fmt.Errorf("%w: notes is too long", ErrInvalidState)
	}
	ev.ParticipantIDs = normalizeParticipantIDs(ev.ParticipantIDs)
	return nil
}

func cloneCalendarEvent(ev domain.CalendarEvent) domain.CalendarEvent {
	cp := ev
	if ev.ParticipantIDs != nil {
		cp.ParticipantIDs = append([]int64(nil), ev.ParticipantIDs...)
	} else {
		cp.ParticipantIDs = []int64{}
	}
	if ev.Reminders != nil {
		cp.Reminders = append([]int(nil), ev.Reminders...)
	} else {
		cp.Reminders = []int{}
	}
	if ev.Attachments != nil {
		cp.Attachments = append([]domain.CalendarAttachment(nil), ev.Attachments...)
	} else {
		cp.Attachments = []domain.CalendarAttachment{}
	}
	return cp
}

func calendarEventVisibleTo(ev domain.CalendarEvent, actor domain.User) bool {
	if ev.Category == "personal" || ev.Bucket == "personal" || ev.Visibility == "private" {
		return ev.CreatedBy == actor.ID
	}
	return true
}

func sortCalendarEvents(items []domain.CalendarEvent) {
	sort.Slice(items, func(i, j int) bool {
		if items[i].EventDate != items[j].EventDate {
			if items[i].EventDate == "" {
				return false
			}
			if items[j].EventDate == "" {
				return true
			}
			return items[i].EventDate < items[j].EventDate
		}
		if items[i].AllDay != items[j].AllDay {
			return items[i].AllDay
		}
		if items[i].StartMinute != items[j].StartMinute {
			return items[i].StartMinute < items[j].StartMinute
		}
		return items[i].ID < items[j].ID
	})
}

// ── MemoryStore Implementation ──────────────────────────────────────────────

func (s *MemoryStore) ListCalendarEvents(projectID int64, actor domain.User) ([]domain.CalendarEvent, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if !s.canViewProjectLocked(actor, projectID) {
		return nil, ErrUnauthorized
	}
	result := make([]domain.CalendarEvent, 0)
	for _, ev := range s.calendarEvents {
		if ev.ProjectID != projectID {
			continue
		}
		if !calendarEventVisibleTo(ev, actor) {
			continue
		}
		if ev.CalendarID > 0 {
			cal, ok := s.projectCalendars[ev.CalendarID]
			if !ok || cal.ProjectID != projectID || !projectCalendarVisibleTo(cal, actor) {
				continue
			}
		}
		result = append(result, cloneCalendarEvent(ev))
	}
	sortCalendarEvents(result)
	return result, nil
}

func (s *MemoryStore) CreateCalendarEvent(input CreateCalendarEventInput, actor domain.User) (domain.CalendarEvent, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.canViewProjectLocked(actor, input.ProjectID) {
		return domain.CalendarEvent{}, ErrUnauthorized
	}
	now := time.Now().UTC()
	if s.calendarEvents == nil {
		s.calendarEvents = make(map[int64]domain.CalendarEvent)
	}
	if input.CalendarID < 0 {
		return domain.CalendarEvent{}, fmt.Errorf("%w: invalid calendar_id", ErrInvalidState)
	}
	if input.CalendarID > 0 {
		cal, ok := s.projectCalendars[input.CalendarID]
		if !ok || cal.ProjectID != input.ProjectID {
			return domain.CalendarEvent{}, ErrNotFound
		}
		if !projectCalendarWritableBy(cal, actor) {
			return domain.CalendarEvent{}, ErrUnauthorized
		}
	}
	s.nextCalendarEventID++
	ev := domain.CalendarEvent{
		ID:             s.nextCalendarEventID,
		ProjectID:      input.ProjectID,
		CalendarID:     input.CalendarID,
		Title:          input.Title,
		Icon:           input.Icon,
		Category:       input.Category,
		AllDay:         input.AllDay,
		EventDate:      input.EventDate,
		EndDate:        input.EndDate,
		StartMinute:    input.StartMinute,
		EndMinute:      input.EndMinute,
		RepeatRule:     input.RepeatRule,
		Color:          input.Color,
		Visibility:     input.Visibility,
		Bucket:         input.Bucket,
		Completed:      input.Completed,
		ParticipantIDs: input.ParticipantIDs,
		ActionLabel:    input.ActionLabel,
		ActionURL:      input.ActionURL,
		ActionTone:     input.ActionTone,
		LinkedType:     input.LinkedType,
		LinkedID:       input.LinkedID,
		ReminderMin:    input.ReminderMin,
		Reminders:      input.Reminders,
		Attachments:    input.Attachments,
		Notes:          input.Notes,
		CreatedBy:      actor.ID,
		CreatedAt:      now,
		UpdatedAt:      now,
	}
	if err := normalizeAndValidateCalendarEvent(&ev); err != nil {
		s.nextCalendarEventID--
		return domain.CalendarEvent{}, err
	}
	s.calendarEvents[ev.ID] = cloneCalendarEvent(ev)
	return cloneCalendarEvent(ev), nil
}

func (s *MemoryStore) UpdateCalendarEvent(projectID, eventID int64, input UpdateCalendarEventInput, actor domain.User) (domain.CalendarEvent, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.canViewProjectLocked(actor, projectID) {
		return domain.CalendarEvent{}, ErrUnauthorized
	}
	existing, ok := s.calendarEvents[eventID]
	if !ok || existing.ProjectID != projectID {
		return domain.CalendarEvent{}, ErrNotFound
	}
	if !calendarEventVisibleTo(existing, actor) {
		return domain.CalendarEvent{}, ErrUnauthorized
	}
	if existing.CalendarID > 0 {
		cal, ok := s.projectCalendars[existing.CalendarID]
		if ok && cal.ProjectID == projectID && !projectCalendarWritableBy(cal, actor) {
			return domain.CalendarEvent{}, ErrUnauthorized
		}
	}
	updated := applyCalendarEventPatch(existing, input)
	if updated.CalendarID < 0 {
		return domain.CalendarEvent{}, fmt.Errorf("%w: invalid calendar_id", ErrInvalidState)
	}
	if updated.CalendarID > 0 {
		cal, ok := s.projectCalendars[updated.CalendarID]
		if !ok || cal.ProjectID != projectID {
			return domain.CalendarEvent{}, ErrNotFound
		}
		if !projectCalendarWritableBy(cal, actor) {
			return domain.CalendarEvent{}, ErrUnauthorized
		}
	}
	if err := normalizeAndValidateCalendarEvent(&updated); err != nil {
		return domain.CalendarEvent{}, err
	}
	updated.UpdatedAt = time.Now().UTC()
	s.calendarEvents[eventID] = cloneCalendarEvent(updated)
	return cloneCalendarEvent(updated), nil
}

func (s *MemoryStore) DeleteCalendarEvent(projectID, eventID int64, actor domain.User) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.canViewProjectLocked(actor, projectID) {
		return ErrUnauthorized
	}
	existing, ok := s.calendarEvents[eventID]
	if !ok || existing.ProjectID != projectID {
		return ErrNotFound
	}
	if !calendarEventVisibleTo(existing, actor) {
		return ErrUnauthorized
	}
	if existing.CalendarID > 0 {
		cal, ok := s.projectCalendars[existing.CalendarID]
		if ok && cal.ProjectID == projectID && !projectCalendarWritableBy(cal, actor) {
			return ErrUnauthorized
		}
	}
	delete(s.calendarEvents, eventID)
	return nil
}

func applyCalendarEventPatch(existing domain.CalendarEvent, input UpdateCalendarEventInput) domain.CalendarEvent {
	updated := cloneCalendarEvent(existing)
	if input.CalendarID != nil {
		updated.CalendarID = *input.CalendarID
	}
	if input.Title != nil {
		updated.Title = *input.Title
	}
	if input.Icon != nil {
		updated.Icon = *input.Icon
	}
	if input.Category != nil {
		updated.Category = *input.Category
	}
	if input.AllDay != nil {
		updated.AllDay = *input.AllDay
	}
	if input.EventDate != nil {
		prevStart := existing.EventDate
		prevEnd := existing.EndDate
		updated.EventDate = *input.EventDate
		if input.EndDate == nil {
			if prevEnd == "" || prevEnd == prevStart {
				updated.EndDate = updated.EventDate
			} else if prevStart != "" && updated.EventDate != "" {
				if t0, err0 := time.Parse("2006-01-02", prevStart); err0 == nil {
					if t1, err1 := time.Parse("2006-01-02", prevEnd); err1 == nil {
						if tn, errn := time.Parse("2006-01-02", updated.EventDate); errn == nil {
							updated.EndDate = tn.Add(t1.Sub(t0)).Format("2006-01-02")
						}
					}
				}
			}
		}
	}
	if input.EndDate != nil {
		updated.EndDate = *input.EndDate
	}
	if input.StartMinute != nil {
		updated.StartMinute = *input.StartMinute
	}
	if input.EndMinute != nil {
		updated.EndMinute = *input.EndMinute
	}
	if input.RepeatRule != nil {
		updated.RepeatRule = *input.RepeatRule
	}
	if input.Color != nil {
		updated.Color = *input.Color
	}
	if input.Visibility != nil {
		updated.Visibility = *input.Visibility
	}
	if input.Bucket != nil {
		updated.Bucket = *input.Bucket
	}
	if input.Completed != nil {
		updated.Completed = *input.Completed
	}
	if input.ParticipantIDs != nil {
		updated.ParticipantIDs = append([]int64(nil), (*input.ParticipantIDs)...)
	}
	if input.ActionLabel != nil {
		updated.ActionLabel = *input.ActionLabel
	}
	if input.ActionURL != nil {
		updated.ActionURL = *input.ActionURL
	}
	if input.ActionTone != nil {
		updated.ActionTone = *input.ActionTone
	}
	if input.LinkedType != nil {
		updated.LinkedType = *input.LinkedType
	}
	if input.LinkedID != nil {
		updated.LinkedID = *input.LinkedID
	}
	if input.ReminderMin != nil {
		updated.ReminderMin = *input.ReminderMin
	}
	if input.Reminders != nil {
		updated.Reminders = append([]int(nil), (*input.Reminders)...)
	}
	if input.Attachments != nil {
		updated.Attachments = append([]domain.CalendarAttachment(nil), (*input.Attachments)...)
	}
	if input.Notes != nil {
		updated.Notes = *input.Notes
	}
	return updated
}

// ── MySQLCLIStore Implementation ────────────────────────────────────────────

const ensureCalendarEventsTableSQL = `CREATE TABLE IF NOT EXISTS project_calendar_events (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  project_id BIGINT NOT NULL,
  calendar_id BIGINT NOT NULL DEFAULT 0,
  title VARCHAR(255) NOT NULL,
  icon VARCHAR(16) NOT NULL DEFAULT '📅',
  category VARCHAR(24) NOT NULL DEFAULT 'event',
  all_day TINYINT(1) NOT NULL DEFAULT 0,
  event_date VARCHAR(16) NOT NULL DEFAULT '',
  end_date VARCHAR(16) NOT NULL DEFAULT '',
  start_minute INT NOT NULL DEFAULT 0,
  end_minute INT NOT NULL DEFAULT 0,
  repeat_rule VARCHAR(24) NOT NULL DEFAULT 'none',
  color VARCHAR(16) NOT NULL DEFAULT '',
  visibility VARCHAR(24) NOT NULL DEFAULT 'default',
  bucket VARCHAR(24) NOT NULL DEFAULT '',
  completed TINYINT(1) NOT NULL DEFAULT 0,
  participant_ids JSON NOT NULL,
  action_label VARCHAR(80) NOT NULL DEFAULT '',
  action_url VARCHAR(512) NOT NULL DEFAULT '',
  action_tone VARCHAR(16) NOT NULL DEFAULT 'blue',
  linked_type VARCHAR(24) NOT NULL DEFAULT '',
  linked_id BIGINT NOT NULL DEFAULT 0,
  reminder_min INT NOT NULL DEFAULT 0,
  reminders_json JSON NULL,
  attachments_json JSON NULL,
  notes TEXT NOT NULL,
  created_by BIGINT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY ix_project_calendar_date (project_id, event_date),
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`

func (s *MySQLCLIStore) ensureCalendarEventsTable() error {
	var ensureErr error
	s.calendarEventsTableOnce.Do(func() {
		ensureErr = s.execOnly(ensureCalendarEventsTableSQL)
		if ensureErr != nil {
			return
		}
		alters := []string{
			"ALTER TABLE project_calendar_events ADD COLUMN calendar_id BIGINT NOT NULL DEFAULT 0 AFTER project_id",
			"ALTER TABLE project_calendar_events ADD COLUMN end_date VARCHAR(16) NOT NULL DEFAULT '' AFTER event_date",
			"ALTER TABLE project_calendar_events ADD COLUMN repeat_rule VARCHAR(24) NOT NULL DEFAULT 'none' AFTER end_minute",
			"ALTER TABLE project_calendar_events ADD COLUMN color VARCHAR(16) NOT NULL DEFAULT '' AFTER repeat_rule",
			"ALTER TABLE project_calendar_events ADD COLUMN visibility VARCHAR(24) NOT NULL DEFAULT 'default' AFTER color",
			"ALTER TABLE project_calendar_events ADD COLUMN reminders_json JSON NULL AFTER reminder_min",
			"ALTER TABLE project_calendar_events ADD COLUMN attachments_json JSON NULL AFTER reminders_json",
		}
		for _, stmt := range alters {
			if err := s.execOnly(stmt); err != nil {
				if !strings.Contains(strings.ToLower(err.Error()), "duplicate column") {
					ensureErr = err
					return
				}
			}
		}
	})
	return ensureErr
}

func calendarEventFromRow(row map[string]string) domain.CalendarEvent {
	var participants []int64
	if raw := strings.TrimSpace(row["participant_ids"]); raw != "" && raw != "NULL" {
		_ = json.Unmarshal([]byte(raw), &participants)
	}
	if participants == nil {
		participants = []int64{}
	}
	var reminders []int
	if raw := strings.TrimSpace(row["reminders_json"]); raw != "" && raw != "NULL" {
		_ = json.Unmarshal([]byte(raw), &reminders)
	}
	remMin := int(toInt64(row["reminder_min"]))
	if len(reminders) == 0 && remMin > 0 {
		reminders = []int{remMin}
	}
	if reminders == nil {
		reminders = []int{}
	}
	var attachments []domain.CalendarAttachment
	if raw := strings.TrimSpace(row["attachments_json"]); raw != "" && raw != "NULL" {
		_ = json.Unmarshal([]byte(raw), &attachments)
	}
	if attachments == nil {
		attachments = []domain.CalendarAttachment{}
	}
	endDate := row["end_date"]
	if endDate == "" {
		endDate = row["event_date"]
	}
	repeatRule := row["repeat_rule"]
	if repeatRule == "" {
		repeatRule = "none"
	}
	visibility := row["visibility"]
	if visibility == "" {
		visibility = "default"
	}
	return domain.CalendarEvent{
		ID:             toInt64(row["id"]),
		ProjectID:      toInt64(row["project_id"]),
		CalendarID:     toInt64(row["calendar_id"]),
		Title:          row["title"],
		Icon:           row["icon"],
		Category:       row["category"],
		AllDay:         row["all_day"] == "1" || strings.EqualFold(row["all_day"], "true"),
		EventDate:      row["event_date"],
		EndDate:        endDate,
		StartMinute:    int(toInt64(row["start_minute"])),
		EndMinute:      int(toInt64(row["end_minute"])),
		RepeatRule:     repeatRule,
		Color:          row["color"],
		Visibility:     visibility,
		Bucket:         row["bucket"],
		Completed:      row["completed"] == "1" || strings.EqualFold(row["completed"], "true"),
		ParticipantIDs: participants,
		ActionLabel:    row["action_label"],
		ActionURL:      row["action_url"],
		ActionTone:     row["action_tone"],
		LinkedType:     row["linked_type"],
		LinkedID:       toInt64(row["linked_id"]),
		ReminderMin:    remMin,
		Reminders:      reminders,
		Attachments:    attachments,
		Notes:          row["notes"],
		CreatedBy:      toInt64(row["created_by"]),
		CreatedAt:      parseMySQLTime(row["created_at"]),
		UpdatedAt:      parseMySQLTime(row["updated_at"]),
	}
}

func parseMySQLTime(raw string) time.Time {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || trimmed == "NULL" {
		return time.Time{}
	}
	for _, layout := range []string{time.RFC3339, "2006-01-02 15:04:05", "2006-01-02T15:04:05Z"} {
		if t, err := time.Parse(layout, trimmed); err == nil {
			return t.UTC()
		}
	}
	return time.Time{}
}

func boolToTinyInt(v bool) int {
	if v {
		return 1
	}
	return 0
}

func (s *MySQLCLIStore) ListCalendarEvents(projectID int64, actor domain.User) ([]domain.CalendarEvent, error) {
	if !s.CanViewProject(actor, projectID) {
		return nil, ErrUnauthorized
	}
	if err := s.ensureCalendarEventsTable(); err != nil {
		return nil, err
	}
	query := fmt.Sprintf(`SELECT id, project_id, calendar_id, title, icon, category, all_day, event_date, end_date, start_minute, end_minute,
		repeat_rule, color, visibility, bucket, completed, participant_ids, action_label, action_url, action_tone, linked_type, linked_id,
		reminder_min, reminders_json, attachments_json, notes, created_by, created_at, updated_at
		FROM project_calendar_events
		WHERE project_id = %d AND ((category <> 'personal' AND bucket <> 'personal' AND visibility <> 'private') OR created_by = %d)
		ORDER BY CASE WHEN event_date = '' THEN 1 ELSE 0 END, event_date ASC, all_day DESC, start_minute ASC, id ASC`,
		projectID, actor.ID)
	rows, err := s.queryRows(query)
	if err != nil {
		return nil, err
	}
	visibleCalendars := map[int64]bool{}
	if cals, err := s.ListProjectCalendars(projectID, actor); err == nil {
		for _, cal := range cals {
			visibleCalendars[cal.ID] = true
		}
	}
	items := make([]domain.CalendarEvent, 0, len(rows))
	for _, row := range rows {
		ev := calendarEventFromRow(row)
		if ev.CalendarID > 0 && !visibleCalendars[ev.CalendarID] {
			continue
		}
		items = append(items, ev)
	}
	return items, nil
}

func (s *MySQLCLIStore) CreateCalendarEvent(input CreateCalendarEventInput, actor domain.User) (domain.CalendarEvent, error) {
	if !s.CanViewProject(actor, input.ProjectID) {
		return domain.CalendarEvent{}, ErrUnauthorized
	}
	if err := s.ensureCalendarEventsTable(); err != nil {
		return domain.CalendarEvent{}, err
	}
	if input.CalendarID < 0 {
		return domain.CalendarEvent{}, fmt.Errorf("%w: invalid calendar_id", ErrInvalidState)
	}
	if input.CalendarID > 0 {
		cal, err := s.findProjectCalendarByID(input.ProjectID, input.CalendarID)
		if err != nil {
			return domain.CalendarEvent{}, err
		}
		if !projectCalendarWritableBy(cal, actor) {
			return domain.CalendarEvent{}, ErrUnauthorized
		}
	}
	ev := domain.CalendarEvent{
		ProjectID:      input.ProjectID,
		CalendarID:     input.CalendarID,
		Title:          input.Title,
		Icon:           input.Icon,
		Category:       input.Category,
		AllDay:         input.AllDay,
		EventDate:      input.EventDate,
		EndDate:        input.EndDate,
		StartMinute:    input.StartMinute,
		EndMinute:      input.EndMinute,
		RepeatRule:     input.RepeatRule,
		Color:          input.Color,
		Visibility:     input.Visibility,
		Bucket:         input.Bucket,
		Completed:      input.Completed,
		ParticipantIDs: input.ParticipantIDs,
		ActionLabel:    input.ActionLabel,
		ActionURL:      input.ActionURL,
		ActionTone:     input.ActionTone,
		LinkedType:     input.LinkedType,
		LinkedID:       input.LinkedID,
		ReminderMin:    input.ReminderMin,
		Reminders:      input.Reminders,
		Attachments:    input.Attachments,
		Notes:          input.Notes,
		CreatedBy:      actor.ID,
	}
	if err := normalizeAndValidateCalendarEvent(&ev); err != nil {
		return domain.CalendarEvent{}, err
	}
	partBytes, _ := json.Marshal(ev.ParticipantIDs)
	remBytes, _ := json.Marshal(ev.Reminders)
	attBytes, _ := json.Marshal(ev.Attachments)
	insertSQL := fmt.Sprintf(`INSERT INTO project_calendar_events
		(project_id, calendar_id, title, icon, category, all_day, event_date, end_date, start_minute, end_minute,
		 repeat_rule, color, visibility, bucket, completed,
		 participant_ids, action_label, action_url, action_tone, linked_type, linked_id, reminder_min, reminders_json, attachments_json, notes, created_by)
		VALUES (%d, %d, %s, %s, %s, %d, %s, %s, %d, %d, %s, %s, %s, %s, %d, %s, %s, %s, %s, %s, %d, %d, %s, %s, %s, %d); SELECT LAST_INSERT_ID() AS id;`,
		ev.ProjectID, ev.CalendarID, sqlString(ev.Title), sqlString(ev.Icon), sqlString(ev.Category), boolToTinyInt(ev.AllDay),
		sqlString(ev.EventDate), sqlString(ev.EndDate), ev.StartMinute, ev.EndMinute,
		sqlString(ev.RepeatRule), sqlString(ev.Color), sqlString(ev.Visibility), sqlString(ev.Bucket), boolToTinyInt(ev.Completed),
		sqlString(string(partBytes)), sqlString(ev.ActionLabel), sqlString(ev.ActionURL), sqlString(ev.ActionTone),
		sqlString(ev.LinkedType), ev.LinkedID, ev.ReminderMin, sqlString(string(remBytes)), sqlString(string(attBytes)), sqlString(ev.Notes), actor.ID)
	id, err := s.execInsert(insertSQL)
	if err != nil {
		return domain.CalendarEvent{}, err
	}
	return s.findCalendarEventByID(ev.ProjectID, id)
}

func (s *MySQLCLIStore) findCalendarEventByID(projectID, eventID int64) (domain.CalendarEvent, error) {
	rows, err := s.queryRows(fmt.Sprintf(`SELECT id, project_id, calendar_id, title, icon, category, all_day, event_date, end_date, start_minute, end_minute,
		repeat_rule, color, visibility, bucket, completed, participant_ids, action_label, action_url, action_tone, linked_type, linked_id,
		reminder_min, reminders_json, attachments_json, notes, created_by, created_at, updated_at
		FROM project_calendar_events WHERE id = %s AND project_id = %s LIMIT 1`,
		strconv.FormatInt(eventID, 10), strconv.FormatInt(projectID, 10)))
	if err != nil {
		return domain.CalendarEvent{}, err
	}
	if len(rows) == 0 {
		return domain.CalendarEvent{}, ErrNotFound
	}
	return calendarEventFromRow(rows[0]), nil
}

func (s *MySQLCLIStore) UpdateCalendarEvent(projectID, eventID int64, input UpdateCalendarEventInput, actor domain.User) (domain.CalendarEvent, error) {
	if !s.CanViewProject(actor, projectID) {
		return domain.CalendarEvent{}, ErrUnauthorized
	}
	if err := s.ensureCalendarEventsTable(); err != nil {
		return domain.CalendarEvent{}, err
	}
	existing, err := s.findCalendarEventByID(projectID, eventID)
	if err != nil {
		return domain.CalendarEvent{}, err
	}
	if !calendarEventVisibleTo(existing, actor) {
		return domain.CalendarEvent{}, ErrUnauthorized
	}
	if existing.CalendarID > 0 {
		if cal, err := s.findProjectCalendarByID(projectID, existing.CalendarID); err == nil && !projectCalendarWritableBy(cal, actor) {
			return domain.CalendarEvent{}, ErrUnauthorized
		}
	}
	updated := applyCalendarEventPatch(existing, input)
	if updated.CalendarID < 0 {
		return domain.CalendarEvent{}, fmt.Errorf("%w: invalid calendar_id", ErrInvalidState)
	}
	if updated.CalendarID > 0 {
		cal, err := s.findProjectCalendarByID(projectID, updated.CalendarID)
		if err != nil {
			return domain.CalendarEvent{}, err
		}
		if !projectCalendarWritableBy(cal, actor) {
			return domain.CalendarEvent{}, ErrUnauthorized
		}
	}
	if err := normalizeAndValidateCalendarEvent(&updated); err != nil {
		return domain.CalendarEvent{}, err
	}
	partBytes, _ := json.Marshal(updated.ParticipantIDs)
	remBytes, _ := json.Marshal(updated.Reminders)
	attBytes, _ := json.Marshal(updated.Attachments)
	updateSQL := fmt.Sprintf(`UPDATE project_calendar_events SET
		calendar_id = %d, title = %s, icon = %s, category = %s, all_day = %d, event_date = %s, end_date = %s,
		start_minute = %d, end_minute = %d, repeat_rule = %s, color = %s, visibility = %s, bucket = %s, completed = %d,
		participant_ids = %s, action_label = %s, action_url = %s, action_tone = %s,
		linked_type = %s, linked_id = %d, reminder_min = %d, reminders_json = %s, attachments_json = %s, notes = %s
		WHERE id = %d AND project_id = %d`,
		updated.CalendarID, sqlString(updated.Title), sqlString(updated.Icon), sqlString(updated.Category), boolToTinyInt(updated.AllDay),
		sqlString(updated.EventDate), sqlString(updated.EndDate), updated.StartMinute, updated.EndMinute,
		sqlString(updated.RepeatRule), sqlString(updated.Color), sqlString(updated.Visibility), sqlString(updated.Bucket), boolToTinyInt(updated.Completed),
		sqlString(string(partBytes)), sqlString(updated.ActionLabel), sqlString(updated.ActionURL), sqlString(updated.ActionTone),
		sqlString(updated.LinkedType), updated.LinkedID, updated.ReminderMin, sqlString(string(remBytes)), sqlString(string(attBytes)), sqlString(updated.Notes),
		eventID, projectID)
	if err := s.execOnly(updateSQL); err != nil {
		return domain.CalendarEvent{}, err
	}
	return s.findCalendarEventByID(projectID, eventID)
}

func (s *MySQLCLIStore) DeleteCalendarEvent(projectID, eventID int64, actor domain.User) error {
	if !s.CanViewProject(actor, projectID) {
		return ErrUnauthorized
	}
	if err := s.ensureCalendarEventsTable(); err != nil {
		return err
	}
	existing, err := s.findCalendarEventByID(projectID, eventID)
	if err != nil {
		return err
	}
	if !calendarEventVisibleTo(existing, actor) {
		return ErrUnauthorized
	}
	if existing.CalendarID > 0 {
		if cal, err := s.findProjectCalendarByID(projectID, existing.CalendarID); err == nil && !projectCalendarWritableBy(cal, actor) {
			return ErrUnauthorized
		}
	}
	return s.execOnly(fmt.Sprintf("DELETE FROM project_calendar_events WHERE id = %d AND project_id = %d", eventID, projectID))
}
