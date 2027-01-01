package app

import (
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptrace"
	"net/url"
	"strings"
	"sync"
	"time"

	"GoNavi-Wails/internal/logger"
)

const (
	// A single handshake is not a stable RTT sample: the first connection in a
	// process also builds the certificate chain (and may fetch a missing
	// intermediate), and one lossy packet turns a 30ms handshake into 600ms.
	// The minimum of a few attempts is the value that behaves like ping.
	downloadSourceProbeSamples        = 3
	downloadSourceProbeAttemptTimeout = 4 * time.Second
	downloadSourceProbeBudget         = 12 * time.Second
	downloadSourceLatencyCacheTTL     = 2 * time.Minute
)

// DownloadSourceLatency describes a probe of the path a download actually takes.
// LatencyMs is the smallest observed handshake round trip to the host that finally serves the bytes.
// Redirects are followed so the number describes the download host rather than the shortener in
// front of it: GitHub answers on github.com in ~100ms and then hands the file to a per-region asset
// host, so timing only the first hop reported a value no download ever experiences. Only handshake
// time is counted, so server processing (the 302 itself, TTFB) and body transfer are excluded; this
// is a reachability/latency number, not a throughput measurement. ProbedHost names that final host.
// TLS is end-to-end even through an HTTP CONNECT proxy, so a proxied client reports
// "user -> proxy -> origin" (ViaProxy) while a direct client reports the direct path; measuring the
// local TCP dial instead made proxied users see 1ms for every source.
type DownloadSourceLatency struct {
	Source    string `json:"source"`
	Host      string `json:"host"`
	Port      int    `json:"port"`
	LatencyMs int64  `json:"latencyMs"`
	Reachable bool   `json:"reachable"`
	// Samples is how many attempts produced the reported minimum.
	Samples int `json:"samples,omitempty"`
	// ProbedHost is set when the probed URL redirected to a different host, so
	// the number is attributed to the host that actually serves the bytes.
	ProbedHost string `json:"probedHost,omitempty"`
	// ViaProxy reports that the probe actually traversed a proxy, so the number
	// includes the user -> proxy leg and is not comparable with direct numbers.
	ViaProxy bool   `json:"viaProxy,omitempty"`
	Error    string `json:"error,omitempty"`
}

// DownloadSourceLatencyReport summarizes concurrent probe results and auto-selection state.
type DownloadSourceLatencyReport struct {
	Items         []DownloadSourceLatency `json:"items"`
	FastestSource string                  `json:"fastestSource"`
	ActiveSource  string                  `json:"activeSource"`
	AutoSwitched  bool                    `json:"autoSwitched"`
	Manual        bool                    `json:"manual"`
	CheckedAt     string                  `json:"checkedAt"`
}

type downloadSourceProbeTarget struct {
	source DownloadSource
	rawURL string
	host   string
	port   int
}

type downloadSourceProbeFunc func(context.Context, *http.Client, downloadSourceProbeTarget) DownloadSourceLatency

func downloadSourceProbeTargets() []downloadSourceProbeTarget {
	return []downloadSourceProbeTarget{
		{
			source: DownloadSourceAliyun,
			rawURL: downloadAliyunBaseURL + "/healthz",
			host:   "47.112.134.33",
			port:   8443,
		},
		{
			source: DownloadSourceBero,
			rawURL: downloadBeroBaseURL + "/healthz",
			host:   "origin-download.syngnat.top",
			port:   8443,
		},
		{
			source: DownloadSourceGitHub,
			rawURL: "https://github.com/Syngnat/GoNavi/releases/latest/download/latest.json",
			host:   "github.com",
			port:   443,
		},
	}
}

