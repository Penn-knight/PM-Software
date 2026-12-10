package store

import (
	"errors"
	"fmt"
	"reflect"
	"sort"
	"strings"
	"testing"
	"time"

	"project-management-system/backend/internal/domain"
)

func TestWorkItemGroupLookupIsBoundedAndScoped(t *testing.T) {
	for _, response := range []struct {
		name string
		rows []map[string]string
		err  error
		want bool
	}{
		{"found", []map[string]string{{"id": "41"}}, nil, true},
		{"missing or inaccessible", nil, nil, false},
		{"query failure", nil, errors.New("unavailable"), false},
	} {
		t.Run(response.name, func(t *testing.T) {
			calls := 0
			got := taskGroupExistsWithQuery(7, 9, 41, 2, func(sql string) ([]map[string]string, error) {
				calls++
				for _, scope := range []string{
					"SELECT g.id FROM task_groups g", "g.id=41", "g.project_id=7", "g.task_list_id=9",
					"g.task_list_id=0 AND g.created_by=2",
					"FROM task_lists l WHERE l.id=g.task_list_id AND l.project_id=g.project_id", "LIMIT 1",
				} {
					if !strings.Contains(sql, scope) {
						t.Fatalf("missing scope %q: %s", scope, sql)
					}
				}
				if strings.Contains(sql, "COUNT(") || strings.Contains(sql, "ORDER BY") || strings.Contains(sql, "FROM tasks ") {
					t.Fatalf("existence check hydrated group counts: %s", sql)
				}
				return response.rows, response.err
			})
			if got != response.want || calls != 1 {
				t.Fatalf("valid=%v, queries=%d; want %v, 1", got, calls, response.want)
			}
		})
	}
}

func groupCountFixture() *MemoryStore {
	s := NewMemoryStore()
	s.taskLists = map[int64]domain.TaskList{10: {ID: 10, ProjectID: 1}, 20: {ID: 20, ProjectID: 2}}
	s.bugLists = map[int64]domain.BugList{10: {ID: 10, ProjectID: 1}, 20: {ID: 20, ProjectID: 2}}
	s.taskGroups = map[int64]domain.TaskGroup{}
	s.bugGroups = map[int64]domain.BugGroup{}
	for _, g := range []domain.TaskGroup{
		{ID: 11, ProjectID: 1, TaskListID: 10, CreatedBy: 2, SortOrder: 9},
		{ID: 12, ProjectID: 1, TaskListID: 10, CreatedBy: 3, SortOrder: 1},
		{ID: 13, ProjectID: 1, CreatedBy: 2, SortOrder: 1},
		{ID: 14, ProjectID: 1, CreatedBy: 3}, // Another user's personal group.
		{ID: 15, ProjectID: 2, TaskListID: 20, CreatedBy: 2},
		{ID: 16, ProjectID: 1, TaskListID: 20, CreatedBy: 2}, // Cross-project list.
		{ID: 17, ProjectID: 1, TaskListID: 99, CreatedBy: 2}, // Missing list.
	} {
		s.taskGroups[g.ID] = g
		s.bugGroups[g.ID] = domain.BugGroup{ID: g.ID, ProjectID: g.ProjectID, BugListID: g.TaskListID, CreatedBy: g.CreatedBy, SortOrder: g.SortOrder}
	}
	s.tasks = map[int64]domain.Task{}
	s.bugs = map[int64]domain.Bug{}
	for id, group := range []int64{11, 11, 12, 13, 14, 15, 16, 17, 999, 0} {
		s.tasks[int64(id+1)] = domain.Task{ID: int64(id + 1), ProjectID: 1, TaskGroupID: group}
		s.bugs[int64(id+1)] = domain.Bug{ID: int64(id + 1), ProjectID: 1, BugGroupID: group}
	}
	s.deletedTaskIDs[2] = time.Now()
	s.deletedBugIDs[2] = time.Now()
	return s
}

func TestMemoryGroupCountsPreserveVisibilityOrderAndDeletion(t *testing.T) {
	s := groupCountFixture()
	actor := domain.User{ID: 2}
	for attempt := 0; attempt < 2; attempt++ {
		tasks, err := s.ListTaskGroups(1, actor)
		if err != nil {
			t.Fatal(err)
		}
		bugs, err := s.ListBugGroups(1, actor)
		if err != nil {
			t.Fatal(err)
		}
		legacyTasks, _ := legacyTaskGroupsForBenchmark(s, 1, actor)
		legacyBugs, _ := legacyBugGroupsForBenchmark(s, 1, actor)
		if !reflect.DeepEqual(tasks, legacyTasks) || !reflect.DeepEqual(bugs, legacyBugs) {
			t.Fatal("optimized group lists differ from the previous implementation")
		}
		taskCounts, bugCounts := [][2]int64{}, [][2]int64{}
		for _, g := range tasks {
			taskCounts = append(taskCounts, [2]int64{g.ID, int64(g.TaskCount)})
		}
		for _, g := range bugs {
			bugCounts = append(bugCounts, [2]int64{g.ID, int64(g.BugCount)})
		}
		want := [][2]int64{{12, 1}, {13, 1}, {11, 1}}
		if !reflect.DeepEqual(taskCounts, want) || !reflect.DeepEqual(bugCounts, want) {
			t.Fatalf("unexpected group order/counts: tasks=%v bugs=%v", taskCounts, bugCounts)
		}
	}
	if s.taskGroups[11].TaskCount != 0 || s.bugGroups[11].BugCount != 0 {
		t.Fatal("listing mutated stored counts")
	}
	// Fresh account state and project visibility still control the list read.
	for _, projectID := range []int64{2, 99} {
		if _, err := s.ListTaskGroups(projectID, actor); err != ErrUnauthorized {
			t.Fatalf("task project access: %v", err)
		}
		if _, err := s.ListBugGroups(projectID, actor); err != ErrUnauthorized {
			t.Fatalf("bug project access: %v", err)
		}
	}
	record := s.users[actor.ID]
	record.User.Status = "disabled"
	s.users[actor.ID] = record
	if _, err := s.ListTaskGroups(1, actor); err != ErrUnauthorized {
		t.Fatalf("disabled task access: %v", err)
	}
	if _, err := s.ListBugGroups(1, actor); err != ErrUnauthorized {
		t.Fatalf("disabled bug access: %v", err)
	}
}

