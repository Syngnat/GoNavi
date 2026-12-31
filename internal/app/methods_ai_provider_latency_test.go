package app

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"GoNavi-Wails/internal/connection"
)

func TestProbeAIProviderEndpointLatencyTLSUsesHandshakeNotSlowResponse(t *testing.T) {
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		// Simulate a slow gateway API handler; handshake RTT must exclude this delay.
		time.Sleep(180 * time.Millisecond)
		w.WriteHeader(http.StatusNotFound)
	}))
	defer server.Close()

	client := server.Client()
	if transport, ok := client.Transport.(*http.Transport); ok {
		clone := transport.Clone()
		clone.DisableKeepAlives = true
		client = &http.Client{
			Timeout:   2 * time.Second,
			Transport: clone,
		}
	}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	result := probeAIProviderEndpointLatency(ctx, client, server.URL+"/v1")
	if !result.Reachable {
		t.Fatalf("expected TLS server returning 404 on HEAD /v1 to be reachable, got %#v", result)
	}
	if result.LatencyMs < 1 || result.LatencyMs >= 150 {
		t.Fatalf("expected TLS handshake RTT well below 180ms handler delay, got %dms (%#v)", result.LatencyMs, result)
	}
	if result.Samples < 1 {
		t.Fatalf("expected at least 1 probe sample, got %#v", result)
	}
}

func TestProbeAIProviderEndpointLatencyValidation(t *testing.T) {
	cases := []struct {
		name   string
		rawURL string
	}{
		{name: "empty", rawURL: ""},
		{name: "whitespace", rawURL: "   "},
		{name: "ftp_scheme", rawURL: "ftp://example.com/v1"},
		{name: "missing_host", rawURL: "https:///v1"},
		{name: "embedded_credentials", rawURL: "https://user:secret@example.com/v1"},
		{name: "fragment", rawURL: "https://example.com/v1#frag"},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			result := probeAIProviderEndpointLatency(context.Background(), nil, tc.rawURL)
			if result.Reachable {
				t.Fatalf("expected invalid URL %q to be rejected, got %#v", tc.rawURL, result)
			}
			if result.LatencyMs != -1 {
				t.Fatalf("expected LatencyMs=-1 for invalid URL %q, got %d", tc.rawURL, result.LatencyMs)
			}
			if result.Error == "" {
				t.Fatalf("expected error message for invalid URL %q", tc.rawURL)
			}
		})
	}
}

func TestProbeAIProviderEndpointLatencyUnreachable(t *testing.T) {
	closed := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))
	closedURL := closed.URL
	closed.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	result := probeAIProviderEndpointLatency(ctx, &http.Client{Timeout: time.Second}, closedURL)
	if result.Reachable || result.LatencyMs != -1 {
		t.Fatalf("expected closed server to be unreachable with -1ms, got %#v", result)
	}
	if result.Error == "" {
		t.Fatalf("expected normalized network error for unreachable server")
	}
}

func TestProbeAIProviderEndpointLatencyStripsQueryAndDoesNotFollowCrossHostRedirect(t *testing.T) {
	var redirectHits int
	privateTarget := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		redirectHits++
		w.WriteHeader(http.StatusOK)
	}))
	defer privateTarget.Close()

	var seenPath, seenQuery string
	origin := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seenPath = r.URL.Path
		seenQuery = r.URL.RawQuery
		w.Header().Set("Location", privateTarget.URL+"/metadata")
		w.WriteHeader(http.StatusFound)
	}))
	defer origin.Close()

	client := &http.Client{
		Timeout: 2 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}

	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	result := probeAIProviderEndpointLatency(ctx, client, origin.URL+"/v1/chat?api_key=super-secret")
	if !result.Reachable || result.LatencyMs < 1 {
		t.Fatalf("expected origin redirect response to measure reachable RTT, got %#v", result)
	}
	if seenPath != "/" || seenQuery != "" {
		t.Fatalf("expected probe to strip path/query to '/', got path=%q query=%q", seenPath, seenQuery)
	}
	if redirectHits != 0 {
		t.Fatalf("expected AI endpoint probe not to follow redirect target, got %d hits", redirectHits)
	}
}

