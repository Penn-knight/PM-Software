package app

import (
	"testing"
	"time"

	"project-management-system/backend/internal/domain"
)

func TestActivityMemberLabelPreservesMissingAndHistoricalMembers(t *testing.T) {
	users := map[int64]domain.User{1: {DisplayName: "Alice"}, 2: {Username: "bob"}}
	for _, tc := range []struct{ action, value, want string }{
		{"followers_changed", "[1,2,4]", "Alice、bob、成员 #4"},
		{"assignee_changed", "旧姓名", "旧姓名"}, {"assignee_changed", "7", "成员 #7"},
		{"assignee_changed", "", "未分配"}, {"assignee_changed", "0", "未分配"},
	} {
		if got := taskActivityValueLabel(tc.action, tc.value, users); got != tc.want {
			t.Errorf("%s(%q) = %q; want %q", tc.action, tc.value, got, tc.want)
		}
	}
}

func TestTaskActivityCommentMatchesLegacyAttachmentOnlyCommentsByNearestTime(t *testing.T) {
	base := time.Date(2026, 8, 13, 17, 24, 31, 0, time.FixedZone("CST", 8*60*60))
	comments := []domain.Comment{
		{ID: 81, AuthorID: 1, Content: "", CreatedAt: base, Attachments: []domain.Attachment{{ID: 181, CommentID: 81, FileName: "first.png"}}},
		{ID: 82, AuthorID: 1, Content: "", CreatedAt: base.Add(11 * time.Second), Attachments: []domain.Attachment{{ID: 182, CommentID: 82, FileName: "second.pdf"}}},
	}

	firstID, firstAttachments := taskActivityComment(domain.ActivityLog{TargetType: "task", ActorID: 1, Action: "commented", CreatedAt: base.Add(time.Second)}, comments)
	if firstID != 81 || len(firstAttachments) != 1 || firstAttachments[0].ID != 181 {
		t.Fatalf("first legacy activity = (%d, %+v), want comment 81 attachment 181", firstID, firstAttachments)
	}
	secondID, secondAttachments := taskActivityComment(domain.ActivityLog{TargetType: "task", ActorID: 1, Action: "commented", CreatedAt: base.Add(12 * time.Second)}, comments)
	if secondID != 82 || len(secondAttachments) != 1 || secondAttachments[0].ID != 182 {
		t.Fatalf("second legacy activity = (%d, %+v), want comment 82 attachment 182", secondID, secondAttachments)
	}
}

func TestAssignTaskActivityCommentsMatchesSameSecondLegacyCommentsOnceEach(t *testing.T) {
	createdAt := time.Date(2026, 8, 13, 17, 24, 31, 0, time.FixedZone("CST", 8*60*60))
	logs := []domain.ActivityLog{
		{ID: 86, TargetType: "task", TargetID: 10015, ActorID: 1, Action: "commented", CreatedAt: createdAt},
		{ID: 87, TargetType: "task", TargetID: 10015, ActorID: 1, Action: "commented", CreatedAt: createdAt},
	}
	comments := []domain.Comment{
		{ID: 4, TargetID: 10015, AuthorID: 1, CreatedAt: createdAt, Attachments: []domain.Attachment{{ID: 104, CommentID: 4}}},
		{ID: 5, TargetID: 10015, AuthorID: 1, CreatedAt: createdAt, Attachments: []domain.Attachment{{ID: 105, CommentID: 5}}},
	}

	matches := assignTaskActivityComments(logs, comments)
	if matches[86].ID != 4 || matches[87].ID != 5 {
		t.Fatalf("same-second matches = %+v, want activity 86->comment 4 and 87->comment 5", matches)
	}
}
