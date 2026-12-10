package app

import (
	"testing"

	"project-management-system/backend/internal/auth"
	"project-management-system/backend/internal/store"
)

func TestFeishuSocketStartsBeforeGroupBinding(t *testing.T) {
	data := store.NewMemoryStore()
	keys := auth.NewTokenService("local-test-key")
	sealed, err := keys.SealIntegrationSecret("1/fs_app_secret", "test-credential")
	if err != nil {
		t.Fatal(err)
	}
	app := &App{store: data, tokens: keys}
	update := func(fields map[string]string) groupSocketBot {
		t.Helper()
		if err := data.PatchProjectAPISettings(1, fields); err != nil {
			t.Fatal(err)
		}
		bots, err := app.groupSocketSettings("feishu")
		if err != nil {
			t.Fatal(err)
		}
		return bots["app"]
	}
	if bot := update(map[string]string{"fs_enabled": "1", "fs_app_id": "app", "fs_app_secret": sealed}); bot.secret != "" {
		t.Fatal("legacy HTTP integration started a socket")
	}
	if bot := update(map[string]string{"fs_transport": "long_connection"}); bot.secret != "test-credential" || len(bot.routes) != 0 {
		t.Fatal("unbound credentials must allow Feishu to verify the subscription")
	}
	if bot := update(map[string]string{"fs_room_id": "room", "fs_sender_id": "sender"}); bot.routes[groupSocketRoute{"room", "sender"}] != 1 {
		t.Fatal("saved group binding was not picked up")
	}
	if bot := update(map[string]string{"fs_enabled": ""}); bot.secret != "" {
		t.Fatal("disabled connection still active")
	}
}
