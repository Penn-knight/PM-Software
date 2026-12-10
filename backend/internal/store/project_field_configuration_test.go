package store_test

import (
	"errors"
	"reflect"
	"regexp"
	"strconv"
	"strings"
	"testing"
	"unicode/utf8"

	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

func TestProjectFieldConfigurationDefaults(t *testing.T) {
	t.Run("registry is target scoped stable and exact", func(t *testing.T) {
		got := store.DefaultProjectFieldConfigurations(42)
		want := []domain.ProjectFieldConfiguration{
			fieldConfiguration(42, "task", "status", "single-select", []optionExpectation{
				{"new", "新建", "gray", "todo"},
				{"in_progress", "处理中", "blue", "in_progress"},
				{"fixed", "已解决", "green", "in_progress"},
				{"verified", "已验收", "teal", "in_progress"},
				{"done", "已完成", "green", "done"},
				{"reopened", "重新激活", "purple", "in_progress"},
				{"rejected", "已驳回", "red", "in_progress"},
				{"deferred", "延期中", "yellow", "in_progress"},
			}),
			fieldConfiguration(42, "task", "priority", "single-select", []optionExpectation{
				{"P0", "紧急", "red", ""}, {"P1", "高", "orange", ""},
				{"P2", "中", "yellow", ""}, {"P3", "低", "green", ""},
				{"P4", "最低", "green", ""},
			}),
			fieldConfiguration(42, "bug", "type", "single-select", []optionExpectation{
				{"功能", "功能", "blue", ""}, {"界面", "界面", "purple", ""},
				{"性能", "性能", "orange", ""}, {"安全", "安全", "red", ""},
				{"兼容", "兼容", "teal", ""}, {"协议", "协议", "indigo", ""},
				{"弱网", "弱网", "yellow", ""}, {"接口", "接口", "indigo", ""},
				{"SDK", "SDK", "gray", ""},
			}),
			fieldConfiguration(42, "bug", "severity", "single-select", []optionExpectation{
				{"blocker", "阻塞", "red", ""}, {"critical", "严重", "red", ""},
				{"major", "一般", "orange", ""}, {"minor", "轻微", "yellow", ""},
				{"suggestion", "建议", "blue", ""},
			}),
			fieldConfiguration(42, "bug", "reproducible", "boolean", []optionExpectation{
				{"true", "是", "red", ""}, {"false", "否", "green", ""},
			}),
			fieldConfiguration(42, "bug", "priority", "single-select", []optionExpectation{
				{"P0", "紧急", "red", ""}, {"P1", "高", "orange", ""},
				{"P2", "中", "yellow", ""}, {"P3", "低", "green", ""},
			}),
			fieldConfiguration(42, "bug", "platforms", "multi-select", []optionExpectation{
				{"iOS", "iOS", "indigo", ""}, {"Android", "Android", "indigo", ""},
				{"PC", "PC", "indigo", ""},
			}),
			fieldConfiguration(42, "bug", "status", "single-select", []optionExpectation{
				{"new", "新建", "gray", "todo"}, {"assigned", "已指派", "blue", "in_progress"},
				{"in_progress", "进行中", "blue", "in_progress"}, {"fixed", "已修复", "green", "in_progress"},
				{"ready_for_test", "待验证", "teal", "in_progress"}, {"verified", "已验证", "green", "done"},
				{"closed", "已关闭", "gray", "done"}, {"reopened", "重新激活", "purple", "in_progress"},
				{"rejected", "已驳回", "red", "in_progress"}, {"deferred", "已延期", "orange", "in_progress"},
			}),
		}

		if !reflect.DeepEqual(got, want) {
			t.Fatalf("defaults mismatch\n got: %#v\nwant: %#v", got, want)
		}
		wantKeys := []string{"task/status", "task/priority", "bug/type", "bug/severity", "bug/reproducible", "bug/priority", "bug/platforms", "bug/status"}
		for index, configuration := range got {
			if key := store.ProjectFieldConfigurationKey(configuration.Target, configuration.FieldKey); key != wantKeys[index] {
				t.Fatalf("key[%d] = %q, want %q", index, key, wantKeys[index])
			}
		}
	})

	t.Run("retains reviewed frontend facts independently", func(t *testing.T) {
		facts := map[string]map[string]optionExpectation{
			"task/status": {"rejected": {label: "已驳回", color: "red", semantic: "in_progress"}},
			"bug/type": {
				"弱网":  {label: "弱网", color: "yellow"},
				"SDK": {label: "SDK", color: "gray"},
			},
			"bug/priority": {
				"P0": {label: "紧急", color: "red"},
				"P1": {label: "高", color: "orange"},
				"P2": {label: "中", color: "yellow"},
				"P3": {label: "低", color: "green"},
			},
			"bug/status": {"rejected": {label: "已驳回", color: "red", semantic: "in_progress"}},
		}
		found := 0
		for _, configuration := range store.DefaultProjectFieldConfigurations(9) {
			key := store.ProjectFieldConfigurationKey(configuration.Target, configuration.FieldKey)
			for _, option := range configuration.Options {
				fact, ok := facts[key][option.ID]
				if !ok {
					continue
				}
				found++
				if option.Label != fact.label || option.Color != fact.color || option.Semantic != fact.semantic {
					t.Errorf("%s/%s = label %q color %q semantic %q, want %+v", key, option.ID, option.Label, option.Color, option.Semantic, fact)
				}
			}
		}
		if found != 8 {
			t.Fatalf("found %d reviewed facts, want 8", found)
		}
	})

	t.Run("returns deep clones with requested project", func(t *testing.T) {
		first := store.DefaultProjectFieldConfigurations(1)
		first[0].ProjectID = 99
		first[0].Options[0].Label = "mutated"
		first[0].Options = append(first[0].Options, domain.ProjectFieldOption{ID: "leak"})

		second := store.DefaultProjectFieldConfigurations(2)
		if second[0].ProjectID != 2 || second[0].Options[0].Label != "新建" || len(second[0].Options) != 8 {
			t.Fatalf("default clone leaked mutation: %+v", second[0])
		}
	})
}

func TestNormalizeProjectFieldConfiguration(t *testing.T) {
	t.Run("trims labels and rewrites positions in input order", func(t *testing.T) {
		input := defaultUpdate(t, "task", "priority")
		input.Options[0], input.Options[1] = input.Options[1], input.Options[0]
		input.Options[0].Label = "  高优先  "
		for index := range input.Options {
			input.Options[index].Position = 99 - index
		}
		got, err := store.NormalizeProjectFieldConfigurationUpdate("task", "priority", input)
		if err != nil {
			t.Fatalf("normalize: %v", err)
		}
		if got.ExpectedVersion != input.ExpectedVersion || got.Options[0].ID != "P1" || got.Options[0].Label != "高优先" {
			t.Fatalf("normalized update = %+v", got)
		}
		for index, option := range got.Options {
			if option.Position != index {
				t.Fatalf("position[%d] = %d", index, option.Position)
			}
		}
	})

	t.Run("generates unique canonical IDs for blank drafts", func(t *testing.T) {
		input := defaultUpdate(t, "task", "priority")
		input.Options = append(input.Options,
			domain.ProjectFieldOption{Label: "自定义一", Color: "pink", Active: true},
			domain.ProjectFieldOption{Label: "自定义二", Color: "purple", Active: true},
		)
		got, err := store.NormalizeProjectFieldConfigurationUpdate("task", "priority", input)
		if err != nil {
			t.Fatalf("normalize: %v", err)
		}
		pattern := regexp.MustCompile(`^custom-[0-9a-f]{32}$`)
		left, right := got.Options[len(got.Options)-2], got.Options[len(got.Options)-1]
		if !pattern.MatchString(left.ID) || !pattern.MatchString(right.ID) || left.ID == right.ID || left.BuiltIn || right.BuiltIn {
			t.Fatalf("generated options = %+v, %+v", left, right)
		}
	})

	t.Run("accepts an existing canonical custom id across updates", func(t *testing.T) {
		first := defaultUpdate(t, "task", "priority")
		first.Options = append(first.Options, domain.ProjectFieldOption{Label: "自定义", Color: "pink", Active: true})
		created, err := store.NormalizeProjectFieldConfigurationUpdate("task", "priority", first)
		if err != nil {
			t.Fatalf("first normalize: %v", err)
		}
		customID := created.Options[len(created.Options)-1].ID

		current := configurationByKey(t, 1, "task", "priority")
		current.Options = created.Options
		second := store.UpdateProjectFieldConfigurationInput{ExpectedVersion: 2, Options: append([]domain.ProjectFieldOption(nil), current.Options...)}
		second.Options[0], second.Options[len(second.Options)-1] = second.Options[len(second.Options)-1], second.Options[0]
		second.Options[0].Label = "第二次命名"
		second.Options[0].Color = "blue"
		updated, err := store.NormalizeProjectFieldConfigurationUpdateAgainst(current, second)
		if err != nil {
			t.Fatalf("second normalize: %v", err)
		}
		if updated.Options[0].ID != customID || updated.Options[0].Label != "第二次命名" || updated.Options[0].Color != "blue" || updated.Options[0].Position != 0 {
			t.Fatalf("updated custom option = %+v", updated.Options[0])
		}

		invented := second
		invented.Options = append([]domain.ProjectFieldOption(nil), second.Options...)
		invented.Options[0].ID = "custom-00000000000000000000000000000000"
		if _, err := store.NormalizeProjectFieldConfigurationUpdateAgainst(current, invented); !errors.Is(err, store.ErrInvalidState) {
			t.Fatalf("invented id error = %v, want ErrInvalidState", err)
		}
	})

	t.Run("accepts exact size and label boundaries", func(t *testing.T) {
		input := defaultUpdate(t, "task", "priority")
		input.Options[0].Label = strings.Repeat("界", 128)
		for index := len(input.Options); index < 100; index++ {
			input.Options = append(input.Options, domain.ProjectFieldOption{Label: "自定义-" + strconv.Itoa(index), Color: "gray", Active: true})
		}
		got, err := store.NormalizeProjectFieldConfigurationUpdate("task", "priority", input)
		if err != nil {
			t.Fatalf("normalize 100 options and 128-rune label: %v", err)
		}
		if len(got.Options) != 100 || utf8.RuneCountInString(got.Options[0].Label) != 128 {
			t.Fatalf("boundaries = count %d label runes %d", len(got.Options), utf8.RuneCountInString(got.Options[0].Label))
		}
	})

	t.Run("accepts every allowed color", func(t *testing.T) {
		colors := []string{"red", "orange", "yellow", "green", "teal", "blue", "indigo", "purple", "pink", "gray", "lime", "white"}
		input := defaultUpdate(t, "task", "priority")
		for index := range input.Options {
			input.Options[index].Color = colors[index]
		}
		for index := len(input.Options); index < len(colors); index++ {
			input.Options = append(input.Options, domain.ProjectFieldOption{Label: "颜色-" + colors[index], Color: colors[index], Active: true})
		}
		if _, err := store.NormalizeProjectFieldConfigurationUpdate("task", "priority", input); err != nil {
			t.Fatalf("normalize allowed colors: %v", err)
		}
	})

	t.Run("rejects invalid generic option state", func(t *testing.T) {
		longLabel := strings.Repeat("界", 129)
		tests := map[string]func(*store.UpdateProjectFieldConfigurationInput){
			"empty options": func(input *store.UpdateProjectFieldConfigurationInput) { input.Options = nil },
			"too many options": func(input *store.UpdateProjectFieldConfigurationInput) {
				input.Options = make([]domain.ProjectFieldOption, 101)
			},
			"empty label":        func(input *store.UpdateProjectFieldConfigurationInput) { input.Options[0].Label = " \t " },
			"long unicode label": func(input *store.UpdateProjectFieldConfigurationInput) { input.Options[0].Label = longLabel },
			"case folded label": func(input *store.UpdateProjectFieldConfigurationInput) {
				input.Options[0].Label, input.Options[1].Label = "Priority", "priority"
			},
			"unicode case folded label": func(input *store.UpdateProjectFieldConfigurationInput) {
				input.Options[0].Label, input.Options[1].Label = "Ärger", "ärger"
			},
			"unsafe color": func(input *store.UpdateProjectFieldConfigurationInput) { input.Options[0].Color = "#ffffff" },
			"duplicate id": func(input *store.UpdateProjectFieldConfigurationInput) { input.Options[1].ID = input.Options[0].ID },
			"all inactive": func(input *store.UpdateProjectFieldConfigurationInput) {
				for index := range input.Options {
					input.Options[index].Active = false
				}
			},
			"unknown target": func(input *store.UpdateProjectFieldConfigurationInput) {},
			"client custom id": func(input *store.UpdateProjectFieldConfigurationInput) {
				input.Options = append(input.Options, domain.ProjectFieldOption{ID: "custom-client", Label: "客户ID", Color: "gray", Active: true})
			},
		}
		for name, mutate := range tests {
			t.Run(name, func(t *testing.T) {
				input := defaultUpdate(t, "task", "priority")
				mutate(&input)
				target, key := "task", "priority"
				if name == "unknown target" {
					target = "unknown"
				}
				if _, err := store.NormalizeProjectFieldConfigurationUpdate(target, key, input); !errors.Is(err, store.ErrInvalidState) {
					t.Fatalf("error = %v, want ErrInvalidState", err)
				}
			})
		}
	})

	t.Run("protects built ins", func(t *testing.T) {
		tests := map[string]func(*store.UpdateProjectFieldConfigurationInput){
			"missing built in":    func(input *store.UpdateProjectFieldConfigurationInput) { input.Options = input.Options[1:] },
			"changed built in id": func(input *store.UpdateProjectFieldConfigurationInput) { input.Options[0].ID = "renamed" },
		}
		for name, mutate := range tests {
			t.Run(name, func(t *testing.T) {
				input := defaultUpdate(t, "task", "priority")
				mutate(&input)
				if _, err := store.NormalizeProjectFieldConfigurationUpdate("task", "priority", input); !errors.Is(err, store.ErrInvalidState) {
					t.Fatalf("error = %v, want ErrInvalidState", err)
				}
			})
		}
	})

	t.Run("protects status semantics and defaults custom statuses", func(t *testing.T) {
		input := defaultUpdate(t, "task", "status")
		input.Options[0].Semantic = "done"
		if _, err := store.NormalizeProjectFieldConfigurationUpdate("task", "status", input); !errors.Is(err, store.ErrInvalidState) {
			t.Fatalf("changed semantic error = %v, want ErrInvalidState", err)
		}

		input = defaultUpdate(t, "task", "status")
		input.Options = append(input.Options, domain.ProjectFieldOption{Label: "等待外部", Color: "gray", Active: true})
		got, err := store.NormalizeProjectFieldConfigurationUpdate("task", "status", input)
		if err != nil {
			t.Fatalf("normalize custom status: %v", err)
		}
		if semantic := got.Options[len(got.Options)-1].Semantic; semantic != "in_progress" {
			t.Fatalf("custom status semantic = %q", semantic)
		}

		input = defaultUpdate(t, "task", "status")
		input.Options = append(input.Options, domain.ProjectFieldOption{Label: "显式处理中", Color: "blue", Active: true, Semantic: "in_progress"})
		if _, err := store.NormalizeProjectFieldConfigurationUpdate("task", "status", input); err != nil {
			t.Fatalf("explicit in_progress custom status: %v", err)
		}

		for _, semantic := range []string{"todo", "done"} {
			t.Run("new custom cannot choose "+semantic, func(t *testing.T) {
				input := defaultUpdate(t, "task", "status")
				input.Options = append(input.Options, domain.ProjectFieldOption{Label: "越权工作流-" + semantic, Color: "gray", Active: true, Semantic: semantic})
				if _, err := store.NormalizeProjectFieldConfigurationUpdate("task", "status", input); !errors.Is(err, store.ErrInvalidState) {
					t.Fatalf("semantic %q error = %v, want ErrInvalidState", semantic, err)
				}
			})
		}

		current := configurationByKey(t, 1, "task", "status")
		current.Options = append(current.Options, domain.ProjectFieldOption{
			ID: "custom-existing", Label: "已有自定义", Color: "pink", Position: len(current.Options),
			Active: true, Semantic: "in_progress", BuiltIn: false,
		})
		existing := store.UpdateProjectFieldConfigurationInput{ExpectedVersion: 2, Options: append([]domain.ProjectFieldOption(nil), current.Options...)}
		existing.Options[len(existing.Options)-1].Semantic = "done"
		if _, err := store.NormalizeProjectFieldConfigurationUpdateAgainst(current, existing); !errors.Is(err, store.ErrInvalidState) {
			t.Fatalf("changed existing custom semantic error = %v, want ErrInvalidState", err)
		}
		existing.Options[len(existing.Options)-1].Semantic = "in_progress"
		if _, err := store.NormalizeProjectFieldConfigurationUpdateAgainst(current, existing); err != nil {
			t.Fatalf("preserve existing custom semantic: %v", err)
		}

		input = defaultUpdate(t, "task", "status")
		input.Options = append(input.Options, domain.ProjectFieldOption{Label: "坏状态", Color: "gray", Active: true, Semantic: "unknown"})
		if _, err := store.NormalizeProjectFieldConfigurationUpdate("task", "status", input); !errors.Is(err, store.ErrInvalidState) {
			t.Fatalf("illegal semantic error = %v, want ErrInvalidState", err)
		}
	})

	t.Run("requires active coverage for every workflow semantic", func(t *testing.T) {
		for _, semantic := range []string{"todo", "in_progress", "done"} {
			t.Run("missing "+semantic, func(t *testing.T) {
				input := defaultUpdate(t, "task", "status")
				for index := range input.Options {
					if input.Options[index].Semantic == semantic {
						input.Options[index].Active = false
					}
				}
				if _, err := store.NormalizeProjectFieldConfigurationUpdate("task", "status", input); !errors.Is(err, store.ErrInvalidState) {
					t.Fatalf("missing active %q error = %v, want ErrInvalidState", semantic, err)
				}
			})
		}

		current := configurationByKey(t, 1, "task", "status")
		current.Options = append(current.Options, domain.ProjectFieldOption{
			ID: "custom-todo", Label: "自定义待办", Color: "pink", Position: len(current.Options),
			Active: true, Semantic: "todo", BuiltIn: false,
		})
		input := store.UpdateProjectFieldConfigurationInput{ExpectedVersion: 2, Options: append([]domain.ProjectFieldOption(nil), current.Options...)}
		for index := range input.Options {
			if input.Options[index].ID == "new" {
				input.Options[index].Active = false
			}
		}
		got, err := store.NormalizeProjectFieldConfigurationUpdateAgainst(current, input)
		if err != nil {
			t.Fatalf("custom todo keeps coverage: %v", err)
		}
		custom := got.Options[len(got.Options)-1]
		if custom.ID != "custom-todo" || custom.Semantic != "todo" || !custom.Active {
			t.Fatalf("custom semantic coverage = %+v", custom)
		}
	})

	t.Run("reproducible keeps exactly protected ids but permits presentation edits", func(t *testing.T) {
		input := defaultUpdate(t, "bug", "reproducible")
		input.Options[0], input.Options[1] = input.Options[1], input.Options[0]
		input.Options[0].Label, input.Options[0].Color = "不会复现", "blue"
		if _, err := store.NormalizeProjectFieldConfigurationUpdate("bug", "reproducible", input); err != nil {
			t.Fatalf("rename/recolor/reorder: %v", err)
		}

		for name, mutate := range map[string]func(*store.UpdateProjectFieldConfigurationInput){
			"delete": func(input *store.UpdateProjectFieldConfigurationInput) { input.Options = input.Options[:1] },
			"add": func(input *store.UpdateProjectFieldConfigurationInput) {
				input.Options = append(input.Options, domain.ProjectFieldOption{Label: "也许", Color: "gray", Active: true})
			},
		} {
			t.Run(name, func(t *testing.T) {
				input := defaultUpdate(t, "bug", "reproducible")
				mutate(&input)
				if _, err := store.NormalizeProjectFieldConfigurationUpdate("bug", "reproducible", input); !errors.Is(err, store.ErrInvalidState) {
					t.Fatalf("error = %v, want ErrInvalidState", err)
				}
			})
		}
	})

	t.Run("does not mutate caller options", func(t *testing.T) {
		input := defaultUpdate(t, "task", "priority")
		input.Options[0].Label = "  紧急  "
		before := append([]domain.ProjectFieldOption(nil), input.Options...)
		if _, err := store.NormalizeProjectFieldConfigurationUpdate("task", "priority", input); err != nil {
			t.Fatalf("normalize: %v", err)
		}
		if !reflect.DeepEqual(input.Options, before) {
			t.Fatalf("input mutated: got %+v want %+v", input.Options, before)
		}
	})
}

func TestProjectFieldVersionConflict(t *testing.T) {
	current := store.DefaultProjectFieldConfigurations(7)[0]
	err := &store.ProjectFieldVersionConflict{Current: current}
	if err.Error() != store.ErrVersionConflict.Error() || !errors.Is(err, store.ErrVersionConflict) {
		t.Fatalf("typed conflict = %v, errors.Is = %v", err, errors.Is(err, store.ErrVersionConflict))
	}
	err.Current.Options[0].Label = "typed copy"
	if store.DefaultProjectFieldConfigurations(7)[0].Options[0].Label != "新建" {
		t.Fatal("typed conflict current leaked into registry")
	}
}

func TestMemoryProjectFieldConfigurationPermissionsAndVisibility(t *testing.T) {
	subject := store.NewMemoryStore()
	admin := projectFieldUser(t, subject, "admin", "admin123")
	owner := projectFieldUser(t, subject, "alice", "alice123")
	outsider := projectFieldUser(t, subject, "bob", "bob123")

	roles := []struct {
		name        string
		companyRole string
		projectRole string
	}{
		{name: "product", companyRole: domain.CompanyRoleMember, projectRole: domain.ProjectRoleProduct},
		{name: "developer", companyRole: domain.CompanyRoleMember, projectRole: domain.ProjectRoleDeveloper},
		{name: "tester", companyRole: domain.CompanyRoleMember, projectRole: domain.ProjectRoleTester},
		{name: "observer", companyRole: domain.CompanyRoleMember, projectRole: domain.ProjectRoleObserver},
		{name: "guest", companyRole: domain.CompanyRoleGuest, projectRole: domain.ProjectRoleObserver},
	}
	actors := map[string]domain.User{"admin": admin, "owner": owner, "outsider": outsider}
	for _, role := range roles {
		user, err := subject.CreateUser(store.CreateUserInput{
			Username: role.name, DisplayName: role.name, Email: role.name + "@example.local",
			Password: "password123", CompanyRole: role.companyRole,
		})
		if err != nil {
			t.Fatalf("create %s: %v", role.name, err)
		}
		if _, err := subject.AddProjectMember(store.AddProjectMemberInput{ProjectID: 1, UserID: user.ID, Role: role.projectRole}); err != nil {
			t.Fatalf("add %s: %v", role.name, err)
		}
		actors[role.name] = user
	}

	for name, actor := range actors {
		t.Run(name+" list", func(t *testing.T) {
			configurations, err := subject.ListProjectFieldConfigurations(1, actor)
			if name == "outsider" {
				if !errors.Is(err, store.ErrUnauthorized) {
					t.Fatalf("error = %v, want ErrUnauthorized", err)
				}
				return
			}
			if err != nil || len(configurations) != 8 {
				t.Fatalf("list = %d, %v, want 8, nil", len(configurations), err)
			}
		})

		t.Run(name+" update", func(t *testing.T) {
			input := defaultUpdate(t, "task", "priority")
			if name == "admin" || name == "owner" {
				current, listErr := subject.ListProjectFieldConfigurations(1, actor)
				if listErr != nil {
					t.Fatalf("list before update: %v", listErr)
				}
				input.ExpectedVersion = findMemoryConfiguration(t, current, "task", "priority").Version
			}
			_, err := subject.UpdateProjectFieldConfiguration(1, "task", "priority", input, actor)
			allowed := name == "admin" || name == "owner"
			if allowed && err != nil {
				t.Fatalf("update: %v", err)
			}
			if !allowed && !errors.Is(err, store.ErrUnauthorized) {
				t.Fatalf("error = %v, want ErrUnauthorized", err)
			}
		})
	}

	if _, err := subject.ListProjectFieldConfigurations(999, admin); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("missing list error = %v, want ErrNotFound", err)
	}
	if _, err := subject.UpdateProjectFieldConfiguration(999, "task", "priority", defaultUpdate(t, "task", "priority"), admin); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("missing update error = %v, want ErrNotFound", err)
	}
}

