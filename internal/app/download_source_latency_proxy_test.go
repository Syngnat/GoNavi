package app

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"GoNavi-Wails/internal/connection"
)

func TestNewDownloadSourceProbeClientIgnoresEnvironmentAndSystemProxyWhenAppProxyDisabled(t *testing.T) {
	restoreGlobalProxyAfterTest(t)
	if _, err := setGlobalProxyConfig(false, connection.ProxyConfig{}); err != nil {
		t.Fatalf("disable app global proxy: %v", err)
	}

	var envProxyHits atomic.Int32
	envProxy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		envProxyHits.Add(1)
		w.WriteHeader(http.StatusBadGateway)
	}))
	defer envProxy.Close()

	setHTTPProxyEnvironmentForTest(t, envProxy.URL, envProxy.URL, "")
	t.Setenv("ALL_PROXY", envProxy.URL)
	t.Setenv("all_proxy", envProxy.URL)

	var targetHits atomic.Int32
	targetServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		targetHits.Add(1)
		if r.Method != http.MethodHead {
			t.Errorf("unexpected method %s, want HEAD", r.Method)
		}
		w.WriteHeader(http.StatusOK)
	}))
	defer targetServer.Close()

	client := newDownloadSourceProbeClient()
	transport, ok := client.Transport.(*http.Transport)
	if !ok || transport == nil {
		t.Fatalf("expected *http.Transport, got %T", client.Transport)
	}
	if transport.Proxy != nil {
		req, err := http.NewRequest(http.MethodHead, "https://47.112.134.33:8443/healthz", nil)
		if err != nil {
			t.Fatalf("build probe request: %v", err)
		}
		resolved, resolveErr := transport.Proxy(req)
		t.Fatalf("expected direct probe transport (Proxy == nil) when GoNavi proxy is disabled, got proxy=%v err=%v", resolved, resolveErr)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	result := probeDownloadSourceLatency(ctx, client, downloadSourceProbeTarget{
		source: DownloadSourceAliyun,
		rawURL: targetServer.URL + "/healthz",
		host:   "47.112.134.33",
		port:   8443,
	})
	if !result.Reachable || result.Error != "" {
		t.Fatalf("expected direct probe to succeed, got %#v", result)
	}
	if result.ViaProxy {
		t.Fatalf("expected ViaProxy=false when GoNavi proxy is disabled, got %#v", result)
	}
	if envProxyHits.Load() != 0 {
		t.Fatalf("expected environment proxy not to be contacted, got %d hits", envProxyHits.Load())
	}
	if targetHits.Load() == 0 {
		t.Fatal("expected direct target server to receive probe requests")
	}
}

func TestNewDownloadSourceProbeClientUsesAppGlobalProxyWhenEnabled(t *testing.T) {
	restoreGlobalProxyAfterTest(t)

	var appProxyHits atomic.Int32
	appProxy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		appProxyHits.Add(1)
		if !strings.Contains(r.URL.String(), "mirror-probe.invalid") && !strings.Contains(r.Host, "mirror-probe.invalid") {
			t.Errorf("unexpected proxied target: url=%q host=%q", r.URL.String(), r.Host)
		}
		w.WriteHeader(http.StatusOK)
	}))
	defer appProxy.Close()

	var envProxyHits atomic.Int32
	envProxy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		envProxyHits.Add(1)
		w.WriteHeader(http.StatusBadGateway)
	}))
	defer envProxy.Close()

	setHTTPProxyEnvironmentForTest(t, envProxy.URL, envProxy.URL, "")
	host, port := parseTestServerHostPort(t, appProxy.URL)
	if _, err := setGlobalProxyConfig(true, connection.ProxyConfig{
		Type: "http",
		Host: host,
		Port: port,
	}); err != nil {
		t.Fatalf("enable app global proxy: %v", err)
	}

	client := newDownloadSourceProbeClient()
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	result := probeDownloadSourceLatency(ctx, client, downloadSourceProbeTarget{
		source: DownloadSourceAliyun,
		rawURL: "http://mirror-probe.invalid/healthz",
		host:   "mirror-probe.invalid",
		port:   80,
	})
	if !result.Reachable || result.Error != "" {
		t.Fatalf("expected proxied probe to succeed via app proxy, got %#v", result)
	}
	if !result.ViaProxy {
		t.Fatalf("expected ViaProxy=true when GoNavi proxy is enabled, got %#v", result)
	}
	if appProxyHits.Load() == 0 {
		t.Fatal("expected app global proxy to handle probe requests")
	}
	if envProxyHits.Load() != 0 {
		t.Fatalf("expected environment proxy to be ignored in favor of app proxy, got %d hits", envProxyHits.Load())
	}
}

