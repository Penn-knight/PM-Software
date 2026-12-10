package store

import (
	"fmt"
	"sort"
	"time"

	"project-management-system/backend/internal/domain"
)

type DocumentPrivacy struct {
	RecordVisits bool `json:"record_visits"`
	ShowAvatar   bool `json:"show_avatar"`
}

type DocumentVisitor struct {
	Name   string `json:"name"`
	Avatar string `json:"avatar,omitempty"`
}

type DocumentVisitStats struct {
	People      int64     `json:"people"`
	Visits      int64     `json:"visits"`
	NewPeople   int64     `json:"new_people"`
	TodayVisits int64     `json:"today_visits"`
	UpdatedAt   time.Time `json:"updated_at"`
}

type DocumentInfoStore interface {
	VisitPrivacy(userID int64, recordVisits, showAvatar *bool) (DocumentPrivacy, error)
	RecordDocumentVisit(item domain.Attachment, openID, viewerKey string, userID int64) error
	DocumentVisitStats(item domain.Attachment) (DocumentVisitStats, error)
	RecentDocumentVisitors(item domain.Attachment, exclude int64) ([]DocumentVisitor, error)
	UpdateDocumentPresence(item domain.Attachment, userID int64, openID string, active bool) error
}

type documentVisit struct {
	viewer string
	at     time.Time
}

type documentPresenceKey struct {
	userID int64
	openID string
}

func (s *MemoryStore) visitPrivacyLocked(userID int64) DocumentPrivacy {
	if settings, ok := s.documentPrivacy[userID]; ok {
		return settings
	}
	return DocumentPrivacy{RecordVisits: true, ShowAvatar: true}
}

func (s *MemoryStore) VisitPrivacy(userID int64, recordVisits, showAvatar *bool) (DocumentPrivacy, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	settings := s.visitPrivacyLocked(userID)
	if recordVisits != nil {
		settings.RecordVisits = *recordVisits
	}
	if showAvatar != nil {
		settings.ShowAvatar = *showAvatar
		if !*showAvatar {
			for _, presence := range s.documentPresence {
				for key := range presence {
					if key.userID == userID {
						delete(presence, key)
					}
				}
			}
		}
	}
	if recordVisits != nil || showAvatar != nil {
		if s.documentPrivacy == nil {
			s.documentPrivacy = make(map[int64]DocumentPrivacy)
		}
		s.documentPrivacy[userID] = settings
	}
	return settings, nil
}

func (s *MySQLCLIStore) VisitPrivacy(userID int64, recordVisits, showAvatar *bool) (DocumentPrivacy, error) {
	update := ""
	if recordVisits != nil || showAvatar != nil {
		for _, setting := range []struct {
			name  string
			value *bool
		}{{"record_visits", recordVisits}, {"show_avatar", showAvatar}} {
			if setting.value != nil {
				update += fmt.Sprintf("INSERT INTO document_visit_privacy(user_id,%s) VALUES (%d,%t) ON DUPLICATE KEY UPDATE %s=%t;\n", setting.name, userID, *setting.value, setting.name, *setting.value)
			}
		}
		if showAvatar != nil && !*showAvatar {
			update += fmt.Sprintf("DELETE FROM document_visit_presence WHERE user_id=%d;\n", userID)
		}
		update = "START TRANSACTION;\n" + update + "COMMIT;\n"
	}
	rows, err := s.queryRows(update + fmt.Sprintf("SELECT record_visits,show_avatar FROM document_visit_privacy WHERE user_id=%d", userID))
	if err != nil {
		return DocumentPrivacy{}, err
	}
	if len(rows) == 0 {
		return DocumentPrivacy{RecordVisits: true, ShowAvatar: true}, nil
	}
	return DocumentPrivacy{RecordVisits: rows[0]["record_visits"] == "1", ShowAvatar: rows[0]["show_avatar"] == "1"}, nil
}

