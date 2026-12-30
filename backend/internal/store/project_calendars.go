package store

import (
	"encoding/json"
	"fmt"
	"net/url"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"project-management-system/backend/internal/domain"
)

type CreateProjectCalendarInput struct {
	ProjectID   int64
	Name        string
	Color       string
	Description string
	AvatarURL   string
	Members     []domain.CalendarMember
}

type UpdateProjectCalendarInput struct {
	Name        *string
	Color       *string
	Description *string
	AvatarURL   *string
	Members     *[]domain.CalendarMember
}

var (
	validCalendarHexColor    = regexp.MustCompile(`^#[0-9A-Fa-f]{6}$`)
	validCalendarMemberRoles = map[string]bool{"admin": true, "editor": true, "viewer": true}
	validAvatarDataPrefix    = regexp.MustCompile(`^data:image/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$`)
)

func normalizeCalendarAvatarURL(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", nil
	}
	if strings.HasPrefix(trimmed, "data:image/") {
		if len(trimmed) > 98304 || !validAvatarDataPrefix.MatchString(trimmed) {
			return "", fmt.Errorf("%w: invalid avatar image data", ErrInvalidState)
		}
		return trimmed, nil
	}
	parsed, err := url.Parse(trimmed)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" || len(trimmed) > 512 {
		return "", fmt.Errorf("%w: avatar_url must be a valid image URL", ErrInvalidState)
	}
	return trimmed, nil
}

func normalizeCalendarMembers(members []domain.CalendarMember, creatorID int64) ([]domain.CalendarMember, error) {
	seen := make(map[int64]bool, len(members)+1)
	out := make([]domain.CalendarMember, 0, len(members)+1)
	if creatorID > 0 {
		seen[creatorID] = true
		out = append(out, domain.CalendarMember{UserID: creatorID, Role: "admin"})
	}
	for _, m := range members {
		if m.UserID <= 0 || seen[m.UserID] {
			continue
		}
		role := strings.TrimSpace(strings.ToLower(m.Role))
		if role == "" {
			role = "editor"
		}
		if !validCalendarMemberRoles[role] {
			return nil, fmt.Errorf("%w: invalid calendar member role", ErrInvalidState)
		}
		seen[m.UserID] = true
		out = append(out, domain.CalendarMember{UserID: m.UserID, Role: role})
	}
	return out, nil
}

func normalizeAndValidateProjectCalendar(cal *domain.ProjectCalendar) error {
	cal.Name = strings.TrimSpace(cal.Name)
	if cal.Name == "" {
		return fmt.Errorf("%w: name is required", ErrInvalidState)
	}
	if len([]rune(cal.Name)) > 60 {
		return fmt.Errorf("%w: name is too long", ErrInvalidState)
	}
	cal.Color = strings.TrimSpace(cal.Color)
	if cal.Color == "" {
		cal.Color = "#D9468F"
	}
	if !validCalendarHexColor.MatchString(cal.Color) {
		return fmt.Errorf("%w: color must be a 6-digit hex color", ErrInvalidState)
	}
	cal.Color = strings.ToUpper(cal.Color)
	cal.Description = strings.TrimSpace(cal.Description)
	if len([]rune(cal.Description)) > 400 {
		return fmt.Errorf("%w: description is too long", ErrInvalidState)
	}
	avatar, err := normalizeCalendarAvatarURL(cal.AvatarURL)
	if err != nil {
		return err
	}
	cal.AvatarURL = avatar
	members, err := normalizeCalendarMembers(cal.Members, cal.CreatedBy)
	if err != nil {
		return err
	}
	cal.Members = members
	return nil
}

func cloneProjectCalendar(cal domain.ProjectCalendar) domain.ProjectCalendar {
	cp := cal
	if cal.Members != nil {
		cp.Members = append([]domain.CalendarMember(nil), cal.Members...)
	} else {
		cp.Members = []domain.CalendarMember{}
	}
	return cp
}

func projectCalendarMemberRole(cal domain.ProjectCalendar, userID int64) string {
	if userID <= 0 {
		return ""
	}
	if cal.CreatedBy == userID {
		return "admin"
	}
	for _, m := range cal.Members {
		if m.UserID == userID {
			return m.Role
		}
	}
	return ""
}

