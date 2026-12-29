package cloudbackup

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
	"time"
)

const (
	ProviderWebDAV = "webdav"
	ProviderS3     = "s3"

	S3AddressingAuto        = "auto"
	S3AddressingVirtualHost = "virtual-host"
	S3AddressingPath        = "path"

	webDAVMKCOL    = "MKCOL"
	webDAVPROPFIND = "PROPFIND"

	maxErrorBodyBytes     = 4096
	maxDrainBodyBytes     = 1 << 20
	maxSafeRedirectHops   = 5
	defaultRequestTimeout = 120 * time.Second
)

// ErrRemoteObjectNotFound reports that the remote server is reachable and
// authenticated, but the configured backup object does not exist yet.
var ErrRemoteObjectNotFound = errors.New("remote backup object not found")

// ErrRemoteNotModified reports that the remote object matches the caller's
// conditional ETag or Last-Modified validator (HTTP 304 Not Modified).
var ErrRemoteNotModified = errors.New("remote backup object not modified")

// Tailscale / CGNAT range 100.64.0.0/10.
var cgnatPrefix = netip.MustParsePrefix("100.64.0.0/10")

// RemoteConfig defines the remote backup destination and protocol options.
type RemoteConfig struct {
	Provider          string
	Endpoint          string
	Bucket            string
	ObjectKey         string
	Region            string
	AddressingStyle   string
	AllowInsecureHTTP bool
}

// Credentials carries provider-specific authentication secrets.
type Credentials struct {
	Username  string
	Password  string
	AccessKey string
	SecretKey string
}

// ObjectMetadata describes an uploaded or inspected remote backup object.
type ObjectMetadata struct {
	ETag         string `json:"etag,omitempty"`
	LastModified string `json:"lastModified,omitempty"`
	Size         int64  `json:"size,omitempty"`
}

// ConnectionCheckResult describes a non-destructive remote connectivity probe.
type ConnectionCheckResult struct {
	RemoteExists bool
	Metadata     ObjectMetadata
}

// Remote defines remote object storage operations for cloud backup.
type Remote interface {
	Put(context.Context, []byte) (ObjectMetadata, error)
	Get(context.Context) ([]byte, ObjectMetadata, error)
	Head(context.Context) (ObjectMetadata, error)
	TestConnection(context.Context) (ConnectionCheckResult, error)
}

// ConditionalGetter is optionally implemented by remotes that support HTTP
// conditional GET (If-None-Match / If-Modified-Since) returning ErrRemoteNotModified.
type ConditionalGetter interface {
	GetIfChanged(ctx context.Context, ifNoneMatch, ifModifiedSince string) ([]byte, ObjectMetadata, error)
}

// NormalizeS3AddressingStyle normalizes the S3 URL addressing style option.
func NormalizeS3AddressingStyle(style string) string {
	switch strings.ToLower(strings.TrimSpace(style)) {
	case S3AddressingVirtualHost, "virtual", "vhost":
		return S3AddressingVirtualHost
	case S3AddressingPath, "path-style":
		return S3AddressingPath
	default:
		return S3AddressingAuto
	}
}

