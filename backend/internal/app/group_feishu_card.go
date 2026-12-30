package app

import (
	"encoding/json"
	"fmt"
	"regexp"
	"strings"
	"unicode/utf8"
)

type feishuCard struct {
	Config   feishuCardConfig  `json:"config"`
	Header   *feishuCardHeader `json:"header,omitempty"`
	Elements []feishuCardElem  `json:"elements"`
}

type feishuCardConfig struct {
	WideScreenMode bool `json:"wide_screen_mode"`
	EnableForward  bool `json:"enable_forward"`
}

type feishuCardHeader struct {
	Template string         `json:"template"`
	Title    feishuCardText `json:"title"`
}

type feishuCardText struct {
	Tag     string `json:"tag"`
	Content string `json:"content"`
}

type feishuCardElem struct {
	Tag             string             `json:"tag"`
	Content         string             `json:"content,omitempty"`
	Elements        []feishuCardText   `json:"elements,omitempty"`
	Expanded        bool               `json:"expanded,omitempty"`
	Header          *feishuPanelHeader `json:"header,omitempty"`
	Padding         string             `json:"padding,omitempty"`
	VerticalSpacing string             `json:"vertical_spacing,omitempty"`
}

type feishuPanelHeader struct {
	Title           feishuCardText    `json:"title"`
	BackgroundColor string            `json:"background_color"`
	Padding         string            `json:"padding"`
	Icon            map[string]string `json:"icon"`
	IconPosition    string            `json:"icon_position"`
}

const maxFeishuCardBytes = 24 * 1024

func buildFeishuReplyCard(reply string, conf map[string]string) (string, error) {
	reply = strings.TrimSpace(strings.ReplaceAll(reply, "\r\n", "\n"))
	if reply == "" {
		return "", nil
	}
	if reply == feishuGroupHelp {
		return marshalFeishuCard(groupHelpTitle, "indigo", feishuHelpElements(conf))
	}
	title, template, consumeFirst := classifyFeishuReply(reply)
	lines := strings.Split(reply, "\n")
	if consumeFirst && len(lines) > 1 {
		lines = lines[1:]
	} else if consumeFirst && len(lines) == 1 {
		// Keep single-line confirmation/error text inside body as well when header is generic.
		if title == "操作提示" || title == "操作已取消" || title == "查询结果" {
			// keep line
		} else {
			lines = nil
		}
	}

	var bodyLines, footerLines []string
	for _, raw := range lines {
		trimmed := strings.TrimSpace(raw)
		if isFeishuFooterLine(trimmed) {
			footerLines = append(footerLines, trimmed)
			continue
		}
		bodyLines = append(bodyLines, raw)
	}

	// Trim leading/trailing blank lines from body.
	for len(bodyLines) > 0 && strings.TrimSpace(bodyLines[0]) == "" {
		bodyLines = bodyLines[1:]
	}
	for len(bodyLines) > 0 && strings.TrimSpace(bodyLines[len(bodyLines)-1]) == "" {
		bodyLines = bodyLines[:len(bodyLines)-1]
	}

	var elements []feishuCardElem
	if len(bodyLines) > 0 {
		sections := splitFeishuSections(bodyLines)
		for idx, section := range sections {
			if idx > 0 {
				elements = append(elements, feishuCardElem{Tag: "hr"})
			}
			formatted := formatFeishuMarkdownLines(section)
			if formatted != "" {
				elements = append(elements, feishuCardElem{
					Tag:     "markdown",
					Content: formatted,
				})
			}
		}
	}

	if len(elements) == 0 {
		elements = append(elements, feishuCardElem{
			Tag:     "markdown",
			Content: escapeFeishuTags(reply),
		})
	}

	if len(footerLines) > 0 {
		elements = append(elements, feishuCardElem{Tag: "hr"})
		noteElems := make([]feishuCardText, 0, len(footerLines))
		for _, line := range footerLines {
			noteElems = append(noteElems, feishuCardText{
				Tag:     "plain_text",
				Content: line,
			})
		}
		elements = append(elements, feishuCardElem{
			Tag:      "note",
			Elements: noteElems,
		})
	}

	return marshalFeishuCard(title, template, elements)
}

func marshalFeishuCard(title, template string, elements []feishuCardElem) (string, error) {
	card := feishuCard{
		Config: feishuCardConfig{
			WideScreenMode: true,
			EnableForward:  true,
		},
		Header: &feishuCardHeader{
			Template: template,
			Title: feishuCardText{
				Tag:     "plain_text",
				Content: truncateFeishuTitle(title, 56),
			},
		},
		Elements: elements,
	}

	data, err := json.Marshal(card)
	if err != nil {
		return "", err
	}
	if len(data) > maxFeishuCardBytes {
		// Fall back cleanly to plain text for very large payloads.
		return "", errFeishuCardTooLarge
	}
	return string(data), nil
}

