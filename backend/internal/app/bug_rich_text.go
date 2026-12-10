package app

import (
	"html"
	"strings"
	"unicode"
)

const bugRichTextRootAttribute = "data-pm-rich-text"
const bugRichTextMaximumDepth = 256

var bugRichTextDangerousTags = map[string]struct{}{
	"script":   {},
	"style":    {},
	"iframe":   {},
	"math":     {},
	"object":   {},
	"embed":    {},
	"svg":      {},
	"template": {},
}

var bugRichTextBlockTags = map[string]struct{}{
	"p":          {},
	"h1":         {},
	"h2":         {},
	"h3":         {},
	"li":         {},
	"blockquote": {},
	"ol":         {},
	"ul":         {},
}

type bugRichTextTag struct {
	name        string
	closing     bool
	selfClosing bool
	raw         string
}

func bugRichTextPlainText(value string) string {
	trimmed := strings.TrimSpace(value)
	if trimmed == "" {
		return ""
	}
	firstEnd, managed := validateBugRichTextRoot(trimmed)
	if !managed {
		return trimmed
	}

	var plain strings.Builder
	dangerous := make([]string, 0, 2)
	divDepth := 1
	for index := firstEnd + 1; index < len(trimmed); {
		if trimmed[index] != '<' {
			next := strings.IndexByte(trimmed[index:], '<')
			if next < 0 {
				next = len(trimmed) - index
			}
			if len(dangerous) == 0 {
				plain.WriteString(html.UnescapeString(trimmed[index : index+next]))
			}
			index += next
			continue
		}
		if strings.HasPrefix(trimmed[index:], "<!--") {
			commentEnd := strings.Index(trimmed[index+4:], "-->")
			if commentEnd < 0 {
				break
			}
			index += 4 + commentEnd + 3
			continue
		}
		tagStart := index
		tagEnd := bugRichTextTagEnd(trimmed, index)
		if tagEnd < 0 {
			if len(dangerous) == 0 {
				plain.WriteString(html.UnescapeString(trimmed[index:]))
			}
			break
		}
		tag, valid := parseBugRichTextTag(trimmed[index+1 : tagEnd])
		index = tagEnd + 1
		if !valid {
			if len(dangerous) == 0 {
				plain.WriteString(html.UnescapeString(trimmed[tagStart:index]))
			}
			continue
		}

		if len(dangerous) > 0 {
			if tag.closing && tag.name == dangerous[len(dangerous)-1] {
				dangerous = dangerous[:len(dangerous)-1]
			} else if !tag.closing {
				if _, blocksContent := bugRichTextDangerousTags[tag.name]; blocksContent {
					dangerous = append(dangerous, tag.name)
				}
			}
			continue
		}
		if _, blocksContent := bugRichTextDangerousTags[tag.name]; blocksContent && !tag.closing {
			dangerous = append(dangerous, tag.name)
			continue
		}
		if tag.name == "div" {
			if tag.closing {
				divDepth--
				if divDepth == 0 {
					break
				}
			} else if !tag.selfClosing {
				divDepth++
			}
			plain.WriteByte('\n')
			continue
		}
		if tag.name == "br" && !tag.closing {
			plain.WriteByte('\n')
			continue
		}
		if _, block := bugRichTextBlockTags[tag.name]; block {
			plain.WriteByte('\n')
		}
	}
	return normalizeBugRichTextPlainText(plain.String())
}

func validateBugRichTextRoot(value string) (int, bool) {
	firstEnd := bugRichTextTagEnd(value, 0)
	if firstEnd < 0 {
		return -1, false
	}
	root, ok := parseBugRichTextTag(value[1:firstEnd])
	rootMarkers := bugRichTextTagAttributeValues(root.raw, bugRichTextRootAttribute)
	if !ok || root.closing || root.selfClosing || root.name != "div" || len(rootMarkers) != 1 || rootMarkers[0] != "1" {
		return -1, false
	}
	markerCount := 1
	stack := []string{"div"}
	for index := firstEnd + 1; index < len(value); {
		if value[index] != '<' {
			index++
			continue
		}
		if strings.HasPrefix(value[index:], "<!--") {
			commentEnd := strings.Index(value[index+4:], "-->")
			if commentEnd < 0 {
				return -1, false
			}
			index += 4 + commentEnd + 3
			continue
		}
		tagEnd := bugRichTextTagEnd(value, index)
		if tagEnd < 0 {
			return -1, false
		}
		tag, valid := parseBugRichTextTag(value[index+1 : tagEnd])
		index = tagEnd + 1
		if !valid {
			continue
		}
		markerCount += len(bugRichTextTagAttributeValues(tag.raw, bugRichTextRootAttribute))
		if markerCount != 1 {
			return -1, false
		}
		if tag.closing {
			if len(stack) == 0 || stack[len(stack)-1] != tag.name {
				return -1, false
			}
			stack = stack[:len(stack)-1]
			if len(stack) == 0 {
				return firstEnd, strings.TrimSpace(value[index:]) == ""
			}
			continue
		}
		_, dangerous := bugRichTextDangerousTags[tag.name]
		if tag.selfClosing && !dangerous || tag.name == "br" {
			continue
		}
		stack = append(stack, tag.name)
		if len(stack) > bugRichTextMaximumDepth {
			return -1, false
		}
	}
	return -1, false
}

