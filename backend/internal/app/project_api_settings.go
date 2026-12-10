package app

import (
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

// Non-secret fields are returned for editing. All other accepted values are sealed.
var apiSettingTextLimits = map[string]int{
	"fs_transport": 32,
	"ai_name":      128, "ai_provider": 128, "ai_model": 256, "ai_base_url": 2048,
	"intake_channel": 32, "gateway_url": 2048, "gateway_bot_id": 256, "wecom_bot_id": 256,
	"room_id": 256, "sender_id": 256, "submitter_id": 20, "task_list_id": 20, "bug_list_id": 20,
	"wake_mode": 32, "wake_word": 64, "submit_mode": 32,
}

// Feishu and DingTalk are independent project connections with their own
// platform identities and write destinations.
func init() {
	for _, prefix := range []string{"fs_", "dt_"} {
		apiSettingTextLimits[prefix+"enabled"] = 1
		apiSettingTextLimits[prefix+"app_id"] = 256
		for _, field := range []string{"room_id", "sender_id", "submitter_id", "task_list_id", "bug_list_id", "wake_mode", "wake_word", "submit_mode"} {
			apiSettingTextLimits[prefix+field] = apiSettingTextLimits[field]
		}
	}
}

type apiSettingOption struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
}

func intakeListOptions(lists []domain.TaskList) []apiSettingOption {
	options := []apiSettingOption{}
	folders := make(map[int64]string)
	for _, list := range lists {
		folders[list.ID] = list.Name
	}
	for _, list := range lists {
		if list.ParentID > 0 {
			name := list.Name
			if folder := folders[list.ParentID]; folder != "" {
				name = folder + " / " + name
			}
			options = append(options, apiSettingOption{list.ID, name})
		}
	}
	return options
}

func (app *App) intakeOptions(projectID int64, user domain.User) (map[string][]apiSettingOption, error) {
	tasks, err := app.store.ListVisibleTaskLists(projectID, user.ID)
	if err != nil {
		return nil, err
	}
	bugs, err := app.store.ListBugLists(projectID, user)
	if err != nil {
		return nil, err
	}
	members := map[int64]bool{}
	for _, member := range app.store.ListProjectMembers(projectID) {
		members[member.UserID] = true
	}
	var submitters []domain.User
	for _, account := range app.store.ListUserSummaries() {
		if account.Status == "active" && members[account.ID] {
			submitters = append(submitters, account)
		}
	}
	return projectAPISettingsOptions(tasks, bugs, submitters), nil
}

func projectAPISettingsOptions(tasks, bugs []domain.TaskList, submitters []domain.User) map[string][]apiSettingOption {
	users := make([]apiSettingOption, 0, len(submitters))
	for _, account := range submitters {
		name := account.DisplayName
		if name == "" {
			name = account.Username
		}
		users = append(users, apiSettingOption{account.ID, name})
	}
	return map[string][]apiSettingOption{"task_list_id": intakeListOptions(tasks), "bug_list_id": intakeListOptions(bugs), "submitter_id": users}
}

func checkIntegrationSetting(key, value string, options map[string][]apiSettingOption) string {
	if limit, ok := apiSettingTextLimits[key]; ok && utf8.RuneCountInString(value) > limit {
		return fmt.Sprintf("设置值最多 %d 个字符", limit)
	}
	if strings.HasPrefix(key, "fs_") || strings.HasPrefix(key, "dt_") {
		switch key {
		case "fs_app_id", "dt_app_id", "fs_app_secret", "dt_app_secret", "fs_encrypt_key", "fs_verification_token":
			return ""
		case "fs_transport":
			if !slices.Contains([]string{"", "webhook", "long_connection"}, value) {
				return "请选择有效的飞书事件接收方式"
			}
			return ""
		case "fs_enabled", "dt_enabled":
			if value == "" || value == "1" {
				return ""
			}
			return "请选择有效的启用状态"
		}
		if _, ok := apiSettingTextLimits[key]; !ok {
			return "未知设置项"
		}
		key = key[3:]
	}
	switch key {
	case "gateway_callback_token":
		if value != "" && len(value) < 24 {
			return "请使用至少 24 个字符的随机回调令牌"
		}
	case "ai_name", "ai_provider", "ai_model", "ai_key", "gateway_bot_id", "gateway_token", "wecom_bot_id", "wecom_bot_secret", "room_id", "sender_id", "wake_word", "dingtalk_secret", "feishu_secret":
	case "wecom", "dingtalk", "feishu", "wechat", "ai_base_url", "gateway_url":
		if value != "" {
			u, err := url.ParseRequestURI(value)
			if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Hostname() == "" || u.User != nil {
				return "请填写完整的 HTTP 或 HTTPS 地址"
			}
			if (key == "ai_base_url" || key == "gateway_url") && (u.RawQuery != "" || strings.Contains(value, "#")) {
				return "服务地址只填写主机和路径，凭证请填入密钥栏"
			}
		}
	case "intake_channel":
		if !slices.Contains([]string{"", "wechat_gateway", "wecom_bot"}, value) {
			return "请选择有效的接入方式"
		}
	case "wake_mode":
		if !slices.Contains([]string{"", "mention", "keyword"}, value) {
			return "请选择有效的唤醒方式"
		}
	case "submit_mode":
		if !slices.Contains([]string{"", "confirm", "auto"}, value) {
			return "请选择有效的提交方式"
		}
	case "task_list_id", "bug_list_id":
		if value == "choose" {
			return ""
		}
		fallthrough
	case "submitter_id":
		if value != "" && !slices.ContainsFunc(options[key], func(option apiSettingOption) bool { return strconv.FormatInt(option.ID, 10) == value }) {
			return "所选清单或成员在当前项目中不可用"
		}
	default:
		return "未知设置项"
	}
	return ""
}

