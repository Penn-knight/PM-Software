package app

import (
	"errors"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

const groupQueryKinds = `(任务|缺陷)(?:\s*(?:以及|和|与|及|或者|或|、|/)\s*(任务|缺陷))?`

var (
	groupQueryKindFirst = regexp.MustCompile("^" + groupQueryKinds)
	groupQueryKindLast  = regexp.MustCompile(`(?:的\s*)?` + groupQueryKinds + "$")
	groupQueryPage      = regexp.MustCompile(`第\s*([+-]?[0-9]+)\s*页$`)
	groupQueryField     = regexp.MustCompile(`(?:^|[\s，,；;、]+)(编号|(?i:id)|标题|名称|任务名称|缺陷名称|关键词|关键字|类型|任务类型|缺陷类型|清单|所属清单|任务清单|缺陷清单|` +
		`创建者|创建人|负责人|状态|当前状态|优先级别?|严重程度|严重级别|严重性|是否必现|发现版本|开始日期|开始时间|截止日期|截止时间)\s*(?:[为是]\s*[:：]?|[:：=＝])\s*`)
	groupQueryFieldStart = regexp.MustCompile("^" + groupQueryField.String())
	groupQueryStatusList = regexp.MustCompile(`\s*[、，,]\s*`)
	groupQueryStatusSep  = regexp.MustCompile(`\s*(?:、|，|,|/|或者|或)\s*`)
)

// An object can lead a query ("任务 登录"), or follow its conditions ("进行中的任务").
func takeGroupQueryKind(text string, cmd *groupWorkCommand) string {
	for _, pattern := range []*regexp.Regexp{groupQueryKindFirst, groupQueryKindLast} {
		match := pattern.FindStringSubmatchIndex(text)
		if match == nil {
			continue
		}
		// A bare suffix can be part of a field value, e.g. 标题=登录任务.
		prefix := text[:match[0]]
		if pattern == groupQueryKindLast && match[0] == match[2] && groupQueryField.MatchString(prefix) &&
			strings.TrimRight(prefix, " \t\r\n】]") == prefix {
			continue
		}
		label := text[match[2]:match[3]]
		cmd.Kind = groupCommandKind(label)
		if match[4] >= 0 && text[match[4]:match[5]] != label {
			cmd.Kind = "both"
		}
		return strings.TrimSpace(text[:match[0]] + text[match[1]:])
	}
	return text
}

func takeGroupQueryAtom(text string) (value, rest string, err error) {
	for _, pair := range [][2]string{{"【", "】"}, {"[", "]"}} {
		if inner, ok := strings.CutPrefix(text, pair[0]); ok {
			value, rest, ok = strings.Cut(inner, pair[1])
			if !ok {
				return "", "", errors.New("查询条件的括号未闭合。")
			}
			return strings.TrimSpace(value), strings.TrimSpace(rest), nil
		}
	}
	if pos := strings.IndexFunc(text, func(r rune) bool { return unicode.IsSpace(r) || strings.ContainsRune("、，,；;", r) }); pos >= 0 {
		return text[:pos], strings.TrimSpace(text[pos:]), nil
	}
	return text, "", nil
}

// A separator can precede either another value or the next field, as in
// 负责人=张三、李四、优先级=高. Brackets can enclose a single name or a list.
func takeGroupQueryValue(text string) (string, string, error) {
	if groupQueryFieldStart.MatchString(text) {
		return "", text, nil
	}
	var values []string
	for {
		value, rest, err := takeGroupQueryAtom(text)
		if err != nil {
			return "", "", err
		}
		for part := range strings.SplitSeq(value, "、") {
			part = strings.TrimSpace(part)
			if part == "" {
				return "", "", nil
			}
			values = append(values, part)
		}
		sep, size := utf8.DecodeRuneInString(rest)
		if !strings.ContainsRune("、，,", sep) || groupQueryFieldStart.MatchString(rest) {
			return strings.Join(values, "、"), rest, nil
		}
		text = strings.TrimSpace(rest[size:])
	}
}

func groupNaturalStatusList(text string) bool {
	for _, s := range strings.Split(text, "、") {
		switch s {
		case "待开始", "进行中", "已解决", "延期中", "已关闭":
		default:
			return false
		}
	}
	return true
}

// Keep "/" and "或" in custom labels such as "UI/UE联调". They only
// separate statuses in the legacy shorthand for standard names.
func groupQueryStatusValues(value string) string {
	if !strings.ContainsAny(value, "，,/或") {
		return value
	}
	values := groupQueryStatusList.Split(value, -1)
	for i, label := range values {
		states := groupQueryStatusSep.ReplaceAllString(label, "、")
		if groupNaturalStatusList(states) {
			values[i] = states
		}
	}
	return strings.Join(values, "、")
}

func parseGroupQuery(text string) (groupWorkCommand, error) {
	text = strings.ReplaceAll(strings.TrimSpace(text), "　", " ")
	cmd := groupWorkCommand{Action: "query"}
	if page := groupQueryPage.FindStringSubmatchIndex(text); page != nil {
		n, err := strconv.Atoi(text[page[2]:page[3]])
		if err != nil || n <= 0 {
			return groupWorkCommand{}, errors.New("页码须为正整数，例如「第2页」。")
		}
		cmd.Page = n
		text = strings.TrimRight(strings.TrimSpace(text[:page[0]]), "，,；;、")
	}
	all := strings.HasPrefix(text, "所有") || strings.HasPrefix(text, "全部")
	if all {
		text = strings.TrimSpace(strings.TrimPrefix(strings.TrimPrefix(text, "所有"), "全部"))
	}
	kindFirst := groupQueryKindFirst.MatchString(text)
	text = takeGroupQueryKind(text, &cmd)
	var terms []string
	var number string
	hasField := false
	for {
		match := groupQueryField.FindStringSubmatchIndex(text)
		if match == nil {
			break
		}
		if prefix := strings.TrimSpace(text[:match[0]]); prefix != "" {
			terms = append(terms, prefix)
		}
		key := text[match[2]:match[3]]
		value, rest, err := takeGroupQueryValue(text[match[1]:])
		if err != nil {
			return groupWorkCommand{}, err
		}
		if value == "" {
			return groupWorkCommand{}, errors.New("请填写" + key + "，例如「" + key + "为【内容】」。")
		}
		hasField = true
		var dest *string
		switch strings.ToLower(key) {
		case "编号", "id":
			dest = &number
		case "标题", "名称", "任务名称", "缺陷名称", "关键词", "关键字":
			dest = &cmd.Title
		case "清单", "所属清单", "任务清单", "缺陷清单":
			dest = &cmd.ListQuery
		case "类型", "任务类型", "缺陷类型":
			dest = &cmd.WorkType
		case "创建者", "创建人":
			dest = &cmd.Creator
		case "负责人":
			dest = &cmd.Assignee
		case "优先级", "优先级别":
			dest = &cmd.Priority
		case "严重程度", "严重级别", "严重性":
			dest = &cmd.Severity
		case "是否必现":
			dest = &cmd.Reproducible
		case "发现版本":
			dest = &cmd.FoundVersion
		case "开始日期", "开始时间", "截止日期", "截止时间":
			for date := range strings.SplitSeq(value, "、") {
				if _, err := time.Parse(time.DateOnly, date); err != nil {
					return groupWorkCommand{}, errors.New(key + "请使用 YYYY-MM-DD 格式。")
				}
			}
			dest = &cmd.DueDate
			if strings.HasPrefix(key, "开始") {
				dest = &cmd.StartDate
			}
		case "状态", "当前状态":
			dest = &cmd.Status
			value = groupQueryStatusValues(value)
		default:
			return groupWorkCommand{}, errors.New("无法识别查询条件「" + key + "」。")
		}
		if *dest != "" {
			return groupWorkCommand{}, errors.New("同一字段只填写一次，多个值用顿号分隔，例如「优先级=紧急、高」。")
		}
		*dest = value
		text = strings.TrimLeft(rest, " \t\r\n，,；;、")
	}
	if text = strings.TrimSpace(text); text != "" {
		terms = append(terms, text)
	}
	text = strings.Join(terms, " ")
	if cmd.Kind == "" {
		text = takeGroupQueryKind(text, &cmd)
	}
	if cmd.Severity != "" || cmd.Reproducible != "" || cmd.FoundVersion != "" {
		if cmd.Kind == "task" {
			return groupWorkCommand{}, errors.New("严重程度、是否必现和发现版本仅适用于缺陷，请使用「查询缺陷」。")
		}
		cmd.Kind = "bug"
	}
	if hasField {
		text = strings.TrimSpace(strings.TrimPrefix(text, "的"))
	}
	states := groupQueryStatusSep.ReplaceAllString(text, "、")
	if groupNaturalStatusList(states) {
		if cmd.Status != "" {
			return groupWorkCommand{}, errors.New("同一个查询条件只能填写一次。")
		}
		cmd.Status, text = states, ""
	}
	if cmd.Kind == "" {
		if !hasField && cmd.Status == "" && !(all && text == "") {
			return groupWorkCommand{}, errors.New("请指定任务、缺陷或查询条件，例如「查询所有任务」。")
		}
		cmd.Kind = "both"
	}
	num := strings.TrimLeft(text, "#＃")
	if n, err := strconv.ParseInt(num, 10, 64); err == nil && n > 0 {
		cmd.Number = n
	} else if num != text {
		return groupWorkCommand{}, errors.New("请在 # 后填写有效的工作项编号")
	} else {
		cmd.Text = text
		cmd.statusPhrase = !kindFirst && text != "" && cmd.Status == ""
	}
	if number != "" {
		if cmd.Number != 0 {
			return groupWorkCommand{}, errors.New("请把多个编号写在同一字段中，例如「编号=100004、100005」。")
		}
		numbers := strings.Split(number, "、")
		for i, raw := range numbers {
			n, err := strconv.ParseInt(strings.TrimLeft(raw, "#＃"), 10, 64)
			if err != nil || n <= 0 {
				return groupWorkCommand{}, errors.New("请填写有效的工作项编号，例如「编号=100004、100005」。")
			}
			if len(numbers) == 1 {
				cmd.Number = n
			}
			numbers[i] = strconv.FormatInt(n, 10)
		}
		if len(numbers) > 1 {
			cmd.Numbers = strings.Join(numbers, "、")
		}
	}
	return cmd, nil
}
