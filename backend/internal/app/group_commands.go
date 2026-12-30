package app

import (
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

type groupMessage struct {
	Channel   string `json:"-"`
	BotID     string `json:"bot_id"`
	RoomID    string `json:"room_id"`
	SenderID  string `json:"sender_id"`
	MessageID string `json:"message_id"`
	Text      string `json:"text"`
	Mentioned bool   `json:"mentioned"`
}

type groupWorkCommand struct {
	Action, Kind, Text        string
	Number                    int64
	Numbers                   string `json:",omitempty"`
	Creator, Assignee, Status string
	Priority                  string `json:",omitempty"`
	Severity                  string `json:",omitempty"`
	Title                     string `json:",omitempty"`
	WorkType                  string `json:",omitempty"`
	StartDate                 string `json:",omitempty"`
	DueDate                   string `json:",omitempty"`
	Reproducible              string `json:",omitempty"`
	FoundVersion              string `json:",omitempty"`
	Page                      int
	ListID                    int64                 `json:",omitempty"`
	Move                      *store.ListStatusMove `json:",omitempty"`
	MoveMenu                  *groupMoveMenu        `json:",omitempty"`
	ListQuery                 string                `json:",omitempty"`
	InlineEdits               string                `json:",omitempty"`
	Draft                     *groupCreateDraft     `json:",omitempty"`
	statusPhrase              bool                  // Resolve “查询联调中的任务” after loading the visible lists.
}

var groupStatusSyntax = regexp.MustCompile(`^(?:更改|修改)?(任务|缺陷)(?:状态)?\s*[#＃]?([0-9]+)\s*(?:状态|改为|设为|更新为)?\s+(.+)$`)
var groupChangeSyntax = regexp.MustCompile(`^(?:更改|修改)\s*[:：]?\s*(任务|缺陷)?\s*[#＃]?([0-9]+)\s*状态为\s*[:：]?\s*(.*)$`)
var groupChangeFlexibleSyntax = regexp.MustCompile(`^(?:更改|修改)\s*[:：]?\s*(任务|缺陷)?\s*[#＃]?([0-9]+)\s*[，,\s]*状态(?:为)?\s*[:：=＝]?\s*(.+)$`)
var groupChangeAssigneeFirstSyntax = regexp.MustCompile(`^(?:更改|修改)\s*[:：]?\s*(任务|缺陷)?\s*[#＃]?([0-9]+)\s*[，,\s]+(?:负责人|处理人|指派给|指派|分配给|分配|转交给|转交)\s*(?:为|是)?\s*[:：=＝]?\s*([^，,、\s]+)\s*[，,、\s]+状态(?:为)?\s*[:：=＝]?\s*(.+)$`)
var groupTrailingAssigneeSyntax = regexp.MustCompile(`^(.*?)[，,、\s]+(?:负责人|处理人|指派给|指派|分配给|分配|转交给|转交)\s*(?:为|是)?\s*[:：=＝]?\s*(.*)$`)
var groupShortStatusSyntax = regexp.MustCompile(`^[#＃]([0-9]+)\s*(?:状态|改为|设为|更新为)?\s+(.+)$`)
var groupCreateSyntax = regexp.MustCompile(`(?s)^(?:新建|创建)\s*(任务|缺陷)(.*)$`)
var groupChooseListSyntax = regexp.MustCompile(`^(确认清单|选择清单)\s+(.+)$`)
var groupChooseListIDSyntax = regexp.MustCompile(`^(确认清单|选择清单)\s*[#＃]?([0-9]+)$`)
var groupListPageSyntax = regexp.MustCompile(`^清单\s*第\s*([0-9]+)\s*页$`)
var groupMyWorkSyntax = regexp.MustCompile(`^(?:查看)?我的(待办|任务|缺陷)(?:\s*第\s*([0-9]+)\s*页)?$`)
var groupDirectLookupSyntax = regexp.MustCompile(`^(?:查看\s*)?(任务|缺陷)?\s*[#＃]([0-9]+)(?:\s*第\s*([0-9]+)\s*页)?$`)
var groupViewNumberSyntax = regexp.MustCompile(`^查看\s*(任务|缺陷)?\s*([0-9]+)(?:\s*第\s*([0-9]+)\s*页)?$`)
var groupCommentPrefixSyntax = regexp.MustCompile(`(?s)^(?:评论|备注)\s*(任务|缺陷)?\s*[#＃]?([0-9]+)\s*[:：\s]+(.+)$`)
var groupCommentInfixSyntax = regexp.MustCompile(`(?s)^(任务|缺陷)?\s*[#＃]?([0-9]+)\s*(?:评论|备注)\s*[:：\s]+(.+)$`)
var groupAssignPrefixSyntax = regexp.MustCompile(`^(?:指派|分配|转交)\s*(任务|缺陷)?\s*[#＃]?([0-9]+)\s*(?:给|为)?\s*(.+)$`)
var groupAssignInfixSyntax = regexp.MustCompile(`^(任务|缺陷)?\s*[#＃]?([0-9]+)\s*(?:负责人|处理人|指派给|指派|分配给|分配|转交给|转交)\s*[:：=＝]?\s*(.+)$`)
var groupAttachPrefixSyntax = regexp.MustCompile(`^(?:添加附件|上传附件|加附件|附加|附件)\s*[:：]?\s*(任务|缺陷)?\s*[#＃]?([0-9]+)$`)
var groupAttachInfixSyntax = regexp.MustCompile(`^给?\s*(任务|缺陷)?\s*[#＃]?([0-9]+)\s*(?:添加附件|上传附件|加附件|附件)$`)

func groupCommandKind(label string) string {
	if label == "任务" {
		return "task"
	}
	return "bug"
}

func isGroupListEditKey(key string) bool {
	switch strings.TrimSpace(key) {
	case "清单", "所属清单", "任务清单", "缺陷清单", "目标清单":
		return true
	default:
		return false
	}
}

func parseGroupCommand(text string) (groupWorkCommand, error) {
	text = strings.TrimSpace(text)
	switch text {
	case "", "帮助", "help", "HELP", "?", "？", "指令", "菜单":
		return groupWorkCommand{Action: "help"}, nil
	case "确认", "0", "【0】", "[0]", "ok", "OK", "Ok", "y", "Y", "好", "好的", "提交":
		return groupWorkCommand{Action: "confirm"}, nil
	case "取消", "1", "【1】", "[1]", "n", "N", "放弃":
		return groupWorkCommand{Action: "cancel"}, nil
	case "更改字段", "改字段", "编辑字段", "2", "【2】", "[2]":
		return groupWorkCommand{Action: "edit_fields"}, nil
	case "概览", "统计", "项目进度", "项目概览", "进度":
		return groupWorkCommand{Action: "overview", Kind: "both"}, nil
	case "完成", "结束", "上传完成":
		return groupWorkCommand{Action: "finish_attach"}, nil
	case "清单":
		return groupWorkCommand{Action: "list_page", Page: 1}, nil
	}
	if value, ok := strings.CutPrefix(text, "选择状态"); ok {
		return groupWorkCommand{Action: "choose_status", Text: strings.TrimSpace(value)}, nil
	}
	if strings.HasPrefix(text, "确认清单") || strings.HasPrefix(text, "选择清单") {
		if match := groupChooseListIDSyntax.FindStringSubmatch(text); match != nil {
			if id, err := strconv.ParseInt(match[2], 10, 64); err == nil && id > 0 {
				mode := "confirm"
				if match[1] == "选择清单" {
					mode = "select"
				}
				return groupWorkCommand{Action: "choose_list", Number: id, Text: mode}, nil
			}
		}
		if match := groupChooseListSyntax.FindStringSubmatch(text); match != nil {
			query := strings.TrimSpace(match[2])
			if query != "" {
				mode := "confirm"
				if match[1] == "选择清单" {
					mode = "select"
				}
				return groupWorkCommand{Action: "choose_list", Text: mode, ListQuery: query}, nil
			}
		}
		return groupWorkCommand{}, errors.New("请指定清单编号或名称，例如「确认清单 #123」或「选择清单 1.8.0.0」。")
	}
	if strings.HasPrefix(text, "清单") && !strings.HasPrefix(text, "清单=") && !strings.HasPrefix(text, "清单＝") && !strings.HasPrefix(text, "清单:") && !strings.HasPrefix(text, "清单：") {
		if match := groupListPageSyntax.FindStringSubmatch(text); match != nil {
			if page, err := strconv.Atoi(match[1]); err == nil && page > 0 {
				return groupWorkCommand{Action: "list_page", Page: page}, nil
			}
		}
		return groupWorkCommand{}, errors.New("请指定有效页码，例如「清单 第2页」。")
	}
	if m := groupMyWorkSyntax.FindStringSubmatch(text); m != nil {
		kind := "both"
		if m[1] == "任务" {
			kind = "task"
		} else if m[1] == "缺陷" {
			kind = "bug"
		}
		page := 1
		if m[2] != "" {
			p, err := strconv.Atoi(m[2])
			if err != nil || p <= 0 {
				return groupWorkCommand{}, errors.New("请指定有效页码，例如「我的待办 第2页」。")
			}
			page = p
		}
		return groupWorkCommand{Action: "my_work", Kind: kind, Page: page}, nil
	}
	if query, ok := strings.CutPrefix(text, "查询"); ok {
		return parseGroupQuery(query)
	}
	if m := groupCommentPrefixSyntax.FindStringSubmatch(text); m != nil {
		return parseGroupCommentMatch(m)
	}
	if m := groupCommentInfixSyntax.FindStringSubmatch(text); m != nil {
		return parseGroupCommentMatch(m)
	}
	if m := groupAttachPrefixSyntax.FindStringSubmatch(text); m != nil {
		return parseGroupAttachMatch(m)
	}
	if m := groupAttachInfixSyntax.FindStringSubmatch(text); m != nil {
		return parseGroupAttachMatch(m)
	}
	if m := groupChangeAssigneeFirstSyntax.FindStringSubmatch(text); m != nil && !hasExtraGroupFieldEdits(m[4]) {
		n, err := strconv.ParseInt(m[2], 10, 64)
		assignee := strings.TrimSpace(m[3])
		target := strings.TrimSpace(m[4])
		if err != nil || n <= 0 || target == "" || assignee == "" {
			return groupWorkCommand{}, errors.New("请填写有效的工作项编号、目标状态和负责人")
		}
		kind := "both"
		if m[1] != "" {
			kind = groupCommandKind(m[1])
		}
		return groupWorkCommand{Action: "status", Kind: kind, Number: n, Text: target, Assignee: assignee}, nil
	}
	if m := groupAssignPrefixSyntax.FindStringSubmatch(text); m != nil {
		if !hasExtraGroupFieldEdits(m[3]) {
			return parseGroupAssignMatch(m)
		}
	}
	if m := groupAssignInfixSyntax.FindStringSubmatch(text); m != nil {
		if !hasExtraGroupFieldEdits(m[3]) {
			return parseGroupAssignMatch(m)
		}
	}
	if m := groupDirectLookupSyntax.FindStringSubmatch(text); m != nil {
		return parseGroupDirectLookupMatch(m)
	}
	if m := groupViewNumberSyntax.FindStringSubmatch(text); m != nil {
		return parseGroupDirectLookupMatch(m)
	}
	if m := groupChangeSyntax.FindStringSubmatch(text); m != nil {
		n, err := strconv.ParseInt(m[2], 10, 64)
		target, assignee, errSplit := splitGroupStatusAndAssignee(m[3])
		if errSplit != nil {
			return groupWorkCommand{}, errSplit
		}
		if err != nil || n <= 0 || target == "" {
			return groupWorkCommand{}, errors.New("请填写有效的工作项编号和目标状态")
		}
		kind := "both"
		if m[1] != "" {
			kind = groupCommandKind(m[1])
		}
		return groupWorkCommand{Action: "status", Kind: kind, Number: n, Text: target, Assignee: assignee}, nil
	}
	if cmd, ok := parseGroupUpdateFieldsCommand(text); ok {
		if strings.ContainsAny(text, "=＝\n") || !isStatusOnlyUpdatePairs(cmd.InlineEdits) {
			return cmd, nil
		}
	}
	m := groupChangeFlexibleSyntax.FindStringSubmatch(text)
	if m == nil {
		m = groupStatusSyntax.FindStringSubmatch(text)
	}
	if m != nil {
		n, err := strconv.ParseInt(m[2], 10, 64)
		target, assignee, errSplit := splitGroupStatusAndAssignee(m[3])
		if errSplit != nil {
			return groupWorkCommand{}, errSplit
		}
		if err != nil || n <= 0 || target == "" {
			return groupWorkCommand{}, errors.New("请填写有效的工作项编号和目标状态")
		}
		kind := "both"
		if m[1] != "" {
			kind = groupCommandKind(m[1])
		}
		return groupWorkCommand{Action: "status", Kind: kind, Number: n, Text: target, Assignee: assignee}, nil
	}
	if m := groupShortStatusSyntax.FindStringSubmatch(text); m != nil {
		n, err := strconv.ParseInt(m[1], 10, 64)
		target, assignee, errSplit := splitGroupStatusAndAssignee(m[2])
		if errSplit != nil {
			return groupWorkCommand{}, errSplit
		}
		if err != nil || n <= 0 || target == "" {
			return groupWorkCommand{}, errors.New("请填写有效的工作项编号和目标状态")
		}
		return groupWorkCommand{Action: "status", Kind: "both", Number: n, Text: target, Assignee: assignee}, nil
	}
	if m := groupCreateSyntax.FindStringSubmatch(text); m != nil {
		rawBody := strings.ReplaceAll(m[2], "\r\n", "\n")
		lines := strings.Split(rawBody, "\n")
		firstLine := splitGroupInlineFields(strings.TrimSpace(lines[0]))
		title := firstLine[0]
		if title == "" {
			return groupWorkCommand{}, errors.New("请在新建指令后填写标题")
		}
		inlineEdits := firstLine[1:]
		for idx, rawLine := range lines[1:] {
			line := strings.TrimSpace(rawLine)
			if line == "" {
				continue
			}
			if _, _, ok := splitGroupFieldEdit(line); !ok {
				return groupWorkCommand{}, fmt.Errorf("第 %d 行格式无法识别，多行新建请使用「字段名=值」，例如「优先级=高」。", idx+2)
			}
			inlineEdits = append(inlineEdits, line)
		}
		return groupWorkCommand{
			Action:      "create",
			Kind:        groupCommandKind(m[1]),
			Text:        title,
			InlineEdits: strings.Join(inlineEdits, "\n"),
		}, nil
	}
	if isGroupFieldEditText(text) {
		return groupWorkCommand{Action: "edit_field", Text: text}, nil
	}
	return groupWorkCommand{}, errors.New("未识别指令，请发送「帮助」查看用法，或直接 @机器人 获取快捷指令。")
}

func parseGroupDirectLookupMatch(m []string) (groupWorkCommand, error) {
	n, err := strconv.ParseInt(m[2], 10, 64)
	if err != nil || n <= 0 {
		return groupWorkCommand{}, errors.New("请填写有效的工作项编号，例如 #100004。")
	}
	kind := "both"
	if m[1] != "" {
		kind = groupCommandKind(m[1])
	}
	page := 1
	if len(m) > 3 && m[3] != "" {
		p, err := strconv.Atoi(m[3])
		if err != nil || p <= 0 {
			return groupWorkCommand{}, errors.New("请指定有效页码，例如「#100004 第2页」。")
		}
		page = p
	}
	return groupWorkCommand{Action: "query", Kind: kind, Number: n, Page: page}, nil
}

func parseGroupCommentMatch(m []string) (groupWorkCommand, error) {
	n, err := strconv.ParseInt(m[2], 10, 64)
	body := strings.TrimSpace(m[3])
	if err != nil || n <= 0 || body == "" {
		return groupWorkCommand{}, errors.New("请填写工作项编号和评论内容，例如「评论 #100004 已定位，@张三 请复测」。")
	}
	kind := "both"
	if m[1] != "" {
		kind = groupCommandKind(m[1])
	}
	return groupWorkCommand{Action: "comment", Kind: kind, Number: n, Text: body}, nil
}

func hasExtraGroupFieldEdits(value string) bool {
	if strings.Contains(value, "\n") {
		return true
	}
	pairs, ok := splitGroupUpdateFieldPairs("负责人=" + strings.TrimSpace(value))
	return ok && len(pairs) > 1
}

func isStatusOnlyUpdatePairs(edits string) bool {
	for _, line := range strings.Split(edits, "\n") {
		key, _, ok := splitGroupFieldEdit(line)
		if !ok {
			return false
		}
		switch key {
		case "状态", "当前状态", "负责人", "处理人", "指派给", "指派":
		default:
			return false
		}
	}
	return true
}

func splitGroupStatusAndAssignee(raw string) (status, assignee string, err error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return "", "", nil
	}
	if m := groupTrailingAssigneeSyntax.FindStringSubmatch(raw); m != nil {
		status = strings.TrimSpace(strings.TrimRight(m[1], "，,、 "))
		assignee = strings.TrimSpace(m[2])
		if assignee == "" {
			return "", "", errors.New("请填写目标负责人，例如「更改100015，状态待开始，负责人张三」。")
		}
		return status, assignee, nil
	}
	return raw, "", nil
}