func BenchmarkMemoryGroupCounts(b *testing.B) {
	for _, groups := range []int{10, 100, 1000} {
		b.Run(fmt.Sprintf("groups=%d/items=10000", groups), func(b *testing.B) {
			s := NewMemoryStore()
			s.taskGroups = map[int64]domain.TaskGroup{}
			s.bugGroups = map[int64]domain.BugGroup{}
			s.tasks = map[int64]domain.Task{}
			s.bugs = map[int64]domain.Bug{}
			for i := int64(1); i <= int64(groups); i++ {
				s.taskGroups[i] = domain.TaskGroup{ID: i, ProjectID: 1, CreatedBy: 2}
				s.bugGroups[i] = domain.BugGroup{ID: i, ProjectID: 1, CreatedBy: 2}
			}
			for i := int64(1); i <= 10000; i++ {
				groupID := (i-1)%int64(groups) + 1
				s.tasks[i] = domain.Task{ID: i, ProjectID: 1, TaskGroupID: groupID}
				s.bugs[i] = domain.Bug{ID: i, ProjectID: 1, BugGroupID: groupID}
			}
			actor := domain.User{ID: 2}
			for _, implementation := range []struct {
				name  string
				tasks func(int64, domain.User) ([]domain.TaskGroup, error)
				bugs  func(int64, domain.User) ([]domain.BugGroup, error)
			}{
				{"optimized", s.ListTaskGroups, s.ListBugGroups},
				{"legacy", func(projectID int64, actor domain.User) ([]domain.TaskGroup, error) {
					return legacyTaskGroupsForBenchmark(s, projectID, actor)
				}, func(projectID int64, actor domain.User) ([]domain.BugGroup, error) {
					return legacyBugGroupsForBenchmark(s, projectID, actor)
				}},
			} {
				b.Run("task/"+implementation.name, func(b *testing.B) {
					b.ReportAllocs()
					for b.Loop() {
						result, err := implementation.tasks(1, actor)
						if err != nil || len(result) != groups {
							b.Fatal("unexpected task groups", err)
						}
					}
				})
				b.Run("bug/"+implementation.name, func(b *testing.B) {
					b.ReportAllocs()
					for b.Loop() {
						result, err := implementation.bugs(1, actor)
						if err != nil || len(result) != groups {
							b.Fatal("unexpected bug groups", err)
						}
					}
				})
			}
		})
	}
}

// Keep the previous loops only in tests so benchmarks compare identical data,
// visibility checks, locking and sorting, not just a synthetic counter loop.
func legacyTaskGroupsForBenchmark(s *MemoryStore, projectID int64, actor domain.User) ([]domain.TaskGroup, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	result := []domain.TaskGroup{}
	user, ok := s.users[actor.ID]
	if !ok || user.User.Status != "active" || !s.canViewProjectLocked(user.User, projectID) {
		return nil, ErrUnauthorized
	}
	for _, g := range s.taskGroups {
		list, found := s.taskLists[g.TaskListID]
		visible := g.TaskListID == 0 && g.CreatedBy == actor.ID || found && list.ProjectID == projectID
		if g.ProjectID == projectID && visible {
			for id, task := range s.tasks {
				if _, deleted := s.deletedTaskIDs[id]; !deleted && task.TaskGroupID == g.ID {
					g.TaskCount++
				}
			}
			result = append(result, g)
		}
	}
	sort.Slice(result, func(i, j int) bool {
		if groupOrder(result[i]) == groupOrder(result[j]) {
			return result[i].ID < result[j].ID
		}
		return groupOrder(result[i]) < groupOrder(result[j])
	})
	return result, nil
}

func legacyBugGroupsForBenchmark(s *MemoryStore, projectID int64, actor domain.User) ([]domain.BugGroup, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	result := []domain.BugGroup{}
	user, ok := s.users[actor.ID]
	if !ok || user.User.Status != "active" || !s.canViewProjectLocked(user.User, projectID) {
		return nil, ErrUnauthorized
	}
	for _, g := range s.bugGroups {
		list, found := s.bugLists[g.BugListID]
		visible := g.BugListID == 0 && g.CreatedBy == actor.ID || found && list.ProjectID == projectID
		if g.ProjectID == projectID && visible {
			for id, bug := range s.bugs {
				if _, deleted := s.deletedBugIDs[id]; !deleted && bug.BugGroupID == g.ID {
					g.BugCount++
				}
			}
			result = append(result, g)
		}
	}
	sort.Slice(result, func(i, j int) bool {
		if bugGroupOrder(result[i]) == bugGroupOrder(result[j]) {
			return result[i].ID < result[j].ID
		}
		return bugGroupOrder(result[i]) < bugGroupOrder(result[j])
	})
	return result, nil
}