func (s *MemoryStore) RecordDocumentVisit(item domain.Attachment, openID, viewerKey string, userID int64) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.visitPrivacyLocked(userID).RecordVisits || !s.visitPrivacyLocked(item.UploadedBy).RecordVisits {
		return nil
	}
	if s.documentVisits == nil {
		s.documentVisits = make(map[int64]map[string]documentVisit)
	}
	if s.documentVisits[item.ID] == nil {
		s.documentVisits[item.ID] = make(map[string]documentVisit)
	}
	if _, recorded := s.documentVisits[item.ID][openID]; !recorded {
		s.documentVisits[item.ID][openID] = documentVisit{viewerKey, time.Now()}
	}
	return nil
}

func (s *MySQLCLIStore) RecordDocumentVisit(item domain.Attachment, openID, viewerKey string, userID int64) error {
	_, err := s.queryRows(fmt.Sprintf(`INSERT INTO document_visits(document_id,open_id,viewer_key)
		SELECT a.id,%s,%s FROM attachments a
		LEFT JOIN document_visit_privacy owner ON owner.user_id=a.uploaded_by
		LEFT JOIN document_visit_privacy visitor ON visitor.user_id=%d
		WHERE a.id=%d AND a.project_id=%d AND a.target_type='document' AND a.deleted_at IS NULL
		 AND COALESCE(owner.record_visits,1)=1 AND COALESCE(visitor.record_visits,1)=1
		ON DUPLICATE KEY UPDATE open_id=document_visits.open_id`, sqlString(openID), sqlString(viewerKey), userID, item.ID, item.ProjectID))
	return err
}

func (s *MemoryStore) DocumentVisitStats(item domain.Attachment) (DocumentVisitStats, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	result := DocumentVisitStats{UpdatedAt: item.CreatedAt}
	now := time.Now()
	today := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location())
	first := make(map[string]time.Time)
	for _, visit := range s.documentVisits[item.ID] {
		result.Visits++
		if !visit.at.Before(today) {
			result.TodayVisits++
		}
		if earliest, ok := first[visit.viewer]; !ok || earliest.After(visit.at) {
			first[visit.viewer] = visit.at
		}
	}
	result.People = int64(len(first))
	for _, earliest := range first {
		if !earliest.Before(today) {
			result.NewPeople++
		}
	}
	for _, version := range s.documentVersions[item.ID] {
		if version.Label == "" && version.ArchivedAt.After(result.UpdatedAt) {
			result.UpdatedAt = version.ArchivedAt
		}
	}
	return result, nil
}

func (s *MySQLCLIStore) DocumentVisitStats(item domain.Attachment) (DocumentVisitStats, error) {
	rows, err := s.queryRows(fmt.Sprintf(`SELECT COUNT(*) AS people,SUM(hits) AS visits,
		SUM(first_visit>=CURRENT_DATE) AS new_people,SUM(today) AS today_visits,
		(SELECT MAX(v.archived_at) FROM document_versions v LEFT JOIN document_version_labels l ON l.version_id=v.id
		WHERE v.project_id=%d AND v.document_id=%d AND l.version_id IS NULL) AS updated_at
		FROM (SELECT MIN(visited_at) first_visit, COUNT(*) hits, SUM(visited_at>=CURRENT_DATE) today
		FROM document_visits WHERE document_id=%d GROUP BY viewer_key) counts`, item.ProjectID, item.ID, item.ID))
	if err != nil {
		return DocumentVisitStats{}, err
	}
	row := rows[0]
	updated := parseTime(row["updated_at"])
	if updated.Before(item.CreatedAt) {
		updated = item.CreatedAt
	}
	return DocumentVisitStats{toInt64(row["people"]), toInt64(row["visits"]), toInt64(row["new_people"]), toInt64(row["today_visits"]), updated}, nil
}

