package app

import (
	"encoding/json"
	"slices"
	"strings"

	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

type wordComment struct {
	ID, ParentID, Text, Author string
	AuthorID                   int64
	PrivateOnly                bool
	Mentions                   []store.DocumentMention
}

func wordComments(content []byte) []json.RawMessage {
	var word struct{ Comments []json.RawMessage }
	if json.Unmarshal(content, &word) != nil {
		return nil
	}
	return word.Comments
}

// Author identity belongs to the original authenticated save, including when
// subsequent editors send back an older client model without author IDs.
func prepareWordCommentSave(content []byte, comments, previous []json.RawMessage, actor domain.User) ([]byte, bool, []store.DocumentCommentEvent) {
	old := make(map[string]wordComment, len(previous))
	for _, raw := range previous {
		var note wordComment
		if json.Unmarshal(raw, &note) == nil && note.ID != "" && old[note.ID].ID == "" {
			old[note.ID] = note
		}
	}
	all := make(map[string]wordComment, len(comments))
	var added []wordComment
	var events []store.DocumentCommentEvent
	changed := false
	for i, raw := range comments {
		var note wordComment
		if json.Unmarshal(raw, &note) != nil || note.ID == "" {
			continue
		}
		first, duplicate := all[note.ID]
		id, name := note.AuthorID, note.Author
		existing, known := old[note.ID]
		imported := strings.HasPrefix(note.ID, "docx-comment-")
		switch {
		case duplicate:
			id, name = first.AuthorID, first.Author
		case known:
			id, name = existing.AuthorID, existing.Author
		case imported:
			id = 0
		default:
			id, name = actor.ID, actor.DisplayName
			if name == "" {
				name = actor.Username
			}
		}
		if note.AuthorID != id || note.Author != name {
			var fields map[string]json.RawMessage
			if json.Unmarshal(raw, &fields) != nil {
				continue
			}
			if id > 0 {
				fields["authorId"], _ = json.Marshal(id)
			} else {
				delete(fields, "authorId")
			}
			fields["author"], _ = json.Marshal(name)
			comments[i], _ = json.Marshal(fields)
			changed = true
		}
		note.AuthorID, note.Author = id, name
		if duplicate {
			continue
		}
		all[note.ID] = note
		if !known && !imported && strings.TrimSpace(note.Text) != "" {
			added = append(added, note)
		} else if known && !imported && strings.Contains(note.Text, "@") &&
			(existing.AuthorID == actor.ID || (existing.AuthorID <= 0 && existing.Author != "")) &&
			(note.Text != existing.Text || !slices.Equal(note.Mentions, existing.Mentions)) {
			// Old revisions only saved the author's display name. Resolve it
			// unambiguously before treating this edit as the author's own.
			edit := store.DocumentCommentEvent{Text: note.Text, Mentions: note.Mentions, PreviousText: existing.Text, PreviousMentions: existing.Mentions}
			if existing.AuthorID <= 0 {
				edit.LegacyEditingAuthor = existing.Author
			}
			events = append(events, edit)
		}
	}
	if changed {
		var word map[string]json.RawMessage
		if json.Unmarshal(content, &word) == nil {
			word["comments"], _ = json.Marshal(comments)
			content, _ = json.Marshal(word)
		}
	}
	public := false
	for _, note := range added {
		parent := all[note.ParentID]
		event := store.DocumentCommentEvent{Text: note.Text, Mentions: note.Mentions}
		if parent.ID != "" && !strings.HasPrefix(parent.ID, "docx-comment-") {
			event.ParentAuthorID, event.ParentAuthor = parent.AuthorID, parent.Author
		}
		private := note.PrivateOnly
		seen := map[string]bool{note.ID: true}
		for ancestor := parent; ancestor.ID != ""; ancestor = all[ancestor.ParentID] {
			if ancestor.PrivateOnly || seen[ancestor.ID] {
				private = true
				break
			}
			seen[ancestor.ID] = true
		}
		public = public || !private
		if event.ParentAuthorID > 0 || event.ParentAuthor != "" || strings.Contains(note.Text, "@") {
			events = append(events, event)
		}
	}
	return content, public, events
}
