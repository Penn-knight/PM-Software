package app

import (
	"bytes"
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
)

func TestFeishuSocketLocalMessageAndShutdown(t *testing.T) {
	t.Run("acknowledged", func(t *testing.T) { checkFeishuSocketDelivery(t, http.StatusOK) })
	t.Run("retry requested", func(t *testing.T) { checkFeishuSocketDelivery(t, http.StatusInternalServerError) })
}

func checkFeishuSocketDelivery(t *testing.T, wantCode int) {
	ctx, cancel := context.WithTimeout(t.Context(), 8*time.Second)
	const payload = `{"schema":"2.0","header":{"event_type":"im.message.receive_v1","app_id":"cli_local"},"event":{"message":{"message_id":"om_local"}}}`
	ack := make(chan error, 1)
	releaseHandler := make(chan struct{})
	mux := http.NewServeMux()
	server := httptest.NewTLSServer(mux)
	defer server.Close()
	defer cancel()
	mux.HandleFunc("POST /callback/ws/endpoint", func(w http.ResponseWriter, r *http.Request) {
		var auth struct{ AppID, AppSecret string }
		if json.NewDecoder(r.Body).Decode(&auth) != nil || auth.AppID != "cli_local" || auth.AppSecret != "fixture" {
			http.Error(w, "invalid fixture credentials", http.StatusForbidden)
			return
		}
		fmt.Fprintf(w, `{"code":0,"data":{"URL":"%s/local?service_id=1"}}`, strings.Replace(server.URL, "https:", "wss:", 1))
	})
	mux.HandleFunc("GET /local", func(w http.ResponseWriter, r *http.Request) {
		conn, err := websocket.Accept(w, r, nil)
		if err != nil {
			ack <- err
			return
		}
		defer conn.CloseNow()
		var zero uint64
		var one int32 = 1
		frame := feishuSocketFrame{SeqID: &zero, LogID: &zero, Service: &one, Method: &one, Payload: []byte(payload)}
		frame.addHeader("type", "event")
		frame.addHeader("message_id", "om_local")
		frame.addHeader("sum", "0")
		data, err := frame.bytes()
		if err == nil {
			err = conn.Write(ctx, websocket.MessageBinary, data)
		}
		pings := 0
		for err == nil {
			_, data, err = conn.Read(ctx)
			if err != nil {
				break
			}
			var reply feishuSocketFrame
			if err = reply.decode(data); err != nil {
				break
			}
			if *reply.Method == 0 {
				pings++
				if pings == 1 {
					// The reader must apply the new heartbeat even while a command is running.
					reply.Headers = nil
					reply.addHeader("type", "pong")
					reply.Payload = []byte(`{"PingInterval":1}`)
					data, err = reply.bytes()
					if err == nil {
						err = conn.Write(ctx, websocket.MessageBinary, data)
					}
				}
				if pings == 2 {
					close(releaseHandler)
				}
				continue
			}
			var result struct{ Code int }
			if err = json.Unmarshal(reply.Payload, &result); err == nil && result.Code != wantCode {
				err = fmt.Errorf("unexpected acknowledgement %d", result.Code)
			}
			ack <- err
			<-ctx.Done()
			return
		}
		ack <- err
	})
	stopped := make(chan error, 1)
	received := make(chan string, 1)
	go func() {
		stopped <- runFeishuSocketAt(ctx, server.URL+"/callback/ws/endpoint", server.Client(), "cli_local", "fixture", func(worker context.Context, event []byte) error {
			received <- string(event)
			if wantCode != http.StatusOK {
				return errors.New("test handler failed")
			}
			select {
			case <-releaseHandler:
				return nil
			case <-worker.Done():
				return worker.Err()
			}
		})
	}()
	select {
	case err := <-ack:
		if err != nil {
			t.Fatal(err)
		}
	case err := <-stopped:
		t.Fatalf("socket exited before acknowledgement: %v", err)
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
	select {
	case got := <-received:
		if got != payload {
			t.Fatal("socket did not preserve the original event")
		}
	default:
		t.Fatal("event acknowledged without delivering it")
	}
	cancel()
	select {
	case err := <-stopped:
		if !errors.Is(err, context.Canceled) {
			t.Fatal(err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("socket worker did not stop after cancellation")
	}
}

func TestFeishuSocketOfficialPingFrame(t *testing.T) {
	// ws.NewPingFrame(1).Marshal() in Feishu's Go SDK v3.14.0.
	raw, err := hex.DecodeString("08001000180120002a0c0a0474797065120470696e6732003a004a00")
	if err != nil {
		t.Fatal(err)
	}
	var frame feishuSocketFrame
	if err := frame.decode(raw); err != nil || *frame.Method != 0 || *frame.Service != 1 || frame.header("type") != "ping" {
		t.Fatalf("incompatible Feishu control frame: %v", err)
	}
	encoded, err := frame.bytes()
	if err != nil || !bytes.Equal(raw, encoded) {
		t.Fatal("lost envelope fields in Feishu frame")
	}
}

func TestFeishuSocketBootstrapKeepsCredentialsAtEndpoint(t *testing.T) {
	for _, tc := range []struct {
		name   string
		status int
		body   string
	}{
		{"redirect", http.StatusTemporaryRedirect, ""},
		{"rejected", http.StatusOK, `{"code":403,"msg":"private-test-value"}`},
		{"wrong protocol", http.StatusOK, `{"code":0,"data":{"URL":"ws://elsewhere.invalid/?ticket=private-test-value"}}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			client := &http.Client{Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
				if req.URL.String() != feishuSocketBootstrapURL {
					t.Fatal("unexpected request outside the authentication endpoint")
				}
				return &http.Response{
					StatusCode: tc.status,
					Header:     http.Header{"Location": []string{"https://elsewhere.invalid/"}},
					Body:       io.NopCloser(strings.NewReader(tc.body)),
					Request:    req,
				}, nil
			})}
			err := runFeishuSocketAt(t.Context(), feishuSocketBootstrapURL, client, "app", "private-test-value", nil)
			if err == nil || strings.Contains(err.Error(), "private-test-value") {
				t.Fatal("expected a sanitized handshake failure")
			}
		})
	}
}

func TestFeishuSocketFragments(t *testing.T) {
	parts := make(feishuFragments)
	now := time.Now()
	for range 2 {
		if b, err := parts.add("msg", 2, 1, []byte("second"), now); b != nil || err != nil {
			t.Fatal("partial or duplicate event piece was dispatched")
		}
	}
	if got, err := parts.add("msg", 2, 0, []byte("first"), now); string(got) != "firstsecond" || err != nil || len(parts) != 0 {
		t.Fatal("message pieces did not join in sequence")
	}
	_, _ = parts.add("msg", 2, 0, []byte("stale"), now)
	if b, err := parts.add("msg", 2, 1, []byte("next"), now.Add(time.Minute)); err != nil || b != nil {
		t.Fatal("expired fragment was reused")
	}
}