func TestMemoryProjectFieldConfigurationLifecycleIsolationAndCopies(t *testing.T) {
	subject := store.NewMemoryStore()
	admin := projectFieldUser(t, subject, "admin", "admin123")
	owner := projectFieldUser(t, subject, "alice", "alice123")
	projectTwo, err := subject.CreateProject(store.CreateProjectInput{Name: "Second", Code: "SECOND"}, owner)
	if err != nil {
		t.Fatalf("create second project: %v", err)
	}

	input := defaultUpdate(t, "task", "priority")
	input.Options = append(input.Options, domain.ProjectFieldOption{Label: "Custom", Color: "pink", Active: true})
	first, err := subject.UpdateProjectFieldConfiguration(1, "task", "priority", input, admin)
	if err != nil {
		t.Fatalf("first update: %v", err)
	}
	custom := first.Options[len(first.Options)-1]
	if !regexp.MustCompile(`^custom-[0-9a-f]{32}$`).MatchString(custom.ID) || first.Version != 2 || first.UpdatedBy != admin.ID || first.CreatedAt.IsZero() || first.UpdatedAt.IsZero() {
		t.Fatalf("first update metadata/custom = %+v / %+v", first, custom)
	}
	createdAt := first.CreatedAt

	secondInput := store.UpdateProjectFieldConfigurationInput{ExpectedVersion: first.Version, Options: append([]domain.ProjectFieldOption(nil), first.Options...)}
	secondInput.Options[len(secondInput.Options)-1].Label = "Custom renamed"
	second, err := subject.UpdateProjectFieldConfiguration(1, "task", "priority", secondInput, owner)
	if err != nil {
		t.Fatalf("second update with existing custom id: %v", err)
	}
	if second.Version != 3 || second.CreatedAt != createdAt || second.UpdatedAt.Before(first.UpdatedAt) || second.UpdatedBy != owner.ID {
		t.Fatalf("second metadata = %+v, first = %+v", second, first)
	}

	stale := secondInput
	stale.ExpectedVersion = 1
	_, err = subject.UpdateProjectFieldConfiguration(1, "task", "priority", stale, admin)
	var conflict *store.ProjectFieldVersionConflict
	if !errors.Is(err, store.ErrVersionConflict) || !errors.As(err, &conflict) || conflict.Current.Version != second.Version {
		t.Fatalf("conflict = %#v, want version %d", err, second.Version)
	}
	conflict.Current.Options[0].Label = "conflict mutation"
	second.Options[0].Label = "return mutation"

	listed, err := subject.ListProjectFieldConfigurations(1, owner)
	if err != nil {
		t.Fatalf("list: %v", err)
	}
	stored := findMemoryConfiguration(t, listed, "task", "priority")
	if stored.Options[0].Label == "conflict mutation" || stored.Options[0].Label == "return mutation" {
		t.Fatal("update/conflict return mutation leaked into store")
	}
	listed[0].Options[0].Label = "list mutation"
	again, _ := subject.ListProjectFieldConfigurations(1, owner)
	if again[0].Options[0].Label == "list mutation" {
		t.Fatal("list mutation leaked into store")
	}

	projectTwoConfigurations, err := subject.ListProjectFieldConfigurations(projectTwo.ID, owner)
	if err != nil {
		t.Fatalf("list project two: %v", err)
	}
	if got := findMemoryConfiguration(t, projectTwoConfigurations, "task", "priority"); len(got.Options) != 5 || got.Version != 1 {
		t.Fatalf("project two leaked project one configuration: %+v", got)
	}
	if got := findMemoryConfiguration(t, listed, "bug", "priority"); len(got.Options) != 4 || got.Version != 1 {
		t.Fatalf("task configuration leaked target: %+v", got)
	}
}

