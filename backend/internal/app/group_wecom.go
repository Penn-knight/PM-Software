package app

import (
	"context"
	"crypto/rand"
	"errors"
	"log"
	"net/http"
	"strings"
	"time"
	"unicode"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
)

const wecomBotEndpoint = "wss://openws.work.weixin.qq.com"

func (app *App) serveWeComBot(ctx context.Context, botID, secret string) {
	dispatch := func(msg groupMessage) string {
		bots, err := app.groupSocketSettings("wecom_bot")
		if err != nil || ctx.Err() != nil {
			return ""
		}
		bot := bots[botID]
		id, found := bot.routes[groupSocketRoute{msg.RoomID, msg.SenderID}]
		if !found || bot.secret != secret {
			return ""
		}
		if id == 0 {
			return "当前群和发送者匹配了多个项目，请联系项目管理员调整机器人绑定。"
		}
		reply, err := app.handleGroupMessage(id, msg)
		if err != nil {
			return "处理群指令时遇到问题，请稍后重试。"
		}
		return reply
	}
	delay := time.Second
	for ctx.Err() == nil {
		start := time.Now()
		err := wecomSession(ctx, wecomBotEndpoint, botID, secret, dispatch, 30*time.Second)
		if ctx.Err() != nil || errors.Is(err, errWecomTakenOver) {
			return
		}
		// Never include handshake payloads, message contents or secrets in logs.
		if time.Since(start) > time.Minute {
			delay = time.Second
		}
		log.Printf("WeCom bot connection closed; retry in %s", delay)
		select {
		case <-ctx.Done():
			return
		case <-time.After(delay):
		}
		delay = min(delay*2, 30*time.Second)
	}
}

type wecomHeaders struct {
	RequestID string `json:"req_id"`
}

type wecomFrame struct {
	Command string       `json:"cmd"`
	Headers wecomHeaders `json:"headers"`
	Code    *int         `json:"errcode"`
	Body    struct {
		BotID     string `json:"aibotid"`
		MessageID string `json:"msgid"`
		ChatType  string `json:"chattype"`
		Room      string `json:"chatid"`
		Type      string `json:"msgtype"`
		From      struct {
			UserID string `json:"userid"`
		} `json:"from"`
		Text struct {
			Content string `json:"content"`
		} `json:"text"`
		Event struct {
			Type string `json:"eventtype"`
		} `json:"event"`
	} `json:"body"`
}

func (f wecomFrame) groupText(botID string) (groupMessage, bool) {
	b := f.Body
	if f.Command != "aibot_msg_callback" || f.Headers.RequestID == "" || b.BotID != botID || b.ChatType != "group" || b.Type != "text" || b.MessageID == "" || b.Room == "" || b.From.UserID == "" {
		return groupMessage{}, false
	}
	// The platform delivers group text to this bot when it is mentioned. Some
	// clients include the display-name mention at the beginning of the content.
	text := strings.TrimSpace(b.Text.Content)
	if strings.HasPrefix(text, "@") {
		if i := strings.IndexFunc(text, unicode.IsSpace); i >= 0 {
			text = strings.TrimSpace(text[i:])
		}
	}
	return groupMessage{Channel: "wecom_bot", BotID: botID, RoomID: b.Room, SenderID: b.From.UserID, MessageID: b.MessageID, Text: text, Mentioned: true}, text != ""
}

var errWecomTakenOver = errors.New("another connection subscribed to this bot")