func parseGroupAttachMatch(m []string) (groupWorkCommand, error) {
	n, err := strconv.ParseInt(m[2], 10, 64)
	if err != nil || n <= 0 {
		return groupWorkCommand{}, errors.New("请填写有效的工作项类型和编号，例如「缺陷100004附件」或「任务100015附件」。")
	}
	if m[1] == "" {
		return groupWorkCommand{}, fmt.Errorf("添加附件请注明是任务还是缺陷，例如「缺陷%d附件」或「任务%d附件」。", n, n)
	}
	return groupWorkCommand{Action: "attach", Kind: groupCommandKind(m[1]), Number: n}, nil
}

func parseGroupAssignMatch(m []string) (groupWorkCommand, error) {
	n, err := strconv.ParseInt(m[2], 10, 64)
	member := strings.TrimSpace(m[3])
	if err != nil || n <= 0 || member == "" {
		return groupWorkCommand{}, errors.New("请填写工作项编号和目标负责人，例如「指派 #100004 张三」。")
	}
	kind := "both"
	if m[1] != "" {
		kind = groupCommandKind(m[1])
	}
	return groupWorkCommand{Action: "assign", Kind: kind, Number: n, Assignee: member}, nil
}

func isGroupFieldEditText(text string) bool {
	lines := strings.Split(strings.ReplaceAll(text, "\r\n", "\n"), "\n")
	count := 0
	for _, line := range lines {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		key, _, ok := splitGroupFieldEdit(line)
		if !ok {
			return false
		}
		switch key {
		case "更改", "修改", "查询", "新建", "创建", "确认", "取消":
			return false
		}
		if strings.Contains(line, "状态为") {
			return false
		}
		count++
	}
	return count > 0
}