func (s *MemoryStore) UpdateDocumentPresence(item domain.Attachment, userID int64, openID string, active bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := time.Now()
	for id, presence := range s.documentPresence {
		for key, last := range presence {
			if last.Before(now.Add(-90 * time.Second)) {
				delete(presence, key)
			}
		}
		if len(presence) == 0 {
			delete(s.documentPresence, id)
		}
	}
	key := documentPresenceKey{userID, openID}
	if !active || !s.visitPrivacyLocked(userID).ShowAvatar {
		delete(s.documentPresence[item.ID], key)
		return nil
	}
	if s.documentPresence == nil {
		s.documentPresence = make(map[int64]map[documentPresenceKey]time.Time)
	}
	if s.documentPresence[item.ID] == nil {
		s.documentPresence[item.ID] = make(map[documentPresenceKey]time.Time)
	}
	s.documentPresence[item.ID][key] = now
	return nil
}

func (s *MySQLCLIStore) UpdateDocumentPresence(item domain.Attachment, userID int64, openID string, active bool) error {
	query := fmt.Sprintf("DELETE FROM document_visit_presence WHERE document_id=%d AND user_id=%d AND open_id=%s", item.ID, userID, sqlString(openID))
	if active {
		query = fmt.Sprintf(`DELETE FROM document_visit_presence WHERE last_seen<NOW()-INTERVAL 90 SECOND;
INSERT INTO document_visit_presence(document_id,user_id,open_id,last_seen)
SELECT %d,%d,%s,NOW() WHERE NOT EXISTS(SELECT 1 FROM document_visit_privacy WHERE user_id=%d AND show_avatar=0)
ON DUPLICATE KEY UPDATE last_seen=NOW()`, item.ID, userID, sqlString(openID), userID)
	}
	_, err := s.queryRows(query)
	return err
}

func (s *MemoryStore) RecentDocumentVisitors(item domain.Attachment, exclude int64) ([]DocumentVisitor, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	latest := make(map[int64]time.Time)
	threshold := time.Now().Add(-90 * time.Second)
	for key, at := range s.documentPresence[item.ID] {
		if key.userID != exclude && at.After(threshold) && at.After(latest[key.userID]) {
			latest[key.userID] = at
		}
	}
	ids := make([]int64, 0, len(latest))
	for id := range latest {
		settings := s.visitPrivacyLocked(id)
		if settings.ShowAvatar && s.canReadDocumentLocked(id, item) {
			ids = append(ids, id)
		}
	}
	sort.Slice(ids, func(i, j int) bool { return latest[ids[i]].After(latest[ids[j]]) })
	result := make([]DocumentVisitor, 0, min(5, len(ids)))
	for _, id := range ids[:min(5, len(ids))] {
		user := s.users[id].User
		result = append(result, DocumentVisitor{Name: user.DisplayName, Avatar: user.AvatarURL})
	}
	return result, nil
}

func (s *MySQLCLIStore) RecentDocumentVisitors(item domain.Attachment, exclude int64) ([]DocumentVisitor, error) {
	rows, err := s.queryRows(fmt.Sprintf(`SELECT u.display_name,u.avatar_url,MAX(v.last_seen) recent
		FROM document_visit_presence v JOIN users u ON u.id=v.user_id AND u.deleted_at IS NULL AND u.status='active'
		JOIN attachments a ON a.id=v.document_id
		LEFT JOIN document_visit_privacy p ON p.user_id=u.id
		WHERE v.document_id=%d AND u.id<>%d AND v.last_seen>=NOW()-INTERVAL 90 SECOND
		AND COALESCE(p.show_avatar,1)=1
		AND %s
		GROUP BY u.id,u.display_name,u.avatar_url ORDER BY recent DESC,u.id LIMIT 5`, item.ID, exclude, documentAccessSQL("a", "u.id", "read")))
	if err != nil {
		return nil, err
	}
	result := make([]DocumentVisitor, 0, len(rows))
	for _, row := range rows {
		result = append(result, DocumentVisitor{Name: row["display_name"], Avatar: row["avatar_url"]})
	}
	return result, nil
}