func newDownloadSourceProbeClient() *http.Client {
	var transport *http.Transport
	if base, ok := http.DefaultTransport.(*http.Transport); ok && base != nil {
		transport = base.Clone()
	} else {
		transport = &http.Transport{}
	}
	// Mirror latency probing follows GoNavi's own in-app global proxy switch:
	// when the in-app proxy is off, force a direct transport (Proxy = nil) so
	// OS/environment proxies (such as FlClash) do not hijack domestic mirror RTTs.
	transport.Proxy = nil
	snapshot := currentGlobalProxyConfig()
	if snapshot.Enabled {
		proxyURL, err := buildProxyURLFromConfig(snapshot.Proxy)
		if err != nil {
			logger.Warnf(
				"镜像源测延迟回退直连：场景=镜像源延迟探测 | 操作=解析应用全局代理配置 | 结果=回退直连 | 失败阶段=构建代理URL | 初步判断=应用内全局代理配置无效 | 建议=检查设置中的应用全局代理地址与端口 | 错误=%v",
				err,
			)
		} else {
			transport.Proxy = http.ProxyURL(proxyURL)
		}
	}
	// Force a fresh connection per probe so cached keep-alive sockets or local
	// proxy loopback handshakes cannot mask real end-to-end RTT.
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

// downloadSourceProbeUsesProxy mirrors the transport's own decision for this URL,
// so the reported number can be labelled with the path it actually measured.
func downloadSourceProbeUsesProxy(client *http.Client, req *http.Request) bool {
	if client == nil || req == nil {
		return false
	}
	transport, ok := client.Transport.(*http.Transport)
	if !ok || transport == nil || transport.Proxy == nil {
		return false
	}
	proxyURL, err := transport.Proxy(req)
	return err == nil && proxyURL != nil
}

// downloadSourceProbeSample is one measurement of the leg that actually serves the bytes. Redirects
// are followed so the number describes the download host, not the shortener in front of it: GitHub
// answers on github.com in ~100ms everywhere and then hands the file to a per-region asset host
// (release-assets.githubusercontent.com), which is the connection a download really waits for.
type downloadSourceProbeSample struct {
	handshake time.Duration
	status    int
	viaProxy  bool
	finalHost string
}

const downloadSourceProbeRedirectLimit = 3

// downloadSourceProbeAttempt measures one handshake and follows redirects manually, so every hop
// (and therefore the final download host) is dialed and timed on its own.
func downloadSourceProbeAttempt(
	ctx context.Context,
	client *http.Client,
	target downloadSourceProbeTarget,
) (downloadSourceProbeSample, error) {
	sample := downloadSourceProbeSample{}
	urlText := strings.TrimSpace(target.rawURL)
	var lastErr error
	for hop := 0; hop <= downloadSourceProbeRedirectLimit; hop++ {
		step, nextURL, err := downloadSourceProbeHop(ctx, client, urlText)
		if step.viaProxy {
			sample.viaProxy = true
		}
		if err != nil {
			lastErr = err
			break
		}
		sample.handshake = step.handshake
		sample.status = step.status
		sample.finalHost = step.finalHost
		if nextURL == "" {
			return sample, nil
		}
		resolvedURL, parseErr := resolveDownloadSourceRedirect(urlText, nextURL)
		if parseErr != nil {
			return sample, parseErr
		}
		urlText = resolvedURL
	}
	if lastErr != nil {
		return sample, lastErr
	}
	return sample, fmt.Errorf("stopped after %d redirects", downloadSourceProbeRedirectLimit)
}

func resolveDownloadSourceRedirect(baseURL string, location string) (string, error) {
	base, err := url.Parse(strings.TrimSpace(baseURL))
	if err != nil {
		return "", fmt.Errorf("parse probe url: %w", err)
	}
	next, err := url.Parse(strings.TrimSpace(location))
	if err != nil {
		return "", fmt.Errorf("parse probe redirect: %w", err)
	}
	resolved := base.ResolveReference(next)
	// Update and driver downloads are HTTPS-only. The probe keeps that guarantee
	// for HTTPS targets instead of silently measuring a plaintext hop the
	// downloader would refuse; plain-HTTP targets (tests, LAN mirrors) stay usable.
	if strings.EqualFold(base.Scheme, "https") && !strings.EqualFold(resolved.Scheme, "https") {
		return "", errors.New("probe redirect is not HTTPS")
	}
	return resolved.String(), nil
}

// downloadSourceProbeHop performs a single HEAD request and reports its handshake time plus the
// redirect target, if any. Keep-alives are disabled on the probe client, so every hop dials and
// performs a full handshake; the TLS handshake stays end-to-end even behind an HTTP CONNECT proxy,
// which keeps proxied and direct clients comparable (the local proxy TCP dial would collapse every
// source to 1ms).
func downloadSourceProbeHop(
	ctx context.Context,
	client *http.Client,
	urlText string,
) (downloadSourceProbeSample, string, error) {
	sample := downloadSourceProbeSample{}
	req, err := http.NewRequestWithContext(ctx, http.MethodHead, urlText, nil)
	if err != nil {
		return sample, "", err
	}
	req.Header.Set("Cache-Control", "no-cache, no-store")
	req.Header.Set("User-Agent", "GoNavi-MirrorProbe")
	if parsedHost := req.URL.Hostname(); parsedHost != "" {
		sample.finalHost = parsedHost
	}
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
		return sample, "", err
	}
	_ = resp.Body.Close()
	sample.status = resp.StatusCode

	traceMu.Lock()
	gotTLS := tlsRTT
	gotTCP := tcpRTT
	traceMu.Unlock()

	// Prefer the TLS round trip (HTTPS, proxy-aware), then the raw TCP connect (plain HTTP).
	// Fall back to the full request only when neither event fired.
	measured := elapsed
	switch {
	case gotTLS > 0:
		measured = gotTLS
	case gotTCP > 0:
		measured = gotTCP
	}
	sample.handshake = measured

	switch resp.StatusCode {
	case http.StatusMovedPermanently, http.StatusFound, http.StatusSeeOther,
		http.StatusTemporaryRedirect, http.StatusPermanentRedirect:
		location := strings.TrimSpace(resp.Header.Get("Location"))
		if location == "" {
			return sample, "", fmt.Errorf("HTTP %d without Location", resp.StatusCode)
		}
		return sample, location, nil
	}
	if resp.StatusCode >= http.StatusInternalServerError {
		return sample, "", fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	if resp.StatusCode < http.StatusOK {
		return sample, "", fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	return sample, "", nil
}

func probeDownloadSourceLatency(
	ctx context.Context,
	client *http.Client,
	target downloadSourceProbeTarget,
) DownloadSourceLatency {
	result := DownloadSourceLatency{
		Source:    string(target.source),
		Host:      target.host,
		Port:      target.port,
		LatencyMs: -1,
	}
	if strings.TrimSpace(target.rawURL) == "" {
		result.Error = "invalid target"
		return result
	}
	if client == nil {
		client = newDownloadSourceProbeClient()
	}

	var best time.Duration
	attempts := 0
	failures := 0
	var lastErr error
	viaProxy := false
	finalHost := ""
	for attempt := 0; attempt < downloadSourceProbeSamples; attempt++ {
		if err := ctx.Err(); err != nil {
			if lastErr == nil {
				lastErr = err
			}
			break
		}
		attemptCtx, cancel := context.WithTimeout(ctx, downloadSourceProbeAttemptTimeout)
		sample, err := downloadSourceProbeAttempt(attemptCtx, client, target)
		cancel()
		if sample.viaProxy {
			viaProxy = true
		}
		if err != nil {
			lastErr = err
			failures++
			// A hard failure (refused, TLS rejected, DNS) does not improve with
			// more samples; only a reachable but noisy source is worth retrying.
			if attempts == 0 && failures >= 2 {
				break
			}
			continue
		}
		attempts++
		if sample.finalHost != "" {
			finalHost = sample.finalHost
		}
		if sample.handshake > 0 && (best == 0 || sample.handshake < best) {
			best = sample.handshake
		}
	}

	result.ViaProxy = viaProxy
	if finalHost != "" && finalHost != result.Host {
		// The number describes the host that serves the bytes; naming it keeps
		// "GitHub faster than the domestic mirror" explainable in the UI.
		result.ProbedHost = finalHost
	}
	if attempts == 0 {
		if lastErr == nil {
			lastErr = ctx.Err()
		}
		if lastErr != nil {
			result.Error = normalizeDriverNetworkError(lastErr)
		} else {
			result.Error = "unreachable"
		}
		return result
	}
	if best <= 0 {
		// Reached the source but no handshake timing was reported: keep the
		// measurement at the 1ms floor rather than claiming 0ms.
		best = time.Millisecond
	}
	latencyMs := best.Milliseconds()
	if latencyMs <= 0 {
		latencyMs = 1
	}
	result.LatencyMs = latencyMs
	result.Samples = attempts
	result.Reachable = true
	return result
}

func selectFastestDownloadSource(items []DownloadSourceLatency) DownloadSource {
	bySource := make(map[DownloadSource]DownloadSourceLatency, len(items))
	for _, item := range items {
		bySource[DownloadSource(item.Source)] = item
	}

	var fastest DownloadSource
	var bestLatency int64
	for _, candidate := range []DownloadSource{DownloadSourceAliyun, DownloadSourceBero, DownloadSourceGitHub} {
		item, ok := bySource[candidate]
		if !ok || !item.Reachable || item.LatencyMs < 0 {
			continue
		}
		if fastest == "" || item.LatencyMs < bestLatency {
			fastest = candidate
			bestLatency = item.LatencyMs
		}
	}
	return fastest
}

func copyLatencyItems(items []DownloadSourceLatency) []DownloadSourceLatency {
	copied := make([]DownloadSourceLatency, len(items))
	copy(copied, items)
	return copied
}

func (a *App) invalidateDownloadSourceLatencyCache() {
	if a == nil {
		return
	}
	a.downloadSourceState.latencyMu.Lock()
	a.downloadSourceState.latencyCache = nil
	a.downloadSourceState.latencyCheckedAt = time.Time{}
	a.downloadSourceState.latencyMu.Unlock()
}

// ProbeDownloadSourceLatencies measures concurrent end-to-end latency for each
// download source and automatically selects the lowest-ms reachable source
// unless the user has manually pinned one.
func (a *App) ProbeDownloadSourceLatencies(force bool) DownloadSourceLatencyReport {
	if a == nil {
		return DownloadSourceLatencyReport{
			Items:        []DownloadSourceLatency{},
			ActiveSource: string(DownloadSourceAliyun),
		}
	}
	a.ensureDownloadSourceLoaded()
	a.ensurePersistedGlobalProxyRuntime()

	a.downloadSourceState.latencyMu.Lock()
	defer a.downloadSourceState.latencyMu.Unlock()

	if !force && a.downloadSourceState.latencyCache != nil &&
		time.Since(a.downloadSourceState.latencyCheckedAt) < downloadSourceLatencyCacheTTL {
		cached := *a.downloadSourceState.latencyCache
		cached.Items = copyLatencyItems(cached.Items)
		fastest := DownloadSource(cached.FastestSource)
		active, autoSwitched, manual := a.applyAutoSelectedDownloadSource(fastest)
		cached.ActiveSource = string(active)
		cached.AutoSwitched = autoSwitched
		cached.Manual = manual
		return cached
	}

	probeFn := a.downloadSourceState.probeFunc
	var client *http.Client
	if probeFn == nil {
		probeFn = probeDownloadSourceLatency
		client = newDownloadSourceProbeClient()
		defer client.CloseIdleConnections()
	}

	targets := downloadSourceProbeTargets()
	items := make([]DownloadSourceLatency, len(targets))
	probeCtx, cancel := context.WithTimeout(context.Background(), downloadSourceProbeBudget)
	defer cancel()

	var wg sync.WaitGroup
	wg.Add(len(targets))
	for idx, target := range targets {
		go func(index int, probeTarget downloadSourceProbeTarget) {
			defer wg.Done()
			items[index] = probeFn(probeCtx, client, probeTarget)
		}(idx, target)
	}
	wg.Wait()

	fastest := selectFastestDownloadSource(items)
	active, autoSwitched, manual := a.applyAutoSelectedDownloadSource(fastest)
	checkedAt := time.Now()
	report := DownloadSourceLatencyReport{
		Items:         items,
		FastestSource: string(fastest),
		ActiveSource:  string(active),
		AutoSwitched:  autoSwitched,
		Manual:        manual,
		CheckedAt:     checkedAt.Format(time.RFC3339),
	}

	cachedCopy := report
	cachedCopy.Items = copyLatencyItems(items)
	a.downloadSourceState.latencyCache = &cachedCopy
	a.downloadSourceState.latencyCheckedAt = checkedAt
	return report
}