func groupKey(parts ...string) string {
	encoded, _ := json.Marshal(parts)
	sum := sha256.Sum256(encoded)
	return hex.EncodeToString(sum[:])
}

func groupConnection(raw map[string]string, channel string) (map[string]string, string) {
	switch channel {
	case "wecom_bot", "wechat_gateway":
		if raw["intake_channel"] != channel {
			return nil, ""
		}
		if channel == "wecom_bot" {
			return raw, raw["wecom_bot_id"]
		}
		return raw, raw["gateway_bot_id"]
	case "feishu", "dingtalk":
		prefix := "fs_"
		if channel == "dingtalk" {
			prefix = "dt_"
		}
		if raw[prefix+"enabled"] != "1" {
			return nil, ""
		}
		fields := map[string]string{}
		for _, k := range []string{"room_id", "sender_id", "submitter_id", "task_list_id", "bug_list_id", "wake_mode", "wake_word", "submit_mode"} {
			fields[k] = raw[prefix+k]
		}
		return fields, raw[prefix+"app_id"]
	}
	return nil, ""
}

func (app *App) handleGroupMessage(projectID int64, msg groupMessage) (string, error) {
	raw, err := app.store.ProjectAPISettings(projectID)
	if err != nil {
		return "", err
	}
	return app.processGroupMessage(projectID, raw, msg)
}

