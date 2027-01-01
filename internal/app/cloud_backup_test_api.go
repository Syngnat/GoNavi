package app

import (
	"context"
	"crypto/tls"
	"net"
	"net/http"
	"net/http/httptrace"
	"strings"
	"sync"
	"time"

	"GoNavi-Wails/internal/cloudbackup"
)

type cloudBackupLatencyTracer struct {
	mu            sync.Mutex
	connectStarts map[string]time.Time
	tlsStart      time.Time
	wroteReqAt    time.Time
	bestTLS       time.Duration
	bestTCP       time.Duration
	bestTTFB      time.Duration
}

func (t *cloudBackupLatencyTracer) withContext(ctx context.Context) context.Context {
	trace := &httptrace.ClientTrace{
		ConnectStart: func(network, addr string) {
			key := network + "\x00" + addr
			now := time.Now()
			t.mu.Lock()
			if t.connectStarts == nil {
				t.connectStarts = make(map[string]time.Time, 2)
			}
			t.connectStarts[key] = now
			t.mu.Unlock()
		},
		ConnectDone: func(network, addr string, err error) {
			key := network + "\x00" + addr
			now := time.Now()
			t.mu.Lock()
			startedAt, ok := t.connectStarts[key]
			delete(t.connectStarts, key)
			if err == nil && ok && !startedAt.IsZero() {
				if d := now.Sub(startedAt); d > 0 && (t.bestTCP == 0 || d < t.bestTCP) {
					t.bestTCP = d
				}
			}
			t.mu.Unlock()
		},
		TLSHandshakeStart: func() {
			t.mu.Lock()
			t.tlsStart = time.Now()
			t.mu.Unlock()
		},
		TLSHandshakeDone: func(_ tls.ConnectionState, err error) {
			if err != nil {
				return
			}
			now := time.Now()
			t.mu.Lock()
			if !t.tlsStart.IsZero() {
				if d := now.Sub(t.tlsStart); d > 0 && (t.bestTLS == 0 || d < t.bestTLS) {
					t.bestTLS = d
				}
			}
			t.mu.Unlock()
		},
		WroteRequest: func(info httptrace.WroteRequestInfo) {
			if info.Err != nil {
				return
			}
			t.mu.Lock()
			t.wroteReqAt = time.Now()
			t.mu.Unlock()
		},
		GotFirstResponseByte: func() {
			now := time.Now()
			t.mu.Lock()
			if !t.wroteReqAt.IsZero() {
				if d := now.Sub(t.wroteReqAt); d > 0 && (t.bestTTFB == 0 || d < t.bestTTFB) {
					t.bestTTFB = d
				}
			}
			t.mu.Unlock()
		},
	}
	return httptrace.WithClientTrace(ctx, trace)
}

// resolveLatencyMs aligns with download_source_latency.go: prefer the TLS
// handshake RTT (HTTPS, proxy-aware), then TCP connect RTT (plain HTTP), then
// single-request TTFB if a connection was reused, falling back to total elapsed.
func (t *cloudBackupLatencyTracer) resolveLatencyMs(elapsed time.Duration) int64 {
	t.mu.Lock()
	measured := elapsed
	switch {
	case t.bestTLS > 0:
		measured = t.bestTLS
	case t.bestTCP > 0:
		measured = t.bestTCP
	case t.bestTTFB > 0:
		measured = t.bestTTFB
	}
	t.mu.Unlock()
	ms := measured.Milliseconds()
	if ms <= 0 {
		return 1
	}
	return ms
}

func newCloudBackupProbeHTTPClient(proxyMode string, timeout time.Duration) (*http.Client, func()) {
	if timeout <= 0 {
		timeout = 30 * time.Second
	}
	if strings.EqualFold(strings.TrimSpace(proxyMode), CloudBackupProxyModeGlobal) {
		client := newHTTPClientWithGlobalProxy(timeout)
		return client, func() {
			if client != nil {
				client.CloseIdleConnections()
			}
		}
	}
	// Use a dedicated per-probe transport so Request 1 performs a fresh TCP/TLS
	// handshake for httptrace RTT measurement (matching mirror latency probing)
	// while Request 2 reuses that warm socket inside the same probe call.
	var transport *http.Transport
	if base, ok := http.DefaultTransport.(*http.Transport); ok && base != nil {
		transport = base.Clone()
	} else {
		transport = &http.Transport{}
	}
	transport.Proxy = nil
	transport.DialContext = (&net.Dialer{
		Timeout:   15 * time.Second,
		KeepAlive: 30 * time.Second,
	}).DialContext
	transport.TLSHandshakeTimeout = 15 * time.Second
	transport.ResponseHeaderTimeout = 30 * time.Second
	client := &http.Client{
		Timeout:   timeout,
		Transport: transport,
	}
	return client, func() {
		client.CloseIdleConnections()
	}
}

