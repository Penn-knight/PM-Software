package app

import (
	"path/filepath"
	"testing"
)

func TestResolveUploadDirectoryUsesBackendCacheFromEitherLaunchDirectory(t *testing.T) {
	root := t.TempDir()
	backendDir := filepath.Join(root, "backend")

	fromRoot := resolveUploadDirectory(".cache/uploads", root)
	if want := filepath.Join(backendDir, ".cache", "uploads"); fromRoot != want {
		t.Fatalf("resolve from project root = %q, want %q", fromRoot, want)
	}

	fromBackend := resolveUploadDirectory(".cache/uploads", backendDir)
	if want := filepath.Join(backendDir, ".cache", "uploads"); fromBackend != want {
		t.Fatalf("resolve from backend = %q, want %q", fromBackend, want)
	}
}

func TestResolveUploadDirectoryPreservesAbsolutePath(t *testing.T) {
	absolute := filepath.Join(t.TempDir(), "uploads")
	if got := resolveUploadDirectory(absolute, filepath.Join(t.TempDir(), "backend")); got != absolute {
		t.Fatalf("resolve absolute path = %q, want %q", got, absolute)
	}
}
