package store

import (
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"unicode"
	"unicode/utf8"

	"project-management-system/backend/internal/domain"
)

const DocumentReplyTitle = "文档评论回复了你"

type DocumentMention struct {
	UserID int64  `json:"userId"`
	Name   string `json:"name"`
}

type DocumentCommentEvent struct {
	Text                string
	Mentions            []DocumentMention
	ParentAuthorID      int64
	ParentAuthor        string
	PreviousText        string
	PreviousMentions    []DocumentMention
	LegacyEditingAuthor string
}

type documentCommentDelivery struct {
	Receiver int64  `json:"receiver"`
	Title    string `json:"title"`
	Content  string `json:"content"`
}

type documentCommentDirectory struct {
	byID   map[int64]domain.User
	byName map[string]int64
	names  map[byte][]string
}

func indexDocumentCommentUsers(readers []domain.User) documentCommentDirectory {
	byID := make(map[int64]domain.User, len(readers))
	byName := make(map[string]int64)
	for _, u := range readers {
		byID[u.ID] = u
		for _, name := range []string{u.DisplayName, u.Username} {
			if name == "" {
				continue
			}
			if old, found := byName[name]; found && old != u.ID {
				byName[name] = 0
			} else {
				byName[name] = u.ID
			}
		}
	}
	// A longer display name can contain a shorter one followed by whitespace.
	names := make(map[byte][]string)
	for label := range byName {
		names[label[0]] = append(names[label[0]], label)
	}
	for _, labels := range names {
		sort.Slice(labels, func(i, j int) bool { return len(labels[i]) > len(labels[j]) })
	}
	return documentCommentDirectory{byID, byName, names}
}

func (directory documentCommentDirectory) mentionsIn(body string, mentions []DocumentMention) map[int64]string {
	recipients := map[int64]string{}
	chosen := make(map[string][]int64, len(mentions))
	for _, m := range mentions {
		chosen[m.Name] = append(chosen[m.Name], m.UserID)
	}
	for offset := 0; offset < len(body); {
		at := strings.IndexByte(body[offset:], '@')
		if at < 0 {
			break
		}
		at += offset
		offset = at + 1
		if offset == len(body) || at > 0 && emailCharacter(body[at-1]) {
			continue
		}
		for _, name := range directory.names[body[offset]] {
			if !strings.HasPrefix(body[offset:], name) {
				continue
			}
			end := offset + len(name)
			if end < len(body) {
				r, _ := utf8.DecodeRuneInString(body[end:])
				if !unicode.IsSpace(r) && !strings.ContainsRune(",.;:!?，。；：！？、）)", r) {
					continue
				}
				// A period inside a username is part of the name, e.g. @a.b.
				if r == '.' && end+1 < len(body) && emailCharacter(body[end+1]) {
					continue
				}
			}
			if ids, explicit := chosen[name]; explicit {
				for _, id := range ids {
					if u, found := directory.byID[id]; found && (u.Username == name || u.DisplayName == name) {
						recipients[id] = MentionTitle
					}
				}
			} else if id := directory.byName[name]; id > 0 {
				recipients[id] = MentionTitle
			}
			offset = end
			break
		}
	}
	return recipients
}

func documentCommentDeliveries(events []DocumentCommentEvent, readers []domain.User, actorID int64) []documentCommentDelivery {
	if len(events) == 0 {
		return nil
	}
	directory := indexDocumentCommentUsers(readers)
	var deliveries []documentCommentDelivery
	for _, event := range events {
		if event.LegacyEditingAuthor != "" && directory.byName[event.LegacyEditingAuthor] != actorID {
			continue
		}
		recipients := directory.mentionsIn(event.Text, event.Mentions)
		if event.PreviousText != "" {
			for id := range directory.mentionsIn(event.PreviousText, event.PreviousMentions) {
				delete(recipients, id)
			}
		}
		parent := event.ParentAuthorID
		if parent <= 0 {
			parent = directory.byName[event.ParentAuthor]
		}
		if _, found := directory.byID[parent]; found && recipients[parent] == "" {
			recipients[parent] = DocumentReplyTitle
		}
		delete(recipients, actorID)
		if len(recipients) == 0 {
			continue
		}
		preview := []rune(event.Text)
		if len(preview) > 320 {
			preview = append(preview[:320], '…')
		}
		for id, title := range recipients {
			deliveries = append(deliveries, documentCommentDelivery{id, title, string(preview)})
		}
	}
	return deliveries
}

