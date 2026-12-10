package store

import (
	"errors"
	"project-management-system/backend/internal/domain"
	"strings"
	"testing"
	"time"
)

func TestWorkItemDeadlineRelationships(t *testing.T) {
	for _, kind := range []string{"task", "bug"} {
		for _, tc := range []struct {
			name              string
			id                int64
			companyRole, role string
			allowed           bool
		}{
			{"admin", 1, "admin", "", true}, {"super admin", 8, "super_admin", "", true},
			{"owner", 2, "member", "owner", true}, {"creator", 3, "member", "developer", true},
			{"assignee", 4, "member", "developer", true}, {"other member", 5, "member", "developer", false},
			{"removed creator", 3, "member", "", false},
		} {
			t.Run(kind+"/"+tc.name, func(t *testing.T) {
				s := NewMemoryStore()
				actor := domain.User{ID: tc.id, CompanyRole: tc.companyRole, Status: "active"}
				s.users[actor.ID] = UserRecord{User: actor}
				if tc.role != "" {
					s.members[99] = domain.ProjectMember{ID: 99, ProjectID: 1, UserID: actor.ID, Role: tc.role}
				}
				s.tasks[99] = domain.Task{ID: 99, ProjectID: 1, CreatedBy: 3, AssigneeID: 4, Title: "Deadline", DueDate: "2099-09-10"}
				s.bugs[99] = domain.Bug{ID: 99, ProjectID: 1, CreatedBy: 3, AssigneeID: 4, Title: "Deadline", DueDate: "2099-09-10"}
				saved, err := s.UpsertDateSetting(domain.DateSettingInput{EntityType: kind, EntityID: 99, FieldKey: "due_date", EndAt: "2099-09-12T00:00:00+08:00"}, actor, time.Now())
				if tc.allowed {
					if err != nil || saved.Version != 1 {
						t.Fatalf("allowed save: %+v %v", saved, err)
					}
					_, err = s.UpsertDateSetting(domain.DateSettingInput{EntityType: kind, EntityID: 99, FieldKey: "due_date", Version: 1}, actor, time.Now())
					if err != nil {
						t.Fatalf("allowed clear: %v", err)
					}
				} else {
					if !errors.Is(err, ErrUnauthorized) {
						t.Fatalf("denied save: %v", err)
					}
					for _, due := range []string{"2099-09-13", ""} {
						if kind == "task" {
							_, err = s.UpdateTaskFields(99, UpdateTaskFieldsInput{DueDate: &due}, actor)
						} else {
							_, err = s.UpdateBug(99, UpdateBugInput{Title: "Deadline", DueDate: &due}, actor)
						}
						if !errors.Is(err, ErrUnauthorized) {
							t.Fatalf("legacy bypass %q: %v", due, err)
						}
					}
					if s.tasks[99].DueDate != "2099-09-10" || s.bugs[99].DueDate != "2099-09-10" {
						t.Fatal("denied write mutated deadline")
					}
				}
			})
		}
	}
}

func TestWorkItemDeadlineSQLRechecksCreatorUnderLock(t *testing.T) {
	for _, kind := range []string{"task", "bug"} {
		sql, err := buildDateSettingUpsertSQL(domain.DateSetting{EntityType: kind, EntityID: 99, FieldKey: "due_date"}, 0, domain.User{ID: 3, CompanyRole: "member"})
		if err != nil {
			t.Fatal(err)
		}
		for _, fragment := range []string{"assignee_id, created_by", "@date_entity_creator_id = 3", "@date_role IS NOT NULL", "@date_role = 'owner'", "FOR UPDATE", "@date_mutation_ok = 1"} {
			if !strings.Contains(sql, fragment) {
				t.Fatalf("%s missing %s", kind, fragment)
			}
		}
	}
}
