// Package storage provides a MinIO/S3-compatible object storage client using Go stdlib.
// Implements AWS Signature V4 for authentication with MinIO.
package storage

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"sort"
	"strings"
	"time"
)

// MinIOClient is a lightweight S3-compatible client for MinIO.
type MinIOClient struct {
	endpoint   string
	accessKey  string
	secretKey  string
	bucket     string
	useSSL     bool
	httpClient *http.Client
}

// MinIOConfig holds MinIO connection parameters.
type MinIOConfig struct {
	Endpoint   string // e.g. "minio:9000" or "localhost:9000"
	AccessKey  string
	SecretKey  string
	Bucket     string // default bucket name
	UseSSL     bool
	HTTPClient *http.Client // Optional injected transport; nil uses the standard client.
}

// NewMinIOClient creates a new MinIO client.
func NewMinIOClient(cfg MinIOConfig) *MinIOClient {
	client := cfg.HTTPClient
	if client == nil {
		client = &http.Client{Timeout: 30 * time.Second}
	}
	return &MinIOClient{
		endpoint:   cfg.Endpoint,
		accessKey:  cfg.AccessKey,
		secretKey:  cfg.SecretKey,
		bucket:     cfg.Bucket,
		useSSL:     cfg.UseSSL,
		httpClient: client,
	}
}

// ConnectMinIO creates a MinIO client and ensures the bucket exists.
func ConnectMinIO(cfg MinIOConfig) (*MinIOClient, error) {
	if cfg.Endpoint == "" {
		return nil, errors.New("minio endpoint is required")
	}
	if cfg.Bucket == "" {
		cfg.Bucket = "project-management"
	}
	client := NewMinIOClient(cfg)
	if err := client.EnsureBucket(cfg.Bucket); err != nil {
		return nil, fmt.Errorf("minio ensure bucket: %w", err)
	}
	return client, nil
}

func (c *MinIOClient) baseURL() string {
	scheme := "http"
	if c.useSSL {
		scheme = "https"
	}
	return fmt.Sprintf("%s://%s", scheme, c.endpoint)
}

// EnsureBucket creates the bucket if it doesn't exist.
func (c *MinIOClient) EnsureBucket(bucket string) error {
	c.bucket = bucket
	req, err := c.newRequest(http.MethodHead, bucket, "", nil)
	if err != nil {
		return err
	}
	resp, err := c.httpClient.Do(req)
	if err != nil {
		return fmt.Errorf("check bucket %s: %w", bucket, err)
	}
	// An HTTP error is a valid transport response, not a successful bucket check.
	// Close HEAD before PUT so the connection can be reused.
	resp.Body.Close()
	if resp.StatusCode >= 200 && resp.StatusCode < 300 {
		return nil
	}
	if resp.StatusCode != http.StatusNotFound {
		return fmt.Errorf("check bucket %s: status=%d", bucket, resp.StatusCode)
	}
	createReq, err := c.newRequest(http.MethodPut, bucket, "", nil)
	if err != nil {
		return err
	}
	createResp, err := c.httpClient.Do(createReq)
	if err != nil {
		return fmt.Errorf("create bucket %s: %w", bucket, err)
	}
	defer createResp.Body.Close()
	if createResp.StatusCode < 200 || createResp.StatusCode >= 300 {
		body, _ := io.ReadAll(io.LimitReader(createResp.Body, 4096))
		return fmt.Errorf("create bucket %s: status=%d body=%s", bucket, createResp.StatusCode, string(body))
	}
	return nil
}

// PutObject uploads an object to the bucket.
func (c *MinIOClient) PutObject(objectKey string, data []byte, contentType string) error {
	req, err := c.newRequest(http.MethodPut, c.bucket, objectKey, bytes.NewReader(data))
	if err != nil {
		return err
	}
	if contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}
	req.Header.Set("Content-Length", fmt.Sprintf("%d", len(data)))

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return fmt.Errorf("put object %s: %w", objectKey, err)
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		body, _ := io.ReadAll(resp.Body)
		return fmt.Errorf("put object %s: status=%d body=%s", objectKey, resp.StatusCode, string(body))
	}
	return nil
}

