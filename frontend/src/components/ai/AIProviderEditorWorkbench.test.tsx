import React from 'react';
import { Form } from 'antd';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';

import type { AIProviderConfig } from '../../types';
import { I18nProvider } from '../../i18n/provider';
import { buildOverlayWorkbenchTheme } from '../../utils/overlayWorkbenchTheme';
import { indexModelCatalog } from '../../utils/modelsDevCatalog';
import { setSqlAiCompletionEnabled } from '../../utils/sqlAiCompletionEnabled';
import AIProviderEditorInspector from './AIProviderEditorInspector';
import AISettingsProvidersSection from './AISettingsProvidersSection';

const editorCss = [
  readFileSync(new URL('./AIProviderEditorWorkbench.css', import.meta.url), 'utf8'),
  readFileSync(new URL('./AIProviderEditorInspector.css', import.meta.url), 'utf8'),
].join('\n');
const overlayTheme = buildOverlayWorkbenchTheme(false);

const presets: React.ComponentProps<typeof AISettingsProvidersSection>['providerPresets'] = [
  { key: 'openai', backendType: 'openai', label: 'OpenAI', icon: <span>O</span>, desc: 'GPT', defaultBaseUrl: 'https://api.openai.com/v1', models: ['gpt-6.1-sol'] },
  { key: 'custom', backendType: 'custom', label: 'Custom', icon: <span>C</span>, desc: 'Custom API', defaultBaseUrl: '' },
];

const sampleProvider: AIProviderConfig = {
  id: 'provider-openai',
  name: 'OpenAI Prod',
  type: 'openai',
  apiKey: '',
  baseUrl: 'https://api.openai.com/v1',
  model: 'claude-sonnet-4-5',
  maxTokens: 4096,
  temperature: 0.7,
};

afterEach(() => {
  setSqlAiCompletionEnabled(true);
});

describe('AIProviderEditorWorkbench (Proposal B)', () => {
  it('renders the split editor header, structured cards, right diagnostics inspector, and sticky footer', () => {
    const Harness = () => {
      const [form] = Form.useForm();
      return (
        <I18nProvider preference="en-US" systemLanguages={['en-US']} onPreferenceChange={() => {}}>
          <AISettingsProvidersSection
            providers={[sampleProvider]}
            activeProviderId="provider-openai"
            editingProvider={sampleProvider}
            isEditing
            form={form}
            providerPresets={presets}
            watchedPresetKey="openai"
            watchedApiFormat="openai"
            loading={false}
            testing={false}
            testStatus="idle"
            primaryPasswordVisible={false}
            darkMode={false}
            overlayTheme={overlayTheme}
            cardBg="#fff"
            cardBorder="rgba(0,0,0,0.08)"
            onPrimaryPasswordVisibleChange={() => {}}
            resolveProviderPreset={() => ({ key: 'openai', label: 'OpenAI', icon: <span>O</span> })}
            resolvePresetByKey={(key) => presets.find((item) => item.key === key) || presets[0]}
            onAddProvider={() => {}}
            onEditProvider={() => {}}
            onDeleteProvider={() => {}}
            onSetActiveProvider={() => {}}
            onCancelEdit={() => {}}
            onPresetChange={() => {}}
            onAuthModeChange={() => {}}
            onTestProvider={() => {}}
            onSaveProvider={() => {}}
            onSyncProviderModels={async () => ['claude-sonnet-4-5']}
            dirty
          />
        </I18nProvider>
      );
    };

    const markup = renderToStaticMarkup(<Harness />);
    expect(markup).toContain('data-testid="ai-provider-editor-workbench"');
    expect(markup).toContain('data-testid="ai-provider-diagnostics-inspector"');
    expect(markup).toContain('Back to directory');
    expect(markup).toContain('Endpoint &amp; credentials');
    expect(markup).toContain('Models &amp; SQL auto-completion');
    expect(markup).toContain('Connection diagnostics');
    expect(markup).toContain('gonavi-ai-editor-mode-switch');
    expect(markup).toContain('Unsaved draft');
    expect(markup).toContain('local system keychain');
  });

  it('displays models.dev matched name, context tier badge, and SQL completion state in the diagnostics inspector', () => {
    setSqlAiCompletionEnabled(false);
    const catalog = indexModelCatalog([
      { id: 'claude-sonnet-4-5', name: 'Claude Sonnet 4.5', contextWindow: 200_000 },
    ]);
    const entry = catalog.get('claude-sonnet-4-5')!;
    const markup = renderToStaticMarkup(
      <AIProviderEditorInspector
        protocolLabel="OpenAI Chat Completions"
        modelId="anthropic/claude-sonnet-4-5"
        matchedModelName={entry.name}
        contextLabel="200K"
        contextFromModelsDev
        modelsDevAvailable
        modelsDevMatchedCount={1}
        totalModelCount={2}
        enabledModelCount={2}
        usesLocalCLI={false}
        builtinAI={false}
        testing={false}
        duplicateCLI={false}
        testStatus="idle"
        testResult={null}
        onTestProvider={() => {}}
        copy={(key, params) => {
          if (key === 'ai_settings.provider.editor.models_dev_count') {
            return `models.dev matched ${params?.matched}/${params?.total}`;
          }
          if (key === 'ai_settings.provider.editor.diagnostics_sql_off') return 'Disabled';
          return key;
        }}
      />,
    );

    expect(markup).toContain('anthropic/claude-sonnet-4-5');
    expect(markup).toContain('Claude Sonnet 4.5');
    expect(markup).toContain('200K');
    expect(markup).toContain('models.dev');
    expect(markup).toContain('models.dev matched 1/2');
    expect(markup).toContain('Disabled');
  });

  it('keeps Liquid Glass opt-in behind body[data-liquid-glass="on"] with zero nested blur or transition:all', () => {
    const stripped = editorCss.replace(/\/\*[\s\S]*?\*\//g, '');
    expect(stripped).toContain('body[data-liquid-glass="on"]');
    expect(stripped).not.toMatch(/backdrop-filter/i);
    expect(stripped).not.toMatch(/transition\s*:\s*all\b/i);
    expect(stripped).not.toContain('background: var(--gn-bg-panel);');
  });
});
