package app

import (
	"context"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"
)

func TestProbeDownloadSourceLatencyTLSServerUsesHandshakeNotResponse(t *testing.T) {
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodHead {
			t.Errorf("unexpected method %s, want HEAD", r.Method)
		}
		// A TLS probe must report the handshake, not this response delay.
		time.Sleep(150 * time.Millisecond)
		w.WriteHeader(http.StatusOK)
	}))
	defer server.Close()

	client := server.Client()
	client.Timeout = 2 * time.Second
	client.CheckRedirect = func(*http.Request, []*http.Request) error {
		return http.ErrUseLastResponse
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()

	result := probeDownloadSourceLatency(ctx, client, downloadSourceProbeTarget{
		source: DownloadSourceBero,
		rawURL: server.URL + "/healthz",
		host:   "origin-download.syngnat.top",
		port:   8443,
	})
	if !result.Reachable || result.LatencyMs < 0 || result.LatencyMs >= 100 || result.Error != "" {
		t.Fatalf("expected TLS handshake latency below the 150ms response delay, got %#v", result)
	}
}

func TestProbeDownloadSourceLatencyRealHTTPServer(t *testing.T) {
	okServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodHead {
			t.Errorf("unexpected method %s, want HEAD", r.Method)
		}
		// The reported latency must not include this delay: only the TCP round trip counts.
		time.Sleep(150 * time.Millisecond)
		w.WriteHeader(http.StatusOK)
	}))
	defer okServer.Close()

	var followedRedirect atomic.Bool
	redirectDest := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		followedRedirect.Store(true)
		w.WriteHeader(http.StatusOK)
	}))
	defer redirectDest.Close()

	redirectServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, redirectDest.URL+"/asset.json", http.StatusFound)
	}))
	defer redirectServer.Close()

	errorServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusServiceUnavailable)
	}))
	defer errorServer.Close()

	closedServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {}))
	closedURL := closedServer.URL
	closedServer.Close()

	client := &http.Client{
		Timeout: 2 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()

	okResult := probeDownloadSourceLatency(ctx, client, downloadSourceProbeTarget{
		source: DownloadSourceBero,
		rawURL: okServer.URL + "/healthz",
		host:   "origin-download.syngnat.top",
		port:   8443,
	})
	if !okResult.Reachable || okResult.LatencyMs < 0 || okResult.LatencyMs >= 100 || okResult.Error != "" {
		t.Fatalf("expected reachable 200 server with TCP-only latency below the 150ms response delay, got %#v", okResult)
	}

	redirectResult := probeDownloadSourceLatency(ctx, client, downloadSourceProbeTarget{
		source: DownloadSourceGitHub,
		rawURL: redirectServer.URL + "/latest.json",
		host:   "github.com",
		port:   443,
	})
	if !redirectResult.Reachable || redirectResult.LatencyMs < 1 || redirectResult.Error != "" {
		t.Fatalf("expected reachable 302 server, got %#v", redirectResult)
	}
	if !followedRedirect.Load() {
		t.Fatal("probe must follow the redirect: the download waits on the asset host, not the shortener")
	}

	errResult := probeDownloadSourceLatency(ctx, client, downloadSourceProbeTarget{
		source: DownloadSourceBero,
		rawURL: errorServer.URL + "/healthz",
		host:   "origin-download.syngnat.top",
		port:   8443,
	})
	if errResult.Reachable || errResult.LatencyMs != -1 || errResult.Error == "" {
		t.Fatalf("expected 503 server to be unreachable, got %#v", errResult)
	}

	closedResult := probeDownloadSourceLatency(ctx, client, downloadSourceProbeTarget{
		source: DownloadSourceBero,
		rawURL: closedURL + "/healthz",
		host:   "origin-download.syngnat.top",
		port:   8443,
	})
	if closedResult.Reachable || closedResult.LatencyMs != -1 || closedResult.Error == "" {
		t.Fatalf("expected closed server to be unreachable, got %#v", closedResult)
	}
}

