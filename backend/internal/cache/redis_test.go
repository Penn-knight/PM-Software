package cache

import (
	"bufio"
	"errors"
	"io"
	"net"
	"strings"
	"testing"
	"time"
)

func TestBulkResponseValidation(t *testing.T) {
	for _, tc := range []struct {
		response, want string
		invalid        bool
	}{
		{"$3\r\nabc\r\n", "abc", false},
		{"$0\r\n\r\n", "", false},
		{"$-1\r\n", "", false},
		{"$-2\r\n", "", true},
		{"$9223372036854775807\r\n", "", true},
		{"$3\r\nabcXX", "", true},
		{"$3\r\nab", "", true},
		{"*2\r\n$1\r\na\r\n$1\r\nb\r\n", "", true},
	} {
		t.Run(tc.response, func(t *testing.T) {
			client := &RedisClient{reader: bufio.NewReader(strings.NewReader(tc.response))}
			got, err := client.readResponse()
			if (err != nil) != tc.invalid || got != tc.want {
				t.Fatalf("response=%q got=%q err=%v", tc.response, got, err)
			}
		})
	}
}

func TestWriteFailureReconnectsWithoutDeadlock(t *testing.T) {
	broken, peer := net.Pipe()
	broken.Close()
	peer.Close()
	conn, server := net.Pipe()
	defer server.Close()
	client := &RedisClient{conn: broken, timeout: time.Second,
		dial: func(string, string, time.Duration) (net.Conn, error) { return conn, nil }}
	go func() {
		command := make([]byte, len("*1\r\n$4\r\nPING\r\n"))
		if _, err := io.ReadFull(server, command); err == nil {
			_, _ = io.WriteString(server, "+PONG\r\n")
		}
	}()
	done := make(chan error, 1)
	go func() { done <- client.Ping() }()
	select {
	case err := <-done:
		client.Close()
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(2 * time.Second):
		// Avoid blocking cleanup on the same mutex when testing a regression.
		t.Fatal("Redis reconnect deadlocked")
	}
}

func TestReadTimeoutDiscardsConnectionWithoutRetry(t *testing.T) {
	conn, server := net.Pipe()
	defer server.Close()
	client := &RedisClient{conn: conn, reader: bufio.NewReader(conn), timeout: 30 * time.Millisecond}
	go func() { _, _ = io.Copy(io.Discard, server) }()
	err := client.Ping()
	var timeout net.Error
	if !errors.As(err, &timeout) || !timeout.Timeout() {
		t.Fatalf("expected timeout, got %v", err)
	}
	if client.conn != nil || client.reader != nil {
		t.Fatal("timed-out response connection was retained")
	}
}

func TestWriteTimeoutAndFailedReconnectReturn(t *testing.T) {
	conn, server := net.Pipe()
	defer server.Close()
	dialError := errors.New("unavailable")
	client := &RedisClient{conn: conn, reader: bufio.NewReader(conn), timeout: 30 * time.Millisecond,
		dial: func(string, string, time.Duration) (net.Conn, error) { return nil, dialError }}
	if err := client.Ping(); !errors.Is(err, dialError) {
		t.Fatalf("expected reconnect error, got %v", err)
	}
	if client.conn != nil {
		t.Fatal("failed reconnect retained the old connection")
	}
	if err := client.Ping(); !errors.Is(err, dialError) {
		t.Fatalf("subsequent command did not return: %v", err)
	}
}
