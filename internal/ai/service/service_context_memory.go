package aiservice

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"GoNavi-Wails/internal/ai/runharness"
)

const (
	sessionContextMemoryFileName = "session_context_memory.json"
	defaultSessionMemoryKey      = "__default__"
	maxPinnedContextItems        = 20
	maxPinnedContextItemRunes    = 280
)

// SessionContextMemoryView exposes manual compaction checkpoints and pinned
// rules for one agent conversation session (or the default draft session).
type SessionContextMemoryView struct {
	SessionID                string   `json:"sessionId"`
	PinnedItems              []string `json:"pinnedItems"`
	CompactedThroughSequence int64    `json:"compactedThroughSequence"`
	CompactedMessageCount    int      `json:"compactedMessageCount"`
	LastDigestPreview        string   `json:"lastDigestPreview,omitempty"`
	UpdatedAt                string   `json:"updatedAt,omitempty"`
}

type sessionContextMemoryFile struct {
	Sessions map[string]SessionContextMemoryView `json:"sessions"`
}

func normalizeSessionMemoryKey(sessionID string) string {
	trimmed := strings.TrimSpace(sessionID)
	if trimmed == "" {
		return defaultSessionMemoryKey
	}
	return trimmed
}

func normalizePinnedContextItems(items []string) []string {
	if len(items) == 0 {
		return []string{}
	}
	seen := make(map[string]struct{}, len(items))
	out := make([]string, 0, len(items))
	for _, raw := range items {
		collapsed := strings.Join(strings.Fields(strings.TrimSpace(raw)), " ")
		if collapsed == "" {
			continue
		}
		runes := []rune(collapsed)
		if len(runes) > maxPinnedContextItemRunes {
			collapsed = string(runes[:maxPinnedContextItemRunes])
		}
		key := strings.ToLower(collapsed)
		if _, exists := seen[key]; exists {
			continue
		}
		seen[key] = struct{}{}
		out = append(out, collapsed)
		if len(out) >= maxPinnedContextItems {
			break
		}
	}
	return out
}

// AIGetSessionContextMemory returns pinned rules and compaction state for sessionID.
func (s *Service) AIGetSessionContextMemory(sessionID string) (SessionContextMemoryView, error) {
	if s == nil {
		return SessionContextMemoryView{}, errors.New("AI Service is nil")
	}
	key := normalizeSessionMemoryKey(sessionID)
	s.sessionMemoryMu.RLock()
	defer s.sessionMemoryMu.RUnlock()

	store, err := s.loadSessionContextMemoryFileLocked()
	if err != nil {
		return SessionContextMemoryView{}, err
	}
	view, ok := store.Sessions[key]
	if !ok {
		return SessionContextMemoryView{
			SessionID:   strings.TrimSpace(sessionID),
			PinnedItems: []string{},
		}, nil
	}
	view.SessionID = strings.TrimSpace(sessionID)
	view.PinnedItems = normalizePinnedContextItems(view.PinnedItems)
	return view, nil
}

// AISaveSessionPinnedContext replaces the pinned rules for sessionID (or draft default).
func (s *Service) AISaveSessionPinnedContext(sessionID string, pinnedItems []string) (SessionContextMemoryView, error) {
	if s == nil {
		return SessionContextMemoryView{}, errors.New("AI Service is nil")
	}
	key := normalizeSessionMemoryKey(sessionID)
	normalized := normalizePinnedContextItems(pinnedItems)

	s.sessionMemoryMu.Lock()
	defer s.sessionMemoryMu.Unlock()

	store, err := s.loadSessionContextMemoryFileLocked()
	if err != nil {
		return SessionContextMemoryView{}, err
	}
	view := store.Sessions[key]
	view.SessionID = strings.TrimSpace(sessionID)
	view.PinnedItems = normalized
	view.UpdatedAt = time.Now().UTC().Format(time.RFC3339)
	store.Sessions[key] = view
	if err := s.saveSessionContextMemoryFileLocked(store); err != nil {
		return SessionContextMemoryView{}, err
	}
	return view, nil
}

// AICompactAgentSession folds earlier transcript turns of sessionID into a
// structured working-memory checkpoint without mutating the encrypted ledger.
func (s *Service) AICompactAgentSession(sessionID string) (SessionContextMemoryView, error) {
	if s == nil {
		return SessionContextMemoryView{}, errors.New("AI Service is nil")
	}
	trimmedID := strings.TrimSpace(sessionID)
	if trimmedID == "" {
		return s.AIGetSessionContextMemory("")
	}
	projection, err := s.AIReadAgentSession(runharness.SessionReadRequest{
		SessionID: trimmedID,
		Limit:     500,
	})
	if err != nil {
		if errors.Is(err, runharness.ErrNotFound) {
			return s.AIGetSessionContextMemory(trimmedID)
		}
		return SessionContextMemoryView{}, err
	}
	var maxSeq int64
	for _, msg := range projection.Messages {
		if msg.Sequence > maxSeq {
			maxSeq = msg.Sequence
		}
	}
	digest := ""
	if len(projection.Messages) > 0 {
		digest = runharness.BuildStructuredSessionDigest(projection.Messages)
	}

	s.sessionMemoryMu.Lock()
	defer s.sessionMemoryMu.Unlock()

	store, err := s.loadSessionContextMemoryFileLocked()
	if err != nil {
		return SessionContextMemoryView{}, err
	}
	view := store.Sessions[trimmedID]
	view.SessionID = trimmedID
	view.PinnedItems = normalizePinnedContextItems(view.PinnedItems)
	if maxSeq > view.CompactedThroughSequence {
		view.CompactedThroughSequence = maxSeq
	}
	view.CompactedMessageCount = len(projection.Messages)
	if digest != "" {
		view.LastDigestPreview = digest
	}
	view.UpdatedAt = time.Now().UTC().Format(time.RFC3339)
	store.Sessions[trimmedID] = view
	if err := s.saveSessionContextMemoryFileLocked(store); err != nil {
		return SessionContextMemoryView{}, err
	}
	return view, nil
}

