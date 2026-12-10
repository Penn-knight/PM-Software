package app

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"image"
	"image/color"
	"image/jpeg"
	_ "image/png"
	"strings"
	"sync"
)

const (
	maxNotificationInlineAvatarBytes = 64 * 1024
	notificationAvatarThumbMaxDim    = 96
	notificationAvatarCacheLimit     = 256
)

type notificationAvatarCache struct {
	mu      sync.Mutex
	entries map[[32]byte]string
}

func (c *notificationAvatarCache) compact(raw string) string {
	if !strings.HasPrefix(raw, "data:") || len(raw) <= maxNotificationInlineAvatarBytes {
		return raw
	}
	sum := sha256.Sum256([]byte(raw))
	c.mu.Lock()
	if cached, ok := c.entries[sum]; ok {
		c.mu.Unlock()
		return cached
	}
	c.mu.Unlock()

	compacted := shrinkInlineAvatarDataURL(raw, notificationAvatarThumbMaxDim)

	c.mu.Lock()
	if c.entries == nil {
		c.entries = make(map[[32]byte]string)
	}
	if len(c.entries) >= notificationAvatarCacheLimit {
		clear(c.entries)
	}
	c.entries[sum] = compacted
	c.mu.Unlock()
	return compacted
}

// shrinkInlineAvatarDataURL decodes a large inline PNG/JPEG data URI and scales
// it down into a small JPEG thumbnail so notification arrays never duplicate
// multi-megabyte base64 strings across every item. Non-decodable huge data URIs
// return "" so the client falls back to the deduplicated member directory.
func shrinkInlineAvatarDataURL(raw string, maxDim int) string {
	comma := strings.IndexByte(raw, ',')
	if comma <= 0 {
		return ""
	}
	header := strings.ToLower(raw[:comma])
	if !strings.HasPrefix(header, "data:image/") || !strings.Contains(header, ";base64") {
		return ""
	}
	decoded, err := base64.StdEncoding.DecodeString(strings.TrimSpace(raw[comma+1:]))
	if err != nil || len(decoded) == 0 {
		return ""
	}
	src, _, err := image.Decode(bytes.NewReader(decoded))
	if err != nil {
		return ""
	}
	bounds := src.Bounds()
	srcW, srcH := bounds.Dx(), bounds.Dy()
	if srcW <= 0 || srcH <= 0 {
		return ""
	}
	dstW, dstH := srcW, srcH
	if srcW > maxDim || srcH > maxDim {
		if srcW >= srcH {
			dstW = maxDim
			dstH = max(1, (srcH*maxDim+srcW/2)/srcW)
		} else {
			dstH = maxDim
			dstW = max(1, (srcW*maxDim+srcH/2)/srcH)
		}
	}
	dst := image.NewRGBA(image.Rect(0, 0, dstW, dstH))
	for y := 0; y < dstH; y++ {
		sy := bounds.Min.Y + y*srcH/dstH
		for x := 0; x < dstW; x++ {
			sx := bounds.Min.X + x*srcW/dstW
			r, g, b, a := src.At(sx, sy).RGBA()
			// Composite transparency over white for clean JPEG output.
			alpha := uint32(a)
			inv := 0xffff - alpha
			cr := uint8((r + inv) >> 8)
			cg := uint8((g + inv) >> 8)
			cb := uint8((b + inv) >> 8)
			dst.SetRGBA(x, y, color.RGBA{R: cr, G: cg, B: cb, A: 255})
		}
	}
	var out bytes.Buffer
	if err := jpeg.Encode(&out, dst, &jpeg.Options{Quality: 80}); err != nil {
		return ""
	}
	result := "data:image/jpeg;base64," + base64.StdEncoding.EncodeToString(out.Bytes())
	if len(result) > maxNotificationInlineAvatarBytes {
		return ""
	}
	return result
}
