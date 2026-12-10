package app

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"strconv"
	"time"

	"github.com/coder/websocket"
)

const feishuSocketBootstrapURL = "https://open.feishu.cn/callback/ws/endpoint"

type feishuSocketConfig struct {
	PingInterval int
}

type feishuSocketDelivery struct {
	frame   *feishuSocketFrame
	event   []byte
	arrived time.Time
}

func (c feishuSocketConfig) heartbeat() time.Duration {
	if c.PingInterval <= 0 || c.PingInterval > 3600 {
		return 2 * time.Minute
	}
	return time.Duration(c.PingInterval) * time.Second
}

func runFeishuSocket(ctx context.Context, appID, appSecret string, handle func(context.Context, []byte) error) error {
	return runFeishuSocketAt(ctx, feishuSocketBootstrapURL, &http.Client{}, appID, appSecret, handle)
}

func discoverFeishuSocket(ctx context.Context, endpoint string, client *http.Client, appID, secret string) (*url.URL, time.Duration, error) {
	body, err := json.Marshal(struct{ AppID, AppSecret string }{appID, secret})
	if err != nil {
		return nil, 0, err
	}
	req, err := http.NewRequestWithContext(ctx, "POST", endpoint, bytes.NewReader(body))
	if err != nil {
		return nil, 0, errors.New("invalid Feishu bootstrap address")
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("locale", "zh")
	resp, err := client.Do(req)
	if err != nil {
		return nil, 0, errors.New("could not reach Feishu for the WebSocket handshake")
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, 0, fmt.Errorf("Feishu bootstrap returned HTTP %d", resp.StatusCode)
	}
	var reply struct {
		Code *int
		Data struct {
			URL          string
			ClientConfig feishuSocketConfig
		}
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 64<<10)).Decode(&reply); err != nil || reply.Code == nil {
		return nil, 0, errors.New("invalid Feishu bootstrap response")
	}
	if *reply.Code != 0 {
		return nil, 0, fmt.Errorf("Feishu rejected the connection (code %d)", *reply.Code)
	}
	u, err := url.Parse(reply.Data.URL)
	if err != nil || u.Scheme != "wss" || u.Hostname() == "" || u.User != nil || u.Fragment != "" {
		return nil, 0, errors.New("invalid Feishu WebSocket address")
	}
	return u, reply.Data.ClientConfig.heartbeat(), nil
}