func TestProbeAIProviderEndpointLatencyCacheDeduplicatesAndForceBypasses(t *testing.T) {
	restoreGlobalProxyAfterTest(t)
	if _, err := setGlobalProxyConfig(false, connection.ProxyConfig{}); err != nil {
		t.Fatalf("disable global proxy for latency cache test: %v", err)
	}
	setHTTPProxyEnvironmentForTest(t, "", "", "")
	resetAIProviderLatencyCache()
	t.Cleanup(resetAIProviderLatencyCache)

	var hits int
	origin := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		hits++
		w.WriteHeader(http.StatusOK)
	}))
	defer origin.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()

	first := probeAIProviderEndpointLatencyCached(ctx, origin.URL+"/v1", false)
	if !first.Reachable {
		t.Fatalf("expected first probe to succeed, got %#v", first)
	}
	hitsAfterFirst := hits

	second := probeAIProviderEndpointLatencyCached(ctx, origin.URL+"/v1/models?foo=bar", false)
	if !second.Reachable || second.LatencyMs != first.LatencyMs {
		t.Fatalf("expected cached second probe to match first, got first=%#v second=%#v", first, second)
	}
	if hits != hitsAfterFirst {
		t.Fatalf("expected second probe to hit TTL cache without extra requests, got hits %d -> %d", hitsAfterFirst, hits)
	}

	forced := probeAIProviderEndpointLatencyCached(ctx, origin.URL+"/v1", true)
	if !forced.Reachable || hits <= hitsAfterFirst {
		t.Fatalf("expected force=true probe to bypass cache and hit server, hits=%d->%d result=%#v", hitsAfterFirst, hits, forced)
	}
}

func TestProbeAIProviderEndpointLatencyRejectsServer5xxAndNormalizesOrigin(t *testing.T) {
	target1, err1 := parseAIProviderLatencyTarget("https://API.Example.COM:443/v1/chat?k=1")
	target2, err2 := parseAIProviderLatencyTarget("https://api.example.com/v1")
	if err1 != "" || err2 != "" || target1.rawURL != target2.rawURL || target1.rawURL != "https://api.example.com/" {
		t.Fatalf("expected canonical origin normalization, got (%#v, %q) vs (%#v, %q)", target1, err1, target2, err2)
	}

	badGateway := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusBadGateway)
	}))
	defer badGateway.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	res := probeAIProviderEndpointLatency(ctx, &http.Client{Timeout: time.Second}, badGateway.URL+"/v1")
	if res.Reachable || res.LatencyMs != -1 {
		t.Fatalf("expected HTTP 502 proxy/gateway failure to report unreachable, got %#v", res)
	}
}

func TestProbeAIProviderEndpointLatencyHTTP2ServerViaProbeClient(t *testing.T) {
	restoreGlobalProxyAfterTest(t)
	if _, err := setGlobalProxyConfig(false, connection.ProxyConfig{}); err != nil {
		t.Fatalf("disable global proxy for HTTP/2 latency test: %v", err)
	}
	setHTTPProxyEnvironmentForTest(t, "", "", "")

	var h2Hits int
	server := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.ProtoMajor == 2 {
			h2Hits++
		}
		w.WriteHeader(http.StatusOK)
	}))
	server.EnableHTTP2 = true
	server.StartTLS()
	defer server.Close()

	probeClient := newAIProviderLatencyProbeClient()
	defer probeClient.CloseIdleConnections()
	transport, ok := probeClient.Transport.(*http.Transport)
	if !ok || transport == nil {
		t.Fatalf("expected *http.Transport from newAIProviderLatencyProbeClient")
	}
	serverTransport := server.Client().Transport.(*http.Transport)
	transport.Proxy = nil
	if transport.TLSClientConfig != nil {
		transport.TLSClientConfig = transport.TLSClientConfig.Clone()
		transport.TLSClientConfig.RootCAs = serverTransport.TLSClientConfig.RootCAs
	} else {
		transport.TLSClientConfig = serverTransport.TLSClientConfig.Clone()
	}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	result := probeAIProviderEndpointLatency(ctx, probeClient, server.URL+"/v1")
	if !result.Reachable || result.LatencyMs < 1 || result.Samples != downloadSourceProbeSamples {
		t.Fatalf("expected HTTP/2 server to be reachable across %d samples via probe client, got %#v", downloadSourceProbeSamples, result)
	}
	if h2Hits != downloadSourceProbeSamples {
		t.Fatalf("expected %d HTTP/2 hits on server, got %d", downloadSourceProbeSamples, h2Hits)
	}
}
