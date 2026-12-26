import React, { useMemo, useState } from 'react';
import { ApiOutlined, CaretRightOutlined, CheckOutlined } from '@ant-design/icons';

import type { I18nParams } from '../../../i18n/types';
import type { AIChatMessage, AIToolCall } from '../../../types';
import { TOOL_ACTION_LABEL_KEYS } from '../aiToolActionLabels';
import { describeToolArguments, formatToolResult } from '../aiToolPayloadFormat';
import { AIToolResultChartBlock } from './AIToolResultChartBlock';
import { parseChartableToolResult } from './aiToolResultChartParser';
import { AIToolDryRunCard } from './AIToolDryRunCard';
import { AIToolWorkbenchActionCard } from './AIToolWorkbenchActionCard';
import {
  parseDryRunToolResult,
  parseWorkbenchActionToolResult,
} from '../../../utils/aiWorkbenchActions';

export type ProbeCopyFn = (key: string, params?: I18nParams) => string;

const DONE_COLOR = '#10b981';

const resolveActionLabel = (copy: ProbeCopyFn, toolName: string): string => {
  const key = TOOL_ACTION_LABEL_KEYS[toolName];
  const translated = key ? copy(key) : '';
  return translated && translated !== key ? translated : toolName;
};

export interface AIProbeStepProps {
  toolCall: AIToolCall;
  resultMsg: AIChatMessage | undefined;
  loading: boolean;
  darkMode: boolean;
  copy: ProbeCopyFn;
  mutedColor: string;
}

export const AIProbeStep: React.FC<AIProbeStepProps> = ({
  toolCall,
  resultMsg,
  loading,
  darkMode,
  copy,
  mutedColor,
}) => {
  const [open, setOpen] = useState(false);
  const toolName = toolCall.function.name;
  const label = resolveActionLabel(copy, toolName);
  const args = useMemo(() => describeToolArguments(toolCall.function.arguments), [toolCall.function.arguments]);
  const chartDataset = useMemo(
    () => parseChartableToolResult(resultMsg?.tool_name || toolName, resultMsg?.content),
    [resultMsg?.content, resultMsg?.tool_name, toolName],
  );
  const dryRunPayload = useMemo(
    () => parseDryRunToolResult(resultMsg?.tool_name || toolName, resultMsg?.content),
    [resultMsg?.content, resultMsg?.tool_name, toolName],
  );
  const workbenchAction = useMemo(
    () => parseWorkbenchActionToolResult(resultMsg?.tool_name || toolName, resultMsg?.content),
    [resultMsg?.content, resultMsg?.tool_name, toolName],
  );
  const charCount = resultMsg?.content ? resultMsg.content.length : 0;
  const hasDetail = Boolean(args.primary || resultMsg);
  const resultTitle = copy('ai_chat.message.tool_result.title', { name: resultMsg?.tool_name || toolName });
  const sizeText = !resultMsg
    ? ''
    : charCount > 0
      ? copy('ai_chat.message.tool_result.char_count', { count: charCount.toLocaleString() })
      : copy('ai_chat.message.tool_result.no_data');

  const statusIcon = resultMsg
    ? <CheckOutlined style={{ color: DONE_COLOR }} />
    : loading
      ? <span className="ai-spinning-ring ai-probe-spinner" />
      : <ApiOutlined style={{ color: mutedColor }} />;

  return (
    <div className="ai-probe-step" data-done={resultMsg ? 'true' : 'false'}>
      <button
        type="button"
        className="ai-probe-row"
        aria-expanded={hasDetail ? open : undefined}
        aria-label={resultMsg ? `${label} · ${resultTitle}` : label}
        disabled={!hasDetail}
        onClick={() => setOpen((value) => !value)}
      >
        {statusIcon}
        <span className="ai-probe-label">
          <span className="ai-probe-name">{label}</span>
          {label !== toolName ? <code className="ai-probe-tool">{toolName}</code> : null}
        </span>
        <span className="ai-probe-size">{sizeText}</span>
        {hasDetail
          ? <CaretRightOutlined className="ai-probe-caret" style={{ transform: open ? 'rotate(90deg)' : 'rotate(0deg)' }} />
          : <span className="ai-probe-caret" />}
      </button>
      {open && hasDetail ? (
        <div className="ai-probe-detail">
          {args.primary ? (
            <>
              <pre className="ai-probe-code">{args.primary}</pre>
              {args.meta ? <div className="ai-probe-meta">{args.meta}</div> : null}
            </>
          ) : null}
          {resultMsg ? (
            <>
              <div className="ai-probe-detail-title">{resultTitle}</div>
              {dryRunPayload ? (
                <AIToolDryRunCard payload={dryRunPayload} darkMode={darkMode} copy={copy} />
              ) : null}
              {workbenchAction ? (
                <AIToolWorkbenchActionCard proposal={workbenchAction} darkMode={darkMode} copy={copy} />
              ) : null}
              {chartDataset ? (
                <AIToolResultChartBlock dataset={chartDataset} darkMode={darkMode} />
              ) : null}
              <pre className="ai-probe-code">{formatToolResult(resultMsg.content || '')}</pre>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};