func groupWakeCommandText(conf map[string]string, msg groupMessage) (string, bool) {
	text := strings.TrimSpace(msg.Text)
	switch conf["wake_mode"] {
	case "keyword":
		word := conf["wake_word"]
		if word == "" || !strings.HasPrefix(text, word) {
			return "", false
		}
		text = strings.TrimSpace(strings.TrimLeft(strings.TrimSpace(strings.TrimPrefix(text, word)), "：:，,"))
		return text, true
	case "", "mention":
		if !msg.Mentioned {
			return "", false
		}
		return text, true
	default:
		return "", false
	}
}

func (app *App) processGroupMessage(projectID int64, raw map[string]string, msg groupMessage) (string, error) {
	reply, err := app.processStyledGroupMessage(projectID, raw, msg)
	return groupPlainReply(reply), err
}

func (app *App) processStyledGroupMessage(projectID int64, raw map[string]string, msg groupMessage) (string, error) {
	conf, bot := groupConnection(raw, msg.Channel)
	if bot == "" || bot != msg.BotID || msg.RoomID == "" || msg.RoomID != conf["room_id"] || msg.SenderID == "" || msg.SenderID != conf["sender_id"] || msg.MessageID == "" {
		return "", nil
	}
	text, woken := groupWakeCommandText(conf, msg)
	if !woken {
		return "", nil
	}
	actorID, _ := strconv.ParseInt(conf["submitter_id"], 10, 64)
	actor, ok := app.store.UserByID(actorID)
	if !ok || actor.Status != "active" || !app.store.CanViewProject(actor, projectID) ||
		!slices.ContainsFunc(app.store.ListProjectMembers(projectID), func(m domain.ProjectMember) bool { return m.UserID == actorID }) {
		return "", nil
	}
	if utf8.RuneCountInString(text) > 2000 {
		return "指令过长，请缩短后重试。", nil
	}
	cmd, err := parseGroupCommand(text)
	if err != nil {
		return err.Error(), nil
	}
	switch cmd.Action {
	case "help":
		if msg.Channel == "feishu" {
			return feishuGroupHelp, nil
		}
		return groupHelp, nil
	case "query", "my_work", "overview":
		return app.runGroupWorkCommand(projectID, actor, conf, cmd)
	case "attach", "finish_attach":
		return "当前仅飞书群机器人支持直接上传群内截图、视频或文件附件。", nil
	}
	binding := groupKey(msg.Channel, bot, msg.RoomID, msg.SenderID)
	delivery := groupKey("delivery", binding, msg.MessageID)
	now := time.Now()
	reservation := "processing/" + strconv.FormatInt(now.Unix(), 10)
	claimed, reply, err := app.store.ClaimGroupBotRecord(projectID, delivery, reservation, now.Add(7*24*time.Hour))
	if err != nil {
		return "", err
	}
	if !claimed {
		if stamp, pending := strings.CutPrefix(reply, "processing/"); pending {
			start, _ := strconv.ParseInt(stamp, 10, 64)
			if now.Unix()-start > 60 {
				return "上次操作的结果暂未确认，请先查询对应的任务或缺陷。", nil
			}
			// The original worker will send the result. A second, provisional
			// reply would consume Feishu's reply UUID before the useful result.
			return "", nil
		}
		return reply, nil
	}
	// Changes to the actor, destination or submission policy invalidate outstanding confirmations.
	pending := groupKey("pending", binding, conf["submitter_id"], conf["task_list_id"], conf["bug_list_id"], conf["submit_mode"], conf["wake_mode"], conf["wake_word"])
	reply, err = app.applyGroupCommand(projectID, actor, conf, pending, delivery, cmd, text)
	if err != nil {
		return "", err
	}
	return reply, app.store.FinishGroupBotRecord(projectID, delivery, reply)
}

