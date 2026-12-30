package app

import (
	"strconv"
	"strings"
	"testing"
)

func TestGroupListOnlyMove(t *testing.T) {
	for _, kind := range []string{"task", "bug"} {
		for _, scenario := range []string{"same-name", "choose-name", "choose-number", "source-changed"} {
			t.Run(kind+"/"+scenario, func(t *testing.T) {
				app, data, first, second := groupListStatusPair(t, kind)
				name := groupWorkNames[kind]
				source := addGroupListStatus(t, data, kind, first, "🔵 待排期")
				other := addGroupListStatus(t, data, kind, first, "仅源清单可见")
				send := func(id, text string, want ...string) string {
					t.Helper()
					reply := sendBoundFeishuCommand(t, app, id, text)
					for _, part := range want {
						if !strings.Contains(reply, part) {
							t.Fatalf("%q missing %q: %s", text, part, reply)
						}
					}
					return reply
				}
				check := func(list, group int64) string {
					t.Helper()
					return checkGroupListStatus(t, data, kind, list, group, "结算验证")
				}
				send("draft", "新建"+name+" 结算验证 清单=迭代一 状态=待排期", "待确认")
				send("created", "0", "已创建")
				move := "修改" + name + " #" + check(first, source) + " 所属清单=迭代二"

				if scenario == "same-name" {
					target := addGroupListStatus(t, data, kind, second, "🟢 待排期")
					send("move", move, "待确认", "迭代二", "状态：待排期")
					check(first, source)
					send("commit", "0", "已修改", "迭代二", "状态：待排期")
					check(second, target)
					return
				}

				target := addGroupListStatus(t, data, kind, second, "🟡 等待验收")
				if scenario == "choose-number" {
					if err := data.PatchProjectAPISettings(1, map[string]string{"fs_submit_mode": "auto"}); err != nil {
						t.Fatal(err)
					}
				}
				prompt := send("move", move, "迭代二", "选择状态", "待开始", "等待验收")
				if strings.Contains(prompt, "仅源清单可见") || strings.Contains(prompt, "group:") {
					t.Fatalf("expected only destination status labels: %s", prompt)
				}
				check(first, source)
				if scenario == "source-changed" {
					owner, _ := data.UserByID(2)
					status := "group:" + strconv.FormatInt(other, 10)
					var err error
					if kind == "task" {
						_, err = data.UpdateTaskStatus(data.ListTasks(1)[0].ID, status, owner)
					} else {
						_, err = data.UpdateBugStatus(data.ListBugs(1)[0].ID, status, owner)
					}
					if err != nil {
						t.Fatal(err)
					}
					send("choose", "选择状态 等待验收", "本次未修改")
					send("expired", "选择状态 #1", "当前没有")
					check(first, other)
					return
				}
				if scenario == "choose-name" {
					send("cancel", "取消", "取消")
					send("after-cancel", "选择状态 等待验收", "当前没有")
					check(first, source)
					send("again", move, "选择状态")
					send("premature", "0", "选择状态", "等待验收")
					send("invalid", "选择状态 #999", "选择状态", "等待验收")
					check(first, source)
					send("choose", "选择状态 等待验收", "待确认", "迭代二", "状态：等待验收")
					check(first, source)
					send("commit", "0", "已修改", "迭代二", "状态：等待验收")
					check(second, target)
					return
				}

				// A number belongs to the displayed menu. If its label changes,
				// auto mode must show the new choices before accepting it again.
				owner, _ := data.UserByID(2)
				statuses, err := app.groupWorkStatuses(1, owner, kind)
				if err != nil {
					t.Fatal(err)
				}
				var firstGroup int64
				for key, status := range statuses.byGroup {
					if key.listID == second && status.label == "待开始" {
						firstGroup = key.groupID
					}
				}
				if kind == "task" {
					_, err = data.UpdateTaskGroup(1, firstGroup, "待联调", owner)
				} else {
					_, err = data.UpdateBugGroup(1, firstGroup, "待联调", owner)
				}
				if err != nil {
					t.Fatal(err)
				}
				send("stale", "选择状态 #1", "选择状态", "待联调")
				check(first, source)
				send("choose", "选择状态 #1", "已修改", "迭代二", "状态：待联调")
				check(second, firstGroup)
			})
		}
	}
}
