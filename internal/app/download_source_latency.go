package app

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"
)

const (
	downloadSourceProbeTimeout    = 5 * time.Second
	downloadSourceLatencyCacheTTL = 2 * time.Minute
)

// DownloadSourceLatency describes an end-to-end probe latency measurement for one download source.
// LatencyMs is the TCP connect round trip (SYN -> SYN-ACK) to the real endpoint, i.e. the same
// signal a ping reports. It is measured with a direct dial that ignores the global proxy: a proxy
// terminates TCP on loopback, which would report every source as 1ms. TLS and HTTP are excluded.
type DownloadSourceLatency struct {
	Source    string `json:"source"`
	Host      string `json:"host"`
	Port      int    `json:"port"`
	LatencyMs int64  `json:"latencyMs"`
	Reachable bool   `json:"reachable"`
	Error     string `json:"error,omitempty"`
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
	if strict := buildStrictHTTPTransportWithGlobalProxy(); strict != nil {
		if typed, ok := strict.(*http.Transport); ok && typed != nil {
			transport = typed.Clone()
		}
	}
	if transport == nil {
		if base, ok := http.DefaultTransport.(*http.Transport); ok && base != nil {
			transport = base.Clone()
		} else {
			transport = &http.Transport{}
		}
	}
	// Force a fresh connection per probe so cached keep-alive sockets or local
	// proxy loopback handshakes cannot mask real end-to-end RTT.
	transport.DisableKeepAlives = true
	transport.TLSHandshakeTimeout = downloadSourceProbeTimeout
	transport.ResponseHeaderTimeout = downloadSourceProbeTimeout

	return &http.Client{
		Timeout:   downloadSourceProbeTimeout,
		Transport: transport,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
}

// measureDirectTCPRTT returns the fastest SYN -> SYN-ACK round trip across the endpoint's
// addresses, without the global proxy. DNS is resolved first so hostname sources are timed the
// same way an IP source is (ping also excludes resolution).
func measureDirectTCPRTT(ctx context.Context, host, port string, timeout time.Duration) (time.Duration, error) {
	if host == "" || port == "" {
		return 0, errors.New("missing endpoint")
	}
	addresses := []string{host}
	if net.ParseIP(host) == nil {
		lookupCtx, cancel := context.WithTimeout(ctx, timeout)
		resolved, err := net.DefaultResolver.LookupHost(lookupCtx, host)
		cancel()
		if err != nil || len(resolved) == 0 {
			if err == nil {
				err = errors.New("no address")
			}
			return 0, err
		}
		addresses = resolved
	}
	var best time.Duration
	var lastErr error
	for _, address := range addresses {
		dialCtx, cancel := context.WithTimeout(ctx, timeout)
		dialer := net.Dialer{}
		start := time.Now()
		conn, err := dialer.DialContext(dialCtx, "tcp", net.JoinHostPort(address, port))
		cancel()
		if err != nil {
			lastErr = err
			continue
		}
		_ = conn.Close()
		elapsed := time.Since(start)
		if best == 0 || elapsed < best {
			best = elapsed
		}
	}
	if best == 0 {
		if lastErr == nil {
			lastErr = errors.New("no address")
		}
		return 0, lastErr
	}
	return best, nil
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
	urlText := strings.TrimSpace(target.rawURL)
	if urlText == "" {
		result.Error = "invalid target"
		return result
	}
	if client == nil {
		client = newDownloadSourceProbeClient()
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodHead, urlText, nil)
	if err != nil {
		result.Error = normalizeDriverNetworkError(err)
		return result
	}
	req.Header.Set("Cache-Control", "no-cache, no-store")
	req.Header.Set("User-Agent", "GoNavi-MirrorProbe")

	// Measure the SYN round trip directly, bypassing any configured proxy: a proxy terminates
	// TCP on loopback and would otherwise report every source as 1ms.
	var directRTT time.Duration
	if parsed, parseErr := url.Parse(urlText); parseErr == nil {
		port := parsed.Port()
		if port == "" {
			if strings.EqualFold(parsed.Scheme, "https") {
				port = "443"
			} else {
				port = "80"
			}
		}
		if rtt, rttErr := measureDirectTCPRTT(ctx, parsed.Hostname(), port, 2*time.Second); rttErr == nil {
			directRTT = rtt
		}
	}

	start := time.Now()
	resp, err := client.Do(req)
	elapsed := time.Since(start)
	if err != nil {
		result.Error = normalizeDriverNetworkError(err)
		return result
	}
	_ = resp.Body.Close()

	if resp.StatusCode >= http.StatusInternalServerError {
		result.Error = fmt.Sprintf("HTTP %d", resp.StatusCode)
		return result
	}
	if resp.StatusCode < http.StatusOK {
		result.Error = fmt.Sprintf("HTTP %d", resp.StatusCode)
		return result
	}

	// Fall back to the full request time when the direct dial is blocked (e.g. the source is only
	// reachable through a proxy); that still proves the source is usable, just without a RTT.
	measured := elapsed
	if directRTT > 0 {
		measured = directRTT
	}
	latencyMs := measured.Milliseconds()
	if measured > 0 && latencyMs <= 0 {
		latencyMs = 1
	}
	result.LatencyMs = latencyMs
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
	}

	targets := downloadSourceProbeTargets()
	items := make([]DownloadSourceLatency, len(targets))
	probeCtx, cancel := context.WithTimeout(context.Background(), downloadSourceProbeTimeout)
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