func (app *App) applyGroupCommand(projectID int64, actor domain.User, conf map[string]string, pending, delivery string, cmd groupWorkCommand, text string) (string, error) {
	switch cmd.Action {
	case "cancel":
		stored, err := app.store.TakeGroupBotRecord(projectID, pending)
		if err != nil {
			return "", err
		}
		if stored == "" {
			return "没有待确认的操作，请重新发送指令。", nil
		}
		return "已取消。", nil
	case "confirm", "choose_list", "choose_status", "list_page", "edit_fields", "edit_field":
		return app.confirmGroupCommand(projectID, actor, conf, pending, cmd)
	}

	if cmd.Action == "create" || cmd.Action == "update_fields" || conf["submit_mode"] != "auto" {
		var prompt string
		if cmd.Action == "create" {
			if conf[cmd.Kind+"_list_id"] == "" {
				return "当前项目未启用群内新建" + groupWorkNames[cmd.Kind] + "，可在 API 设置中开启。", nil
			}
			if utf8.RuneCountInString(cmd.Text) > 255 {
				return "请输入 1 至 255 个字符的标题。", nil
			}
			lists, err := app.groupCreateLists(projectID, actor, cmd.Kind)
			if err != nil {
				return groupWorkStoreError(err)
			}
			preferredID := queryInt64(conf[cmd.Kind+"_list_id"])
			if len(lists) == 1 {
				cmd.ListID = lists[0].ID
			}
			if len(lists) > 0 {
				draft, err := app.buildGroupCreateDraft(projectID, actor, cmd.Kind, cmd.Text, groupDraftSelectedList(lists, cmd.ListID))
				if err != nil {
					return groupWorkStoreError(err)
				}
				cmd.Draft = draft
				if cmd.InlineEdits != "" {
					if problem, err := app.applyGroupDraftEdits(projectID, actor, &cmd, lists, strings.Split(cmd.InlineEdits, "\n")); err != nil {
						return groupWorkStoreError(err)
					} else if problem != "" {
						return problem, nil
					}
					cmd.InlineEdits = ""
				}
			}
			prompt = app.renderGroupCreatePrompt(projectID, actor, cmd, lists, 1, preferredID)
			if len(lists) == 0 {
				return prompt, nil
			}
		} else {
			switch cmd.Action {
			case "status":
				item, reply, err := app.resolveGroupStatusItem(projectID, actor, &cmd)
				if reply != "" || err != nil {
					return reply, err
				}
				statuses, err := app.groupWorkStatuses(projectID, actor, cmd.Kind)
				if err != nil {
					return groupWorkStoreError(err)
				}
				listID, groupID := groupListAndStatusGroup(cmd.Kind, item)
				target, problem := groupStatusChoice(statuses.options[listID], cmd.Text)
				if problem != "" {
					return problem, nil
				}
				if err := app.checkGroupTransition(projectID, actor, cmd.Kind, groupID, target.id); err != nil {
					return groupWorkStoreError(err)
				}
				cmd.Status, cmd.Text = target.id, target.label
				title := strings.Join(strings.Fields(item.Title), " ")
				if cmd.Assignee != "" {
					memberID, problem, err := app.groupEditMemberID(projectID, cmd.Assignee)
					if err != nil {
						return groupWorkStoreError(err)
					}
					if problem != "" {
						return problem, nil
					}
					memberName := app.groupMemberDisplayName(projectID, memberID, cmd.Assignee)
					prompt = fmt.Sprintf("待确认：将%s #%d「%s」状态改为「%s」，负责人改为「%s」\n请在 10 分钟内回复：确认【0】，取消【1】。", groupWorkNames[cmd.Kind], cmd.Number, title, cmd.Text, memberName)
				} else {
					prompt = fmt.Sprintf("待确认：将%s #%d「%s」状态改为「%s」\n请在 10 分钟内回复：确认【0】，取消【1】。", groupWorkNames[cmd.Kind], cmd.Number, title, cmd.Text)
				}
			case "comment":
				item, reply, err := app.resolveGroupStatusItem(projectID, actor, &cmd)
				if reply != "" || err != nil {
					return reply, err
				}
				title := strings.Join(strings.Fields(item.Title), " ")
				prompt = fmt.Sprintf("待确认：给%s #%d「%s」添加评论\n评论内容：%s\n请在 10 分钟内回复：确认【0】，取消【1】。", groupWorkNames[cmd.Kind], cmd.Number, title, cmd.Text)
			case "assign":
				item, reply, err := app.resolveGroupStatusItem(projectID, actor, &cmd)
				if reply != "" || err != nil {
					return reply, err
				}
				memberID, problem, err := app.groupEditMemberID(projectID, cmd.Assignee)
				if err != nil {
					return groupWorkStoreError(err)
				}
				if problem != "" {
					return problem, nil
				}
				memberName := app.groupMemberDisplayName(projectID, memberID, cmd.Assignee)
				title := strings.Join(strings.Fields(item.Title), " ")
				prompt = fmt.Sprintf("待确认：将%s #%d「%s」负责人改为「%s」\n请在 10 分钟内回复：确认【0】，取消【1】。", groupWorkNames[cmd.Kind], cmd.Number, title, memberName)
			case "update_fields":
				item, reply, err := app.resolveGroupStatusItem(projectID, actor, &cmd)
				if reply != "" || err != nil {
					return reply, err
				}
				prep, problem, err := app.prepareGroupExistingFieldUpdate(projectID, actor, cmd, item)
				if err != nil {
					return groupWorkStoreError(err)
				}
				if problem != "" {
					return problem, nil
				}
				if prep.menu == nil && conf["submit_mode"] == "auto" {
					reply, err := app.writeGroupWorkFields(projectID, actor, cmd, item, prep)
					if err == nil {
						app.activityChanges.notify()
					}
					return reply, err
				}
				prompt = prep.bindPrompt(&cmd, item.Title)
			default:
				prompt = fmt.Sprintf("待确认：%s\n请在 10 分钟内回复：确认【0】，取消【1】。", text)
			}
		}
		// Identical commands from separate messages have distinct pending records.
		data, err := json.Marshal(struct {
			groupWorkCommand
			Delivery string
		}{cmd, delivery})
		if err != nil {
			return "", err
		}
		ok, existing, err := app.store.ClaimGroupBotRecord(projectID, pending, string(data), time.Now().Add(10*time.Minute))
		if err != nil {
			return "", err
		}
		if !ok {
			return describePendingGroupCommand(existing), nil
		}
		return prompt, nil
	}
	return app.executeGroupWrite(projectID, actor, conf, cmd)
}

