package app

import (
	"crypto/rand"
	"encoding/hex"
	"net/http"
	"time"
)

func (app *App) taskDesktopClaim(w http.ResponseWriter, r *http.Request) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	var input struct {
		Excluded []int64 `json:"exclude_projects"`
	}
	if err := decodeDateSettingJSON(r, &input); err != nil {
		writeError(w, http.StatusBadRequest, "提醒请求无效")
		return
	}
	var bytes [16]byte
	if _, err := rand.Read(bytes[:]); err != nil {
		writeError(w, http.StatusInternalServerError, "提醒暂时不可用")
		return
	}
	reminder, err := app.store.ClaimTaskDesktopReminder(user.ID, input.Excluded, hex.EncodeToString(bytes[:]), time.Now())
	if err != nil {
		writeStoreError(w, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, map[string]any{"reminder": reminder})
}

func (app *App) taskDesktopAck(w http.ResponseWriter, r *http.Request) {
	user, ok := app.currentUser(w, r)
	if !ok {
		return
	}
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	var input struct {
		ID    int64  `json:"id"`
		Token string `json:"claim_token"`
	}
	if err := decodeDateSettingJSON(r, &input); err != nil || input.ID <= 0 || len(input.Token) != 32 {
		writeError(w, http.StatusBadRequest, "提醒确认参数无效")
		return
	}
	if err := app.store.AckTaskDesktopReminder(user.ID, input.ID, input.Token); err != nil {
		writeStoreError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