func TestMemoryReferencedOptionDeletion(t *testing.T) {
	subject := store.NewMemoryStore()
	owner := projectFieldUser(t, subject, "alice", "alice123")

	input := defaultUpdate(t, "task", "priority")
	input.Options = append(input.Options,
		domain.ProjectFieldOption{Label: "Used custom", Color: "pink", Active: true},
		domain.ProjectFieldOption{Label: "Unused custom", Color: "purple", Active: true},
	)
	created, err := subject.UpdateProjectFieldConfiguration(1, "task", "priority", input, owner)
	if err != nil {
		t.Fatalf("create custom options: %v", err)
	}
	used := created.Options[len(created.Options)-2]
	unused := created.Options[len(created.Options)-1]
	if _, err := subject.CreateTask(store.CreateTaskInput{ProjectID: 1, Title: "uses custom priority", Priority: used.ID}, owner); err != nil {
		t.Fatalf("create referencing task: %v", err)
	}

	remove := store.UpdateProjectFieldConfigurationInput{ExpectedVersion: created.Version, Options: append([]domain.ProjectFieldOption(nil), created.Options[:len(created.Options)-2]...)}
	updated, err := subject.UpdateProjectFieldConfiguration(1, "task", "priority", remove, owner)
	if err != nil {
		t.Fatalf("remove custom options: %v", err)
	}
	usedAfter, ok := findMemoryOption(updated.Options, used.ID)
	if !ok || usedAfter.Active || usedAfter.Label != used.Label || usedAfter.Color != used.Color || usedAfter.Semantic != used.Semantic || usedAfter.BuiltIn != used.BuiltIn {
		t.Fatalf("referenced option = %+v, found %v", usedAfter, ok)
	}
	if _, ok := findMemoryOption(updated.Options, unused.ID); ok {
		t.Fatalf("unreferenced option %q was not physically removed", unused.ID)
	}
	for position, option := range updated.Options {
		if option.Position != position {
			t.Fatalf("position[%d] = %d", position, option.Position)
		}
	}
}

