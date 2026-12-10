package store

import (
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"

	"project-management-system/backend/internal/domain"
)

const documentReminderTitle = "文档日期提醒"

var documentReminderID = regexp.MustCompile(`^[a-f0-9]{32}$`)

func ValidDocumentReminderID(id string) bool { return documentReminderID.MatchString(id) }

type documentReminderKey struct {
	block  string
	userID int64
}
type documentReminderSetting struct {
	due     int64
	handled bool
}
type ReminderFileRevision string

func (r ReminderFileRevision) Error() string { return "the reminder is stored in the uploaded DOCX" }

type NativeReminderDefinition struct {
	Revision string
	Due      int64
}

func (s *MemoryStore) documentReminderDefinitions(item domain.Attachment) map[string]int64 {
	var content struct {
		Reminders map[string]int64 `json:"reminders"`
	}
	raw := s.documentEditorContent[documentContentKey{item.ProjectID, item.ID, item.StorageKey}]
	if json.Unmarshal(raw, &content) != nil {
		return nil
	}
	return content.Reminders
}

func (s *MemoryStore) reconcileDocumentRemindersLocked(item domain.Attachment) {
	rows := s.documentReminders[item.ID]
	if len(rows) == 0 {
		return
	}
	defs := s.documentReminderDefinitions(item)
	for key, entry := range rows {
		due, ok := defs[key.block]
		if !ok {
			delete(rows, key)
		} else if due != entry.due {
			rows[key] = documentReminderSetting{due: due}
		}
	}
}

func (s *MemoryStore) DocumentReminder(projectID, id int64, block string, userID int64, change bool, at *time.Time, native *NativeReminderDefinition) (*time.Time, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	item, ok := s.attachments[id]
	if !ok || item.ProjectID != projectID || item.TargetType != "document" || !ValidDocumentReminderID(block) {
		return nil, ErrNotFound
	}
	if !s.canReadDocumentLocked(userID, item) {
		return nil, ErrUnauthorized
	}
	rows := s.documentReminders[id]
	key := documentReminderKey{block, userID}
	if change && at != nil {
		due, exists := s.documentReminderDefinitions(item)[block]
		_, hasContent := s.documentEditorContent[documentContentKey{projectID, id, item.StorageKey}]
		if !hasContent && strings.HasSuffix(strings.ToLower(item.FileName), ".docx") {
			if native == nil {
				return nil, ReminderFileRevision(item.StorageKey)
			}
			if native.Revision != item.StorageKey {
				return nil, ErrVersionConflict
			}
			due, exists = native.Due, true
		} else if native != nil {
			return nil, ErrVersionConflict
		}
		if !exists {
			return nil, ErrNotFound
		}
		if due != at.Unix() {
			return nil, ErrVersionConflict
		}
		if rows == nil {
			rows = make(map[documentReminderKey]documentReminderSetting)
			s.documentReminders[id] = rows
		}
		if entry, found := rows[key]; !found || entry.due != due {
			rows[key] = documentReminderSetting{due: due}
		}
	} else if change {
		delete(rows, key)
	}
	if entry, found := rows[key]; found {
		value := time.Unix(entry.due, 0).UTC()
		return &value, nil
	}
	return nil, nil
}

func (s *MemoryStore) DeliverDocumentReminders(now time.Time, limit int) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	for id, rows := range s.documentReminders {
		item := s.attachments[id]
		for key, entry := range rows {
			if limit <= 0 {
				return nil
			}
			if entry.handled || entry.due > now.Unix() {
				continue
			}
			limit--
			if !s.canReadDocumentLocked(key.userID, item) {
				delete(rows, key)
				continue
			}
			content := item.FileName + " · " + time.Unix(entry.due, 0).UTC().Format("2006-01-02 15:04 UTC")
			if !s.documentSubscriptions[id][muteTopic][key.userID] {
				s.appendNotificationLocked(key.userID, documentReminderTitle, content, "document", id)
			}
			entry.handled = true
			rows[key] = entry
		}
	}
	return nil
}

func reconcileDocumentRemindersSQL(id int64, condition string) string {
	join := ` FROM document_reminders r JOIN attachments a ON a.id=r.attachment_id
 LEFT JOIN document_editor_content c ON c.project_id=a.project_id AND c.attachment_id=a.id AND c.storage_key=a.storage_key`
	value := `CAST(JSON_UNQUOTE(JSON_EXTRACT(CONVERT(c.content USING utf8mb4),CONCAT('$.reminders."',r.block_key,'"'))) AS SIGNED)`
	where := fmt.Sprintf(" WHERE r.attachment_id=%d AND (%s)", id, condition)
	return "DELETE r" + join + where + " AND " + value + " IS NULL;\nUPDATE " + strings.TrimPrefix(join, " FROM ") + " SET r.due_unix=" + value + ",r.handled=0" + where + " AND r.due_unix<>" + value
}

