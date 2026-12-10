package app

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"encoding/xml"
	"errors"
	"io"
	"os"
	"strings"
	"sync"

	"project-management-system/backend/internal/store"
)

// Files are immutable by revision. Cache only the definitions, never votes or reader information.
type nativeBlockDefinitions struct {
	polls     map[string]json.RawMessage
	reminders map[string]int64
}
type nativeBlockCache struct {
	sync.Mutex
	files map[string]*nativeBlockDefinitions
	order []string
}

func (app *App) nativeDocumentBlocks(ctx context.Context, revision string) (*nativeBlockDefinitions, error) {
	cache := &app.blockFiles
	cache.Lock()
	cached, ok := cache.files[revision]
	cache.Unlock()
	if ok {
		return cached, nil
	}
	var definitions *nativeBlockDefinitions
	if app.minio != nil {
		response, err := app.minio.OpenObject(ctx, revision, "", "")
		if err == nil {
			defer response.Body.Close()
			data, err := io.ReadAll(io.LimitReader(response.Body, maxMultipartUploadSize+1))
			if err != nil {
				return nil, err
			}
			if int64(len(data)) > maxMultipartUploadSize {
				return nil, store.ErrNotFound
			}
			definitions, err = fileBlockDefinitions(bytes.NewReader(data), int64(len(data)))
			if err != nil {
				return nil, err
			}
		} else if ctx.Err() != nil {
			return nil, ctx.Err()
		}
	}
	if definitions == nil {
		path, err := localAttachmentPath(revision)
		if err != nil {
			return nil, store.ErrNotFound
		}
		file, err := os.Open(path)
		if os.IsNotExist(err) {
			return nil, store.ErrNotFound
		}
		if err != nil {
			return nil, err
		}
		defer file.Close()
		info, err := file.Stat()
		if err != nil {
			return nil, err
		}
		if !info.Mode().IsRegular() || info.Size() > maxMultipartUploadSize {
			return nil, store.ErrNotFound
		}
		definitions, err = fileBlockDefinitions(file, info.Size())
		if err != nil {
			return nil, err
		}
	}
	size := len(definitions.reminders) * 48
	for _, entry := range definitions.polls {
		size += len(entry)
	}
	if size <= 1<<20 {
		cache.Lock()
		if cache.files == nil {
			cache.files = make(map[string]*nativeBlockDefinitions)
		}
		if _, found := cache.files[revision]; !found {
			if len(cache.order) >= 16 {
				delete(cache.files, cache.order[0])
				cache.order = cache.order[1:]
			}
			cache.order = append(cache.order, revision)
			cache.files[revision] = definitions
		}
		cache.Unlock()
	}
	return definitions, nil
}

func fileBlockDefinitions(reader io.ReaderAt, size int64) (*nativeBlockDefinitions, error) {
	pkg, err := zip.NewReader(reader, size)
	if err != nil {
		return nil, store.ErrNotFound
	}
	part, err := pkg.Open(wordDocumentFormat.mainPart)
	if err != nil {
		return nil, store.ErrNotFound
	}
	defer part.Close()
	xmlReader := xml.NewDecoder(io.LimitReader(part, 64<<20))
	definitions := &nativeBlockDefinitions{polls: make(map[string]json.RawMessage), reminders: make(map[string]int64)}
	duplicate := make(map[string]bool)
	for {
		token, err := xmlReader.Token()
		if errors.Is(err, io.EOF) {
			for id := range duplicate {
				delete(definitions.reminders, id)
			}
			return definitions, nil
		}
		if err != nil {
			return nil, store.ErrNotFound
		}
		tag, ok := token.(xml.StartElement)
		if !ok || tag.Name != (xml.Name{Space: wordNS, Local: "r"}) {
			continue
		}
		var run struct {
			Style struct {
				Value string `xml:"val,attr"`
			} `xml:"rPr>rStyle"`
			Text []string `xml:"t"`
		}
		if err := xmlReader.DecodeElement(&run, &tag); err != nil {
			return nil, store.ErrNotFound
		}
		raw := strings.Join(run.Text, "")
		switch run.Style.Value {
		case "PMPoll":
			if id, data := store.PublishedPoll(raw); id != "" {
				definitions.polls[id] = data
			}
		case "PMDateReminder":
			if id, at := documentReminderTime(raw); id != "" {
				if _, ok := definitions.reminders[id]; ok {
					duplicate[id] = true
				}
				definitions.reminders[id] = at.Unix()
			}
		}
	}
}
