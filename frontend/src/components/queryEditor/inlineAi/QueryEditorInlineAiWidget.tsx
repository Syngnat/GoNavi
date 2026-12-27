import React, { useEffect, useRef } from 'react';
import { Button, Input, Tag } from 'antd';
import { CheckOutlined, CloseOutlined, PlayCircleOutlined, SendOutlined } from '@ant-design/icons';

import AiSparkOutlined from '../../icons/AiSparkOutlined';
import { t as defaultTranslate } from '../../../i18n';
import { useOptionalI18n } from '../../../i18n/provider';
import type { InlineAiTargetMode, SqlLineDiffSummary } from './queryEditorLineDiff';

export interface QueryEditorInlineAiWidgetProps {
  widgetRootRef: React.RefObject<HTMLDivElement>;
  open: boolean;
  darkMode: boolean;
  source: 'inline' | 'error-fix';
  targetMode: InlineAiTargetMode;
  shortcutLabel: string;
  instruction: string;
  generating: boolean;
  statusError: string;
  diffSummary: SqlLineDiffSummary | null;
  onInstructionChange: (value: string) => void;
  onSubmit: () => void;
  onAccept: () => void;
  onAcceptAndRerun: () => void;
  onReject: () => void;
}

const resolveScopeBadgeKey = (source: 'inline' | 'error-fix', mode: InlineAiTargetMode): string => {
  if (source === 'error-fix') return 'query_editor.inline_ai.scope.error_fix';
  if (mode === 'selection') return 'query_editor.inline_ai.scope.selection';
  if (mode === 'statement') return 'query_editor.inline_ai.scope.statement';
  return 'query_editor.inline_ai.scope.insert';
};

export const QueryEditorInlineAiWidget: React.FC<QueryEditorInlineAiWidgetProps> = ({
  widgetRootRef, open, darkMode, source, targetMode, shortcutLabel,
  instruction, generating, statusError, diffSummary,
  onInstructionChange, onSubmit, onAccept, onAcceptAndRerun, onReject,
}) => {
  const i18n = useOptionalI18n();
  const t = i18n?.t ?? defaultTranslate;
  const inputRef = useRef<{ focus?: () => void } | null>(null);

  useEffect(() => {
    if (open) {
      const timer = globalThis.setTimeout(() => inputRef.current?.focus?.(), 20);
      return () => globalThis.clearTimeout(timer);
    }
    return undefined;
  }, [open]);

  if (!open) return null;

  const hasDiff = Boolean(diffSummary && diffSummary.lines.length > 0);
  const borderColor = darkMode ? 'rgba(96, 165, 250, 0.35)' : 'rgba(37, 99, 235, 0.28)';
  const surfaceBg = darkMode ? 'rgba(17, 24, 39, 0.96)' : 'rgba(255, 255, 255, 0.98)';

  return (
    <div
      ref={widgetRootRef}
      className="gn-query-inline-ai-widget"
      data-testid="query-inline-ai-widget"
      style={{
        margin: '6px 10px 4px',
        padding: '8px 10px',
        borderRadius: 10,
        border: `1px solid ${borderColor}`,
        background: surfaceBg,
        boxShadow: darkMode ? '0 8px 24px rgba(0,0,0,0.42)' : '0 8px 22px rgba(15,23,42,0.1)',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        zIndex: 18,
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          onReject();
        } else if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && hasDiff) {
          event.preventDefault();
          event.stopPropagation();
          if (event.shiftKey) onAcceptAndRerun();
          else onAccept();
        }
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <AiSparkOutlined style={{ color: '#2563eb', fontSize: 15 }} />
        <Tag color={source === 'error-fix' ? 'volcano' : 'blue'} style={{ marginInlineEnd: 0 }}>
          {t(resolveScopeBadgeKey(source, targetMode))}
        </Tag>
        <Input
          ref={inputRef as never}
          size="small"
          value={instruction}
          disabled={generating}
          onChange={(e) => onInstructionChange(e.target.value)}
          onPressEnter={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey) return;
            e.preventDefault();
            onSubmit();
          }}
          placeholder={hasDiff
            ? t('query_editor.inline_ai.placeholder.followup')
            : t('query_editor.inline_ai.placeholder.initial')}
          style={{ flex: '1 1 240px', minWidth: 180 }}
        />
        <Button size="small" type={hasDiff ? 'default' : 'primary'} icon={<SendOutlined />} loading={generating} onClick={onSubmit}>
          {hasDiff ? t('query_editor.inline_ai.action.followup') : t('query_editor.inline_ai.action.generate')}
        </Button>
        {shortcutLabel ? (
          <span style={{ fontSize: 11, opacity: 0.65, fontFamily: 'var(--gn-font-mono)' }}>{shortcutLabel}</span>
        ) : null}
        <Button size="small" type="text" icon={<CloseOutlined />} aria-label={t('query_editor.inline_ai.action.reject')} onClick={onReject} />
      </div>

      {statusError ? (
        <div style={{ fontSize: 12, color: '#ef4444' }}>{statusError}</div>
      ) : null}

      {diffSummary && hasDiff ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
              <Tag color="success" style={{ marginInlineEnd: 0 }}>+{diffSummary.addedCount}</Tag>
              <Tag color="error" style={{ marginInlineEnd: 0 }}>-{diffSummary.removedCount}</Tag>
              {!diffSummary.hasChanges ? (
                <span style={{ opacity: 0.7 }}>{t('query_editor.inline_ai.diff.no_changes')}</span>
              ) : null}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Button size="small" type="primary" icon={<CheckOutlined />} onClick={onAccept}>
                {t('query_editor.inline_ai.action.accept')}
              </Button>
              <Button size="small" icon={<PlayCircleOutlined />} onClick={onAcceptAndRerun}>
                {t('query_editor.inline_ai.action.accept_and_run')}
              </Button>
              <Button size="small" onClick={onReject}>
                {t('query_editor.inline_ai.action.reject')}
              </Button>
            </div>
          </div>
          <div
            className="custom-scrollbar"
            style={{
              maxHeight: 180,
              overflow: 'auto',
              borderRadius: 6,
              border: darkMode ? '1px solid rgba(255,255,255,0.1)' : '1px solid rgba(0,0,0,0.08)',
              fontFamily: 'var(--gn-font-mono)',
              fontSize: 12,
              lineHeight: 1.55,
            }}
          >
            {diffSummary.lines.map((line, idx) => {
              const bg = line.kind === 'added'
                ? (darkMode ? 'rgba(16, 185, 129, 0.18)' : 'rgba(16, 185, 129, 0.14)')
                : line.kind === 'removed'
                  ? (darkMode ? 'rgba(239, 68, 68, 0.2)' : 'rgba(239, 68, 68, 0.13)')
                  : 'transparent';
              const prefix = line.kind === 'added' ? '+' : line.kind === 'removed' ? '-' : ' ';
              return (
                <div
                  key={`${line.kind}-${idx}`}
                  data-diff-kind={line.kind}
                  style={{ display: 'flex', padding: '1px 8px', background: bg, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}
                >
                  <span style={{ width: 18, flexShrink: 0, opacity: 0.75, userSelect: 'none' }}>{prefix}</span>
                  <span style={{ flex: 1 }}>{line.text || ' '}</span>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
};
