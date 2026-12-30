package store

import (
	"slices"
	"time"

	"project-management-system/backend/internal/domain"
)

type TaskDesktopReminder struct {
	ID         int64  `json:"id"`
	ProjectID  int64  `json:"project_id"`
	TaskID     int64  `json:"entity_id"`
	EntityType string `json:"entity_type,omitempty"`
	Kind       string `json:"kind"`
	Title      string `json:"title"`
	Message    string `json:"message,omitempty"`
	ActorName  string `json:"actor_name"`
	ClaimToken string `json:"claim_token"`
}

const taskDesktopLease = 30 * time.Second

type taskDesktopEntry struct {
	receiver, task, actor int64
	kind, detail, token   string
	at, leaseUntil        time.Time
	displayed             bool
}
type desktopOccurrence struct {
	task, receiver, stamp int64
	kind                  string
}

func desktopCompleted(status string) bool {
	return status == domain.TaskStatusDone || status == domain.TaskStatusClosed
}

func desktopKindForNotification(targetType, title string) string {
	switch {
	case targetType == "bug" && (title == "BUG 指派" || title == "缺陷指派"):
		return "bug_assigned"
	case targetType == "test_case" && title == "用例指派":
		return "case_assigned"
	case title == MentionTitle && targetType == "task":
		return "task_mention"
	case title == MentionTitle && targetType == "bug":
		return "bug_mention"
	case title == MentionTitle && targetType == "document":
		return "doc_mention"
	default:
		return ""
	}
}

func (s *MemoryStore) enqueueDesktopLocked(receiver, task, actor int64, kind string, at time.Time) {
	s.desktopQueue = append(s.desktopQueue, taskDesktopEntry{receiver: receiver, task: task, actor: actor, kind: kind, at: at})
}

func (s *MemoryStore) enqueueDesktopDetailLocked(receiver, targetID, actor int64, kind, detail string, at time.Time) {
	s.desktopQueue = append(s.desktopQueue, taskDesktopEntry{receiver: receiver, task: targetID, actor: actor, kind: kind, detail: detail, at: at})
}

func (s *MemoryStore) enqueueDesktopCaseAssignedLocked(receiver, caseID, actor int64, at time.Time) {
	currentCase, ok := s.testCases[caseID]
	if !ok {
		return
	}
	for _, entry := range s.desktopQueue {
		if entry.displayed || entry.kind != "case_assigned" || entry.receiver != receiver || entry.actor != actor {
			continue
		}
		if prevCase, exists := s.testCases[entry.task]; exists && prevCase.ProjectID == currentCase.ProjectID && prevCase.VisibleTo(receiver) {
			return
		}
	}
	s.enqueueDesktopLocked(receiver, caseID, actor, "case_assigned", at)
}

func (s *MemoryStore) MaterializeTaskDesktopDates(now time.Time) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.desktopDateSeen == nil {
		s.desktopDateSeen = make(map[desktopOccurrence]bool)
	}
	for _, task := range s.tasks {
		if _, deleted := s.deletedTaskIDs[task.ID]; deleted || task.AssigneeID == 0 || dateReminderTaskComplete(task) || task.CompletedAt != nil {
			continue
		}
		for _, kind := range []string{"start", "due"} {
			field, date, clock := "start_date", task.StartDate, "00:00:00"
			if kind == "due" {
				field, date, clock = "due_date", task.DueDate, "23:59:59"
			}
			raw := date + "T" + clock + "+08:00"
			if setting, ok := s.dateSettings[dateSettingKey{"task", task.ID, field}]; ok {
				raw = setting.StartAt
				if kind == "due" {
					raw = setting.EndAt
				}
			}
			at, err := time.Parse(time.RFC3339, raw)
			if err != nil || at.After(now) {
				continue
			}
			key := desktopOccurrence{task.ID, task.AssigneeID, at.Unix(), kind}
			if !s.desktopDateSeen[key] {
				s.enqueueDesktopLocked(task.AssigneeID, task.ID, 0, kind, at)
				s.desktopDateSeen[key] = true
			}
		}
	}
	return nil
}