func TestMemoryReferencedOptionFinalDocumentValidationIsAtomic(t *testing.T) {
	t.Run("rejects one hundred client options when referenced canonical makes one hundred one", func(t *testing.T) {
		subject, owner, created := memoryReferencedPriorityFixture(t, "Historical custom")
		candidate := store.UpdateProjectFieldConfigurationInput{
			ExpectedVersion: created.Version,
			Options:         append([]domain.ProjectFieldOption(nil), created.Options[:5]...),
		}
		for index := len(candidate.Options); index < 100; index++ {
			candidate.Options = append(candidate.Options, domain.ProjectFieldOption{
				Label: "Replacement " + strconv.Itoa(index), Color: "gray", Active: true,
			})
		}

		before := memoryListedConfiguration(t, subject, owner, "task", "priority")
		if _, err := subject.UpdateProjectFieldConfiguration(1, "task", "priority", candidate, owner); !errors.Is(err, store.ErrInvalidState) {
			t.Fatalf("update error = %v, want ErrInvalidState", err)
		}
		after := memoryListedConfiguration(t, subject, owner, "task", "priority")
		if !reflect.DeepEqual(after, before) {
			t.Fatalf("failed update mutated configuration\n got: %+v\nwant: %+v", after, before)
		}
	})

	t.Run("rejects unicode case folded label duplicated by referenced canonical", func(t *testing.T) {
		subject, owner, created := memoryReferencedPriorityFixture(t, "Ärger")
		candidate := store.UpdateProjectFieldConfigurationInput{
			ExpectedVersion: created.Version,
			Options:         append([]domain.ProjectFieldOption(nil), created.Options[:5]...),
		}
		candidate.Options = append(candidate.Options, domain.ProjectFieldOption{Label: "ärger", Color: "gray", Active: true})

		before := memoryListedConfiguration(t, subject, owner, "task", "priority")
		if _, err := subject.UpdateProjectFieldConfiguration(1, "task", "priority", candidate, owner); !errors.Is(err, store.ErrInvalidState) {
			t.Fatalf("update error = %v, want ErrInvalidState", err)
		}
		after := memoryListedConfiguration(t, subject, owner, "task", "priority")
		if !reflect.DeepEqual(after, before) {
			t.Fatalf("failed update mutated configuration\n got: %+v\nwant: %+v", after, before)
		}
	})
}

