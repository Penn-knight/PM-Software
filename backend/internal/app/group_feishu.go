package app

import (
	"bytes"
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

type feishuEvent struct {
	Type      string `json:"type"`
	Token     string `json:"token"`
	Challenge string `json:"challenge"`
	Schema    string `json:"schema"`
	Header    struct {
		EventID    string `json:"event_id"`
		Token      string `json:"token"`
		AppID      string `json:"app_id"`
		Type       string `json:"event_type"`
		CreateTime string `json:"create_time"`
	} `json:"header"`
	Event struct {
		Sender struct {
			Type string `json:"sender_type"`
			ID   struct {
				OpenID string `json:"open_id"`
			} `json:"sender_id"`
		} `json:"sender"`
		Message struct {
			ID         string `json:"message_id"`
			ParentID   string `json:"parent_id"`
			CreateTime string `json:"create_time"`
			ChatID     string `json:"chat_id"`
			ChatType   string `json:"chat_type"`
			Type       string `json:"message_type"`
			Content    string `json:"content"`
			Mentions   []struct {
				Key string `json:"key"`
				ID  struct {
					OpenID string `json:"open_id"`
				} `json:"id"`
			} `json:"mentions"`
		} `json:"message"`
	} `json:"event"`
}

// Feishu prefixes its AES-CBC ciphertext with the IV and uses a SHA-256
// digest of the configured Encrypt Key as the AES key.
func openFeishuEvent(body []byte, key string) ([]byte, error) {
	if key == "" {
		return body, nil
	}
	var wrapper struct {
		Encrypt string `json:"encrypt"`
	}
	if err := json.Unmarshal(body, &wrapper); err != nil {
		return nil, err
	}
	b, err := base64.StdEncoding.DecodeString(wrapper.Encrypt)
	if err != nil || len(b) < 2*aes.BlockSize || len(b)%aes.BlockSize != 0 {
		return nil, errors.New("invalid encrypted event")
	}
	digest := sha256.Sum256([]byte(key))
	block, err := aes.NewCipher(digest[:])
	if err != nil {
		return nil, err
	}
	iv, plain := b[:aes.BlockSize], b[aes.BlockSize:]
	cipher.NewCBCDecrypter(block, iv).CryptBlocks(plain, plain)
	padding := int(plain[len(plain)-1])
	if padding < 1 || padding > aes.BlockSize || !bytes.Equal(plain[len(plain)-padding:], bytes.Repeat([]byte{byte(padding)}, padding)) {
		return nil, errors.New("invalid encrypted event")
	}
	return plain[:len(plain)-padding], nil
}

func verifiedFeishuSignature(header http.Header, body []byte, key string) bool {
	timestamp, nonce := header.Get("X-Lark-Request-Timestamp"), header.Get("X-Lark-Request-Nonce")
	seconds, err := strconv.ParseInt(timestamp, 10, 64)
	now := time.Now().Unix()
	if err != nil || seconds < now-300 || seconds > now+300 || nonce == "" {
		return false
	}
	digest := sha256.New()
	io.WriteString(digest, timestamp+nonce+key)
	digest.Write(body)
	return subtle.ConstantTimeCompare([]byte(hex.EncodeToString(digest.Sum(nil))), []byte(header.Get("X-Lark-Signature"))) == 1
}

type feishuIdentity struct {
	token, openID, binding string
	until                  time.Time
}
type feishuBotClient struct {
	mu         sync.Mutex
	identities map[int64]feishuIdentity
	inflight   map[string]struct{}
	transport  http.RoundTripper
}

func (f *feishuBotClient) beginMessage(appID, messageID string) bool {
	key := appID + "/" + messageID
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.inflight == nil {
		f.inflight = make(map[string]struct{})
	}
	if _, exists := f.inflight[key]; exists {
		return false
	}
	f.inflight[key] = struct{}{}
	return true
}

func (f *feishuBotClient) endMessage(appID, messageID string) {
	key := appID + "/" + messageID
	f.mu.Lock()
	delete(f.inflight, key)
	f.mu.Unlock()
}

func isStaleFeishuEvent(event *feishuEvent, now time.Time) bool {
	raw := strings.TrimSpace(event.Event.Message.CreateTime)
	if raw == "" {
		raw = strings.TrimSpace(event.Header.CreateTime)
	}
	if raw == "" {
		return false
	}
	ts, err := strconv.ParseInt(raw, 10, 64)
	if err != nil || ts <= 0 {
		return false
	}
	var created time.Time
	if ts >= 1_000_000_000_000 {
		created = time.UnixMilli(ts)
	} else {
		created = time.Unix(ts, 0)
	}
	return now.Sub(created) > 5*time.Minute
}

func (f *feishuBotClient) request(ctx context.Context, method, path, token string, payload any, out any) error {
	var body io.Reader
	if payload != nil {
		data, err := json.Marshal(payload)
		if err != nil {
			return err
		}
		body = bytes.NewReader(data)
	}
	req, err := http.NewRequestWithContext(ctx, method, "https://open.feishu.cn/open-apis/"+path, body)
	if err != nil {
		return err
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	req.Header.Set("Content-Type", "application/json")
	client := http.Client{Transport: f.transport, Timeout: 5 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	res, err := client.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	data, err := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if err != nil {
		return err
	}
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("Feishu HTTP %d: %s", res.StatusCode, strings.TrimSpace(string(data[:min(len(data), 240)])))
	}
	var result struct {
		Code *int   `json:"code"`
		Msg  string `json:"msg"`
	}
	if err = json.Unmarshal(data, &result); err != nil {
		return err
	}
	if result.Code == nil || *result.Code != 0 {
		if msg := strings.TrimSpace(result.Msg); msg != "" && result.Code != nil {
			return fmt.Errorf("Feishu rejected the request (code %d: %s)", *result.Code, msg)
		}
		return errors.New("Feishu rejected the request")
	}
	if out == nil {
		return nil
	}
	return json.Unmarshal(data, out)
}

func (f *feishuBotClient) identity(ctx context.Context, id int64, appID, secret string) (feishuIdentity, error) {
	binding := groupKey(appID, secret)
	f.mu.Lock()
	cached := f.identities[id]
	f.mu.Unlock()
	if cached.binding == binding && time.Now().Before(cached.until) {
		return cached, nil
	}
	var auth struct {
		Token  string `json:"tenant_access_token"`
		Expire int    `json:"expire"`
	}
	if err := f.request(ctx, "POST", "auth/v3/tenant_access_token/internal", "", map[string]string{"app_id": appID, "app_secret": secret}, &auth); err != nil {
		return feishuIdentity{}, err
	}
	if auth.Token == "" {
		return feishuIdentity{}, errors.New("missing Feishu tenant token")
	}
	var info struct {
		Bot struct {
			OpenID string `json:"open_id"`
		} `json:"bot"`
	}
	if err := f.request(ctx, "GET", "bot/v3/info", auth.Token, nil, &info); err != nil {
		return feishuIdentity{}, err
	}
	if info.Bot.OpenID == "" {
		return feishuIdentity{}, errors.New("missing Feishu bot identity")
	}
	result := feishuIdentity{auth.Token, info.Bot.OpenID, binding, time.Now().Add(time.Duration(auth.Expire-60) * time.Second)}
	f.mu.Lock()
	if f.identities == nil {
		f.identities = make(map[int64]feishuIdentity)
	}
	f.identities[id] = result
	f.mu.Unlock()
	return result, nil
}

var feishuMessageID = regexp.MustCompile(`^[A-Za-z0-9_-]{1,128}$`)

func (app *App) groupFeishuMessage(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	id, err := strconv.ParseInt(r.PathValue("project"), 10, 64)
	if err != nil || id <= 0 {
		writeError(w, 404, "未找到接入配置")
		return
	}
	raw, err := app.store.ProjectAPISettings(id)
	if err != nil {
		writeError(w, 503, "暂时无法读取接入配置")
		return
	}
	verify := app.groupSecret(id, raw, "fs_verification_token")
	if raw["fs_enabled"] != "1" || (raw["fs_transport"] != "" && raw["fs_transport"] != "webhook") || verify == "" {
		writeError(w, 403, "飞书机器人未启用或验证失败")
		return
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 128<<10))
	if err != nil {
		writeError(w, 400, "事件无效")
		return
	}
	key := app.groupSecret(id, raw, "fs_encrypt_key")
	if raw["fs_encrypt_key"] != "" && key == "" {
		writeError(w, 403, "事件验证失败")
		return
	}
	plain, err := openFeishuEvent(body, key)
	var event feishuEvent
	if err != nil || json.Unmarshal(plain, &event) != nil {
		writeError(w, 403, "事件验证失败")
		return
	}
	if event.Type == "url_verification" && event.Challenge != "" && subtle.ConstantTimeCompare([]byte(event.Token), []byte(verify)) == 1 {
		writeJSON(w, 200, map[string]string{"challenge": event.Challenge})
		return
	}
	if event.Schema != "2.0" || event.Header.AppID != raw["fs_app_id"] || subtle.ConstantTimeCompare([]byte(event.Header.Token), []byte(verify)) != 1 || (key != "" && !verifiedFeishuSignature(r.Header, body, key)) {
		writeError(w, 403, "事件验证失败")
		return
	}
	if err := app.processFeishuEvent(context.WithoutCancel(r.Context()), id, raw, &event); err != nil {
		writeError(w, 503, err.Error())
		return
	}
	writeJSON(w, 200, struct{}{})
}

// Socket events arrive over the app-authenticated outbound connection. The
// Verification Token and Encrypt Key apply to the HTTP callback only.
func (app *App) handleFeishuSocketEvent(ctx context.Context, id int64, appID string, event *feishuEvent) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if appID == "" || event.Schema != "2.0" || event.Header.AppID != appID || event.Header.Type != "im.message.receive_v1" {
		return nil
	}
	raw, err := app.store.ProjectAPISettings(id)
	if err != nil {
		return errors.New("暂时无法读取飞书接入配置")
	}
	if raw["fs_enabled"] != "1" || raw["fs_transport"] != "long_connection" || raw["fs_app_id"] != appID {
		return nil
	}
	return app.processFeishuEvent(ctx, id, raw, event)
}

