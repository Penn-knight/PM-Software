package store

import (
	"project-management-system/backend/internal/domain"
	"testing"
)

func TestWordCommentLegacyAndSelectedRecipients(t *testing.T) {
	readers := []domain.User{{ID: 1, DisplayName: "小林", Username: "alice"}, {ID: 2, DisplayName: "小林", Username: "bob"}, {ID: 3, DisplayName: "林 凯", Username: "kai"}, {ID: 4, DisplayName: "林", Username: "lin"}}
	for _, tc := range []struct {
		event    DocumentCommentEvent
		receiver int64
		title    string
	}{
		{DocumentCommentEvent{Text: "@小林 请看"}, 0, ""},
		{DocumentCommentEvent{Text: "@小林 请看", Mentions: []DocumentMention{{2, "小林"}}}, 2, MentionTitle},
		{DocumentCommentEvent{Text: "@小林 请看", Mentions: []DocumentMention{{5, "小林"}}}, 0, ""},
		{DocumentCommentEvent{Text: "@林 凯，确认一下"}, 3, MentionTitle},
		{DocumentCommentEvent{Text: "test@bob.example 和 @bobx"}, 0, ""},
		{DocumentCommentEvent{Text: "回复", ParentAuthor: "小林"}, 0, ""},
		{DocumentCommentEvent{Text: "回复", ParentAuthor: "kai"}, 3, DocumentReplyTitle},
		{DocumentCommentEvent{Text: "回复", ParentAuthor: "kai", ParentAuthorID: 5}, 0, ""},
		{DocumentCommentEvent{Text: "@alice 自己"}, 0, ""},
		{DocumentCommentEvent{Text: "@bob 新增", PreviousText: "普通", LegacyEditingAuthor: "alice"}, 2, MentionTitle},
		{DocumentCommentEvent{Text: "@bob 新增", PreviousText: "普通", LegacyEditingAuthor: "小林"}, 0, ""},
		{DocumentCommentEvent{Text: "@bob 挪位置", PreviousText: "之前 @bob", Mentions: []DocumentMention{{2, "bob"}}}, 0, ""},
	} {
		got := documentCommentDeliveries([]DocumentCommentEvent{tc.event}, readers, 1)
		if tc.receiver == 0 && len(got) != 0 || tc.receiver > 0 && (len(got) != 1 || got[0].Receiver != tc.receiver || got[0].Title != tc.title) {
			t.Errorf("%#v: got %#v", tc.event, got)
		}
	}
}
