package store

import (
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestGroupBotPendingRecordSelection(t *testing.T) {
	s := NewMemoryStore()
	const key, first, second = "list-choice", "标题A ", "标题a"
	put := func(payload string, expires time.Time) {
		t.Helper()
		if acquired, _, err := s.ClaimGroupBotRecord(1, key, payload, expires); err != nil || !acquired {
			t.Fatalf("claim %q: acquired=%v err=%v", payload, acquired, err)
		}
	}
	read := func(id int64, want string) {
		t.Helper()
		if got, err := s.ReadGroupBotRecord(id, key); err != nil || got != want {
			t.Fatalf("read project %d: got %q, want %q, err=%v", id, got, want, err)
		}
	}
	reject := func(id int64, payload string) {
		t.Helper()
		if consumed, err := s.ConsumeGroupBotRecord(id, key, payload); err != nil || consumed {
			t.Fatalf("unexpected consumption: project=%d payload=%q consumed=%v err=%v", id, payload, consumed, err)
		}
	}

	put(first, time.Now().Add(-time.Minute))
	read(1, "")
	reject(1, first)
	put(second, time.Now().Add(time.Hour))
	read(1, second)
	read(2, "")
	reject(2, second)
	reject(1, first)
	reject(1, "标题A")
	reject(1, "标题a ")
	read(1, second)

	var successes atomic.Int32
	var readers sync.WaitGroup
	for range 12 {
		readers.Go(func() {
			consumed, err := s.ConsumeGroupBotRecord(1, key, second)
			if err != nil {
				t.Error(err)
			}
			if consumed {
				successes.Add(1)
			}
		})
	}
	readers.Wait()
	if count := successes.Load(); count != 1 {
		t.Fatalf("concurrent selections consumed %d records, want 1", count)
	}
	read(1, "")
	reject(1, second)
}
