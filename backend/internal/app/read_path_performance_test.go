package app

import (
	"testing"
	"time"

	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

type activitySummaryReadStore struct{ store.Store }

func (*activitySummaryReadStore) ListTasks(int64) []domain.Task {
	panic("activity must not hydrate the full task list")
}

func (*activitySummaryReadStore) ListBugs(int64) []domain.Bug {
	panic("activity must not hydrate the full defect list")
}

func TestActivityFeedsAvoidFullListHydration(t *testing.T) {
	a := &App{store: &activitySummaryReadStore{Store: store.NewMemoryStore()}}
	a.taskActivityLogs(1)
	a.bugActivityLogs(1)
}

type performanceReadStore struct {
	store.Store
	users                       []domain.User
	directoryReads, targetReads int
}

func (s *performanceReadStore) ProjectMemberDirectory(ids []int64) (store.ProjectMemberDirectory, error) {
	s.directoryReads++
	directory := store.ProjectMemberDirectory{Members: make(map[int64][]domain.ProjectMember), Users: s.users}
	for _, id := range ids {
		directory.Members[id] = []domain.ProjectMember{{ProjectID: id, UserID: 2}, {ProjectID: id, UserID: 2}, {ProjectID: id, UserID: 999}}
	}
	return directory, nil
}

func (s *performanceReadStore) UserByID(int64) (domain.User, bool) {
	panic("list rendering must not query individual users")
}

func (s *performanceReadStore) ListNotifications(receiverID int64) []domain.Notification {
	return []domain.Notification{
		{ID: 4, ReceiverID: receiverID, TargetType: "task", TargetID: 1},
		{ID: 3, ReceiverID: receiverID, TargetType: "task", TargetID: 1},
		{ID: 2, ReceiverID: receiverID, TargetType: "bug", TargetID: 1},
		{ID: 1, ReceiverID: receiverID, TargetType: "bug", TargetID: 1},
	}
}

func (s *performanceReadStore) NotificationBelongsToProject(n domain.Notification, projectID int64) bool {
	s.targetReads++
	return n.TargetType == "task" && projectID == 7
}

func TestProjectMemberSummariesReuseUserDirectory(t *testing.T) {
	s := &performanceReadStore{users: []domain.User{
		{ID: 1, CompanyRole: domain.CompanyRoleSuperAdmin, Status: "active", DisplayName: "admin"},
		{ID: 2, CompanyRole: domain.CompanyRoleMember, Status: "active", DisplayName: "member"},
		{ID: 3, CompanyRole: domain.CompanyRoleSuperAdmin, Status: "disabled"},
	}}
	a := &App{store: s}
	projects := []domain.Project{{ID: 7}, {ID: 8}}
	items, err := a.projectListItems(projects)
	if err != nil || s.directoryReads != 1 {
		t.Fatalf("directory reads=%d err=%v", s.directoryReads, err)
	}
	for _, item := range items {
		if item.MemberCount != 2 || len(item.Members) != 2 || item.Members[0].UserID != 1 || item.Members[1].DisplayName != "member" {
			t.Fatalf("membership/order/summary changed: %+v", item)
		}
	}
	if got := participatingProjects(items, 1); len(got) != 2 {
		t.Fatalf("implicit admin memberships lost: %+v", got)
	}
	if got := participatingProjects(items, 3); len(got) != 0 {
		t.Fatalf("disabled admin included: %+v", got)
	}
}

func TestProjectNotificationsReuseOnlyWithinRequest(t *testing.T) {
	s := &performanceReadStore{}
	a := &App{store: s}
	items := a.projectScopedNotifications(12, 7)
	if len(items) != 2 || items[0].ID != 4 || items[1].ID != 3 || s.targetReads != 2 {
		t.Fatalf("items=%+v target reads=%d", items, s.targetReads)
	}
	if got := a.projectScopedNotifications(12, 8); len(got) != 0 || s.targetReads != 4 {
		t.Fatalf("cross-project cache leak: %+v", got)
	}
	if got := a.projectScopedNotifications(12, 0); len(got) != 4 || s.targetReads != 4 {
		t.Fatalf("unscoped notifications changed: %+v", got)
	}
}

type notificationActorReadStore struct {
	performanceReadStore
	actorReads []int64
}

func (s *notificationActorReadStore) ListNotifications(receiverID int64) []domain.Notification {
	items := s.performanceReadStore.ListNotifications(receiverID)
	for i := range items {
		if items[i].TargetType == "task" {
			items[i].ActorID = 20
		} else {
			items[i].ActorID = 30
		}
	}
	return items
}

func (s *notificationActorReadStore) UserByID(id int64) (domain.User, bool) {
	s.actorReads = append(s.actorReads, id)
	return domain.User{ID: id, DisplayName: "sender", AvatarURL: "avatar"}, id == 20
}

func TestProjectNotificationsReadActorsAfterFiltering(t *testing.T) {
	s := &notificationActorReadStore{}
	a := &App{store: s}
	scoped := a.projectScopedNotifications(12, 7)
	if len(s.actorReads) != 1 || s.actorReads[0] != 20 || len(scoped) != 2 {
		t.Fatalf("scoped actor reads %v, notifications %+v", s.actorReads, scoped)
	}
	for _, item := range scoped {
		if item.Actor == nil || item.Actor.ID != 20 || item.Actor.DisplayName != "sender" || item.Actor.AvatarURL != "avatar" {
			t.Fatalf("missing actor details: %+v", item)
		}
	}
	s.actorReads = nil
	all := a.projectScopedNotifications(12, 0)
	if len(s.actorReads) != 2 || len(all) != 4 || all[0].Actor == nil || all[2].Actor != nil {
		t.Fatalf("unscoped actors %v, notifications %+v", s.actorReads, all)
	}
}

func TestUnreadNotificationSummaryCountsPastPreview(t *testing.T) {
	read := time.Now()
	items := make([]domain.Notification, 100)
	for i := range items {
		items[i].ID = int64(100 - i)
		if i%2 == 0 {
			items[i].ReadAt = &read
		}
	}
	total, preview := summarizeUnreadNotifications(items, 20)
	if total != 50 || len(preview) != 20 || preview[0].ID != 99 || preview[19].ID != 61 {
		t.Fatalf("unexpected unread count %d or preview %+v", total, preview)
	}
	countOnly, empty := summarizeUnreadNotifications(items, 0)
	if countOnly != total || len(empty) != 0 || cap(empty) != 0 {
		t.Fatalf("count-only read allocated a preview or lost notifications: %d, %v", countOnly, empty)
	}
}
