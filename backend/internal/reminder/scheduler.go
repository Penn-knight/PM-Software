package reminder

import (
	"context"
	"log"
	"time"

	"project-management-system/backend/internal/domain"
)

type Store interface {
	DeliverDocumentReminders(time.Time, int) error
	MaterializeTaskDesktopDates(time.Time) error
	DueDateSettings(now time.Time, limit int) ([]domain.DateSetting, error)
	ResolveDateReminderRecipients(setting domain.DateSetting) ([]domain.User, error)
	EnsureDateReminderDeliveries(setting domain.DateSetting, recipients []domain.User) error
	MaterializeDateReminder(setting domain.DateSetting) error
	CleanupDateReminderDeliveries(now time.Time, limit int) (int, error)
}

type Ticker interface {
	C() <-chan time.Time
	Stop()
}
type Clock interface {
	Now() time.Time
	NewTicker(time.Duration) Ticker
}

type Scheduler struct {
	Store     Store
	Clock     Clock
	Interval  time.Duration
	BatchSize int
	Logf      func(string, ...any)
}

func (s Scheduler) Run(ctx context.Context) {
	if s.Store == nil {
		return
	}
	clock := s.Clock
	if clock == nil {
		clock = realClock{}
	}
	interval := s.Interval
	if interval <= 0 {
		interval = time.Minute
	}
	batch := s.BatchSize
	if batch <= 0 {
		batch = 100
	}
	logger := s.Logf
	if logger == nil {
		logger = log.Printf
	}
	s.scan(ctx, clock.Now(), batch, logger)
	ticker := clock.NewTicker(interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case now, ok := <-ticker.C():
			if !ok {
				return
			}
			s.scan(ctx, now, batch, logger)
		}
	}
}

func (s Scheduler) scan(ctx context.Context, now time.Time, batch int, logf func(string, ...any)) {
	if ctx.Err() != nil {
		return
	}
	if err := s.Store.DeliverDocumentReminders(now, batch); err != nil {
		logf("document reminder scan failed: %v", err)
	}
	if err := s.Store.MaterializeTaskDesktopDates(now); err != nil {
		logf("task desktop reminder scan failed: %v", err)
	}
	if _, err := s.Store.CleanupDateReminderDeliveries(now, batch); err != nil {
		logf("date reminder cleanup failed: %v", err)
	}
	settings, err := s.Store.DueDateSettings(now, batch)
	if err != nil {
		logf("date reminder scan failed: %v", err)
		return
	}
	for _, setting := range settings {
		if ctx.Err() != nil {
			return
		}
		if err := s.Store.MaterializeDateReminder(setting); err != nil {
			logf("date reminder deliveries setting=%d: %v", setting.ID, err)
		}
	}
}

type realClock struct{}

func (realClock) Now() time.Time                   { return time.Now() }
func (realClock) NewTicker(d time.Duration) Ticker { return realTicker{time.NewTicker(d)} }

type realTicker struct{ ticker *time.Ticker }

func (t realTicker) C() <-chan time.Time { return t.ticker.C }
func (t realTicker) Stop()               { t.ticker.Stop() }
