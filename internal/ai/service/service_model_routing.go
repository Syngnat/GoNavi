package aiservice

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"GoNavi-Wails/internal/ai"
	"GoNavi-Wails/internal/ai/routing"
	"GoNavi-Wails/internal/ai/runharness"
)

const modelRoutingFileName = "model_routing.json"

var modelRoutingFileMu sync.RWMutex

func (s *Service) modelRoutingFilePath() string {
	dir := strings.TrimSpace(s.getConfigDir())
	if dir == "" {
		dir = resolveConfigDir()
	}
	return filepath.Join(dir, modelRoutingFileName)
}

// AIGetModelRoutingSettings loads the persisted tiered model routing settings.
func (s *Service) AIGetModelRoutingSettings() routing.ModelRoutingSettings {
	if s == nil {
		return routing.ModelRoutingSettings{}
	}
	modelRoutingFileMu.RLock()
	data, err := os.ReadFile(s.modelRoutingFilePath())
	modelRoutingFileMu.RUnlock()
	if err != nil {
		return routing.ModelRoutingSettings{}
	}
	var loaded routing.ModelRoutingSettings
	if json.Unmarshal(data, &loaded) != nil {
		return routing.ModelRoutingSettings{}
	}
	return routing.NormalizeSettings(loaded)
}

// AISaveModelRoutingSettings validates and atomically persists tiered model routing settings.
func (s *Service) AISaveModelRoutingSettings(settings routing.ModelRoutingSettings) (routing.ModelRoutingSettings, error) {
	if s == nil {
		return routing.ModelRoutingSettings{}, errors.New("AI Service is nil")
	}
	norm := routing.NormalizeSettings(settings)
	encoded, err := json.MarshalIndent(norm, "", "  ")
	if err != nil {
		return routing.ModelRoutingSettings{}, err
	}
	path := s.modelRoutingFilePath()
	modelRoutingFileMu.Lock()
	defer modelRoutingFileMu.Unlock()

	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return routing.ModelRoutingSettings{}, err
	}
	tmpPath := path + ".tmp"
	if err := os.WriteFile(tmpPath, encoded, 0o600); err != nil {
		return routing.ModelRoutingSettings{}, err
	}
	if err := os.Rename(tmpPath, path); err != nil {
		_ = os.Remove(tmpPath)
		return routing.ModelRoutingSettings{}, err
	}
	return norm, nil
}

func (s *Service) maybeRouteAgentProvider(
	request *runharness.AgentInputRequest,
	fallback ai.ProviderConfig,
) ai.ProviderConfig {
	if s == nil || request == nil {
		return fallback
	}
	routingCfg := s.AIGetModelRoutingSettings()
	if !routingCfg.Enabled {
		return fallback
	}
	isOneShot := request.TaskKind.Normalize() == runharness.AgentTaskKindQueryEditorGeneration &&
		request.AllowTools != nil && !*request.AllowTools
	reqProvider := strings.TrimSpace(request.Provider)
	if !isOneShot && reqProvider != "" && !strings.EqualFold(reqProvider, strings.TrimSpace(fallback.ID)) {
		// Respect explicit per-turn provider overrides that differ from the active default provider.
		return fallback
	}

	connID, envType := s.latestWorkspaceConnectionIdentity()
	requireLocalLoopback := false
	if connID != "" {
		fence := s.AIResolveConnectionFence(connID, envType)
		requireLocalLoopback = fence.Mode == ai.FenceModeLocalOnly
	}

	s.mu.RLock()
	allProviders := make([]ai.ProviderConfig, len(s.providers))
	for i, p := range s.providers {
		allProviders[i] = cloneAgentProviderConfig(p)
	}
	s.mu.RUnlock()

	chosen, decision := routing.SelectProvider(
		routingCfg,
		allProviders,
		fallback,
		isOneShot,
		request.Content,
		requireLocalLoopback,
	)
	if !decision.Applied {
		return fallback
	}
	request.Provider = chosen.ID
	request.Model = strings.TrimSpace(chosen.Model)
	return chosen
}
