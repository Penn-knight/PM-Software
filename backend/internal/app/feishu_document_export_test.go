package app

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/synctest"
	"time"
)

const (
	exportAuthPath     = "/open-apis/auth/v3/tenant_access_token/internal"
	exportWikiPath     = "/open-apis/wiki/v2/spaces/get_node?token=wikiNode"
	exportTaskPath     = "/open-apis/drive/v1/export_tasks"
	exportPollPath     = exportTaskPath + "/123?token=docToken"
	exportDownloadPath = exportTaskPath + "/file/fileToken/download"
	exportFixture      = "PK\x03\x04payload"
)

func exportResponse(status int, data string) *http.Response {
	return &http.Response{
		StatusCode: status, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(data)), ContentLength: -1,
	}
}

func exportSuccess(t *testing.T, path string) *http.Response {
	t.Helper()
	switch path {
	case exportAuthPath:
		return exportResponse(200, `{"code":0,"tenant_access_token":"t-test"}`)
	case exportWikiPath:
		return exportResponse(200, `{"code":0,"data":{"node":{"obj_type":"docx","obj_token":"docToken"}}}`)
	case exportTaskPath:
		return exportResponse(200, `{"code":0,"data":{"ticket":"123"}}`)
	case exportPollPath:
		return exportResponse(200, `{"code":0,"data":{"result":{"job_status":0,"file_token":"fileToken"}}}`)
	case exportDownloadPath:
		return exportResponse(200, exportFixture)
	default:
		t.Fatalf("unexpected export request %s", path)
		return nil
	}
}

// The API tests exercise the full upload and editor stack with an in-memory export.
func (app *App) StubFeishuExport(t *testing.T, download func() []byte) {
	t.Helper()
	app.feishu.transport = feishuTestTransport(func(r *http.Request) (*http.Response, error) {
		if r.URL.RequestURI() == exportDownloadPath {
			return exportResponse(200, string(download())), nil
		}
		return exportSuccess(t, r.URL.RequestURI()), nil
	})
}

func TestFeishuDocumentExport(t *testing.T) {
	for _, tc := range []struct{ kind, resolved, ext string }{
		{"doc", "doc", "docx"}, {"docx", "docx", "docx"},
		{"sheet", "sheet", "xlsx"}, {"bitable", "bitable", "xlsx"}, {"wiki", "sheet", "xlsx"},
	} {
		t.Run(tc.kind, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				start := time.Now()
				token := "docToken"
				paths := []string{exportAuthPath}
				if tc.kind == "wiki" {
					token = "wikiNode"
					paths = append(paths, exportWikiPath)
				}
				paths = append(paths, exportTaskPath, exportPollPath, exportPollPath, exportPollPath, exportDownloadPath)
				polls := 0
				client := feishuBotClient{transport: feishuTestTransport(func(r *http.Request) (*http.Response, error) {
					path := r.URL.RequestURI()
					if r.URL.Scheme != "https" || r.URL.Host != "open.feishu.cn" || len(paths) == 0 || paths[0] != path {
						t.Fatalf("unexpected URL %s", r.URL)
					}
					paths = paths[1:]
					method, bearer := "GET", "Bearer t-test"
					var want map[string]string
					switch path {
					case exportAuthPath:
						method, bearer = "POST", ""
						want = map[string]string{"app_id": "cli_test", "app_secret": "test-secret"}
					case exportTaskPath:
						method = "POST"
						want = map[string]string{"type": tc.resolved, "token": "docToken", "file_extension": tc.ext}
					}
					if r.Method != method || r.Header.Get("Authorization") != bearer {
						t.Fatalf("wrong method or authorization on %s", path)
					}
					if want != nil {
						var got map[string]string
						if r.Header.Get("Content-Type") != "application/json" || json.NewDecoder(r.Body).Decode(&got) != nil || !maps.Equal(want, got) {
							t.Fatalf("unexpected body %#v on %s", got, path)
						}
					}
					switch path {
					case exportWikiPath:
						return exportResponse(200, `{"code":0,"data":{"node":{"obj_type":"sheet","obj_token":"docToken"}}}`), nil
					case exportPollPath:
						polls++
						if polls < 3 {
							return exportResponse(200, fmt.Sprintf(`{"code":0,"data":{"result":{"job_status":%d}}}`, polls)), nil
						}
						return exportResponse(200, fmt.Sprintf(`{"code":0,"data":{"result":{"job_status":0,"file_token":"fileToken","file_extension":"%s","file_size":%d}}}`, tc.ext, len(exportFixture))), nil
					}
					return exportSuccess(t, path), nil
				})}
				ext, data, err := client.exportOfficeDocument(t.Context(), "cli_test", "test-secret", tc.kind, token, int64(len(exportFixture)))
				if err != nil || ext != "."+tc.ext || string(data) != exportFixture || len(paths) != 0 || time.Since(start) != 2*time.Second {
					t.Fatalf("export %q %q err=%v remaining=%v elapsed=%v", ext, data, err, paths, time.Since(start))
				}
			})
		})
	}
}