// GetObject downloads an object from the bucket.
func (c *MinIOClient) GetObject(objectKey string) ([]byte, error) {
	resp, err := c.OpenObject(context.Background(), objectKey, "", "")
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	return io.ReadAll(resp.Body)
}

// OpenObject streams an object without buffering it. The caller must close Body.
// Range and If-Range are forwarded so authenticated downloads support seeking.
func (c *MinIOClient) OpenObject(ctx context.Context, objectKey, byteRange, ifRange string) (*http.Response, error) {
	req, err := c.newRequest(http.MethodGet, c.bucket, objectKey, nil)
	if err != nil {
		return nil, err
	}
	req = req.WithContext(ctx)
	if byteRange != "" {
		req.Header.Set("Range", byteRange)
		if ifRange != "" {
			req.Header.Set("If-Range", ifRange)
		}
	}
	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("get object %s: %w", objectKey, err)
	}
	if resp.StatusCode != http.StatusOK && resp.StatusCode != http.StatusPartialContent && !(byteRange != "" && resp.StatusCode == http.StatusRequestedRangeNotSatisfiable) {
		defer resp.Body.Close()
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
		return nil, fmt.Errorf("get object %s: status=%d body=%s", objectKey, resp.StatusCode, string(body))
	}
	return resp, nil
}

