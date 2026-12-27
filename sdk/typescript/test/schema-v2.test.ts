import { describe, expect, it } from 'vitest';
import { parseManifest } from '../src/manifestParse.js';
import { validatePages } from '../src/pagesDeclaration.js';
import type { Manifest, UINode } from '../src/types.js';

describe('schema v2 declarative UI and workbench contributions', () => {
  it('parses and validates all rich v2 UINode types and new contributions', () => {
    const richBody: UINode = {
      type: 'section',
      title: 'Cluster Health',
      text: 'Live overview',
      children: [
        {
          type: 'split',
          children: [
            {
              type: 'card',
              title: 'Primary',
              badge: 'Online',
              tone: 'success',
              children: [
                { type: 'stat', title: 'TPS', value: '9,420', text: 'steady', tone: 'info' },
                { type: 'badge', title: 'Leader', tone: 'success' },
                { type: 'progress', title: 'CPU', percent: 42, tone: 'warning' },
                { type: 'alert', title: 'Notice', text: 'Read-only window', tone: 'info', confirm: 'Ack' },
                { type: 'button', title: 'Reload', command: 'run', tone: 'danger', confirm: 'Reload now?' },
              ],
            },
            {
              type: 'tabs',
              children: [
                {
                  type: 'collapsible',
                  title: 'Details',
                  badge: '4',
                  defaultOpen: true,
                  children: [
                    { type: 'key-value', title: 'Vars', items: [{ label: 'max_connections', value: '500', mono: true }] },
                    { type: 'code', title: 'SQL', text: 'SELECT 1;', language: 'sql' },
                    { type: 'diff', title: 'Migration', before: 'INT', after: 'BIGINT', language: 'sql' },
                    { type: 'log', title: 'Events', lines: ['[ok] started'] },
                    { type: 'empty', title: 'No errors', text: 'Clean run' },
                  ],
                },
                {
                  type: 'form',
                  title: 'Configure',
                  badge: 'Apply',
                  command: 'apply',
                  confirm: 'Apply config?',
                  arguments: { env: 'staging' },
                  fields: [
                    { name: 'host', label: 'Host', kind: 'text', placeholder: 'localhost', defaultValue: '127.0.0.1' },
                    { name: 'port', label: 'Port', kind: 'number', defaultValue: 5432 },
                    { name: 'ssl', label: 'SSL Mode', kind: 'select', defaultValue: 'require', options: [{ label: 'Require', value: 'require' }] },
                    { name: 'readonly', label: 'Read Only', kind: 'switch', defaultValue: false },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };

    const manifest: Manifest = {
      schemaVersion: 1,
      apiVersion: 1,
      id: 'com.gonavi.v2',
      name: 'V2 Suite',
      version: '1.0.0',
      permissions: ['ui.pages', 'ui.editor-actions', 'ui.datagrid-renderers', 'ui.statusbar'],
      backend: { default: { executable: 'bin/plugin' } },
      contributes: {
        commands: [
          { id: 'run', title: 'Run' },
          { id: 'apply', title: 'Apply' },
        ],
        pages: [{ id: 'overview', title: 'Overview', body: richBody }],
        settingsSections: [
          { id: 'ai-extra', slot: 'ai.providers.extra', page: 'overview' },
          { id: 'fmt', slot: 'editor.formatting', page: 'overview' },
          { id: 'audit', slot: 'security.audit', page: 'overview' },
          { id: 'diag', slot: 'diagnostics.tools', page: 'overview' },
        ],
        queryEditorActions: [{
          id: 'format-sql',
          title: 'Format SQL',
          command: 'run',
          dialects: ['postgres'],
          requireSelection: true,
          mode: 'replace-selection',
        }],
        dataGridCellRenderers: [{
          id: 'jwt-preview',
          title: 'JWT Preview',
          command: 'run',
          formatHints: ['jwt', 'json'],
        }],
        statusBarWidgets: [{
          id: 'lag',
          title: 'Lag',
          command: 'run',
          refreshSeconds: 15,
          target: { type: 'page', page: 'overview' },
          order: 5,
        }],
      },
    };

    const parsed = parseManifest(manifest);
    expect(parsed.contributes?.queryEditorActions).toHaveLength(1);
    expect(parsed.contributes?.dataGridCellRenderers).toHaveLength(1);
    expect(parsed.contributes?.statusBarWidgets).toHaveLength(1);
    expect(() => validatePages(parsed)).not.toThrow();

    // Also accepts defaultBaseUrl on aiProviders and rejects view on keybinding target.
    expect(parseManifest({
      ...manifest,
      permissions: [...manifest.permissions, 'ai.providers'],
      contributes: {
        ...manifest.contributes,
        aiProviders: [{
          id: 'openai',
          name: 'OpenAI',
          command: 'run',
          defaultBaseUrl: 'https://api.openai.com/v1',
          supportsTools: true,
          supportsImages: false,
          models: [{ id: 'gpt-4o', name: 'GPT-4o', contextWindow: 128000, maxOutputTokens: 4096 }],
        }],
      },
    }).contributes?.aiProviders?.[0].defaultBaseUrl).toBe('https://api.openai.com/v1');

    expect(() => parseManifest({
      ...manifest,
      contributes: {
        keybindings: [{ id: 'kb', title: 'KB', keys: 'CmdOrCtrl+K', target: { type: 'page', page: 'overview', view: 'bad' } }],
      },
    })).toThrow(/unknown manifest field/);
  });

  it('rejects unknown nested keys and invalid v2 page nodes', () => {
    expect(() => parseManifest({
      schemaVersion: 1, apiVersion: 1, id: 'com.gonavi.v2', name: 'V2', version: '1.0.0', permissions: [],
      contributes: { queryEditorActions: [{ id: 'a', title: 'A', command: 'c', unknownKey: true }] },
    })).toThrow(/unknown manifest field/);

    expect(() => parseManifest({
      schemaVersion: 1, apiVersion: 1, id: 'com.gonavi.v2', name: 'V2', version: '1.0.0', permissions: [],
      contributes: { panels: [{ id: 'p', title: 'P', body: { type: 'key-value', items: [{ label: 'k', value: 'v', extra: 1 }] } }] },
    })).toThrow(/unknown manifest field/);

    const base = (): Manifest => ({
      schemaVersion: 1, apiVersion: 1, id: 'com.gonavi.v2', name: 'V2', version: '1.0.0',
      permissions: ['ui.pages'],
      contributes: { commands: [{ id: 'run', title: 'Run' }] },
    });

    const badSplit = base();
    badSplit.contributes!.pages = [{ id: 'p', title: 'P', body: { type: 'split', children: [] } }];
    expect(() => validatePages(badSplit)).toThrow(/split/);

    const badProgress = base();
    badProgress.contributes!.pages = [{ id: 'p', title: 'P', body: { type: 'progress', percent: 150 } }];
    expect(() => validatePages(badProgress)).toThrow(/progress/);

    const badForm = base();
    badForm.contributes!.pages = [{ id: 'p', title: 'P', body: { type: 'form', command: 'missing', fields: [] } }];
    expect(() => validatePages(badForm)).toThrow(/undeclared command/);
  });
});
