package app

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"
)

// DingTalk HTTP app robots use a timestamp signature for incoming messages.
// Their reply is a separate POST to the short-lived session webhook.
type dingTalkCallback struct {
	RobotCode        string            `json:"robotCode"`
	ChatbotUserID    string            `json:"chatbotUserId"`
	AtUsers          []dingTalkMention `json:"atUsers"`
	ChatbotCorpID    string            `json:"chatbotCorpId"`
	SenderCorpID     string            `json:"senderCorpId"`
	SenderStaffID    string            `json:"senderStaffId"`
	ConversationType string            `json:"conversationType"`
	ConversationID   string            `json:"conversationId"`
	MessageID        string            `json:"msgId"`
	Type             string            `json:"msgtype"`
	InAtList         bool              `json:"isInAtList"`
	Content          json.RawMessage   `json:"content"`
	Text             struct {
		Content string `json:"content"`
	} `json:"text"`
	SessionURL    string `json:"sessionWebhook"`
	SessionExpiry int64  `json:"sessionWebhookExpiredTime"`
}

type dingTalkMention struct {
	DingTalkID string `json:"dingtalkId"`
}

func validDingTalkSignature(timestamp, signature, secret string, now time.Time) bool {
	millis, err := strconv.ParseInt(timestamp, 10, 64)
	if err != nil || secret == "" {
		return false
	}
	age := now.Sub(time.UnixMilli(millis))
	if age < -time.Hour || age > time.Hour {
		return false
	}
	raw, err := base64.StdEncoding.DecodeString(signature)
	if err != nil {
		return false
	}
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(timestamp + "\n" + secret))
	return hmac.Equal(mac.Sum(nil), raw)
}

func (e dingTalkCallback) groupText(settings map[string]string) (groupMessage, bool) {
	bot := settings["dt_app_id"]
	mentioned := e.InAtList || (e.ChatbotUserID != "" && slices.Contains(e.AtUsers, dingTalkMention{e.ChatbotUserID}))
	if bot == "" || (e.RobotCode != "" && e.RobotCode != bot) || e.ConversationType != "2" || e.Type != "text" || !mentioned ||
		e.ConversationID == "" || e.ConversationID != settings["dt_room_id"] || e.SenderStaffID == "" || e.SenderStaffID != settings["dt_sender_id"] ||
		e.ChatbotCorpID == "" || e.ChatbotCorpID != e.SenderCorpID || e.MessageID == "" {
		return groupMessage{}, false
	}
	// Older HTTP callbacks contain content at the top level. The authenticated
	// app's credential selects its robot when robotCode is absent.
	text := strings.TrimSpace(e.Text.Content)
	if text == "" {
		var legacy string
		_ = json.Unmarshal(e.Content, &legacy)
		text = strings.TrimSpace(legacy)
	}
	return groupMessage{Channel: "dingtalk", BotID: bot, RoomID: e.ConversationID, SenderID: e.SenderStaffID, MessageID: e.MessageID, Text: text, Mentioned: true}, text != ""
}

func dingTalkSessionURL(raw string) (string, bool) {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.Host != "oapi.dingtalk.com" || u.User != nil || u.EscapedPath() != "/robot/sendBySession" || u.Fragment != "" {
		return "", false
	}
	query, err := url.ParseQuery(u.RawQuery)
	if err != nil || len(query) != 1 || len(query["session"]) != 1 || query.Get("session") == "" {
		return "", false
	}
	return "https://oapi.dingtalk.com/robot/sendBySession?" + query.Encode(), true
}

func sendDingTalkReply(ctx context.Context, endpoint, text string, transport http.RoundTripper) error {
	payload, err := json.Marshal(map[string]any{"msgtype": "text", "text": map[string]string{"content": text}})
	if err != nil {
		return err
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(payload))
	if err != nil {
		return err
	}
	request.Header.Set("Content-Type", "application/json")
	client := &http.Client{Transport: transport, Timeout: 5 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	resp, err := client.Do(request)
	if err != nil {
		return errors.New("DingTalk reply failed")
	}
	defer resp.Body.Close()
	var ack struct {
		Code *int `json:"errcode"`
	}
	if resp.StatusCode/100 != 2 || json.NewDecoder(io.LimitReader(resp.Body, 8192)).Decode(&ack) != nil || ack.Code == nil || *ack.Code != 0 {
		return errors.New("DingTalk reply was not acknowledged")
	}
	return nil
}

func (app *App) groupDingTalkMessage(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	id, err := strconv.ParseInt(r.PathValue("project"), 10, 64)
	if err != nil || id < 1 {
		writeError(w, http.StatusNotFound, "项目不存在")
		return
	}
	settings, err := app.store.ProjectAPISettings(id)
	if err != nil {
		writeError(w, http.StatusServiceUnavailable, "暂时无法读取机器人配置")
		return
	}
	secret := app.groupSecret(id, settings, "dt_app_secret")
	now := time.Now()
	if settings["dt_enabled"] != "1" || !validDingTalkSignature(r.Header.Get("timestamp"), r.Header.Get("sign"), secret, now) {
		writeError(w, http.StatusUnauthorized, "机器人请求未通过验证")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 128<<10)
	var event dingTalkCallback
	// Platforms can add fields to callbacks without changing their command schema.
	if err := json.NewDecoder(r.Body).Decode(&event); err != nil {
		writeError(w, http.StatusBadRequest, "无法读取机器人消息")
		return
	}
	msg, allowed := event.groupText(settings)
	if allowed {
		replyURL, ok := dingTalkSessionURL(event.SessionURL)
		if !ok || (event.SessionExpiry > 0 && event.SessionExpiry <= now.UnixMilli()) {
			writeError(w, http.StatusBadRequest, "缺少有效的群会话回复地址")
			return
		}
		reply, err := app.handleGroupMessage(id, msg)
		if err != nil {
			writeError(w, http.StatusServiceUnavailable, "暂时无法处理机器人指令")
			return
		}
		if reply != "" {
			if err := sendDingTalkReply(r.Context(), replyURL, reply, nil); err != nil {
				writeError(w, http.StatusBadGateway, "群消息回复失败")
				return
			}
		}
	}
	writeJSON(w, http.StatusOK, map[string]int{"errcode": 0})
}