func TestProbeDownloadSourceLatenciesAutoSelectsLowestAndRespectsManualPin(t *testing.T) {
	tests := []struct {
		name             string
		manualSave       DownloadSource
		latencies        map[DownloadSource]int64
		wantFastest      string
		wantActive       string
		wantAutoSwitched bool
		wantManual       bool
	}{
		{
			name:             "auto switches to fastest reachable source",
			latencies:        map[DownloadSource]int64{DownloadSourceAliyun: 680, DownloadSourceBero: 620, DownloadSourceGitHub: 410},
			wantFastest:      "github",
			wantActive:       "github",
			wantAutoSwitched: true,
			wantManual:       false,
		},
		{
			name:             "tie keeps canonical priority",
			latencies:        map[DownloadSource]int64{DownloadSourceAliyun: 250, DownloadSourceBero: 250, DownloadSourceGitHub: 250},
			wantFastest:      "aliyun",
			wantActive:       "aliyun",
			wantAutoSwitched: false,
			wantManual:       false,
		},
		{
			name:             "manual choice is preserved even when another source is faster",
			manualSave:       DownloadSourceBero,
			latencies:        map[DownloadSource]int64{DownloadSourceAliyun: 40, DownloadSourceBero: 920, DownloadSourceGitHub: 180},
			wantFastest:      "aliyun",
			wantActive:       "bero",
			wantAutoSwitched: false,
			wantManual:       true,
		},
		{
			name:             "all unreachable keeps current default source",
			latencies:        map[DownloadSource]int64{DownloadSourceAliyun: -1, DownloadSourceBero: -1, DownloadSourceGitHub: -1},
			wantFastest:      "",
			wantActive:       "aliyun",
			wantAutoSwitched: false,
			wantManual:       false,
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			app := NewApp()
			app.configDir = t.TempDir()
			if test.manualSave != "" {
				if _, err := app.SaveDownloadSourceConfig(string(test.manualSave)); err != nil {
					t.Fatalf("save manual download source: %v", err)
				}
			}

			app.downloadSourceState.probeFunc = func(_ context.Context, _ *http.Client, target downloadSourceProbeTarget) DownloadSourceLatency {
				ms, ok := test.latencies[target.source]
				if !ok || ms < 0 {
					return DownloadSourceLatency{
						Source:    string(target.source),
						Host:      target.host,
						Port:      target.port,
						LatencyMs: -1,
						Reachable: false,
						Error:     "timeout",
					}
				}
				return DownloadSourceLatency{
					Source:    string(target.source),
					Host:      target.host,
					Port:      target.port,
					LatencyMs: ms,
					Reachable: true,
				}
			}

			report := app.ProbeDownloadSourceLatencies(false)
			if report.FastestSource != test.wantFastest {
				t.Fatalf("FastestSource = %q, want %q", report.FastestSource, test.wantFastest)
			}
			if report.ActiveSource != test.wantActive {
				t.Fatalf("ActiveSource = %q, want %q", report.ActiveSource, test.wantActive)
			}
			if report.AutoSwitched != test.wantAutoSwitched {
				t.Fatalf("AutoSwitched = %v, want %v", report.AutoSwitched, test.wantAutoSwitched)
			}
			if report.Manual != test.wantManual {
				t.Fatalf("Manual = %v, want %v", report.Manual, test.wantManual)
			}
			if got := app.GetDownloadSourceConfig(); got.Source != test.wantActive || got.Manual != test.wantManual {
				t.Fatalf("GetDownloadSourceConfig = %#v, want source=%q manual=%v", got, test.wantActive, test.wantManual)
			}
		})
	}
}

