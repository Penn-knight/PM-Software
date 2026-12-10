package store

import (
	"bytes"
	"context"
	"fmt"
	"log"
	"os/exec"
	"strings"
	"time"

	"project-management-system/backend/internal/database"
)

func (store *MySQLCLIStore) command(sql string) *exec.Cmd {
	return store.commandContext(context.Background(), sql)
}

func (store *MySQLCLIStore) commandContext(ctx context.Context, sql string) *exec.Cmd {
	args := []string{
		"-h", store.config.Host,
		"-P", store.config.Port,
		"-u", store.config.User,
		"--default-character-set=utf8mb4",
		"--max-allowed-packet=64M",
		"--connect-timeout=5",
		"--batch",
		"-D", store.config.Database,
	}
	cmd := exec.CommandContext(ctx, store.mysqlPath, args...)
	cmd.WaitDelay = time.Second
	cmd.Env = database.MySQLCommandEnv(store.config.Password)
	cmd.Stdin = strings.NewReader(sql)
	return cmd
}

// Each CLI query creates a process and connection. Bound bursts from simultaneous page loads.
var mysqlQuerySlots = make(chan struct{}, 8)

func (store *MySQLCLIStore) queryRows(sql string) ([]map[string]string, error) {
	return store.queryRowsContext(context.Background(), sql)
}

func (store *MySQLCLIStore) queryRowsContext(parent context.Context, sql string) ([]map[string]string, error) {
	return store.runQueryContext(parent, func(ctx context.Context) ([]map[string]string, error) {
		return readMySQLRows(store.commandContext(ctx, sql))
	})
}

func (store *MySQLCLIStore) runQueryContext(parent context.Context, execute func(context.Context) ([]map[string]string, error)) ([]map[string]string, error) {
	ctx, cancel := context.WithTimeout(parent, 30*time.Second)
	defer cancel()
	finished, err := store.queries.register(cancel)
	if err != nil {
		return nil, err
	}
	defer finished()
	select {
	case mysqlQuerySlots <- struct{}{}:
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	defer func() { <-mysqlQuerySlots }()
	rows, err := execute(ctx)
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	if err != nil {
		log.Printf("mysql query process failed: %v", err)
		return nil, err
	}
	return rows, nil
}

func readMySQLRows(cmd *exec.Cmd) ([]map[string]string, error) {
	// Client warnings are diagnostics, never part of the tab-separated result set.
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	output, err := cmd.Output()
	if err != nil {
		return nil, fmt.Errorf("%w: %s", err, strings.TrimSpace(stderr.String()))
	}
	return parseTSVRows(string(output)), nil
}
