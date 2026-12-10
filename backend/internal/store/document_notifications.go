package store

import (
	"fmt"
	"sort"
	"strconv"
	"strings"
	"time"

	"project-management-system/backend/internal/domain"
)

type DocumentNotificationBadge struct {
	Count    int64 `json:"count"`
	LatestID int64 `json:"latest_id"`
}

func inDocumentInbox(n domain.Notification, id, userID int64) bool {
	return n.ReceiverID == userID && n.TargetType == "document" && n.TargetID == id && n.Title != documentCollaboratorTitle && n.Title != folderCollaboratorTitle
}

func (s *MemoryStore) DocumentNotificationBadge(projectID, id, userID, afterID int64) (DocumentNotificationBadge, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	item := s.attachments[id]
	if item.ProjectID != projectID || !s.canReadDocumentLocked(userID, item) {
		return DocumentNotificationBadge{}, ErrNotFound
	}
	var badge DocumentNotificationBadge
	for _, n := range s.notifications {
		if n.ID > afterID && n.ReadAt == nil && inDocumentInbox(n, id, userID) {
			badge.Count++
			badge.LatestID = max(badge.LatestID, n.ID)
		}
	}
	return badge, nil
}

func (s *MySQLCLIStore) DocumentNotificationBadge(projectID, id, userID, afterID int64) (DocumentNotificationBadge, error) {
	query := fmt.Sprintf(`SELECT COUNT(n.id) AS unread_count,COALESCE(MAX(n.id),0) AS latest_id
 FROM attachments a LEFT JOIN notifications n ON n.target_type='document' AND n.target_id=a.id
 AND n.receiver_id=%d AND n.id>%d AND n.read_at IS NULL AND n.title NOT IN (%s,%s)
 WHERE a.id=%d AND a.project_id=%d AND %s GROUP BY a.id`, userID, afterID,
		sqlString(documentCollaboratorTitle), sqlString(folderCollaboratorTitle), id, projectID, documentAccessSQL("a", strconv.FormatInt(userID, 10), "read"))
	rows, err := s.queryRows(query)
	if err != nil {
		return DocumentNotificationBadge{}, err
	}
	if len(rows) == 0 {
		return DocumentNotificationBadge{}, ErrNotFound
	}
	return DocumentNotificationBadge{Count: toInt64(rows[0]["unread_count"]), LatestID: toInt64(rows[0]["latest_id"])}, nil
}

// A read receipt is scoped to the same account and file as the notification list.
func (s *MemoryStore) DocumentNotifications(projectID, id, userID int64, readIDs []int64) ([]domain.Notification, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	item := s.attachments[id]
	if item.ProjectID != projectID || !s.canReadDocumentLocked(userID, item) {
		return nil, ErrNotFound
	}
	if len(readIDs) > 0 {
		now := time.Now().UTC()
		for _, key := range readIDs {
			n := s.notifications[key]
			if inDocumentInbox(n, id, userID) && n.ReadAt == nil {
				n.ReadAt = &now
				s.notifications[key] = n
			}
		}
		return nil, nil
	}
	rows := make([]domain.Notification, 0)
	for _, n := range s.notifications {
		if inDocumentInbox(n, id, userID) {
			if author, ok := s.users[n.ActorID]; ok {
				name := author.User.DisplayName
				if name == "" {
					name = author.User.Username
				}
				n.Actor = &domain.NotificationActor{ID: n.ActorID, DisplayName: name}
			}
			rows = append(rows, n)
		}
	}
	sort.Slice(rows, func(i, j int) bool { return rows[i].ID > rows[j].ID })
	return rows, nil
}

func (s *MySQLCLIStore) DocumentNotifications(projectID, id, userID int64, readIDs []int64) ([]domain.Notification, error) {
	const tables = `notifications n JOIN attachments a ON a.id=n.target_id
 JOIN projects p ON p.id=a.project_id JOIN users u ON u.id=n.receiver_id LEFT JOIN project_members m ON m.project_id=a.project_id AND m.user_id=u.id`
	where := fmt.Sprintf(" WHERE n.receiver_id=%d AND n.target_type='document' AND n.target_id=%d AND n.title NOT IN (%s,%s) AND a.project_id=%d AND %s", userID, id, sqlString(documentCollaboratorTitle), sqlString(folderCollaboratorTitle), projectID, documentReaderSQL())
	if len(readIDs) > 0 {
		ids := make([]string, len(readIDs))
		for i, n := range readIDs {
			ids[i] = strconv.FormatInt(n, 10)
		}
		return nil, s.execOnly("UPDATE " + tables + " SET n.read_at=NOW()" + where + " AND n.read_at IS NULL AND n.id IN (" + strings.Join(ids, ",") + ")")
	}
	const columns = `n.id,n.actor_id,n.receiver_id,n.title,n.content,n.target_type,n.target_id,n.read_at,n.created_at,
 COALESCE(NULLIF(sender.display_name,''),sender.username,'') AS actor_name`
	rows, err := s.queryRows("SELECT " + columns + " FROM " + tables + " LEFT JOIN users sender ON sender.id=n.actor_id AND sender.deleted_at IS NULL" + where + " ORDER BY n.id DESC")
	if err != nil {
		return nil, err
	}
	result := make([]domain.Notification, 0, len(rows))
	for _, row := range rows {
		n := notificationFromRow(row)
		if name := row["actor_name"]; name != "" {
			n.Actor = &domain.NotificationActor{ID: n.ActorID, DisplayName: name}
		}
		result = append(result, n)
	}
	return result, nil
}
