package store

import (
	"os"
	"sync"
	"testing"
)

// Read-only optional regression against a real account with an inline avatar.
func TestLiveUserReadIntegrity(t *testing.T) {
	if os.Getenv("PM_USER_READ_TEST") != "1" {
		t.Skip("optional read-only MySQL integrity check")
	}
	s, err := NewMySQLCLIStore(os.Getenv("DATABASE_DSN"))
	if err != nil {
		t.Fatal(err)
	}
	id := toInt64(os.Getenv("PM_USER_READ_ID"))
	if id <= 0 {
		t.Fatal("user id required")
	}
	var wg sync.WaitGroup
	slots := make(chan struct{}, 12)
	for i := 0; i < 200; i++ {
		wg.Add(1)
		slots <- struct{}{}
		go func() {
			defer wg.Done()
			defer func() { <-slots }()
			user, found, err := s.AuthenticationUserByID(id)
			if err != nil || !found || user.ID != id || user.Status != "active" || user.AvatarURL != "" {
				t.Errorf("identity read failed: found=%v err=%v status=%q", found, err, user.Status)
			}
		}()
	}
	wg.Wait()
}
