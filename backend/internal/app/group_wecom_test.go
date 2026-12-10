package app

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
	"project-management-system/backend/internal/auth"
	"project-management-system/backend/internal/store"
)

type wecomProjects struct {
	store.Store
	settings map[int64]map[string]string
}

func (s wecomProjects) GroupBotProjectIDs(string) ([]int64, error) { return []int64{1, 2, 3}, nil }
func (s wecomProjects) ProjectAPISettings(id int64) (map[string]string, error) {
	return s.settings[id], nil
}

func TestWecomOneConnectionPerBotAndAmbiguousRoutes(t *testing.T) {
	keys := auth.NewTokenService("fixture-encryption")
	projects := wecomProjects{settings: map[int64]map[string]string{}}
	for i, room := range []string{"first", "second", "first"} {
		id := int64(i + 1)
		secret, err := keys.SealIntegrationSecret(fmt.Sprintf("%d/wecom_bot_secret", id), "shared-credential")
		if err != nil {
			t.Fatal(err)
		}
		projects.settings[id] = map[string]string{"intake_channel": "wecom_bot", "wecom_bot_id": "one-bot", "wecom_bot_secret": secret, "room_id": room, "sender_id": "staff"}
	}
	app := &App{store: projects, tokens: keys}
	bots, err := app.groupSocketSettings("wecom_bot")
	if err != nil || len(bots) != 1 {
		t.Fatalf("expected one connection: %d, %v", len(bots), err)
	}
	bot := bots["one-bot"]
	if id, ok := bot.routes[groupSocketRoute{"first", "staff"}]; !ok || id != 0 {
		t.Fatal("conflicting bindings selected a project")
	}
	if bot.routes[groupSocketRoute{"second", "staff"}] != 2 || bot.secret != "shared-credential" {
		t.Fatal("separate room binding lost")
	}
	projects.settings[3]["intake_channel"] = ""
	bots, err = app.groupSocketSettings("wecom_bot")
	if err != nil || bots["one-bot"].routes[groupSocketRoute{"first", "staff"}] != 1 {
		t.Fatal("routing not updated after disabling a project binding")
	}
}

func TestWecomAuthenticatedGroupCallback(t *testing.T) {
	t.Run("negative acknowledgement", func(t *testing.T) { checkWecomGroupCallback(t, false) })
	t.Run("lost acknowledgement", func(t *testing.T) { checkWecomGroupCallback(t, true) })
}

