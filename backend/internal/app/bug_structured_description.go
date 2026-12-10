package app

import (
	"fmt"
	"html"
	"regexp"
	"strings"
	"unicode"
)

const bugStructuredIndent = ""

var bugNumberedLinePrefix = regexp.MustCompile(`^\d+[、．.]`)

// formatBugStructuredSectionLines splits inline numbered markers (such as "1、",
// "2、", "1.", "2.", "1．") onto separate lines while ignoring decimal/version
// numbers like "1.8.0.0", keeping numbered items flush-left under each heading.
func formatBugStructuredSectionLines(raw string) []string {
	plain := strings.TrimSpace(bugRichTextPlainText(raw))
	if plain == "" {
		return []string{bugStructuredIndent + "1、"}
	}
	normalized := strings.ReplaceAll(strings.ReplaceAll(plain, "\r\n", "\n"), "\r", "\n")
	split := insertNewlinesBeforeNumberedItems(normalized)
	var lines []string
	nextIndex := 1
	for _, part := range strings.Split(split, "\n") {
		line := strings.TrimSpace(part)
		if line == "" {
			continue
		}
		if bugNumberedLinePrefix.MatchString(line) {
			lines = append(lines, bugStructuredIndent+line)
		} else {
			lines = append(lines, fmt.Sprintf("%s%d、%s", bugStructuredIndent, nextIndex, line))
		}
		nextIndex++
	}
	if len(lines) == 0 {
		return []string{bugStructuredIndent + "1、"}
	}
	return lines
}

func insertNewlinesBeforeNumberedItems(text string) string {
	runes := []rune(text)
	var out strings.Builder
	for i := 0; i < len(runes); i++ {
		if isNumberedItemStart(runes, i) && hasNonWhitespaceBeforeOnLine(runes, i) {
			out.WriteByte('\n')
		}
		out.WriteRune(runes[i])
	}
	return out.String()
}

func isNumberedItemStart(runes []rune, pos int) bool {
	if pos >= len(runes) || !unicode.IsDigit(runes[pos]) {
		return false
	}
	if pos > 0 && (unicode.IsDigit(runes[pos-1]) || runes[pos-1] == '.' || runes[pos-1] == '．') {
		return false
	}
	j := pos
	for j < len(runes) && unicode.IsDigit(runes[j]) {
		j++
	}
	if j >= len(runes) {
		return false
	}
	sep := runes[j]
	if sep == '、' || sep == '．' {
		return true
	}
	if sep == '.' {
		// Avoid splitting version numbers or decimals like 1.8.0.0 or 3.5.
		return j+1 >= len(runes) || !unicode.IsDigit(runes[j+1])
	}
	return false
}

func hasNonWhitespaceBeforeOnLine(runes []rune, pos int) bool {
	for i := pos - 1; i >= 0; i-- {
		if runes[i] == '\n' {
			return false
		}
		if !unicode.IsSpace(runes[i]) {
			return true
		}
	}
	return false
}

func buildBugStructuredDescriptionHTML(reproduceSteps, expectedResult, actualResult string) string {
	sections := []struct {
		heading string
		value   string
	}{
		{heading: "复现步骤:", value: reproduceSteps},
		{heading: "预期结果:", value: expectedResult},
		{heading: "实际结果:", value: actualResult},
	}
	var b strings.Builder
	b.WriteString(`<div data-pm-rich-text="1">`)
	for i, section := range sections {
		if i > 0 {
			b.WriteString(`<p><br></p>`)
		}
		b.WriteString(`<p>`)
		b.WriteString(html.EscapeString(section.heading))
		b.WriteString(`</p>`)
		for _, line := range formatBugStructuredSectionLines(section.value) {
			b.WriteString(`<p>`)
			b.WriteString(html.EscapeString(line))
			b.WriteString(`</p>`)
		}
	}
	b.WriteString(`</div>`)
	return b.String()
}

func parseBugStructuredDescriptionSections(description string) (reproduce, expected, actual string) {
	plain := strings.TrimSpace(bugRichTextPlainText(description))
	if plain == "" {
		return "", "", ""
	}
	normalized := strings.ReplaceAll(strings.ReplaceAll(plain, "\r\n", "\n"), "\r", "\n")
	var current string
	buckets := map[string][]string{}
	matchHeading := func(line string) (section, rest string, ok bool) {
		trimmed := strings.TrimSpace(line)
		for _, spec := range []struct {
			key    string
			prefix string
		}{
			{"reproduce", "复现步骤"},
			{"expected", "预期结果"},
			{"actual", "实际结果"},
		} {
			if after, matched := strings.CutPrefix(trimmed, spec.prefix); matched {
				after = strings.TrimSpace(after)
				if after == "" {
					return spec.key, "", true
				}
				if strings.HasPrefix(after, ":") || strings.HasPrefix(after, "：") {
					return spec.key, strings.TrimSpace(strings.TrimLeft(after, ":：")), true
				}
			}
		}
		return "", "", false
	}
	for _, rawLine := range strings.Split(normalized, "\n") {
		line := strings.TrimSpace(rawLine)
		if line == "" {
			continue
		}
		if sec, rest, ok := matchHeading(line); ok {
			current = sec
			if rest != "" {
				buckets[current] = append(buckets[current], rest)
			}
			continue
		}
		if current != "" {
			buckets[current] = append(buckets[current], line)
		}
	}
	return strings.Join(buckets["reproduce"], "\n"),
		strings.Join(buckets["expected"], "\n"),
		strings.Join(buckets["actual"], "\n")
}

func bugStructuredDisplaySections(reproduceSteps, expectedResult, actualResult, description string) (reproduce, expected, actual []string) {
	descReproduce, descExpected, descActual := parseBugStructuredDescriptionSections(description)
	if strings.TrimSpace(bugRichTextPlainText(reproduceSteps)) == "" {
		reproduceSteps = descReproduce
	}
	if strings.TrimSpace(bugRichTextPlainText(expectedResult)) == "" {
		expectedResult = descExpected
	}
	if strings.TrimSpace(bugRichTextPlainText(actualResult)) == "" {
		actualResult = descActual
	}
	return formatBugStructuredSectionLines(reproduceSteps),
		formatBugStructuredSectionLines(expectedResult),
		formatBugStructuredSectionLines(actualResult)
}
