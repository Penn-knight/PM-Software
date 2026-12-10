package app

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"project-management-system/backend/internal/auth"
	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
	"strings"
	"testing"
	"time"
)

func TestSessionDeadlinesAndRenewal(t *testing.T) {
	now := time.Now()
	user := domain.User{ID: 2, Username: "alice", Status: "active"}
	s := &failingIdentityStore{Store: store.NewMemoryStore(), user: user, found: true, profile: user}
	a := &App{store: s, tokens: auth.NewTokenService("test")}
	login, err := a.tokens.Sign(auth.Claims{UserID: user.ID, Username: user.Username})
	if err != nil {
		t.Fatal(err)
	}
	session, err := a.tokens.Verify(login)
	if err != nil || session.SessionID == "" || session.ExpiresAt < now.Add(24*time.Hour).Unix() ||
		session.ExpiresAt > time.Now().Add(24*time.Hour).Unix() || session.AbsoluteExpiry != 0 {
		t.Fatal("unexpected initial session deadline", err)
	}
	for _, tc := range []struct {
		name      string
		activity  bool
		remaining time.Duration
		extension time.Duration
		status    int
	}{
		{"background during final 30 minutes", false, time.Minute, 0, 200},
		{"interaction before final 30 minutes", true, time.Hour, 0, 200},
		{"interaction after 23 hours 59 minutes", true, time.Minute, 30 * time.Minute, 200},
		{"activity after expiry", true, -time.Second, 0, 401},
	} {
		t.Run(tc.name, func(t *testing.T) {
			start := time.Now()
			claims := session
			claims.ExpiresAt = start.Add(tc.remaining).Unix()
			token, err := a.tokens.Sign(claims)
			if err != nil {
				t.Fatal(err)
			}
			req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/refresh", nil)
			req.Header.Set("Authorization", "Bearer "+token)
			if tc.activity {
				req.Header.Set("X-Session-Activity", "1")
			}
			w := httptest.NewRecorder()
			a.refreshToken(w, req)
			if w.Code != tc.status {
				t.Fatalf("status %d, want %d", w.Code, tc.status)
			}
			if tc.status != http.StatusOK {
				return
			}
			var result struct{ Token string }
			if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil {
				t.Fatal(err)
			}
			renewed, err := a.tokens.Verify(result.Token)
			if err != nil || renewed.SessionID != session.SessionID || renewed.AbsoluteExpiry != 0 ||
				renewed.ExpiresAt != claims.ExpiresAt+int64(tc.extension/time.Second) {
				t.Fatal("unexpected renewed deadline or session identity", err)
			}
		})
	}
}

func TestRefreshTokenPreservesAuthoritativeProfile(t *testing.T) {
	identity := domain.User{ID: 2, Username: "alice", Status: "active"}
	s := &failingIdentityStore{Store: store.NewMemoryStore(), user: identity, found: true, profile: identity}
	a := &App{store: s, tokens: auth.NewTokenService("test")}
	token, err := a.tokens.Sign(auth.Claims{UserID: 2, Username: "alice"})
	if err != nil {
		t.Fatal(err)
	}
	refresh := func() *httptest.ResponseRecorder {
		r := httptest.NewRequest(http.MethodPost, "/api/v1/auth/refresh", strings.NewReader("{}"))
		r.Header.Set("Authorization", "Bearer "+token)
		w := httptest.NewRecorder()
		a.refreshToken(w, r)
		return w
	}
	for _, avatar := range []string{"data:image/png;base64,original", "data:image/png;base64,updated", ""} {
		s.profile.AvatarURL = avatar
		w := refresh()
		var result struct {
			User  domain.User `json:"user"`
			Token string      `json:"token"`
		}
		if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil {
			t.Fatal(err)
		}
		if w.Code != 200 || result.User.AvatarURL != avatar || result.Token == "" {
			t.Fatalf("refresh must return current full profile: status=%d", w.Code)
		}
	}
	s.profileErr = errors.New("incomplete profile")
	w := refresh()
	if w.Code != 503 || strings.Contains(w.Body.String(), "\"token\"") {
		t.Fatalf("profile failure must not overwrite client with an incomplete user: status=%d", w.Code)
	}
}

type failingIdentityStore struct {
	store.Store
	user         domain.User
	found        bool
	err          error
	profile      domain.User
	profileErr   error
	profileReads int
}

func (s *failingIdentityStore) UserByIDWithError(int64) (domain.User, bool, error) {
	s.profileReads++
	return s.profile, true, s.profileErr
}

func (s *failingIdentityStore) AuthenticationUserByID(int64) (domain.User, bool, error) {
	return s.user, s.found, s.err
}

func TestMeHydratesAvatarOnlyForProfileRequest(t *testing.T) {
	identity := domain.User{ID: 2, Username: "alice", Status: "active"}
	s := &failingIdentityStore{Store: store.NewMemoryStore(), user: identity, found: true, profile: identity}
	s.profile.AvatarURL = "data:image/png;base64,test-avatar"
	a := &App{store: s, tokens: auth.NewTokenService("test")}
	token, err := a.tokens.Sign(auth.Claims{UserID: 2, Username: "alice"})
	if err != nil {
		t.Fatal(err)
	}
	r := httptest.NewRequest(http.MethodGet, "/api/v1/auth/me", nil)
	r.Header.Set("Authorization", "Bearer "+token)
	a.currentUser(httptest.NewRecorder(), r)
	if s.profileReads != 0 {
		t.Fatal("ordinary authentication loaded image data")
	}
	w := httptest.NewRecorder()
	a.me(w, r)
	if w.Code != 200 || s.profileReads != 1 || !strings.Contains(w.Body.String(), "test-avatar") {
		t.Fatalf("profile response status=%d reads=%d", w.Code, s.profileReads)
	}
	s.profileErr = errors.New("incomplete response")
	w = httptest.NewRecorder()
	a.me(w, r)
	if w.Code != 503 {
		t.Fatalf("profile failure must be retryable: %d", w.Code)
	}
}
func TestCurrentUserSeparatesUnavailableFromUnauthorized(t *testing.T) {
	s := &failingIdentityStore{Store: store.NewMemoryStore(), user: domain.User{ID: 2, Username: "alice", Status: "active"}, found: true}
	a := &App{store: s, tokens: auth.NewTokenService("test")}
	token, err := a.tokens.Sign(auth.Claims{UserID: 2, Username: "alice"})
	if err != nil {
		t.Fatal(err)
	}
	check := func(want int) {
		t.Helper()
		r := httptest.NewRequest(http.MethodGet, "/api/v1/auth/me", nil)
		r.Header.Set("Authorization", "Bearer "+token)
		w := httptest.NewRecorder()
		_, ok := a.currentUser(w, r)
		if w.Code != want || ok != (want == 200) {
			t.Fatalf("code=%d ok=%v body=%s", w.Code, ok, w.Body)
		}
		if want == 503 && (w.Header().Get("Retry-After") == "" || strings.Contains(w.Body.String(), "user not found")) {
			t.Fatal(w)
		}
	}
	s.err = errors.New("database unavailable")
	check(503)
	s.err = nil
	check(200) // Recovery uses the same valid token.
	s.found = false
	check(401)
	s.found = true
	s.user.Status = "disabled"
	check(401)
	s.user.Status = "active"
	s.user.Username = "renamed"
	check(401)
}