func checkWecomGroupCallback(t *testing.T, dropACK bool) {
	ctx, done := context.WithTimeout(t.Context(), 5*time.Second)
	defer done()
	result := make(chan error, 1)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := websocket.Accept(w, r, nil)
		if err != nil {
			result <- err
			return
		}
		// Flush the final disconnect event before closing the test server socket.
		defer conn.Close(websocket.StatusNormalClosure, "")
		check := func() error {
			var sub struct {
				Cmd     string
				Headers wecomHeaders
				Body    map[string]string
			}
			if err := wsjson.Read(ctx, conn, &sub); err != nil {
				return err
			}
			if sub.Cmd != "aibot_subscribe" || sub.Headers.RequestID == "" || sub.Body["bot_id"] != "bot" || sub.Body["secret"] != "fixture" {
				return errors.New("incorrect subscription")
			}
			if err := wsjson.Write(ctx, conn, map[string]any{"headers": sub.Headers, "errcode": 0}); err != nil {
				return err
			}
			var heartbeat wecomFrame
			if err := wsjson.Read(ctx, conn, &heartbeat); err != nil {
				return err
			}
			if heartbeat.Command != "ping" || heartbeat.Headers.RequestID == "" {
				return errors.New("expected application heartbeat")
			}
			if err := wsjson.Write(ctx, conn, map[string]any{"headers": heartbeat.Headers, "errcode": 0}); err != nil {
				return err
			}
			b := map[string]any{"msgid": "message", "aibotid": "other-bot", "chatid": "room", "chattype": "group", "msgtype": "text", "from": map[string]string{"userid": "sender"}, "text": map[string]string{"content": "@项目助手 查询任务"}}
			headers := wecomHeaders{"request"}
			push := map[string]any{"cmd": "aibot_msg_callback", "headers": headers, "body": b}
			if err := wsjson.Write(ctx, conn, push); err != nil {
				return err
			}
			b["aibotid"], b["chattype"] = "bot", "single"
			if err := wsjson.Write(ctx, conn, push); err != nil {
				return err
			}
			b["chattype"] = "group"
			if err := wsjson.Write(ctx, conn, push); err != nil {
				return err
			}
			type replyFrame struct {
				Cmd     string
				Headers wecomHeaders
				Body    struct {
					Msgtype string
					Stream  struct {
						ID, Content string
						Finish      bool
					}
				}
			}
			var reply replyFrame
			if err := wsjson.Read(ctx, conn, &reply); err != nil {
				return err
			}
			if reply.Cmd != "aibot_respond_msg" || reply.Headers != headers || reply.Body.Msgtype != "stream" || reply.Body.Stream.ID == "" || reply.Body.Stream.Content != "测试结果" || !reply.Body.Stream.Finish {
				return fmt.Errorf("unexpected reply %#v", reply)
			}
			if !dropACK {
				if err := wsjson.Write(ctx, conn, map[string]any{"headers": headers, "errcode": -1}); err != nil {
					return err
				}
			}
			for {
				var retried replyFrame
				if err := wsjson.Read(ctx, conn, &retried); err != nil {
					return err
				}
				if retried.Cmd == "ping" {
					if err := wsjson.Write(ctx, conn, map[string]any{"headers": retried.Headers, "errcode": 0}); err != nil {
						return err
					}
					continue
				}
				if retried != reply {
					return errors.New("reply retry did not preserve request ID, stream ID and contents")
				}
				break
			}
			if err := wsjson.Write(ctx, conn, map[string]any{"headers": headers, "errcode": 0}); err != nil {
				return err
			}
			return wsjson.Write(ctx, conn, map[string]any{"cmd": "aibot_event_callback", "headers": wecomHeaders{"disconnect"}, "body": map[string]any{"event": map[string]string{"eventtype": "disconnected_event"}}})
		}
		result <- check()
	}))
	defer server.Close()
	calls := 0
	err := wecomSession(ctx, "ws"+strings.TrimPrefix(server.URL, "http"), "bot", "fixture", func(msg groupMessage) string {
		calls++
		if msg.Channel != "wecom_bot" || msg.MessageID != "message" || msg.RoomID != "room" || msg.SenderID != "sender" || msg.BotID != "bot" || msg.Text != "查询任务" || !msg.Mentioned {
			t.Errorf("incorrect group mapping: %+v", msg)
		}
		return "测试结果"
	}, 150*time.Millisecond)
	select {
	case e := <-result:
		if e != nil {
			t.Fatal(e)
		}
	case <-ctx.Done():
		t.Fatalf("local WebSocket fixture did not complete: %v", err)
	}
	if !errors.Is(err, errWecomTakenOver) || calls != 1 {
		t.Fatalf("session end %v, processed %d", err, calls)
	}
}

func TestWecomRequiresSuccessfulSubscription(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := websocket.Accept(w, r, nil)
		if err != nil {
			return
		}
		defer conn.CloseNow()
		var first wecomFrame
		if wsjson.Read(r.Context(), conn, &first) != nil {
			return
		}
		_ = wsjson.Write(r.Context(), conn, map[string]any{"cmd": "aibot_msg_callback", "headers": first.Headers, "body": json.RawMessage(`{"msgtype":"text","chattype":"group"}`)})
	}))
	defer server.Close()
	err := wecomSession(t.Context(), "ws"+strings.TrimPrefix(server.URL, "http"), "bot", "fixture", func(groupMessage) string { t.Error("unauthenticated dispatch"); return "" }, time.Second)
	if err == nil || err.Error() != "WeCom subscription was not acknowledged" {
		t.Fatalf("expected authentication failure, got %v", err)
	}
}
