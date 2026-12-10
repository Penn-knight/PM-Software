package storage

import (
	"context"
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"
)

type trackedBody struct {
	io.Reader
	reads, closes int
}

func (b *trackedBody) Read(p []byte) (int, error) { b.reads++; return b.Reader.Read(p) }
func (b *trackedBody) Close() error               { b.closes++; return nil }

func TestOpenObjectStreamsRangeAndPropagatesCancellation(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	body := &trackedBody{Reader: strings.NewReader("2345")}
	client := NewMinIOClient(MinIOConfig{Endpoint: "storage.test", Bucket: "files", HTTPClient: &http.Client{
		Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
			if r.Header.Get("Range") != "bytes=2-5" || r.Header.Get("If-Range") != `"revision"` {
				t.Fatal("range headers lost")
			}
			if r.Context() != ctx {
				t.Fatal("request cancellation lost")
			}
			return &http.Response{StatusCode: 206, ContentLength: 4, Header: http.Header{"Content-Range": {"bytes 2-5/10"}}, Body: body}, nil
		}),
	}})
	response, err := client.OpenObject(ctx, "clip.mp4", "bytes=2-5", `"revision"`)
	if err != nil {
		t.Fatal(err)
	}
	if body.reads != 0 || body.closes != 0 {
		t.Fatal("OpenObject consumed the stream")
	}
	data, err := io.ReadAll(response.Body)
	response.Body.Close()
	if err != nil || string(data) != "2345" || body.closes != 1 {
		t.Fatalf("data=%q err=%v closes=%d", data, err, body.closes)
	}
}

type roundTripFunc func(*http.Request) (*http.Response, error)

func (fn roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return fn(r) }

func TestOpenObjectRejectsUpstreamErrorsAndClosesBody(t *testing.T) {
	for _, status := range []int{http.StatusForbidden, http.StatusNotFound, http.StatusServiceUnavailable} {
		body := &trackedBody{Reader: strings.NewReader(strings.Repeat("x", 8192))}
		client := NewMinIOClient(MinIOConfig{Endpoint: "storage.test", Bucket: "files", HTTPClient: &http.Client{
			Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
				return &http.Response{StatusCode: status, Body: body}, nil
			}),
		}})
		response, err := client.OpenObject(context.Background(), "file.bin", "", "")
		if response != nil || err == nil || body.closes != 1 || len(err.Error()) > 4300 {
			t.Fatalf("status=%d response=%v err=%v closes=%d", status, response, err, body.closes)
		}
	}
}

func TestOpenObjectReturnsUnsatisfiedRangeForCallerToForward(t *testing.T) {
	body := &trackedBody{Reader: strings.NewReader("range not satisfiable")}
	client := NewMinIOClient(MinIOConfig{Endpoint: "storage.test", Bucket: "files", HTTPClient: &http.Client{
		Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
			return &http.Response{StatusCode: 416, Header: http.Header{"Content-Range": {"bytes */10"}}, Body: body}, nil
		}),
	}})
	response, err := client.OpenObject(context.Background(), "file.bin", "bytes=20-30", "")
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	if response.StatusCode != 416 || response.Header.Get("Content-Range") != "bytes */10" || body.reads != 0 || body.closes != 0 {
		t.Fatal("range response was consumed or lost")
	}
}

func TestOpenObjectCancelledRequestDoesNotRetry(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	calls := 0
	client := NewMinIOClient(MinIOConfig{Endpoint: "storage.test", Bucket: "files", HTTPClient: &http.Client{
		Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
			calls++
			return nil, r.Context().Err()
		}),
	}})
	response, err := client.OpenObject(ctx, "file.bin", "", "")
	if response != nil || !errors.Is(err, context.Canceled) || calls != 1 {
		t.Fatalf("response=%v err=%v calls=%d", response, err, calls)
	}
}

func TestEnsureBucketHTTPStatusHandling(t *testing.T) {
	for _, tc := range []struct {
		name                string
		head, create, calls int
		wantError           bool
	}{
		{"exists", 200, 0, 1, false},
		{"create missing bucket", 404, 200, 2, false},
		{"head forbidden", 403, 0, 1, true},
		{"head unavailable", 503, 0, 1, true},
		{"create forbidden", 404, 403, 2, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			calls := 0
			client := NewMinIOClient(MinIOConfig{Endpoint: "storage.test", Bucket: "files", HTTPClient: &http.Client{
				Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
					calls++
					status := tc.head
					method := http.MethodHead
					if calls == 2 {
						status, method = tc.create, http.MethodPut
					}
					if r.Method != method || r.URL.Path != "/files" {
						t.Fatalf("unexpected request: %s %s", r.Method, r.URL)
					}
					return &http.Response{StatusCode: status, Header: make(http.Header), Body: io.NopCloser(strings.NewReader("storage response")), Request: r}, nil
				}),
			}})
			err := client.EnsureBucket("files")
			if (err != nil) != tc.wantError || calls != tc.calls {
				t.Fatalf("error=%v calls=%d; want error=%v calls=%d", err, calls, tc.wantError, tc.calls)
			}
		})
	}
}

func TestEnsureBucketTransportErrorDoesNotCreate(t *testing.T) {
	want := errors.New("offline")
	calls := 0
	client := NewMinIOClient(MinIOConfig{Endpoint: "storage.test", HTTPClient: &http.Client{
		Transport: roundTripFunc(func(*http.Request) (*http.Response, error) { calls++; return nil, want }),
	}})
	if err := client.EnsureBucket("files"); !errors.Is(err, want) || calls != 1 {
		t.Fatalf("error=%v calls=%d", err, calls)
	}
}