func (a *App) cloudBackupProbeRemote(config CloudBackupConfig, secrets cloudBackupSecrets) (cloudbackup.Remote, func(), error) {
	remoteConfig := cloudBackupRemoteConfigFromApp(config)
	credentials := cloudbackup.Credentials{}
	if config.Provider == CloudBackupProviderS3 {
		credentials.AccessKey = secrets.S3AccessKey
		credentials.SecretKey = secrets.S3SecretKey
	} else {
		credentials.Username = secrets.WebDAVUsername
		credentials.Password = secrets.WebDAVPassword
	}
	httpClient, cleanup := newCloudBackupProbeHTTPClient(config.ProxyMode, 30*time.Second)
	remote, err := cloudbackup.NewRemote(remoteConfig, credentials, httpClient)
	if err != nil {
		cleanup()
		return nil, func() {}, err
	}
	return remote, cleanup, nil
}

// CloudBackupTestConnection validates unsaved or saved WebDAV/S3 settings
// against the remote server without creating or modifying remote files.
func (a *App) CloudBackupTestConnection(input CloudBackupConfigInput) (CloudBackupTestResult, error) {
	previousConfig, err := a.loadCloudBackupConfig()
	if err != nil {
		return CloudBackupTestResult{}, err
	}
	candidateConfig := applyCloudBackupConfigInput(previousConfig, input)
	secrets, err := a.loadCloudBackupRemoteSecrets(candidateConfig.Provider)
	if err != nil {
		return CloudBackupTestResult{}, err
	}
	if input.ClearRemoteSecret || input.ClearWebDAVCredential {
		secrets.WebDAVUsername, secrets.WebDAVPassword = "", ""
	}
	if input.ClearRemoteSecret || input.ClearS3Credential {
		secrets.S3AccessKey, secrets.S3SecretKey = "", ""
	}
	if strings.TrimSpace(input.WebDAVUsername) != "" {
		secrets.WebDAVUsername = strings.TrimSpace(input.WebDAVUsername)
	}
	if strings.TrimSpace(input.WebDAVPassword) != "" {
		secrets.WebDAVPassword = input.WebDAVPassword
	}
	if strings.TrimSpace(input.S3AccessKey) != "" {
		secrets.S3AccessKey = strings.TrimSpace(input.S3AccessKey)
	}
	if strings.TrimSpace(input.S3SecretKey) != "" {
		secrets.S3SecretKey = input.S3SecretKey
	}

	endpoint := candidateConfig.WebDAVEndpoint
	if candidateConfig.Provider == CloudBackupProviderS3 {
		endpoint = candidateConfig.S3Endpoint
	}
	result := CloudBackupTestResult{
		Provider: candidateConfig.Provider,
		Endpoint: endpoint,
	}

	remote, closeRemote, err := a.cloudBackupProbeRemote(candidateConfig, secrets)
	if err != nil {
		result.Message = err.Error()
		result.Hint = cloudBackupDiagnosticHint(candidateConfig, err)
		return result, err
	}
	defer closeRemote()

	tracer := &cloudBackupLatencyTracer{}
	start := time.Now()
	ctx, cancel := context.WithTimeout(tracer.withContext(a.cloudBackupOperationParentContext()), 30*time.Second)
	defer cancel()
	probe, probeErr := remote.TestConnection(ctx)
	result.LatencyMs = tracer.resolveLatencyMs(time.Since(start))
	if probeErr != nil {
		result.Message = probeErr.Error()
		result.Hint = cloudBackupDiagnosticHint(candidateConfig, probeErr)
		return result, probeErr
	}

	result.Success = true
	result.RemoteExists = probe.RemoteExists
	result.RemoteSize = probe.Metadata.Size
	result.RemoteUpdatedAt = probe.Metadata.LastModified
	result.RemoteETag = probe.Metadata.ETag
	if cloudBackupDestinationMatches(previousConfig, candidateConfig) {
		a.recordCloudBackupRemoteAvailability(candidateConfig, probe.RemoteExists, probe.Metadata.LastModified)
	}
	return result, nil
}

func cloudBackupDiagnosticHint(config CloudBackupConfig, err error) string {
	if err == nil {
		return ""
	}
	text := strings.ToLower(err.Error())
	switch {
	case strings.Contains(text, "proxyconnect") ||
		(config.ProxyMode == CloudBackupProxyModeGlobal &&
			(strings.Contains(text, "127.0.0.1:") ||
				strings.Contains(text, "connection reset") ||
				strings.Contains(text, "eof") ||
				strings.Contains(text, "connection refused"))):
		return "proxy_reset"
	case strings.Contains(text, "401") || strings.Contains(text, "authentication failed") || strings.Contains(text, "invalidaccesskeyid") || strings.Contains(text, "accessdenied"):
		return "auth_failed"
	case strings.Contains(text, "signaturedoesnotmatch") || strings.Contains(text, "secondleveldomainforbidden") || strings.Contains(text, "permanentredirect") || strings.Contains(text, "authorizationheadermalformed"):
		return "s3_addressing_or_region"
	case strings.Contains(text, "nosuchbucket") || strings.Contains(text, "bucket") && strings.Contains(text, "not found"):
		return "s3_bucket_not_found"
	case strings.Contains(text, "https") && strings.Contains(text, "endpoint"):
		return "lan_http_opt_in"
	case strings.Contains(text, "x509:") || strings.Contains(text, "tls:"):
		return "tls_error"
	case strings.Contains(text, "timeout") || strings.Contains(text, "deadline exceeded") || strings.Contains(text, "no such host") || strings.Contains(text, "connection refused"):
		return "network_unreachable"
	default:
		return ""
	}
}
