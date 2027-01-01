package aiservice

import (
	"context"
	"encoding/json"
	"fmt"

	"GoNavi-Wails/internal/ai/runharness"
)

func workspaceSnapshotCacheKey(snapshot runharness.WorkspaceSnapshot) string {
	return string(snapshot.SourceKind) + "\x00" + snapshot.SourceID + "\x00" + snapshot.SourceInstanceID
}

// LatestWorkspaceSnapshot returns a cloned copy of the most recently published
// desktop/CLI WorkspaceSnapshot without forcing the encrypted Agent ledger open.
// Kept as a package function so it is not exported as a Wails frontend binding.
func LatestWorkspaceSnapshot(_ context.Context, service *Service) (*runharness.WorkspaceSnapshot, error) {
	if service == nil {
		return nil, nil
	}
	service.agentMu.RLock()
	cached := service.agentLatestWorkspaceSnapshot
	service.agentMu.RUnlock()
	if cached == nil {
		return nil, nil
	}
	return cloneWorkspaceSnapshot(cached)
}

func cloneWorkspaceSnapshot(snapshot *runharness.WorkspaceSnapshot) (*runharness.WorkspaceSnapshot, error) {
	if snapshot == nil {
		return nil, nil
	}
	raw, err := json.Marshal(snapshot)
	if err != nil {
		return nil, err
	}
	var cloned runharness.WorkspaceSnapshot
	if err := json.Unmarshal(raw, &cloned); err != nil {
		return nil, err
	}
	return &cloned, nil
}

func (s *Service) rememberLatestWorkspaceSnapshotLocked(snapshot runharness.WorkspaceSnapshot) {
	if s.agentLatestWorkspaceSnapshot != nil {
		current := s.agentLatestWorkspaceSnapshot
		if current.SourceKind == runharness.WorkspaceDesktop && snapshot.SourceKind != runharness.WorkspaceDesktop {
			return
		}
		if current.SourceKind == snapshot.SourceKind &&
			current.SourceID == snapshot.SourceID &&
			current.SourceInstanceID == snapshot.SourceInstanceID &&
			snapshot.Revision < current.Revision {
			return
		}
	}
	if cloned, err := cloneWorkspaceSnapshot(&snapshot); err == nil && cloned != nil {
		s.agentLatestWorkspaceSnapshot = cloned
	}
}

func (s *Service) cacheOrPersistWorkspaceSnapshot(ctx context.Context, snapshot runharness.WorkspaceSnapshot) (runharness.SnapshotAck, error) {
	s.agentMu.Lock()
	if s.agentHarnessShutdown {
		s.agentMu.Unlock()
		return runharness.SnapshotAck{}, runharness.ErrHarnessClosed
	}
	if harness := s.agentHarness; harness != nil {
		s.agentMu.Unlock()
		ack, err := harness.PutWorkspaceSnapshot(ctx, snapshot)
		if err == nil && ack.Accepted {
			s.agentMu.Lock()
			s.rememberLatestWorkspaceSnapshotLocked(snapshot)
			s.agentMu.Unlock()
		}
		return ack, err
	}
	if s.agentPendingWorkspaceSnapshots == nil {
		s.agentPendingWorkspaceSnapshots = make(map[string]runharness.WorkspaceSnapshot)
	}
	key := workspaceSnapshotCacheKey(snapshot)
	if previous, ok := s.agentPendingWorkspaceSnapshots[key]; ok {
		if snapshot.Revision < previous.Revision ||
			(snapshot.Revision == previous.Revision && snapshot.ContentHash != previous.ContentHash) {
			s.agentMu.Unlock()
			return runharness.SnapshotAck{}, runharness.ErrSnapshotConflict
		}
	}
	s.agentPendingWorkspaceSnapshots[key] = snapshot
	s.rememberLatestWorkspaceSnapshotLocked(snapshot)
	s.agentMu.Unlock()
	return runharness.SnapshotAck{
		SourceID:         snapshot.SourceID,
		SourceInstanceID: snapshot.SourceInstanceID,
		Revision:         snapshot.Revision,
		ContentHash:      snapshot.ContentHash,
		Accepted:         true,
	}, nil
}

// flushPendingWorkspaceSnapshotsLocked transfers startup snapshots before the
// Harness is exposed through Service. agentMu must be held by the caller: that
// keeps a new desktop heartbeat from overtaking an older cached revision and
// turning startup into a Ledger revision conflict.
func (s *Service) flushPendingWorkspaceSnapshotsLocked(ctx context.Context, harness runharness.Harness) error {
	for key, snapshot := range s.agentPendingWorkspaceSnapshots {
		if _, err := harness.PutWorkspaceSnapshot(ctx, snapshot); err != nil {
			// Keep this and all not-yet-attempted snapshots cached for diagnosis or
			// a future lifecycle retry. Successfully stored snapshots are deleted
			// immediately, so they cannot be replayed after a partial flush.
			return fmt.Errorf("flush workspace snapshot: %w", err)
		}
		delete(s.agentPendingWorkspaceSnapshots, key)
	}
	if len(s.agentPendingWorkspaceSnapshots) == 0 {
		s.agentPendingWorkspaceSnapshots = nil
	}
	return nil
}
