package store

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"

	"project-management-system/backend/internal/domain"
)

type DashboardCard struct {
	ID    string `json:"id"`
	Type  string `json:"type"`
	Title string `json:"title,omitempty"`
	X     int    `json:"x"`
	Y     int    `json:"y"`
	W     int    `json:"w"`
	H     int    `json:"h"`
}

type DashboardLayout struct {
	Version int64           `json:"version"`
	Cards   []DashboardCard `json:"cards"` // nil uses the built-in layout; [] is an explicitly empty layout.
	CanEdit bool            `json:"can_edit"`
}

var dashboardCardID = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)

func normalizeDashboardLayout(version int64, cards []DashboardCard) ([]DashboardCard, error) {
	if version < 0 || cards == nil || len(cards) > 64 {
		return nil, ErrInvalidState
	}
	cards = slices.Clone(cards)
	for i, card := range cards {
		title := strings.TrimSpace(card.Title)
		if utf8.RuneCountInString(title) > 80 {
			return nil, ErrInvalidState
		}
		cards[i].Title = title
		switch card.Type {
		case "risk", "open-tasks", "open-bugs", "pending-cases", "bug-close-rate", "critical-bugs",
			"task-completion", "case-pass-rate", "task-progress", "bug-trend", "bug-distribution", "case-summary", "risk-table",
			"task-status-pie", "bug-trend-area", "task-priority-bars", "case-execution-columns":
		default:
			return nil, ErrInvalidState
		}
		if !dashboardCardID.MatchString(card.ID) || card.W < 1 || card.W > 12 || card.H < 1 || card.H > 120 ||
			card.X < 0 || card.X > 12-card.W || card.Y < 0 || card.Y > 1024-card.H {
			return nil, ErrInvalidState
		}
		for _, prev := range cards[:i] {
			if prev.ID == card.ID || (card.X < prev.X+prev.W && prev.X < card.X+card.W && card.Y < prev.Y+prev.H && prev.Y < card.Y+card.H) {
				return nil, ErrInvalidState
			}
		}
	}
	return cards, nil
}

func (s *MemoryStore) dashboardLayoutLocked(projectID, actorID int64) (DashboardLayout, error) {
	project, exists := s.projects[projectID]
	user := s.users[actorID].User
	if !exists || user.Status != "active" || (project.OwnerID != actorID && !s.canViewProjectLocked(user, projectID)) {
		return DashboardLayout{}, ErrUnauthorized
	}
	layout := s.dashboardLayouts[projectID]
	layout.CanEdit = user.CompanyRole == domain.CompanyRoleSuperAdmin || project.OwnerID == actorID ||
		s.projectRoleLocked(projectID, actorID) == domain.ProjectRoleOwner
	return layout, nil
}

func (s *MemoryStore) DashboardLayout(_ context.Context, projectID, actorID int64) (DashboardLayout, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	layout, err := s.dashboardLayoutLocked(projectID, actorID)
	layout.Cards = slices.Clone(layout.Cards)
	return layout, err
}

func (s *MemoryStore) SaveDashboardLayout(_ context.Context, projectID, actorID, version int64, cards []DashboardCard) (DashboardLayout, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	current, err := s.dashboardLayoutLocked(projectID, actorID)
	if err != nil || !current.CanEdit {
		return DashboardLayout{}, ErrUnauthorized
	}
	cards, err = normalizeDashboardLayout(version, cards)
	if err != nil {
		return DashboardLayout{}, err
	}
	if current.Version != version {
		return DashboardLayout{}, ErrVersionConflict
	}
	if s.dashboardLayouts == nil {
		s.dashboardLayouts = make(map[int64]DashboardLayout)
	}
	s.dashboardLayouts[projectID] = DashboardLayout{Version: version + 1, Cards: cards}
	return DashboardLayout{Version: version + 1, Cards: slices.Clone(cards), CanEdit: true}, nil
}

const dashboardEditorSQL = "(u.company_role='super_admin' OR pm.role='owner' OR p.owner_id=u.id)"