func (s *MemoryStore) ClaimTaskDesktopReminder(userID int64, excluded []int64, token string, now time.Time) (*TaskDesktopReminder, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	user := s.users[userID].User
	first := -1
	var firstReminder *TaskDesktopReminder
	for i, entry := range s.desktopQueue {
		if entry.receiver != userID || entry.displayed {
			continue
		}
		if entry.leaseUntil.After(now) {
			return nil, nil
		}
		var candidate *TaskDesktopReminder
		switch entry.kind {
		case "doc_invite", "doc_mention":
			item, ok := s.attachments[entry.task]
			_, projectExists := s.projects[item.ProjectID]
			if !ok || item.TargetType != "document" || !projectExists || slices.Contains(excluded, item.ProjectID) || !s.documentAccessLocked(item, userID).CanRead {
				continue
			}
			candidate = &TaskDesktopReminder{
				ID: int64(i + 1), ProjectID: item.ProjectID, TaskID: item.ID, EntityType: "document",
				Kind: entry.kind, Title: cleanCollaboratorResourceName(item.FileName, false),
				Message: entry.detail, ActorName: s.users[entry.actor].User.DisplayName, ClaimToken: token,
			}
		case "folder_invite":
			var found *memoryDocumentFolder
			var foundProjectID int64
			for k, f := range s.documentFolders {
				if f.ID == entry.task {
					found = f
					foundProjectID = k.projectID
					break
				}
			}
			if found == nil {
				continue
			}
			_, projectExists := s.projects[foundProjectID]
			access, err := s.resourceAccessLocked(foundProjectID, 0, found.Path, userID)
			if !projectExists || slices.Contains(excluded, foundProjectID) || err != nil || !access.CanRead {
				continue
			}
			candidate = &TaskDesktopReminder{
				ID: int64(i + 1), ProjectID: foundProjectID, TaskID: found.ID, EntityType: "document_folder",
				Kind: entry.kind, Title: cleanCollaboratorResourceName(found.Path, true),
				Message: entry.detail, ActorName: s.users[entry.actor].User.DisplayName, ClaimToken: token,
			}
		case "bug_assigned", "bug_mention":
			bug, ok := s.bugByIDLocked(entry.task)
			_, projectExists := s.projects[bug.ProjectID]
			if !ok || !projectExists || slices.Contains(excluded, bug.ProjectID) || !s.canViewProjectLocked(user, bug.ProjectID) {
				continue
			}
			candidate = &TaskDesktopReminder{
				ID: int64(i + 1), ProjectID: bug.ProjectID, TaskID: bug.ID, EntityType: "bug",
				Kind: entry.kind, Title: bug.Title,
				Message: entry.detail, ActorName: s.users[entry.actor].User.DisplayName, ClaimToken: token,
			}
		case "case_assigned":
			testCase, ok := s.testCases[entry.task]
			_, projectExists := s.projects[testCase.ProjectID]
			if !ok || !testCase.VisibleTo(userID) || !projectExists || slices.Contains(excluded, testCase.ProjectID) || !s.canViewProjectLocked(user, testCase.ProjectID) {
				continue
			}
			candidate = &TaskDesktopReminder{
				ID: int64(i + 1), ProjectID: testCase.ProjectID, TaskID: testCase.ID, EntityType: "test_case",
				Kind: entry.kind, Title: s.testCaseFeatureLabelLocked(testCase),
				ActorName: s.users[entry.actor].User.DisplayName, ClaimToken: token,
			}
		case "task_mention":
			task, ok := s.taskByIDLocked(entry.task)
			_, projectExists := s.projects[task.ProjectID]
			if !ok || !projectExists || slices.Contains(excluded, task.ProjectID) || !s.canViewProjectLocked(user, task.ProjectID) {
				continue
			}
			candidate = &TaskDesktopReminder{
				ID: int64(i + 1), ProjectID: task.ProjectID, TaskID: task.ID, EntityType: "task",
				Kind: entry.kind, Title: task.Title,
				Message: entry.detail, ActorName: s.users[entry.actor].User.DisplayName, ClaimToken: token,
			}
		default:
			task, ok := s.taskByIDLocked(entry.task)
			_, projectExists := s.projects[task.ProjectID]
			if !ok || !projectExists || slices.Contains(excluded, task.ProjectID) || !s.canViewProjectLocked(user, task.ProjectID) {
				continue
			}
			candidate = &TaskDesktopReminder{
				ID: int64(i + 1), ProjectID: task.ProjectID, TaskID: task.ID,
				Kind: entry.kind, Title: task.Title,
				ActorName: s.users[entry.actor].User.DisplayName, ClaimToken: token,
			}
		}
		if first < 0 || entry.at.Before(s.desktopQueue[first].at) {
			first = i
			firstReminder = candidate
		}
	}
	if first < 0 || firstReminder == nil {
		return nil, nil
	}
	entry := &s.desktopQueue[first]
	entry.token, entry.leaseUntil = token, now.Add(taskDesktopLease)
	return firstReminder, nil
}

func (s *MemoryStore) AckTaskDesktopReminder(userID, id int64, token string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if id <= 0 || id > int64(len(s.desktopQueue)) {
		return ErrNotFound
	}
	entry := &s.desktopQueue[id-1]
	if entry.receiver != userID || token == "" || token != entry.token {
		return ErrNotFound
	}
	entry.displayed = true
	return nil
}