func projectCalendarVisibleTo(cal domain.ProjectCalendar, actor domain.User) bool {
	return projectCalendarMemberRole(cal, actor.ID) != ""
}

func projectCalendarManageableBy(cal domain.ProjectCalendar, actor domain.User) bool {
	return projectCalendarMemberRole(cal, actor.ID) == "admin"
}

func projectCalendarWritableBy(cal domain.ProjectCalendar, actor domain.User) bool {
	role := projectCalendarMemberRole(cal, actor.ID)
	return role == "admin" || role == "editor"
}

func sortProjectCalendars(items []domain.ProjectCalendar) {
	sort.Slice(items, func(i, j int) bool {
		if !items[i].CreatedAt.Equal(items[j].CreatedAt) {
			return items[i].CreatedAt.Before(items[j].CreatedAt)
		}
		return items[i].ID < items[j].ID
	})
}

func applyProjectCalendarPatch(existing domain.ProjectCalendar, input UpdateProjectCalendarInput) domain.ProjectCalendar {
	updated := cloneProjectCalendar(existing)
	if input.Name != nil {
		updated.Name = *input.Name
	}
	if input.Color != nil {
		updated.Color = *input.Color
	}
	if input.Description != nil {
		updated.Description = *input.Description
	}
	if input.AvatarURL != nil {
		updated.AvatarURL = *input.AvatarURL
	}
	if input.Members != nil {
		updated.Members = append([]domain.CalendarMember(nil), (*input.Members)...)
	}
	return updated
}

// ── MemoryStore Implementation ──────────────────────────────────────────────

func (s *MemoryStore) ListProjectCalendars(projectID int64, actor domain.User) ([]domain.ProjectCalendar, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if !s.canViewProjectLocked(actor, projectID) {
		return nil, ErrUnauthorized
	}
	result := make([]domain.ProjectCalendar, 0)
	for _, cal := range s.projectCalendars {
		if cal.ProjectID != projectID {
			continue
		}
		if !projectCalendarVisibleTo(cal, actor) {
			continue
		}
		result = append(result, cloneProjectCalendar(cal))
	}
	sortProjectCalendars(result)
	return result, nil
}

func (s *MemoryStore) CreateProjectCalendar(input CreateProjectCalendarInput, actor domain.User) (domain.ProjectCalendar, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.canViewProjectLocked(actor, input.ProjectID) {
		return domain.ProjectCalendar{}, ErrUnauthorized
	}
	now := time.Now().UTC()
	if s.projectCalendars == nil {
		s.projectCalendars = make(map[int64]domain.ProjectCalendar)
	}
	s.nextProjectCalendarID++
	cal := domain.ProjectCalendar{
		ID:          s.nextProjectCalendarID,
		ProjectID:   input.ProjectID,
		Name:        input.Name,
		Color:       input.Color,
		Description: input.Description,
		AvatarURL:   input.AvatarURL,
		Members:     input.Members,
		CreatedBy:   actor.ID,
		CreatedAt:   now,
		UpdatedAt:   now,
	}
	if err := normalizeAndValidateProjectCalendar(&cal); err != nil {
		s.nextProjectCalendarID--
		return domain.ProjectCalendar{}, err
	}
	s.projectCalendars[cal.ID] = cloneProjectCalendar(cal)
	return cloneProjectCalendar(cal), nil
}

func (s *MemoryStore) UpdateProjectCalendar(projectID, calendarID int64, input UpdateProjectCalendarInput, actor domain.User) (domain.ProjectCalendar, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.canViewProjectLocked(actor, projectID) {
		return domain.ProjectCalendar{}, ErrUnauthorized
	}
	existing, ok := s.projectCalendars[calendarID]
	if !ok || existing.ProjectID != projectID {
		return domain.ProjectCalendar{}, ErrNotFound
	}
	if !projectCalendarManageableBy(existing, actor) {
		return domain.ProjectCalendar{}, ErrUnauthorized
	}
	updated := applyProjectCalendarPatch(existing, input)
	if err := normalizeAndValidateProjectCalendar(&updated); err != nil {
		return domain.ProjectCalendar{}, err
	}
	updated.UpdatedAt = time.Now().UTC()
	s.projectCalendars[calendarID] = cloneProjectCalendar(updated)
	return cloneProjectCalendar(updated), nil
}

