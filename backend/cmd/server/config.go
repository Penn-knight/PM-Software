package main

import (
	"errors"
	"net/url"
	"os"
	"strings"

	"project-management-system/backend/internal/cache"
	"project-management-system/backend/internal/storage"
)

const (
	defaultBackendAddr = ":8080"
	defaultTokenSecret = "local-development-secret"
)

type serverConfig struct {
	Addr            string
	TokenSecret     string
	Production      bool
	PublicBaseURL   *url.URL
	DatabaseDSN     string
	RequireDatabase bool
	Redis           cache.RedisConfig
	MinIO           storage.MinIOConfig
}

func loadConfig(getenv func(string) string) (serverConfig, error) {
	config := serverConfig{
		Addr:            strings.TrimSpace(getenv("BACKEND_ADDR")),
		TokenSecret:     strings.TrimSpace(getenv("TOKEN_SECRET")),
		Production:      isProduction(getenv("APP_ENV")) || isProduction(getenv("ENV")),
		DatabaseDSN:     strings.TrimSpace(getenv("DATABASE_DSN")),
		RequireDatabase: strings.EqualFold(strings.TrimSpace(getenv("REQUIRE_DATABASE")), "true"),
		Redis: cache.RedisConfig{
			Host:     strings.TrimSpace(getenv("REDIS_HOST")),
			Port:     strings.TrimSpace(getenv("REDIS_PORT")),
			Password: strings.TrimSpace(getenv("REDIS_PASSWORD")),
		},
		MinIO: storage.MinIOConfig{
			Endpoint:  strings.TrimSpace(getenv("MINIO_ENDPOINT")),
			AccessKey: strings.TrimSpace(getenv("MINIO_ACCESS_KEY")),
			SecretKey: strings.TrimSpace(getenv("MINIO_SECRET_KEY")),
			Bucket:    strings.TrimSpace(getenv("MINIO_BUCKET")),
			UseSSL:    strings.EqualFold(strings.TrimSpace(getenv("MINIO_USE_SSL")), "true"),
		},
	}
	if config.Addr == "" {
		config.Addr = defaultBackendAddr
	}
	if address := strings.TrimSpace(getenv("PUBLIC_BASE_URL")); address != "" {
		u, err := url.Parse(address)
		if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Hostname() == "" || u.User != nil || strings.ContainsAny(address, "?#") {
			return serverConfig{}, errors.New("PUBLIC_BASE_URL must be an absolute HTTP(S) website URL without credentials, query or fragment")
		}
		if u.Path == "" {
			u.Path = "/"
		}
		config.PublicBaseURL = u
	}
	if config.TokenSecret == "" {
		config.TokenSecret = defaultTokenSecret
	}
	if config.Production && config.TokenSecret == defaultTokenSecret {
		return serverConfig{}, errors.New("TOKEN_SECRET must be set to a non-default value in production")
	}
	if (config.RequireDatabase || config.Production) && config.DatabaseDSN == "" {
		return serverConfig{}, errors.New("DATABASE_DSN is required in production or when REQUIRE_DATABASE=true")
	}
	if config.Redis.Port == "" {
		config.Redis.Port = "6379"
	}
	if config.MinIO.Bucket == "" {
		config.MinIO.Bucket = "project-management"
	}
	return config, nil
}

func isProduction(value string) bool {
	return strings.EqualFold(strings.TrimSpace(value), "production")
}

// uploadDirectory returns the local fallback upload directory path.
func uploadDirectory() string {
	if dir := strings.TrimSpace(os.Getenv("UPLOAD_DIR")); dir != "" {
		return dir
	}
	return ".cache/uploads"
}
