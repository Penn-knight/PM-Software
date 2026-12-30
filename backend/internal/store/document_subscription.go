package store

import (
	"errors"
	"fmt"

	"project-management-system/backend/internal/domain"
)

const (
	documentUpdateTitle       = "文档更新"
	documentCommentTitle      = "文档评论"
	documentCollaboratorTitle = "文档协作邀请"
	folderCollaboratorTitle   = "文件夹协作邀请"
	updateTopic               = "subscription"
	commentTopic              = "comment-subscription"
	muteTopic                 = "notification-mute"
)

func documentNoticeTitle(title string) bool {
	return title == documentUpdateTitle || title == documentCommentTitle || title == documentReminderTitle || title == documentCollaboratorTitle || title == MentionTitle || title == DocumentReplyTitle
}

func (s *MemoryStore) canReadDocumentLocked(userID int64, item domain.Attachment) bool {
	return s.documentAccessLocked(item, userID).CanRead
}

func (s *MemoryStore) DocumentSubscription(projectID, id, userID int64, topic string, subscribed *bool) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	item, found := s.attachments[id]
	if !found || item.ProjectID != projectID || item.TargetType != "document" {
		return false, ErrNotFound
	}
	if !s.canReadDocumentLocked(userID, item) {
		return false, ErrUnauthorized
	}
	if topic != updateTopic && topic != commentTopic && topic != muteTopic {
		return false, ErrNotFound
	}
	if subscribed != nil {
		if *subscribed {
			if s.documentSubscriptions[id] == nil {
				s.documentSubscriptions[id] = make(map[string]map[int64]bool)
			}
			if s.documentSubscriptions[id][topic] == nil {
				s.documentSubscriptions[id][topic] = make(map[int64]bool)
			}
			s.documentSubscriptions[id][topic][userID] = true
		} else {
			delete(s.documentSubscriptions[id][topic], userID)
		}
	}
	return s.documentSubscriptions[id][topic][userID], nil
}

func (s *MemoryStore) notifyDocumentSubscribersLocked(item domain.Attachment, actorID int64) {
	s.notifyDocumentTopicLocked(item, actorID, updateTopic, documentUpdateTitle, " 有新版本", nil)
}

func (s *MemoryStore) notifyDocumentTopicLocked(item domain.Attachment, actorID int64, topic, title, suffix string, personal map[int64]bool) {
	options := s.documentSubscriptions[item.ID]
	subscribers := options[topic]
	if len(subscribers) == 0 {
		return
	}
	unread := make(map[int64]bool)
	for _, n := range s.notifications {
		if n.TargetType == "document" && n.TargetID == item.ID && n.Title == title && n.ReadAt == nil {
			unread[n.ReceiverID] = true
		}
	}
	for receiverID := range subscribers {
		if receiverID != actorID && !options[muteTopic][receiverID] && !unread[receiverID] && !personal[receiverID] && s.canReadDocumentLocked(receiverID, item) {
			s.appendNotificationLocked(receiverID, title, item.FileName+suffix, "document", item.ID, actorID)
		}
	}
}

// All document reads, subscriptions and deliveries require a visible project and an active account.
// a, p, u and m refer to the attachment, project, user and membership in each query.
func documentReaderSQL() string {
	return documentAccessSQL("a", "u.id", "read")
}