// ValidateRemoteConfig validates non-secret endpoint and destination settings
// before persisting or dialing a remote backup target.
func ValidateRemoteConfig(config RemoteConfig) (RemoteConfig, error) {
	config.Provider = strings.ToLower(strings.TrimSpace(config.Provider))
	config.Endpoint = strings.TrimRight(strings.TrimSpace(config.Endpoint), "/")
	config.ObjectKey = strings.Trim(strings.TrimSpace(config.ObjectKey), "/")
	config.Bucket = strings.TrimSpace(config.Bucket)
	config.Region = strings.TrimSpace(config.Region)
	config.AddressingStyle = NormalizeS3AddressingStyle(config.AddressingStyle)

	if config.Endpoint == "" {
		return config, errors.New("backup endpoint is required")
	}
	parsed, err := url.Parse(config.Endpoint)
	if err != nil || parsed.Scheme == "" || parsed.Host == "" {
		return config, errors.New("backup endpoint must be an absolute URL")
	}
	scheme := strings.ToLower(parsed.Scheme)
	if scheme != "https" && scheme != "http" {
		return config, errors.New("backup endpoint must use HTTP or HTTPS")
	}
	if scheme != "https" {
		host := parsed.Hostname()
		if !isLoopbackHost(host) {
			if !config.AllowInsecureHTTP {
				return config, errors.New("backup endpoint must use HTTPS unless it targets localhost or LAN HTTP is explicitly enabled")
			}
			if !isPrivateOrLocalHost(host) {
				return config, errors.New("insecure HTTP backup endpoint is only allowed for localhost or private LAN hosts")
			}
		}
	}
	if parsed.User != nil {
		return config, errors.New("backup endpoint must not contain embedded credentials")
	}
	if parsed.RawQuery != "" || parsed.Fragment != "" {
		return config, errors.New("backup endpoint must not contain query parameters or fragments")
	}

	switch config.Provider {
	case ProviderWebDAV:
		if config.ObjectKey == "" {
			return config, errors.New("WebDAV backup file path is required")
		}
		return config, nil
	case ProviderS3:
		if config.ObjectKey == "" {
			return config, errors.New("S3 object key is required")
		}
		if config.Bucket == "" {
			return config, errors.New("S3 bucket is required")
		}
		if config.Region == "" {
			config.Region = defaultS3RegionForHost(parsed.Hostname())
		}
		return config, nil
	default:
		return config, fmt.Errorf("unsupported backup provider: %s", config.Provider)
	}
}

// NewRemote constructs a WebDAV or S3 cloud backup remote client.
func NewRemote(config RemoteConfig, credentials Credentials, client *http.Client) (Remote, error) {
	validated, err := ValidateRemoteConfig(config)
	if err != nil {
		return nil, err
	}
	httpClient := cloneRemoteHTTPClient(client)

	switch validated.Provider {
	case ProviderWebDAV:
		if strings.TrimSpace(credentials.Username) == "" || strings.TrimSpace(credentials.Password) == "" {
			return nil, errors.New("WebDAV username and password are required")
		}
		return &webDAVRemote{config: validated, credentials: credentials, client: httpClient}, nil
	case ProviderS3:
		if strings.TrimSpace(credentials.AccessKey) == "" || strings.TrimSpace(credentials.SecretKey) == "" {
			return nil, errors.New("S3 bucket, region, access key and secret key are required")
		}
		return &s3Remote{config: validated, credentials: credentials, client: httpClient}, nil
	default:
		return nil, fmt.Errorf("unsupported backup provider: %s", validated.Provider)
	}
}

func cloneRemoteHTTPClient(client *http.Client) *http.Client {
	if client == nil {
		return &http.Client{
			Timeout:       defaultRequestTimeout,
			CheckRedirect: disableAutomaticRedirects,
		}
	}
	cloned := *client
	if cloned.Timeout <= 0 {
		cloned.Timeout = defaultRequestTimeout
	}
	cloned.CheckRedirect = disableAutomaticRedirects
	return &cloned
}

func disableAutomaticRedirects(_ *http.Request, _ []*http.Request) error {
	return http.ErrUseLastResponse
}

func appendObjectPath(basePath, objectPath string) string {
	path := strings.TrimSuffix(strings.TrimSpace(basePath), "/")
	for _, segment := range strings.Split(objectPath, "/") {
		if strings.TrimSpace(segment) == "" {
			continue
		}
		path += "/" + segment
	}
	if path == "" {
		return "/"
	}
	if !strings.HasPrefix(path, "/") {
		return "/" + path
	}
	return path
}

func normalizeETag(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	if strings.HasPrefix(trimmed, "W/") || strings.HasPrefix(trimmed, "w/") {
		opaque := strings.Trim(strings.TrimSpace(trimmed[2:]), `"`)
		if opaque == "" {
			return ""
		}
		return `W/"` + opaque + `"`
	}
	return strings.Trim(trimmed, `"`)
}

func formatIfNoneMatchHeader(raw string) string {
	normalized := normalizeETag(raw)
	if normalized == "" {
		return ""
	}
	if strings.HasPrefix(normalized, `W/"`) && strings.HasSuffix(normalized, `"`) {
		return normalized
	}
	return `"` + normalized + `"`
}