func TestFeishuDocumentExportRejectsInvalidInput(t *testing.T) {
	client := feishuBotClient{transport: feishuTestTransport(func(r *http.Request) (*http.Response, error) {
		t.Fatal("unexpected request for invalid input")
		return nil, nil
	})}
	for _, tc := range []struct{ kind, token string }{
		{"docx", ""}, {"docx", "x?next=evil"}, {"doc", "../escape"}, {"wiki", "bad\ntext"},
		{"sheet", strings.Repeat("x", 28)}, {"unknown", "docToken"},
	} {
		if _, _, err := client.exportOfficeDocument(t.Context(), "cli_test", "test-secret", tc.kind, tc.token, 1024); err == nil {
			t.Fatalf("accepted invalid input %+v", tc)
		}
	}
}

func TestFeishuDocumentExportFailure(t *testing.T) {
	for _, tc := range []struct {
		name, path    string
		status        int
		body, message string
	}{
		{"authentication", exportAuthPath, 200, `{"code":10003,"msg":"test-secret"}`, "认证失败"},
		{"missing code", exportAuthPath, 200, `{"tenant_access_token":"t-test"}`, "无效"},
		{"invalid bearer", exportAuthPath, 200, `{"code":0,"tenant_access_token":"t-test\nnext"}`, "无效"},
		{"no wiki access", exportWikiPath, 400, `{"code":131006,"msg":"test-secret"}`, "知识库"},
		{"bad wiki token", exportWikiPath, 200, `{"code":0,"data":{"node":{"obj_type":"docx","obj_token":"../a"}}}`, "无效"},
		{"unsupported wiki node", exportWikiPath, 200, `{"code":0,"data":{"node":{"obj_type":"slides","obj_token":"docToken"}}}`, "不支持"},
		{"permission", exportTaskPath, 403, `{"code":1069902,"msg":"test-secret"}`, "导出权限"},
		{"invalid ticket", exportTaskPath, 200, `{"code":0,"data":{"ticket":"../secret"}}`, "无效"},
		{"redirect", exportTaskPath, 307, "test-secret", "失败"},
		{"limit", exportTaskPath, 429, `{"code":1069923}`, "频繁"},
		{"network", exportPollPath, 0, "", "连接"},
		{"missing status", exportPollPath, 200, `{"code":0,"data":{"result":{"file_token":"foo"}}}`, "无效"},
		{"no access", exportPollPath, 200, `{"code":0,"data":{"result":{"job_status":109,"job_error_msg":"test-secret"}}}`, "内容块"},
		{"copy forbidden", exportPollPath, 200, `{"code":0,"data":{"result":{"job_status":122}}}`, "禁止创建副本"},
		{"token injection", exportPollPath, 200, `{"code":0,"data":{"result":{"job_status":0,"file_token":"foo/bar"}}}`, "无效"},
		{"wrong format", exportPollPath, 200, `{"code":0,"data":{"result":{"job_status":0,"file_extension":"pdf","file_token":"fileToken"}}}`, "无效"},
		{"reported too large", exportPollPath, 200, `{"code":0,"data":{"result":{"job_status":0,"file_token":"fileToken","file_size":13}}}`, "大小限制"},
		{"streamed too large", exportDownloadPath, 200, exportFixture + "++", "大小限制"},
		{"download error", exportDownloadPath, 200, `{"code":1}`, "失败"},
		{"invalid download", exportDownloadPath, 200, "<html>", "无效"},
		{"download redirect", exportDownloadPath, 302, "", "失败"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			hit := false
			client := feishuBotClient{transport: feishuTestTransport(func(r *http.Request) (*http.Response, error) {
				if hit {
					t.Fatal("request after error")
				}
				path := r.URL.RequestURI()
				if path != tc.path {
					return exportSuccess(t, path), nil
				}
				hit = true
				if tc.status == 0 {
					return nil, errors.New("test-secret")
				}
				resp := exportResponse(tc.status, tc.body)
				if tc.status >= 300 && tc.status < 400 {
					resp.Header.Set("Location", "https://example.invalid/untrusted")
				}
				return resp, nil
			})}
			ext, data, err := client.exportOfficeDocument(t.Context(), "cli_test", "test-secret", "wiki", "wikiNode", 12)
			if tc.message == "导出权限" && !errors.Is(err, errFeishuExportAccess) {
				t.Fatalf("expected access error, got %v", err)
			}
			if !hit || err == nil || ext != "" || data != nil || !strings.Contains(err.Error(), tc.message) || strings.Contains(err.Error(), "test-secret") || strings.Contains(err.Error(), "docToken") {
				t.Fatalf("unexpected result %q %q %v", ext, data, err)
			}
		})
	}
}

