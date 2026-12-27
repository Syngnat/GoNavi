import React, { useEffect, useState } from 'react';
import { CaretRightOutlined, CheckOutlined } from '@ant-design/icons';

import { t as catalogTranslate } from '../../../i18n/catalog';
import { useOptionalI18n } from '../../../i18n/provider';
import type { AIToolCall } from '../../../types';
import type { OverlayWorkbenchTheme } from '../../../utils/overlayWorkbenchTheme';
import type { AIToolResultIndex } from '../aiToolResultIndex';
import { AIProbeStep, type ProbeCopyFn } from './AIProbeStep';

interface AIToolCallingBlockProps {
  toolCalls: AIToolCall[];
  loading: boolean;
  toolResultsById: AIToolResultIndex;
  darkMode: boolean;
  overlayTheme: OverlayWorkbenchTheme;
  hasContent: boolean;
}

const DONE_COLOR = '#10b981';
const RUNNING_COLOR = '#1677ff';

const useCopy = (): ProbeCopyFn => {
  const i18n = useOptionalI18n();
  return (key, params) => (
    i18n?.t ?? ((catalogKey, catalogParams) => catalogTranslate('en-US', catalogKey, catalogParams))
  )(key, params);
};

export const AIToolCallingBlock: React.FC<AIToolCallingBlockProps> = ({
  toolCalls,
  loading,
  toolResultsById,
  darkMode,
  overlayTheme,
  hasContent,
}) => {
  const copy = useCopy();
  const allDone = toolCalls.every((toolCall) => toolResultsById.has(toolCall.id));
  const running = !allDone && loading;
  const [expanded, setExpanded] = useState(running);

  useEffect(() => {
    if (allDone || !loading) setExpanded(false);
  }, [allDone, loading]);

  const themeVars = {
    '--ai-probe-title': overlayTheme.titleText,
    '--ai-probe-muted': overlayTheme.mutedText,
    '--ai-probe-border': darkMode ? 'rgba(255,255,255,0.09)' : 'rgba(0,0,0,0.08)',
    '--ai-probe-divider': darkMode ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.05)',
    '--ai-probe-surface': darkMode ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.018)',
    '--ai-probe-hover': darkMode ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.035)',
    '--ai-probe-code': darkMode ? 'rgba(0,0,0,0.28)' : 'rgba(0,0,0,0.04)',
    '--ai-probe-accent': running ? RUNNING_COLOR : DONE_COLOR,
  } as React.CSSProperties;

  return (
    <section
      className="ai-probe"
      data-testid="ai-probe-block"
      data-running={running ? 'true' : 'false'}
      style={{ ...themeVars, marginTop: hasContent ? undefined : 0 }}
    >
      <button
        type="button"
        className="ai-probe-header"
        aria-expanded={expanded}
        onClick={() => setExpanded((value) => !value)}
      >
        {running
          ? <span className="ai-spinning-ring ai-probe-spinner" />
          : <CheckOutlined style={{ color: DONE_COLOR }} />}
        <span className="ai-probe-header-title">
          {running ? copy('ai_chat.message.tool_call.running') : copy('ai_chat.message.tool_call.done', { count: toolCalls.length })}
        </span>
        <CaretRightOutlined className="ai-probe-caret" style={{ transform: expanded ? 'rotate(90deg)' : 'rotate(0deg)' }} />
      </button>
      <div className={`ai-expand-transition ${expanded ? 'expanded' : 'collapsed'}`}>
        <div>
          <div className="ai-probe-body">
            {toolCalls.map((toolCall) => (
              <AIProbeStep
                key={toolCall.id}
                toolCall={toolCall}
                resultMsg={toolResultsById.get(toolCall.id)}
                loading={loading}
                darkMode={darkMode}
                copy={copy}
                mutedColor={overlayTheme.mutedText}
              />
            ))}
          </div>
        </div>
      </div>
    </section>
  );
};