func runFeishuSocketAt(ctx context.Context, endpoint string, baseClient *http.Client, appID, secret string, handle func(context.Context, []byte) error) error {
	// Do not forward the credential-bearing request or signed socket URL on redirects.
	client := *baseClient
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	dialCtx, stopDial := context.WithTimeout(ctx, 12*time.Second)
	defer stopDial()
	u, interval, err := discoverFeishuSocket(dialCtx, endpoint, &client, appID, secret)
	if err != nil {
		return err
	}
	var service int64
	if id := u.Query().Get("service_id"); id != "" {
		service, err = strconv.ParseInt(id, 10, 32)
		if err != nil {
			return errors.New("invalid Feishu WebSocket service ID")
		}
	}
	conn, _, err := websocket.Dial(dialCtx, u.String(), &websocket.DialOptions{HTTPClient: &client})
	if err != nil {
		return errors.New("Feishu WebSocket handshake failed")
	}
	stopDial()
	defer conn.CloseNow()
	log.Print("飞书机器人长连接已建立")
	conn.SetReadLimit(feishuMaxEventBytes + (64 << 10))
	session, cancel := context.WithCancel(ctx)
	queue := make(chan feishuSocketDelivery, 8)
	handled := make(chan struct{})
	go func() {
		defer close(handled)
		defer cancel()
		for session.Err() == nil {
			select {
			case <-session.Done():
				return
			case delivery := <-queue:
				code := dispatchFeishuEvent(session, delivery.event, handle)
				if acknowledgeFeishuFrame(session, conn, delivery.frame, delivery.arrived, code) != nil {
					return
				}
			}
		}
	}()
	updates := make(chan time.Duration, 1)
	stopped := make(chan struct{})
	go func(initial time.Duration) {
		defer close(stopped)
		defer cancel()
		feishuHeartbeat(session, conn, int32(service), initial, updates)
	}(interval)
	defer func() {
		cancel()
		<-handled
		<-stopped
	}()
	fragments := make(feishuFragments)
	for {
		readCtx, endRead := context.WithTimeout(session, 2*interval+5*time.Second)
		kind, data, err := conn.Read(readCtx)
		endRead()
		if err != nil {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			return errors.New("Feishu WebSocket disconnected")
		}
		var frame feishuSocketFrame
		if kind != websocket.MessageBinary || frame.decode(data) != nil || frame.Method == nil {
			return errors.New("invalid Feishu WebSocket frame")
		}
		switch {
		case *frame.Method == 0 && frame.header("type") == "pong":
			var config feishuSocketConfig
			if json.Unmarshal(frame.Payload, &config) == nil && config.PingInterval > 0 && config.heartbeat() != interval {
				interval = config.heartbeat()
				select {
				case updates <- interval:
				case <-session.Done():
					if ctx.Err() != nil {
						return ctx.Err()
					}
					return errors.New("Feishu WebSocket heartbeat stopped")
				}
			}
		case *frame.Method == 1 && frame.header("type") == "event":
			payload, err := frame.assembleEvent(fragments)
			if err != nil {
				return err
			}
			if payload == nil {
				continue
			}
			started := time.Now()
			select {
			case queue <- feishuSocketDelivery{&frame, payload, started}:
			default:
				// Ask Feishu to redeliver rather than queue an unbounded number of commands.
				if err := acknowledgeFeishuFrame(session, conn, &frame, started, http.StatusServiceUnavailable); err != nil {
					return err
				}
			}
		}
	}
}

func writeFeishuFrame(ctx context.Context, conn *websocket.Conn, frame *feishuSocketFrame) error {
	data, err := frame.bytes()
	if err != nil {
		return errors.New("could not encode Feishu WebSocket frame")
	}
	write, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	if err := conn.Write(write, websocket.MessageBinary, data); err != nil {
		return errors.New("could not send Feishu WebSocket frame")
	}
	return nil
}

func feishuHeartbeat(ctx context.Context, conn *websocket.Conn, service int32, interval time.Duration, updates <-chan time.Duration) {
	var zeroID uint64
	var control int32
	ping := feishuSocketFrame{SeqID: &zeroID, LogID: &zeroID, Service: &service, Method: &control}
	ping.addHeader("type", "ping")
	timer := time.NewTimer(0)
	defer timer.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case interval = <-updates:
		case <-timer.C:
			if writeFeishuFrame(ctx, conn, &ping) != nil {
				return
			}
		}
		timer.Reset(interval)
	}
}

func (frame *feishuSocketFrame) assembleEvent(fragments feishuFragments) ([]byte, error) {
	count, index := 1, 0
	var err error
	if s := frame.header("sum"); s != "" && s != "0" {
		count, err = strconv.Atoi(s)
		if err != nil {
			return nil, errors.New("invalid Feishu fragment count")
		}
	}
	if s := frame.header("seq"); s != "" {
		index, err = strconv.Atoi(s)
		if err != nil {
			return nil, errors.New("invalid Feishu fragment index")
		}
	}
	return fragments.add(frame.header("message_id"), count, index, frame.Payload, time.Now())
}

func dispatchFeishuEvent(ctx context.Context, payload []byte, handle func(context.Context, []byte) error) (code int) {
	defer func() {
		if recover() != nil {
			code = http.StatusInternalServerError
		}
	}()
	if handle(ctx, payload) != nil {
		return http.StatusInternalServerError
	}
	return http.StatusOK
}

func acknowledgeFeishuFrame(ctx context.Context, conn *websocket.Conn, frame *feishuSocketFrame, start time.Time, code int) error {
	frame.Payload = fmt.Appendf(nil, `{"code":%d}`, code)
	frame.addHeader("biz_rt", strconv.FormatInt(time.Since(start).Milliseconds(), 10))
	return writeFeishuFrame(ctx, conn, frame)
}
