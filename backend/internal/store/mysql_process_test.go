package store

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"strings"
	"testing"
	"time"
)

func TestMySQLProcessSeparatesDiagnosticsFromRows(t *testing.T) {
	rows, err := readMySQLRows(fakeMySQLCommand(t, "warning"))
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 1 || rows[0]["id"] != "7" || rows[0]["title"] != "valid result" {
		t.Fatalf("stderr corrupted result rows: %#v", rows)
	}
}

func TestMySQLProcessFailureRetainsDiagnosticAndExitError(t *testing.T) {
	rows, err := readMySQLRows(fakeMySQLCommand(t, "failure"))
	var exitErr *exec.ExitError
	if !errors.As(err, &exitErr) || exitErr.ExitCode() != 2 {
		t.Fatalf("expected process exit error, got %v", err)
	}
	if rows != nil || !strings.Contains(err.Error(), "database unavailable") {
		t.Fatalf("expected failure diagnostic and no partial rows, got rows=%v err=%v", rows, err)
	}
	if strings.Contains(err.Error(), "valid result") {
		t.Fatalf("query result leaked into diagnostic: %v", err)
	}
}

func fakeMySQLCommand(t *testing.T, mode string) *exec.Cmd {
	return fakeMySQLCommandContext(t, context.Background(), mode)
}

func fakeMySQLCommandContext(t *testing.T, ctx context.Context, mode string) *exec.Cmd {
	t.Helper()
	executable, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	cmd := exec.CommandContext(ctx, executable, "-test.run=^TestMySQLProcessHelper$")
	cmd.WaitDelay = time.Second
	cmd.Env = append(os.Environ(), "PM_MYSQL_TEST_PROCESS="+mode)
	return cmd
}

// Run the current test binary as a fake client; no database or listener is used.
func TestMySQLProcessHelper(t *testing.T) {
	mode := os.Getenv("PM_MYSQL_TEST_PROCESS")
	if mode == "" {
		return
	}
	if mode == "blocking" {
		if err := os.WriteFile(os.Getenv("PM_MYSQL_TEST_READY_FILE"), []byte("ready"), 0600); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(3)
		}
		for {
			time.Sleep(time.Minute)
		}
	}
	fmt.Fprintln(os.Stderr, "client: deprecated option warning")
	fmt.Fprintln(os.Stdout, "id\ttitle\n7\tvalid result")
	if mode == "failure" {
		fmt.Fprintln(os.Stderr, "database unavailable")
		os.Exit(2)
	}
	os.Exit(0)
}
