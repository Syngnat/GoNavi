import React from 'react';
import { Button, Tooltip } from 'antd';
import {
  ApiOutlined,
  CheckOutlined,
  KeyOutlined,
  LoadingOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';

import type { ProviderCheckResult } from '../../utils/aiProviderManagement';
import {
  isSqlAiCompletionEnabled,
  subscribeSqlAiCompletionEnabled,
} from '../../utils/sqlAiCompletionEnabled';
import { passThroughHintTooltip } from '../common/tooltipTiming';
import AISettingsProviderTestResult from './AISettingsProviderTestResult';
import './AIProviderEditorInspector.css';

export interface AIProviderEditorInspectorProps {
  protocolLabel: string;
  modelId: string;
  matchedModelName: string;
  contextLabel: string;
  contextFromModelsDev: boolean;
  modelsDevAvailable: boolean;
  modelsDevPresetCount?: number;
  modelsDevMatchedCount: number;
  upstreamModelCount?: number;
  totalModelCount: number;
  enabledModelCount: number;
  hasEndpointReady?: boolean;
  hasSecretReady?: boolean;
  hasModelReady?: boolean;
  usesLocalCLI: boolean;
  builtinAI: boolean;
  testing: boolean;
  duplicateCLI: boolean;
  testStatus: 'idle' | 'success' | 'error';
  testResult?: ProviderCheckResult | null;
  onTestProvider: () => void;
  copy: (key: string, params?: Record<string, string | number>) => string;
}

const OverflowValue: React.FC<{ text: string; className?: string }> = ({ text, className }) => {
  const ref = React.useRef<HTMLSpanElement>(null);
  const [overflowing, setOverflowing] = React.useState(false);

  const checkOverflow = () => {
    const node = ref.current;
    if (!node) return;
    setOverflowing(node.scrollWidth > node.clientWidth + 1);
  };

  return (
    <Tooltip
      {...passThroughHintTooltip}
      title={overflowing ? (
        <span style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>{text}</span>
      ) : undefined}
    >
      <span
        ref={ref}
        className={className}
        onMouseEnter={checkOverflow}
        onFocus={checkOverflow}
      >
        {text}
      </span>
    </Tooltip>
  );
};

const AIProviderEditorInspector: React.FC<AIProviderEditorInspectorProps> = ({
  protocolLabel,
  modelId,
  matchedModelName,
  contextLabel,
  contextFromModelsDev,
  modelsDevAvailable,
  modelsDevPresetCount = 0,
  modelsDevMatchedCount,
  upstreamModelCount = 0,
  totalModelCount,
  enabledModelCount,
  hasEndpointReady = true,
  hasSecretReady = true,
  hasModelReady = true,
  usesLocalCLI,
  builtinAI,
  testing,
  duplicateCLI,
  testStatus,
  testResult,
  onTestProvider,
  copy,
}) => {
  const [sqlCompletionEnabled, setSqlCompletionEnabled] = React.useState(isSqlAiCompletionEnabled);

  React.useEffect(() => subscribeSqlAiCompletionEnabled(setSqlCompletionEnabled), []);

  const statusTone = testing
    ? 'is-testing'
    : testStatus === 'success'
      ? 'is-success'
      : testStatus === 'error'
        ? 'is-error'
        : 'is-idle';

  const displayModel = modelId || copy(
    usesLocalCLI ? 'ai_settings.provider.auto_model' : 'ai_settings.provider.no_model',
  );
  const showMatchedSubName = Boolean(
    matchedModelName && modelId && matchedModelName.toLowerCase() !== modelId.toLowerCase(),
  );
  const catalogSummary = upstreamModelCount > 0
    ? (modelsDevAvailable
      ? copy('ai_settings.provider.editor.source_upstream_matched', {
        count: upstreamModelCount,
        matched: modelsDevMatchedCount,
      })
      : copy('ai_settings.provider.editor.source_upstream', { count: upstreamModelCount }))
    : modelsDevPresetCount > 0
      ? copy('ai_settings.provider.editor.source_models_dev', { count: modelsDevPresetCount })
      : modelsDevAvailable && totalModelCount > 0
        ? copy('ai_settings.provider.editor.models_dev_count', {
          matched: modelsDevMatchedCount,
          total: totalModelCount,
        })
        : copy('ai_settings.models.enabled_count', {
          enabled: enabledModelCount,
          total: totalModelCount,
        });

  return (
    <aside
      className="gonavi-ai-editor-aside"
      data-testid="ai-provider-diagnostics-inspector"
      aria-label={copy('ai_settings.provider.editor.diagnostics_title')}
    >
      <section className="gonavi-ai-editor-card gonavi-ai-editor-diag-card">
        <div className="gonavi-ai-editor-card-head">
          <div className="gonavi-ai-editor-card-title-group">
            <span className="gonavi-ai-editor-card-icon" aria-hidden="true">
              <ApiOutlined />
            </span>
            <h3 className="gonavi-ai-editor-card-title">
              {copy('ai_settings.provider.editor.diagnostics_title')}
            </h3>
          </div>
          <span
            className={`gonavi-ai-editor-status-dot ${statusTone}`}
            aria-hidden="true"
          >
            {testing ? <LoadingOutlined /> : null}
          </span>
        </div>

        <dl className="gonavi-ai-editor-diag-list">
          <div className="gonavi-ai-editor-diag-row">
            <dt>{copy('ai_settings.provider.editor.diagnostics_protocol')}</dt>
            <dd>
              <OverflowValue text={protocolLabel} className="gonavi-ai-editor-diag-val" />
            </dd>
          </div>
          <div className="gonavi-ai-editor-diag-row">
            <dt>{copy('ai_settings.provider.editor.diagnostics_model')}</dt>
            <dd className="gonavi-ai-editor-diag-model-cell">
              <OverflowValue
                text={displayModel}
                className="gonavi-ai-editor-diag-val is-mono is-accent"
              />
              {showMatchedSubName ? (
                <OverflowValue
                  text={matchedModelName}
                  className="gonavi-ai-editor-diag-sub"
                />
              ) : null}
            </dd>
          </div>
          <div className="gonavi-ai-editor-diag-row">
            <dt>{copy('ai_settings.provider.editor.diagnostics_context')}</dt>
            <dd className="gonavi-ai-editor-diag-inline">
              <span className="gonavi-ai-editor-diag-val is-mono">
                {contextLabel || '—'}
              </span>
              {contextFromModelsDev ? (
                <span className="gonavi-ai-editor-modelsdev-pill">models.dev</span>
              ) : null}
            </dd>
          </div>
          {!builtinAI ? (
            <div className="gonavi-ai-editor-diag-row">
              <dt>{copy('ai_settings.provider.editor.diagnostics_sql_completion')}</dt>
              <dd>
                <span
                  className={`gonavi-ai-editor-sql-pill${sqlCompletionEnabled ? ' is-on' : ' is-off'}`}
                >
                  {sqlCompletionEnabled ? <CheckOutlined aria-hidden="true" /> : null}
                  <span>
                    {copy(
                      sqlCompletionEnabled
                        ? 'ai_settings.provider.editor.diagnostics_sql_on'
                        : 'ai_settings.provider.editor.diagnostics_sql_off',
                    )}
                  </span>
                </span>
              </dd>
            </div>
          ) : null}
          {!builtinAI && totalModelCount > 0 ? (
            <div className="gonavi-ai-editor-diag-row">
              <dt>{copy('ai_settings.provider.editor.diagnostics_catalog')}</dt>
              <dd>
                <OverflowValue text={catalogSummary} className="gonavi-ai-editor-diag-val is-muted" />
              </dd>
            </div>
          ) : null}
        </dl>

        {!builtinAI ? (
          <div className="gonavi-ai-editor-readiness" data-testid="ai-provider-readiness">
            {usesLocalCLI ? (
              <span className="gonavi-ai-editor-ready-chip is-ready">
                <span className="gonavi-ai-editor-ready-dot" aria-hidden="true" />
                <span>{copy('ai_settings.provider.editor.badge_local_cli')}</span>
              </span>
            ) : (
              <>
                <span className={`gonavi-ai-editor-ready-chip${hasEndpointReady ? ' is-ready' : ' is-missing'}`}>
                  <span className="gonavi-ai-editor-ready-dot" aria-hidden="true" />
                  <span>{copy('ai_settings.provider.editor.ready_endpoint')}</span>
                </span>
                <span className={`gonavi-ai-editor-ready-chip${hasSecretReady ? ' is-ready' : ' is-missing'}`}>
                  <span className="gonavi-ai-editor-ready-dot" aria-hidden="true" />
                  <span>{copy('ai_settings.provider.editor.ready_secret')}</span>
                </span>
              </>
            )}
            <span className={`gonavi-ai-editor-ready-chip${hasModelReady ? ' is-ready' : ' is-missing'}`}>
              <span className="gonavi-ai-editor-ready-dot" aria-hidden="true" />
              <span>{copy('ai_settings.provider.editor.ready_model')}</span>
            </span>
          </div>
        ) : null}

        <AISettingsProviderTestResult
          variant="inspector"
          testStatus={testStatus}
          testResult={testResult}
          testing={testing}
          copy={copy}
          testAction={
            <Button
              size="middle"
              block
              className="gonavi-ai-editor-test-btn"
              icon={<ThunderboltOutlined />}
              onClick={onTestProvider}
              loading={testing}
              disabled={duplicateCLI}
            >
              {copy('ai_settings.action.test')}
            </Button>
          }
          saveAction={null}
        />
      </section>

      {!builtinAI ? (
        <section className="gonavi-ai-editor-security-card">
          <span className="gonavi-ai-editor-security-icon" aria-hidden="true">
            <KeyOutlined />
          </span>
          <p className="gonavi-ai-editor-security-copy">
            {copy(
              usesLocalCLI
                ? 'ai_settings.provider.editor.cli_security_hint'
                : 'ai_settings.provider.editor.keychain_hint',
            )}
          </p>
        </section>
      ) : null}
    </aside>
  );
};

export default AIProviderEditorInspector;
