import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import { isTerminalRunState, createRunStopFailureMessageId } from '../aiChatPanelRunState';
import {
  type AIRunHarnessService,
  getAIRunHarnessService,
  mutateAgentSession,
} from '../../aiRunHarnessClient';
import {
  findLocalStopTargetRun,
  requestCancelAgentRun,
  resolveStopTargetRunWithStatus,
} from '../aiRunCancelController';
import type { AIChatMessage } from '../../../../types';
import { useStore, type AIChatSessionSummary } from '../../../../store';
import {
  inferAIChatConnectionContext,
  collectAIChatContextTableNames,
  buildAIChatInsights,
  buildAIChatInlineHistorySessions,
  resolveAIChatPanelMode,
} from '../../aiChatPanelDerivedState';
import { buildRpcConnectionConfig } from '../../../../utils/connectionRpcConfig';
import { measureAIChatHistory } from '../../aiContextBreakdown';
import type { AIComposerNoticeAction } from '../../../../utils/aiComposerNotice';
import { useAIQuoteFromReply } from '../../useAIQuoteFromReply';
import type { AIChatPanelStateApi } from './useAIChatPanelState';
import type { AIChatPanelRunActionsApi } from './useAIChatPanelRunActions';
import type { AIChatPanelProps } from '../../../AIChatPanel';

export interface UseAIChatPanelTerminalActionsInput {
  activeRunsRef: AIChatPanelStateApi['activeRunsRef'];
  sid: AIChatPanelStateApi['sid'];
  stopRequestsInFlightRef: AIChatPanelStateApi['stopRequestsInFlightRef'];
  setStopRequestVersion: AIChatPanelStateApi['setStopRequestVersion'];
  deleteAIChatMessage: AIChatPanelStateApi['deleteAIChatMessage'];
  harnessServiceRef: AIChatPanelStateApi['harnessServiceRef'];
  resolveRunRevision: AIChatPanelRunActionsApi['resolveRunRevision'];
  setSending: AIChatPanelStateApi['setSending'];
  handleRunStateChange: AIChatPanelStateApi['handleRunStateChange'];
  refreshRunProjection: AIChatPanelStateApi['refreshRunProjection'];
  t: AIChatPanelStateApi['t'];
  updateAIChatMessage: AIChatPanelStateApi['updateAIChatMessage'];
  addAIChatMessage: AIChatPanelStateApi['addAIChatMessage'];
  interactionDisabled: Exclude<AIChatPanelProps['interactionDisabled'], undefined>;
  sending: AIChatPanelStateApi['sending'];
  pendingConversationBranchRef: AIChatPanelStateApi['pendingConversationBranchRef'];
  createNewAISession: AIChatPanelStateApi['createNewAISession'];
  setActivePanelMode: AIChatPanelStateApi['setActivePanelMode'];
  setAIActiveSessionId: AIChatPanelStateApi['setAIActiveSessionId'];
  setHistoryOpen: AIChatPanelStateApi['setHistoryOpen'];
  resolveSessionRevision: AIChatPanelRunActionsApi['resolveSessionRevision'];
  deleteAISession: AIChatPanelStateApi['deleteAISession'];
  onRegisterTerminalGuard: AIChatPanelProps['onRegisterTerminalGuard'];
  activeContext: AIChatPanelStateApi['activeContext'];
  orderedAISessions: AIChatPanelStateApi['orderedAISessions'];
  connections: AIChatPanelStateApi['connections'];
  messages: AIChatPanelStateApi['messages'];
  aiContexts: AIChatPanelStateApi['aiContexts'];
  sqlLogs: AIChatPanelStateApi['sqlLogs'];
  activePanelMode: AIChatPanelStateApi['activePanelMode'];
  setComposerNoticeState: AIChatPanelStateApi['setComposerNoticeState'];
  handleComposerAction: AIChatPanelStateApi['handleComposerAction'];
  handleModelChange: AIChatPanelStateApi['handleModelChange'];
  textareaRef: AIChatPanelStateApi['textareaRef'];
  presentation: Exclude<AIChatPanelProps['presentation'], undefined>;
}