func feishuHelpElements(conf map[string]string) []feishuCardElem {
	// Never echo a configured wake word into a forwardable card.
	example := "@机器人 我的待办"
	if conf["wake_mode"] == "keyword" {
		example = "本群唤醒词 我的待办"
	}
	policy := "待确认时，10 分钟内回复 **0** 确认或 **1** 取消。"
	if conf["submit_mode"] == "auto" {
		policy = "本群修改和评论立即生效，新建仍需确认。"
	}
	elements := []feishuCardElem{
		{Tag: "markdown", Content: "<text_tag color='indigo'>发送示例</text_tag>　**" + example + "**\n" + policy},
	}
	for i, section := range feishuHelpSections {
		panel := feishuCardElem{
			Tag:      "collapsible_panel",
			Expanded: i == 0,
			Header: &feishuPanelHeader{
				Title: feishuCardText{
					Tag:     "markdown",
					Content: fmt.Sprintf("<text_tag color='indigo'>%02d</text_tag>　**%s**", i+1, section.title),
				},
				BackgroundColor: "grey-50",
				Padding:         "10px 12px 10px 12px",
				Icon:            map[string]string{"tag": "standard_icon", "token": "down-small-ccm_outlined", "size": "16px 16px", "color": "grey"},
				IconPosition:    "right",
			},
			Padding:         "8px 12px 8px 12px",
			VerticalSpacing: "8px",
		}
		for _, ex := range section.examples {
			line := "<font color='grey'>" + ex.label + "</font>　**" + ex.command + "**"
			if strings.Contains(ex.command, "\n") {
				line = ex.label + "\n```\n" + ex.command + "\n```"
			}
			panel.Elements = append(panel.Elements, feishuCardText{Tag: "markdown", Content: line})
		}
		panel.Elements = append(panel.Elements, feishuCardText{Tag: "markdown", Content: "<font color='grey'>" + section.note + "</font>"})
		elements = append(elements, panel)
	}
	return append(elements, feishuCardElem{Tag: "note", Elements: []feishuCardText{
		{Tag: "plain_text", Content: "回复时也请唤醒机器人。请替换示例中的编号、姓名和清单名。"},
	}})
}

type feishuCardError string

func (e feishuCardError) Error() string { return string(e) }

const errFeishuCardTooLarge = feishuCardError("feishu card payload too large")

func classifyFeishuReply(reply string) (title, template string, consumeFirst bool) {
	first, _, _ := strings.Cut(reply, "\n")
	first = strings.TrimSpace(first)
	switch {
	case strings.HasPrefix(first, "已创建任务"), strings.HasPrefix(first, "已创建缺陷"),
		strings.HasPrefix(first, "已修改任务"), strings.HasPrefix(first, "已修改缺陷"),
		strings.HasPrefix(first, "已添加"), strings.HasPrefix(first, "已完成附件上传"),
		strings.Contains(first, "当前状态为「"),
		strings.HasPrefix(first, "已指派"), strings.HasPrefix(first, "已更新负责人"):
		return first, "green", true
	case strings.HasPrefix(first, "已更新字段"):
		return "草稿已更新 · 待确认", "blue", true
	case strings.HasPrefix(first, "已选择清单"):
		return "清单已选定 · 待确认", "blue", true
	case strings.HasPrefix(first, "待确认："), strings.HasPrefix(first, "等待上传附件："), strings.HasPrefix(first, "选择状态 · "):
		return first, "turquoise", true
	case strings.HasPrefix(first, "可更改的"):
		return first, "indigo", true
	case strings.HasPrefix(first, "Q-FORGE 群机器人"), strings.HasPrefix(first, "查询所有任务 / 查询所有缺陷"):
		return groupHelpTitle, "indigo", strings.HasPrefix(first, "Q-FORGE 群机器人")
	case strings.HasPrefix(first, "项目概览"):
		return first, "blue", true
	case strings.HasPrefix(first, "我的待办"), strings.HasPrefix(first, "我的任务"), strings.HasPrefix(first, "我的缺陷"):
		return first, "blue", true
	case strings.HasPrefix(first, "已取消"):
		return "操作已取消", "grey", false
	case strings.HasPrefix(first, "已有待确认"), strings.HasPrefix(first, "没有找到"),
		strings.HasPrefix(first, "没有待确认"), strings.HasPrefix(first, "未识别"),
		strings.HasPrefix(first, "指令过长"), strings.HasPrefix(first, "绑定成员"),
		strings.HasPrefix(first, "操作未执行"), strings.HasPrefix(first, "请"),
		strings.HasPrefix(first, "当前项目未启用"), strings.HasPrefix(first, "当前待确认"),
		strings.HasPrefix(first, "该清单"), strings.HasPrefix(first, "该字段"),
		strings.HasPrefix(first, "任务和缺陷都有编号"), strings.HasPrefix(first, "标题需要"),
		strings.HasPrefix(first, "日期请使用"), strings.HasPrefix(first, "截止时间不能"),
		strings.HasPrefix(first, "新建任务「"), strings.HasPrefix(first, "新建缺陷「"):
		return "操作提示", "orange", false
	case strings.HasPrefix(first, "任务 #"), strings.HasPrefix(first, "缺陷 #"), strings.HasPrefix(first, "#"):
		if !strings.Contains(reply, "\n\n") {
			return first, "blue", true
		}
		return "查询结果", "blue", false
	default:
		return "Q-FORGE 通知", "blue", false
	}
}

