package app

import (
	"encoding/csv"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"unicode/utf8"

	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

var bugCSVHeaders = []string{"缺陷名称", "描述", "类型", "严重程度", "优先级", "负责人ID", "是否必现", "平台", "开始时间", "截止时间", "复现步骤", "预期结果", "实际结果", "环境", "模块ID", "发现版本ID"}

// Spreadsheet applications must treat user content as text, not formulas.
func bugCSVText(value string) string {
	if strings.HasPrefix(value, "'") || strings.ContainsAny(strings.TrimLeft(value, " \t\r\n")[:min(1, len(strings.TrimLeft(value, " \t\r\n")))], "=+-@") || strings.HasPrefix(value, "\t") || strings.HasPrefix(value, "\r") {
		return "'" + value
	}
	return value
}

func (app *App) exportFullBugsCSV(w http.ResponseWriter, r *http.Request, projectID int64) {
	rows := [][]string{append(append([]string{}, bugCSVHeaders...), "编号", "状态", "创建人ID", "更新时间")}
	if r.URL.Query().Get("template") == "1" {
		writeCSV(w, "bug-import-template.csv", [][]string{bugCSVHeaders})
		return
	}
	selected := map[int64]bool{}
	if r.URL.Query().Has("ids") {
		for _, part := range strings.Split(r.URL.Query().Get("ids"), ",") {
			id, err := strconv.ParseInt(part, 10, 64)
			if err != nil || id <= 0 {
				writeError(w, 400, "无效的导出缺陷编号")
				return
			}
			selected[id] = true
		}
	}
	bugs, loaded := app.readBugs(w, r, projectID)
	if !loaded {
		return
	}
	for _, bug := range filterBugs(bugs, r) {
		if r.URL.Query().Has("ids") && !selected[bug.ID] {
			continue
		}
		row := []string{bug.Title, bug.Description, bug.Type, bug.Severity, bug.Priority, formatInt(bug.AssigneeID), strconv.FormatBool(bug.IsReproducible), strings.Join(bug.Platforms, ";"), bug.StartDate, bug.DueDate, bug.ReproduceSteps, bug.ExpectedResult, bug.ActualResult, bug.Environment, formatInt(bug.ModuleID), formatInt(bug.FoundVersionID), bug.BugCode, bug.Status, formatInt(bug.CreatedBy), formatTime(bug.UpdatedAt)}
		for i := range row {
			row[i] = bugCSVText(row[i])
		}
		rows = append(rows, row)
	}
	writeCSV(w, "bugs.csv", rows)
}

type bugCSVRowError struct {
	Row     int    `json:"row"`
	Title   string `json:"title"`
	Message string `json:"message"`
}

func (app *App) importBugsCSV(w http.ResponseWriter, r *http.Request, projectID int64) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	if r.Method != http.MethodPost {
		writeError(w, 405, "method not allowed")
		return
	}
	if !app.store.CanCreateBug(user, projectID) {
		writeError(w, 403, "没有当前项目的缺陷创建权限")
		return
	}
	var listID int64
	if raw := r.URL.Query().Get("bug_list_id"); raw != "" {
		var err error
		listID, err = strconv.ParseInt(raw, 10, 64)
		if err != nil || listID <= 0 {
			writeError(w, 400, "无效的缺陷清单")
			return
		}
		groups, err := app.store.ListBugGroups(projectID, user)
		if err != nil {
			writeStoreError(w, err)
			return
		}
		valid := false
		for _, group := range groups {
			if group.BugListID == listID {
				valid = true
				break
			}
		}
		if !valid {
			writeError(w, 400, "请选择当前项目中包含状态分组的缺陷清单")
			return
		}
	}
	r.Body = http.MaxBytesReader(w, r.Body, 5<<20)
	if err := r.ParseMultipartForm(5 << 20); err != nil {
		writeError(w, 400, "请选择不超过 5MB 的 CSV 文件")
		return
	}
	if r.MultipartForm != nil {
		defer r.MultipartForm.RemoveAll()
	}
	file, header, err := r.FormFile("file")
	if err != nil {
		writeError(w, 400, "请选择 CSV 文件")
		return
	}
	defer file.Close()
	if !strings.HasSuffix(strings.ToLower(header.Filename), ".csv") {
		writeError(w, 400, "请使用 UTF-8 CSV 文件，不支持直接上传 XLSX")
		return
	}
	data, err := io.ReadAll(file)
	if err != nil || !utf8.Valid(data) {
		writeError(w, 400, "文件读取失败，请另存为 CSV UTF-8 格式")
		return
	}
	reader := csv.NewReader(strings.NewReader(strings.TrimPrefix(string(data), "\ufeff")))
	reader.FieldsPerRecord = -1
	records, err := reader.ReadAll()
	if err != nil {
		writeError(w, 400, "CSV 格式错误，请检查引号与分隔符")
		return
	}
	if len(records) < 2 || len(records) > 1001 {
		writeError(w, 400, "文件需包含表头及 1–1000 行数据")
		return
	}
	columns := map[string]int{}
	aliases := map[string]string{"Title": "缺陷名称", "title": "缺陷名称", "Description": "描述", "Type": "类型", "Severity": "严重程度", "Priority": "优先级", "Assignee ID": "负责人ID", "Status": "状态"}
	for i, name := range records[0] {
		name = strings.TrimSpace(name)
		if alias := aliases[name]; alias != "" {
			name = alias
		}
		if _, exists := columns[name]; exists {
			writeError(w, 400, "表头重复："+name)
			return
		}
		columns[name] = i
	}
	if _, ok := columns["缺陷名称"]; !ok {
		writeError(w, 400, "缺少必填表头：缺陷名称")
		return
	}
	members := map[int64]bool{0: true}
	for _, m := range app.store.ListProjectMembers(projectID) {
		members[m.UserID] = true
	}
	modules := map[int64]bool{0: true}
	for _, m := range app.store.ListModules(projectID) {
		modules[m.ID] = true
	}
	versions := map[int64]bool{0: true}
	for _, v := range app.store.ListVersions(projectID) {
		versions[v.ID] = true
	}
	failures := []bugCSVRowError{}
	created := []domain.Bug{}
	for index, row := range records[1:] {
		get := func(key string) string {
			i, ok := columns[key]
			if !ok || i >= len(row) {
				return ""
			}
			v := row[i]
			if strings.HasPrefix(v, "'") {
				v = strings.TrimPrefix(v, "'")
			}
			return strings.TrimSpace(v)
		}
		title := get("缺陷名称")
		fail := func(message string) { failures = append(failures, bugCSVRowError{index + 2, title, message}) }
		if len(row) != len(records[0]) {
			fail("列数与表头不一致")
			continue
		}
		if title == "" {
			fail("缺陷名称不能为空")
			continue
		}
		ids := map[string]int64{}
		valid := true
		for key, allowed := range map[string]map[int64]bool{"负责人ID": members, "模块ID": modules, "发现版本ID": versions} {
			value := get(key)
			var id int64
			var e error
			if value != "" {
				id, e = strconv.ParseInt(value, 10, 64)
			}
			if e != nil || !allowed[id] {
				fail(key + "无效或不属于当前项目")
				valid = false
				break
			}
			ids[key] = id
		}
		if !valid {
			continue
		}
		reproducible := get("是否必现")
		if reproducible != "" && reproducible != "是" && reproducible != "否" && reproducible != "true" && reproducible != "false" && reproducible != "1" && reproducible != "0" {
			fail("是否必现只能为是/否或 true/false")
			continue
		}
		severity := get("严重程度")
		if mapped := map[string]string{"致命": "blocker", "阻塞": "blocker", "严重": "critical", "一般": "major", "轻微": "minor", "建议": "suggestion"}[severity]; mapped != "" {
			severity = mapped
		}
		priority := get("优先级")
		if mapped := map[string]string{"紧急": "P0", "高": "P1", "中": "P2", "低": "P3"}[priority]; mapped != "" {
			priority = mapped
		}
		platforms := strings.FieldsFunc(get("平台"), func(c rune) bool { return c == ';' || c == ',' || c == '；' || c == '，' })
		for i := range platforms {
			platforms[i] = strings.TrimSpace(platforms[i])
		}
		input := store.CreateBugInput{ProjectID: projectID, Title: title, Description: get("描述"), Type: get("类型"), Severity: severity, Priority: priority, AssigneeID: ids["负责人ID"], ModuleID: ids["模块ID"], FoundVersionID: ids["发现版本ID"], IsReproducible: reproducible == "是" || reproducible == "true" || reproducible == "1", Platforms: platforms, StartDate: get("开始时间"), DueDate: get("截止时间"), ReproduceSteps: get("复现步骤"), ExpectedResult: get("预期结果"), ActualResult: get("实际结果"), Environment: get("环境")}
		input.BugListID = listID
		bug, err := app.store.CreateBug(input, user)
		if err != nil {
			fail(fmt.Sprintf("创建失败：%v", err))
			continue
		}
		created = append(created, bug)
	}
	writeJSON(w, http.StatusOK, map[string]any{"imported_count": len(created), "failed_count": len(failures), "errors": failures, "bugs": created})
}
