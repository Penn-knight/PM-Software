package app_test

import (
	"net/http"
	"reflect"
	"testing"

	"project-management-system/backend/internal/app"
)

func TestGroupWorkflowPermissionsPersistenceAndEnforcement(t *testing.T) {
	for _, target := range []string{"task", "bug"} {
		t.Run(target, func(t *testing.T) {
			s := app.NewTestServer()
			owner := login(t, s, "alice", "alice123")
			admin := login(t, s, "admin", "admin123")
			member := login(t, s, "bob", "bob123")
			membership := postJSON(t, s, "/api/v1/projects/1/members", map[string]any{"user_id": 3, "role": "developer"}, owner)["member"].(map[string]any)
			base := "/api/v1/projects/1/"
			parent := postJSON(t, s, base+target+"-lists", map[string]any{"name": "父清单"}, owner)[target+"_list"].(map[string]any)
			child := postJSON(t, s, base+target+"-lists", map[string]any{"name": "计划", "parent_id": parent["id"]}, owner)[target+"_list"].(map[string]any)
			other := postJSON(t, s, base+target+"-lists", map[string]any{"name": "其它计划", "parent_id": parent["id"]}, owner)[target+"_list"].(map[string]any)
			groups := []map[string]any{}
			var foreign any
			for _, raw := range getJSON(t, s, base+target+"-groups", owner)[target+"_groups"].([]any) {
				g := raw.(map[string]any)
				if g[target+"_list_id"] == child["id"] {
					groups = append(groups, g)
				}
				if g[target+"_list_id"] == other["id"] {
					foreign = g["id"]
				}
			}
			if len(groups) != 5 {
				t.Fatalf("default states: %v", groups)
			}
			item := postJSON(t, s, base+target+"s", map[string]any{"title": "Flow", target + "_list_id": child["id"]}, owner)[target].(map[string]any)
			itemPath := "/api/v1/" + target + "s/" + itoa(int(item["id"].(float64)))
			path := base + "group-workflow/" + target
			for _, tc := range []struct {
				token  string
				manage bool
			}{{owner, true}, {admin, true}, {member, false}} {
				result := getJSON(t, s, path, tc.token)
				if result["can_manage"] != tc.manage {
					t.Fatalf("wrong config permission: %v", result)
				}
				matrix := getJSON(t, s, path+"?include=matrix", tc.token)
				if !reflect.DeepEqual(result["workflow"], matrix["workflow"]) || matrix["can_manage"] != tc.manage {
					t.Fatalf("matrix permissions or transitions differ: %v", matrix)
				}
				for _, resource := range []string{"lists", "groups"} {
					key := target + "_" + resource
					regular := getJSON(t, s, base+target+"-"+resource, tc.token)[key].([]any)
					projected := matrix[key].([]any)
					if len(regular) != len(projected) {
						t.Fatalf("%s length %d; want %d", key, len(projected), len(regular))
					}
					for i, row := range regular {
						entry := row.(map[string]any)
						want := map[string]any{"id": entry["id"], "project_id": entry["project_id"], "name": entry["name"]}
						if resource == "groups" {
							want[target+"_list_id"] = entry[target+"_list_id"]
						}
						if !reflect.DeepEqual(want, projected[i]) {
							t.Fatalf("%s[%d] = %v; want %v", key, i, projected[i], want)
						}
					}
				}
			}
			blocked := []any{map[string]any{"from": groups[0]["id"], "to": groups[1]["id"]}}
			payload := map[string]any{"expected_version": 1, "blocked": blocked}
			assertProjectFieldStatus(t, request(t, s, http.MethodPatch, path, payload, member), 403)
			patchJSON(t, s, path, payload, owner)
			stored := getJSON(t, s, path, owner)["workflow"].(map[string]any)
			if projected := getJSON(t, s, path+"?include=matrix", owner)["workflow"]; !reflect.DeepEqual(projected, stored) {
				t.Fatalf("saved matrix rules = %v; want %v", projected, stored)
			}
			if stored["version"] != float64(2) || len(stored["blocked"].([]any)) != 1 {
				t.Fatal(stored)
			}
			assertProjectFieldStatus(t, request(t, s, http.MethodPatch, path, payload, owner), 409)
			// Reject invalid, cross-list, duplicate, diagonal and incomplete rule sets.
			for _, edges := range []any{
				[]any{map[string]any{"from": groups[0]["id"], "to": foreign}},
				[]any{map[string]any{"from": groups[0]["id"], "to": 999999}},
				[]any{map[string]any{"from": groups[0]["id"], "to": groups[0]["id"]}},
				[]any{blocked[0], blocked[0]}, nil,
			} {
				assertProjectFieldStatus(t, request(t, s, http.MethodPatch, path, map[string]any{"expected_version": 2, "blocked": edges}, owner), 400)
			}
			assertProjectFieldStatus(t, request(t, s, http.MethodPatch, path, map[string]any{"expected_version": 2}, owner), 400)
			groupValue := "group:" + itoa(int(groups[1]["id"].(float64)))
			for _, token := range []string{owner, admin, member} {
				for _, value := range []string{groupValue, "in_progress"} {
					assertProjectFieldStatus(t, request(t, s, http.MethodPatch, itemPath+"/status", map[string]any{"status": value}, token), 400)
				}
			}
			if target == "task" {
				for _, value := range []string{groupValue, "in_progress"} {
					assertProjectFieldStatus(t, request(t, s, http.MethodPatch, itemPath+"/fields", map[string]any{"status": value, "description": "should not persist"}, member), 400)
				}
			}
			persisted := getJSON(t, s, itemPath, owner)[target].(map[string]any)
			if persisted[target+"_group_id"] != groups[0]["id"] || persisted["description"] == "should not persist" {
				t.Fatal("rejected transition changed data", persisted)
			}
			// Renaming does not discard the blocked edge, and does not affect other targets.
			patchJSON(t, s, base+target+"-groups/"+itoa(int(groups[1]["id"].(float64))), map[string]any{"name": "处理中"}, owner)
			assertProjectFieldStatus(t, request(t, s, http.MethodPatch, itemPath+"/status", map[string]any{"status": groupValue}, member), 400)
			otherTarget := "bug"
			if target == "bug" {
				otherTarget = "task"
			}
			isolated := getJSON(t, s, base+"group-workflow/"+otherTarget, owner)["workflow"].(map[string]any)
			if isolated["version"] != float64(1) || len(isolated["blocked"].([]any)) != 0 {
				t.Fatal("target rules leaked", isolated)
			}
			// A newly created group remains reachable without resetting existing rules.
			newGroup := postJSON(t, s, base+target+"-groups", map[string]any{target + "_list_id": child["id"], "name": "联调"}, owner)[target+"_group"].(map[string]any)
			patchJSON(t, s, itemPath+"/status", map[string]any{"status": "group:" + itoa(int(newGroup["id"].(float64)))}, member)
			patchJSON(t, s, itemPath+"/status", map[string]any{"status": "group:" + itoa(int(groups[0]["id"].(float64)))}, member)
			// Enterprise admin can restore the transition; legacy value follows the same group.
			patchJSON(t, s, path, map[string]any{"expected_version": 2, "blocked": []any{}}, admin)
			destination := "/status"
			if target == "task" {
				destination = "/fields"
			}
			result := patchJSON(t, s, itemPath+destination, map[string]any{"status": "in_progress"}, member)[target].(map[string]any)
			if result[target+"_group_id"] != groups[1]["id"] {
				t.Fatal("allowed transition did not move group", result)
			}
			patchJSON(t, s, "/api/v1/projects/1/members/"+itoa(int(membership["id"].(float64))), map[string]any{"role": "observer"}, owner)
			if getJSON(t, s, path, member)["can_manage"] != false {
				t.Fatal("observer may configure")
			}
			assertProjectFieldStatus(t, request(t, s, http.MethodPatch, path, map[string]any{"expected_version": 3, "blocked": blocked}, member), 403)
			assertProjectFieldStatus(t, request(t, s, http.MethodPatch, itemPath+"/status", map[string]any{"status": "group:" + itoa(int(groups[0]["id"].(float64)))}, member), 403)
		})
	}
}
