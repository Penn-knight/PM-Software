package app

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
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

func TestDingTalkConfiguredCallbackRepliesToBoundEmployee(t *testing.T) {
	data := store.NewMemoryStore()
	keys := auth.NewTokenService("fixture-integration")
	sealed, err := keys.SealIntegrationSecret("1/dt_app_secret", "fixture")
	if err != nil {
		t.Fatal(err)
	}
	err = data.PatchProjectAPISettings(1, map[string]string{"dt_enabled": "1", "dt_app_id": "bot", "dt_app_secret": sealed, "dt_sender_id": "staff", "dt_room_id": "room", "dt_submitter_id": "2"})
	if err != nil {
		t.Fatal(err)
	}
	application := New(data, keys, "", nil, nil).Routes()
	output := []string{}
	previous := http.DefaultTransport
	t.Cleanup(func() { http.DefaultTransport = previous })
	http.DefaultTransport = dingTalkTransportFunc(func(r *http.Request) (*http.Response, error) {
		if r.URL.String() != "https://oapi.dingtalk.com/robot/sendBySession?session=fixture" {
			t.Fatal("unexpected network destination")
		}
		var reply struct{ Text struct{ Content string } }
		if err := json.NewDecoder(r.Body).Decode(&reply); err != nil {
			return nil, err
		}
		output = append(output, reply.Text.Content)
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"errcode":0}`)), Header: http.Header{}}, nil
	})
	post := func(sender, credential string) int {
		stamp := strconv.FormatInt(time.Now().UnixMilli(), 10)
		mac := hmac.New(sha256.New, []byte(credential))
		mac.Write([]byte(stamp + "\n" + credential))
		event := dingTalkCallback{RobotCode: "bot", ChatbotCorpID: "org", SenderCorpID: "org", SenderStaffID: sender, ConversationType: "2", ConversationID: "room", MessageID: "id", Type: "text", InAtList: true, SessionURL: "https://oapi.dingtalk.com/robot/sendBySession?session=fixture"}
		event.Text.Content = "帮助"
		body, err := json.Marshal(event)
		if err != nil {
			t.Fatal(err)
		}
		r := httptest.NewRequest("POST", "/api/v1/group-bot/1/dingtalk", strings.NewReader(string(body)))
		r.Header.Set("timestamp", stamp)
		r.Header.Set("sign", base64.StdEncoding.EncodeToString(mac.Sum(nil)))
		w := httptest.NewRecorder()
		application.ServeHTTP(w, r)
		return w.Code
	}
	if post("staff", "wrong") != 401 || post("other", "fixture") != 200 || len(output) != 0 {
		t.Fatal("unsigned or unbound sender accepted")
	}
	if status := post("staff", "fixture"); status != 200 || len(output) != 1 || output[0] != groupHelp {
		t.Fatalf("help reply missing: status %d, count %d", status, len(output))
	}
}

func TestDingTalkIncomingSignature(t *testing.T) {
	at := time.UnixMilli(1577262236757)
	const ts, sig = "1577262236757", "Qa+bO859g4V2kNPzpaA8ohkelX8I3BvYCoFQGw+rpzQ="
	if !validDingTalkSignature(ts, sig, "fixture", at) {
		t.Fatal("expected valid platform signature")
	}
	for _, age := range []time.Duration{-time.Hour - time.Millisecond, time.Hour + time.Millisecond} {
		if validDingTalkSignature(ts, sig, "fixture", at.Add(age)) {
			t.Fatal("accepted stale signature")
		}
	}
	if validDingTalkSignature(ts, sig, "another", at) || validDingTalkSignature(ts, sig+"x", "fixture", at) {
		t.Fatal("invalid signature accepted")
	}
}

func TestDingTalkGroupsAndTextVersions(t *testing.T) {
	settings := map[string]string{"dt_app_id": "bot", "dt_room_id": "room", "dt_sender_id": "staff"}
	old := dingTalkCallback{ConversationType: "2", ConversationID: "room", Type: "text", MessageID: "msg", InAtList: true, ChatbotCorpID: "corp", SenderCorpID: "corp", SenderStaffID: "staff", Content: json.RawMessage(`" 查询任务"`)}
	current := old
	current.Content = nil
	current.RobotCode = "bot"
	current.Text.Content = " 查询任务"
	listMention := old
	listMention.InAtList = false
	listMention.ChatbotUserID = "encrypted-bot"
	listMention.AtUsers = []dingTalkMention{{"another"}, {"encrypted-bot"}}
	for _, event := range []dingTalkCallback{old, current, listMention} {
		msg, ok := event.groupText(settings)
		if !ok || msg.BotID != "bot" || msg.SenderID != "staff" || msg.Text != "查询任务" || msg.Channel != "dingtalk" || !msg.Mentioned {
			t.Fatalf("unexpected mapping: %+v", msg)
		}
	}
	listMention.AtUsers = []dingTalkMention{{"another"}}
	if _, ok := listMention.groupText(settings); ok {
		t.Fatal("mention of a different robot counted as our bot")
	}
	for _, edit := range []func(*dingTalkCallback){
		func(e *dingTalkCallback) { e.ConversationType = "1" }, func(e *dingTalkCallback) { e.ChatbotCorpID = "other" },
		func(e *dingTalkCallback) { e.RobotCode = "other" }, func(e *dingTalkCallback) { e.SenderStaffID = "other" },
		func(e *dingTalkCallback) { e.ConversationID = "other" }, func(e *dingTalkCallback) { e.InAtList = false },
		func(e *dingTalkCallback) { e.Type = "audio" }, func(e *dingTalkCallback) { e.MessageID = "" },
	} {
		event := current
		edit(&event)
		if _, ok := event.groupText(settings); ok {
			t.Fatal("out-of-scope callback accepted")
		}
	}
}

type dingTalkTransportFunc func(*http.Request) (*http.Response, error)

func (f dingTalkTransportFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestDingTalkRepliesStayInPlatformSession(t *testing.T) {
	const endpoint = "https://oapi.dingtalk.com/robot/sendBySession?session=temporary"
	if got, ok := dingTalkSessionURL(endpoint); !ok || got != endpoint {
		t.Fatal("session URL rejected")
	}
	for _, url := range []string{"https://other.invalid/robot/sendBySession?session=x",
		"http://oapi.dingtalk.com/robot/sendBySession?session=x", "https://oapi.dingtalk.com:8080/robot/sendBySession?session=x",
		"https://name@oapi.dingtalk.com/robot/sendBySession?session=x", "https://oapi.dingtalk.com/robot/send?session=x",
		endpoint + "&next=https://other.invalid", endpoint + "&session=other"} {
		if _, ok := dingTalkSessionURL(url); ok {
			t.Fatalf("accepted URL %s", url)
		}
	}
	for _, status := range []int{200, 302, 403} {
		calls := 0
		transport := dingTalkTransportFunc(func(r *http.Request) (*http.Response, error) {
			calls++
			if r.Method != "POST" || r.URL.String() != endpoint {
				t.Fatal("unexpected outbound request")
			}
			var body struct {
				Msgtype string
				Text    struct{ Content string }
			}
			if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.Msgtype != "text" || body.Text.Content != "查询结果" {
				t.Fatal("incorrect text payload")
			}
			return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader(`{"errcode":0}`)), Header: http.Header{"Location": []string{"https://other.invalid"}}}, nil
		})
		err := sendDingTalkReply(context.Background(), endpoint, "查询结果", transport)
		if calls != 1 || (err == nil) != (status == 200) {
			t.Fatalf("status %d, err %v, requested %d times", status, err, calls)
		}
	}
}