func memoryReferencedPriorityFixture(t *testing.T, label string) (*store.MemoryStore, domain.User, domain.ProjectFieldConfiguration) {
	t.Helper()
	subject := store.NewMemoryStore()
	owner := projectFieldUser(t, subject, "alice", "alice123")
	input := defaultUpdate(t, "task", "priority")
	input.Options = append(input.Options, domain.ProjectFieldOption{Label: label, Color: "pink", Active: true})
	created, err := subject.UpdateProjectFieldConfiguration(1, "task", "priority", input, owner)
	if err != nil {
		t.Fatalf("create custom option: %v", err)
	}
	custom := created.Options[len(created.Options)-1]
	if _, err := subject.CreateTask(store.CreateTaskInput{ProjectID: 1, Title: "references custom priority", Priority: custom.ID}, owner); err != nil {
		t.Fatalf("create referencing task: %v", err)
	}
	return subject, owner, created
}

func memoryListedConfiguration(t *testing.T, subject *store.MemoryStore, actor domain.User, target, fieldKey string) domain.ProjectFieldConfiguration {
	t.Helper()
	configurations, err := subject.ListProjectFieldConfigurations(1, actor)
	if err != nil {
		t.Fatalf("list configurations: %v", err)
	}
	return findMemoryConfiguration(t, configurations, target, fieldKey)
}