func (s *MemoryStore) DeleteProjectCalendar(projectID, calendarID int64, actor domain.User) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.canViewProjectLocked(actor, projectID) {
		return ErrUnauthorized
	}
	existing, ok := s.projectCalendars[calendarID]
	if !ok || existing.ProjectID != projectID {
		return ErrNotFound
	}
	if !projectCalendarManageableBy(existing, actor) {
		return ErrUnauthorized
	}
	delete(s.projectCalendars, calendarID)
	for evID, ev := range s.calendarEvents {
		if ev.ProjectID == projectID && ev.CalendarID == calendarID {
			delete(s.calendarEvents, evID)
		}
	}
	return nil
}

// ── MySQLCLIStore Implementation ────────────────────────────────────────────

const ensureProjectCalendarsTableSQL = `CREATE TABLE IF NOT EXISTS project_calendars (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  project_id BIGINT NOT NULL,
  name VARCHAR(120) NOT NULL,
  color VARCHAR(16) NOT NULL DEFAULT '#D9468F',
  description VARCHAR(500) NOT NULL DEFAULT '',
  avatar_url MEDIUMTEXT NOT NULL,
  members_json JSON NOT NULL,
  created_by BIGINT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY ix_project_calendars_project (project_id),
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`

func (s *MySQLCLIStore) ensureProjectCalendarsTable() error {
	var ensureErr error
	s.projectCalendarsTableOnce.Do(func() {
		ensureErr = s.execOnly(ensureProjectCalendarsTableSQL)
	})
	return ensureErr
}

func projectCalendarFromRow(row map[string]string) domain.ProjectCalendar {
	var members []domain.CalendarMember
	if raw := strings.TrimSpace(row["members_json"]); raw != "" && raw != "NULL" {
		_ = json.Unmarshal([]byte(raw), &members)
	}
	if members == nil {
		members = []domain.CalendarMember{}
	}
	return domain.ProjectCalendar{
		ID:          toInt64(row["id"]),
		ProjectID:   toInt64(row["project_id"]),
		Name:        row["name"],
		Color:       row["color"],
		Description: row["description"],
		AvatarURL:   row["avatar_url"],
		Members:     members,
		CreatedBy:   toInt64(row["created_by"]),
		CreatedAt:   parseMySQLTime(row["created_at"]),
		UpdatedAt:   parseMySQLTime(row["updated_at"]),
	}
}

func (s *MySQLCLIStore) findProjectCalendarByID(projectID, calendarID int64) (domain.ProjectCalendar, error) {
	if err := s.ensureProjectCalendarsTable(); err != nil {
		return domain.ProjectCalendar{}, err
	}
	rows, err := s.queryRows(fmt.Sprintf(`SELECT id, project_id, name, color, description, avatar_url, members_json, created_by, created_at, updated_at
		FROM project_calendars WHERE id = %s AND project_id = %s LIMIT 1`,
		strconv.FormatInt(calendarID, 10), strconv.FormatInt(projectID, 10)))
	if err != nil {
		return domain.ProjectCalendar{}, err
	}
	if len(rows) == 0 {
		return domain.ProjectCalendar{}, ErrNotFound
	}
	return projectCalendarFromRow(rows[0]), nil
}

func (s *MySQLCLIStore) ListProjectCalendars(projectID int64, actor domain.User) ([]domain.ProjectCalendar, error) {
	if !s.CanViewProject(actor, projectID) {
		return nil, ErrUnauthorized
	}
	if err := s.ensureProjectCalendarsTable(); err != nil {
		return nil, err
	}
	rows, err := s.queryRows(fmt.Sprintf(`SELECT id, project_id, name, color, description, avatar_url, members_json, created_by, created_at, updated_at
		FROM project_calendars WHERE project_id = %d ORDER BY created_at ASC, id ASC`, projectID))
	if err != nil {
		return nil, err
	}
	items := make([]domain.ProjectCalendar, 0, len(rows))
	for _, row := range rows {
		cal := projectCalendarFromRow(row)
		if !projectCalendarVisibleTo(cal, actor) {
			continue
		}
		items = append(items, cal)
	}
	return items, nil
}

