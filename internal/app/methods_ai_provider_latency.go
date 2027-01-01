package app

import (
	"context"
	"crypto/sha256"
	"crypto/tls"
	"encoding/hex"
	"fmt"
	"net"
	"net/http"
	"net/http/httptrace"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"GoNavi-Wails/internal/logger"
)

const (
	aiProviderLatencyCacheTTL     = 15 * time.Second
	aiProviderLatencyCacheMaxSize = 64
)

type aiProviderLatencyCacheEntry struct {
	result    DownloadSourceLatency
	checkedAt time.Time
}

type aiProviderLatencyInFlight struct {
	done   chan struct{}
	result DownloadSourceLatency
}

type aiProviderLatencyCoordinator struct {
	mu       sync.Mutex
	cache    map[string]aiProviderLatencyCacheEntry
	inFlight map[string]*aiProviderLatencyInFlight
}

var aiProviderLatencyCoord = &aiProviderLatencyCoordinator{
	cache:    make(map[string]aiProviderLatencyCacheEntry),
	inFlight: make(map[string]*aiProviderLatencyInFlight),
}

func resetAIProviderLatencyCache() {
	aiProviderLatencyCoord.mu.Lock()
	aiProviderLatencyCoord.cache = make(map[string]aiProviderLatencyCacheEntry)
	aiProviderLatencyCoord.mu.Unlock()
}

func aiProviderProxySignature(originURL string) string {
	snapshot := currentGlobalProxyConfig()
	if snapshot.Enabled {
		credHash := sha256.Sum256([]byte(snapshot.Proxy.User + "\x00" + snapshot.Proxy.Password))
		return fmt.Sprintf(
			"global:%s:%s:%d:%s",
			strings.ToLower(strings.TrimSpace(snapshot.Proxy.Type)),
			strings.ToLower(strings.TrimSpace(snapshot.Proxy.Host)),
			snapshot.Proxy.Port,
			hex.EncodeToString(credHash[:8]),
		)
	}
	if req, err := http.NewRequest(http.MethodHead, originURL, nil); err == nil {
		if proxyURL, proxyErr := defaultHTTPProxyFunc()(req); proxyErr == nil && proxyURL != nil {
			sum := sha256.Sum256([]byte(proxyURL.String()))
			return "env:" + hex.EncodeToString(sum[:8])
		}
	}
	return "direct"
}

// parseAIProviderLatencyTarget normalizes an endpoint URL down to a canonical
// origin (scheme://lowercased-host[:non-default-port]/) so query strings, API
// paths, case differences, or default ports never leak secrets or split caches.
func parseAIProviderLatencyTarget(rawURL string) (downloadSourceProbeTarget, string) {
	trimmed := strings.TrimSpace(rawURL)
	if trimmed == "" {
		return downloadSourceProbeTarget{}, "invalid target"
	}
	parsed, err := url.Parse(trimmed)
	if err != nil {
		return downloadSourceProbeTarget{}, "invalid target"
	}
	scheme := strings.ToLower(strings.TrimSpace(parsed.Scheme))
	if scheme != "http" && scheme != "https" {
		return downloadSourceProbeTarget{}, "unsupported scheme"
	}
	host := strings.ToLower(strings.TrimSpace(parsed.Hostname()))
	if host == "" || parsed.User != nil || parsed.Fragment != "" {
		return downloadSourceProbeTarget{}, "invalid target"
	}
	defaultPort := 80
	if scheme == "https" {
		defaultPort = 443
	}
	port := defaultPort
	if portText := strings.TrimSpace(parsed.Port()); portText != "" {
		parsedPort, convErr := strconv.Atoi(portText)
		if convErr != nil || parsedPort <= 0 || parsedPort > 65535 {
			return downloadSourceProbeTarget{}, "invalid target"
		}
		port = parsedPort
	}
	canonicalHost := host
	if strings.Contains(host, ":") {
		// Bracket IPv6 literals when no explicit port is appended.
		canonicalHost = "[" + host + "]"
	}
	if port != defaultPort {
		canonicalHost = net.JoinHostPort(host, strconv.Itoa(port))
	}
	originURL := (&url.URL{
		Scheme: scheme,
		Host:   canonicalHost,
		Path:   "/",
	}).String()
	return downloadSourceProbeTarget{
		source: DownloadSource("ai-provider"),
		rawURL: originURL,
		host:   host,
		port:   port,
	}, ""
}

