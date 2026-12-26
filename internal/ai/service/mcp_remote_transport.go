package aiservice

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"regexp"
	"strings"
	"time"

	"GoNavi-Wails/internal/ai"
	"GoNavi-Wails/internal/dailysecret"
	"GoNavi-Wails/shared/i18n"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

var rawURLInErrorPattern = regexp.MustCompile(`https?://[^\s"'<>]+`)

func normalizeMCPTransport(raw ai.MCPTransport, rawURL string, rawCommand string) ai.MCPTransport {
	switch strings.ToLower(strings.TrimSpace(string(raw))) {
	case "stdio", "local":
		return ai.MCPTransportStdio
	case "streamable-http", "streamable_http", "streamablehttp", "http", "remote":
		return ai.MCPTransportStreamableHTTP
	case "sse":
		return ai.MCPTransportSSE
	case "":
		if strings.TrimSpace(rawCommand) == "" && strings.TrimSpace(rawURL) != "" {
			if strings.HasSuffix(strings.ToLower(strings.TrimSpace(rawURL)), "/sse") {
				return ai.MCPTransportSSE
			}
			return ai.MCPTransportStreamableHTTP
		}
		return ai.MCPTransportStdio
	default:
		return raw
	}
}

func isSupportedMCPTransport(t ai.MCPTransport) bool {
	return t == ai.MCPTransportStdio || t == ai.MCPTransportStreamableHTTP || t == ai.MCPTransportSSE
}

func isRemoteMCPTransport(t ai.MCPTransport) bool {
	return t == ai.MCPTransportStreamableHTTP || t == ai.MCPTransportSSE
}

func validateRemoteMCPServerURL(rawURL string, localizer *i18n.Localizer) error {
	trimmed := strings.TrimSpace(rawURL)
	if trimmed == "" {
		return fmt.Errorf("%s", serviceTextFromLocalizer(localizer, "ai_service.backend.error.mcp_url_required", nil))
	}
	safeDisplay, _ := redactMCPURLForDisplay(trimmed)
	parsed, err := url.Parse(trimmed)
	if err != nil || parsed == nil || strings.TrimSpace(parsed.Host) == "" {
		return fmt.Errorf("%s", serviceTextFromLocalizer(localizer, "ai_service.backend.error.mcp_url_invalid", map[string]any{"url": safeDisplay}))
	}
	scheme := strings.ToLower(strings.TrimSpace(parsed.Scheme))
	if scheme != "http" && scheme != "https" {
		return fmt.Errorf("%s", serviceTextFromLocalizer(localizer, "ai_service.backend.error.mcp_url_invalid", map[string]any{"url": safeDisplay}))
	}
	return nil
}

func validateMCPServerConfigForConnect(config ai.MCPServerConfig, localizer *i18n.Localizer) error {
	if !isSupportedMCPTransport(config.Transport) {
		return fmt.Errorf("%s", serviceTextFromLocalizer(localizer, "ai_service.backend.error.mcp_transport_unsupported", map[string]any{
			"transport": config.Transport,
		}))
	}
	if isRemoteMCPTransport(config.Transport) {
		return validateRemoteMCPServerURL(config.URL, localizer)
	}
	if strings.TrimSpace(config.Command) == "" {
		return fmt.Errorf("%s", serviceTextFromLocalizer(localizer, "ai_service.backend.error.mcp_command_required", nil))
	}
	return nil
}

func connectMCPClientTransport(
	ctx context.Context,
	client *mcp.Client,
	serverConfig ai.MCPServerConfig,
	timeout time.Duration,
) (*mcp.ClientSession, error) {
	switch serverConfig.Transport {
	case ai.MCPTransportStdio:
		command := exec.CommandContext(ctx, serverConfig.Command, serverConfig.Args...)
		command.Env = append(os.Environ(), formatMCPEnv(serverConfig.Env)...)
		command.WaitDelay = 2 * time.Second
		return client.Connect(ctx, &mcp.CommandTransport{Command: command}, nil)
	case ai.MCPTransportStreamableHTTP:
		endpoint := strings.TrimSpace(serverConfig.URL)
		transport := &mcp.StreamableClientTransport{
			Endpoint:             endpoint,
			HTTPClient:           newMCPHeaderHTTPClient(endpoint, serverConfig.Headers, timeout),
			MaxRetries:           1,
			DisableStandaloneSSE: true,
		}
		return client.Connect(ctx, transport, nil)
	case ai.MCPTransportSSE:
		endpoint := strings.TrimSpace(serverConfig.URL)
		transport := &mcp.SSEClientTransport{
			Endpoint:   endpoint,
			HTTPClient: newMCPHeaderHTTPClient(endpoint, serverConfig.Headers, timeout),
		}
		return client.Connect(ctx, transport, nil)
	default:
		return nil, fmt.Errorf("unsupported MCP transport %q", serverConfig.Transport)
	}
}