func (s *Service) resolveHarnessSessionMemory(_ context.Context, sessionID string) runharness.SessionCompactState {
	if s == nil {
		return runharness.SessionCompactState{}
	}
	trimmed := strings.TrimSpace(sessionID)
	s.sessionMemoryMu.RLock()
	store, err := s.loadSessionContextMemoryFileLocked()
	s.sessionMemoryMu.RUnlock()
	if err != nil {
		return runharness.SessionCompactState{}
	}
	var seq int64
	if trimmed != "" {
		if view, ok := store.Sessions[trimmed]; ok {
			seq = view.CompactedThroughSequence
		}
	}
	return runharness.SessionCompactState{
		CompactBeforeSequence: seq,
		PinnedItems:           mergeSessionAndDefaultPins(store, trimmed),
	}
}

func (s *Service) pinnedItemsForSession(sessionID string) []string {
	if s == nil {
		return nil
	}
	s.sessionMemoryMu.RLock()
	store, err := s.loadSessionContextMemoryFileLocked()
	s.sessionMemoryMu.RUnlock()
	if err != nil {
		return nil
	}
	return mergeSessionAndDefaultPins(store, strings.TrimSpace(sessionID))
}

func (s *Service) compactedDigestForSession(sessionID string) string {
	trimmed := strings.TrimSpace(sessionID)
	if s == nil || trimmed == "" {
		return ""
	}
	s.sessionMemoryMu.RLock()
	store, err := s.loadSessionContextMemoryFileLocked()
	s.sessionMemoryMu.RUnlock()
	if err != nil {
		return ""
	}
	view, ok := store.Sessions[trimmed]
	if !ok || view.CompactedThroughSequence <= 0 {
		return ""
	}
	return strings.TrimSpace(view.LastDigestPreview)
}

func mergeSessionAndDefaultPins(store sessionContextMemoryFile, sessionID string) []string {
	var combined []string
	if def, ok := store.Sessions[defaultSessionMemoryKey]; ok {
		combined = append(combined, def.PinnedItems...)
	}
	if sessionID != "" && sessionID != defaultSessionMemoryKey {
		if cur, ok := store.Sessions[sessionID]; ok {
			combined = append(combined, cur.PinnedItems...)
		}
	}
	return normalizePinnedContextItems(combined)
}

func (s *Service) sessionContextMemoryPath() string {
	dir := strings.TrimSpace(s.getConfigDir())
	if dir == "" {
		dir = resolveConfigDir()
	}
	return filepath.Join(dir, sessionContextMemoryFileName)
}

func (s *Service) loadSessionContextMemoryFileLocked() (sessionContextMemoryFile, error) {
	out := sessionContextMemoryFile{Sessions: make(map[string]SessionContextMemoryView)}
	raw, err := os.ReadFile(s.sessionContextMemoryPath())
	if errors.Is(err, os.ErrNotExist) {
		return out, nil
	}
	if err != nil {
		return out, fmt.Errorf("read session context memory: %w", err)
	}
	if len(strings.TrimSpace(string(raw))) == 0 {
		return out, nil
	}
	if err := json.Unmarshal(raw, &out); err != nil {
		return out, fmt.Errorf("decode session context memory: %w", err)
	}
	if out.Sessions == nil {
		out.Sessions = make(map[string]SessionContextMemoryView)
	}
	return out, nil
}

func (s *Service) saveSessionContextMemoryFileLocked(store sessionContextMemoryFile) error {
	if store.Sessions == nil {
		store.Sessions = make(map[string]SessionContextMemoryView)
	}
	path := s.sessionContextMemoryPath()
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return fmt.Errorf("prepare session context memory dir: %w", err)
	}
	encoded, err := json.MarshalIndent(store, "", "  ")
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, ".session-memory-*.tmp")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	cleanup := func() { _ = os.Remove(tmpName) }
	if err := tmp.Chmod(0o600); err != nil {
		_ = tmp.Close()
		cleanup()
		return err
	}
	if _, err := tmp.Write(encoded); err != nil {
		_ = tmp.Close()
		cleanup()
		return err
	}
	if err := tmp.Sync(); err != nil {
		_ = tmp.Close()
		cleanup()
		return err
	}
	if err := tmp.Close(); err != nil {
		cleanup()
		return err
	}
	if err := os.Rename(tmpName, path); err != nil {
		cleanup()
		return err
	}
	return nil
}
