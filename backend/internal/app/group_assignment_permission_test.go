package app

import (
	"strings"
	"testing"

	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

func TestGroupAssignmentDeniedBeforeCombinedEdits(t *testing.T) {
	data := store.NewMemoryStore()
	a := &App{store: data}
	owner, _ := data.UserByID(2)
	member, _ := data.UserByID(3)
	if _, err := data.AddProjectMember(store.AddProjectMemberInput{ProjectID: 1, UserID: member.ID, Role: domain.ProjectRoleDeveloper}); err != nil {
		t.Fatal(err)
	}
	task, err := data.CreateTask(store.CreateTaskInput{ProjectID: 1, Title: "original"}, owner)
	if err != nil {
		t.Fatal(err)
	}
	bug, err := data.CreateBug(store.CreateBugInput{ProjectID: 1, Title: "original"}, owner)
	if err != nil {
		t.Fatal(err)
	}
	prep := &groupExistingFieldUpdate{
		changedKeys: map[string]bool{"title": true, "assignee": true, "status": true},
		draft: &groupCreateDraft{
			Task: &store.CreateTaskInput{Title: "blocked", AssigneeID: member.ID},
			Bug:  &store.CreateBugInput{Title: "blocked", AssigneeID: member.ID},
		},
		newStatus: "assigned",
	}
	matrix, err := data.PermissionMatrix(1)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := data.SavePermissionMatrix(1, matrix.Version, map[string]map[string]bool{"member": {"task:assign": false, "bug:assign": false}}, owner); err != nil {
		t.Fatal(err)
	}
	for kind, id := range map[string]int64{"task": task.ID, "bug": bug.ID} {
		msg, err := a.writeGroupWorkFields(1, member, groupWorkCommand{Kind: kind}, store.InstrumentItem{ID: id}, prep)
		if err != nil || !strings.Contains(msg, "权限") {
			t.Fatalf("%s confirmation: %s %v", kind, msg, err)
		}
	}
	afterTask, _ := data.TaskByID(task.ID)
	afterBug, _ := data.BugByID(bug.ID)
	if afterTask.Title != task.Title || afterTask.AssigneeID != task.AssigneeID || afterBug.Title != bug.Title || afterBug.AssigneeID != bug.AssigneeID {
		t.Fatal("revoked assignment allowed partial writes")
	}
}