type mcpHeaderRoundTripper struct {
	base         http.RoundTripper
	originScheme string
	originHost   string
	headers      map[string]string
}

func (rt *mcpHeaderRoundTripper) RoundTrip(req *http.Request) (*http.Response, error) {
	base := rt.base
	if base == nil {
		base = http.DefaultTransport
	}
	if len(rt.headers) == 0 || !sameMCPHTTPOrigin(req.URL, rt.originScheme, rt.originHost) {
		return base.RoundTrip(req)
	}
	cloned := req.Clone(req.Context())
	for rawKey, rawVal := range rt.headers {
		key := sanitizeHTTPHeaderToken(rawKey)
		val := sanitizeHTTPHeaderValue(rawVal)
		if key == "" || strings.EqualFold(key, "Host") {
			continue
		}
		cloned.Header.Set(key, val)
	}
	return base.RoundTrip(cloned)
}

func sameMCPHTTPOrigin(target *url.URL, expectedScheme string, expectedHost string) bool {
	if target == nil || expectedScheme == "" || expectedHost == "" {
		return false
	}
	return strings.EqualFold(strings.TrimSpace(target.Scheme), expectedScheme) &&
		strings.EqualFold(strings.TrimSpace(target.Host), expectedHost)
}

func sanitizeHTTPHeaderToken(raw string) string {
	return strings.TrimSpace(strings.Map(func(r rune) rune {
		if r == '\r' || r == '\n' || r == 0 {
			return -1
		}
		return r
	}, raw))
}

func sanitizeHTTPHeaderValue(raw string) string {
	return strings.TrimSpace(strings.Map(func(r rune) rune {
		if r == '\r' || r == '\n' || r == 0 {
			return -1
		}
		return r
	}, raw))
}

func newMCPHeaderHTTPClient(endpoint string, headers map[string]string, responseHeaderTimeout time.Duration) *http.Client {
	var baseTransport http.RoundTripper = http.DefaultTransport
	if stdTransport, ok := http.DefaultTransport.(*http.Transport); ok && stdTransport != nil {
		cloned := stdTransport.Clone()
		if responseHeaderTimeout > 0 {
			cloned.ResponseHeaderTimeout = responseHeaderTimeout
		}
		baseTransport = cloned
	}
	var originScheme, originHost string
	if parsed, err := url.Parse(strings.TrimSpace(endpoint)); err == nil && parsed != nil {
		originScheme = strings.ToLower(strings.TrimSpace(parsed.Scheme))
		originHost = strings.ToLower(strings.TrimSpace(parsed.Host))
	}
	copiedHeaders := make(map[string]string, len(headers))
	for k, v := range headers {
		if trimmed := sanitizeHTTPHeaderToken(k); trimmed != "" && !strings.EqualFold(trimmed, "Host") {
			copiedHeaders[trimmed] = sanitizeHTTPHeaderValue(v)
		}
	}
	return &http.Client{
		Transport: &mcpHeaderRoundTripper{
			base:         baseTransport,
			originScheme: originScheme,
			originHost:   originHost,
			headers:      copiedHeaders,
		},
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= 10 {
				return errors.New("stopped after 10 redirects")
			}
			if len(via) > 0 && via[0].URL != nil && req.URL != nil {
				if strings.EqualFold(via[0].URL.Scheme, "https") && strings.EqualFold(req.URL.Scheme, "http") {
					return errors.New("refusing HTTPS to HTTP downgrade redirect on MCP transport")
				}
				if !sameMCPHTTPOrigin(req.URL, originScheme, originHost) {
					for k := range copiedHeaders {
						req.Header.Del(k)
					}
				}
			}
			return nil
		},
	}
}

func isSensitiveMCPEnvKey(name string) bool {
	if isSensitiveProviderHeader(name) {
		return true
	}
	normalized := strings.ToLower(strings.TrimSpace(name))
	switch normalized {
	case "tavilyapikey", "api_key", "apikey", "access_token", "refresh_token", "client_secret", "private_key":
		return true
	}
	for _, token := range providerHeaderTokens(normalized) {
		switch token {
		case "password", "passwd", "pwd", "credential", "credentials", "cookie", "session", "bearer", "pat":
			return true
		}
	}
	return false
}

