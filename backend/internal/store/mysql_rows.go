package store

import "strings"

func parseTSVRows(raw string) []map[string]string {
	lines := cleanMySQLLines(raw)
	if len(lines) < 2 || strings.TrimSpace(lines[0]) == "" {
		return nil
	}
	headers := splitTSVLine(lines[0])
	rows := make([]map[string]string, 0, len(lines)-1)
	for _, line := range lines[1:] {
		values := splitTSVLine(line)
		row := make(map[string]string, len(headers))
		for index, header := range headers {
			value := ""
			if index < len(values) {
				value = values[index]
			}
			if value == "NULL" {
				value = ""
			}
			row[header] = value
		}
		rows = append(rows, row)
	}
	return rows
}

func cleanMySQLLines(raw string) []string {
	if raw == "" {
		return nil
	}
	// Remove only the output terminator: a preceding empty line is a record
	// containing an empty value, not formatting to discard.
	lines := strings.Split(strings.TrimSuffix(raw, "\n"), "\n")
	cleaned := make([]string, 0, len(lines))
	for _, line := range lines {
		line = strings.TrimSuffix(line, "\r")
		// Retain compatibility with old captured CLI output, but never remove
		// warning-like user data after the header. Live stderr is now separate.
		if len(cleaned) == 0 && strings.HasPrefix(line, "mysql: [Warning]") {
			continue
		}
		cleaned = append(cleaned, line)
	}
	return cleaned
}

var mysqlEscapes = strings.NewReplacer(`\0`, "\x00", `\t`, "\t", `\n`, "\n", `\r`, "\r", `\\`, `\`)

func splitTSVLine(line string) []string {
	parts := strings.Split(strings.TrimRight(line, "\r"), "\t")
	for index, part := range parts {
		if strings.Contains(part, `\`) {
			parts[index] = mysqlEscapes.Replace(part)
		}
	}
	return parts
}
