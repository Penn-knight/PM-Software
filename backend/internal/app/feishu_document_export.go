package app

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"regexp"
	"strings"
	"time"
)

const (
	feishuExportAuth  = "auth/v3/tenant_access_token/internal"
	feishuExportWiki  = "wiki/v2/spaces/get_node?token="
	feishuExportTasks = "drive/v1/export_tasks"
)

var (
	feishuExportToken      = regexp.MustCompile("^[A-Za-z0-9_-]{1,27}$")
	feishuExportID         = regexp.MustCompile("^[A-Za-z0-9_-]{1,128}$")
	feishuExportBearer     = regexp.MustCompile("^[A-Za-z0-9._~+/-]{1,512}={0,2}$")
	errFeishuExportInvalid = errors.New("飞书返回的导出数据无效，请重试")

	errFeishuExportSize    = &feishuImportError{http.StatusRequestEntityTooLarge, "feishu_import_too_large", "飞书导出的文件超过上传大小限制"}
	errFeishuExportTimeout = &feishuImportError{http.StatusGatewayTimeout, "feishu_import_timeout", "飞书导出超时，请稍后重试"}
	errFeishuNotConfigured = &feishuImportError{http.StatusConflict, "feishu_not_configured", "请先在本项目「系统管理 → API 设置 → 飞书群机器人」配置 App ID 和 App Secret，无需启用群指令"}
	errFeishuAuthFailed    = &feishuImportError{http.StatusBadGateway, "feishu_auth_failed", "飞书应用认证失败，请检查 App ID 和 App Secret"}
	errFeishuExportScope   = &feishuImportError{http.StatusForbidden, "feishu_export_scope", "请联系飞书应用管理员开通云文档导出权限（docs:document:export 或 drive:export:readonly）"}
	errFeishuWikiScope     = &feishuImportError{http.StatusForbidden, "feishu_wiki_scope", "请联系飞书应用管理员开通知识库节点读取权限"}
	errFeishuExportAccess  = &feishuImportError{http.StatusForbidden, "feishu_file_access", "飞书未允许应用导出此文件。请文件所有者在「… → 更多 → 添加文档应用」中添加项目使用的应用，并检查读取和导出权限"}
	errFeishuWikiAccess    = &feishuImportError{http.StatusForbidden, "feishu_wiki_access", "飞书应用无法读取此知识库节点，请联系知识库管理员授权"}
	errFeishuBlockAccess   = &feishuImportError{http.StatusForbidden, "feishu_block_access", "飞书应用无权读取部分内容块，请联系文档所有者授权"}
	errFeishuCopyForbidden = &feishuImportError{http.StatusForbidden, "feishu_copy_forbidden", "此文件禁止创建副本或导出，请联系文件所有者检查分享设置"}
)

// Keep a single application identity for the entire export, independent of bot messaging.
type feishuOfficeExporter struct {
	client      http.Client
	accessToken string
}

type feishuExportResponse struct {
	Code        *int   `json:"code"`
	AccessToken string `json:"tenant_access_token"`
	Data        struct {
		Node struct {
			Kind  string `json:"obj_type"`
			Token string `json:"obj_token"`
		} `json:"node"`
		Ticket string `json:"ticket"`
		Result struct {
			Status    *int   `json:"job_status"`
			Extension string `json:"file_extension"`
			FileToken string `json:"file_token"`
			Size      int64  `json:"file_size"`
		} `json:"result"`
	} `json:"data"`
}

func feishuOfficeExtension(kind string) string {
	switch kind {
	case "docx", "doc":
		return ".docx"
	case "sheet", "bitable":
		return ".xlsx"
	}
	return ""
}

