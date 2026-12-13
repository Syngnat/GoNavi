package app

import (
	"encoding/json"
	"errors"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

const (
	downloadSourceConfigFileName = "download_source.json"

	DownloadSourceAliyun DownloadSource = "aliyun"
	DownloadSourceBero   DownloadSource = "bero"
	DownloadSourceGitHub DownloadSource = "github"
)

// DownloadSource is the user's preferred origin for immutable downloads.
// Other configured sources remain available as failure fallbacks.
type DownloadSource string

type DownloadSourceConfig struct {
	Source string `json:"source"`
	Manual bool   `json:"manual,omitempty"`
}

type downloadSourceState struct {
	mu               sync.RWMutex
	source           DownloadSource
	manual           bool
	loaded           bool
	activeDownloads  atomic.Int32
	latencyMu        sync.Mutex
	latencyCache     *DownloadSourceLatencyReport
	latencyCheckedAt time.Time
	probeFunc        downloadSourceProbeFunc
}

func newDownloadSourceState() downloadSourceState {
	return downloadSourceState{source: DownloadSourceAliyun}
}

func normalizeDownloadSource(value string) DownloadSource {
	switch DownloadSource(strings.ToLower(strings.TrimSpace(value))) {
	case DownloadSourceBero:
		return DownloadSourceBero
	case DownloadSourceGitHub:
		return DownloadSourceGitHub
	default:
		return DownloadSourceAliyun
	}
}

func downloadSourceConfigPath(configDir string) string {
	return filepath.Join(configDir, downloadSourceConfigFileName)
}

func (a *App) preferredDownloadSource() DownloadSource {
	if a == nil {
		return DownloadSourceAliyun
	}
	a.ensureDownloadSourceLoaded()
	a.downloadSourceState.mu.RLock()
	source := normalizeDownloadSource(string(a.downloadSourceState.source))
	a.downloadSourceState.mu.RUnlock()
	return source
}

func (a *App) ensureDownloadSourceLoaded() {
	if a == nil {
		return
	}
	a.downloadSourceState.mu.RLock()
	loaded := a.downloadSourceState.loaded
	a.downloadSourceState.mu.RUnlock()
	if loaded {
		return
	}
	a.loadPersistedDownloadSource()
}

func (a *App) loadPersistedDownloadSource() {
	if a == nil {
		return
	}
	a.downloadSourceState.mu.Lock()
	defer a.downloadSourceState.mu.Unlock()
	if a.downloadSourceState.loaded {
		return
	}

	configDir := strings.TrimSpace(a.configDir)
	if configDir == "" {
		configDir = resolveAppConfigDir()
		a.configDir = configDir
	}

	source := DownloadSourceAliyun
	manual := false
	data, err := os.ReadFile(downloadSourceConfigPath(configDir))
	if err == nil {
		var config DownloadSourceConfig
		if unmarshalErr := json.Unmarshal(data, &config); unmarshalErr == nil {
			source = normalizeDownloadSource(config.Source)
			manual = config.Manual
		}
	} else if !os.IsNotExist(err) {
		// A malformed or inaccessible preference must never block downloads.
		err = nil
	}

	a.downloadSourceState.source = source
	a.downloadSourceState.manual = manual
	a.downloadSourceState.loaded = true
}

// GetDownloadSourceConfig returns the persisted preferred download origin.
func (a *App) GetDownloadSourceConfig() DownloadSourceConfig {
	if a == nil {
		return DownloadSourceConfig{Source: string(DownloadSourceAliyun)}
	}
	a.ensureDownloadSourceLoaded()
	a.downloadSourceState.mu.RLock()
	source := normalizeDownloadSource(string(a.downloadSourceState.source))
	manual := a.downloadSourceState.manual
	a.downloadSourceState.mu.RUnlock()
	return DownloadSourceConfig{Source: string(source), Manual: manual}
}

// SaveDownloadSourceConfig persists the preferred origin. Fallback order is
// derived at request time, so changing this setting applies to new downloads
// without restarting the application.
func (a *App) SaveDownloadSourceConfig(source string) (DownloadSourceConfig, error) {
	if a == nil {
		return DownloadSourceConfig{}, errors.New("application is unavailable")
	}
	preferred := normalizeDownloadSource(source)
	a.downloadSourceState.mu.Lock()
	defer a.downloadSourceState.mu.Unlock()

	configDir := strings.TrimSpace(a.configDir)
	if configDir == "" {
		configDir = resolveAppConfigDir()
		a.configDir = configDir
	}
	if err := os.MkdirAll(configDir, 0o755); err != nil {
		return DownloadSourceConfig{}, err
	}
	saved := DownloadSourceConfig{Source: string(preferred), Manual: true}
	payload, err := json.MarshalIndent(saved, "", "  ")
	if err != nil {
		return DownloadSourceConfig{}, err
	}
	if err := os.WriteFile(downloadSourceConfigPath(configDir), payload, 0o644); err != nil {
		return DownloadSourceConfig{}, err
	}
	a.downloadSourceState.source = preferred
	a.downloadSourceState.manual = true
	a.downloadSourceState.loaded = true
	return saved, nil
}

func (a *App) trackActiveDownload() func() {
	if a == nil {
		return func() {}
	}
	a.downloadSourceState.activeDownloads.Add(1)
	var once sync.Once
	return func() {
		once.Do(func() {
			a.downloadSourceState.activeDownloads.Add(-1)
		})
	}
}

func (a *App) hasActiveDownload() bool {
	if a == nil {
		return false
	}
	if a.downloadSourceState.activeDownloads.Load() > 0 {
		return true
	}

	a.updateMu.Lock()
	updateDownloading := a.updateState.downloading
	a.updateMu.Unlock()
	if updateDownloading {
		return true
	}

	a.driverDownloadTaskMu.RLock()
	driverDownloading := false
	for _, taskID := range a.driverDownloadActiveTaskIDByType {
		if task, ok := a.driverDownloadTasks[strings.TrimSpace(taskID)]; ok && task.Running {
			driverDownloading = true
			break
		}
	}
	a.driverDownloadTaskMu.RUnlock()
	return driverDownloading
}

func (a *App) applyAutoSelectedDownloadSource(fastest DownloadSource) (DownloadSource, bool, bool) {
	if a == nil {
		if fastest != "" {
			return fastest, false, false
		}
		return DownloadSourceAliyun, false, false
	}
	a.ensureDownloadSourceLoaded()
	downloadInFlight := a.hasActiveDownload()
	a.downloadSourceState.mu.Lock()
	defer a.downloadSourceState.mu.Unlock()

	current := normalizeDownloadSource(string(a.downloadSourceState.source))
	if a.downloadSourceState.manual {
		return current, false, true
	}
	if downloadInFlight {
		return current, false, false
	}
	if fastest == "" {
		return current, false, false
	}
	if fastest == current {
		return current, false, false
	}
	a.downloadSourceState.source = fastest
	return fastest, true, false
}

func downloadSourceForURL(rawURL string) DownloadSource {
	parsed, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil {
		return ""
	}
	host := strings.ToLower(parsed.Hostname())
	if host == "" {
		return ""
	}
	switch {
	case host == "47.112.134.33", host == "download-dispatch.syngnat.top":
		return DownloadSourceAliyun
	case host == "origin-download.syngnat.top":
		return DownloadSourceBero
	case host == "github.com", strings.HasSuffix(host, ".github.com"),
		strings.HasSuffix(host, ".githubusercontent.com"), host == "githubusercontent.com":
		return DownloadSourceGitHub
	default:
		return ""
	}
}

// reorderDownloadCandidates places the selected origin first, then keeps the
// canonical fallback order Aliyun -> Bero -> GitHub. Unknown explicit URLs stay
// after recognized mirrors in their original order.
func reorderDownloadCandidates(candidates []string, preferred DownloadSource) []string {
	preferred = normalizeDownloadSource(string(preferred))
	order := []DownloadSource{preferred}
	for _, source := range []DownloadSource{DownloadSourceAliyun, DownloadSourceBero, DownloadSourceGitHub} {
		if source != preferred {
			order = append(order, source)
		}
	}
	rank := make(map[DownloadSource]int, len(order))
	for index, source := range order {
		rank[source] = index
	}
	type candidateWithIndex struct {
		value string
		index int
		rank  int
	}
	items := make([]candidateWithIndex, 0, len(candidates))
	for index, candidate := range candidates {
		source := downloadSourceForURL(candidate)
		itemRank, ok := rank[source]
		if !ok {
			itemRank = len(order)
		}
		items = append(items, candidateWithIndex{value: candidate, index: index, rank: itemRank})
	}
	sort.SliceStable(items, func(left, right int) bool {
		if items[left].rank != items[right].rank {
			return items[left].rank < items[right].rank
		}
		return items[left].index < items[right].index
	})
	result := make([]string, 0, len(items))
	for _, item := range items {
		result = append(result, item.value)
	}
	return result
}
