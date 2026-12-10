package app

import (
	"fmt"
	"strconv"
	"strings"
	"testing"

	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

func TestGroupWorkCommandsFollowProjectListsPermissionsAndWorkflows(t *testing.T) {
	for _, kind := range []string{"task", "bug"} {
		t.Run(kind, func(t *testing.T) {
			data := store.NewMemoryStore()
			app := &App{store: data}
			owner, _ := data.UserByID(2)
			observer, _ := data.UserByID(3)
			if _, err := data.AddProjectMember(store.AddProjectMemberInput{ProjectID: 1, UserID: observer.ID, Role: domain.ProjectRoleObserver}); err != nil {
				t.Fatal(err)
			}
			other, err := data.CreateProject(store.CreateProjectInput{Name: "独立项目", Code: "SEPARATE"}, owner)
			if err != nil {
				t.Fatal(err)
			}
			createList := data.CreateTaskList
			if kind == "bug" {
				createList = data.CreateBugList
			}
			folder, err := createList(store.CreateTaskListInput{ProjectID: 1, Name: "版本"}, owner)
			if err != nil {
				t.Fatal(err)
			}
			list, err := createList(store.CreateTaskListInput{ProjectID: 1, ParentID: folder.ID, Name: "版本一"}, owner)
			if err != nil {
				t.Fatal(err)
			}
			settings := map[string]string{kind + "_list_id": strconv.FormatInt(list.ID, 10)}
			run := func(pid int64, user domain.User, action string, number int64, text string) string {
				t.Helper()
				reply, err := app.runGroupWorkCommand(pid, user, settings, groupWorkCommand{Action: action, Kind: kind, Number: number, Text: text})
				if err != nil {
					t.Fatal(err)
				}
				return reply
			}
			const title = "输入用户名后无法登录"
			reply := run(1, owner, "create", 0, title)
			if !strings.Contains(reply, title) {
				t.Fatalf("create: %s", reply)
			}
			custom, initial := int64(0), int64(0)
			var id, number int64
			if kind == "task" {
				item := data.ListTasks(1)[0]
				if item.TaskListID != list.ID || item.CreatedBy != owner.ID {
					t.Fatal("incorrect creation scope")
				}
				id, number, initial = item.ID, item.ID, item.TaskGroupID
				group, err := data.CreateTaskGroup(1, list.ID, "等待产品复核", owner)
				if err != nil {
					t.Fatal(err)
				}
				custom = group.ID
			} else {
				item := data.ListBugs(1)[0]
				if item.BugListID != list.ID || item.CreatedBy != owner.ID {
					t.Fatal("incorrect creation scope")
				}
				id, initial = item.ID, item.BugGroupID
				number, err = strconv.ParseInt(item.BugCode, 10, 64)
				if err != nil || number == id {
					t.Fatal("fixture must distinguish public and primary key")
				}
				if strings.Contains(run(1, owner, "status", id, "进行中"), "当前状态") {
					t.Fatal("bug database ID accepted as public number")
				}
				group, err := data.CreateBugGroup(1, list.ID, "等待产品复核", owner)
				if err != nil {
					t.Fatal(err)
				}
				custom = group.ID
			}
			if !strings.Contains(reply, fmt.Sprintf("#%d ", number)) {
				t.Fatalf("wrong display number: %s", reply)
			}
			for _, keyword := range []string{"", "登录", "待开始"} {
				if reply := run(1, observer, "query", 0, keyword); !strings.Contains(reply, title) {
					t.Fatalf("visible item missing: %s", reply)
				}
			}
			if reply := run(other.ID, owner, "status", number, "进行中"); !strings.Contains(reply, "没有找到") {
				t.Fatalf("another project could target this work item: %s", reply)
			}
			if reply := run(other.ID, owner, "query", number, ""); strings.Contains(reply, title) {
				t.Fatal("another project revealed the work item")
			}
			if reply := run(1, observer, "status", number, "进行中"); !strings.Contains(reply, "权限") {
				t.Fatalf("observer should not edit: %s", reply)
			}
			if reply := run(1, owner, "status", number, "等待产品复核"); !strings.Contains(reply, "当前状态为「等待产品复核」") {
				t.Fatalf("custom status not applied: %s", reply)
			}
			workflow, err := data.GroupWorkflow(1, kind, owner)
			if err != nil {
				t.Fatal(err)
			}
			_, err = data.UpdateGroupWorkflow(1, kind, store.UpdateGroupWorkflowInput{
				ExpectedVersion: workflow.Version, Blocked: []store.GroupWorkflowEdge{{From: custom, To: initial}},
			}, owner)
			if err != nil {
				t.Fatal(err)
			}
			if reply := run(1, owner, "status", number, "待开始"); !strings.Contains(reply, "未执行") {
				t.Fatalf("blocked transition: %s", reply)
			}
			if reply := run(1, owner, "query", number, ""); !strings.Contains(reply, "等待产品复核") {
				t.Fatalf("unexpected mutation on rejected command: %s", reply)
			}
			settings[kind+"_list_id"] = strconv.FormatInt(folder.ID, 10)
			if reply := run(1, owner, "create", 0, title); !strings.Contains(reply, "写入清单") {
				t.Fatalf("folder allowed for create: %s", reply)
			}
			delete(settings, kind+"_list_id")
			if reply := run(1, owner, "create", 0, title); !strings.Contains(reply, "写入清单") {
				t.Fatalf("creation without list: %s", reply)
			}
		})
	}
}