func newAIProviderLatencyProbeClient() *http.Client {
	var transport *http.Transport
	if base, ok := http.DefaultTransport.(*http.Transport); ok && base != nil {
		transport = base.Clone()
	} else {
		transport = &http.Transport{}
	}
	transport.Proxy = defaultHTTPProxyFunc()
	snapshot := currentGlobalProxyConfig()
	if snapshot.Enabled {
		proxyURL, err := buildProxyURLFromConfig(snapshot.Proxy)
		if err != nil {
			logger.Warnf(
				"AI 服务商测速回退系统代理：场景=插件服务商端点测速 | 操作=解析应用全局代理配置 | 结果=回退默认代理链 | 错误=%v",
				err,
			)
		} else {
			transport.Proxy = http.ProxyURL(proxyURL)
		}
	}
	// Force fresh connections per sample so keep-alive sockets or local proxy
	// loopback connects never distort end-to-end RTT measurements. Keep the
	// cloned ForceAttemptHTTP2 setting intact: http.DefaultTransport.Clone()
	// retains ALPN NextProtos ["h2", "http/1.1"] on Go 1.26+, and clearing
	// ForceAttemptHTTP2 disables the HTTP/2 handler while still negotiating h2,
	// causing HTTP/2 endpoints to fail with malformed HTTP/1.x responses.
	transport.DisableKeepAlives = true
	transport.TLSHandshakeTimeout = downloadSourceProbeAttemptTimeout
	transport.ResponseHeaderTimeout = downloadSourceProbeAttemptTimeout
	return &http.Client{
		Timeout:   downloadSourceProbeAttemptTimeout,
		Transport: transport,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
}

// probeAIProviderOriginSample measures a single direct HEAD handshake to the
// configured origin without following redirects (preventing cross-host/private
// redirect SSRF while capturing exact TCP/TLS RTT).
func probeAIProviderOriginSample(
	ctx context.Context,
	client *http.Client,
	target downloadSourceProbeTarget,
) (downloadSourceProbeSample, error) {
	sample := downloadSourceProbeSample{finalHost: target.host}
	req, err := http.NewRequestWithContext(ctx, http.MethodHead, target.rawURL, nil)
	if err != nil {
		return sample, err
	}
	req.Header.Set("Cache-Control", "no-cache, no-store")
	req.Header.Set("User-Agent", "GoNavi-AIProviderProbe")
	sample.viaProxy = downloadSourceProbeUsesProxy(client, req)

	var traceMu sync.Mutex
	connectStarts := make(map[string]time.Time, 2)
	var tcpRTT, tlsRTT time.Duration
	var tlsStart time.Time
	trace := &httptrace.ClientTrace{
		ConnectStart: func(network, addr string) {
			traceMu.Lock()
			connectStarts[network+"|"+addr] = time.Now()
			traceMu.Unlock()
		},
		ConnectDone: func(network, addr string, err error) {
			if err != nil {
				return
			}
			now := time.Now()
			traceMu.Lock()
			if started, ok := connectStarts[network+"|"+addr]; ok && !started.IsZero() {
				tcpRTT = now.Sub(started)
			}
			traceMu.Unlock()
		},
		TLSHandshakeStart: func() {
			traceMu.Lock()
			tlsStart = time.Now()
			traceMu.Unlock()
		},
		TLSHandshakeDone: func(_ tls.ConnectionState, err error) {
			if err != nil {
				return
			}
			now := time.Now()
			traceMu.Lock()
			if !tlsStart.IsZero() {
				tlsRTT = now.Sub(tlsStart)
			}
			traceMu.Unlock()
		},
	}
	req = req.WithContext(httptrace.WithClientTrace(req.Context(), trace))

	start := time.Now()
	resp, err := client.Do(req)
	elapsed := time.Since(start)
	if err != nil {
		return sample, err
	}
	_ = resp.Body.Close()
	sample.status = resp.StatusCode

	if resp.StatusCode < http.StatusOK || resp.StatusCode >= http.StatusInternalServerError {
		return sample, fmt.Errorf("HTTP %d", resp.StatusCode)
	}

	traceMu.Lock()
	gotTLS := tlsRTT
	gotTCP := tcpRTT
	traceMu.Unlock()

	// For HTTPS (including behind an HTTP CONNECT proxy), tlsRTT captures true
	// end-to-end handshake RTT. For plain HTTP through a local proxy, tcpRTT only
	// reflects the loopback dial to the proxy (~1ms), so use full elapsed time.
	measured := elapsed
	switch {
	case gotTLS > 0:
		measured = gotTLS
	case gotTCP > 0 && !(sample.viaProxy && strings.EqualFold(req.URL.Scheme, "http")):
		measured = gotTCP
	}
	sample.handshake = measured
	return sample, nil
}

func probeAIProviderEndpointLatency(
	ctx context.Context,
	client *http.Client,
	rawURL string,
) DownloadSourceLatency {
	target, validationErr := parseAIProviderLatencyTarget(rawURL)
	if validationErr != "" {
		return DownloadSourceLatency{
			Source:    "ai-provider",
			LatencyMs: -1,
			Error:     validationErr,
		}
	}
	if ctx == nil {
		ctx = context.Background()
	}
	ownedClient := false
	if client == nil {
		client = newAIProviderLatencyProbeClient()
		ownedClient = true
	}
	if ownedClient {
		defer client.CloseIdleConnections()
	}

	result := DownloadSourceLatency{
		Source:     string(target.source),
		Host:       target.host,
		Port:       target.port,
		LatencyMs:  -1,
		ProbedHost: target.host,
	}

	var best time.Duration
	samples := 0
	failures := 0
	var lastErr error
	for attempt := 0; attempt < downloadSourceProbeSamples; attempt++ {
		if ctx.Err() != nil {
			lastErr = ctx.Err()
			break
		}
		attemptCtx, cancel := context.WithTimeout(ctx, downloadSourceProbeAttemptTimeout)
		sample, err := probeAIProviderOriginSample(attemptCtx, client, target)
		cancel()
		client.CloseIdleConnections()
		result.ViaProxy = result.ViaProxy || sample.viaProxy
		if err != nil {
			lastErr = err
			failures++
			if samples == 0 && failures >= 2 {
				break
			}
			continue
		}
		samples++
		if sample.finalHost != "" {
			result.ProbedHost = sample.finalHost
		}
		if sample.handshake > 0 && (best == 0 || sample.handshake < best) {
			best = sample.handshake
		}
	}
	result.Samples = samples
	if samples > 0 {
		latencyMs := best.Milliseconds()
		if latencyMs <= 0 {
			latencyMs = 1
		}
		result.Reachable = true
		result.LatencyMs = latencyMs
		result.Error = ""
		return result
	}
	if lastErr == nil {
		lastErr = ctx.Err()
	}
	if lastErr != nil {
		result.Error = normalizeDriverNetworkError(lastErr)
	} else {
		result.Error = "connection failed"
	}
	return result
}

func probeAIProviderEndpointLatencyCached(ctx context.Context, rawURL string, force bool) DownloadSourceLatency {
	if ctx == nil {
		ctx = context.Background()
	}
	target, validationErr := parseAIProviderLatencyTarget(rawURL)
	if validationErr != "" {
		return DownloadSourceLatency{
			Source:    "ai-provider",
			LatencyMs: -1,
			Error:     validationErr,
		}
	}
	cacheKey := aiProviderProxySignature(target.rawURL) + "|" + target.rawURL

	aiProviderLatencyCoord.mu.Lock()
	if !force {
		if entry, ok := aiProviderLatencyCoord.cache[cacheKey]; ok && time.Since(entry.checkedAt) < aiProviderLatencyCacheTTL {
			aiProviderLatencyCoord.mu.Unlock()
			return entry.result
		}
	}
	if inflight, ok := aiProviderLatencyCoord.inFlight[cacheKey]; ok {
		aiProviderLatencyCoord.mu.Unlock()
		select {
		case <-inflight.done:
			return inflight.result
		case <-ctx.Done():
			return DownloadSourceLatency{
				Source:     "ai-provider",
				Host:       target.host,
				Port:       target.port,
				LatencyMs:  -1,
				ProbedHost: target.host,
				Error:      normalizeDriverNetworkError(ctx.Err()),
			}
		}
	}
	flight := &aiProviderLatencyInFlight{done: make(chan struct{})}
	aiProviderLatencyCoord.inFlight[cacheKey] = flight
	aiProviderLatencyCoord.mu.Unlock()

	// Decouple shared singleflight probe from the leader's cancellation so a cancelled
	// leader never poisons waiting followers, and always release inFlight via defer.
	go func() {
		result := DownloadSourceLatency{
			Source:     "ai-provider",
			Host:       target.host,
			Port:       target.port,
			LatencyMs:  -1,
			ProbedHost: target.host,
			Error:      "connection failed",
		}
		defer func() {
			aiProviderLatencyCoord.mu.Lock()
			flight.result = result
			delete(aiProviderLatencyCoord.inFlight, cacheKey)
			if result.Reachable {
				if len(aiProviderLatencyCoord.cache) >= aiProviderLatencyCacheMaxSize {
					now := time.Now()
					for key, item := range aiProviderLatencyCoord.cache {
						if now.Sub(item.checkedAt) >= aiProviderLatencyCacheTTL {
							delete(aiProviderLatencyCoord.cache, key)
						}
					}
					if len(aiProviderLatencyCoord.cache) >= aiProviderLatencyCacheMaxSize {
						aiProviderLatencyCoord.cache = make(map[string]aiProviderLatencyCacheEntry)
					}
				}
				aiProviderLatencyCoord.cache[cacheKey] = aiProviderLatencyCacheEntry{
					result:    result,
					checkedAt: time.Now(),
				}
			}
			close(flight.done)
			aiProviderLatencyCoord.mu.Unlock()
		}()

		sharedCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), downloadSourceProbeBudget)
		defer cancel()
		result = probeAIProviderEndpointLatency(sharedCtx, nil, target.rawURL)
	}()

	select {
	case <-flight.done:
		return flight.result
	case <-ctx.Done():
		return DownloadSourceLatency{
			Source:     "ai-provider",
			Host:       target.host,
			Port:       target.port,
			LatencyMs:  -1,
			ProbedHost: target.host,
			Error:      normalizeDriverNetworkError(ctx.Err()),
		}
	}
}

func (a *App) probeAIProviderEndpointWithPolicy(rawURL string, force bool) DownloadSourceLatency {
	baseCtx := context.Background()
	if a != nil {
		a.ensurePersistedGlobalProxyRuntime()
		if a.ctx != nil {
			baseCtx = a.ctx
		}
	}
	probeCtx, cancel := context.WithTimeout(baseCtx, downloadSourceProbeBudget)
	defer cancel()
	return probeAIProviderEndpointLatencyCached(probeCtx, rawURL, force)
}

// ProbeAIProviderEndpointLatency measures end-to-end TCP/TLS handshake RTT to
// an AI provider origin using multi-sample httptrace probing with singleflight
// deduplication and short TTL caching.
func (a *App) ProbeAIProviderEndpointLatency(rawURL string) DownloadSourceLatency {
	return a.probeAIProviderEndpointWithPolicy(rawURL, false)
}

// ForceProbeAIProviderEndpointLatency bypasses the short TTL cache for explicit
// user-triggered reprobe clicks while still deduplicating concurrent requests.
func (a *App) ForceProbeAIProviderEndpointLatency(rawURL string) DownloadSourceLatency {
	return a.probeAIProviderEndpointWithPolicy(rawURL, true)
}
