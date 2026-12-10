package app

import (
	"encoding/json"
	"encoding/xml"
	"io"
	"strings"

	"project-management-system/backend/internal/store"
)

// Derive interactive blocks from the current HTML in one pass. Existing indexes
// may come from an older editor or a previous revision of the document.
func indexDocumentBlocks(content json.RawMessage) (json.RawMessage, error) {
	var model map[string]json.RawMessage
	if err := json.Unmarshal(content, &model); err != nil {
		return nil, err
	}
	hadIndex := model["polls"] != nil || model["reminders"] != nil || model["read_receipts"] != nil
	var html string
	if raw := model["html"]; raw != nil {
		if err := json.Unmarshal(raw, &html); err != nil {
			return nil, err
		}
	}
	hasBlocks := strings.Contains(html, "data-word-poll") || strings.Contains(html, "data-word-date") || strings.Contains(html, "data-word-team")
	if !hadIndex && !hasBlocks {
		return content, nil
	}
	delete(model, "polls")
	delete(model, "read_receipts")
	delete(model, "reminders")
	polls := make(map[string]json.RawMessage)
	reminders := make(map[string]int64)
	receipts := make(map[string]bool)
	duplicates := make(map[string]bool)
	decoder := xml.NewDecoder(strings.NewReader(html))
	decoder.Strict = false
	decoder.Entity = xml.HTMLEntity
	for {
		token, err := decoder.RawToken()
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, err
		}
		tag, ok := token.(xml.StartElement)
		if !ok {
			continue
		}
		for _, attr := range tag.Attr {
			switch {
			case tag.Name.Local == "span" && attr.Name.Local == "data-word-date":
				if id, at := documentReminderTime(attr.Value); id != "" {
					if _, found := reminders[id]; found {
						duplicates[id] = true
					}
					reminders[id] = at.Unix()
				}
			case tag.Name.Local == "div" && attr.Name.Local == "data-word-poll":
				if id, data := store.PublishedPoll(attr.Value); id != "" {
					polls[id] = data
				}
			case tag.Name.Local == "div" && attr.Name.Local == "data-word-team":
				var card struct{ Type, Mode, ReceiptID string }
				if json.Unmarshal([]byte(attr.Value), &card) == nil && card.Type == "信息收集" && card.Mode == "read" && store.ValidReadReceiptID(card.ReceiptID) {
					receipts[card.ReceiptID] = true
				}
			}
		}
	}
	for id := range duplicates {
		delete(reminders, id)
	}
	if len(reminders) > 0 {
		model["reminders"], _ = json.Marshal(reminders)
	}
	if len(receipts) > 0 {
		model["read_receipts"], _ = json.Marshal(receipts)
	}
	if len(polls) > 0 {
		raw, err := json.Marshal(polls)
		if err != nil {
			return nil, err
		}
		model["polls"] = raw
	}
	return json.Marshal(model)
}