func isFeishuFooterLine(line string) bool {
	if line == "" {
		return false
	}
	prefixes := []string{
		"请在 10 分钟内回复",
		"查看下一页请回复",
		"共 ",
		"发送「字段名=新值」",
		"更换清单请发送",
		"翻页时在同一条查询末尾",
		"提示：",
		"快捷回复：",
		"需要确认时，",
	}
	for _, prefix := range prefixes {
		if strings.HasPrefix(line, prefix) {
			return true
		}
	}
	return false
}

func splitFeishuSections(lines []string) [][]string {
	var sections [][]string
	var cur []string
	for _, line := range lines {
		if strings.TrimSpace(line) == "" {
			if len(cur) > 0 {
				sections = append(sections, cur)
				cur = nil
			}
			continue
		}
		cur = append(cur, line)
	}
	if len(cur) > 0 {
		sections = append(sections, cur)
	}
	return sections
}

// Only wrap generated ISO dates, after escaping all user-supplied content.
var feishuOverdueDate = regexp.MustCompile(`([0-9]{4}-[0-9]{2}-[0-9]{2})` + groupOverdueMark + `$`)

func formatFeishuMarkdownLines(lines []string) string {
	out := make([]string, 0, len(lines))
	for _, raw := range lines {
		line := strings.TrimSpace(raw)
		if line == "" {
			continue
		}
		formatted := formatFeishuMarkdownLine(line)
		if strings.Contains(formatted, groupOverdueMark) {
			formatted = groupPlainReply(feishuOverdueDate.ReplaceAllString(formatted, "<font color='red'>$1</font>"))
		}
		out = append(out, formatted)
	}
	return strings.Join(out, "\n")
}

func formatFeishuMarkdownLine(line string) string {
	// Section headings in help / overview / multi-item blocks: 【...】
	if strings.HasPrefix(line, "【") && strings.HasSuffix(line, "】") && utf8.RuneCountInString(line) <= 24 {
		return "**" + escapeFeishuTags(line) + "**"
	}
	// List choices or compact numbered items starting with "#123 "
	if strings.HasPrefix(line, "#") {
		if id, rest, ok := strings.Cut(line, " "); ok && len(id) > 1 {
			return "**" + escapeFeishuTags(id) + "** " + escapeFeishuTags(rest)
		}
	}
	// Record header inside multi-item query: "任务 #100000 标题" / "缺陷 #100004 标题"
	if strings.HasPrefix(line, "任务 #") || strings.HasPrefix(line, "缺陷 #") {
		if !strings.Contains(line, "：") {
			return "**" + escapeFeishuTags(line) + "**"
		}
	}
	// Key：Value formatting
	if key, val, ok := strings.Cut(line, "："); ok {
		keyTrim := strings.TrimSpace(key)
		valTrim := strings.TrimSpace(val)
		if keyTrim != "" && utf8.RuneCountInString(keyTrim) <= 10 && !strings.ContainsAny(keyTrim, " \t/#") {
			if (strings.HasPrefix(valTrim, "http://") || strings.HasPrefix(valTrim, "https://")) && !strings.ContainsAny(valTrim, " \t") {
				return "**" + escapeFeishuTags(keyTrim) + "**：[点击查看详情](" + valTrim + ")"
			}
			if valTrim == "未填写" {
				return "**" + escapeFeishuTags(keyTrim) + "**：<font color='grey'>未填写</font>"
			}
			return "**" + escapeFeishuTags(keyTrim) + "**：" + escapeFeishuTags(valTrim)
		}
	}
	return escapeFeishuTags(line)
}

func escapeFeishuTags(s string) string {
	s = strings.ReplaceAll(s, "<", "&lt;")
	s = strings.ReplaceAll(s, ">", "&gt;")
	return s
}

func truncateFeishuTitle(s string, maxRunes int) string {
	if utf8.RuneCountInString(s) <= maxRunes {
		return s
	}
	runes := []rune(s)
	return string(runes[:maxRunes-1]) + "…"
}
