package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"project-management-system/backend/internal/app"
	"project-management-system/backend/internal/auth"
	"project-management-system/backend/internal/cache"
	"project-management-system/backend/internal/database"
	"project-management-system/backend/internal/reminder"
	"project-management-system/backend/internal/storage"
	"project-management-system/backend/internal/store"
)

func main() {
	config, err := loadConfig(os.Getenv)
	if err != nil {
		log.Fatal(err)
	}

	// Initialize Redis (optional)
	var redisClient *cache.RedisClient
	if config.Redis.Host != "" {
		redisClient, err = cache.ConnectRedis(config.Redis)
		if err != nil {
			log.Printf("WARNING: Redis unavailable (%v), continuing without cache", err)
			redisClient = nil
		} else {
			log.Println("Redis connected successfully")
			defer redisClient.Close()
		}
	}

	// Initialize MinIO (optional)
	var minioClient *storage.MinIOClient
	if config.MinIO.Endpoint != "" {
		minioClient, err = storage.ConnectMinIO(config.MinIO)
		if err != nil {
			log.Printf("WARNING: MinIO unavailable (%v), falling back to local storage", err)
			minioClient = nil
		} else {
			log.Println("MinIO connected successfully")
		}
	}

	// Initialize data store
	dataStore := store.Store(store.NewMemoryStore())
	if dsn := config.DatabaseDSN; dsn != "" {
		if err := database.ApplyMySQLMigrations(dsn, database.MigrationPath()); err != nil {
			log.Fatalf("mysql migration failed: %v", err)
		}
		mysqlStore, err := store.NewMySQLCLIStore(dsn)
		if err != nil {
			log.Fatalf("mysql store failed: %v", err)
		}
		dataStore = mysqlStore
		log.Println("MySQL migrations applied; runtime data store is MySQL CLI mode")
	}

	appServer := app.New(dataStore, auth.NewTokenService(config.TokenSecret), app.DefaultFrontendDir(), redisClient, minioClient, app.WithPublicBaseURL(config.PublicBaseURL))
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	scheduler := reminder.Scheduler{Store: dataStore, Interval: time.Minute, BatchSize: 100}
	server := &http.Server{
		Addr: config.Addr, Handler: appServer.Routes(),
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       60 * time.Second,
	}
	var shutdownStore func(context.Context) error
	if managed, ok := dataStore.(interface{ Shutdown(context.Context) error }); ok {
		shutdownStore = managed.Shutdown
	}
	log.Printf("project management API listening on http://localhost%s", config.Addr)
	if err := runServices(ctx, serviceDeps{runner: scheduler, groupBots: appServer.RunGroupBots, listen: server.ListenAndServe, shutdown: server.Shutdown, shutdownStore: shutdownStore}); err != nil {
		log.Fatal(err)
	}
}

type backgroundRunner interface{ Run(context.Context) }
type serviceDeps struct {
	runner          backgroundRunner
	groupBots       func(context.Context)
	listen          func() error
	shutdown        func(context.Context) error
	shutdownStore   func(context.Context) error
	shutdownTimeout time.Duration
}

func runServices(ctx context.Context, deps serviceDeps) error {
	serviceCtx, cancelServices := context.WithCancel(ctx)
	defer cancelServices()
	schedulerDone := make(chan struct{})
	go func() {
		defer close(schedulerDone)
		if deps.groupBots != nil {
			botsDone := make(chan struct{})
			go func() { defer close(botsDone); deps.groupBots(serviceCtx) }()
			defer func() { <-botsDone }()
		}
		deps.runner.Run(serviceCtx)
	}()
	serveErr := make(chan error, 1)
	go func() { serveErr <- deps.listen() }()
	var serviceErrors []error
	serverStopped := false
	select {
	case err := <-serveErr:
		serverStopped = true
		if err != nil && err != http.ErrServerClosed {
			serviceErrors = append(serviceErrors, err)
		}
	case <-ctx.Done():
	}
	// The same deadline covers HTTP draining and the scheduler. Store operations
	// may still be in flight when cancellation arrives, so never wait indefinitely.
	cancelServices()
	shutdownTimeout := deps.shutdownTimeout
	if shutdownTimeout <= 0 {
		shutdownTimeout = 10 * time.Second
	}
	shutdownCtx, cancel := context.WithTimeout(context.Background(), shutdownTimeout)
	defer cancel()
	if !serverStopped {
		if err := deps.shutdown(shutdownCtx); err != nil {
			log.Printf("HTTP shutdown failed: %v", err)
			serviceErrors = append(serviceErrors, err)
		}
	}
	// Do not cancel database work while HTTP requests are still draining. Once
	// draining finishes or expires, cancel and reap this store's CLI processes.
	if deps.shutdownStore != nil {
		cleanupCtx, cancelCleanup := context.WithTimeout(context.Background(), 2*time.Second)
		if err := deps.shutdownStore(cleanupCtx); err != nil {
			log.Printf("database process cleanup failed: %v", err)
			serviceErrors = append(serviceErrors, fmt.Errorf("database process cleanup: %w", err))
		}
		cancelCleanup()
	}
	select {
	case <-schedulerDone:
	case <-shutdownCtx.Done():
		select {
		case <-schedulerDone:
		default:
			err := fmt.Errorf("reminder scheduler did not stop before shutdown deadline: %w", shutdownCtx.Err())
			log.Print(err)
			serviceErrors = append(serviceErrors, err)
		}
	}
	if !serverStopped {
		select {
		case err := <-serveErr:
			if err != nil && err != http.ErrServerClosed {
				serviceErrors = append(serviceErrors, err)
			}
		case <-shutdownCtx.Done():
			select {
			case err := <-serveErr:
				if err != nil && err != http.ErrServerClosed {
					serviceErrors = append(serviceErrors, err)
				}
			default:
				err := fmt.Errorf("HTTP server did not stop before shutdown deadline: %w", shutdownCtx.Err())
				log.Print(err)
				serviceErrors = append(serviceErrors, err)
			}
		}
	}
	return errors.Join(serviceErrors...)
}
