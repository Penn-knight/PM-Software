// Package cache provides a lightweight Redis client using Go stdlib.
// Implements Redis RESP protocol for basic GET/SET/DEL/EXPIRE operations.
package cache

import (
	"bufio"
	"errors"
	"fmt"
	"io"
	"net"
	"strconv"
	"strings"
	"sync"
	"time"
)

// RedisClient is a minimal Redis client using RESP protocol over TCP.
type RedisClient struct {
	mu      sync.Mutex
	addr    string
	conn    net.Conn
	reader  *bufio.Reader
	timeout time.Duration
	dial    func(string, string, time.Duration) (net.Conn, error)
}

// NewRedisClient creates a new Redis client connected to the given address.
func NewRedisClient(addr string) (*RedisClient, error) {
	client := &RedisClient{
		addr:    addr,
		timeout: 5 * time.Second,
	}
	if err := client.connect(); err != nil {
		return nil, err
	}
	return client, nil
}

func (c *RedisClient) connect() error {
	dial := c.dial
	if dial == nil {
		dial = net.DialTimeout
	}
	conn, err := dial("tcp", c.addr, c.timeout)
	if err != nil {
		return fmt.Errorf("redis connect %s: %w", c.addr, err)
	}
	c.conn = conn
	c.reader = bufio.NewReader(conn)
	return nil
}

// reconnectLocked is called only while do holds mu.
func (c *RedisClient) reconnectLocked() error {
	if c.conn != nil {
		c.conn.Close()
	}
	c.conn = nil
	c.reader = nil
	return c.connect()
}

func (c *RedisClient) writeCommand(cmd string, args ...string) error {
	// Build RESP command: *<n>\r\n$<len>\r\n<arg>\r\n...
	var sb strings.Builder
	sb.WriteString(fmt.Sprintf("*%d\r\n", len(args)+1))
	sb.WriteString(fmt.Sprintf("$%d\r\n%s\r\n", len(cmd), cmd))
	for _, arg := range args {
		sb.WriteString(fmt.Sprintf("$%d\r\n%s\r\n", len(arg), arg))
	}
	_, err := c.conn.Write([]byte(sb.String()))
	return err
}

func (c *RedisClient) readResponse() (string, error) {
	line, err := c.reader.ReadString('\n')
	if err != nil {
		return "", err
	}
	line = strings.TrimRight(line, "\r\n")
	if len(line) == 0 {
		return "", errors.New("empty redis response")
	}

	switch line[0] {
	case '+': // Simple string
		return line[1:], nil
	case '-': // Error
		return "", errors.New("redis error: " + line[1:])
	case ':': // Integer
		return line[1:], nil
	case '$': // Bulk string
		length, err := strconv.Atoi(line[1:])
		if err != nil {
			return "", fmt.Errorf("invalid bulk string length: %s", line[1:])
		}
		if length == -1 {
			return "", nil // null bulk string
		}
		if length < 0 || length > int(^uint(0)>>1)-2 {
			return "", fmt.Errorf("invalid bulk string length: %d", length)
		}
		// Grow only as bytes arrive: a corrupt length must not cause a huge
		// allocation before the server has sent any payload.
		buf, err := io.ReadAll(io.LimitReader(c.reader, int64(length)+2))
		if err != nil {
			return "", err
		}
		if len(buf) != length+2 {
			return "", io.ErrUnexpectedEOF
		}
		if buf[length] != '\r' || buf[length+1] != '\n' {
			return "", errors.New("invalid bulk string terminator")
		}
		return string(buf[:length]), nil
	case '*': // Array
		// Scalar callers cannot consume an array. Fail so do discards the
		// connection rather than letting its elements become the next reply.
		return "", errors.New("unsupported redis array response")
	default:
		return "", fmt.Errorf("unknown redis response type: %c", line[0])
	}
}

