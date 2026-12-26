import React, { useCallback, useEffect, useId, useRef, useState } from 'react';

import type { I18nParams } from '../../i18n/types';
import {
  compactAgentSession,
  getPhase5Revision,
  readSessionContextMemory,
  saveSessionPinnedContext,
  subscribePhase5Change,
  type AISessionContextMemoryView,
} from './aiPhase5Client';

interface AIContextRingMemoryControlsProps {
  sessionId?: string;
  copy: (key: string, params?: I18nParams) => string;
}

export const AIContextRingMemoryControls: React.FC<AIContextRingMemoryControlsProps> = ({
  sessionId = '',
  copy,
}) => {
  const phase5Revision = React.useSyncExternalStore(
    subscribePhase5Change,
    getPhase5Revision,
    getPhase5Revision,
  );
  const pinInputId = useId();
  const [memory, setMemory] = useState<AISessionContextMemoryView | null>(null);
  const [pinDraft, setPinDraft] = useState('');
  const [compacting, setCompacting] = useState(false);
  const [savingPin, setSavingPin] = useState(false);
  const mountedRef = useRef(true);
  const skipRevisionRef = useRef<number>(-1);
  const loadedSessionIdRef = useRef<string | null>(null);
  const latestSessionIdRef = useRef(sessionId);
  latestSessionIdRef.current = sessionId;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (phase5Revision === skipRevisionRef.current && loadedSessionIdRef.current === sessionId) {
      return undefined;
    }
    let cancelled = false;
    loadedSessionIdRef.current = sessionId;
    void readSessionContextMemory(sessionId)
      .then((loaded) => {
        if (!cancelled && mountedRef.current && latestSessionIdRef.current === sessionId) {
          setMemory(loaded);
        }
      })
      .catch(() => {
        if (!cancelled && mountedRef.current && latestSessionIdRef.current === sessionId) {
          setMemory(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [phase5Revision, sessionId]);

  const handleCompact = useCallback(async () => {
    const targetSessionId = sessionId;
    if (!targetSessionId.trim() || compacting) return;
    setCompacting(true);
    try {
      skipRevisionRef.current = getPhase5Revision() + 1;
      const updated = await compactAgentSession(targetSessionId);
      if (mountedRef.current && latestSessionIdRef.current === targetSessionId) setMemory(updated);
    } catch {
      skipRevisionRef.current = -1;
    } finally {
      if (mountedRef.current) setCompacting(false);
    }
  }, [compacting, sessionId]);

  const handleAddPin = useCallback(async () => {
    const targetSessionId = sessionId;
    const trimmed = pinDraft.trim();
    if (!trimmed || savingPin || !memory) return;
    setSavingPin(true);
    try {
      skipRevisionRef.current = getPhase5Revision() + 1;
      const nextList = [...memory.pinnedItems, trimmed];
      const updated = await saveSessionPinnedContext(targetSessionId, nextList);
      if (mountedRef.current && latestSessionIdRef.current === targetSessionId) {
        setMemory(updated);
        setPinDraft('');
      }
    } catch {
      skipRevisionRef.current = -1;
    } finally {
      if (mountedRef.current) setSavingPin(false);
    }
  }, [memory, pinDraft, savingPin, sessionId]);

  const handleRemovePin = useCallback(
    async (target: string) => {
      const targetSessionId = sessionId;
      if (!memory || savingPin) return;
      setSavingPin(true);
      try {
        skipRevisionRef.current = getPhase5Revision() + 1;
        const nextList = memory.pinnedItems.filter((item) => item !== target);
        const updated = await saveSessionPinnedContext(targetSessionId, nextList);
        if (mountedRef.current && latestSessionIdRef.current === targetSessionId) setMemory(updated);
      } catch {
        skipRevisionRef.current = -1;
      } finally {
        if (mountedRef.current) setSavingPin(false);
      }
    },
    [memory, savingPin, sessionId],
  );

  if (!memory) {
    return null;
  }

  return (
    <div
      data-testid="ai-ctx-memory-controls"
      style={{
        borderTop: '1px solid rgba(128, 128, 128, 0.2)',
        marginTop: 10,
        paddingTop: 10,
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <button
          type="button"
          disabled={!sessionId.trim() || compacting}
          onClick={() => {
            void handleCompact();
          }}
          style={{
            padding: '4px 10px',
            borderRadius: 6,
            border: '1px solid rgba(128, 128, 128, 0.3)',
            background: 'transparent',
            color: 'inherit',
            fontSize: 12,
            cursor: !sessionId.trim() || compacting ? 'not-allowed' : 'pointer',
            opacity: !sessionId.trim() || compacting ? 0.55 : 1,
          }}
        >
          {compacting
            ? copy('ai_chat.context_ring.compacting')
            : copy('ai_chat.context_ring.compact_button')}
        </button>
        {memory.compactedThroughSequence > 0 && (
          <span style={{ fontSize: 11, opacity: 0.78 }}>
            {copy('ai_chat.context_ring.compacted_status', {
              count: memory.compactedMessageCount,
            })}
          </span>
        )}
      </div>

      {memory.lastDigestPreview && (
        <div
          style={{
            fontSize: 11,
            lineHeight: 1.45,
            opacity: 0.82,
            maxHeight: 54,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          {memory.lastDigestPreview}
        </div>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <label htmlFor={pinInputId} style={{ fontSize: 11, fontWeight: 600 }}>
          {copy('ai_chat.context_ring.pinned_title')}
        </label>
        <div style={{ display: 'flex', gap: 6 }}>
          <input
            id={pinInputId}
            type="text"
            value={pinDraft}
            placeholder={copy('ai_chat.context_ring.pinned_placeholder')}
            onChange={(e) => setPinDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void handleAddPin();
              }
            }}
            style={{
              flex: 1,
              minWidth: 0,
              padding: '4px 8px',
              borderRadius: 5,
              border: '1px solid rgba(128, 128, 128, 0.3)',
              background: 'transparent',
              color: 'inherit',
              fontSize: 12,
            }}
          />
          <button
            type="button"
            disabled={!pinDraft.trim() || savingPin}
            onClick={() => {
              void handleAddPin();
            }}
            style={{
              padding: '4px 8px',
              borderRadius: 5,
              border: '1px solid rgba(128, 128, 128, 0.3)',
              background: 'transparent',
              color: 'inherit',
              fontSize: 12,
              cursor: !pinDraft.trim() || savingPin ? 'not-allowed' : 'pointer',
            }}
          >
            {copy('ai_chat.context_ring.pinned_add')}
          </button>
        </div>

        {memory.pinnedItems.length > 0 && (
          <div role="list" style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 2 }}>
            {memory.pinnedItems.map((item) => (
              <div
                key={item}
                role="listitem"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 6,
                  fontSize: 11,
                  padding: '2px 6px',
                  borderRadius: 4,
                  background: 'rgba(128, 128, 128, 0.1)',
                }}
              >
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item}</span>
                <button
                  type="button"
                  aria-label={copy('ai_chat.context_ring.pinned_remove')}
                  onClick={() => {
                    void handleRemovePin(item);
                  }}
                  style={{
                    border: 'none',
                    background: 'transparent',
                    color: 'inherit',
                    cursor: 'pointer',
                    padding: '0 2px',
                    fontSize: 12,
                  }}
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export default AIContextRingMemoryControls;
