package app

import (
	"errors"
	"regexp"
	"strconv"
	"strings"
	"unicode"
)

const groupQueryKinds = `(任务|缺陷)(?:\s*(?:以及|和|与|及|或|、|/)\s*(任务|缺陷))?`

var (
	groupQueryKindFirst = regexp.MustCompile("^" + groupQueryKinds)
	groupQueryKindLast  = regexp.MustCompile(`(?:的\s*)?` + groupQueryKinds + "$")
	groupQueryPage      = regexp.MustCompile(`第\s*([+-]?[0-9]+)\s*页$`)
	groupQueryField     = regexp.MustCompile(`(?:^|[\s，,；;]+)(创建者|创建人|负责人|状态)\s*(?:[为是]\s*[:：]?|[:：=])\s*`)
	groupQueryStatusSep = regexp.MustCompile(`\s*(?:、|，|,|/|或者|或)\s*`)
)

// An object can lead a query ("任务 登录"), or follow its conditions ("进行中的任务").
func takeGroupQueryKind(text string, cmd *groupWorkCommand) string {
	for _, pattern := range []*regexp.Regexp{groupQueryKindFirst, groupQueryKindLast} {
		match := pattern.FindStringSubmatchIndex(text)
		if match == nil {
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

func takeGroupQueryValue(text string) (value, rest string, err error) {
	for _, pair := range [][2]string{{"【", "】"}, {"[", "]"}} {
		if inner, ok := strings.CutPrefix(text, pair[0]); ok {
			value, rest, ok = strings.Cut(inner, pair[1])
			if !ok {
				return "", "", errors.New("查询条件的括号未闭合。")
			}
			return strings.TrimSpace(value), strings.TrimSpace(rest), nil
		}
	}
	if pos := strings.IndexFunc(text, func(r rune) bool { return unicode.IsSpace(r) || strings.ContainsRune("，,；;", r) }); pos >= 0 {
		return text[:pos], strings.TrimSpace(text[pos:]), nil
	}
	return text, "", nil
}

func groupNaturalStatusList(text string) bool {
	for _, s := range strings.Split(text, "、") {
		if groupStandardStatus[s] == "" {
			return false
		}
	}
	return true
}

func parseGroupQuery(text string) (groupWorkCommand, error) {
	text = strings.TrimSpace(text)
	cmd := groupWorkCommand{Action: "query"}
	if page := groupQueryPage.FindStringSubmatchIndex(text); page != nil {
		n, err := strconv.Atoi(text[page[2]:page[3]])
		if err != nil || n <= 0 {
			return groupWorkCommand{}, errors.New("页码须为正整数，例如「第2页」。")
		}
		cmd.Page = n
		text = strings.TrimSpace(text[:page[0]])
	}
	all := strings.HasPrefix(text, "所有") || strings.HasPrefix(text, "全部")
	if all {
		text = strings.TrimSpace(strings.TrimPrefix(strings.TrimPrefix(text, "所有"), "全部"))
	}
	text = takeGroupQueryKind(text, &cmd)
	var terms []string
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
		if value == "" || groupQueryField.MatchString(value) {
			return groupWorkCommand{}, errors.New("请填写" + key + "，例如「" + key + "为【内容】」。")
		}
		dest := &cmd.Creator
		switch key {
		case "负责人":
			dest = &cmd.Assignee
		case "状态":
			dest = &cmd.Status
			value = groupQueryStatusSep.ReplaceAllString(value, "、")
		}
		if *dest != "" {
			return groupWorkCommand{}, errors.New("同一个查询条件只能填写一次。")
		}
		*dest = value
		text = rest
	}
	if text = strings.TrimSpace(text); text != "" {
		terms = append(terms, text)
	}
	text = strings.Join(terms, " ")
	hasField := cmd.Creator != "" || cmd.Assignee != "" || cmd.Status != ""
	if cmd.Kind == "" {
		text = takeGroupQueryKind(text, &cmd)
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
	}
	return cmd, nil
}