func describePendingGroupCommand(stored string) string {
	var record struct {
		groupWorkCommand
	}
	if stored != "" && json.Unmarshal([]byte(stored), &record) == nil && record.Action != "" {
		cmd := record.groupWorkCommand
		kind := groupWorkNames[cmd.Kind]
		switch cmd.Action {
		case "create":
			title := strings.Join(strings.Fields(cmd.Text), " ")
			return fmt.Sprintf("已有待确认的操作：新建%s「%s」。\n请先回复「0」确认、「1」取消或「2」更改字段，再发送新的指令。", kind, title)
		case "status":
			if cmd.Assignee != "" {
				return fmt.Sprintf("已有待确认的操作：将%s #%d 状态改为「%s」，负责人改为「%s」。\n请先回复「0」确认或「1」取消，再发送新的指令。", kind, cmd.Number, cmd.Text, cmd.Assignee)
			}
			return fmt.Sprintf("已有待确认的操作：将%s #%d 状态改为「%s」。\n请先回复「0」确认或「1」取消，再发送新的指令。", kind, cmd.Number, cmd.Text)
		case "comment":
			return fmt.Sprintf("已有待确认的操作：给%s #%d 添加评论。\n请先回复「0」确认或「1」取消，再发送新的指令。", kind, cmd.Number)
		case "assign":
			return fmt.Sprintf("已有待确认的操作：将%s #%d 指派给「%s」。\n请先回复「0」确认或「1」取消，再发送新的指令。", kind, cmd.Number, cmd.Assignee)
		case "update_fields":
			if cmd.MoveMenu != nil {
				return cmd.MoveMenu.prompt(cmd, "已有待选择状态的移动操作。")
			}
			return fmt.Sprintf("已有待确认的操作：修改%s #%d 的字段。\n请先回复「0」确认或「1」取消，再发送新的指令。", kind, cmd.Number)
		}
	}
	return "已有待确认的操作，请先回复「0」确认或「1」取消，再发送新的指令。"
}

func matchGroupCreateList(lists []groupCreateList, id int64, query string) (groupCreateList, string) {
	if id > 0 {
		idx := slices.IndexFunc(lists, func(list groupCreateList) bool { return list.ID == id })
		if idx >= 0 {
			return lists[idx], ""
		}
		return groupCreateList{}, "该清单不可用，请重新选择。"
	}
	q := strings.TrimSpace(strings.TrimSuffix(strings.TrimPrefix(query, "【"), "】"))
	if q == "" {
		return groupCreateList{}, "请指定清单编号或名称。"
	}
	if num, err := strconv.ParseInt(strings.TrimLeft(q, "#＃"), 10, 64); err == nil && num > 0 {
		idx := slices.IndexFunc(lists, func(list groupCreateList) bool { return list.ID == num })
		if idx >= 0 {
			return lists[idx], ""
		}
	}
	norm := func(s string) string {
		s = strings.TrimSpace(strings.ToLower(s))
		s = strings.TrimSpace(strings.TrimSuffix(s, "版本"))
		return s
	}
	qLower := strings.ToLower(q)
	qNorm := norm(q)
	var exact, partial []groupCreateList
	for _, list := range lists {
		if strings.EqualFold(list.Path, q) || strings.EqualFold(list.Name, q) || (qNorm != "" && norm(list.Name) == qNorm) {
			exact = append(exact, list)
			continue
		}
		if strings.Contains(strings.ToLower(list.Path), qLower) || strings.Contains(strings.ToLower(list.Name), qLower) {
			partial = append(partial, list)
		}
	}
	if len(exact) == 1 {
		return exact[0], ""
	}
	if len(exact) > 1 {
		return groupCreateList{}, fmt.Sprintf("找到多个名为「%s」的清单，请使用「选择清单 #编号」精确指定。", q)
	}
	if len(partial) == 1 {
		return partial[0], ""
	}
	if len(partial) > 1 {
		return groupCreateList{}, fmt.Sprintf("找到多个包含「%s」的清单，请使用「选择清单 #编号」精确指定。", q)
	}
	return groupCreateList{}, fmt.Sprintf("未找到名称包含「%s」的可用清单，请重新选择。", q)
}

