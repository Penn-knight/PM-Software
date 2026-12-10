package app

import (
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"project-management-system/backend/internal/auth"
	"project-management-system/backend/internal/store"
)

type feishuTestTransport func(*http.Request) (*http.Response, error)

func (f feishuTestTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func feishuTestEnvelope(t *testing.T, value any, key string) []byte {
	t.Helper()
	raw, err := json.Marshal(value)
	if err != nil {
		t.Fatal(err)
	}
	if key == "" {
		return raw
	}
	digest := sha256.Sum256([]byte(key))
	block, err := aes.NewCipher(digest[:])
	if err != nil {
		t.Fatal(err)
	}
	pad := aes.BlockSize - len(raw)%aes.BlockSize
	plain := append(raw, bytes.Repeat([]byte{byte(pad)}, pad)...)
	buf := make([]byte, aes.BlockSize+len(plain))
	copy(buf, "fixed-fixture-iv")
	cipher.NewCBCEncrypter(block, buf[:aes.BlockSize]).CryptBlocks(buf[aes.BlockSize:], plain)
	wrapped, err := json.Marshal(map[string]string{"encrypt": base64.StdEncoding.EncodeToString(buf)})
	if err != nil {
		t.Fatal(err)
	}
	return wrapped
}

func TestFeishuGroupCallback(t *testing.T) {
	for _, mode := range []string{"plaintext", "encrypted", "long_connection"} {
		t.Run(mode, func(t *testing.T) {
			data := store.NewMemoryStore()
			member, _ := data.UserByID(2)
			folder, err := data.CreateTaskList(store.CreateTaskListInput{ProjectID: 1, Name: "研发计划"}, member)
			if err != nil {
				t.Fatal(err)
			}
			list, err := data.CreateTaskList(store.CreateTaskListInput{ProjectID: 1, ParentID: folder.ID, Name: "本周"}, member)
			if err != nil {
				t.Fatal(err)
			}

			keys := auth.NewTokenService("fixture-integration-key")
			settings := map[string]string{
				"fs_enabled": "1", "fs_app_id": "cli_fixture", "fs_room_id": "oc_fixture", "fs_sender_id": "ou_member",
				"fs_submitter_id": strconv.FormatInt(member.ID, 10), "fs_submit_mode": "auto", "fs_task_list_id": strconv.FormatInt(list.ID, 10),
			}
			const verification = "fixture-verification-token"
			encryptKey := ""
			if mode == "encrypted" {
				settings["fs_transport"] = "webhook"
				encryptKey = "fixture-encryption-key"
			} else if mode == "long_connection" {
				settings["fs_transport"] = mode
			}
			for name, value := range map[string]string{"fs_app_secret": "fixture-secret", "fs_verification_token": verification, "fs_encrypt_key": encryptKey} {
				if value != "" {
					settings[name], err = keys.SealIntegrationSecret("1/"+name, value)
					if err != nil {
						t.Fatal(err)
					}
				}
			}
			if err := data.PatchProjectAPISettings(1, settings); err != nil {
				t.Fatal(err)
			}
			app := New(data, keys, "", nil, nil)
			handler := app.Routes()
			var replies, uuids []string
			app.feishu.transport = feishuTestTransport(func(r *http.Request) (*http.Response, error) {
				if r.URL.Scheme != "https" || r.URL.Host != "open.feishu.cn" {
					return nil, fmt.Errorf("unexpected Feishu destination %s", r.URL)
				}
				var result string
				switch r.Method + " " + r.URL.Path {
				case "POST /open-apis/auth/v3/tenant_access_token/internal":
					var credentials map[string]string
					if err := json.NewDecoder(r.Body).Decode(&credentials); err != nil || credentials["app_id"] != "cli_fixture" || credentials["app_secret"] != "fixture-secret" {
						return nil, fmt.Errorf("invalid tenant credentials")
					}
					result = `{"code":0,"tenant_access_token":"fixture-tenant","expire":7200}`
				case "GET /open-apis/bot/v3/info":
					if r.Header.Get("Authorization") != "Bearer fixture-tenant" {
						return nil, fmt.Errorf("missing tenant credential")
					}
					result = `{"code":0,"bot":{"open_id":"ou_bot"}}`
				case "POST /open-apis/im/v1/messages/om_create/reply", "POST /open-apis/im/v1/messages/om_confirm/reply":
					if r.Header.Get("Authorization") != "Bearer fixture-tenant" {
						return nil, fmt.Errorf("unexpected reply credential")
					}
					var body map[string]string
					if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
						return nil, err
					}
					if body["msg_type"] != "interactive" || body["uuid"] == "" {
						return nil, fmt.Errorf("invalid reply envelope: msg_type=%q uuid=%q", body["msg_type"], body["uuid"])
					}
					var card feishuCard
					if err := json.Unmarshal([]byte(body["content"]), &card); err != nil {
						return nil, fmt.Errorf("invalid interactive card json: %w", err)
					}
					var parts []string
					if card.Header != nil {
						parts = append(parts, card.Header.Title.Content)
					}
					for _, elem := range card.Elements {
						if elem.Content != "" {
							parts = append(parts, elem.Content)
						}
						for _, note := range elem.Elements {
							if note.Content != "" {
								parts = append(parts, note.Content)
							}
						}
					}
					replies = append(replies, strings.Join(parts, "\n"))
					uuids = append(uuids, body["uuid"])
					result = `{"code":0,"data":{"message_id":"om_reply"}}`
				default:
					return nil, fmt.Errorf("unexpected request %s %s", r.Method, r.URL.Path)
				}
				return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(result))}, nil
			})
			post := func(event any, signKey string, want int) *httptest.ResponseRecorder {
				t.Helper()
				raw := feishuTestEnvelope(t, event, encryptKey)
				req := httptest.NewRequest("POST", "/api/v1/group-bot/1/feishu", bytes.NewReader(raw))
				req.Header.Set("Content-Type", "application/json")
				if signKey != "" {
					stamp := strconv.FormatInt(time.Now().Unix(), 10)
					const nonce = "fixture-nonce"
					hash := sha256.Sum256(append([]byte(stamp+nonce+signKey), raw...))
					req.Header.Set("X-Lark-Request-Timestamp", stamp)
					req.Header.Set("X-Lark-Request-Nonce", nonce)
					req.Header.Set("X-Lark-Signature", hex.EncodeToString(hash[:]))
				}
				res := httptest.NewRecorder()
				handler.ServeHTTP(res, req)
				if res.Code != want {
					t.Fatalf("callback got %d %s, want %d", res.Code, res.Body.String(), want)
				}
				return res
			}
			challengeEvent := map[string]string{"token": verification, "type": "url_verification", "challenge": "fixture-challenge"}
			if mode == "long_connection" {
				post(challengeEvent, "", 403)
				if err := data.PatchProjectAPISettings(1, map[string]string{"fs_verification_token": ""}); err != nil {
					t.Fatal(err)
				}
			} else {
				challenge := post(challengeEvent, "", 200)
				var response map[string]string
				if err := json.Unmarshal(challenge.Body.Bytes(), &response); err != nil || response["challenge"] != "fixture-challenge" {
					t.Fatalf("invalid challenge response %s", challenge.Body.String())
				}
			}

			const title = "核对账号登录流程"
			event := func(id, at, token, command string) map[string]any {
				return map[string]any{"schema": "2.0", "header": map[string]string{"event_id": "evt_" + id, "event_type": "im.message.receive_v1", "token": token, "app_id": "cli_fixture"},
					"event": map[string]any{
						"sender": map[string]any{"sender_type": "user", "sender_id": map[string]string{"open_id": "ou_member"}},
						"message": map[string]any{"message_id": id, "chat_id": "oc_fixture", "chat_type": "group", "message_type": "text",
							"content": `{"text":"@_user_1 ` + command + `"}`, "mentions": []any{map[string]any{"key": "@_user_1", "id": map[string]string{"open_id": at}}}},
					},
				}
			}
			before := len(data.ListTasks(1))
			deliver := func(e map[string]any) {
				t.Helper()
				if mode != "long_connection" {
					post(e, encryptKey, 200)
					return
				}
				var socketEvent feishuEvent
				if err := json.Unmarshal(feishuTestEnvelope(t, e, ""), &socketEvent); err != nil {
					t.Fatal(err)
				}
				if err := app.handleFeishuSocketEvent(t.Context(), 1, "cli_fixture", &socketEvent); err != nil {
					t.Fatal(err)
				}
			}
			eventToken := verification
			if mode == "long_connection" {
				eventToken = ""
				otherApp := event("om_other_app", "ou_bot", "", "新建任务 "+title)
				otherApp["header"].(map[string]string)["app_id"] = "cli_other"
				deliver(otherApp)
			} else {
				post(event("om_wrong_token", "ou_bot", "different", "新建任务 "+title), encryptKey, 403)
				if encryptKey != "" {
					post(event("om_wrong_signature", "ou_bot", verification, "新建任务 "+title), "different", 403)
				}
			}
			deliver(event("om_other", "ou_other_bot", eventToken, "新建任务 "+title))
			if len(replies) != 0 || len(data.ListTasks(1)) != before {
				t.Fatal("ignored events changed project data or sent replies")
			}
			valid := event("om_create", "ou_bot", eventToken, "新建任务 "+title)
			deliver(valid)
			deliver(valid)
			if len(data.ListTasks(1)) != before || len(replies) != 1 || !strings.Contains(replies[0], "本周") {
				t.Fatalf("unexpected list selection prompts: %v %v", replies, uuids)
			}
			confirm := event("om_confirm", "ou_bot", eventToken, "确认")
			deliver(confirm)
			deliver(confirm)
			tasks := data.ListTasks(1)
			if len(tasks) != before+1 {
				t.Fatalf("created %d tasks from repeated delivery, want one", len(tasks)-before)
			}
			createdID := int64(0)
			for _, task := range tasks {
				if task.Title == title && task.TaskListID == list.ID && task.CreatedBy == member.ID {
					createdID = task.ID
				}
			}
			if createdID == 0 || len(replies) != 2 || uuids[1] == uuids[0] {
				t.Fatalf("unexpected replies/IDs: %v %v", replies, uuids)
			}
			for _, detail := range []string{"任务", fmt.Sprintf("#%d", createdID), title, "待开始", folder.Name, list.Name} {
				if !strings.Contains(replies[1], detail) {
					t.Fatalf("missing %q in created task reply: %s", detail, replies[1])
				}
			}
			if mode == "long_connection" {
				for name, value := range map[string]string{"fs_enabled": "", "fs_transport": "webhook", "fs_app_id": "cli_changed", "fs_room_id": "oc_changed", "fs_sender_id": "ou_changed"} {
					if err := data.PatchProjectAPISettings(1, map[string]string{name: value}); err != nil {
						t.Fatal(err)
					}
					deliver(event("om_stale", "ou_bot", "", "新建任务 "+title))
					if len(data.ListTasks(1)) != len(tasks) || len(replies) != 2 {
						t.Fatalf("socket delivered after changing %s", name)
					}
					if err := data.PatchProjectAPISettings(1, map[string]string{name: settings[name]}); err != nil {
						t.Fatal(err)
					}
				}
			}
		})
	}
}