func TestFeishuDocumentImportErrorCodes(t *testing.T) {
	for _, tc := range []struct {
		name, path string
		status     int
		body       string
		wantStatus int
		wantCode   string
	}{
		{"bad secret", exportAuthPath, 200, `{"code":10015}`, 502, "feishu_auth_failed"},
		{"bad credentials", exportAuthPath, 400, `{"code":20002}`, 502, "feishu_auth_failed"},
		{"unknown auth error", exportAuthPath, 403, `{"code":10003}`, 502, "feishu_import_failed"},
		{"transient auth error", exportAuthPath, 503, `{"code":10015}`, 502, "feishu_import_failed"},
		{"wiki scope", exportWikiPath, 403, `{"code":99991672}`, 403, "feishu_wiki_scope"},
		{"wiki access", exportWikiPath, 400, `{"code":131006}`, 403, "feishu_wiki_access"},
		{"wiki forbidden", exportWikiPath, 403, "", 403, "feishu_wiki_access"},
		{"export scope", exportTaskPath, 400, `{"code":99991672}`, 403, "feishu_export_scope"},
		{"poll scope", exportPollPath, 200, `{"code":99991672}`, 403, "feishu_export_scope"},
		{"download scope", exportDownloadPath, 200, `{"code":99991672}`, 403, "feishu_export_scope"},
		{"file access", exportTaskPath, 200, `{"code":1069902}`, 403, "feishu_file_access"},
		{"file forbidden", exportTaskPath, 403, "forbidden", 403, "feishu_file_access"},
		{"rate limit", exportTaskPath, 429, `{"code":99991672}`, 502, "feishu_import_failed"},
		{"block denied", exportPollPath, 200, `{"code":0,"data":{"result":{"job_status":109}}}`, 403, "feishu_block_access"},
		{"file denied", exportPollPath, 200, `{"code":0,"data":{"result":{"job_status":110}}}`, 403, "feishu_file_access"},
		{"copy denied", exportPollPath, 200, `{"code":0,"data":{"result":{"job_status":122}}}`, 403, "feishu_copy_forbidden"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			client := feishuBotClient{transport: feishuTestTransport(func(r *http.Request) (*http.Response, error) {
				if r.URL.RequestURI() == tc.path {
					return exportResponse(tc.status, tc.body), nil
				}
				return exportSuccess(t, r.URL.RequestURI()), nil
			})}
			_, _, err := client.exportOfficeDocument(t.Context(), "cli_test", "test-secret", "wiki", "wikiNode", 1024)
			if err == nil {
				t.Fatal("expected export failure")
			}
			res := httptest.NewRecorder()
			writeFeishuImportError(res, err)
			var body map[string]string
			if res.Code != tc.wantStatus || json.Unmarshal(res.Body.Bytes(), &body) != nil || body["code"] != tc.wantCode || body["error"] == "" || len(body) != 2 {
				t.Fatalf("got %d %s, want %d %s", res.Code, res.Body.String(), tc.wantStatus, tc.wantCode)
			}
		})
	}
}

func TestFeishuDocumentExportDeadline(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		client := feishuBotClient{transport: feishuTestTransport(func(r *http.Request) (*http.Response, error) {
			if r.URL.RequestURI() == exportPollPath {
				return exportResponse(200, `{"code":0,"data":{"result":{"job_status":2}}}`), nil
			}
			return exportSuccess(t, r.URL.RequestURI()), nil
		})}
		ctx, cancel := context.WithTimeout(t.Context(), 100*time.Millisecond)
		defer cancel()
		start := time.Now()
		if _, _, err := client.exportOfficeDocument(ctx, "cli_test", "test-secret", "docx", "docToken", 1024); !errors.Is(err, errFeishuExportTimeout) || time.Since(start) != 100*time.Millisecond {
			t.Fatalf("deadline %v err %v", time.Since(start), err)
		}
	})
}
