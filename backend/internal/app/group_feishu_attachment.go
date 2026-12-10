package app

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
	"net/url"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"

	"project-management-system/backend/internal/domain"
	"project-management-system/backend/internal/store"
)

const maxFeishuAttachmentBytes = 50 << 20 // 50 MiB

type feishuMediaItem struct {
	MessageID    string
	FileKey      string
	ResourceType string // "image" or "file"
	FileName     string
}

type groupAttachSession struct {
	Kind          string `json:"kind"`
	TargetID      int64  `json:"target_id"`
	PublicNumber  string `json:"public_number"`
	Title         string `json:"title"`
	UploadedCount int    `json:"uploaded_count"`
}

func (f *feishuBotClient) getMessage(ctx context.Context, token, messageID string) (string, string, error) {
	if !feishuMessageID.MatchString(messageID) {
		return "", "", errors.New("invalid Feishu message ID")
	}
	var resp struct {
		Data struct {
			Items []struct {
				MsgType string `json:"msg_type"`
				Body    struct {
					Content string `json:"content"`
				} `json:"body"`
			} `json:"items"`
		} `json:"data"`
	}
	if err := f.request(ctx, "GET", "im/v1/messages/"+messageID, token, nil, &resp); err != nil {
		return "", "", err
	}
	if len(resp.Data.Items) == 0 {
		return "", "", errors.New("quoted message not found")
	}
	item := resp.Data.Items[0]
	return item.MsgType, item.Body.Content, nil
}