func projectFieldUser(t *testing.T, subject store.Store, username, password string) domain.User {
	t.Helper()
	user, ok := subject.Authenticate(username, password)
	if !ok {
		t.Fatalf("authenticate %s", username)
	}
	return user
}

func findMemoryConfiguration(t *testing.T, configurations []domain.ProjectFieldConfiguration, target, fieldKey string) domain.ProjectFieldConfiguration {
	t.Helper()
	for _, configuration := range configurations {
		if configuration.Target == target && configuration.FieldKey == fieldKey {
			return configuration
		}
	}
	t.Fatalf("missing configuration %s/%s", target, fieldKey)
	return domain.ProjectFieldConfiguration{}
}

func findMemoryOption(options []domain.ProjectFieldOption, id string) (domain.ProjectFieldOption, bool) {
	for _, option := range options {
		if option.ID == id {
			return option, true
		}
	}
	return domain.ProjectFieldOption{}, false
}

type optionExpectation struct {
	id, label, color, semantic string
}

func fieldConfiguration(projectID int64, target, fieldKey, fieldType string, options []optionExpectation) domain.ProjectFieldConfiguration {
	result := domain.ProjectFieldConfiguration{ProjectID: projectID, Target: target, FieldKey: fieldKey, FieldType: fieldType, Version: 1}
	for position, option := range options {
		result.Options = append(result.Options, domain.ProjectFieldOption{
			ID: option.id, Label: option.label, Color: option.color, Position: position,
			Active: true, Semantic: option.semantic, BuiltIn: true,
		})
	}
	return result
}

func defaultUpdate(t *testing.T, target, fieldKey string) store.UpdateProjectFieldConfigurationInput {
	t.Helper()
	for _, configuration := range store.DefaultProjectFieldConfigurations(1) {
		if configuration.Target == target && configuration.FieldKey == fieldKey {
			return store.UpdateProjectFieldConfigurationInput{ExpectedVersion: configuration.Version, Options: configuration.Options}
		}
	}
	t.Fatalf("missing default %s/%s", target, fieldKey)
	return store.UpdateProjectFieldConfigurationInput{}
}

func configurationByKey(t *testing.T, projectID int64, target, fieldKey string) domain.ProjectFieldConfiguration {
	t.Helper()
	for _, configuration := range store.DefaultProjectFieldConfigurations(projectID) {
		if configuration.Target == target && configuration.FieldKey == fieldKey {
			return configuration
		}
	}
	t.Fatalf("missing default %s/%s", target, fieldKey)
	return domain.ProjectFieldConfiguration{}
}