func (s *MySQLCLIStore) CreateProjectCalendar(input CreateProjectCalendarInput, actor domain.User) (domain.ProjectCalendar, error) {
	if !s.CanViewProject(actor, input.ProjectID) {
		return domain.ProjectCalendar{}, ErrUnauthorized
	}
	if err := s.ensureProjectCalendarsTable(); err != nil {
		return domain.ProjectCalendar{}, err
	}
	cal := domain.ProjectCalendar{
		ProjectID:   input.ProjectID,
		Name:        input.Name,
		Color:       input.Color,
		Description: input.Description,
		AvatarURL:   input.AvatarURL,
		Members:     input.Members,
		CreatedBy:   actor.ID,
	}
	if err := normalizeAndValidateProjectCalendar(&cal); err != nil {
		return domain.ProjectCalendar{}, err
	}
	membersBytes, _ := json.Marshal(cal.Members)
	insertSQL := fmt.Sprintf(`INSERT INTO project_calendars
		(project_id, name, color, description, avatar_url, members_json, created_by)
		VALUES (%d, %s, %s, %s, %s, %s, %d); SELECT LAST_INSERT_ID() AS id;`,
		cal.ProjectID, sqlString(cal.Name), sqlString(cal.Color), sqlString(cal.Description),
		sqlString(cal.AvatarURL), sqlString(string(membersBytes)), actor.ID)
	id, err := s.execInsert(insertSQL)
	if err != nil {
		return domain.ProjectCalendar{}, err
	}
	return s.findProjectCalendarByID(cal.ProjectID, id)
}

func (s *MySQLCLIStore) UpdateProjectCalendar(projectID, calendarID int64, input UpdateProjectCalendarInput, actor domain.User) (domain.ProjectCalendar, error) {
	if !s.CanViewProject(actor, projectID) {
		return domain.ProjectCalendar{}, ErrUnauthorized
	}
	existing, err := s.findProjectCalendarByID(projectID, calendarID)
	if err != nil {
		return domain.ProjectCalendar{}, err
	}
	if !projectCalendarManageableBy(existing, actor) {
		return domain.ProjectCalendar{}, ErrUnauthorized
	}
	updated := applyProjectCalendarPatch(existing, input)
	if err := normalizeAndValidateProjectCalendar(&updated); err != nil {
		return domain.ProjectCalendar{}, err
	}
	membersBytes, _ := json.Marshal(updated.Members)
	updateSQL := fmt.Sprintf(`UPDATE project_calendars SET
		name = %s, color = %s, description = %s, avatar_url = %s, members_json = %s
		WHERE id = %d AND project_id = %d`,
		sqlString(updated.Name), sqlString(updated.Color), sqlString(updated.Description),
		sqlString(updated.AvatarURL), sqlString(string(membersBytes)), calendarID, projectID)
	if err := s.execOnly(updateSQL); err != nil {
		return domain.ProjectCalendar{}, err
	}
	return s.findProjectCalendarByID(projectID, calendarID)
}

func (s *MySQLCLIStore) DeleteProjectCalendar(projectID, calendarID int64, actor domain.User) error {
	if !s.CanViewProject(actor, projectID) {
		return ErrUnauthorized
	}
	existing, err := s.findProjectCalendarByID(projectID, calendarID)
	if err != nil {
		return err
	}
	if !projectCalendarManageableBy(existing, actor) {
		return ErrUnauthorized
	}
	if err := s.ensureCalendarEventsTable(); err == nil {
		_ = s.execOnly(fmt.Sprintf("DELETE FROM project_calendar_events WHERE project_id = %d AND calendar_id = %d", projectID, calendarID))
	}
	return s.execOnly(fmt.Sprintf("DELETE FROM project_calendars WHERE id = %d AND project_id = %d", calendarID, projectID))
}