func (f *feishuBotClient) downloadResource(ctx context.Context, token, messageID, fileKey, resourceType string) ([]byte, string, error) {
	if !feishuMessageID.MatchString(messageID) || strings.TrimSpace(fileKey) == "" {
		return nil, "", errors.New("invalid Feishu resource reference")
	}
	if resourceType != "image" {
		resourceType = "file"
	}
	endpoint := "https://open.feishu.cn/open-apis/im/v1/messages/" + url.PathEscape(messageID) + "/resources/" + url.PathEscape(fileKey) + "?type=" + resourceType
	req, err := http.NewRequestWithContext(ctx, "GET", endpoint, nil)
	if err != nil {
		return nil, "", err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	client := http.Client{
		Transport:     f.transport,
		Timeout:       30 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	res, err := client.Do(req)
	if err != nil {
		return nil, "", err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		snippet, _ := io.ReadAll(io.LimitReader(res.Body, 512))
		return nil, "", fmt.Errorf("Feishu resource HTTP %d: %s", res.StatusCode, strings.TrimSpace(string(snippet)))
	}
	data, err := io.ReadAll(io.LimitReader(res.Body, maxFeishuAttachmentBytes+1))
	if err != nil {
		return nil, "", err
	}
	if len(data) == 0 {
		return nil, "", errors.New("飞书附件内容为空")
	}
	if len(data) > maxFeishuAttachmentBytes {
		return nil, "", errors.New("附件体积超过 50MB 上限，请在网页端上传")
	}
	var fileName string
	if cd := res.Header.Get("Content-Disposition"); cd != "" {
		if _, params, err := mime.ParseMediaType(cd); err == nil {
			fileName = strings.TrimSpace(params["filename"])
		}
	}
	return data, fileName, nil
}

func extractFeishuMessagePayload(msgType, messageID, rawContent, botOpenID string) (text string, mentioned bool, media []feishuMediaItem) {
	switch msgType {
	case "text":
		var payload struct {
			Text string `json:"text"`
		}
		if json.Unmarshal([]byte(rawContent), &payload) == nil {
			text = payload.Text
		}
	case "image":
		var payload struct {
			ImageKey string `json:"image_key"`
		}
		if json.Unmarshal([]byte(rawContent), &payload) == nil && strings.TrimSpace(payload.ImageKey) != "" {
			media = append(media, feishuMediaItem{
				MessageID:    messageID,
				FileKey:      strings.TrimSpace(payload.ImageKey),
				ResourceType: "image",
			})
		}
	case "file":
		var payload struct {
			FileKey  string `json:"file_key"`
			FileName string `json:"file_name"`
		}
		if json.Unmarshal([]byte(rawContent), &payload) == nil && strings.TrimSpace(payload.FileKey) != "" {
			media = append(media, feishuMediaItem{
				MessageID:    messageID,
				FileKey:      strings.TrimSpace(payload.FileKey),
				ResourceType: "file",
				FileName:     strings.TrimSpace(payload.FileName),
			})
		}
	case "media":
		var payload struct {
			FileKey  string `json:"file_key"`
			FileName string `json:"file_name"`
		}
		if json.Unmarshal([]byte(rawContent), &payload) == nil && strings.TrimSpace(payload.FileKey) != "" {
			name := strings.TrimSpace(payload.FileName)
			if name == "" {
				name = "video_" + time.Now().Format("150405") + ".mp4"
			}
			media = append(media, feishuMediaItem{
				MessageID:    messageID,
				FileKey:      strings.TrimSpace(payload.FileKey),
				ResourceType: "file",
				FileName:     name,
			})
		}
	case "post":
		text, mentioned, media = extractFeishuPostPayload(messageID, rawContent, botOpenID)
	}
	return text, mentioned, media
}

type feishuPostBody struct {
	Title   string              `json:"title"`
	Content [][]feishuPostBlock `json:"content"`
}

type feishuPostBlock struct {
	Tag      string `json:"tag"`
	Text     string `json:"text"`
	UserID   string `json:"user_id"`
	ImageKey string `json:"image_key"`
	FileKey  string `json:"file_key"`
	FileName string `json:"file_name"`
}

func extractFeishuPostPayload(messageID, rawContent, botOpenID string) (string, bool, []feishuMediaItem) {
	var body feishuPostBody
	if json.Unmarshal([]byte(rawContent), &body) != nil || len(body.Content) == 0 {
		// Some Feishu events wrap post content in a locale key such as {"zh_cn": {...}}.
		var locales map[string]feishuPostBody
		if json.Unmarshal([]byte(rawContent), &locales) == nil {
			if zh, ok := locales["zh_cn"]; ok && len(zh.Content) > 0 {
				body = zh
			} else {
				for _, candidate := range locales {
					if len(candidate.Content) > 0 {
						body = candidate
						break
					}
				}
			}
		}
	}
	var lines []string
	if title := strings.TrimSpace(body.Title); title != "" {
		lines = append(lines, title)
	}
	var media []feishuMediaItem
	mentioned := false
	for _, paragraph := range body.Content {
		var line strings.Builder
		for _, elem := range paragraph {
			switch elem.Tag {
			case "text":
				line.WriteString(elem.Text)
			case "at":
				if botOpenID != "" && elem.UserID == botOpenID {
					mentioned = true
				} else if strings.TrimSpace(elem.Text) != "" {
					line.WriteString(elem.Text)
				}
			case "img":
				if key := strings.TrimSpace(elem.ImageKey); key != "" {
					media = append(media, feishuMediaItem{
						MessageID:    messageID,
						FileKey:      key,
						ResourceType: "image",
					})
				}
			case "media":
				if key := strings.TrimSpace(elem.FileKey); key != "" {
					name := strings.TrimSpace(elem.FileName)
					if name == "" {
						name = "video_" + time.Now().Format("150405") + ".mp4"
					}
					media = append(media, feishuMediaItem{
						MessageID:    messageID,
						FileKey:      key,
						ResourceType: "file",
						FileName:     name,
					})
				}
			}
		}
		if trimmed := strings.TrimSpace(line.String()); trimmed != "" {
			lines = append(lines, trimmed)
		}
	}
	return strings.Join(lines, "\n"), mentioned, media
}

func feishuAttachSessionKey(binding, submitterID string) string {
	return groupKey("attach-target", binding, submitterID)
}

func (app *App) resolveGroupFeishuActor(projectID int64, conf map[string]string) (domain.User, bool) {
	actorID, _ := strconv.ParseInt(conf["submitter_id"], 10, 64)
	actor, ok := app.store.UserByID(actorID)
	if !ok || actor.Status != "active" || !app.store.CanViewProject(actor, projectID) ||
		!slices.ContainsFunc(app.store.ListProjectMembers(projectID), func(m domain.ProjectMember) bool { return m.UserID == actorID }) {
		return domain.User{}, false
	}
	return actor, true
}

func defaultFeishuAttachmentFileName(item feishuMediaItem, detectedName string, data []byte, seq int) string {
	name := strings.TrimSpace(item.FileName)
	if name == "" {
		name = strings.TrimSpace(detectedName)
	}
	name = filepath.Base(strings.ReplaceAll(name, "\\", "/"))
	if name != "" && name != "." && name != "/" {
		return name
	}
	stamp := time.Now().Format("150405")
	if seq > 1 {
		stamp += fmt.Sprintf("_%d", seq)
	}
	ext := ".bin"
	ct := http.DetectContentType(data)
	switch {
	case strings.HasPrefix(ct, "image/png"):
		ext = ".png"
	case strings.HasPrefix(ct, "image/jpeg"):
		ext = ".jpg"
	case strings.HasPrefix(ct, "image/gif"):
		ext = ".gif"
	case strings.HasPrefix(ct, "image/webp"):
		ext = ".webp"
	case strings.HasPrefix(ct, "video/mp4"):
		ext = ".mp4"
	case strings.HasPrefix(ct, "video/webm"):
		ext = ".webm"
	case strings.HasPrefix(ct, "application/pdf"):
		ext = ".pdf"
	case item.ResourceType == "image":
		ext = ".png"
	}
	prefix := "attachment_"
	if item.ResourceType == "image" {
		prefix = "screenshot_"
	} else if strings.HasPrefix(ct, "video/") {
		prefix = "video_"
	}
	return prefix + stamp + ext
}

func formatAttachmentSize(size int64) string {
	switch {
	case size >= 1<<20:
		return fmt.Sprintf("%.1f MB", float64(size)/(1<<20))
	case size >= 1<<10:
		return fmt.Sprintf("%.1f KB", float64(size)/(1<<10))
	default:
		return fmt.Sprintf("%d B", size)
	}
}

func (app *App) saveFeishuAttachments(ctx context.Context, projectID int64, actor domain.User, token, kind string, targetID int64, items []feishuMediaItem) ([]domain.Attachment, string, error) {
	if len(items) == 0 {
		return nil, "未检测到可上传的截图、视频或文件。", nil
	}
	var saved []domain.Attachment
	for idx, item := range items {
		data, headerName, err := app.feishu.downloadResource(ctx, token, item.MessageID, item.FileKey, item.ResourceType)
		if err != nil {
			if strings.Contains(err.Error(), "50MB") || strings.Contains(err.Error(), "为空") {
				return saved, err.Error(), nil
			}
			return saved, "无法下载飞书附件，请确认飞书应用已开通「获取消息中的资源文件（im:resource）」权限后重试。", nil
		}
		fileName := defaultFeishuAttachmentFileName(item, headerName, data, idx+1)
		staged, status, msg := app.stageAttachmentBytes(fileName, data, projectID, targetID)
		if status != 0 {
			return saved, "保存附件失败：" + msg, nil
		}
		att, err := app.store.CreateAttachment(store.CreateAttachmentInput{
			ProjectID:   projectID,
			TargetType:  kind,
			TargetID:    targetID,
			FileName:    staged.Input.FileName,
			FileSize:    staged.Input.FileSize,
			ContentType: staged.Input.ContentType,
			StorageKey:  staged.Input.StorageKey,
		}, actor)
		if err != nil {
			staged.cleanup()
			reply, storeErr := groupWorkStoreError(err)
			return saved, reply, storeErr
		}
		saved = append(saved, att)
	}
	if len(saved) > 0 {
		app.activityChanges.notify()
	}
	return saved, "", nil
}

func (app *App) handleFeishuAttachCommand(ctx context.Context, projectID int64, conf map[string]string, actor domain.User, identity feishuIdentity, binding, messageID, parentID string, cmd groupWorkCommand, embeddedMedia []feishuMediaItem) (string, error) {
	delivery := groupKey("delivery", binding, messageID)
	now := time.Now()
	claimed, prevReply, err := app.store.ClaimGroupBotRecord(projectID, delivery, "processing/"+strconv.FormatInt(now.Unix(), 10), now.Add(7*24*time.Hour))
	if err != nil {
		return "", err
	}
	if !claimed {
		if strings.HasPrefix(prevReply, "processing/") {
			return "", nil
		}
		return prevReply, nil
	}
	finish := func(reply string) (string, error) {
		return reply, app.store.FinishGroupBotRecord(projectID, delivery, reply)
	}

	attachKey := feishuAttachSessionKey(binding, conf["submitter_id"])
	if cmd.Action == "finish_attach" {
		stored, err := app.store.TakeGroupBotRecord(projectID, attachKey)
		if err != nil {
			return "", err
		}
		if stored == "" {
			return finish("当前没有进行中的附件上传。")
		}
		var session groupAttachSession
		if json.Unmarshal([]byte(stored), &session) == nil && session.TargetID > 0 {
			return finish(fmt.Sprintf("已完成附件上传：%s #%s「%s」（共上传 %d 个附件）。", groupWorkNames[session.Kind], session.PublicNumber, session.Title, session.UploadedCount))
		}
		return finish("已结束附件上传。")
	}

	item, reply, err := app.resolveGroupStatusItem(projectID, actor, &cmd)
	if err != nil {
		return "", err
	}
	if reply != "" {
		return finish(reply)
	}
	number := groupWorkNumber(cmd.Kind, item.ID, item.BugCode)
	title := strings.Join(strings.Fields(item.Title), " ")
	kindName := groupWorkNames[cmd.Kind]

	media := embeddedMedia
	if len(media) == 0 && strings.TrimSpace(parentID) != "" {
		if pType, pContent, err := app.feishu.getMessage(ctx, identity.token, parentID); err == nil {
			_, _, media = extractFeishuMessagePayload(pType, parentID, pContent, identity.openID)
		}
	}

	if len(media) > 0 {
		saved, problem, err := app.saveFeishuAttachments(ctx, projectID, actor, identity.token, cmd.Kind, item.ID, media)
		if err != nil {
			return "", err
		}
		if problem != "" {
			return finish(problem)
		}
		names := make([]string, 0, len(saved))
		for _, att := range saved {
			names = append(names, fmt.Sprintf("%s（%s）", att.FileName, formatAttachmentSize(att.FileSize)))
		}
		var lines []string
		lines = append(lines, fmt.Sprintf("已添加 %d 个附件到%s #%s %s", len(saved), kindName, number, title))
		lines = append(lines, "附件列表："+strings.Join(names, "、"))
		if link := app.groupWorkItemURL(cmd.Kind, item.ID); link != "" {
			lines = append(lines, "查看"+kindName+"："+link)
		}
		return finish(strings.Join(lines, "\n"))
	}

	// Start a 10-minute upload session so the user can send screenshots/videos/files directly.
	session := groupAttachSession{
		Kind:         cmd.Kind,
		TargetID:     item.ID,
		PublicNumber: number,
		Title:        title,
	}
	rawSession, _ := json.Marshal(session)
	_, _ = app.store.TakeGroupBotRecord(projectID, attachKey)
	if _, _, err := app.store.ClaimGroupBotRecord(projectID, attachKey, string(rawSession), now.Add(10*time.Minute)); err != nil {
		return "", err
	}
	prompt := fmt.Sprintf("等待上传附件：%s #%s「%s」\n请在 10 分钟内直接发送截图、视频或文件到本群（无需 @机器人，支持连续发送多个）。\n提示：全部发送完毕后请 @机器人 回复「完成」（或回复「1」取消）。", kindName, number, title)
	return finish(prompt)
}

func (app *App) handleFeishuSessionMediaUpload(ctx context.Context, projectID int64, conf map[string]string, actor domain.User, identity feishuIdentity, binding, messageID string, media []feishuMediaItem) (string, error) {
	if len(media) == 0 {
		return "", nil
	}
	attachKey := feishuAttachSessionKey(binding, conf["submitter_id"])
	stored, err := app.store.ReadGroupBotRecord(projectID, attachKey)
	if err != nil || stored == "" {
		return "", err
	}
	var session groupAttachSession
	if json.Unmarshal([]byte(stored), &session) != nil || session.TargetID <= 0 {
		return "", nil
	}

	delivery := groupKey("delivery", binding, messageID)
	now := time.Now()
	claimed, prevReply, err := app.store.ClaimGroupBotRecord(projectID, delivery, "processing/"+strconv.FormatInt(now.Unix(), 10), now.Add(7*24*time.Hour))
	if err != nil {
		return "", err
	}
	if !claimed {
		if strings.HasPrefix(prevReply, "processing/") {
			return "", nil
		}
		return prevReply, nil
	}
	finish := func(reply string) (string, error) {
		return reply, app.store.FinishGroupBotRecord(projectID, delivery, reply)
	}

	saved, problem, err := app.saveFeishuAttachments(ctx, projectID, actor, identity.token, session.Kind, session.TargetID, media)
	if err != nil {
		return "", err
	}
	if problem != "" {
		return finish(problem)
	}
	session.UploadedCount += len(saved)
	if updatedRaw, err := json.Marshal(session); err == nil {
		_, _ = app.store.ReplaceGroupBotRecord(projectID, attachKey, stored, string(updatedRaw), now.Add(10*time.Minute))
	}
	names := make([]string, 0, len(saved))
	for _, att := range saved {
		names = append(names, fmt.Sprintf("%s（%s）", att.FileName, formatAttachmentSize(att.FileSize)))
	}
	kindName := groupWorkNames[session.Kind]
	var lines []string
	lines = append(lines, fmt.Sprintf("已添加附件到%s #%s %s", kindName, session.PublicNumber, session.Title))
	lines = append(lines, "附件列表："+strings.Join(names, "、"))
	lines = append(lines, fmt.Sprintf("本次已上传：%d 个附件", session.UploadedCount))
	if link := app.groupWorkItemURL(session.Kind, session.TargetID); link != "" {
		lines = append(lines, "查看"+kindName+"："+link)
	}
	lines = append(lines, "提示：可继续直接发送更多截图/视频/文件；全部发完请 @机器人 回复「完成」。")
	return finish(strings.Join(lines, "\n"))
}