// redactMCPURLForDisplay masks Basic-auth userinfo and sensitive query parameter values in URLs.
func redactMCPURLForDisplay(rawURL string) (string, bool) {
	trimmed := strings.TrimSpace(rawURL)
	if trimmed == "" {
		return "", false
	}
	parsed, err := url.Parse(trimmed)
	if err != nil || parsed == nil || parsed.Host == "" {
		if idx := strings.Index(trimmed, "?"); idx >= 0 {
			return trimmed[:idx] + "?••••••", true
		}
		if atIdx := strings.Index(trimmed, "@"); atIdx >= 0 {
			return "••••••@" + trimmed[atIdx+1:], true
		}
		return trimmed, false
	}
	redacted := false
	if parsed.User != nil {
		parsed.User = nil
		redacted = true
	}
	if parsed.RawQuery != "" {
		q := parsed.Query()
		changed := false
		for key, vals := range q {
			if isSensitiveMCPEnvKey(key) {
				for i, val := range vals {
					if strings.TrimSpace(val) != "" {
						vals[i] = "REDACTED"
						changed = true
					}
				}
				q[key] = vals
			}
		}
		if changed {
			parsed.RawQuery = q.Encode()
			redacted = true
		}
	}
	return parsed.String(), redacted
}

// stripEmbeddedCredentialsFromMCPURL strips userinfo and sensitive query params for safe 0o644 metadata storage.
func stripEmbeddedCredentialsFromMCPURL(rawURL string) (string, bool) {
	trimmed := strings.TrimSpace(rawURL)
	if trimmed == "" {
		return "", false
	}
	parsed, err := url.Parse(trimmed)
	if err != nil || parsed == nil || parsed.Host == "" {
		return trimmed, false
	}
	hadSecret := false
	if parsed.User != nil {
		parsed.User = nil
		hadSecret = true
	}
	if parsed.RawQuery != "" {
		q := parsed.Query()
		for key := range q {
			if isSensitiveMCPEnvKey(key) {
				q.Del(key)
				hadSecret = true
			}
		}
		parsed.RawQuery = q.Encode()
	}
	if !hadSecret {
		return trimmed, false
	}
	return parsed.String(), true
}

func redactMCPErrorForLog(err error) string {
	if err == nil {
		return ""
	}
	return rawURLInErrorPattern.ReplaceAllStringFunc(err.Error(), func(match string) string {
		masked, _ := redactMCPURLForDisplay(match)
		return masked
	})
}

// splitMCPServerSecrets separates sensitive HTTP headers, embedded URL credentials, and sensitive
// environment variables out of ai_config.json so they live exclusively in 0o600 daily_secrets.json.
func splitMCPServerSecrets(cfg ai.MCPServerConfig) (ai.MCPServerConfig, dailysecret.MCPServerBundle) {
	meta := cfg
	var bundle dailysecret.MCPServerBundle

	if cleanURL, hadSecret := stripEmbeddedCredentialsFromMCPURL(cfg.URL); hadSecret {
		bundle.SecretURL = strings.TrimSpace(cfg.URL)
		meta.URL = cleanURL
	}

	if len(cfg.Headers) > 0 {
		bundle.Headers = make(map[string]string, len(cfg.Headers))
		for k, v := range cfg.Headers {
			trimmed := strings.TrimSpace(k)
			if trimmed != "" {
				bundle.Headers[trimmed] = v
			}
		}
		if len(bundle.Headers) == 0 {
			bundle.Headers = nil
		}
	}
	meta.Headers = nil

	if len(cfg.Env) > 0 {
		safeEnv := make(map[string]string, len(cfg.Env))
		secretEnv := make(map[string]string)
		for k, v := range cfg.Env {
			if isSensitiveMCPEnvKey(k) && strings.TrimSpace(v) != "" {
				secretEnv[k] = v
				continue
			}
			safeEnv[k] = v
		}
		if len(safeEnv) > 0 {
			meta.Env = safeEnv
		} else {
			meta.Env = nil
		}
		if len(secretEnv) > 0 {
			bundle.SensitiveEnv = secretEnv
		}
	}
	return meta, bundle
}

func mergeMCPServerSecrets(meta ai.MCPServerConfig, bundle dailysecret.MCPServerBundle) ai.MCPServerConfig {
	merged := meta
	if secretURL := strings.TrimSpace(bundle.SecretURL); secretURL != "" {
		strippedSecretURL, _ := stripEmbeddedCredentialsFromMCPURL(secretURL)
		if strings.TrimSpace(meta.URL) == "" || strings.TrimSpace(meta.URL) == strippedSecretURL {
			merged.URL = secretURL
		}
	}
	if len(bundle.Headers) > 0 {
		headers := cloneStringMap(meta.Headers)
		if headers == nil {
			headers = make(map[string]string, len(bundle.Headers))
		}
		for k, v := range bundle.Headers {
			headers[k] = v
		}
		merged.Headers = headers
	}
	if len(bundle.SensitiveEnv) > 0 {
		env := cloneStringMap(meta.Env)
		if env == nil {
			env = make(map[string]string, len(bundle.SensitiveEnv))
		}
		for k, v := range bundle.SensitiveEnv {
			env[k] = v
		}
		merged.Env = env
	}
	return merged
}