func (app *App) applyGroupDraftEdits(projectID int64, actor domain.User, cmd *groupWorkCommand, lists []groupCreateList, lines []string) (string, error) {
	draft := cmd.Draft
	var listID int64
	switch {
	case draft != nil && cmd.Kind == "task" && draft.Task != nil && draft.Task.ProjectID == projectID:
		listID = draft.Task.TaskListID
	case draft != nil && cmd.Kind == "bug" && draft.Bug != nil && draft.Bug.ProjectID == projectID:
		listID = draft.Bug.BugListID
	default:
		return "创建草稿不可用，请重新发送新建指令。", nil
	}
	// A status belongs to the destination, regardless of the order of edits.
	edits := groupDraftEditLines(lines)
	changed := map[string]bool{}
	for _, line := range edits {
		key, val, ok := splitGroupFieldEdit(line)
		if !ok || !isGroupListEditKey(key) {
			continue
		}
		if changed["list"] {
			return "所属清单只能选择一个，请只填写一次。", nil
		}
		chosen, problem := matchGroupCreateList(lists, 0, val)
		if problem != "" {
			return problem, nil
		}
		if err := app.syncGroupCreateDraftList(projectID, actor, cmd.Kind, draft, chosen); err != nil {
			return "", err
		}
		cmd.ListID, listID = chosen.ID, chosen.ID
		changed["list"] = true
	}
	var fields []groupEditableField
	for _, line := range edits {
		if line == "" {
			continue
		}
		key, val, ok := splitGroupFieldEdit(line)
		if !ok || val == "" {
			return "请发送「字段名=新值」。如需移除可选字段的值，请填写「清空」。", nil
		}
		if isGroupListEditKey(key) {
			continue
		}
		if fields == nil {
			var err error
			fields, err = app.groupEditableFields(projectID, actor, cmd.Kind, listID)
			if err != nil {
				return "", err
			}
		}
		field, found := findGroupDraftField(fields, cmd.Kind, key)
		if !found {
			return "该字段无法在此草稿中更改。回复 2 查看可更改字段，或发送「选择清单 #编号」更换所属清单。", nil
		}
		if changed[field.key] && (field.key == "priority" || field.key == "severity" || field.key == "status") {
			return "「" + field.label + "」只能选择一个值，请只填写一次。", nil
		}
		changed[field.key] = true
		if field.key == "status" {
			if cmd.ListID == 0 {
				// No list selected yet. Do not bind to the recommended list's group.
				cmd.Status = val
				continue
			}
			cmd.Status = ""
		}
		_, problem, err := app.applyGroupFieldEdit(projectID, actor, cmd.Kind, draft, field, val)
		if err != nil {
			return "", err
		}
		if problem != "" {
			return problem, nil
		}
	}
	if cmd.Status != "" && cmd.ListID > 0 {
		if problem, err := app.resolveDraftStatus(projectID, actor, cmd); problem != "" || err != nil {
			return problem, err
		}
	}
	if cmd.Kind == "task" && cmd.Draft != nil && cmd.Draft.Task != nil {
		cmd.Text = cmd.Draft.Task.Title
	} else if cmd.Kind == "bug" && cmd.Draft != nil && cmd.Draft.Bug != nil {
		cmd.Text = cmd.Draft.Bug.Title
	}
	return "", nil
}