func TestNewDownloadSourceProbeClientUsesSocks5AppGlobalProxyWhenEnabled(t *testing.T) {
	restoreGlobalProxyAfterTest(t)
	if _, err := setGlobalProxyConfig(true, connection.ProxyConfig{
		Type: "socks5",
		Host: "127.0.0.1",
		Port: 10808,
	}); err != nil {
		t.Fatalf("enable socks5 app global proxy: %v", err)
	}

	client := newDownloadSourceProbeClient()
	req, err := http.NewRequest(http.MethodHead, "https://47.112.134.33:8443/healthz", nil)
	if err != nil {
		t.Fatalf("build probe request: %v", err)
	}
	if !downloadSourceProbeUsesProxy(client, req) {
		t.Fatal("expected downloadSourceProbeUsesProxy=true for enabled socks5 app proxy")
	}
	transport, ok := client.Transport.(*http.Transport)
	if !ok || transport == nil || transport.Proxy == nil {
		t.Fatalf("expected transport proxy func for socks5 app proxy, got %#v", client.Transport)
	}
	gotProxy, err := transport.Proxy(req)
	if err != nil {
		t.Fatalf("resolve probe proxy: %v", err)
	}
	if gotProxy == nil || gotProxy.String() != "socks5://127.0.0.1:10808" {
		t.Fatalf("expected socks5://127.0.0.1:10808, got %v", gotProxy)
	}
}

func TestProbeDownloadSourceLatenciesRestoresPersistedAppGlobalProxy(t *testing.T) {
	restoreGlobalProxyAfterTest(t)
	if _, err := setGlobalProxyConfig(false, connection.ProxyConfig{}); err != nil {
		t.Fatalf("reset global proxy: %v", err)
	}

	application := NewApp()
	application.configDir = t.TempDir()
	if _, err := application.SaveGlobalProxy(connection.SaveGlobalProxyInput{
		Enabled: true,
		Type:    "http",
		Host:    "127.0.0.1",
		Port:    17890,
	}); err != nil {
		t.Fatalf("persist enabled global proxy: %v", err)
	}
	if _, err := setGlobalProxyConfig(false, connection.ProxyConfig{}); err != nil {
		t.Fatalf("simulate cold runtime before probe: %v", err)
	}

	var observedEnabled atomic.Bool
	application.downloadSourceState.probeFunc = func(_ context.Context, _ *http.Client, target downloadSourceProbeTarget) DownloadSourceLatency {
		snapshot := currentGlobalProxyConfig()
		if snapshot.Enabled && snapshot.Proxy.Host == "127.0.0.1" && snapshot.Proxy.Port == 17890 {
			observedEnabled.Store(true)
		}
		return DownloadSourceLatency{
			Source:    string(target.source),
			Host:      target.host,
			Port:      target.port,
			LatencyMs: 25,
			Reachable: true,
			ViaProxy:  snapshot.Enabled,
		}
	}

	report := application.ProbeDownloadSourceLatencies(true)
	if !observedEnabled.Load() {
		t.Fatalf("expected ProbeDownloadSourceLatencies to restore persisted app proxy before probing, got report=%#v", report)
	}
}

func TestConfigureGlobalProxyInvalidatesDownloadSourceLatencyCache(t *testing.T) {
	restoreGlobalProxyAfterTest(t)
	if _, err := setGlobalProxyConfig(false, connection.ProxyConfig{}); err != nil {
		t.Fatalf("reset global proxy: %v", err)
	}

	application := NewApp()
	application.configDir = t.TempDir()

	var calls atomic.Int32
	application.downloadSourceState.probeFunc = func(_ context.Context, _ *http.Client, target downloadSourceProbeTarget) DownloadSourceLatency {
		calls.Add(1)
		return DownloadSourceLatency{
			Source:    string(target.source),
			Host:      target.host,
			Port:      target.port,
			LatencyMs: 42,
			Reachable: true,
		}
	}

	_ = application.ProbeDownloadSourceLatencies(false)
	if got := calls.Load(); got != 3 {
		t.Fatalf("initial probe calls = %d, want 3", got)
	}

	result := application.ConfigureGlobalProxy(true, connection.ProxyConfig{
		Type: "http",
		Host: "127.0.0.1",
		Port: 17890,
	})
	if !result.Success {
		t.Fatalf("ConfigureGlobalProxy failed: %+v", result)
	}

	_ = application.ProbeDownloadSourceLatencies(false)
	if got := calls.Load(); got != 6 {
		t.Fatalf("expected ConfigureGlobalProxy to invalidate latency cache, got calls = %d, want 6", got)
	}
}
