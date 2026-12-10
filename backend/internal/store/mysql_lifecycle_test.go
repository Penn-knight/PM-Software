package store

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"
)

func startBlockingMySQLQuery(t *testing.T, store *MySQLCLIStore) (*exec.Cmd, <-chan error) {
	t.Helper()
	readyFile := filepath.Join(t.TempDir(), "client-ready")
	executable, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	parent, cancel := context.WithCancel(context.Background())
	t.Cleanup(func() {
		cancel()
		ctx, cancelCleanup := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancelCleanup()
		if err := store.Shutdown(ctx); err != nil {
			t.Errorf("fake process cleanup: %v", err)
		}
	})
	started := make(chan *exec.Cmd, 1)
	done := make(chan error, 1)
	go func() {
		_, err := store.runQueryContext(parent, func(ctx context.Context) ([]map[string]string, error) {
			cmd := exec.CommandContext(ctx, executable, "-test.run=^TestMySQLProcessHelper$")
			cmd.WaitDelay = time.Second
			cmd.Env = append(os.Environ(), "PM_MYSQL_TEST_PROCESS=blocking", "PM_MYSQL_TEST_READY_FILE="+readyFile)
			started <- cmd
			return readMySQLRows(cmd)
		})
		done <- err
	}()
	var cmd *exec.Cmd
	select {
	case cmd = <-started:
	case <-time.After(5 * time.Second):
		t.Fatal("fake query did not start")
	}
	deadline := time.Now().Add(5 * time.Second)
	for {
		if _, err := os.Stat(readyFile); err == nil {
			return cmd, done
		}
		select {
		case err := <-done:
			t.Fatalf("fake client exited before cancellation: %v", err)
		default:
		}
		if time.Now().After(deadline) {
			t.Fatal("fake client did not report readiness")
		}
		time.Sleep(5 * time.Millisecond)
	}
}

func TestMySQLShutdownCancelsAndReapsOnlyOwnedProcesses(t *testing.T) {
	first, second := &MySQLCLIStore{}, &MySQLCLIStore{}
	firstProcess, firstDone := startBlockingMySQLQuery(t, first)
	secondProcess, secondDone := startBlockingMySQLQuery(t, second)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := first.Shutdown(ctx); err != nil {
		t.Fatal(err)
	}
	if err := <-firstDone; !errors.Is(err, context.Canceled) {
		t.Fatalf("first query returned %v, want cancellation", err)
	}
	if firstProcess.ProcessState == nil {
		t.Fatal("shutdown returned before the process was waited/reaped")
	}
	select {
	case err := <-secondDone:
		t.Fatalf("shutdown canceled another store's query: %v", err)
	default:
	}
	if err := second.Shutdown(ctx); err != nil {
		t.Fatal(err)
	}
	if err := <-secondDone; !errors.Is(err, context.Canceled) || secondProcess.ProcessState == nil {
		t.Fatalf("second process was not canceled/reaped: err=%v state=%v", err, secondProcess.ProcessState)
	}
	if _, err := first.queryRowsContext(context.Background(), "SELECT 1"); !errors.Is(err, context.Canceled) {
		t.Fatalf("closed store accepted a query: %v", err)
	}
	if err := first.Shutdown(ctx); err != nil {
		t.Fatalf("repeat shutdown failed: %v", err)
	}
}

func TestMySQLShutdownCancelsQueuedQueries(t *testing.T) {
	for i := 0; i < cap(mysqlQuerySlots); i++ {
		mysqlQuerySlots <- struct{}{}
	}
	defer func() {
		for i := 0; i < cap(mysqlQuerySlots); i++ {
			<-mysqlQuerySlots
		}
	}()
	store := &MySQLCLIStore{}
	done := make(chan error, 1)
	go func() {
		_, err := store.queryRowsContext(context.Background(), "SELECT 1")
		done <- err
	}()
	deadline := time.Now().Add(time.Second)
	for {
		store.queries.mu.Lock()
		registered := len(store.queries.active) == 1
		store.queries.mu.Unlock()
		if registered {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("query was not registered while queued")
		}
		time.Sleep(time.Millisecond)
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	if err := store.Shutdown(ctx); err != nil {
		t.Fatal(err)
	}
	if err := <-done; !errors.Is(err, context.Canceled) {
		t.Fatalf("queued query returned %v, want cancellation", err)
	}
}

func TestMySQLShutdownWaitsForCompletionAndHonorsDeadline(t *testing.T) {
	store := &MySQLCLIStore{}
	canceled := make(chan struct{})
	finished, err := store.queries.register(func() { close(canceled) })
	if err != nil {
		t.Fatal(err)
	}
	defer finished()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Millisecond)
	defer cancel()
	if err := store.Shutdown(ctx); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("shutdown returned before query completion: %v", err)
	}
	select {
	case <-canceled:
	default:
		t.Fatal("shutdown did not cancel the active query")
	}
	finished()
	if err := store.Shutdown(context.Background()); err != nil {
		t.Fatalf("completed query did not release shutdown: %v", err)
	}
}
