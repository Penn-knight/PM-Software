package main

import (
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"strings"

	calendarimport "project-management-system/backend/internal/calendar"
	"project-management-system/backend/internal/store"
)

func main() {
	if err := run(os.Args[1:], os.Stdout, func(dsn string) (calendarimport.Store, error) {
		return store.NewMySQLCLIStore(dsn)
	}); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func run(args []string, output io.Writer, openStore func(string) (calendarimport.Store, error)) error {
	flags := flag.NewFlagSet("sync-work-calendar", flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	file := flags.String("file", "", "reviewed official calendar manifest")
	dsn := flags.String("dsn", "", "MySQL DSN (or DATABASE_DSN)")
	dryRun := flags.Bool("dry-run", false, "show changes without writing")
	if err := flags.Parse(args); err != nil {
		return errors.New("invalid arguments")
	}
	if strings.TrimSpace(*file) == "" {
		return errors.New("-file is required")
	}
	configuredDSN := strings.TrimSpace(*dsn)
	if configuredDSN == "" {
		configuredDSN = strings.TrimSpace(os.Getenv("DATABASE_DSN"))
	}
	if configuredDSN == "" {
		return errors.New("-dsn or DATABASE_DSN is required")
	}
	input, err := os.Open(*file)
	if err != nil {
		return fmt.Errorf("open manifest: %w", err)
	}
	defer input.Close()
	var header struct {
		Year int `json:"year"`
	}
	if err := decodeManifestYear(input, &header); err != nil {
		return err
	}
	if _, err := input.Seek(0, io.SeekStart); err != nil {
		return errors.New("read manifest failed")
	}
	manifest, err := calendarimport.ParseManifest(input, header.Year)
	if err != nil {
		return err
	}
	dataStore, err := openStore(configuredDSN)
	if err != nil {
		return errors.New("open database failed")
	}
	summary, err := calendarimport.ImportManifest(dataStore, manifest, true)
	if err != nil {
		return fmt.Errorf("inspect calendar: %w", err)
	}
	fmt.Fprintln(output, summary.String())
	if *dryRun {
		return nil
	}
	_, err = calendarimport.ImportManifest(dataStore, manifest, false)
	return err
}

func decodeManifestYear(reader io.Reader, target any) error {
	decoder := json.NewDecoder(reader)
	if err := decoder.Decode(target); err != nil {
		return calendarimport.ErrInvalidManifest
	}
	return nil
}