// Both reading and saving apply the same project visibility policy. The editor
// role itself cannot be delegated through a custom permission matrix.
func dashboardViewerSQL(projectID, actorID int64) string {
	canView := projectGrantSQL(projectID, "u.company_role", "pm.role", "policy:project-view", "TRUE")
	return fmt.Sprintf(`FROM projects p
		JOIN users u ON u.id=%d AND u.status='active' AND u.deleted_at IS NULL
		LEFT JOIN project_members pm ON pm.project_id=p.id AND pm.user_id=u.id
		WHERE p.id=%d AND p.deleted_at IS NULL AND (p.owner_id=u.id OR u.company_role IN ('admin','super_admin') OR pm.role='owner' OR %s)`, actorID, projectID, canView)
}

func (s *MySQLCLIStore) DashboardLayout(ctx context.Context, projectID, actorID int64) (DashboardLayout, error) {
	sql := fmt.Sprintf(`WITH viewer AS (SELECT p.id,%s AS can_edit %s)
		SELECT v.id, v.can_edit, COALESCE(l.version,0) AS version, l.cards
		FROM viewer v LEFT JOIN project_dashboard_layouts l ON l.project_id=v.id`, dashboardEditorSQL, dashboardViewerSQL(projectID, actorID))
	rows, err := readInstrumentRows(ctx, sql, s.queryRowsContext)
	if err != nil {
		return DashboardLayout{}, err
	}
	if len(rows) == 0 {
		return DashboardLayout{}, ErrUnauthorized
	}
	version, err := strconv.ParseInt(rows[0]["version"], 10, 64)
	if err != nil {
		return DashboardLayout{}, err
	}
	layout := DashboardLayout{Version: version, CanEdit: rows[0]["can_edit"] == "1"}
	if version > 0 {
		if err := json.Unmarshal([]byte(rows[0]["cards"]), &layout.Cards); err != nil {
			return DashboardLayout{}, err
		}
	}
	return layout, nil
}

func (s *MySQLCLIStore) SaveDashboardLayout(ctx context.Context, projectID, actorID, version int64, cards []DashboardCard) (DashboardLayout, error) {
	cards, err := normalizeDashboardLayout(version, cards)
	if err != nil {
		return DashboardLayout{}, err
	}
	raw, err := json.Marshal(cards)
	if err != nil {
		return DashboardLayout{}, err
	}
	// Lock the project even on the very first save, when the layout row does
	// not yet exist. Concurrent first editors cannot both commit version 1.
	query := fmt.Sprintf(`START TRANSACTION;
		SET @can_edit=0;
		SELECT %s INTO @can_edit %s FOR UPDATE;
		SET @version=COALESCE((SELECT version FROM project_dashboard_layouts WHERE project_id=%d),0);
		SET @result=CASE WHEN COALESCE(@can_edit,0)=0 THEN 'denied' WHEN @version<>%d THEN 'conflict' ELSE 'saved' END;
		INSERT INTO project_dashboard_layouts(project_id,version,cards)
			SELECT %d,@version+1,%s WHERE @result='saved'
			ON DUPLICATE KEY UPDATE cards=VALUES(cards),version=VALUES(version);
		COMMIT;
		SELECT @result AS result`, dashboardEditorSQL, dashboardViewerSQL(projectID, actorID), projectID, version, projectID, projectFieldHexJSON(raw))
	rows, err := s.queryRowsContext(ctx, query)
	if err != nil {
		return DashboardLayout{}, err
	}
	if len(rows) != 1 {
		return DashboardLayout{}, errors.New("missing dashboard layout save result")
	}
	switch rows[0]["result"] {
	case "denied":
		return DashboardLayout{}, ErrUnauthorized
	case "conflict":
		return DashboardLayout{}, ErrVersionConflict
	case "saved":
		return DashboardLayout{Version: version + 1, Cards: cards, CanEdit: true}, nil
	default:
		return DashboardLayout{}, errors.New("invalid dashboard layout save result")
	}
}
