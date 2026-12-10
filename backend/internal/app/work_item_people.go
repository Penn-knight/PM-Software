package app

import (
	"context"
	"log"

	"project-management-system/backend/internal/domain"
)

// Public identities for an already-authorized work item, without account settings.
func (app *App) workItemPeople(ctx context.Context, comments []domain.Comment, attachments []domain.Attachment, ids ...int64) []*bugDetailPerson {
	for _, comment := range comments {
		ids = append(ids, comment.AuthorID)
		for _, attachment := range comment.Attachments {
			ids = append(ids, attachment.UploadedBy)
		}
	}
	for _, attachment := range attachments {
		ids = append(ids, attachment.UploadedBy)
	}
	unique := make([]int64, 0, len(ids))
	seen := make(map[int64]bool)
	for _, id := range ids {
		if id > 0 && !seen[id] {
			unique = append(unique, id)
			seen[id] = true
		}
	}
	people := make([]*bugDetailPerson, 0, len(unique))
	if reader, ok := app.store.(interface {
		WorkItemUsers(context.Context, []int64) (map[int64]domain.User, error)
	}); ok {
		users, err := reader.WorkItemUsers(ctx, unique)
		if err != nil {
			log.Printf("work item people lookup failed: %v", err)
		}
		for _, id := range unique {
			if user, ok := users[id]; ok {
				people = append(people, publicDetailPerson(user))
			}
		}
	} else {
		for _, id := range unique {
			if user, ok := app.store.UserByID(id); ok {
				people = append(people, publicDetailPerson(user))
			}
		}
	}
	return people
}

func publicDetailPerson(user domain.User) *bugDetailPerson {
	return &bugDetailPerson{ID: user.ID, Username: user.Username, DisplayName: user.DisplayName, AvatarURL: user.AvatarURL}
}