func emailCharacter(c byte) bool {
	return c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || strings.IndexByte("._+-", c) >= 0
}

func (s *MemoryStore) deliverDocumentCommentsLocked(item domain.Attachment, input CreateAttachmentInput, actorID int64) {
	var readers []domain.User
	if len(input.DocumentCommentEvents) > 0 {
		for id, account := range s.users {
			if s.canReadDocumentLocked(id, item) {
				readers = append(readers, account.User)
			}
		}
	}
	personal := map[int64]bool{}
	for _, n := range documentCommentDeliveries(input.DocumentCommentEvents, readers, actorID) {
		if !s.documentSubscriptions[item.ID][muteTopic][n.Receiver] {
			s.appendNotificationLocked(n.Receiver, n.Title, n.Content, "document", item.ID, actorID)
			personal[n.Receiver] = true
		}
	}
	if input.NewDocumentComment {
		s.notifyDocumentTopicLocked(item, actorID, commentTopic, documentCommentTitle, " 有新评论", personal)
	}
}

func (s *MySQLCLIStore) documentCommentSQL(id, actorID int64, input CreateAttachmentInput) (string, error) {
	const applied = "@apply_edit=1"
	condition := applied
	var delivery string
	if len(input.DocumentCommentEvents) > 0 {
		rows, err := s.queryRows(fmt.Sprintf("SELECT u.id,u.username,u.display_name FROM users u JOIN attachments a ON a.id=%d WHERE %s", id, documentReaderSQL()))
		if err != nil {
			return "", err
		}
		readers := make([]domain.User, 0, len(rows))
		for _, row := range rows {
			readers = append(readers, domain.User{ID: toInt64(row["id"]), Username: row["username"], DisplayName: row["display_name"]})
		}
		items := documentCommentDeliveries(input.DocumentCommentEvents, readers, actorID)
		if len(items) > 0 {
			payload, _ := json.Marshal(items)
			delivery = fmt.Sprintf(`SET @comment_notices=%s;
INSERT INTO notifications(receiver_id,title,content,target_type,target_id,actor_id)
SELECT u.id,n.title,n.preview,'document',a.id,%d FROM JSON_TABLE(@comment_notices,'$[*]' COLUMNS(
  uid BIGINT PATH '$.receiver', title VARCHAR(255) PATH '$.title', preview VARCHAR(330) PATH '$.content')) n
JOIN users u ON u.id=n.uid JOIN attachments a ON a.id=%d
WHERE @apply_edit=1 AND %s AND NOT EXISTS(SELECT 1 FROM document_notification_options o
 WHERE o.attachment_id=a.id AND o.user_id=u.id AND o.topic=%s);
INSERT INTO task_desktop_reminders(task_id,receiver_id,kind,actor_id,event_at)
SELECT a.id,u.id,'doc_mention',%d,UTC_TIMESTAMP() FROM JSON_TABLE(@comment_notices,'$[*]' COLUMNS(
  uid BIGINT PATH '$.receiver', title VARCHAR(255) PATH '$.title')) n
JOIN users u ON u.id=n.uid JOIN attachments a ON a.id=%d
WHERE @apply_edit=1 AND n.title=%s AND %s AND NOT EXISTS(SELECT 1 FROM document_notification_options o
 WHERE o.attachment_id=a.id AND o.user_id=u.id AND o.topic=%s);`, sqlString(string(payload)), actorID, id, documentReaderSQL(), sqlString(muteTopic), actorID, id, sqlString(MentionTitle), documentReaderSQL(), sqlString(muteTopic))
			condition += " AND u.id NOT IN (SELECT direct.uid FROM JSON_TABLE(@comment_notices,'$[*]' COLUMNS(uid BIGINT PATH '$.receiver')) direct)"
		}
	}
	if input.NewDocumentComment {
		delivery += notifyDocumentTopicSQL(id, actorID, condition, true) + ";"
	}
	return strings.TrimSuffix(delivery, ";"), nil
}
