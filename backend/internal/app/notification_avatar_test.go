package app

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"image"
	"image/color"
	"image/png"
	"strings"
	"testing"

	"project-management-system/backend/internal/domain"
)

func TestNotificationAvatarCacheCompactsOversizedPNG(t *testing.T) {
	// Generate a noisy high-entropy PNG larger than maxNotificationInlineAvatarBytes.
	img := image.NewRGBA(image.Rect(0, 0, 400, 400))
	for y := 0; y < 400; y++ {
		for x := 0; x < 400; x++ {
			v := uint8((x*37 ^ y*53 ^ (x*y)&0xff) & 0xff)
			img.SetRGBA(x, y, color.RGBA{R: v, G: v ^ 0x55, B: v ^ 0xaa, A: 255})
		}
	}
	var pngBuf bytes.Buffer
	if err := png.Encode(&pngBuf, img); err != nil {
		t.Fatalf("encode png: %v", err)
	}
	raw := "data:image/png;base64," + base64.StdEncoding.EncodeToString(pngBuf.Bytes())
	if len(raw) <= maxNotificationInlineAvatarBytes {
		t.Fatalf("fixture png data uri too small: %d bytes", len(raw))
	}

	var cache notificationAvatarCache
	compacted := cache.compact(raw)
	if !strings.HasPrefix(compacted, "data:image/jpeg;base64,") {
		t.Fatalf("expected jpeg thumbnail data uri, got prefix %q", compacted[:min(32, len(compacted))])
	}
	if len(compacted) >= 16*1024 {
		t.Fatalf("expected compact thumbnail < 16KB, got %d bytes", len(compacted))
	}
	// Verify cached second call returns identical value.
	if second := cache.compact(raw); second != compacted {
		t.Fatalf("expected cached thumbnail to match")
	}

	// Verify 20 notifications using this actor stay tiny when JSON-encoded.
	notifications := make([]domain.Notification, 20)
	actor := &domain.NotificationActor{ID: 7, DisplayName: "alice", AvatarURL: compacted}
	for i := range notifications {
		notifications[i] = domain.Notification{ID: int64(i + 1), ActorID: 7, Actor: actor}
	}
	encoded, err := json.Marshal(notifications)
	if err != nil {
		t.Fatalf("marshal notifications: %v", err)
	}
	if len(encoded) > 256*1024 {
		t.Fatalf("expected 20 notifications JSON < 256KB, got %d bytes", len(encoded))
	}
}

func TestNotificationAvatarCacheDropsUndecodableHugeDataURIAndPreservesSmallValues(t *testing.T) {
	var cache notificationAvatarCache
	if got := cache.compact("avatar"); got != "avatar" {
		t.Fatalf("small avatar modified: %q", got)
	}
	smallData := "data:image/png;base64,AAAA"
	if got := cache.compact(smallData); got != smallData {
		t.Fatalf("small data uri modified: %q", got)
	}
	hugeWebP := "data:image/webp;base64," + strings.Repeat("A", maxNotificationInlineAvatarBytes+1024)
	if got := cache.compact(hugeWebP); got != "" {
		t.Fatalf("expected undecodable huge data uri to be omitted, got %d bytes", len(got))
	}
}
