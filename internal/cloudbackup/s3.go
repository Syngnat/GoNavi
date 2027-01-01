package cloudbackup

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
	"net/netip"
	"net/url"
	"strings"
	"time"
)

type s3Remote struct {
	config      RemoteConfig
	credentials Credentials
	client      *http.Client
}

type s3ErrorXML struct {
	Code     string `xml:"Code"`
	Message  string `xml:"Message"`
	Endpoint string `xml:"Endpoint"`
	Region   string `xml:"Region"`
}

func defaultS3RegionForHost(host string) string {
	lower := strings.ToLower(strings.TrimSpace(host))
	if strings.HasSuffix(lower, ".r2.cloudflarestorage.com") {
		return "auto"
	}
	return "us-east-1"
}

func (r *s3Remote) useVirtualHost(base *url.URL) bool {
	if base == nil {
		return false
	}
	style := NormalizeS3AddressingStyle(r.config.AddressingStyle)
	if style == S3AddressingPath {
		return false
	}
	host := strings.ToLower(strings.TrimSpace(base.Hostname()))
	bucket := strings.ToLower(strings.TrimSpace(r.config.Bucket))
	if host == "" || bucket == "" {
		return false
	}
	// Host is already bucket-prefixed (e.g. my-bucket.oss-cn-hangzhou.aliyuncs.com).
	if strings.HasPrefix(host, bucket+".") {
		return true
	}
	// IP addresses and localhost cannot be bucket-prefixed.
	if isLoopbackHost(host) || isIPAddress(host) {
		return false
	}
	if style == S3AddressingVirtualHost {
		return true
	}
	// Auto mode: prefer virtual-hosted style for cloud S3 providers that require or prefer it,
	// when the bucket name is DNS-safe without dots (avoiding wildcard TLS mismatch).
	if strings.Contains(bucket, ".") {
		return false
	}
	return strings.HasSuffix(host, ".aliyuncs.com") ||
		strings.HasSuffix(host, ".myqcloud.com") ||
		strings.HasSuffix(host, ".myhuaweicloud.com") ||
		strings.HasSuffix(host, ".qiniucs.com") ||
		strings.HasSuffix(host, ".amazonaws.com") ||
		strings.HasSuffix(host, ".amazonaws.com.cn")
}

func isIPAddress(host string) bool {
	_, err := netip.ParseAddr(strings.Trim(host, "[]"))
	return err == nil
}

func (r *s3Remote) buildTargetURL(objectKey string) (requestURL string, canonicalURI string, canonicalHost string, err error) {
	base, err := url.Parse(r.config.Endpoint)
	if err != nil {
		return "", "", "", err
	}

	virtualHost := r.useVirtualHost(base)
	var segments []string
	if basePath := strings.Trim(strings.TrimSpace(base.Path), "/"); basePath != "" {
		for _, segment := range strings.Split(basePath, "/") {
			if segment != "" {
				segments = append(segments, segment)
			}
		}
	}

	if virtualHost {
		hostname := strings.ToLower(strings.TrimSpace(base.Hostname()))
		bucketLower := strings.ToLower(strings.TrimSpace(r.config.Bucket))
		if !strings.HasPrefix(hostname, bucketLower+".") {
			port := base.Port()
			newHost := bucketLower + "." + hostname
			if port != "" {
				newHost += ":" + port
			}
			base.Host = newHost
		}
	} else {
		segments = append(segments, r.config.Bucket)
	}

	if trimmedKey := strings.Trim(strings.TrimSpace(objectKey), "/"); trimmedKey != "" {
		for _, segment := range strings.Split(trimmedKey, "/") {
			if segment != "" {
				segments = append(segments, segment)
			}
		}
	}

	if len(segments) == 0 {
		canonicalURI = "/"
		base.Path = "/"
		base.RawPath = "/"
	} else {
		encoded := make([]string, len(segments))
		for i, segment := range segments {
			encoded[i] = awsURIEncodeSegment(segment)
		}
		canonicalURI = "/" + strings.Join(encoded, "/")
		base.Path = "/" + strings.Join(segments, "/")
		base.RawPath = canonicalURI
	}

	canonicalHost = canonicalHostHeader(base)
	return base.String(), canonicalURI, canonicalHost, nil
}

func (r *s3Remote) objectURL() (string, string, error) {
	requestURL, canonicalURI, _, err := r.buildTargetURL(r.config.ObjectKey)
	return requestURL, canonicalURI, err
}