func (s *MySQLCLIStore) DocumentSubscription(projectID, id, userID int64, topic string, subscribed *bool) (bool, error) {
	table, column, value, predicate := "document_subscriptions", "", "", ""
	switch topic {
	case updateTopic:
	case muteTopic, commentTopic:
		table, column = "document_notification_options", ",topic"
		value, predicate = ","+sqlString(topic), " AND topic="+sqlString(topic)
	default:
		return false, ErrNotFound
	}
	// Scope authorization, subscription writes and revision delivery to the same document lock.
	selectAccess := fmt.Sprintf(`SELECT u.id INTO @viewer FROM attachments a JOIN projects p ON p.id=a.project_id
 JOIN users u ON u.id=%d LEFT JOIN project_members m ON m.project_id=p.id AND m.user_id=u.id
 WHERE a.id=@document AND %s`, userID, documentReaderSQL())
	action := ""
	if subscribed != nil {
		selectAccess += " FOR UPDATE"
		if *subscribed {
			action = fmt.Sprintf("INSERT INTO %s(attachment_id,user_id%s) SELECT @document,@viewer%s WHERE @viewer IS NOT NULL ON DUPLICATE KEY UPDATE user_id=@viewer;", table, column, value)
		} else {
			action = "DELETE FROM " + table + " WHERE attachment_id=@document AND user_id=@viewer" + predicate + ";"
		}
	}
	lock := ""
	if subscribed != nil {
		lock = " FOR UPDATE"
	}
	query := fmt.Sprintf(`START TRANSACTION;
SET @document=NULL,@viewer=NULL;
SELECT id INTO @document FROM attachments WHERE id=%d AND project_id=%d AND target_type='document' AND deleted_at IS NULL%s;
%s;
%s
SELECT @document IS NOT NULL AS found,@viewer IS NOT NULL AS permitted,
 EXISTS(SELECT 1 FROM %s WHERE attachment_id=@document AND user_id=@viewer%s) AS subscribed;
COMMIT;`, id, projectID, lock, selectAccess, action, table, predicate)
	rows, err := s.queryRows(query)
	if err != nil {
		return false, err
	}
	if len(rows) != 1 || rows[0]["subscribed"] == "" {
		// A CLI response can be truncated after COMMIT. Read the durable flag
		// without repeating a write that another window may have superseded.
		verify := fmt.Sprintf(`SELECT
 EXISTS(SELECT 1 FROM attachments WHERE id=%d AND project_id=%d AND deleted_at IS NULL AND target_type='document') AS found,
 EXISTS(SELECT 1 FROM attachments a JOIN projects p ON p.id=a.project_id JOIN users u ON u.id=%d
 LEFT JOIN project_members m ON m.user_id=u.id AND m.project_id=a.project_id
 WHERE a.id=%d AND a.project_id=%d AND %s) AS permitted,
 EXISTS(SELECT 1 FROM %s WHERE attachment_id=%d AND user_id=%d%s) AS subscribed`, id, projectID, userID, id, projectID, documentReaderSQL(), table, id, userID, predicate)
		rows, err = s.queryRows(verify)
		if err != nil {
			return false, err
		}
		if len(rows) != 1 || (rows[0]["subscribed"] != "0" && rows[0]["subscribed"] != "1") {
			return false, errors.New("incomplete document subscription response")
		}
	}
	if rows[0]["found"] != "1" {
		return false, ErrNotFound
	}
	if rows[0]["permitted"] != "1" {
		return false, ErrUnauthorized
	}
	return rows[0]["subscribed"] == "1", nil
}

func notifyDocumentSubscribersSQL(id, actorID int64, condition string) string {
	return notifyDocumentTopicSQL(id, actorID, condition, false)
}

func notifyDocumentTopicSQL(id, actorID int64, condition string, comment bool) string {
	source, title, suffix := "document_subscriptions", documentUpdateTitle, " 有新版本"
	if comment {
		source, title, suffix = "document_notification_options", documentCommentTitle, " 有新评论"
		condition = "(" + condition + ") AND s.topic=" + sqlString(commentTopic)
	}
	return fmt.Sprintf(`INSERT INTO notifications(receiver_id,title,content,target_type,target_id,actor_id)
 SELECT u.id,%s,CONCAT(a.file_name,%s),'document',a.id,%d FROM %s s
 JOIN attachments a ON a.id=s.attachment_id JOIN projects p ON p.id=a.project_id JOIN users u ON u.id=s.user_id
 LEFT JOIN project_members m ON m.project_id=p.id AND m.user_id=u.id
 LEFT JOIN notifications n ON n.receiver_id=u.id AND n.target_type='document' AND n.target_id=a.id AND n.title=%s AND n.read_at IS NULL
 WHERE s.attachment_id=%d AND u.id<>%d AND n.id IS NULL AND (%s) AND %s
 AND NOT EXISTS(SELECT 1 FROM document_notification_options o WHERE o.attachment_id=a.id AND o.user_id=u.id AND o.topic=%s)`, sqlString(title), sqlString(suffix), actorID, source, sqlString(title), id, actorID, condition, documentReaderSQL(), sqlString(muteTopic))
}

func (s *MemoryStore) visibleNotificationLocked(n domain.Notification) bool {
	if n.TargetType == "document" {
		return s.canReadDocumentLocked(n.ReceiverID, s.attachments[n.TargetID])
	}
	if n.TargetType == "document_folder" {
		for k, f := range s.documentFolders {
			if f.ID == n.TargetID {
				a, err := s.resourceAccessLocked(k.projectID, 0, f.Path, n.ReceiverID)
				return err == nil && a.CanRead
			}
		}
		return false
	}
	return s.testEventVisibleLocked(n.TargetType, n.TargetID, n.ReceiverID, 0)
}

func visibleNotificationSQL(receiverID int64) string {
	return fmt.Sprintf(`((n.target_type<>'document' OR EXISTS(SELECT 1 FROM attachments a
 JOIN projects p ON p.id=a.project_id JOIN users u ON u.id=n.receiver_id LEFT JOIN project_members m ON m.project_id=a.project_id AND m.user_id=u.id
 WHERE a.id=n.target_id AND %s)) AND (n.target_type<>'document_folder' OR EXISTS(SELECT 1 FROM document_folders f
 WHERE f.id=n.target_id AND (%s & 1)<>0))) AND %s`, documentReaderSQL(), folderBitsSQL("f", "n.receiver_id"), testEventVisibleSQL("n", receiverID))
}
