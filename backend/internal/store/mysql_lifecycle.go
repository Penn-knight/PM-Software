package store

import (
	"context"
	"sync"
)

// Track only queries owned by this store; never discover or kill other processes.
type mysqlQueryLifecycle struct {
	mu      sync.Mutex
	nextID  uint64
	active  map[uint64]context.CancelFunc
	closing bool
	done    chan struct{}
}

func (queries *mysqlQueryLifecycle) register(cancel context.CancelFunc) (func(), error) {
	queries.mu.Lock()
	defer queries.mu.Unlock()
	if queries.closing {
		return nil, context.Canceled
	}
	if queries.active == nil {
		queries.active = make(map[uint64]context.CancelFunc)
	}
	queries.nextID++
	id := queries.nextID
	queries.active[id] = cancel
	return func() {
		queries.mu.Lock()
		defer queries.mu.Unlock()
		if _, active := queries.active[id]; !active {
			return
		}
		delete(queries.active, id)
		if queries.closing && len(queries.active) == 0 {
			close(queries.done)
		}
	}, nil
}

// Shutdown cancels queued/running CLI queries and waits for their process Wait
// calls to complete. Call it only after HTTP requests have finished draining.
func (store *MySQLCLIStore) Shutdown(ctx context.Context) error {
	queries := &store.queries
	queries.mu.Lock()
	var cancels []context.CancelFunc
	if !queries.closing {
		queries.closing = true
		queries.done = make(chan struct{})
		for _, cancel := range queries.active {
			cancels = append(cancels, cancel)
		}
		if len(queries.active) == 0 {
			close(queries.done)
		}
	}
	done := queries.done
	queries.mu.Unlock()
	for _, cancel := range cancels {
		cancel()
	}
	select {
	case <-done:
		return nil
	case <-ctx.Done():
		select {
		case <-done:
			return nil
		default:
			return ctx.Err()
		}
	}
}