// awsURIEncodeSegment encodes a single S3 URI path segment per AWS SigV4 rules:
// unreserved characters (A-Z, a-z, 0-9, -, _, ., ~) stay literal; every other byte
// is percent-encoded with uppercase hex.
func awsURIEncodeSegment(segment string) string {
	const hexDigits = "0123456789ABCDEF"
	var builder strings.Builder
	builder.Grow(len(segment))
	for i := 0; i < len(segment); i++ {
		b := segment[i]
		if (b >= 'A' && b <= 'Z') ||
			(b >= 'a' && b <= 'z') ||
			(b >= '0' && b <= '9') ||
			b == '-' || b == '_' || b == '.' || b == '~' {
			builder.WriteByte(b)
			continue
		}
		builder.WriteByte('%')
		builder.WriteByte(hexDigits[b>>4])
		builder.WriteByte(hexDigits[b&0x0F])
	}
	return builder.String()
}

func (r *s3Remote) do(ctx context.Context, method string, objectKey string, body []byte) (*http.Response, error) {
	return r.doWithHeaders(ctx, method, objectKey, body, nil)
}

func (r *s3Remote) doWithHeaders(ctx context.Context, method string, objectKey string, body []byte, extraHeaders map[string]string) (*http.Response, error) {
	requestURL, canonicalURI, canonicalHost, err := r.buildTargetURL(objectKey)
	if err != nil {
		return nil, err
	}
	payloadHash := sha256Hex(body)
	now := time.Now().UTC()
	amzDate := now.Format("20060102T150405Z")
	date := now.Format("20060102")
	canonicalHeaders := "host:" + canonicalHost + "\n" + "x-amz-content-sha256:" + payloadHash + "\n" + "x-amz-date:" + amzDate + "\n"
	signedHeaders := "host;x-amz-content-sha256;x-amz-date"
	canonicalRequest := strings.Join([]string{method, canonicalURI, "", canonicalHeaders, signedHeaders, payloadHash}, "\n")
	credentialScope := date + "/" + r.config.Region + "/s3/aws4_request"
	stringToSign := strings.Join([]string{"AWS4-HMAC-SHA256", amzDate, credentialScope, sha256Hex([]byte(canonicalRequest))}, "\n")
	signature := hex.EncodeToString(signingKey([]byte(r.credentials.SecretKey), date, r.config.Region, "s3", stringToSign))

	var bodyReader io.Reader
	if len(body) > 0 {
		bodyReader = bytes.NewReader(body)
	}
	req, err := http.NewRequestWithContext(ctx, method, requestURL, bodyReader)
	if err != nil {
		return nil, err
	}
	if len(body) > 0 {
		req.ContentLength = int64(len(body))
	}
	req.Host = canonicalHost
	req.Header.Set("x-amz-content-sha256", payloadHash)
	req.Header.Set("x-amz-date", amzDate)
	req.Header.Set("Authorization", "AWS4-HMAC-SHA256 Credential="+r.credentials.AccessKey+"/"+credentialScope+", SignedHeaders="+signedHeaders+", Signature="+signature)
	if method == http.MethodPut {
		req.Header.Set("Content-Type", "application/octet-stream")
	}
	for key, value := range extraHeaders {
		req.Header.Set(key, value)
	}
	return r.client.Do(req)
}

func (r *s3Remote) Put(ctx context.Context, body []byte) (ObjectMetadata, error) {
	resp, err := r.do(ctx, http.MethodPut, r.config.ObjectKey, body)
	if err != nil {
		return ObjectMetadata{}, err
	}
	defer drainAndClose(resp.Body)
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return ObjectMetadata{}, readS3Error(resp)
	}
	return responseMetadata(resp), nil
}

func (r *s3Remote) Get(ctx context.Context) ([]byte, ObjectMetadata, error) {
	return r.GetIfChanged(ctx, "", "")
}

func (r *s3Remote) GetIfChanged(ctx context.Context, ifNoneMatch, ifModifiedSince string) ([]byte, ObjectMetadata, error) {
	headers := buildConditionalGetHeaders(ifNoneMatch, ifModifiedSince)
	resp, err := r.doWithHeaders(ctx, http.MethodGet, r.config.ObjectKey, nil, headers)
	if err != nil {
		return nil, ObjectMetadata{}, err
	}
	defer drainAndClose(resp.Body)
	if resp.StatusCode == http.StatusNotModified {
		return nil, responseMetadata(resp), ErrRemoteNotModified
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, ObjectMetadata{}, readS3Error(resp)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxEnvelopeBytes+1))
	if err != nil {
		return nil, ObjectMetadata{}, err
	}
	if len(body) > maxEnvelopeBytes {
		return nil, ObjectMetadata{}, errors.New("remote backup is too large")
	}
	return body, responseMetadata(resp), nil
}

