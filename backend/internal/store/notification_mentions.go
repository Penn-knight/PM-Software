package store

import (
	"fmt"
	"sort"
	"strconv"
	"strings"

	"project-management-system/backend/internal/domain"
)

const MentionTitle = "评论提到了你"
const LegacyMentionContent = "你在评论中被提及"

type MentionDetails struct {
	TargetTitle    string
	CommentContent string
}

type mentionEventKey struct {
	targetType                string
	targetID, actorID, second int64
}

func mentionKey(n domain.Notification) mentionEventKey {
	return mentionEventKey{n.TargetType, n.TargetID, n.ActorID, n.CreatedAt.Unix()}
}

func originalMentionContent(value string) string {
	if value == LegacyMentionContent || strings.TrimSpace(value) == "" {
		return ""
	}
	return value
}

func mentionsUsername(comment, username string) bool {
	for _, name := range mentionedUsernames(comment) {
		if strings.EqualFold(name, username) {
			return true
		}
	}
	return false
}

func (s *MemoryStore) ProjectMentionDetails(receiverID, projectID int64, mentions []domain.Notification) map[int64]MentionDetails {
	s.mu.RLock()
	defer s.mu.RUnlock()
	result := make(map[int64]MentionDetails)
	project, exists := s.projects[projectID]
	receiver, found := s.users[receiverID]
	if !exists || !found || !s.canViewProjectLocked(receiver.User, projectID) {
		return result
	}
	counts := make(map[mentionEventKey]int)
	for _, n := range mentions {
		if n.Title == MentionTitle && n.ReceiverID == receiverID {
			counts[mentionKey(n)]++
		}
	}
	for _, n := range mentions {
		if n.Title != MentionTitle || n.ReceiverID != receiverID || !s.commentTargetExistsLocked(n.TargetType, n.TargetID, projectID) ||
			!s.testEventVisibleLocked(n.TargetType, n.TargetID, receiverID, projectID) {
			continue
		}
		var title string
		switch n.TargetType {
		case "task":
			title = s.tasks[n.TargetID].Title
		case "bug":
			title = s.bugs[n.TargetID].Title
		case "test_case":
			title = s.testCases[n.TargetID].Title
		case "test_run_result":
			r := s.testRunResults[n.TargetID]
			title = s.testRuns[r.TestRunID].Name
			if c, ok := s.testCases[r.TestCaseID]; ok && c.ProjectID == projectID && c.Title != "" {
				title = c.Title
			}
		case "document":
			title = project.Name
		default:
			continue
		}
		body := originalMentionContent(n.Content)
		if body == "" && n.ActorID > 0 && !n.CreatedAt.IsZero() && counts[mentionKey(n)] == 1 {
			// The in-memory activity sequence is append-only. Inspect only records
			// from the notification's second, matching MySQL DATETIME precision.
			second := n.CreatedAt.Unix()
			start := sort.Search(int(s.nextLogID-1), func(i int) bool { return s.activityLogs[int64(i)+1].CreatedAt.Unix() >= second })
			for id := int64(start) + 1; id < s.nextLogID; id++ {
				log := s.activityLogs[id]
				if log.CreatedAt.Unix() != second {
					break
				}
				if log.ProjectID != projectID || log.TargetType != n.TargetType || log.TargetID != n.TargetID || log.ActorID != n.ActorID || log.Action != "commented" || !mentionsUsername(log.NewValue, receiver.User.Username) {
					continue
				}
				if body != "" {
					body = ""
					break
				}
				body = log.NewValue
			}
		}
		result[n.ID] = MentionDetails{title, body}
	}
	return result
}

// The target join both resolves a title and excludes deleted or out-of-project
// items. Document comments in this API are attached to the project itself.
func mentionTargetSQL(kind string, receiverID int64) (string, string) {
	switch kind {
	case "task", "bug":
		return "JOIN " + kind + "s t ON t.id=n.target_id AND t.project_id=p.id AND t.deleted_at IS NULL", "t.title"
	case "test_case":
		return "JOIN test_cases t ON t.id=n.target_id AND t.project_id=p.id AND t.deleted_at IS NULL AND " + testCaseVisibleSQL("t.", receiverID), "t.title"
	case "test_run_result":
		return "JOIN test_run_results r ON r.id=n.target_id JOIN test_runs t ON t.id=r.test_run_id AND t.project_id=p.id AND t.deleted_at IS NULL JOIN test_cases c ON c.id=r.test_case_id AND c.project_id=p.id AND c.deleted_at IS NULL AND " + testCaseVisibleSQL("c.", receiverID), "COALESCE(c.title,t.name)"
	case "document":
		return "AND p.id=n.target_id", "p.name"
	}
	return "", ""
}

func (s *MySQLCLIStore) ProjectMentionDetails(receiverID, projectID int64, mentions []domain.Notification) map[int64]MentionDetails {
	return projectMentionDetailsWithQuery(receiverID, projectID, mentions, s.queryRows)
}

func projectMentionDetailsWithQuery(receiverID, projectID int64, mentions []domain.Notification, queryRows func(string) ([]map[string]string, error)) map[int64]MentionDetails {
	result := make(map[int64]MentionDetails)
	byKind := make(map[string][]int64)
	counts := make(map[mentionEventKey]int)
	byID := make(map[int64]domain.Notification)
	for _, n := range mentions {
		if n.ReceiverID != receiverID || n.Title != MentionTitle {
			continue
		}
		byID[n.ID] = n
		byKind[n.TargetType] = append(byKind[n.TargetType], n.ID)
		counts[mentionKey(n)]++
	}
	for kind, ids := range byKind {
		targetJoin, title := mentionTargetSQL(kind, receiverID)
		if title == "" {
			continue
		}
		for len(ids) > 0 {
			batch := ids[:min(256, len(ids))]
			ids = ids[len(batch):]
			keys := make([]string, len(batch))
			for i, id := range batch {
				keys[i] = strconv.FormatInt(id, 10)
			}
			// Recover only original creation events. Never use subsequently edited
			// comment text, or choose the closest of multiple possible comments.
			query := fmt.Sprintf(`SELECT n.id,%s AS target_title,u.username,l.new_value AS original_comment
FROM notifications n JOIN users u ON u.id=n.receiver_id JOIN projects p ON p.id=%d AND p.deleted_at IS NULL %s
LEFT JOIN activity_logs l ON COALESCE(n.content,'') IN ('',%s) AND n.actor_id>0 AND l.project_id=p.id AND l.target_type=n.target_type AND l.target_id=n.target_id AND l.actor_id=n.actor_id AND l.action='commented' AND l.created_at=n.created_at
WHERE n.receiver_id=%d AND n.title=%s AND n.target_type=%s AND n.id IN (%s)`,
				title, projectID, targetJoin, sqlString(LegacyMentionContent), receiverID, sqlString(MentionTitle), sqlString(kind), strings.Join(keys, ","))
			rows, err := queryRows(query)
			if err != nil {
				continue
			}
			matches := make(map[int64]int)
			for _, row := range rows {
				id := toInt64(row["id"])
				n := byID[id]
				detail, seen := result[id]
				if !seen {
					detail = MentionDetails{row["target_title"], originalMentionContent(n.Content)}
				}
				if counts[mentionKey(n)] == 1 && mentionsUsername(row["original_comment"], row["username"]) {
					matches[id]++
					if matches[id] == 1 {
						detail.CommentContent = row["original_comment"]
					} else {
						detail.CommentContent = ""
					}
				}
				result[id] = detail
			}
		}
	}
	return result
}
