package app

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"project-management-system/backend/internal/auth"
	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

type countedDetailStore struct {
	store.Store
	comments, attachments int
}

func (s *countedDetailStore) ListComments(kind string, id int64) []domain.Comment {
	s.comments++
	return s.Store.ListComments(kind, id)
}

func (s *countedDetailStore) ListAttachments(kind string, id int64) []domain.Attachment {
	s.attachments++
	return s.Store.ListAttachments(kind, id)
}

func TestDetailLoadsCommentsAndAttachmentsOncePerRequest(t *testing.T) {
	for _, kind := range []string{"tasks", "bugs"} {
		t.Run(kind, func(t *testing.T) {
			data := &countedDetailStore{Store: store.NewMemoryStore()}
			alice, ok := data.UserByID(2)
			if !ok {
				t.Fatal("missing fixture user")
			}
			if _, err := data.CreateTask(store.CreateTaskInput{ProjectID: 1, Title: "detail task", AssigneeID: alice.ID}, alice); err != nil {
				t.Fatal(err)
			}
			if _, err := data.CreateBug(store.CreateBugInput{ProjectID: 1, Title: "detail bug", AssigneeID: alice.ID}, alice); err != nil {
				t.Fatal(err)
			}
			tokens := auth.NewTokenService("test")
			token, err := tokens.Sign(auth.Claims{UserID: 2, Username: "alice"})
			if err != nil {
				t.Fatal(err)
			}
			handler := New(data, tokens, "", nil, nil).Routes()
			for requestIndex := 1; requestIndex <= 2; requestIndex++ {
				r := httptest.NewRequest(http.MethodGet, "/api/v1/"+kind+"/1", nil)
				r.Header.Set("Authorization", "Bearer "+token)
				w := httptest.NewRecorder()
				handler.ServeHTTP(w, r)
				if w.Code != http.StatusOK || data.comments != requestIndex || data.attachments != requestIndex {
					t.Fatalf("request %d: status=%d comments=%d attachments=%d", requestIndex, w.Code, data.comments, data.attachments)
				}
			}
		})
	}
}
