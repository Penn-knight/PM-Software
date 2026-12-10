package app

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"slices"
	"strings"
)

var sheetTargetLanguages = strings.Fields("zh-Hans en ja th hi id zh-Hant fr es pt ko vi ru de it ar pl fil ms tr hu my bn km")

// Only an administrator-configured LibreTranslate service receives these cells.
// Project and guest clients cannot choose a destination or obtain its API key.
func (app *App) translateSheetCells(w http.ResponseWriter, r *http.Request, projectID, id int64) {
	if _, ok := app.projectDocumentUser(w, r, projectID); !ok {
		return
	}
	if r.Method != http.MethodPost {
		writeError(w, 405, "method not allowed")
		return
	}
	a, found := app.store.AttachmentByID(id)
	_, supported := editableFileFormat(a.FileName)
	if !found || a.TargetType != "document" || a.ProjectID != projectID || !supported {
		writeError(w, 404, "文档不存在")
		return
	}
	endpoint := os.Getenv("PM_SHEET_TRANSLATION_URL")
	if endpoint == "" {
		writeError(w, 503, "浏览器未提供此语言的翻译模型，服务器也未配置翻译服务。")
		return
	}
	var input struct {
		Target string   `json:"target"`
		Texts  []string `json:"texts"`
	}
	r.Body = http.MaxBytesReader(w, r.Body, 256<<10)
	if decodeJSON(r, &input) != nil || !slices.Contains(sheetTargetLanguages, input.Target) || len(input.Texts) == 0 || len(input.Texts) > 64 {
		writeError(w, 400, "翻译语言或文本无效")
		return
	}
	target := input.Target
	if target == "zh-Hans" {
		target = "zh"
	} else if target == "zh-Hant" {
		target = "zt"
	}
	payload := map[string]any{"q": input.Texts, "format": "text", "source": "auto", "target": target}
	if key := os.Getenv("PM_SHEET_TRANSLATION_KEY"); key != "" {
		payload["api_key"] = key
	}
	data, err := json.Marshal(payload)
	if err != nil {
		writeError(w, 400, "无效文本")
		return
	}
	req, err := http.NewRequestWithContext(r.Context(), http.MethodPost, endpoint, bytes.NewReader(data))
	if err != nil {
		writeError(w, 503, "翻译服务地址配置错误")
		return
	}
	req.Header.Set("Content-Type", "application/json")
	client := *app.aiClient
	client.CheckRedirect = func(req *http.Request, via []*http.Request) error { return http.ErrUseLastResponse }
	resp, err := client.Do(req)
	if err != nil {
		writeError(w, 503, "无法连接翻译服务，请稍后重试")
		return
	}
	defer resp.Body.Close()
	var result struct {
		Values []string `json:"translatedText"`
	}
	if resp.StatusCode != 200 || json.NewDecoder(io.LimitReader(resp.Body, 2<<20)).Decode(&result) != nil || len(result.Values) != len(input.Texts) {
		writeError(w, 502, "翻译服务未能完成此语言的翻译")
		return
	}
	w.Header().Set("Cache-Control", "private, no-store")
	writeJSON(w, 200, map[string]any{"translations": result.Values})
}