func bugRichTextTagEnd(value string, start int) int {
	if start < 0 || start >= len(value) || value[start] != '<' {
		return -1
	}
	var quote byte
	for index := start + 1; index < len(value); index++ {
		character := value[index]
		if quote != 0 {
			if character == quote {
				quote = 0
			}
			continue
		}
		if character == '\'' || character == '"' {
			quote = character
			continue
		}
		if character == '>' {
			return index
		}
	}
	return -1
}

func parseBugRichTextTag(raw string) (bugRichTextTag, bool) {
	if raw == "" || unicode.IsSpace(rune(raw[0])) {
		return bugRichTextTag{}, false
	}
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || strings.HasPrefix(trimmed, "!") || strings.HasPrefix(trimmed, "?") {
		return bugRichTextTag{}, false
	}
	tag := bugRichTextTag{raw: trimmed}
	if strings.HasPrefix(trimmed, "/") {
		tag.closing = true
		trimmed = strings.TrimSpace(trimmed[1:])
	}
	if strings.HasSuffix(trimmed, "/") {
		tag.selfClosing = true
		trimmed = strings.TrimSpace(strings.TrimSuffix(trimmed, "/"))
	}
	end := 0
	for end < len(trimmed) && ((trimmed[end] >= 'a' && trimmed[end] <= 'z') || (trimmed[end] >= 'A' && trimmed[end] <= 'Z') || (trimmed[end] >= '0' && trimmed[end] <= '9')) {
		end++
	}
	if end == 0 {
		return bugRichTextTag{}, false
	}
	tag.name = strings.ToLower(trimmed[:end])
	return tag, true
}

func bugRichTextTagAttributeValues(raw, wantedName string) []string {
	index := 0
	values := make([]string, 0, 1)
	for index < len(raw) && !unicode.IsSpace(rune(raw[index])) {
		index++
	}
	for index < len(raw) {
		for index < len(raw) && unicode.IsSpace(rune(raw[index])) {
			index++
		}
		nameStart := index
		for index < len(raw) && (raw[index] == '-' || raw[index] == '_' || raw[index] == ':' || (raw[index] >= 'a' && raw[index] <= 'z') || (raw[index] >= 'A' && raw[index] <= 'Z') || (raw[index] >= '0' && raw[index] <= '9')) {
			index++
		}
		if nameStart == index {
			index++
			continue
		}
		name := strings.ToLower(raw[nameStart:index])
		for index < len(raw) && unicode.IsSpace(rune(raw[index])) {
			index++
		}
		if index >= len(raw) || raw[index] != '=' {
			if name == wantedName {
				values = append(values, "")
			}
			continue
		}
		index++
		for index < len(raw) && unicode.IsSpace(rune(raw[index])) {
			index++
		}
		if index >= len(raw) {
			if name == wantedName {
				values = append(values, "")
			}
			return values
		}
		var attributeValue string
		if raw[index] == '\'' || raw[index] == '"' {
			quote := raw[index]
			index++
			valueStart := index
			for index < len(raw) && raw[index] != quote {
				index++
			}
			attributeValue = raw[valueStart:index]
			if index < len(raw) {
				index++
			}
		} else {
			valueStart := index
			for index < len(raw) && !unicode.IsSpace(rune(raw[index])) && raw[index] != '/' {
				index++
			}
			attributeValue = raw[valueStart:index]
		}
		if name == wantedName {
			values = append(values, attributeValue)
		}
	}
	return values
}

func normalizeBugRichTextPlainText(value string) string {
	lines := strings.Split(strings.ReplaceAll(value, "\r", ""), "\n")
	normalized := make([]string, 0, len(lines))
	for _, line := range lines {
		fields := strings.Fields(line)
		if len(fields) == 0 {
			continue
		}
		normalized = append(normalized, strings.Join(fields, " "))
	}
	return strings.Join(normalized, "\n")
}