export const useAIChatPanelTerminalActions = ({
  activeRunsRef, sid, stopRequestsInFlightRef, setStopRequestVersion, deleteAIChatMessage,
  harnessServiceRef, resolveRunRevision, setSending, handleRunStateChange, refreshRunProjection, t,
  updateAIChatMessage, addAIChatMessage, interactionDisabled, sending, pendingConversationBranchRef,
  createNewAISession, setActivePanelMode, setAIActiveSessionId, setHistoryOpen,
  resolveSessionRevision, deleteAISession, onRegisterTerminalGuard, activeContext,
  orderedAISessions, connections, messages, aiContexts, sqlLogs, activePanelMode,
  setComposerNoticeState, handleComposerAction, handleModelChange, textareaRef, presentation,
}: UseAIChatPanelTerminalActionsInput) => {
  const activeSidRef = useRef(sid);
  activeSidRef.current = sid;
  const stopDiscoveryInFlightRef = useRef<Set<string>>(new Set());

  const handleStop = useCallback(async () => {
      let service: AIRunHarnessService | undefined = harnessServiceRef.current || getAIRunHarnessService();
      harnessServiceRef.current = service;
      const requestedSid = sid;
      let target = findLocalStopTargetRun(activeRunsRef.current, requestedSid);
      if (!target) {
          if (!requestedSid || stopDiscoveryInFlightRef.current.has(requestedSid)) return;
          stopDiscoveryInFlightRef.current.add(requestedSid);
          try {
              const resolved = await resolveStopTargetRunWithStatus(activeRunsRef.current, requestedSid, service);
              target = resolved.target;
              if (!target) {
                  if (resolved.confirmedIdle) {
                      if (resolved.latestTerminal && resolved.latestTerminal.state && resolved.latestTerminal.revision > 0) {
                          handleRunStateChange(
                              resolved.latestTerminal.runId,
                              resolved.latestTerminal.state,
                              resolved.latestTerminal.revision,
                          );
                      }
                      if (activeSidRef.current === requestedSid) {
                          setSending(false);
                      }
                  }
                  return;
              }
          } finally {
              stopDiscoveryInFlightRef.current.delete(requestedSid);
          }
      }
      const { runId, sessionId } = target;
      if (stopRequestsInFlightRef.current.has(runId)) return;
      stopRequestsInFlightRef.current.add(runId);
      setStopRequestVersion((version) => version + 1);
      const stopFailureMessageId = createRunStopFailureMessageId(runId);
      deleteAIChatMessage(sessionId, stopFailureMessageId);
      try {
          service = harnessServiceRef.current || getAIRunHarnessService();
          harnessServiceRef.current = service;
          if (!service?.AIControlAgentRun) throw new Error('AIControlAgentRun is unavailable');
          if (sessionId === activeSidRef.current) {
              setSending(true);
          }
          const result = await requestCancelAgentRun({
              runId,
              sessionId,
              knownRevision: target.revision,
              service,
              requestIdPrefix: 'agent-control',
              resolveRunRevision,
              onObservedSnapshot: (observedRunId, nextState, nextRevision) => {
                  const latestRevision = activeRunsRef.current.get(observedRunId)?.revision || 0;
                  if (nextRevision >= latestRevision) {
                      handleRunStateChange(observedRunId, nextState, nextRevision);
                  }
              },
          });
          if (result.alreadyTerminal && sessionId === activeSidRef.current) {
              setSending(false);
          }
      } catch (error) {
          console.warn('Failed to stop chat stream', error);
          // A failed bridge call can be either a definite rejection or an
          // ambiguous transport failure after the durable command committed.
          const refreshed = await refreshRunProjection(runId, sessionId, service);
          if (refreshed && (refreshed.state === 'canceling' || isTerminalRunState(refreshed.state))) {
              if (isTerminalRunState(refreshed.state) && sessionId === activeSidRef.current) {
                  setSending(false);
              }
              return;
          }
          const detail = error instanceof Error ? error.message : String(error);
          const failureMessage: AIChatMessage = {
              id: stopFailureMessageId,
              runId,
              role: 'assistant',
              content: t('ai_chat.panel.message.stop_failed', { detail }),
              rawError: detail,
              timestamp: Date.now(),
              loading: false,
              phase: 'idle',
              excludeFromAIContext: true,
          };
          const alreadyVisible = (useStore.getState().aiChatHistory[sessionId] || [])
              .some((message) => message.id === stopFailureMessageId);
          if (alreadyVisible) updateAIChatMessage(sessionId, stopFailureMessageId, failureMessage);
          else addAIChatMessage(sessionId, failureMessage);
      } finally {
          stopRequestsInFlightRef.current.delete(runId);
          setStopRequestVersion((version) => version + 1);
      }
  }, [addAIChatMessage, deleteAIChatMessage, handleRunStateChange, refreshRunProjection, resolveRunRevision, setSending, sid, t, updateAIChatMessage]);

  const handleCreateSession = useCallback(() => {
      if (sending || interactionDisabled) return;
      pendingConversationBranchRef.current = null;
      createNewAISession();
      setActivePanelMode('chat');
  }, [createNewAISession, interactionDisabled, sending]);

  const handleSelectSession = useCallback((sessionId: string) => {
      if (interactionDisabled) return;
      pendingConversationBranchRef.current = null;
      setAIActiveSessionId(sessionId);
      setActivePanelMode('chat');
      setHistoryOpen(false);
  }, [interactionDisabled, setAIActiveSessionId]);

  const handleArchiveSession = useCallback(async (session: AIChatSessionSummary) => {
      const sessionId = String(session.id || '').trim();
      if (!sessionId) return;
      const service = harnessServiceRef.current || getAIRunHarnessService();
      harnessServiceRef.current = service;
      if (service?.AIMutateAgentSession) {
          const expectedRevision = await resolveSessionRevision(sessionId, session.revision, service);
          await mutateAgentSession({
              sessionId,
              expectedRevision,
              archived: true,
          }, service);
      }
      deleteAISession(sessionId);
  }, [deleteAISession, resolveSessionRevision]);

  const prepareForTerminalAction = useCallback(async () => {
      const service = harnessServiceRef.current || getAIRunHarnessService();
      harnessServiceRef.current = service;
      if (!service?.AIControlAgentRun) return true;
      const targets = Array.from(activeRunsRef.current.entries())
          .filter(([, run]) => !isTerminalRunState(run.state))
          .map(([runId, run]) => ({
              runId,
              sessionId: run.sessionId,
              revision: run.revision,
          }));
      if (!targets.some((target) => target.sessionId === activeSidRef.current)) {
          const fallback = await resolveStopTargetRunWithStatus(activeRunsRef.current, activeSidRef.current, service);
          if (fallback.target && !targets.some((target) => target.runId === fallback.target?.runId)) {
              targets.push({
                  runId: fallback.target.runId,
                  sessionId: fallback.target.sessionId,
                  revision: fallback.target.revision,
              });
          }
      }
      if (targets.length === 0) return true;
      const results = await Promise.allSettled(targets.map((target) => requestCancelAgentRun({
          runId: target.runId,
          sessionId: target.sessionId,
          knownRevision: target.revision,
          service,
          requestIdPrefix: 'agent-shutdown',
          resolveRunRevision,
          onObservedSnapshot: (observedRunId, nextState, nextRevision) => {
              const latestRevision = activeRunsRef.current.get(observedRunId)?.revision || 0;
              if (nextRevision >= latestRevision) {
                  handleRunStateChange(observedRunId, nextState, nextRevision);
              }
          },
      })));
      return results.every((result) => result.status === 'fulfilled');
  }, [handleRunStateChange, resolveRunRevision]);

  useEffect(() => {
      onRegisterTerminalGuard?.(prepareForTerminalAction);
      return () => onRegisterTerminalGuard?.(null);
  }, [onRegisterTerminalGuard, prepareForTerminalAction]);

  const { inferredConnectionId, inferredDbName } = useMemo(
  () => inferAIChatConnectionContext({
          activeConnectionId: activeContext?.connectionId,
          activeDbName: activeContext?.dbName,
      }),
      [activeContext?.connectionId, activeContext?.dbName],
  );

  const handleMessageRenderError = useCallback((error: Error, errorInfo: React.ErrorInfo, msg: AIChatMessage) => {
      console.error('[AI Message Render Error]', msg.id, error, errorInfo);
      const renderErrorPayload = {
          messageId: msg.id,
          role: msg.role,
          contentPreview: String(msg.content || '').slice(0, 240),
          message: error.message,
          stack: error.stack,
          componentStack: errorInfo.componentStack,
          recordedAt: Date.now(),
      };
      if (typeof window !== 'undefined') {
          (window as any).__gonaviLastAIMessageRenderError = renderErrorPayload;
      }
      (globalThis as any).__gonaviLastAIMessageRenderError = renderErrorPayload;
  }, []);
  const currentSessionTitle = useMemo(
      () => orderedAISessions.find((session) => session.id === sid)?.title || t('ai_chat.panel.session.default_title'),
      [orderedAISessions, sid, t],
  );
  const activeConnectionConfig = useMemo(() => {
      if (!inferredConnectionId) return undefined;
      const connection = connections.find(item => item.id === inferredConnectionId);
      return connection ? buildRpcConnectionConfig(connection.config) : undefined;
  }, [inferredConnectionId, connections]);
  const contextHistory = useMemo(() => measureAIChatHistory(messages), [messages]);
  const contextTableNames = useMemo(
      () => collectAIChatContextTableNames({
          aiContexts,
          activeConnectionId: activeContext?.connectionId,
          activeDbName: activeContext?.dbName,
      }),
      [activeContext?.connectionId, activeContext?.dbName, aiContexts],
  );
  const aiInsights = useMemo(() => {
      return buildAIChatInsights({
          contextTableNames,
          sqlLogs,
          translate: t,
      });
  }, [contextTableNames, sqlLogs, t]);
  const panelHistorySessions = useMemo(
      () => buildAIChatInlineHistorySessions(
          orderedAISessions.map((session) => ({
              ...session,
              title: session.title || t('ai_chat.panel.session.default_title'),
          })),
      ),
      [orderedAISessions, t],
  );
  const effectivePanelMode = useMemo(
      () => resolveAIChatPanelMode(activePanelMode),
      [activePanelMode],
  );

  const handleComposerActionWithNoticeReset = useCallback((actionKey: AIComposerNoticeAction) => {
      setComposerNoticeState(null);
      handleComposerAction(actionKey);
  }, [handleComposerAction]);

  const handleModelChangeWithNoticeReset = useCallback((model: string) => {
      setComposerNoticeState(null);
      void handleModelChange(model);
  }, [handleModelChange]);

  const handleQuoteFromReply = useAIQuoteFromReply(activeContext, textareaRef);
  const isDetachedPresentation = presentation === 'detached';
  return {
    handleStop, handleCreateSession, handleSelectSession, handleArchiveSession,
    inferredConnectionId, inferredDbName, handleMessageRenderError, currentSessionTitle,
    activeConnectionConfig, contextHistory, contextTableNames, aiInsights, panelHistorySessions,
    effectivePanelMode, handleComposerActionWithNoticeReset, handleModelChangeWithNoticeReset,
    handleQuoteFromReply, isDetachedPresentation,
  };
};

export type AIChatPanelTerminalActionsApi = ReturnType<typeof useAIChatPanelTerminalActions>;