func responseMetadata(resp *http.Response) ObjectMetadata {
	var size int64
	if resp.ContentLength >= 0 {
		size = resp.ContentLength
	}
	lastModified := strings.TrimSpace(resp.Header.Get("Last-Modified"))
	if lastModified == "" {
		lastModified = strings.TrimSpace(resp.Header.Get("Date"))
	}
	return ObjectMetadata{
		ETag:         normalizeETag(resp.Header.Get("ETag")),
		LastModified: lastModified,
		Size:         size,
	}
}

func drainAndClose(body io.ReadCloser) {
	if body == nil {
		return
	}
	_, _ = io.Copy(io.Discard, io.LimitReader(body, maxDrainBodyBytes))
	_ = body.Close()
}

func readRemoteError(resp *http.Response) error {
	body, _ := io.ReadAll(io.LimitReader(resp.Body, maxErrorBodyBytes))
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, maxDrainBodyBytes))
	detail := strings.TrimSpace(string(body))
	if detail == "" {
		detail = resp.Status
	}
	if resp.StatusCode == http.StatusNotFound {
		return fmt.Errorf("%w: %s: %s", ErrRemoteObjectNotFound, resp.Status, detail)
	}
	return fmt.Errorf("remote backup request failed: %s: %s", resp.Status, detail)
}

func isRedirectStatus(code int) bool {
	switch code {
	case http.StatusMovedPermanently, http.StatusFound, http.StatusSeeOther, http.StatusTemporaryRedirect, http.StatusPermanentRedirect:
		return true
	default:
		return false
	}
}

func resolveSafeRedirectURL(currentURL, location string) (*url.URL, bool) {
	current, err := url.Parse(currentURL)
	if err != nil {
		return nil, false
	}
	nextRef, err := url.Parse(strings.TrimSpace(location))
	if err != nil || nextRef.String() == "" {
		return nil, false
	}
	next := current.ResolveReference(nextRef)
	// Never downgrade HTTPS to HTTP on redirect.
	if strings.EqualFold(current.Scheme, "https") && !strings.EqualFold(next.Scheme, "https") {
		return nil, false
	}
	// Preserve credentials only when staying on the same host and port.
	if !strings.EqualFold(canonicalHostHeader(current), canonicalHostHeader(next)) {
		return nil, false
	}
	return next, true
}

func canonicalHostHeader(u *url.URL) string {
	if u == nil {
		return ""
	}
	host := strings.ToLower(strings.TrimSpace(u.Hostname()))
	port := strings.TrimSpace(u.Port())
	if host == "" {
		return strings.ToLower(strings.TrimSpace(u.Host))
	}
	if strings.Contains(host, ":") {
		host = "[" + host + "]"
	}
	scheme := strings.ToLower(strings.TrimSpace(u.Scheme))
	if port == "" || (scheme == "https" && port == "443") || (scheme == "http" && port == "80") {
		return host
	}
	return host + ":" + port
}

func isRetryableConnectionReset(err error) bool {
	if err == nil {
		return false
	}
	if errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) {
		return true
	}
	text := strings.ToLower(err.Error())
	return strings.Contains(text, "connection reset by peer") ||
		strings.Contains(text, "broken pipe") ||
		strings.Contains(text, "wsarecv") ||
		strings.Contains(text, "use of closed network connection")
}

func isLoopbackHost(host string) bool {
	host = strings.ToLower(strings.TrimSpace(host))
	return host == "localhost" || host == "127.0.0.1" || host == "::1"
}

func isPrivateOrLocalHost(host string) bool {
	host = strings.ToLower(strings.TrimSpace(host))
	if host == "" {
		return false
	}
	if isLoopbackHost(host) || strings.HasSuffix(host, ".local") || strings.HasSuffix(host, ".lan") || strings.HasSuffix(host, ".internal") || !strings.Contains(host, ".") {
		return true
	}
	addr, err := netip.ParseAddr(host)
	if err != nil {
		if ip := net.ParseIP(host); ip != nil {
			if parsed, ok := netip.AddrFromSlice(ip); ok {
				addr = parsed.Unmap()
			} else {
				return false
			}
		} else {
			return false
		}
	} else {
		addr = addr.Unmap()
	}
	if addr.IsLoopback() || addr.IsPrivate() || addr.IsLinkLocalUnicast() {
		return true
	}
	return cgnatPrefix.Contains(addr)
}