func (app *App) processFeishuEvent(ctx context.Context, id int64, raw map[string]string, event *feishuEvent) error {
	m, s := event.Event.Message, event.Event.Sender
	if event.Header.Type != "im.message.receive_v1" || s.Type != "user" || m.ChatType != "group" || !feishuMessageID.MatchString(m.ID) || raw["fs_room_id"] == "" || m.ChatID != raw["fs_room_id"] || raw["fs_sender_id"] == "" || s.ID.OpenID != raw["fs_sender_id"] {
		return nil
	}
	switch m.Type {
	case "text", "post", "image", "file", "media":
	default:
		return nil
	}
	conf, bot := groupConnection(raw, "feishu")
	if bot == "" || bot != event.Header.AppID {
		return nil
	}
	// Drop stale Feishu retries (e.g. old events redelivered after a restart or timeout).
	if isStaleFeishuEvent(event, time.Now()) {
		return nil
	}
	// Never reply twice to the same Feishu message once a reply has already been sent.
	sentKey := groupKey("feishu-sent", event.Header.AppID, m.ID)
	if sent, err := app.store.ReadGroupBotRecord(id, sentKey); err == nil && sent != "" {
		return nil
	}
	if !app.feishu.beginMessage(event.Header.AppID, m.ID) {
		return nil
	}
	defer app.feishu.endMessage(event.Header.AppID, m.ID)

	binding := groupKey("feishu", bot, m.ChatID, s.ID.OpenID)

	// Fast path: standalone media (image/file/media) only triggers when an attachment session is active.
	isStandaloneMedia := m.Type == "image" || m.Type == "file" || m.Type == "media"
	if isStandaloneMedia {
		attachKey := feishuAttachSessionKey(binding, conf["submitter_id"])
		stored, err := app.store.ReadGroupBotRecord(id, attachKey)
		if err != nil || stored == "" {
			return nil
		}
	} else if m.Type == "text" {
		var content struct {
			Text string `json:"text"`
		}
		if json.Unmarshal([]byte(m.Content), &content) != nil {
			return nil
		}
		if len(m.Mentions) == 0 && raw["fs_wake_mode"] != "keyword" {
			return nil
		}
	}

	ctx, cancel := context.WithTimeout(ctx, 45*time.Second)
	defer cancel()
	secret := app.groupSecret(id, raw, "fs_app_secret")
	if secret == "" {
		return errors.New("请配置飞书应用凭证")
	}
	identity, err := app.feishu.identity(ctx, id, raw["fs_app_id"], secret)
	if err != nil {
		return errors.New("暂时无法连接飞书机器人")
	}
	extractedText, postMentioned, media := extractFeishuMessagePayload(m.Type, m.ID, m.Content, identity.openID)
	msg := groupMessage{Channel: "feishu", BotID: event.Header.AppID, RoomID: m.ChatID, SenderID: s.ID.OpenID, MessageID: m.ID, Text: extractedText, Mentioned: postMentioned}
	for _, at := range m.Mentions {
		if at.ID.OpenID == identity.openID && at.Key != "" {
			msg.Mentioned = true
			msg.Text = strings.ReplaceAll(msg.Text, at.Key, "")
		}
	}
	if err := ctx.Err(); err != nil {
		return err
	}

	var reply string
	if isStandaloneMedia {
		actor, ok := app.resolveGroupFeishuActor(id, conf)
		if !ok {
			return nil
		}
		reply, err = app.handleFeishuSessionMediaUpload(ctx, id, conf, actor, identity, binding, m.ID, media)
		if err != nil {
			return errors.New("暂时无法处理飞书附件")
		}
	} else {
		wokenText, woken := groupWakeCommandText(conf, msg)
		if !woken {
			if len(media) > 0 {
				actor, ok := app.resolveGroupFeishuActor(id, conf)
				if !ok {
					return nil
				}
				reply, err = app.handleFeishuSessionMediaUpload(ctx, id, conf, actor, identity, binding, m.ID, media)
				if err != nil {
					return errors.New("暂时无法处理飞书附件")
				}
			} else {
				return nil
			}
		} else {
			cmd, parseErr := parseGroupCommand(wokenText)
			if parseErr == nil && (cmd.Action == "attach" || cmd.Action == "finish_attach") {
				actor, ok := app.resolveGroupFeishuActor(id, conf)
				if !ok {
					return nil
				}
				reply, err = app.handleFeishuAttachCommand(ctx, id, conf, actor, identity, binding, m.ID, m.ParentID, cmd, media)
				if err != nil {
					return errors.New("暂时无法处理飞书附件")
				}
			} else {
				reply, err = app.processStyledGroupMessage(id, raw, msg)
				if err != nil {
					return errors.New("暂时无法处理飞书指令")
				}
				if parseErr == nil && cmd.Action == "cancel" && reply == "没有待确认的操作，请重新发送指令。" {
					attachKey := feishuAttachSessionKey(binding, conf["submitter_id"])
					if stored, takeErr := app.store.TakeGroupBotRecord(id, attachKey); takeErr == nil && stored != "" {
						reply = "已取消附件上传。"
					}
				}
			}
		}
	}
	if reply != "" {
		replyUUID := groupKey("feishu-reply", event.Header.AppID, m.ID)[:32]
		if cardJSON, cardErr := buildFeishuReplyCard(reply, conf); cardErr == nil && cardJSON != "" {
			err = app.feishu.request(ctx, "POST", "im/v1/messages/"+m.ID+"/reply", identity.token, map[string]string{
				"msg_type": "interactive",
				"content":  cardJSON,
				"uuid":     replyUUID,
			}, nil)
			if err != nil {
				text, _ := json.Marshal(map[string]string{"text": groupPlainReply(reply)})
				fallbackUUID := groupKey("feishu-reply-text", event.Header.AppID, m.ID)[:32]
				err = app.feishu.request(ctx, "POST", "im/v1/messages/"+m.ID+"/reply", identity.token, map[string]string{
					"msg_type": "text",
					"content":  string(text),
					"uuid":     fallbackUUID,
				}, nil)
			}
		} else {
			text, _ := json.Marshal(map[string]string{"text": groupPlainReply(reply)})
			err = app.feishu.request(ctx, "POST", "im/v1/messages/"+m.ID+"/reply", identity.token, map[string]string{
				"msg_type": "text",
				"content":  string(text),
				"uuid":     replyUUID,
			}, nil)
		}
		if err != nil {
			app.feishu.mu.Lock()
			delete(app.feishu.identities, id)
			app.feishu.mu.Unlock()
			return errors.New("飞书回复暂未送达")
		}
		_, _, _ = app.store.ClaimGroupBotRecord(id, sentKey, "sent", time.Now().Add(7*24*time.Hour))
	}
	return nil
}
