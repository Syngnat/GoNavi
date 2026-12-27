package aiservice

import (
	"encoding/json"
	"errors"
	"strings"
	"time"

	"GoNavi-Wails/internal/ai"
	"GoNavi-Wails/internal/ai/notebook"
	"GoNavi-Wails/internal/ai/runharness"
)

// AIBuildSessionNotebook distills an Agent conversation session into a
// PII-scrubbed, reproducible Data Notebook with executable SQL cells.
func (s *Service) AIBuildSessionNotebook(sessionID string, title string) (notebook.SessionNotebook, error) {
	if s == nil {
		return notebook.SessionNotebook{}, errors.New("AI Service is nil")
	}
	trimmedID := strings.TrimSpace(sessionID)
	if trimmedID == "" {
		return notebook.SessionNotebook{}, errors.New("session ID is required")
	}
	projection, err := s.AIReadAgentSession(runharness.SessionReadRequest{
		SessionID: trimmedID,
		Limit:     500,
	})
	if err != nil {
		return notebook.SessionNotebook{}, err
	}
	connID, envType := s.latestWorkspaceConnectionIdentity()
	if err := s.enforceNotebookPrivacyFences(connID, envType, projection.Messages); err != nil {
		return notebook.SessionNotebook{}, err
	}
	resolvedTitle := strings.TrimSpace(title)
	if resolvedTitle == "" {
		resolvedTitle = strings.TrimSpace(projection.Title)
	}
	pinned := s.pinnedItemsForSession(trimmedID)

	return notebook.BuildSessionNotebook(notebook.BuildInput{
		SessionID:    trimmedID,
		Title:        resolvedTitle,
		ConnectionID: connID,
		PinnedRules:  pinned,
		Messages:     projection.Messages,
		ScrubPII:     true,
		GeneratedAt:  time.Now(),
	}), nil
}

func (s *Service) enforceNotebookPrivacyFences(
	workspaceConnID string,
	workspaceEnv string,
	messages []runharness.Message,
) error {
	checked := make(map[string]struct{}, 4)
	checkOne := func(cid, env string) error {
		trimmed := strings.TrimSpace(cid)
		if trimmed == "" {
			return nil
		}
		if _, seen := checked[trimmed]; seen {
			return nil
		}
		checked[trimmed] = struct{}{}
		if env == "" {
			storedEnv, _ := s.lookupSavedConnectionEnvAndDialect(s.agentLifecycleContext(), trimmed)
			env = storedEnv
		}
		if s.AIResolveConnectionFence(trimmed, env).Mode == ai.FenceModeDisabled {
			return errors.New(s.serviceText("ai_service.privacy_fence.error.disabled", nil))
		}
		return nil
	}
	if err := checkOne(workspaceConnID, workspaceEnv); err != nil {
		return err
	}
	extractConnID := func(raw []byte) string {
		if len(raw) == 0 {
			return ""
		}
		var args struct {
			ConnectionID string `json:"connectionId"`
		}
		if json.Unmarshal(raw, &args) == nil {
			return strings.TrimSpace(args.ConnectionID)
		}
		return ""
	}
	for _, msg := range messages {
		if len(msg.ToolCalls) == 0 {
			continue
		}
		var calls []struct {
			Function struct {
				Arguments string `json:"arguments"`
			} `json:"function"`
			Arguments json.RawMessage `json:"arguments"`
		}
		if json.Unmarshal(msg.ToolCalls, &calls) != nil {
			continue
		}
		for _, tc := range calls {
			if cid := extractConnID(tc.Arguments); cid != "" {
				if err := checkOne(cid, ""); err != nil {
					return err
				}
			}
			if cid := extractConnID([]byte(tc.Function.Arguments)); cid != "" {
				if err := checkOne(cid, ""); err != nil {
					return err
				}
			}
		}
	}
	return nil
}