func wecomSession(ctx context.Context, endpoint, botID, secret string, dispatch func(groupMessage) string, heartbeat time.Duration) error {
	timeout, cancelDial := context.WithTimeout(ctx, 10*time.Second)
	// A redirect must never change the peer which receives the Bot Secret.
	client := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	conn, _, err := websocket.Dial(timeout, endpoint, &websocket.DialOptions{HTTPClient: client})
	cancelDial()
	if err != nil {
		return err
	}
	defer conn.CloseNow()
	conn.SetReadLimit(256 << 10)
	send := func(command, reqID string, body any) error {
		frame := map[string]any{"cmd": command, "headers": wecomHeaders{reqID}}
		if body != nil {
			frame["body"] = body
		}
		writeCtx, stop := context.WithTimeout(ctx, 5*time.Second)
		defer stop()
		return wsjson.Write(writeCtx, conn, frame)
	}
	subID := "aibot_subscribe_" + rand.Text()
	if err := send("aibot_subscribe", subID, map[string]string{"bot_id": botID, "secret": secret}); err != nil {
		return err
	}
	var ack wecomFrame
	authCtx, stop := context.WithTimeout(ctx, 10*time.Second)
	err = wsjson.Read(authCtx, conn, &ack)
	stop()
	if err != nil {
		return err
	}
	if ack.Command != "" || ack.Headers.RequestID != subID || ack.Code == nil || *ack.Code != 0 {
		return errors.New("WeCom subscription was not acknowledged")
	}
	streamCtx, stopStream := context.WithCancel(ctx)
	defer stopStream()
	frames := make(chan wecomFrame)
	readErr := make(chan error, 1)
	go func() {
		for {
			var f wecomFrame
			if err := wsjson.Read(streamCtx, conn, &f); err != nil {
				readErr <- err
				return
			}
			select {
			case frames <- f:
			case <-streamCtx.Done():
				return
			}
		}
	}()
	tick := time.NewTicker(heartbeat)
	defer tick.Stop()
	// A callback reply's transport ACK is separate from both the original
	// message and heartbeat ACKs. Resend the very same stream on a missing or
	// negative ACK, without re-running the project command.
	type pendingReply struct {
		body     map[string]any
		deadline time.Time
		retried  bool
	}
	pending := make(map[string]pendingReply)
	ackTimeout := min(5*time.Second, heartbeat/2)
	checkACK := time.NewTicker(ackTimeout)
	defer checkACK.Stop()
	retry := func(reqID string, reply pendingReply) error {
		if reply.retried {
			delete(pending, reqID)
			log.Print("WeCom group reply was not acknowledged after retry")
			return nil
		}
		reply.retried = true
		reply.deadline = time.Now().Add(ackTimeout)
		pending[reqID] = reply
		return send("aibot_respond_msg", reqID, reply.body)
	}
	var pingID string
	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case err := <-readErr:
			return err
		case now := <-checkACK.C:
			for reqID, reply := range pending {
				if !now.Before(reply.deadline) {
					if err := retry(reqID, reply); err != nil {
						return err
					}
				}
			}
		case <-tick.C:
			if pingID != "" {
				return errors.New("WeCom heartbeat timed out")
			}
			pingID = "ping_" + rand.Text()
			if err := send("ping", pingID, nil); err != nil {
				return err
			}
		case f := <-frames:
			reqID := f.Headers.RequestID
			if p, awaiting := pending[reqID]; awaiting {
				if f.Command == "" && f.Code != nil {
					if *f.Code == 0 {
						delete(pending, reqID)
					} else if err := retry(reqID, p); err != nil {
						return err
					}
				}
				continue
			}
			if pingID != "" && f.Command == "" && f.Headers.RequestID == pingID && f.Code != nil && *f.Code == 0 {
				pingID = ""
				continue
			}
			if f.Command == "aibot_event_callback" && f.Body.Event.Type == "disconnected_event" {
				return errWecomTakenOver
			}
			msg, ok := f.groupText(botID)
			if !ok {
				continue
			}
			reply := dispatch(msg)
			if reply == "" {
				continue
			}
			if len(reply) > 20480 {
				reply = strings.ToValidUTF8(reply[:20477], "") + "…"
			}
			response := map[string]any{"msgtype": "stream", "stream": map[string]any{"id": "stream_" + rand.Text(), "content": reply, "finish": true}}
			if err := send("aibot_respond_msg", reqID, response); err != nil {
				return err
			}
			pending[reqID] = pendingReply{body: response, deadline: time.Now().Add(ackTimeout)}
		}
	}
}