func (f *feishuBotClient) exportOfficeDocument(ctx context.Context, appID, secret, kind, token string, maxBytes int64) (string, []byte, error) {
	if !feishuExportToken.MatchString(token) || (kind != "wiki" && feishuOfficeExtension(kind) == "") {
		return "", nil, errors.New("请上传有效的飞书文档或表格链接")
	}
	if strings.TrimSpace(appID) == "" || strings.TrimSpace(secret) == "" {
		return "", nil, errFeishuNotConfigured
	}
	if maxBytes <= 0 {
		return "", nil, errFeishuExportSize
	}
	ctx, cancel := context.WithTimeout(ctx, time.Minute)
	defer cancel()
	exporter := feishuOfficeExporter{client: http.Client{
		Transport:     f.transport,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}}
	auth, err := exporter.jsonRequest(ctx, feishuExportAuth, map[string]string{"app_id": appID, "app_secret": secret})
	if err != nil {
		return "", nil, err
	}
	if !feishuExportBearer.MatchString(auth.AccessToken) {
		return "", nil, errFeishuExportInvalid
	}
	exporter.accessToken = auth.AccessToken
	if kind == "wiki" {
		wiki, err := exporter.jsonRequest(ctx, feishuExportWiki+token, nil)
		if err != nil {
			return "", nil, err
		}
		kind, token = wiki.Data.Node.Kind, wiki.Data.Node.Token
		if !feishuExportToken.MatchString(token) {
			return "", nil, errFeishuExportInvalid
		}
	}
	extension := feishuOfficeExtension(kind)
	if extension == "" {
		return "", nil, errors.New("此知识库节点不支持导入，请选择飞书文档或表格")
	}
	task, err := exporter.jsonRequest(ctx, feishuExportTasks, map[string]string{
		"type": kind, "token": token, "file_extension": extension[1:],
	})
	if err != nil {
		return "", nil, err
	}
	if !feishuExportID.MatchString(task.Data.Ticket) {
		return "", nil, errFeishuExportInvalid
	}
	fileToken, err := exporter.waitForFile(ctx, task.Data.Ticket, token, extension, maxBytes)
	if err != nil {
		return "", nil, err
	}
	data, err := exporter.request(ctx, feishuExportTasks+"/file/"+fileToken+"/download", nil, maxBytes)
	if err != nil {
		return "", nil, err
	}
	return extension, data, nil
}

func (e *feishuOfficeExporter) waitForFile(ctx context.Context, ticket, token, extension string, maxBytes int64) (string, error) {
	path := feishuExportTasks + "/" + ticket + "?token=" + token
	for {
		resp, err := e.jsonRequest(ctx, path, nil)
		if err != nil {
			return "", err
		}
		job := resp.Data.Result
		if job.Status == nil {
			return "", errFeishuExportInvalid
		}
		switch *job.Status {
		case 0:
			if !feishuExportID.MatchString(job.FileToken) || job.Size < 0 || (job.Extension != "" && job.Extension != extension[1:]) {
				return "", errFeishuExportInvalid
			}
			if job.Size > maxBytes {
				return "", errFeishuExportSize
			}
			return job.FileToken, nil
		case 1, 2: // Initializing or processing.
			select {
			case <-ctx.Done():
				return "", feishuExportNetworkError(ctx, ctx.Err())
			case <-time.After(time.Second):
			}
		case 107, 6000:
			return "", errors.New("文档过大或图片过多，超出飞书导出限制")
		case 108:
			return "", errFeishuExportTimeout
		case 109:
			return "", errFeishuBlockAccess
		case 110:
			return "", errFeishuExportAccess
		case 122:
			return "", errFeishuCopyForbidden
		case 111, 123:
			return "", errors.New("飞书文档不存在或已删除，请检查链接")
		default:
			return "", errors.New("飞书导出失败，请稍后重试")
		}
	}
}

func (e *feishuOfficeExporter) jsonRequest(ctx context.Context, path string, body map[string]string) (feishuExportResponse, error) {
	var resp feishuExportResponse
	data, err := e.request(ctx, path, body, 0)
	if err != nil {
		return resp, err
	}
	if json.Unmarshal(data, &resp) != nil || resp.Code == nil {
		return resp, errFeishuExportInvalid
	}
	if *resp.Code != 0 {
		return resp, feishuExportAPIError(path, http.StatusOK, *resp.Code)
	}
	return resp, nil
}