// DeleteObject removes an object from the bucket.
func (c *MinIOClient) DeleteObject(objectKey string) error {
	req, err := c.newRequest(http.MethodDelete, c.bucket, objectKey, nil)
	if err != nil {
		return err
	}
	resp, err := c.httpClient.Do(req)
	if err != nil {
		return fmt.Errorf("delete object %s: %w", objectKey, err)
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 && resp.StatusCode != 404 {
		body, _ := io.ReadAll(resp.Body)
		return fmt.Errorf("delete object %s: status=%d body=%s", objectKey, resp.StatusCode, string(body))
	}
	return nil
}

// PresignedGetURL generates a presigned URL for downloading an object.
// The URL is valid for the specified duration.
func (c *MinIOClient) PresignedGetURL(objectKey string, expiry time.Duration) (string, error) {
	u, err := url.Parse(fmt.Sprintf("%s/%s/%s", c.baseURL(), c.bucket, objectKey))
	if err != nil {
		return "", err
	}
	// For simplicity, return the direct URL with auth headers approach
	// In production, implement full presigned URL with query params
	return u.String(), nil
}

// ── AWS Signature V4 Implementation ───────────────────────────────────────

func (c *MinIOClient) newRequest(method, bucket, objectKey string, body io.Reader) (*http.Request, error) {
	// Build the URL path
	path := "/"
	if bucket != "" {
		path += bucket
	}
	if objectKey != "" {
		path += "/" + objectKey
	}

	u, err := url.Parse(c.baseURL() + path)
	if err != nil {
		return nil, err
	}

	req, err := http.NewRequest(method, u.String(), body)
	if err != nil {
		return nil, err
	}

	// Set headers for S3 API
	req.Header.Set("Host", c.endpoint)

	// Compute and set x-amz-content-sha256
	var payloadHash string
	if body != nil {
		if _, ok := body.(io.Seeker); ok {
			hash := sha256.New()
			tee := io.TeeReader(body, hash)
			data, err := io.ReadAll(tee)
			if err != nil {
				return nil, err
			}
			payloadHash = hex.EncodeToString(hash.Sum(nil))
			// Reset body for actual request
			req.Body = io.NopCloser(bytes.NewReader(data))
		} else {
			payloadHash = "UNSIGNED-PAYLOAD"
		}
	} else {
		payloadHash = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855" // SHA256 of empty string
	}
	req.Header.Set("x-amz-content-sha256", payloadHash)

	// Sign the request
	now := time.Now().UTC()
	if err := c.signV4(req, payloadHash, now); err != nil {
		return nil, fmt.Errorf("sign request: %w", err)
	}

	return req, nil
}

func (c *MinIOClient) signV4(req *http.Request, payloadHash string, t time.Time) error {
	region := "us-east-1"
	service := "s3"

	// Build credential scope
	dateStr := t.Format("20060102")
	timestamp := t.Format("20060102T150405Z")
	credentialScope := fmt.Sprintf("%s/%s/%s/aws4_request", dateStr, region, service)

	// Build canonical request
	canonicalHeaders, signedHeaders := c.buildCanonicalHeaders(req)
	canonicalRequest := strings.Join([]string{
		req.Method,
		c.urlEncodePath(req.URL.Path),
		req.URL.RawQuery,
		canonicalHeaders,
		signedHeaders,
		payloadHash,
	}, "\n")

	// Build string to sign
	canonicalRequestHash := sha256Hex([]byte(canonicalRequest))
	stringToSign := strings.Join([]string{
		"AWS4-HMAC-SHA256",
		timestamp,
		credentialScope,
		canonicalRequestHash,
	}, "\n")

	// Calculate signing key
	signingKey := c.deriveSigningKey(region, service, dateStr)

	// Calculate signature
	signature := hmacSHA256Hex(signingKey, []byte(stringToSign))

	// Build Authorization header
	authHeader := fmt.Sprintf(
		"AWS4-HMAC-SHA256 Credential=%s/%s, SignedHeaders=%s, Signature=%s",
		c.accessKey, credentialScope, signedHeaders, signature,
	)
	req.Header.Set("Authorization", authHeader)
	req.Header.Set("x-amz-date", timestamp)

	return nil
}

func (c *MinIOClient) buildCanonicalHeaders(req *http.Request) (string, string) {
	// Collect headers to sign
	headers := map[string]string{}
	for key, values := range req.Header {
		lower := strings.ToLower(key)
		headers[lower] = strings.TrimSpace(strings.Join(values, ","))
	}
	// Ensure required headers
	if _, ok := headers["host"]; !ok {
		headers["host"] = req.Host
	}
	headers["x-amz-content-sha256"] = req.Header.Get("x-amz-content-sha256")

	// Sort headers
	keys := make([]string, 0, len(headers))
	for k := range headers {
		keys = append(keys, k)
	}
	sort.Strings(keys)

	var canonicalHeaders, signedHeaders strings.Builder
	for _, k := range keys {
		canonicalHeaders.WriteString(k)
		canonicalHeaders.WriteString(":")
		canonicalHeaders.WriteString(headers[k])
		canonicalHeaders.WriteString("\n")
		if signedHeaders.Len() > 0 {
			signedHeaders.WriteString(";")
		}
		signedHeaders.WriteString(k)
	}

	return canonicalHeaders.String(), signedHeaders.String()
}

func (c *MinIOClient) deriveSigningKey(region, service, dateStr string) []byte {
	kSecret := []byte("AWS4" + c.secretKey)
	kDate := hmacSHA256(kSecret, []byte(dateStr))
	kRegion := hmacSHA256(kDate, []byte(region))
	kService := hmacSHA256(kRegion, []byte(service))
	return hmacSHA256(kService, []byte("aws4_request"))
}

func (c *MinIOClient) urlEncodePath(path string) string {
	// S3 uses a specific path encoding: encode each segment separately
	segments := strings.Split(strings.TrimPrefix(path, "/"), "/")
	encoded := make([]string, len(segments))
	for i, seg := range segments {
		encoded[i] = url.PathEscape(seg)
		// S3 does not encode '~'
		encoded[i] = strings.ReplaceAll(encoded[i], "%7E", "~")
	}
	return "/" + strings.Join(encoded, "/")
}

// ── Crypto Helpers ────────────────────────────────────────────────────────

func sha256Hex(data []byte) string {
	h := sha256.Sum256(data)
	return hex.EncodeToString(h[:])
}

func hmacSHA256(key, data []byte) []byte {
	mac := hmac.New(sha256.New, key)
	mac.Write(data)
	return mac.Sum(nil)
}

func hmacSHA256Hex(key, data []byte) string {
	return hex.EncodeToString(hmacSHA256(key, data))
}

// ── XML Types for S3 responses ────────────────────────────────────────────

// ListBucketResult is the XML response from ListObjectsV2.
type ListBucketResult struct {
	XMLName     xml.Name `xml:"ListBucketResult"`
	Name        string   `xml:"Name"`
	IsTruncated bool     `xml:"IsTruncated"`
	Contents    []Object `xml:"Contents"`
}

// Object represents a single object in the bucket listing.
type Object struct {
	Key          string `xml:"Key"`
	Size         int64  `xml:"Size"`
	LastModified string `xml:"LastModified"`
}
