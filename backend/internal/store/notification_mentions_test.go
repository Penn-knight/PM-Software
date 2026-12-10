package store

import (
	"strconv"
	"strings"
	"testing"
	"time"

	"project-management-system/backend/internal/domain"
)

func TestMySQLMentionSnapshotAndAmbiguousHistoryAreBatched(t *testing.T) {
	const receiverID = 7
	const projectID = 15
	var notifications []domain.Notification
	for id := int64(1); id <= 257; id++ {
		notifications = append(notifications, domain.Notification{ID: id, ReceiverID: receiverID, ActorID: 8, Title: MentionTitle, TargetType: "task", TargetID: id, Content: LegacyMentionContent, CreatedAt: time.Unix(id, 0)})
	}
	notifications[0].Content = "@bob 新记录"
	row := func(id int, body string) map[string]string {
		return map[string]string{"id": strconv.Itoa(id), "target_title": "标题", "username": "bob", "original_comment": body}
	}
	calls := 0
	got := projectMentionDetailsWithQuery(receiverID, projectID, notifications, func(query string) ([]map[string]string, error) {
		calls++
		for _, guard := range []string{
			"p.id=15 AND p.deleted_at IS NULL", "t.id=n.target_id AND t.project_id=p.id AND t.deleted_at IS NULL",
			"n.receiver_id=7", "n.target_type='task'", "l.project_id=p.id", "l.target_type=n.target_type",
			"l.target_id=n.target_id", "l.actor_id=n.actor_id", "l.action='commented'", "l.created_at=n.created_at",
			"COALESCE(n.content,'') IN ('','你在评论中被提及')",
		} {
			if !strings.Contains(query, guard) {
				t.Fatalf("missing guard %q in %s", guard, query)
			}
		}
		if strings.Contains(query, "n.id IN (257)") {
			return []map[string]string{row(257, "")}, nil
		}
		return []map[string]string{
			row(1, ""), row(2, "@bob 唯一匹配"), row(2, "@bob2 其他成员"),
			row(3, "@bob 第一条"), row(3, "@bob 第二条"), row(3, "@other 铭记歧义"),
		}, nil
	})
	if calls != 2 || len(got) != 4 {
		t.Fatalf("calls=%d details=%#v", calls, got)
	}
	for id, body := range map[int64]string{1: "@bob 新记录", 2: "@bob 唯一匹配", 3: "", 257: ""} {
		if detail := got[id]; detail.TargetTitle != "标题" || detail.CommentContent != body {
			t.Errorf("mention %d = %#v, want content %q", id, detail, body)
		}
	}
}

func TestLegacyMentionRecoveryRequiresOneMatchingOriginalComment(t *testing.T) {
	s := NewMemoryStore()
	const targetID = 903
	s.tasks[targetID] = domain.Task{ID: targetID, Title: "验证流程", ProjectID: 1}
	base := time.Now().Add(time.Hour).Truncate(time.Second)
	mention := func(id int64, second int, content string) domain.Notification {
		return domain.Notification{ID: id, ReceiverID: 2, ActorID: 1, Title: MentionTitle, TargetType: "task", TargetID: targetID, CreatedAt: base.Add(time.Duration(second) * time.Second), Content: content}
	}
	log := func(second int, project, actor int64, kind, action, body string) {
		id := s.nextLogID
		s.nextLogID++
		s.activityLogs[id] = domain.ActivityLog{ID: id, ProjectID: project, ActorID: actor, TargetID: targetID, TargetType: kind, Action: action, NewValue: body, CreatedAt: base.Add(time.Duration(second) * time.Second)}
	}
	log(0, 1, 1, "task", "commented", "@alice 早先的消息")
	log(1, 2, 1, "task", "commented", "@alice 其他项目")
	log(1, 1, 3, "task", "commented", "@alice 其他发布人")
	log(1, 1, 1, "bug", "commented", "@alice 其他条目")
	log(1, 1, 1, "task", "comment_updated", "@alice 编辑后的消息")
	log(1, 1, 1, "task", "commented", "@alice2 发给其他成员")
	log(1, 1, 1, "task", "commented", "@alice 原始内容\n第二行")
	log(2, 1, 1, "task", "commented", "@alice 内容一")
	log(2, 1, 1, "task", "commented", "@alice 内容二")
	log(3, 1, 1, "task", "commented", "@alice 两条通知对应同一秒")
	items := []domain.Notification{
		mention(10, 1, LegacyMentionContent), mention(11, 2, ""),
		mention(12, 3, ""), mention(13, 3, ""), mention(14, 4, ""),
		mention(15, 4, "@alice 已有正文快照"),
	}
	wrongReceiver := mention(16, 0, "@alice 私有")
	wrongReceiver.ReceiverID = 3
	deleted := mention(17, 0, "@alice 已归档目标")
	deleted.TargetID++
	items = append(items, wrongReceiver, deleted)
	got := s.ProjectMentionDetails(2, 1, items)
	expected := map[int64]string{10: "@alice 原始内容\n第二行", 11: "", 12: "", 13: "", 14: "", 15: "@alice 已有正文快照"}
	if len(got) != len(expected) {
		t.Fatalf("unexpected set of visible mentions: %#v", got)
	}
	for id, body := range expected {
		if detail := got[id]; detail.TargetTitle != "验证流程" || detail.CommentContent != body {
			t.Errorf("mention %d = %#v, want target title and original body %q", id, detail, body)
		}
	}
}
