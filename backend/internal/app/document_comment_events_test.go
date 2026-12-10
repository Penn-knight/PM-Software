package app

import (
	"encoding/json"
	"testing"

	"project-management-system/backend/internal/domain"
)

func TestWordCommentLegacyAuthorsAndImportedNotes(t *testing.T) {
	previous := []byte(`{"comments":[{"id":"old","author":"旧作者","text":"请检查","privateOnly":true}]}`)
	current := []byte(`{"html":"<p>原文</p>","comments":[
		{"id":"old","author":"其他人","authorId":91,"text":"请检查","privateOnly":true},
		{"id":"new","parentId":"old","author":"客户端名","authorId":91,"text":"已收到","attachment":"retain"},
		{"id":"docx-comment-1","author":"外部作者","authorId":91,"text":"@其他人 导入的批注"}]}`)
	saved, public, events := prepareWordCommentSave(current, wordComments(current), wordComments(previous), domain.User{ID: 7, DisplayName: "新作者"})
	if public || len(events) != 1 || events[0].ParentAuthorID != 0 || events[0].ParentAuthor != "旧作者" {
		t.Fatalf("wrong audience: %#v", events)
	}
	var model struct {
		HTML     string
		Comments []map[string]any
	}
	if err := json.Unmarshal(saved, &model); err != nil {
		t.Fatal(err)
	}
	if model.HTML != "<p>原文</p>" || model.Comments[0]["authorId"] != nil || model.Comments[0]["author"] != "旧作者" ||
		model.Comments[1]["authorId"] != float64(7) || model.Comments[1]["attachment"] != "retain" ||
		model.Comments[2]["authorId"] != nil {
		t.Fatal("comment authors or body fields not preserved")
	}
	if _, public, replay := prepareWordCommentSave(saved, wordComments(saved), wordComments(saved), domain.User{ID: 7}); public || len(replay) > 0 {
		t.Fatal("historical comments were replayed")
	}
}
