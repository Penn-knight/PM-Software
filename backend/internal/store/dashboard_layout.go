package store

import (
	"context"
	"encoding/json"
	"fmt"
	"strconv"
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
	Cards   []DashboardCard `json:"cards"`    // nil uses the built-in layout; [] is an explicitly empty layout.
	CanEdit bool            `json:"can_edit"` // Always false for clients that still check edit permission.
}

func (s *MemoryStore) DashboardLayout(_ context.Context, projectID, actorID int64) (DashboardLayout, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	project, exists := s.projects[projectID]
	user := s.users[actorID].User
	if !exists || user.Status != "active" || (project.OwnerID != actorID && !s.canViewProjectLocked(user, projectID)) {
		return DashboardLayout{}, ErrUnauthorized
	}
	return DashboardLayout{}, nil
}

func (s *MySQLCLIStore) DashboardLayout(ctx context.Context, projectID, actorID int64) (DashboardLayout, error) {
	canView := projectGrantSQL(projectID, "u.company_role", "pm.role", "policy:project-view", "TRUE")
	sql := fmt.Sprintf(`SELECT p.id, COALESCE(l.version,0) AS version, l.cards
		FROM projects p
		JOIN users u ON u.id=%d AND u.status='active' AND u.deleted_at IS NULL
		LEFT JOIN project_members pm ON pm.project_id=p.id AND pm.user_id=u.id
		LEFT JOIN project_dashboard_layouts l ON l.project_id=p.id
		WHERE p.id=%d AND p.deleted_at IS NULL AND (p.owner_id=u.id OR u.company_role IN ('admin','super_admin') OR pm.role='owner' OR %s)`, actorID, projectID, canView)
	rows, err := readInstrumentRows(ctx, sql, s.queryRowsContext)
	if err != nil {
		return DashboardLayout{}, err
	}
	if len(rows) == 0 {
		return DashboardLayout{}, ErrUnauthorized
	}
	return dashboardLayoutFromRow(rows[0])
}

func dashboardLayoutFromRow(row map[string]string) (DashboardLayout, error) {
	version, err := strconv.ParseInt(row["version"], 10, 64)
	if err != nil {
		return DashboardLayout{}, err
	}
	layout := DashboardLayout{Version: version}
	if version > 0 {
		if err := json.Unmarshal([]byte(row["cards"]), &layout.Cards); err != nil {
			return DashboardLayout{}, err
		}
	}
	return layout, nil
}