func TestProbeDownloadSourceLatenciesCachesUnlessForced(t *testing.T) {
	app := NewApp()
	app.configDir = t.TempDir()

	var calls atomic.Int32
	app.downloadSourceState.probeFunc = func(_ context.Context, _ *http.Client, target downloadSourceProbeTarget) DownloadSourceLatency {
		calls.Add(1)
		return DownloadSourceLatency{
			Source:    string(target.source),
			Host:      target.host,
			Port:      target.port,
			LatencyMs: 250,
			Reachable: true,
		}
	}

	_ = app.ProbeDownloadSourceLatencies(false)
	if got := calls.Load(); got != 3 {
		t.Fatalf("initial probe calls = %d, want 3", got)
	}

	_ = app.ProbeDownloadSourceLatencies(false)
	if got := calls.Load(); got != 3 {
		t.Fatalf("cached probe triggered new calls: %d, want 3", got)
	}

	_ = app.ProbeDownloadSourceLatencies(true)
	if got := calls.Load(); got != 6 {
		t.Fatalf("forced probe calls = %d, want 6", got)
	}

	app.invalidateDownloadSourceLatencyCache()
	_ = app.ProbeDownloadSourceLatencies(false)
	if got := calls.Load(); got != 9 {
		t.Fatalf("post-invalidation probe calls = %d, want 9", got)
	}
}

func TestProbeDownloadSourceLatenciesPausesAutoSwitchDuringActiveDownload(t *testing.T) {
	newStubApp := func(t *testing.T) *App {
		t.Helper()
		app := NewApp()
		app.configDir = t.TempDir()
		app.downloadSourceState.probeFunc = func(_ context.Context, _ *http.Client, target downloadSourceProbeTarget) DownloadSourceLatency {
			latencies := map[DownloadSource]int64{
				DownloadSourceAliyun: 850,
				DownloadSourceBero:   900,
				DownloadSourceGitHub: 180,
			}
			return DownloadSourceLatency{
				Source:    string(target.source),
				Host:      target.host,
				Port:      target.port,
				LatencyMs: latencies[target.source],
				Reachable: true,
			}
		}
		return app
	}

	assertPausedThenResumed := func(t *testing.T, name string, startActive func(*App), finishActive func(*App)) {
		t.Helper()
		t.Run(name, func(t *testing.T) {
			app := newStubApp(t)
			startActive(app)

			paused := app.ProbeDownloadSourceLatencies(false)
			if paused.FastestSource != "github" {
				t.Fatalf("paused FastestSource = %q, want github", paused.FastestSource)
			}
			if paused.ActiveSource != "aliyun" || paused.AutoSwitched {
				t.Fatalf("auto-switch should pause while download is active, got active=%q autoSwitched=%v", paused.ActiveSource, paused.AutoSwitched)
			}

			finishActive(app)

			resumed := app.ProbeDownloadSourceLatencies(false)
			if resumed.FastestSource != "github" {
				t.Fatalf("resumed FastestSource = %q, want github", resumed.FastestSource)
			}
			if resumed.ActiveSource != "github" || !resumed.AutoSwitched {
				t.Fatalf("auto-switch should resume after download finishes, got active=%q autoSwitched=%v", resumed.ActiveSource, resumed.AutoSwitched)
			}
		})
	}

	assertPausedThenResumed(
		t,
		"update downloading",
		func(app *App) {
			app.updateMu.Lock()
			app.updateState.downloading = true
			app.updateMu.Unlock()
		},
		func(app *App) {
			app.updateMu.Lock()
			app.updateState.downloading = false
			app.updateMu.Unlock()
		},
	)

	assertPausedThenResumed(
		t,
		"async driver task running",
		func(app *App) {
			app.driverDownloadTaskMu.Lock()
			app.driverDownloadTasks["task-1"] = DriverDownloadTaskStatus{
				TaskID:     "task-1",
				DriverType: "oracle",
				Running:    true,
				Status:     "downloading",
			}
			app.driverDownloadActiveTaskIDByType = map[string]string{"oracle": "task-1"}
			app.driverDownloadTaskMu.Unlock()
		},
		func(app *App) {
			app.driverDownloadTaskMu.Lock()
			task := app.driverDownloadTasks["task-1"]
			task.Running = false
			task.Status = "done"
			app.driverDownloadTasks["task-1"] = task
			delete(app.driverDownloadActiveTaskIDByType, "oracle")
			app.driverDownloadTaskMu.Unlock()
		},
	)

	var release func()
	assertPausedThenResumed(
		t,
		"tracked sync driver download",
		func(app *App) {
			release = app.trackActiveDownload()
		},
		func(_ *App) {
			release()
		},
	)
}
