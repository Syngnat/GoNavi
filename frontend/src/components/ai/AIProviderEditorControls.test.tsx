import React from 'react';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@ant-design/icons', () => Object.fromEntries([
  'CheckOutlined', 'CloseOutlined', 'DownOutlined', 'PlusOutlined', 'SearchOutlined',
].map((name) => [name, () => <i aria-hidden="true" />])));

vi.mock('antd', () => ({
  Button: ({
    children,
    icon,
    type: _buttonType,
    size: _size,
    ...props
  }: React.ButtonHTMLAttributes<HTMLButtonElement> & { icon?: React.ReactNode; size?: string }) => (
    <button {...props}>{icon}{children}</button>
  ),
  Input: ({
    allowClear: _allowClear,
    prefix: _prefix,
    size: _size,
    ...props
  }: Omit<React.InputHTMLAttributes<HTMLInputElement>, 'size' | 'prefix'> & {
    allowClear?: boolean;
    prefix?: React.ReactNode;
    size?: string;
  }) => <input {...props} />,
  Tooltip: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));

import { t as catalogTranslate } from '../../i18n/catalog';
import { indexModelCatalog } from '../../utils/modelsDevCatalog';
import AIProviderContextTierSwitch from './AIProviderContextTierSwitch';
import AIProviderCompletionModelBubbles from './AIProviderCompletionModelBubbles';
import AIProviderExtraBodyEditor from './AIProviderExtraBodyEditor';

const controlsCss = readFileSync(new URL('./AIProviderEditorControls.css', import.meta.url), 'utf8');
const liquidGlassCss = readFileSync(new URL('../../styles/motion/liquidGlassControls.css', import.meta.url), 'utf8');
const aiCssFiles = [
  ['AIProviderEditorControls.css', controlsCss],
  ['AIProviderDirectoryGallery.css', readFileSync(new URL('./AIProviderDirectoryGallery.css', import.meta.url), 'utf8')],
  ['AIProviderEditorInspector.css', readFileSync(new URL('./AIProviderEditorInspector.css', import.meta.url), 'utf8')],
  ['AIProviderModelBubblePicker.css', readFileSync(new URL('./AIProviderModelBubblePicker.css', import.meta.url), 'utf8')],
  ['AIProviderEditorWorkbench.css', readFileSync(new URL('./AIProviderEditorWorkbench.css', import.meta.url), 'utf8')],
] as const;
const copy = (key: string, params?: Record<string, string | number>) => catalogTranslate('en-US', key, params);

describe('AIProviderEditorControls', () => {
  it('renders context window tiers as a sliding segmented radio group with default badge', () => {
    const markup = renderToStaticMarkup(
      <AIProviderContextTierSwitch
        value={0}
        options={[1_050_000, 1_000_000, 500_000, 200_000, 128_000]}
        defaultWindow={1_050_000}
        ariaLabel="Context window"
        defaultTagLabel="Default"
      />,
    );
    expect(markup).toContain('role="radiogroup"');
    expect(markup).toContain('gonavi-ai-context-tier-switch');
    expect(markup).toContain('Default');
    expect(markup).toContain('1M');
    expect(markup).toContain('500k');
    expect(markup).toContain('128k');
    expect(markup).not.toContain('<select');
  });

  it('renders inline completion models as bubbles with follow-chat first and capability badges', () => {
    const catalog = indexModelCatalog([
      { id: 'gpt-6.3-astra', name: 'GPT-6.3 Astra', contextWindow: 1_050_000, reasoning: true, multimodal: true },
      { id: 'gpt-5.4-mini', name: 'GPT-5.4 mini', contextWindow: 400_000, reasoning: true },
    ]);
    const markup = renderToStaticMarkup(
      <AIProviderCompletionModelBubbles
        value=""
        options={[
          { value: 'gpt-6.3-astra', label: 'GPT-6.3 Astra' },
          { value: 'gpt-5.4-mini', label: 'GPT-5.4 mini' },
        ]}
        catalog={catalog}
        followChatLabel="Follow chat model"
        copy={copy}
      />,
    );
    expect(markup).toContain('Follow chat model');
    expect(markup).toContain('GPT-6.3 Astra');
    expect(markup).toContain('GPT-5.4 mini');
    expect(markup).toContain('Reasoning');
    expect(markup).toContain('Multimodal');
    expect(markup).toContain('1M');
    expect(markup).not.toContain('<select');
  });

  it('renders collapsed add trigger when extra body is empty and JSON editor when populated', () => {
    const collapsed = renderToStaticMarkup(
      <AIProviderExtraBodyEditor
        value=""
        addLabel="Add request body"
        formatLabel="Format"
        clearLabel="Clear"
        validLabel="Valid JSON"
        placeholder='{"enable_thinking": false}'
        ariaLabel="Custom request body"
      />,
    );
    expect(collapsed).toContain('Add request body');
    expect(collapsed).not.toContain('<textarea');

    const expanded = renderToStaticMarkup(
      <AIProviderExtraBodyEditor
        value='{"enable_thinking": false}'
        addLabel="Add request body"
        formatLabel="Format"
        clearLabel="Clear"
        validLabel="Valid JSON"
        placeholder='{"enable_thinking": false}'
        ariaLabel="Custom request body"
      />,
    );
    expect(expanded).toContain('Valid JSON');
    expect(expanded).toContain('Format');
    expect(expanded).toContain('Clear');
    expect(expanded).toContain('<textarea');
  });

  it('keeps Liquid Glass opt-in behind body[data-liquid-glass="on"] with canonical tokens and motion degradation', () => {
    const definedGlassTokens = new Set(
      Array.from(liquidGlassCss.matchAll(/(--gn-glass-[a-z0-9-]+)\s*:/gi), (match) => match[1]),
    );
    expect(definedGlassTokens.size).toBeGreaterThan(0);

    for (const [filename, rawCss] of aiCssFiles) {
      const stripped = rawCss.replace(/\/\*[\s\S]*?\*\//g, '');
      expect(stripped, filename).not.toMatch(/backdrop-filter/i);
      expect(stripped, filename).not.toMatch(/transition\s*:\s*all\b/i);
      expect(stripped, filename).not.toContain('background: var(--gn-bg-panel);');
      expect(stripped, filename).not.toContain('gn-low-spec-runtime');
      expect(stripped, filename).not.toMatch(/color-mix\([^)]*var\(--gn-glass-bg-/i);
      expect(stripped, filename).not.toContain('.gonavi-ai-editor-quick-');

      const referencedGlassTokens = Array.from(
        stripped.matchAll(/var\(\s*(--gn-glass-[a-z0-9-]+)/gi),
        (match) => match[1],
      );
      for (const token of referencedGlassTokens) {
        expect(definedGlassTokens.has(token), `${filename} references undefined token ${token}`).toBe(true);
      }
    }

    const strippedControls = controlsCss.replace(/\/\*[\s\S]*?\*\//g, '');
    expect(strippedControls).toContain('body[data-liquid-glass="on"]');
    expect(strippedControls).toContain('body.gn-low-spec');
    expect(strippedControls).toContain('@media (prefers-reduced-motion: reduce)');
  });

  it('handles mounted interactions for context tier switch, completion bubbles, and extra body editor', async () => {
    const onTierChange = vi.fn();
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
      renderer = create(
        <AIProviderContextTierSwitch
          value={0}
          options={[1_050_000, 500_000, 128_000]}
          defaultWindow={1_050_000}
          ariaLabel="Context window"
          defaultTagLabel="Default"
          onChange={onTierChange}
        />,
      );
    });
    const tierButtons = renderer!.root.findAll((node) => node.type === 'button' && node.props.role === 'radio');
    expect(tierButtons).toHaveLength(3);
    await act(async () => { tierButtons[1].props.onClick(); });
    expect(onTierChange).toHaveBeenCalledWith(500_000);
    await act(async () => {
      renderer!.update(
        <AIProviderContextTierSwitch
          value={500_000}
          options={[1_050_000, 500_000, 128_000]}
          defaultWindow={1_050_000}
          ariaLabel="Context window"
          defaultTagLabel="Default"
          onChange={onTierChange}
        />,
      );
    });
    const updatedTierButtons = renderer!.root.findAll((node) => node.type === 'button' && node.props.role === 'radio');
    await act(async () => { updatedTierButtons[0].props.onClick(); });
    expect(onTierChange).toHaveBeenCalledWith(0);
    await act(async () => { renderer!.unmount(); });

    const onCompletionChange = vi.fn();
    await act(async () => {
      renderer = create(
        <AIProviderCompletionModelBubbles
          value=""
          options={[{ value: 'gpt-6.3-astra', label: 'GPT-6.3 Astra' }]}
          followChatLabel="Follow chat model"
          copy={copy}
          onChange={onCompletionChange}
        />,
      );
    });
    const modelBtn = renderer!.root.findByProps({ 'data-completion-model-id': 'gpt-6.3-astra' });
    await act(async () => { modelBtn.props.onClick(); });
    expect(onCompletionChange).toHaveBeenCalledWith('gpt-6.3-astra');
    const followBtn = renderer!.root.findByProps({ 'data-completion-model-id': '' });
    await act(async () => { followBtn.props.onClick(); });
    expect(onCompletionChange).toHaveBeenCalledWith('');
    await act(async () => { renderer!.unmount(); });

    const onBodyChange = vi.fn();
    const StatefulExtraBody = ({ editorKey }: { editorKey: string }) => {
      const [val, setVal] = React.useState('');
      return (
        <AIProviderExtraBodyEditor
          key={editorKey}
          value={val}
          onChange={(next) => { setVal(next); onBodyChange(next); }}
          addLabel="Add request body"
          formatLabel="Format"
          clearLabel="Clear"
          validLabel="Valid JSON"
          placeholder='{"enable_thinking": false}'
          ariaLabel="Custom request body"
        />
      );
    };
    await act(async () => {
      renderer = create(<StatefulExtraBody editorKey="scope-a" />);
    });
    const addBtn = renderer!.root.findByType('button');
    await act(async () => { addBtn.props.onClick(); });
    const textarea = renderer!.root.findByType('textarea');
    await act(async () => { textarea.props.onChange({ target: { value: '{"enable_thinking":false}' } }); });
    const formatBtn = renderer!.root.findAllByType('button').find((btn) =>
      String(btn.props.className || '').includes('gonavi-ai-extra-body-tool-btn')
      && !String(btn.props.className || '').includes('is-clear'),
    )!;
    await act(async () => { formatBtn.props.onClick(); });
    expect(onBodyChange).toHaveBeenLastCalledWith('{\n  "enable_thinking": false\n}');
    const clearBtn = renderer!.root.findAllByType('button').find((btn) =>
      String(btn.props.className || '').includes('is-clear'),
    )!;
    await act(async () => { clearBtn.props.onClick(); });
    expect(onBodyChange).toHaveBeenLastCalledWith('');
    // Collapsed again after clear, and remounting with a new key starts collapsed.
    expect(renderer!.root.findAllByType('textarea')).toHaveLength(0);
    await act(async () => { renderer!.update(<StatefulExtraBody editorKey="scope-b" />); });
    expect(renderer!.root.findAllByType('textarea')).toHaveLength(0);
    await act(async () => { renderer!.unmount(); });
  });
});
