package store

import (
	"errors"
	"strings"
	"testing"
	"time"

	"project-management-system/backend/internal/domain"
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
		for _, key := range []string{"start_date", "due_date"} {
			for _, role := range []string{"member", "admin"} {
				sql, err := buildDateSettingUpsertSQL(domain.DateSetting{EntityType: kind, EntityID: 99, FieldKey: key}, 0, domain.User{ID: 3, CompanyRole: role})
				if err != nil {
					t.Fatal(err)
				}
				assertSQLOrdered(t, sql, "assignee_id, created_by", "FROM "+kind+"s WHERE id = 99", "FOR UPDATE",
					"SET @date_permission_ok = EXISTS", "FROM users au", "am.project_id=@date_project_id",
					"project_permission_matrices ap ON ap.project_id=@date_project_id", "au.id=3", "au.status='active'",
					"am.role IS NOT NULL", "policy:project-view", "policy:deadline", "am.role='owner' OR @date_entity_creator_id=au.id OR @date_entity_user_id=au.id",
					"LOCK IN SHARE MODE", "SET @date_mutation_ok", "@date_permission_ok = 1", "INSERT INTO date_settings",
					"UPDATE date_settings", "DELETE FROM date_reminder_deliveries", "UPDATE "+kind+"s SET "+key,
					"WHERE id = 99 AND @date_mutation_ok = 1", "@date_permission_ok AS permission_ok", "COMMIT")
				for _, statement := range strings.Split(sql, ";\n") {
					if strings.HasPrefix(statement, "INSERT ") || strings.HasPrefix(statement, "UPDATE ") || strings.HasPrefix(statement, "DELETE ") {
						if !strings.Contains(statement, "@date_mutation_ok = 1") {
							t.Fatalf("unguarded date mutation: %s", statement)
						}
					}
				}
				if strings.Contains(sql, "field:update") || strings.Contains(sql, "%!") {
					t.Fatalf("%s %s: malformed or coupled date grant", kind, key)
				}
			}
		}
	}
}

func TestWorkItemDeadlinePatchUsesLockedBeforeImage(t *testing.T) {
	start, due := "2099-09-10", "2099-09-11"
	if a, b := changedWorkItemDates(start, due, &start, &due); a != nil || b != nil {
		t.Fatal("an unrelated edit could overwrite a concurrent date change")
	}
	for _, kind := range []string{"task", "bug"} {
		if workItemPatchGrantSQL(1, 3, kind, false, false) != "" {
			t.Fatal("unrelated edit requires date permission")
		}
		grant := workItemPatchGrantSQL(1, 3, kind, false, true)
		if strings.Contains(grant, ":assign") {
			t.Fatal("date-only patch requires assignment permission")
		}
		grant = workItemPatchGrantSQL(1, 3, kind, true, true)
		mutation := "UPDATE " + kind + "s SET due_date = NULL, assignee_id = 3 WHERE id = 99"
		var sql string
		if kind == "task" {
			sql = strings.Join(taskAuditMutationSQL(99, mutation, grant), ";")
		} else {
			sql = buildAtomicBugUpdateSQL(99, mutation, grant)
		}
		assertSQLOrdered(t, sql, "FOR UPDATE", "SET @assignment_allowed = EXISTS", "ap.project_id=@audit_old_project_id",
			"policy:project-view", "field:update", kind+":assign", "policy:deadline",
			"am.role='owner' OR @audit_old_created_by=au.id OR @audit_old_assignee_id=au.id", "LOCK IN SHARE MODE",
			mutation, "AND @assignment_allowed = 1")
	}
}