func (s *MySQLCLIStore) DocumentReminder(projectID, id int64, block string, userID int64, change bool, at *time.Time, native *NativeReminderDefinition) (*time.Time, error) {
	if !ValidDocumentReminderID(block) {
		return nil, ErrNotFound
	}
	lock := ""
	if change {
		lock = " FOR UPDATE"
	}
	action := ""
	recheck := ""
	if native != nil {
		recheck = fmt.Sprintf("SET @same_revision=(@native AND BINARY @revision=BINARY %s),@due=IF(@native AND BINARY @revision=BINARY %s,%d,NULL);", sqlString(native.Revision), sqlString(native.Revision), native.Due)
	}
	if change && at == nil {
		action = fmt.Sprintf("DELETE FROM document_reminders WHERE attachment_id=@document AND user_id=@viewer AND block_key=%s;", sqlString(block))
	} else if change {
		action = fmt.Sprintf(`INSERT INTO document_reminders(attachment_id,block_key,user_id,due_unix)
 SELECT @document,%s,@viewer,@due WHERE @viewer IS NOT NULL AND @due=%d
 ON DUPLICATE KEY UPDATE handled=IF(due_unix=@due,handled,FALSE),due_unix=@due;`, sqlString(block), at.Unix())
	}
	query := fmt.Sprintf(`START TRANSACTION;
 SET @document=NULL,@viewer=NULL,@due=NULL,@native=FALSE,@revision=NULL,@same_revision=TRUE;
 SELECT id INTO @document FROM attachments WHERE id=%d AND project_id=%d AND target_type='document' AND deleted_at IS NULL%s;
 SELECT u.id,CAST(JSON_UNQUOTE(JSON_EXTRACT(CONVERT(c.content USING utf8mb4),%s)) AS SIGNED),
 (c.content IS NULL AND LOWER(a.file_name) LIKE '%%.docx'),a.storage_key INTO @viewer,@due,@native,@revision
 FROM attachments a JOIN projects p ON p.id=a.project_id JOIN users u ON u.id=%d
 LEFT JOIN project_members m ON m.project_id=p.id AND m.user_id=u.id
 LEFT JOIN document_editor_content c ON c.project_id=a.project_id AND c.attachment_id=a.id AND c.storage_key=a.storage_key
 WHERE a.id=@document AND %s%s;
 %s
 %s
 SELECT @document IS NOT NULL AS found,@viewer IS NOT NULL AS permitted,@native AS native,@revision AS revision,@same_revision AS same_revision,COALESCE(CAST(@due AS CHAR),'') AS current_due,
 COALESCE((SELECT CAST(due_unix AS CHAR) FROM document_reminders WHERE attachment_id=@document AND user_id=@viewer AND block_key=%s),'') AS due;
 COMMIT;`, id, projectID, lock, sqlString("$.reminders.\""+block+"\""), userID, documentReaderSQL(), lock, recheck, action, sqlString(block))
	rows, err := s.queryRows(query)
	if err != nil {
		return nil, err
	}
	if len(rows) != 1 || rows[0]["found"] == "" {
		return nil, errors.New("incomplete document reminder response")
	}
	row := rows[0]
	if row["found"] != "1" {
		return nil, ErrNotFound
	}
	if row["permitted"] != "1" {
		return nil, ErrUnauthorized
	}
	if change && at != nil {
		if row["native"] == "1" && native == nil {
			return nil, ReminderFileRevision(row["revision"])
		}
		if row["same_revision"] != "1" {
			return nil, ErrVersionConflict
		}
		if row["current_due"] == "" {
			return nil, ErrNotFound
		}
		if toInt64(row["current_due"]) != at.Unix() {
			return nil, ErrVersionConflict
		}
	}
	if row["due"] != "" {
		at := time.Unix(toInt64(row["due"]), 0).UTC()
		return &at, nil
	}
	return nil, nil
}

func (s *MySQLCLIStore) DeliverDocumentReminders(now time.Time, limit int) error {
	if limit <= 0 {
		return nil
	}
	rows, err := s.queryRows(fmt.Sprintf("SELECT attachment_id,block_key,user_id FROM document_reminders WHERE handled=0 AND due_unix<=%d ORDER BY due_unix,attachment_id,block_key,user_id LIMIT %d", now.Unix(), limit))
	if err != nil || len(rows) == 0 {
		return err
	}
	// One CLI invocation per batch. Lock documents before settings, as revision saves do.
	var batch strings.Builder
	for _, row := range rows {
		id, userID, key := toInt64(row["attachment_id"]), toInt64(row["user_id"]), row["block_key"]
		if !ValidDocumentReminderID(key) || id <= 0 || userID <= 0 {
			return errors.New("invalid stored document reminder")
		}
		fmt.Fprintf(&batch, `START TRANSACTION;
 SET @doc=NULL,@due=NULL,@viewer=NULL;
 SELECT id INTO @doc FROM attachments WHERE id=%d FOR UPDATE;
 SELECT due_unix INTO @due FROM document_reminders WHERE attachment_id=@doc AND user_id=%d AND block_key=%s AND handled=0 AND due_unix<=%d FOR UPDATE;
 SELECT u.id INTO @viewer FROM attachments a JOIN projects p ON p.id=a.project_id JOIN users u ON u.id=%d
 LEFT JOIN project_members m ON m.project_id=p.id AND m.user_id=u.id WHERE a.id=@doc AND @due IS NOT NULL AND %s FOR UPDATE;
 INSERT INTO notifications(receiver_id,title,content,target_type,target_id)
 SELECT @viewer,%s,CONCAT(file_name,' · ',DATE_FORMAT(TIMESTAMPADD(SECOND,@due,CAST('1970-01-01' AS DATETIME)),'%%Y-%%m-%%d %%H:%%i UTC')),'document',id
 FROM attachments WHERE id=@doc AND @viewer IS NOT NULL AND NOT EXISTS
 (SELECT 1 FROM document_notification_options WHERE attachment_id=@doc AND user_id=@viewer AND topic=%s);
 UPDATE document_reminders SET handled=1 WHERE attachment_id=@doc AND user_id=@viewer AND block_key=%s AND @due IS NOT NULL;
 DELETE FROM document_reminders WHERE attachment_id=@doc AND user_id=%d AND block_key=%s AND @due IS NOT NULL AND @viewer IS NULL;
 COMMIT;
`, id, userID, sqlString(key), now.Unix(), userID, documentReaderSQL(), sqlString(documentReminderTitle), sqlString(muteTopic), sqlString(key), userID, sqlString(key))
	}
	return s.execOnly(batch.String())
}