func (app *App) confirmGroupCommand(projectID int64, actor domain.User, conf map[string]string, pending string, input groupWorkCommand) (string, error) {
	stored, err := app.store.ReadGroupBotRecord(projectID, pending)
	if err != nil {
		return "", err
	}
	const noPending = "没有待确认的操作，请重新发送指令。"
	if stored == "" {
		if input.Action == "choose_status" {
			return "当前没有需要选择状态的移动操作，请重新发送修改指令。", nil
		}
		return noPending, nil
	}
	var record struct {
		groupWorkCommand
		Delivery string
	}
	if err := json.Unmarshal([]byte(stored), &record); err != nil {
		return "", err
	}
	cmd := record.groupWorkCommand
	savePending := func(updated groupWorkCommand) (bool, error) {
		data, err := json.Marshal(struct {
			groupWorkCommand
			Delivery string
		}{updated, record.Delivery})
		if err != nil {
			return false, err
		}
		return app.store.ReplaceGroupBotRecord(projectID, pending, stored, string(data), time.Now().Add(10*time.Minute))
	}
	if cmd.Action == "update_fields" && cmd.MoveMenu != nil {
		step, reply, err := app.chooseGroupMoveStatus(projectID, actor, &cmd, input)
		if err != nil {
			return "", err
		}
		switch step {
		case moveRetry:
			return reply, nil
		case moveInvalidated:
			_, err = app.store.ConsumeGroupBotRecord(projectID, pending, stored)
			return reply, err
		}
		if step == moveRefresh || conf["submit_mode"] != "auto" {
			if ok, err := savePending(cmd); err != nil {
				return "", err
			} else if !ok {
				return noPending, nil
			}
			return reply, nil
		}
	} else if cmd.Action == "create" {
		lists, err := app.groupCreateLists(projectID, actor, cmd.Kind)
		if err != nil {
			return groupWorkStoreError(err)
		}
		preferredID := queryInt64(conf[cmd.Kind+"_list_id"])
		if input.Action == "list_page" {
			return app.renderGroupCreatePrompt(projectID, actor, cmd, lists, input.Page, preferredID), nil
		}
		ensureDraft := func() error {
			if cmd.Draft != nil {
				return nil
			}
			draft, err := app.buildGroupCreateDraft(projectID, actor, cmd.Kind, cmd.Text, groupDraftSelectedList(lists, cmd.ListID))
			if err != nil {
				return err
			}
			cmd.Draft = draft
			return nil
		}
		switch input.Action {
		case "edit_fields":
			if len(lists) == 0 {
				return app.renderGroupCreatePrompt(projectID, actor, cmd, lists, 1, preferredID), nil
			}
			if err := ensureDraft(); err != nil {
				return groupWorkStoreError(err)
			}
			return app.groupDraftEditMenu(projectID, actor, cmd.Kind, cmd.ListID, cmd.Draft)
		case "edit_field":
			if len(lists) == 0 {
				return app.renderGroupCreatePrompt(projectID, actor, cmd, lists, 1, preferredID), nil
			}
			if err := ensureDraft(); err != nil {
				return groupWorkStoreError(err)
			}
			editLines := strings.Split(strings.ReplaceAll(input.Text, "\r\n", "\n"), "\n")
			problem, err := app.applyGroupDraftEdits(projectID, actor, &cmd, lists, editLines)
			if err != nil {
				return groupWorkStoreError(err)
			}
			if problem != "" {
				return problem, nil
			}
			ok, err := savePending(cmd)
			if err != nil {
				return "", err
			}
			if !ok {
				return noPending, nil
			}
			return "已更新字段。\n" + app.renderGroupCreatePrompt(projectID, actor, cmd, lists, 1, preferredID), nil
		case "choose_list":
			chosen, problem := matchGroupCreateList(lists, input.Number, input.ListQuery)
			if problem != "" {
				return problem + "\n" + app.renderGroupCreatePrompt(projectID, actor, cmd, lists, 1, preferredID), nil
			}
			switchingList := cmd.ListID != 0 && cmd.ListID != chosen.ID
			cmd.ListID = chosen.ID
			if err := ensureDraft(); err != nil {
				return groupWorkStoreError(err)
			}
			if err := app.syncGroupCreateDraftList(projectID, actor, cmd.Kind, cmd.Draft, chosen); err != nil {
				return groupWorkStoreError(err)
			}
			if cmd.Status != "" {
				if problem, err := app.resolveDraftStatus(projectID, actor, &cmd); err != nil {
					return groupWorkStoreError(err)
				} else if problem != "" {
					return problem + "\n可重新选择清单，或发送「清单=清单名 状态=状态名」。", nil
				}
			}
			if input.Text == "select" || switchingList {
				ok, err := savePending(cmd)
				if err != nil {
					return "", err
				}
				if !ok {
					return noPending, nil
				}
				return "已选择清单。\n" + app.renderGroupCreatePrompt(projectID, actor, cmd, lists, 1, preferredID), nil
			}
		case "confirm":
			if cmd.ListID == 0 || !slices.ContainsFunc(lists, func(list groupCreateList) bool { return list.ID == cmd.ListID }) {
				return app.renderGroupCreatePrompt(projectID, actor, cmd, lists, 1, preferredID), nil
			}
		default:
			return app.renderGroupCreatePrompt(projectID, actor, cmd, lists, 1, preferredID), nil
		}
		if cmd.Draft != nil {
			previous := cmd.Draft.StatusLabel
			if problem, err := app.resolveDraftStatus(projectID, actor, &cmd); err != nil {
				return groupWorkStoreError(err)
			} else if problem != "" {
				return problem, nil
			}
			if previous != "" && previous != cmd.Draft.StatusLabel {
				if ok, err := savePending(cmd); err != nil {
					return "", err
				} else if !ok {
					return noPending, nil
				}
				return "清单状态已改名，请核对后重新确认。\n" + app.renderGroupCreatePrompt(projectID, actor, cmd, lists, 1, preferredID), nil
			}
		}
	} else if input.Action != "confirm" {
		label := "状态更改"
		switch cmd.Action {
		case "comment":
			label = "添加评论"
		case "assign":
			label = "负责人变更"
		case "update_fields":
			label = "字段修改"
		}
		return "当前待确认的是" + label + "，请回复：确认【0】，取消【1】。", nil
	}
	ok, err := app.store.ConsumeGroupBotRecord(projectID, pending, stored)
	if err != nil {
		return "", err
	}
	if !ok {
		return noPending, nil
	}
	return app.executeGroupWrite(projectID, actor, conf, cmd)
}

func (app *App) executeGroupWrite(projectID int64, actor domain.User, conf map[string]string, cmd groupWorkCommand) (string, error) {
	reply, err := app.runGroupWorkCommand(projectID, actor, conf, cmd)
	if err == nil {
		app.activityChanges.notify()
	}
	return reply, err
}

func (app *App) groupSecret(id int64, settings map[string]string, key string) string {
	if settings[key] == "" {
		return ""
	}
	plain, _ := app.tokens.OpenIntegrationSecret(fmt.Sprintf("%d/%s", id, key), settings[key])
	return plain
}

func (app *App) groupGatewayMessage(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	id, err := strconv.ParseInt(r.PathValue("project"), 10, 64)
	if err != nil || id <= 0 {
		writeError(w, 404, "未找到接入配置")
		return
	}
	settings, err := app.store.ProjectAPISettings(id)
	if err != nil {
		writeError(w, 503, "暂时无法读取接入配置")
		return
	}
	token := app.groupSecret(id, settings, "gateway_callback_token")
	provided, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	if settings["intake_channel"] != "wechat_gateway" || token == "" || !ok || subtle.ConstantTimeCompare([]byte(token), []byte(provided)) != 1 {
		writeError(w, 401, "回调身份验证失败")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 32<<10)
	var msg groupMessage
	if decodeJSON(r, &msg) != nil || msg.MessageID == "" || msg.BotID == "" || msg.RoomID == "" || msg.SenderID == "" || len(msg.MessageID) > 256 {
		writeError(w, 400, "缺少有效的群消息标识")
		return
	}
	msg.Channel = "wechat_gateway"
	reply, err := app.processGroupMessage(id, settings, msg)
	if err != nil {
		writeError(w, 503, "暂时无法处理指令，请查询结果后再试")
		return
	}
	writeJSON(w, 200, map[string]string{"reply": reply})
}
