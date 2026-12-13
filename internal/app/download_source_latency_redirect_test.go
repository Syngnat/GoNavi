package app

import (
	"context"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"
)

// A redirected URL must be measured at the host that actually serves the file. GitHub answers the
// release URL on github.com and then hands the asset to release-assets.githubusercontent.com; timing
// only the first hop reported a number that never matched the download the user waits for.
func TestProbeDownloadSourceLatencyMeasuresRedirectTarget(t *testing.T) {
	var assetRequests atomic.Int32
	assetServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		assetRequests.Add(1)
		w.WriteHeader(http.StatusOK)
	}))
	defer assetServer.Close()

	shortener := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, assetServer.URL+"/asset.bin", http.StatusFound)
	}))
	defer shortener.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	result := probeDownloadSourceLatency(ctx, &http.Client{Timeout: 2 * time.Second}, downloadSourceProbeTarget{
		source: DownloadSourceGitHub,
		rawURL: shortener.URL + "/latest/download/asset.bin",
		host:   "github.com",
		port:   443,
	})
	if !result.Reachable || result.Error != "" {
		t.Fatalf("expected reachable redirect target, got %#v", result)
	}
	if assetRequests.Load() == 0 {
		t.Fatal("probe never contacted the redirect target, so the reported latency describes the shortener")
	}
	if result.ProbedHost == "" {
		t.Fatalf("expected the redirected host to be reported, got %#v", result)
	}
}

// A transient failure must not make a working source look dead: the probe retries and reports the
// fastest successful handshake.
func TestProbeDownloadSourceLatencyRetriesTransientFailures(t *testing.T) {
	var hits atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if hits.Add(1) == 1 {
			// Drop the first attempt without a response.
			hijacker, ok := w.(http.Hijacker)
			if !ok {
				w.WriteHeader(http.StatusInternalServerError)
				return
			}
			conn, _, err := hijacker.Hijack()
			if err == nil {
				_ = conn.Close()
			}
			return
		}
		w.WriteHeader(http.StatusOK)
	}))
	defer server.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()

	result := probeDownloadSourceLatency(ctx, &http.Client{Timeout: 2 * time.Second}, downloadSourceProbeTarget{
		source: DownloadSourceAliyun,
		rawURL: server.URL + "/healthz",
		host:   "47.112.134.33",
		port:   8443,
	})
	if !result.Reachable || result.Error != "" {
		t.Fatalf("expected the retry to succeed, got %#v", result)
	}
	// The dropped attempt is not counted; the remaining ones are.
	if result.Samples < 1 || result.Samples > downloadSourceProbeSamples {
		t.Fatalf("unexpected sample count, got %#v", result)
	}
	if hits.Load() < 2 {
		t.Fatalf("probe did not retry after the dropped connection: hits=%d", hits.Load())
	}
}

func TestResolveDownloadSourceRedirectKeepsHTTPSForHTTPSBase(t *testing.T) {
	if _, err := resolveDownloadSourceRedirect("https://github.com/a", "http://example.com/b"); err == nil {
		t.Fatal("expected a plaintext redirect from an HTTPS target to be rejected")
	}
	resolved, err := resolveDownloadSourceRedirect("https://github.com/a", "https://release-assets.githubusercontent.com/b")
	if err != nil {
		t.Fatalf("resolve HTTPS redirect: %v", err)
	}
	if resolved != "https://release-assets.githubusercontent.com/b" {
		t.Fatalf("unexpected resolved redirect: %q", resolved)
	}
}
