package app

import (
	"errors"
	"net/http"

	"project-management-system/backend/internal/store"
)

func (app *App) documentPoll(w http.ResponseWriter, r *http.Request, projectID, id int64, pollID string) {
	user, ok := app.projectDocumentUser(w, r, projectID)
	if !ok {
		return
	}
	var vote *store.DocumentPollVote
	switch r.Method {
	case http.MethodGet:
	case http.MethodPut:
		vote = &store.DocumentPollVote{}
		if decodeJSON(r, vote) != nil || vote.Choices == nil || len(vote.Choices) > 30 {
			writeError(w, http.StatusBadRequest, store.ErrInvalidPollChoice.Error())
			return
		}
	default:
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	result, err := app.store.DocumentPoll(projectID, id, pollID, user.ID, vote, nil)
	var file store.PollFileRevision
	if errors.As(err, &file) {
		// The store rechecks permission and revision after the file read.
		var definitions *nativeBlockDefinitions
		definitions, err = app.nativeDocumentBlocks(r.Context(), string(file))
		if err == nil {
			result, err = app.store.DocumentPoll(projectID, id, pollID, user.ID, vote, &store.NativePollDefinition{Revision: string(file), Definition: definitions.polls[pollID]})
		}
	}
	if errors.Is(err, store.ErrPollClosed) {
		writeError(w, http.StatusConflict, err.Error())
		return
	}
	if errors.Is(err, store.ErrInvalidPollChoice) {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if errors.Is(err, store.ErrVersionConflict) {
		writeError(w, http.StatusConflict, "投票已更新，请重新读取")
		return
	}
	if err != nil {
		writeStoreError(w, err)
		return
	}
	w.Header().Set("Cache-Control", "private, no-store")
	writeJSON(w, http.StatusOK, result)
}