func (r *s3Remote) Head(ctx context.Context) (ObjectMetadata, error) {
	resp, err := r.do(ctx, http.MethodHead, r.config.ObjectKey, nil)
	if err != nil {
		return ObjectMetadata{}, err
	}
	defer drainAndClose(resp.Body)
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return ObjectMetadata{}, readS3Error(resp)
	}
	return responseMetadata(resp), nil
}

func (r *s3Remote) TestConnection(ctx context.Context) (ConnectionCheckResult, error) {
	// Step 1: check object directly.
	meta, err := r.Head(ctx)
	if err == nil {
		return ConnectionCheckResult{RemoteExists: true, Metadata: meta}, nil
	}
	if !errors.Is(err, ErrRemoteObjectNotFound) {
		return ConnectionCheckResult{}, err
	}

	// Step 2: object returned 404 — verify the bucket itself exists and credentials are valid.
	resp, bucketErr := r.do(ctx, http.MethodHead, "", nil)
	if bucketErr != nil {
		return ConnectionCheckResult{}, bucketErr
	}
	defer drainAndClose(resp.Body)
	if resp.StatusCode >= 200 && resp.StatusCode < 300 {
		return ConnectionCheckResult{RemoteExists: false}, nil
	}
	if resp.StatusCode == http.StatusNotFound {
		return ConnectionCheckResult{}, fmt.Errorf("S3 bucket %q not found (%s)", r.config.Bucket, resp.Status)
	}
	return ConnectionCheckResult{}, readS3Error(resp)
}

func readS3Error(resp *http.Response) error {
	body, _ := io.ReadAll(io.LimitReader(resp.Body, maxErrorBodyBytes))
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, maxDrainBodyBytes))

	var parsed s3ErrorXML
	if len(body) > 0 && xml.Unmarshal(body, &parsed) == nil && (parsed.Code != "" || parsed.Message != "") {
		parts := make([]string, 0, 4)
		if parsed.Code != "" {
			parts = append(parts, parsed.Code)
		}
		if parsed.Message != "" {
			parts = append(parts, parsed.Message)
		}
		if parsed.Endpoint != "" {
			parts = append(parts, "endpoint="+parsed.Endpoint)
		}
		if parsed.Region != "" {
			parts = append(parts, "region="+parsed.Region)
		}
		summary := strings.Join(parts, ": ")
		if resp.StatusCode == http.StatusNotFound && (parsed.Code == "" || strings.EqualFold(parsed.Code, "NoSuchKey")) {
			return fmt.Errorf("%w: %s: %s", ErrRemoteObjectNotFound, resp.Status, summary)
		}
		return fmt.Errorf("S3 request failed: %s: %s", resp.Status, summary)
	}

	if isRedirectStatus(resp.StatusCode) {
		location := strings.TrimSpace(resp.Header.Get("Location"))
		if location != "" {
			return fmt.Errorf("S3 request redirected (%s -> %s); check endpoint, region, or addressing style", resp.Status, location)
		}
		return fmt.Errorf("S3 request redirected (%s); check endpoint, region, or addressing style", resp.Status)
	}

	detail := strings.TrimSpace(string(body))
	if detail == "" {
		detail = resp.Status
	}
	if resp.StatusCode == http.StatusNotFound {
		return fmt.Errorf("%w: %s: %s", ErrRemoteObjectNotFound, resp.Status, detail)
	}
	return fmt.Errorf("S3 request failed: %s: %s", resp.Status, detail)
}

func signingKey(secret []byte, date, region, service, value string) []byte {
	kDate := hmacSHA256([]byte("AWS4"+string(secret)), []byte(date))
	kRegion := hmacSHA256(kDate, []byte(region))
	kService := hmacSHA256(kRegion, []byte(service))
	kSigning := hmacSHA256(kService, []byte("aws4_request"))
	return hmacSHA256(kSigning, []byte(value))
}

func hmacSHA256(key, value []byte) []byte {
	h := hmac.New(sha256.New, key)
	_, _ = h.Write(value)
	return h.Sum(nil)
}

func sha256Hex(value []byte) string {
	sum := sha256.Sum256(value)
	return hex.EncodeToString(sum[:])
}
