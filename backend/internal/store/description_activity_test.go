package store

import (
	"encoding/json"
	"reflect"
	"testing"
	"time"

	"project-management-system/backend/internal/domain"
)

func TestFullUpdatesRecordIndividualChangesOnce(t *testing.T) {
	s := NewMemoryStore()
	actor, _ := s.Authenticate("alice", "alice123")
	assignee, _ := s.Authenticate("bob", "bob123")
	if _, err := s.AddProjectMember(AddProjectMemberInput{ProjectID: 1, UserID: assignee.ID, Role: "developer"}); err != nil {
		t.Fatal(err)
	}
	check := func(first int64, kind string, id int64, want map[string][2]string) {
		t.Helper()
		got := map[string][2]string{}
		for _, log := range s.activityLogs {
			if log.ID < first {
				continue
			}
			if log.ActorID != actor.ID || log.ProjectID != 1 || log.TargetType != kind || log.TargetID != id {
				t.Fatalf("unexpected actor or target: %+v", log)
			}
			if _, exists := got[log.Action]; exists {
				t.Fatalf("duplicate %s", log.Action)
			}
			got[log.Action] = [2]string{log.OldValue, log.NewValue}
		}
		if !reflect.DeepEqual(got, want) {
			t.Fatalf("changes = %#v; want %#v", got, want)
		}
	}
	task, err := s.CreateTask(CreateTaskInput{ProjectID: 1, Title: "原任务", Type: "development", Priority: "P2"}, actor)
	if err != nil {
		t.Fatal(err)
	}
	first := s.nextLogID
	input := UpdateTaskInput{Title: task.Title, Description: "新描述", Type: "testing", Priority: "P0", AssigneeID: assignee.ID}
	if _, err = s.UpdateTask(task.ID, input, actor); err != nil {
		t.Fatal(err)
	}
	check(first, "task", task.ID, map[string][2]string{"description_changed": {"", "新描述"}, "type_changed": {"development", "testing"}, "priority_changed": {"P2", "P0"}, "assignee_changed": {formatID(task.AssigneeID), formatID(assignee.ID)}})
	bug, err := s.CreateBug(CreateBugInput{ProjectID: 1, Title: "缺陷", Type: "功能", Priority: "P2", Platforms: []string{"PC"}}, actor)
	if err != nil {
		t.Fatal(err)
	}
	first = s.nextLogID
	update := UpdateBugInput{Title: bug.Title, Type: "接口", Severity: bug.Severity, Priority: "P0", AssigneeID: assignee.ID, IsReproducible: true, Platforms: []string{"Android"}, ActualResult: "发生错误"}
	if _, err = s.UpdateBug(bug.ID, update, actor); err != nil {
		t.Fatal(err)
	}
	check(first, "bug", bug.ID, map[string][2]string{"assignee_changed": {formatID(bug.AssigneeID), formatID(assignee.ID)}, "status_changed": {bug.Status, "assigned"}, "type_changed": {"功能", "接口"}, "priority_changed": {"P2", "P0"}, "reproducible_changed": {"false", "true"}, "platforms_changed": {`["PC"]`, `["Android"]`}, "actual_result_changed": {"", "发生错误"}})
	first = s.nextLogID
	if _, err = s.UpdateBug(bug.ID, update, actor); err != nil {
		t.Fatal(err)
	}
	check(first, "bug", bug.ID, map[string][2]string{})
}

func TestBugDateActivityUsesLegacyStartAndIgnoresMirroredEnd(t *testing.T) {
	s := NewMemoryStore()
	actor, _ := s.Authenticate("alice", "alice123")
	bug, err := s.CreateBug(CreateBugInput{ProjectID: 1, Title: "日期", StartDate: "2026-11-01", DueDate: "2026-11-20"}, actor)
	if err != nil {
		t.Fatal(err)
	}
	first := s.nextLogID
	input := domain.DateSettingInput{EntityType: "bug", EntityID: bug.ID, FieldKey: "start_date", StartAt: "2026-11-02T09:00:00+08:00", EndAt: "2026-11-20T18:00:00+08:00"}
	setting, err := s.UpsertDateSetting(input, actor, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	input.Version = setting.Version
	input.EndAt = "2026-11-21T18:00:00+08:00"
	if _, err = s.UpsertDateSetting(input, actor, time.Now()); err != nil {
		t.Fatal(err)
	}
	if s.nextLogID != first+1 {
		t.Fatalf("want one date change, got %d", s.nextLogID-first)
	}
	log := s.activityLogs[first]
	var old, next map[string]string
	if log.Action != "date_setting_changed" || log.TargetType != "bug" || log.TargetID != bug.ID || log.ActorID != actor.ID ||
		json.Unmarshal([]byte(log.OldValue), &old) != nil || json.Unmarshal([]byte(log.NewValue), &next) != nil ||
		old["start_at"] != "2026-11-01T00:00:00+08:00" || next["start_at"] != input.StartAt || next["end_at"] != "" {
		t.Fatalf("incorrect date snapshots: %+v", log)
	}
}

func TestTaskDescriptionActivitySnapshots(t *testing.T) {
	for _, pair := range [][2]string{{"", "新增描述"}, {"旧描述", `<div data-pm-rich-text="1"><p>新描述</p></div>`}, {"清空前", ""}, {"不变", "不变"}} {
		var logs []domain.ActivityLog
		before := domain.Task{ID: 7, ProjectID: 1, Description: pair[0]}
		after := before
		after.Description = pair[1]
		appendTaskFieldActivity(before, after, domain.User{ID: 2}, nil, func(projectID, actorID int64, kind string, targetID int64, action, oldValue, newValue string) {
			logs = append(logs, domain.ActivityLog{Action: action, OldValue: oldValue, NewValue: newValue})
		})
		if pair[0] == pair[1] {
			if len(logs) != 0 {
				t.Fatalf("unchanged description logged: %+v", logs)
			}
			continue
		}
		if len(logs) != 1 || logs[0].Action != "description_changed" || logs[0].OldValue != pair[0] || logs[0].NewValue != pair[1] {
			t.Fatalf("incorrect snapshots: %+v", logs)
		}
	}
}

func TestBugDescriptionActivitySnapshots(t *testing.T) {
	subject := NewMemoryStore()
	actor, _ := subject.Authenticate("alice", "alice123")
	bug, err := subject.CreateBug(CreateBugInput{ProjectID: 1, Title: "description history", Type: "功能", Platforms: []string{"PC"}}, actor)
	if err != nil {
		t.Fatal(err)
	}
	wantCount := 0
	for _, next := range []string{"旧描述", "新描述", "", ""} {
		old := bug.Description
		bug, err = subject.UpdateBug(bug.ID, UpdateBugInput{Title: bug.Title, Description: next, Type: bug.Type, Severity: bug.Severity, Priority: bug.Priority, AssigneeID: bug.AssigneeID, Platforms: bug.Platforms}, actor)
		if err != nil {
			t.Fatal(err)
		}
		if old != next {
			wantCount++
		}
		count := 0
		var latest domain.ActivityLog
		for _, log := range subject.activityLogs {
			if log.TargetType == "bug" && log.TargetID == bug.ID && log.Action == "description_changed" {
				count++
				if log.ID > latest.ID {
					latest = log
				}
			}
		}
		if count != wantCount {
			t.Fatalf("got %d changes, want %d", count, wantCount)
		}
		if old != next && (latest.OldValue != old || latest.NewValue != next) {
			t.Fatalf("incorrect bug snapshots: %+v", latest)
		}
	}
}
