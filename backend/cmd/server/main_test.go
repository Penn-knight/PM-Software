package main

import (
	"context"
	"errors"
	"net/http"
	"os"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestMainUsesSignalContextGracefulHTTPShutdownAndScheduler(t *testing.T) {
	raw, err := os.ReadFile("main.go")
	if err != nil {
		t.Fatal(err)
	}
	source := string(raw)
	for _, fragment := range []string{"signal.NotifyContext", "http.Server{", "server.Shutdown", "reminder.Scheduler", "runner.Run(serviceCtx)"} {
		if !strings.Contains(source, fragment) {
			t.Fatalf("main missing %q", fragment)
		}
	}
	if strings.Contains(source, "go scheduler.Run(") {
		t.Fatal("scheduler must be owned exclusively by runServices")
	}
	if strings.Contains(source, "http.ListenAndServe(") {
		t.Fatal("bare ListenAndServe remains")
	}
}

type testRunner struct{ started, stopped chan struct{} }

func (r testRunner) Run(ctx context.Context) { close(r.started); <-ctx.Done(); close(r.stopped) }

func TestRunServicesCancelsSchedulerAndGracefullyShutsHTTP(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	started := make(chan struct{})
	stopped := make(chan struct{})
	listenDone := make(chan struct{})
	var shutdowns atomic.Int32
	deps := serviceDeps{runner: testRunner{started: started, stopped: stopped}, listen: func() error { <-listenDone; return http.ErrServerClosed }, shutdown: func(context.Context) error { shutdowns.Add(1); close(listenDone); return nil }}
	done := make(chan error, 1)
	go func() { done <- runServices(ctx, deps) }()
	<-started
	cancel()
	select {
	case err := <-done:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(time.Second):
		t.Fatal("services leaked")
	}
	select {
	case <-stopped:
	default:
		t.Fatal("scheduler did not stop")
	}
	if shutdowns.Load() != 1 {
		t.Fatalf("shutdowns=%d", shutdowns.Load())
	}
}

type blockingRunner struct{ started, release, stopped chan struct{} }

func (r blockingRunner) Run(context.Context) {
	close(r.started)
	<-r.release
	close(r.stopped)
}

func TestRunServicesBoundsSchedulerShutdown(t *testing.T) {
	for _, listenFails := range []bool{false, true} {
		name := "cancellation"
		if listenFails {
			name = "listener_failure"
		}
		t.Run(name, func(t *testing.T) {
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			runner := blockingRunner{make(chan struct{}), make(chan struct{}), make(chan struct{})}
			t.Cleanup(func() { close(runner.release); <-runner.stopped })
			listenDone := make(chan struct{})
			listenFailure := errors.New("listener unavailable")
			var shutdowns atomic.Int32
			deps := serviceDeps{
				runner: runner,
				listen: func() error {
					<-runner.started
					if listenFails {
						return listenFailure
					}
					<-listenDone
					return http.ErrServerClosed
				},
				shutdown: func(context.Context) error {
					shutdowns.Add(1)
					close(listenDone)
					return nil
				},
				shutdownTimeout: 25 * time.Millisecond,
			}
			done := make(chan error, 1)
			go func() { done <- runServices(ctx, deps) }()
			<-runner.started
			if !listenFails {
				cancel()
			}
			select {
			case err := <-done:
				if !errors.Is(err, context.DeadlineExceeded) || !strings.Contains(err.Error(), "reminder scheduler") {
					t.Fatalf("expected scheduler shutdown timeout, got %v", err)
				}
				if listenFails && !errors.Is(err, listenFailure) {
					t.Fatalf("lost listener failure: %v", err)
				}
			case <-time.After(time.Second):
				t.Fatal("scheduler blocked service shutdown")
			}
			wantShutdowns := int32(1)
			if listenFails {
				wantShutdowns = 0
			}
			if shutdowns.Load() != wantShutdowns {
				t.Fatalf("HTTP shutdown count=%d, want %d", shutdowns.Load(), wantShutdowns)
			}
		})
	}
}

func TestRunServicesBoundsHTTPStopAfterShutdownFailure(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	started, stopped := make(chan struct{}), make(chan struct{})
	listenRelease := make(chan struct{})
	t.Cleanup(func() { close(listenRelease) })
	shutdownFailure := errors.New("HTTP drain failed")
	deps := serviceDeps{
		runner: testRunner{started: started, stopped: stopped},
		listen: func() error { <-listenRelease; return http.ErrServerClosed },
		shutdown: func(context.Context) error {
			return shutdownFailure
		},
		shutdownTimeout: 25 * time.Millisecond,
	}
	done := make(chan error, 1)
	go func() { done <- runServices(ctx, deps) }()
	<-started
	cancel()
	select {
	case err := <-done:
		if !errors.Is(err, context.DeadlineExceeded) || !errors.Is(err, shutdownFailure) {
			t.Fatalf("expected drain failure and listener timeout, got %v", err)
		}
	case <-time.After(time.Second):
		t.Fatal("HTTP listener blocked service shutdown")
	}
}

func TestRunServicesCleansDatabaseAfterHTTPDrain(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	runner := blockingRunner{make(chan struct{}), make(chan struct{}), make(chan struct{})}
	drainStarted, drainRelease := make(chan struct{}), make(chan struct{})
	listenDone, cleanupCalled := make(chan struct{}), make(chan struct{})
	var drained atomic.Bool
	deps := serviceDeps{
		runner: runner,
		listen: func() error { <-listenDone; return http.ErrServerClosed },
		shutdown: func(context.Context) error {
			close(drainStarted)
			<-drainRelease
			drained.Store(true)
			close(listenDone)
			return nil
		},
		shutdownStore: func(ctx context.Context) error {
			if !drained.Load() {
				return errors.New("database canceled before HTTP drain")
			}
			if _, bounded := ctx.Deadline(); !bounded {
				return errors.New("database cleanup has no deadline")
			}
			close(cleanupCalled)
			close(runner.release)
			<-runner.stopped
			return nil
		},
	}
	done := make(chan error, 1)
	go func() { done <- runServices(ctx, deps) }()
	<-runner.started
	cancel()
	<-drainStarted
	select {
	case <-cleanupCalled:
		t.Fatal("database cleanup interrupted HTTP draining")
	default:
	}
	close(drainRelease)
	select {
	case err := <-done:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(time.Second):
		t.Fatal("database cleanup did not release scheduler shutdown")
	}
	select {
	case <-cleanupCalled:
	default:
		t.Fatal("owned database processes were not cleaned up")
	}
}

func TestRunServicesGivesDatabaseCleanupItsOwnBudgetAfterDrainTimeout(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	started, stopped, listenDone := make(chan struct{}), make(chan struct{}), make(chan struct{})
	var cleanupCalled atomic.Bool
	cleanupFailure := errors.New("database cleanup failed")
	deps := serviceDeps{
		runner: testRunner{started: started, stopped: stopped},
		listen: func() error { <-listenDone; return http.ErrServerClosed },
		shutdown: func(ctx context.Context) error {
			<-ctx.Done()
			close(listenDone)
			return ctx.Err()
		},
		shutdownStore: func(ctx context.Context) error {
			if ctx.Err() != nil {
				return errors.New("database cleanup inherited expired HTTP deadline")
			}
			cleanupCalled.Store(true)
			return cleanupFailure
		},
		shutdownTimeout: 10 * time.Millisecond,
	}
	done := make(chan error, 1)
	go func() { done <- runServices(ctx, deps) }()
	<-started
	cancel()
	select {
	case err := <-done:
		if !cleanupCalled.Load() || !errors.Is(err, cleanupFailure) || !errors.Is(err, context.DeadlineExceeded) {
			t.Fatalf("cleanup did not run with fresh budget / preserve errors: %v", err)
		}
	case <-time.After(time.Second):
		t.Fatal("cleanup after HTTP timeout did not complete")
	}
}
