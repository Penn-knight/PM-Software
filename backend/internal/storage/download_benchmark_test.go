package storage

import (
	"context"
	"io"
	"net/http"
	"testing"
)

// Generate the payload on demand so the fixture does not allocate a full file.
type zeroReader struct{}

func (zeroReader) Read(p []byte) (int, error) {
	clear(p)
	return len(p), nil
}

// Use an ordinary writer: io.Discard's ReaderFrom optimization would mask the
// fixed copy buffer used by an HTTP response writer.
type discardWriter struct{}

func (discardWriter) Write(p []byte) (int, error) { return len(p), nil }

func BenchmarkObjectDownload(b *testing.B) {
	const size = 16 << 20
	client := NewMinIOClient(MinIOConfig{Endpoint: "storage.test", Bucket: "files", HTTPClient: &http.Client{
		Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
			return &http.Response{StatusCode: http.StatusOK, ContentLength: size, Header: make(http.Header), Body: io.NopCloser(io.LimitReader(zeroReader{}, size))}, nil
		}),
	}})
	for _, mode := range []string{"buffered", "streamed"} {
		b.Run(mode, func(b *testing.B) {
			b.ReportAllocs()
			b.SetBytes(size)
			for i := 0; i < b.N; i++ {
				if mode == "buffered" {
					data, err := client.GetObject("file.bin")
					if err != nil || len(data) != size {
						b.Fatalf("download length=%d error=%v", len(data), err)
					}
					continue
				}
				response, err := client.OpenObject(context.Background(), "file.bin", "", "")
				if err != nil {
					b.Fatal(err)
				}
				n, err := io.Copy(discardWriter{}, response.Body)
				response.Body.Close()
				if err != nil || n != size {
					b.Fatalf("download length=%d error=%v", n, err)
				}
			}
		})
	}
}
