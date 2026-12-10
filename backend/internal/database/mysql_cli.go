package database

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

type MySQLConfig struct {
	User     string
	Password string
	Host     string
	Port     string
	Database string
}

func ApplyMySQLMigrations(dsn string, migrationPath string) error {
	config, err := ParseMySQLDSN(dsn)
	if err != nil {
		return err
	}
	mysqlPath, err := FindMySQLClient()
	if err != nil {
		return err
	}
	raw, err := os.ReadFile(migrationPath)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()
	cmd := newMySQLCommandContext(ctx, mysqlPath, config, migrationSQL(raw))
	err = runMySQLCommand(cmd)
	if ctx.Err() != nil {
		return fmt.Errorf("mysql migration: %w", ctx.Err())
	}
	return err
}

func migrationSQL(raw []byte) string {
	seed := "1"
	if strings.EqualFold(strings.TrimSpace(os.Getenv("APP_ENV")), "production") || strings.EqualFold(strings.TrimSpace(os.Getenv("ENV")), "production") {
		seed = "0"
	}
	return "SET @pm_seed_demo_data = " + seed + ";\n" + string(raw)
}

func ParseMySQLDSN(dsn string) (MySQLConfig, error) {
	if strings.TrimSpace(dsn) == "" {
		return MySQLConfig{}, errors.New("DATABASE_DSN is required")
	}
	pattern := regexp.MustCompile(`^([^:]+):([^@]*)@tcp\(([^)]+)\)/([^?]+)`)
	matches := pattern.FindStringSubmatch(dsn)
	if len(matches) != 5 {
		return MySQLConfig{}, errors.New("DATABASE_DSN must look like user:password@tcp(host:port)/database")
	}
	host, port, err := net.SplitHostPort(matches[3])
	if err != nil {
		return MySQLConfig{}, err
	}
	databaseName, err := url.PathUnescape(matches[4])
	if err != nil {
		return MySQLConfig{}, err
	}
	if databaseName == "" {
		return MySQLConfig{}, errors.New("database name is required")
	}
	return MySQLConfig{
		User:     matches[1],
		Password: matches[2],
		Host:     host,
		Port:     port,
		Database: databaseName,
	}, nil
}

func FindMySQLClient() (string, error) {
	candidates := []string{
		os.Getenv("MYSQL_CLIENT"),
		"D:\\MySQL\\bin\\mysql.exe",
		"C:\\Program Files\\MySQL\\MySQL Server 8.0\\bin\\mysql.exe",
	}
	for _, candidate := range candidates {
		if candidate == "" {
			continue
		}
		if info, err := os.Stat(candidate); err == nil && !info.IsDir() {
			return candidate, nil
		}
	}
	if path, err := exec.LookPath("mysql"); err == nil {
		return path, nil
	}
	return "", errors.New("mysql client not found; set MYSQL_CLIENT to mysql.exe")
}

func MigrationPath() string {
	candidates := []string{
		filepath.Join("..", "migrations", "001_initial_schema.sql"),
		filepath.Join("backend", "migrations", "001_initial_schema.sql"),
		filepath.Join("migrations", "001_initial_schema.sql"),
	}
	for _, candidate := range candidates {
		if _, err := os.Stat(candidate); err == nil {
			return candidate
		}
	}
	return filepath.Join("..", "migrations", "001_initial_schema.sql")
}

func MySQLCommandEnv(password string) []string {
	return mysqlCommandEnv(os.Environ(), password)
}

func mysqlCommandEnv(base []string, password string) []string {
	env := make([]string, 0, len(base)+1)
	for _, entry := range base {
		if strings.HasPrefix(strings.ToUpper(entry), "MYSQL_PWD=") {
			continue
		}
		env = append(env, entry)
	}
	if password != "" {
		env = append(env, "MYSQL_PWD="+password)
	}
	return env
}

func MySQLArgs(config MySQLConfig, selectDatabase bool) []string {
	args := []string{
		"-h", config.Host,
		"-P", config.Port,
		"-u", config.User,
		"--default-character-set=utf8mb4",
	}
	if selectDatabase {
		args = append(args, "-D", config.Database)
	}
	return args
}

func newMySQLCommand(mysqlPath string, config MySQLConfig, sql string) *exec.Cmd {
	return newMySQLCommandContext(context.Background(), mysqlPath, config, sql)
}

func newMySQLCommandContext(ctx context.Context, mysqlPath string, config MySQLConfig, sql string) *exec.Cmd {
	args := append(MySQLArgs(config, true), "--connect-timeout=5")
	cmd := exec.CommandContext(ctx, mysqlPath, args...)
	cmd.WaitDelay = time.Second
	cmd.Env = MySQLCommandEnv(config.Password)
	cmd.Stdin = strings.NewReader(sql)
	return cmd
}

func newMigrationCommand(mysqlPath string, config MySQLConfig, raw []byte) *exec.Cmd {
	return newMySQLCommand(mysqlPath, config, migrationSQL(raw))
}

func runMySQLCommand(cmd *exec.Cmd) error {
	output, err := cmd.CombinedOutput()
	if err != nil {
		return fmt.Errorf("mysql migration failed: %w: %s", err, strings.TrimSpace(string(output)))
	}
	return nil
}