// Never surface provider messages, request URLs (which contain tokens), or raw network errors.
func (e *feishuOfficeExporter) request(ctx context.Context, path string, body map[string]string, fileLimit int64) ([]byte, error) {
	if ctx.Err() != nil {
		return nil, feishuExportNetworkError(ctx, ctx.Err())
	}
	method := http.MethodGet
	var reader io.Reader
	if body != nil {
		method = http.MethodPost
		data, err := json.Marshal(body)
		if err != nil {
			return nil, errFeishuExportInvalid
		}
		reader = bytes.NewReader(data)
	}
	req, err := http.NewRequestWithContext(ctx, method, "https://open.feishu.cn/open-apis/"+path, reader)
	if err != nil {
		return nil, errFeishuExportInvalid
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if e.accessToken != "" {
		req.Header.Set("Authorization", "Bearer "+e.accessToken)
	}
	resp, err := e.client.Do(req)
	if err != nil {
		return nil, feishuExportNetworkError(ctx, err)
	}
	defer resp.Body.Close()
	limit := int64(1 << 20)
	tooLarge := errFeishuExportInvalid
	if fileLimit > 0 && resp.StatusCode == http.StatusOK {
		limit, tooLarge = fileLimit, errFeishuExportSize
	}
	if resp.ContentLength > limit {
		return nil, tooLarge
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil {
		return nil, feishuExportNetworkError(ctx, err)
	}
	if int64(len(data)) > limit {
		return nil, tooLarge
	}
	// A failed download may also be a JSON API error with an HTTP 200 status.
	if resp.StatusCode != http.StatusOK || (fileLimit > 0 && !bytes.HasPrefix(data, []byte("PK\x03\x04"))) {
		var failure struct {
			Code int `json:"code"`
		}
		if json.Unmarshal(data, &failure) != nil {
			failure.Code = 0
		}
		if resp.StatusCode == http.StatusOK && failure.Code == 0 {
			return nil, errFeishuExportInvalid
		}
		return nil, feishuExportAPIError(path, resp.StatusCode, failure.Code)
	}
	return data, nil
}

func feishuExportNetworkError(ctx context.Context, err error) error {
	if errors.Is(ctx.Err(), context.DeadlineExceeded) || errors.Is(err, context.DeadlineExceeded) {
		return errFeishuExportTimeout
	}
	if ctx.Err() != nil {
		return errors.New("飞书导入已取消")
	}
	return errors.New("无法连接飞书，请稍后重试")
}

func feishuExportAPIError(path string, status, code int) error {
	switch {
	case status == http.StatusTooManyRequests || code == 1069923:
		return errors.New("飞书导出请求过于频繁，请稍后重试")
	case status >= 500:
		return errors.New("飞书服务暂不可用，请稍后重试")
	case path == feishuExportAuth:
		// Only explicit credential failures can stop a batch. A generic invalid
		// parameter (10003) or an HTTP 403 does not establish a bad secret.
		switch code {
		case 10015, 11209, 11226, 20002, 50003, 99991543:
			return errFeishuAuthFailed
		}
		return errors.New("飞书应用认证失败，请稍后重试")
	case code == 99991672:
		// Missing API scopes apply to the endpoint, not to a single file.
		if strings.HasPrefix(path, feishuExportWiki) {
			return errFeishuWikiScope
		}
		if path == feishuExportTasks || strings.HasPrefix(path, feishuExportTasks+"/") {
			return errFeishuExportScope
		}
	case code == 131005 || code == 1069906 || status == http.StatusGone:
		return errors.New("飞书文档不存在或已删除，请检查链接")
	case code == 1069914:
		return errors.New("飞书文档标识无效，请检查链接")
	case status == http.StatusForbidden || code == 1069902 || code == 131006:
		if strings.HasPrefix(path, feishuExportWiki) {
			return errFeishuWikiAccess
		}
		return errFeishuExportAccess
	}
	return errors.New("飞书导入失败，请检查文档链接及应用授权")
}
