package store

import (
	"project-management-system/backend/internal/domain"
	"strings"
	"testing"
)

func TestTaskListParentRowMapping(t *testing.T) {
	item := taskListFromRow(map[string]string{"id": "8", "project_id": "1", "parent_id": "7", "name": "Child"})
	if item.ParentID != 7 || item.ID != 8 {
		t.Fatalf("parent not hydrated: %+v", item)
	}
}

func TestMemoryTaskListRejectsInvalidParent(t *testing.T) {
	s := NewMemoryStore()
	actor := domain.User{ID: 2}
	for _, id := range []int64{-1, 999999} {
		if _, err := s.CreateTaskList(CreateTaskListInput{ProjectID: 1, ParentID: id, Name: "Invalid"}, actor); err == nil {
			t.Fatal("invalid parent accepted")
		}
	}
	root, err := s.CreateTaskList(CreateTaskListInput{ProjectID: 1, Name: "Parent"}, actor)
	if err != nil {
		t.Fatal(err)
	}
	s.taskLists[root.ID] = domain.TaskList{ID: root.ID, ProjectID: 999}
	if _, err = s.CreateTaskList(CreateTaskListInput{ProjectID: 1, ParentID: root.ID, Name: "Wrong project"}, actor); err == nil {
		t.Fatal("cross-project parent accepted")
	}
}

func TestTaskListDeleteDeletesTasksAndPromotesChildren(t *testing.T) {
	s := NewMemoryStore()
	actor := domain.User{ID: 2}
	root, _ := s.CreateTaskList(CreateTaskListInput{ProjectID: 1, Name: "Root"}, actor)
	child, _ := s.CreateTaskList(CreateTaskListInput{ProjectID: 1, Name: "Child", ParentID: root.ID}, actor)
	grandchild, _ := s.CreateTaskList(CreateTaskListInput{ProjectID: 1, Name: "Grandchild", ParentID: child.ID}, actor)
	s.tasks[900] = domain.Task{ID: 900, ProjectID: 1, TaskListID: child.ID, Title: "Delete this task"}
	s.tasks[901] = domain.Task{ID: 901, ProjectID: 1, TaskListID: child.ID, ParentTaskID: 900, Title: "Delete this subtask"}
	s.tasks[902] = domain.Task{ID: 902, ProjectID: 1, TaskListID: grandchild.ID, Title: "Preserve child-list task"}
	s.tasks[903] = domain.Task{ID: 903, ProjectID: 1, Title: "Preserve unrelated task"}
	s.taskGroups = map[int64]domain.TaskGroup{900: {ID: 900, ProjectID: 1, TaskListID: child.ID}}
	if err := s.AddTaskListCollaborators(1, child.ID, []int64{3}); err != nil {
		t.Fatal(err)
	}
	if err := s.DeleteTaskList(1, child.ID, domain.User{ID: 3}); err != ErrUnauthorized {
		t.Fatalf("collaborator deletion allowed: %v", err)
	}
	if err := s.DeleteTaskList(99, child.ID, actor); err != ErrNotFound {
		t.Fatalf("cross-project delete allowed: %v", err)
	}
	if _, ok := s.TaskByID(900); !ok {
		t.Fatal("rejected deletion changed tasks")
	}
	if err := s.DeleteTaskList(1, child.ID, actor); err != nil {
		t.Fatal(err)
	}
	if _, ok := s.taskLists[child.ID]; ok {
		t.Fatal("list remains")
	}
	if _, ok := s.taskListCollaborators[child.ID]; ok {
		t.Fatal("collaborators remain")
	}
	if s.taskLists[grandchild.ID].ParentID != root.ID {
		t.Fatal("child was not promoted")
	}
	for _, id := range []int64{900, 901} {
		if _, ok := s.TaskByID(id); ok {
			t.Fatalf("deleted list task %d remains visible", id)
		}
		if _, ok := s.tasks[id]; !ok {
			t.Fatal("task must be soft deleted")
		}
	}
	for _, id := range []int64{902, 903} {
		if _, ok := s.TaskByID(id); !ok {
			t.Fatalf("unrelated task %d deleted", id)
		}
	}
	for _, task := range s.ListTasks(1) {
		if task.ID == 900 || task.ID == 901 {
			t.Fatal("deleted tasks still included in dashboard data source")
		}
	}
	if _, ok := s.taskGroups[900]; ok {
		t.Fatal("deleted list group remains")
	}
	if err := s.DeleteTaskList(1, root.ID, actor); err != nil {
		t.Fatal(err)
	}
	if s.taskLists[grandchild.ID].ParentID != 0 {
		t.Fatal("child should become top level")
	}
}

func TestTaskListDeleteSQLIsAtomicAndCleansDependencies(t *testing.T) {
	sql := deleteTaskListSQL(1, 8, 2)
	for _, fragment := range []string{"START TRANSACTION", "created_by) = 2 FOR UPDATE", "task_list_id = @removed_list_id AND deleted_at IS NULL FOR UPDATE", "date_reminder_deliveries", "INSERT INTO activity_logs", "t.deleted_at = NOW()", "DELETE FROM task_groups", "COMMIT;"} {
		if !strings.Contains(sql, fragment) {
			t.Fatalf("missing deletion protection %q", fragment)
		}
	}
	if strings.Contains(sql, "task_list_id = 0") {
		t.Fatal("list deletion must not retain detached tasks")
	}
}
