package aiservice

import (
	"context"
	"errors"
	"strings"

	"GoNavi-Wails/internal/ai"
	"GoNavi-Wails/internal/ai/runharness"
)

// AIGetFenceSettings returns persisted connection-level AI privacy fence settings.
func (s *Service) AIGetFenceSettings() ai.AIFenceSettings {
	if s == nil {
		return ai.AIFenceSettings{}
	}
	s.mu.RLock()
	defer s.mu.RUnlock()
	return ai.NormalizeAIFenceSettings(s.fenceSettings)
}

// AISaveFenceSettings validates and persists connection-level AI privacy fence rules.
func (s *Service) AISaveFenceSettings(settings ai.AIFenceSettings) error {
	if s == nil {
		return errors.New("AI Service is nil")
	}
	s.mu.Lock()
	defer s.mu.Unlock()

	previous := s.fenceSettings
	s.fenceSettings = ai.NormalizeAIFenceSettings(settings)
	if err := s.saveConfig(); err != nil {
		s.fenceSettings = previous
		return err
	}
	return nil
}

// AIResolveConnectionFence evaluates the effective AI privacy posture for a
// connection ID and environment type (e.g. "production" / "dev").
func (s *Service) AIResolveConnectionFence(connectionID string, environmentType string) ai.EffectiveConnectionFence {
	settings := s.AIGetFenceSettings()
	return ai.ResolveEffectiveConnectionFence(settings, connectionID, environmentType)
}

// AIResetPIIPseudonymVault clears the in-memory PII pseudonym vault and rotates its HMAC key.
func (s *Service) AIResetPIIPseudonymVault() {
	ai.DefaultPIIPseudonymVault().Reset()
}

// AIGetPIIPseudonymStats returns non-sensitive aggregate counts of masked PII values by category.
func (s *Service) AIGetPIIPseudonymStats() map[string]int {
	return ai.DefaultPIIPseudonymVault().Stats()
}

func (s *Service) isProviderLocalLoopback(providerID string) bool {
	if s == nil {
		return false
	}
	providerCfg, _, found := s.selectAgentProvider(providerID)
	return found && ai.IsLocalLoopbackProvider(providerCfg)
}

type internalToolLocalityOverrideKey struct{}

func withInternalToolLocalityOverride(ctx context.Context, isLocal bool) context.Context {
	if ctx == nil {
		ctx = context.Background()
	}
	return context.WithValue(ctx, internalToolLocalityOverrideKey{}, isLocal)
}

func internalToolLocalityOverrideFromContext(ctx context.Context) (bool, bool) {
	if ctx == nil {
		return false, false
	}
	val, ok := ctx.Value(internalToolLocalityOverrideKey{}).(bool)
	return val, ok
}

// IsAgentRunLocalLoopback reports whether the provider frozen on runID (or the
// current active provider when runID is empty) points to a local loopback endpoint.
func (s *Service) IsAgentRunLocalLoopback(ctx context.Context, runID string) bool {
	if s == nil {
		return false
	}
	if override, ok := internalToolLocalityOverrideFromContext(ctx); ok {
		return override
	}
	trimmedRunID := strings.TrimSpace(runID)
	if trimmedRunID != "" {
		if readRes, err := s.AIReadAgentRun(runharness.RunReadRequest{RunID: trimmedRunID, Limit: 1}); err == nil {
			if prov := strings.TrimSpace(readRes.Run.Provider); prov != "" {
				return s.isProviderLocalLoopback(prov)
			}
		}
	}
	return s.isProviderLocalLoopback("")
}

// enforceSubmitInputPrivacyFence verifies that the active workspace connection's
// AI privacy fence permits submitting an agent turn with the selected provider.
func (s *Service) enforceSubmitInputPrivacyFence(request runharness.AgentInputRequest) error {
	if s == nil {
		return nil
	}
	connID, envType := s.latestWorkspaceConnectionIdentity()
	return s.checkProviderAgainstConnectionFence(connID, envType, request.Provider)
}

func (s *Service) enforceControlRunPrivacyFence(request runharness.RunControlRequest) error {
	if s == nil {
		return nil
	}
	action := strings.ToLower(strings.TrimSpace(string(request.Action)))
	if action == "cancel" {
		return nil
	}
	connID, envType := s.latestWorkspaceConnectionIdentity()
	if connID == "" {
		return nil
	}
	providerID := ""
	if trimmedRunID := strings.TrimSpace(request.RunID); trimmedRunID != "" {
		if readRes, err := s.AIReadAgentRun(runharness.RunReadRequest{RunID: trimmedRunID, Limit: 1}); err == nil {
			providerID = strings.TrimSpace(readRes.Run.Provider)
		}
	}
	return s.checkProviderAgainstConnectionFence(connID, envType, providerID)
}

func (s *Service) checkProviderAgainstConnectionFence(connID string, envType string, providerID string) error {
	if strings.TrimSpace(connID) == "" {
		return nil
	}
	fence := s.AIResolveConnectionFence(connID, envType)
	switch fence.Mode {
	case ai.FenceModeDisabled:
		return errors.New(s.serviceText("ai_service.privacy_fence.error.disabled", nil))
	case ai.FenceModeLocalOnly:
		if !s.isProviderLocalLoopback(providerID) {
			return errors.New(s.serviceText("ai_service.privacy_fence.error.local_only", nil))
		}
	}
	return nil
}

func (s *Service) latestWorkspaceConnectionIdentity() (connectionID string, environmentType string) {
	s.agentMu.RLock()
	snapshot := s.agentLatestWorkspaceSnapshot
	s.agentMu.RUnlock()
	if snapshot == nil {
		return "", ""
	}
	if snapshot.ActiveContext != nil {
		connID, _ := snapshot.ActiveContext["connectionId"].(string)
		envType, _ := snapshot.ActiveContext["environmentType"].(string)
		if trimmed := strings.TrimSpace(connID); trimmed != "" {
			return trimmed, strings.TrimSpace(envType)
		}
	}
	if snapshot.ActiveTabID != "" {
		for _, tab := range snapshot.Tabs {
			if tab.ID == snapshot.ActiveTabID && strings.TrimSpace(tab.ConnectionID) != "" {
				return strings.TrimSpace(tab.ConnectionID), ""
			}
		}
	}
	if snapshot.CLIContext != nil && strings.TrimSpace(snapshot.CLIContext.ConnectionID) != "" {
		return strings.TrimSpace(snapshot.CLIContext.ConnectionID), ""
	}
	return "", ""
}