func (app *App) projectAPISettings(w http.ResponseWriter, r *http.Request, projectID int64) {
	w.Header().Set("Cache-Control", "no-store")
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	if !app.store.CanManageProject(user, projectID) {
		writeError(w, http.StatusForbidden, "仅企业管理员和当前项目拥有者可以设置 API")
		return
	}
	if reader, ok := app.store.(interface {
		ReadProjectAPISettingsPage(int64, int64) (store.ProjectAPISettingsPage, error)
	}); ok && r.Method == http.MethodGet {
		page, err := reader.ReadProjectAPISettingsPage(projectID, user.ID)
		if err == nil {
			writeProjectAPISettings(w, page.Values, projectAPISettingsOptions(page.TaskLists, page.BugLists, page.Submitters))
			return
		}
		if errors.Is(err, store.ErrUnauthorized) {
			writeError(w, http.StatusForbidden, "仅企业管理员和当前项目拥有者可以设置 API")
			return
		}
		// The separate reads below retain the endpoint's original missing-project and database error responses.
	}
	if _, ok := app.store.ProjectByID(projectID); !ok {
		writeError(w, http.StatusNotFound, "项目不存在")
		return
	}
	options, err := app.intakeOptions(projectID, user)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "读取当前项目的清单或成员失败")
		return
	}
	switch r.Method {
	case http.MethodGet:
	case http.MethodPatch:
		var changes map[string]*string
		r.Body = http.MaxBytesReader(w, r.Body, 96<<10)
		if err := decodeJSON(r, &changes); err != nil || len(changes) == 0 {
			writeError(w, http.StatusBadRequest, "请提交修改的设置项")
			return
		}
		values := make(map[string]string, len(changes))
		for key, input := range changes {
			if input == nil {
				writeError(w, http.StatusBadRequest, "设置值必须为文本")
				return
			}
			value := strings.TrimSpace(*input)
			if len(value) > 8192 || strings.ContainsFunc(value, unicode.IsControl) {
				writeError(w, http.StatusBadRequest, "设置值过长或包含控制字符")
				return
			}
			if message := checkIntegrationSetting(key, value, options); message != "" {
				writeError(w, http.StatusBadRequest, message)
				return
			}
			if _, public := apiSettingTextLimits[key]; !public && value != "" {
				var err error
				value, err = app.tokens.SealIntegrationSecret(fmt.Sprintf("%d/%s", projectID, key), value)
				if err != nil {
					writeError(w, http.StatusInternalServerError, "无法加密设置")
					return
				}
			}
			values[key] = value
		}
		if err := app.store.PatchProjectAPISettings(projectID, values); err != nil {
			writeError(w, http.StatusInternalServerError, "保存 API 设置失败")
			return
		}
	default:
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	values, err := app.store.ProjectAPISettings(projectID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "读取 API 设置失败")
		return
	}
	writeProjectAPISettings(w, values, options)
}

func writeProjectAPISettings(w http.ResponseWriter, values map[string]string, options map[string][]apiSettingOption) {
	configured := make(map[string]bool)
	fields := make(map[string]string)
	for key, value := range values {
		if _, public := apiSettingTextLimits[key]; public {
			fields[key] = value
		} else {
			configured[key] = value != ""
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"ai_name": values["ai_name"], "fields": fields, "configured": configured, "options": options})
}
