package store

import (
	"encoding/json"
	"fmt"
	"regexp"
	"sort"
	"strconv"
)

var readReceiptIDPattern = regexp.MustCompile("^[a-zA-Z0-9_-]{1,80}$")

func ValidReadReceiptID(id string) bool { return readReceiptIDPattern.MatchString(id) }

type ReadReceiptParticipant struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
}
type DocumentReadReceiptResult struct {
	Mine         bool                     `json:"mine"`
	Participants []ReadReceiptParticipant `json:"participants"`
}

func (s *MemoryStore) DocumentReadReceipt(projectID, id, userID int64, receiptID string, mark bool) (DocumentReadReceiptResult, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := DocumentReadReceiptResult{Participants: []ReadReceiptParticipant{}}
	item, found := s.attachments[id]
	if !found || item.ProjectID != projectID || item.TargetType != "document" || !ValidReadReceiptID(receiptID) {
		return out, ErrNotFound
	}
	if !s.canReadDocumentLocked(userID, item) {
		return out, ErrUnauthorized
	}
	var content struct {
		Receipts map[string]bool `json:"read_receipts"`
	}
	if json.Unmarshal(s.documentEditorContent[documentContentKey{projectID, id, item.StorageKey}], &content) != nil || !content.Receipts[receiptID] {
		return out, ErrNotFound
	}
	byBlock := s.documentReadReceipts[id]
	if mark {
		if byBlock == nil {
			byBlock = make(map[string]map[int64]bool)
			s.documentReadReceipts[id] = byBlock
		}
		if byBlock[receiptID] == nil {
			byBlock[receiptID] = make(map[int64]bool)
		}
		byBlock[receiptID][userID] = true
	}
	readers := byBlock[receiptID]
	out.Mine = readers[userID]
	for uid := range readers {
		account := s.users[uid].User
		name := account.DisplayName
		if name == "" {
			name = account.Username
		}
		out.Participants = append(out.Participants, ReadReceiptParticipant{ID: uid, Name: name})
	}
	sort.Slice(out.Participants, func(i, j int) bool { return out.Participants[i].ID < out.Participants[j].ID })
	return out, nil
}

func (s *MySQLCLIStore) DocumentReadReceipt(projectID, id, userID int64, receiptID string, mark bool) (DocumentReadReceiptResult, error) {
	out := DocumentReadReceiptResult{Participants: []ReadReceiptParticipant{}}
	if !ValidReadReceiptID(receiptID) {
		return out, ErrNotFound
	}
	lock, insert := "", ""
	if mark {
		lock = " FOR UPDATE"
		insert = fmt.Sprintf("INSERT INTO document_read_receipts(attachment_id,receipt_id,user_id) SELECT %d,%s,%d WHERE @receipt_valid=1 ON DUPLICATE KEY UPDATE user_id=%d;", id, sqlString(receiptID), userID, userID)
	}
	query := fmt.Sprintf(`START TRANSACTION;
SET @receipt_valid=0;
SELECT JSON_CONTAINS_PATH(CONVERT(c.content USING utf8mb4),'one',%s) INTO @receipt_valid FROM attachments a
 JOIN projects p ON p.id=a.project_id JOIN users u ON u.id=%d
 LEFT JOIN project_members m ON m.project_id=p.id AND m.user_id=u.id
 JOIN document_editor_content c ON c.project_id=a.project_id AND c.attachment_id=a.id AND c.storage_key=a.storage_key
 WHERE a.id=%d AND a.project_id=%d AND %s%s;
%s
SELECT @receipt_valid AS valid, e.user_id, COALESCE(NULLIF(u.display_name,''),u.username) AS name
 FROM (SELECT 1) anchor LEFT JOIN document_read_receipts e ON @receipt_valid=1 AND e.attachment_id=%d AND e.receipt_id=%s
 LEFT JOIN users u ON u.id=e.user_id ORDER BY e.user_id;
COMMIT;`, sqlString("$.\"read_receipts\".\""+receiptID+"\""), userID, id, projectID, documentReaderSQL(), lock, insert, id, sqlString(receiptID))
	rows, err := s.queryRows(query)
	if err != nil {
		return out, err
	}
	if len(rows) == 0 || rows[0]["valid"] != "1" {
		return out, ErrNotFound
	}
	for _, row := range rows {
		uid, err := strconv.ParseInt(row["user_id"], 10, 64)
		if err == nil {
			out.Participants = append(out.Participants, ReadReceiptParticipant{ID: uid, Name: row["name"]})
			out.Mine = out.Mine || uid == userID
		}
	}
	return out, nil
}
