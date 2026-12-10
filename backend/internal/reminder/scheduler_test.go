package reminder

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"project-management-system/backend/internal/domain"
)

type fakeTicker struct {
	ch   chan time.Time
	once sync.Once
}

func (t *fakeTicker) C() <-chan time.Time { return t.ch }
func (t *fakeTicker) Stop()               { t.once.Do(func() { close(t.ch) }) }

type fakeClock struct {
	now    time.Time
	ticker *fakeTicker
}

func (c *fakeClock) Now() time.Time                 { return c.now }
func (c *fakeClock) NewTicker(time.Duration) Ticker { return c.ticker }

func (*fakeStore) MaterializeTaskDesktopDates(time.Time) error { return nil }
func (s *fakeStore) DeliverDocumentReminders(at time.Time, limit int) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.documentScans = append(s.documentScans, at)
	s.documentLimit = limit
	return nil
}

type fakeStore struct {
	mu            sync.Mutex
	due           []domain.DateSetting
	recipients    map[int64][]domain.User
	resolveErr    map[int64]error
	scans         int
	documentScans []time.Time
	documentLimit int
	ensured       []int64
}

func (s *fakeStore) MaterializeDateReminder(d domain.DateSetting) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.resolveErr[d.ID]; err != nil {
		return err
	}
	s.ensured = append(s.ensured, d.ID)
	return nil
}

func (s *fakeStore) CleanupDateReminderDeliveries(time.Time, int) (int, error) { return 0, nil }

func (s *fakeStore) DueDateSettings(time.Time, int) ([]domain.DateSetting, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.scans++
	return append([]domain.DateSetting(nil), s.due...), nil
}
func (s *fakeStore) ResolveDateReminderRecipients(d domain.DateSetting) ([]domain.User, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.resolveErr[d.ID]; err != nil {
		return nil, err
	}
	return append([]domain.User(nil), s.recipients[d.ID]...), nil
}
func (s *fakeStore) EnsureDateReminderDeliveries(d domain.DateSetting, _ []domain.User) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.ensured = append(s.ensured, d.ID)
	return nil
}

func TestSchedulerImmediateCatchupTicksRetriesAndCancellation(t *testing.T) {
	now := time.Date(2026, 8, 13, 9, 0, 0, 0, time.UTC)
	tick := &fakeTicker{ch: make(chan time.Time, 2)}
	store := &fakeStore{due: []domain.DateSetting{{ID: 1}, {ID: 2}}, recipients: map[int64][]domain.User{1: {{ID: 2}}, 2: {{ID: 3}}}, resolveErr: map[int64]error{1: errors.New("transient")}}
	var logged int
	s := Scheduler{Store: store, Clock: &fakeClock{now: now, ticker: tick}, Interval: time.Minute, BatchSize: 50, Logf: func(string, ...any) { logged++ }}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { defer close(done); s.Run(ctx) }()
	eventually(t, func() bool {
		store.mu.Lock()
		defer store.mu.Unlock()
		return store.scans == 1 && len(store.ensured) == 1 && len(store.documentScans) == 1 && store.documentScans[0].Equal(now) && store.documentLimit == 50
	})
	if logged != 1 {
		t.Fatalf("logged=%d want=1", logged)
	}
	store.mu.Lock()
	delete(store.resolveErr, 1)
	store.mu.Unlock()
	tick.ch <- now.Add(time.Minute)
	eventually(t, func() bool {
		store.mu.Lock()
		defer store.mu.Unlock()
		return store.scans == 2 && len(store.ensured) == 3 && len(store.documentScans) == 2 && store.documentScans[1].Equal(now.Add(time.Minute))
	})
	cancel()
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("scheduler leaked after cancel")
	}
}

func TestSchedulerIdempotentRerunDelegatesEveryDueSetting(t *testing.T) {
	tick := &fakeTicker{ch: make(chan time.Time, 1)}
	store := &fakeStore{due: []domain.DateSetting{{ID: 7}}, recipients: map[int64][]domain.User{7: {{ID: 2}}}, resolveErr: map[int64]error{}}
	s := Scheduler{Store: store, Clock: &fakeClock{now: time.Now(), ticker: tick}, Interval: time.Minute, BatchSize: 10}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go s.Run(ctx)
	eventually(t, func() bool { store.mu.Lock(); defer store.mu.Unlock(); return len(store.ensured) == 1 })
	tick.ch <- time.Now()
	eventually(t, func() bool { store.mu.Lock(); defer store.mu.Unlock(); return len(store.ensured) == 2 })
}

func eventually(t *testing.T, ok func() bool) {
	t.Helper()
	deadline := time.Now().Add(time.Second)
	for time.Now().Before(deadline) {
		if ok() {
			return
		}
		time.Sleep(time.Millisecond)
	}
	t.Fatal("condition not met")
}