func (c *RedisClient) do(cmd string, args ...string) (string, error) {
	c.mu.Lock()
	defer c.mu.Unlock()

	if c.conn == nil {
		if err := c.connect(); err != nil {
			return "", err
		}
	}
	write := func() error {
		if err := c.conn.SetDeadline(time.Now().Add(c.timeout)); err != nil {
			return err
		}
		return c.writeCommand(cmd, args...)
	}
	if err := write(); err != nil {
		// Try reconnect once
		if reconnectErr := c.reconnectLocked(); reconnectErr != nil {
			return "", reconnectErr
		}
		if err := write(); err != nil {
			c.conn.Close()
			c.conn = nil
			c.reader = nil
			return "", err
		}
	}
	result, err := c.readResponse()
	if err != nil {
		// Discard a partial/timed-out reply so it cannot be consumed by the next
		// command. Never retry after a read error: the write may have succeeded.
		c.conn.Close()
		c.conn = nil
		c.reader = nil
	}
	return result, err
}

// Ping checks if Redis is reachable.
func (c *RedisClient) Ping() error {
	result, err := c.do("PING")
	if err != nil {
		return err
	}
	if result != "PONG" {
		return fmt.Errorf("unexpected PING response: %s", result)
	}
	return nil
}

// Get retrieves a key's value. Returns empty string if key doesn't exist.
func (c *RedisClient) Get(key string) (string, error) {
	result, err := c.do("GET", key)
	if err != nil {
		return "", err
	}
	return result, nil
}

// Set stores a key-value pair with optional expiration in seconds.
func (c *RedisClient) Set(key, value string, expireSeconds int) error {
	if expireSeconds > 0 {
		_, err := c.do("SETEX", key, strconv.Itoa(expireSeconds), value)
		return err
	}
	_, err := c.do("SET", key, value)
	return err
}

// Del removes one or more keys.
func (c *RedisClient) Del(keys ...string) (int, error) {
	result, err := c.do("DEL", keys...)
	if err != nil {
		return 0, err
	}
	return strconv.Atoi(result)
}

// Incr increments a key by 1 and returns the new value.
func (c *RedisClient) Incr(key string) (int64, error) {
	result, err := c.do("INCR", key)
	if err != nil {
		return 0, err
	}
	return strconv.ParseInt(result, 10, 64)
}

// Expire sets a timeout on key in seconds.
func (c *RedisClient) Expire(key string, seconds int) error {
	_, err := c.do("EXPIRE", key, strconv.Itoa(seconds))
	return err
}

// HSet sets a hash field to a value.
func (c *RedisClient) HSet(hash, field, value string) error {
	_, err := c.do("HSET", hash, field, value)
	return err
}

// HGet gets a hash field value.
func (c *RedisClient) HGet(hash, field string) (string, error) {
	return c.do("HGET", hash, field)
}

// HGetAll gets all fields and values from a hash.
func (c *RedisClient) HGetAll(hash string) (map[string]string, error) {
	result, err := c.do("HGETALL", hash)
	if err != nil {
		return nil, err
	}
	// Parse RESP array response: *<n>\r\n$<len>\r\n<field>\r\n$<len>\r\n<value>\r\n...
	return nil, fmt.Errorf("HGETALL not yet implemented, raw: %s", result)
}

// Close closes the Redis connection.
func (c *RedisClient) Close() error {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.conn != nil {
		err := c.conn.Close()
		c.conn = nil
		c.reader = nil
		return err
	}
	return nil
}

// ── Connection Helper ─────────────────────────────────────────────────────

// RedisConfig holds Redis connection parameters.
type RedisConfig struct {
	Host     string
	Port     string
	Password string
	DB       int
}

// ConnectRedis creates a Redis client from a config, or returns nil if not configured.
func ConnectRedis(cfg RedisConfig) (*RedisClient, error) {
	if cfg.Host == "" {
		return nil, nil
	}
	if cfg.Port == "" {
		cfg.Port = "6379"
	}
	addr := net.JoinHostPort(cfg.Host, cfg.Port)
	client, err := NewRedisClient(addr)
	if err != nil {
		return nil, fmt.Errorf("redis connection failed: %w", err)
	}
	if err := client.Ping(); err != nil {
		client.Close()
		return nil, fmt.Errorf("redis ping failed: %w", err)
	}
	return client, nil
}
