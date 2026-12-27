import { describe, expect, it } from 'vitest';
import { decodeInspection } from './decode';
import { pluginPermissionText } from './permissionLabel';
import {
  collectActiveDataGridCellRenderers,
  collectActiveQueryEditorActions,
  collectActiveStatusBarWidgets,
} from './workbenchContributions';
import type { PluginStatus } from './types';

const makeInspection = (
  contributes: Record<string, unknown>,
  permissions: string[],
  window?: Record<string, unknown>,
) => ({
  manifest: {
    schemaVersion: 1,
    apiVersion: 1,
    id: 'com.gonavi.workbench',
    name: 'Workbench Suite',
    version: '1.0.0',
    permissions,
    backend: { default: { executable: 'bin/plugin' } },
    ...(window ? { window } : {}),
    contributes,
  },
  digest: 'b'.repeat(64),
  sourcePath: '/tmp/plugin',
  sizeBytes: 128,
});

describe('expanded workbench contributions and selectors', () => {
  it('decodes all 5 settings slots and rejects unknown slots', () => {
    const slots = [
      'appearance.background',
      'ai.providers.extra',
      'editor.formatting',
      'security.audit',
      'diagnostics.tools',
    ];
    const decoded = decodeInspection(makeInspection({
      pages: [{ id: 'p', title: 'P', body: { type: 'text', text: 'ok' } }],
      settingsSections: slots.map((slot, idx) => ({ id: `sec${idx}`, slot, page: 'p' })),
    }, ['ui.pages']));
    expect(decoded.manifest.contributes?.settingsSections).toHaveLength(5);

    expect(() => decodeInspection(makeInspection({
      pages: [{ id: 'p', title: 'P', body: { type: 'text', text: 'ok' } }],
      settingsSections: [{ id: 'bad', slot: 'editor.unknown', page: 'p' }],
    }, ['ui.pages']))).toThrow('plugin.error.invalid_response');

    // Empty settingsSections requires no ui.pages permission, and whitespace-only title is rejected.
    expect(decodeInspection(makeInspection({ settingsSections: [] }, [])).manifest.contributes?.settingsSections).toEqual([]);
    expect(() => decodeInspection(makeInspection({
      pages: [{ id: 'p', title: 'P', body: { type: 'text', text: 'ok' } }],
      settingsSections: [{ id: 'ws', slot: 'editor.formatting', page: 'p', title: '   ' }],
    }, ['ui.pages']))).toThrow('plugin.error.invalid_response');
  });

  it('decodes queryEditorActions, dataGridCellRenderers and statusBarWidgets with strict validation', () => {
    const baseContributes = {
      commands: [{ id: 'fmt', title: 'Format' }, { id: 'preview', title: 'Preview' }, { id: 'metrics', title: 'Metrics' }],
      pages: [{ id: 'dash', title: 'Dash', body: { type: 'text', text: 'ok' } }],
      queryEditorActions: [{
        id: 'format-sql',
        title: 'Format SQL',
        description: 'Formats selected query',
        command: 'fmt',
        dialects: ['mysql', 'postgres'],
        requireSelection: true,
        mode: 'replace-selection',
      }],
      dataGridCellRenderers: [{
        id: 'jwt',
        title: 'JWT Claims',
        command: 'preview',
        formatHints: ['jwt', 'application/json'],
      }],
      statusBarWidgets: [{
        id: 'qps',
        title: 'Live QPS',
        command: 'metrics',
        refreshSeconds: 10,
        target: { type: 'page', page: 'dash' },
        order: 5,
      }],
    };
    const perms = ['ui.pages', 'ui.editor-actions', 'ui.datagrid-renderers', 'ui.statusbar'];
    const result = decodeInspection(makeInspection(baseContributes, perms));
    expect(result.manifest.contributes?.queryEditorActions?.[0].id).toBe('format-sql');
    expect(result.manifest.contributes?.dataGridCellRenderers?.[0].id).toBe('jwt');
    expect(result.manifest.contributes?.statusBarWidgets?.[0].refreshSeconds).toBe(10);

    // Missing permission rejected.
    expect(() => decodeInspection(makeInspection(baseContributes, ['ui.pages']))).toThrow('plugin.error.invalid_response');

    // Out-of-range refreshSeconds rejected.
    expect(() => decodeInspection(makeInspection({
      ...baseContributes,
      statusBarWidgets: [{ id: 'qps', title: 'QPS', command: 'metrics', refreshSeconds: 4 }],
    }, perms))).toThrow('plugin.error.invalid_response');

    // Reserved dataSource command rejected.
    expect(() => decodeInspection(makeInspection({
      commands: [{ id: 'reservedCmd', title: 'Query', effect: 'read' }],
      dataSources: [{ id: 'src', name: 'Src', dialect: 'mysql', command: 'reservedCmd', readOnly: true }],
      queryEditorActions: [{ id: 'act', title: 'Act', command: 'reservedCmd' }],
    }, ['data.sources', 'ui.editor-actions']))).toThrow('plugin.error.invalid_response');
  });

  it('maps new permissions cleanly via pluginPermissionText', () => {
    for (const [perm, key] of [
      ['ui.editor-actions', 'plugin.permission.editor_actions'],
      ['ui.datagrid-renderers', 'plugin.permission.datagrid_renderers'],
      ['ui.statusbar', 'plugin.permission.ui_statusbar'],
    ] as const) {
      expect(pluginPermissionText(perm, (k) => k)).toBe(`${key} (${perm})`);
    }
  });

  it('collects active contributions only from running, enabled plugins with matching permissions', () => {
    const runningPlugin: PluginStatus = {
      manifest: {
        schemaVersion: 1,
        apiVersion: 1,
        id: 'com.gonavi.alpha',
        name: 'Alpha',
        version: '1.0.0',
        permissions: ['ui.editor-actions', 'ui.datagrid-renderers', 'ui.statusbar'],
        contributes: {
          queryEditorActions: [
            { id: 'pg-only', title: 'PG Explain', command: 'explain', dialects: ['postgres'] },
            { id: 'any-sql', title: 'Minify', command: 'minify' },
          ],
          dataGridCellRenderers: [
            { id: 'jwt', title: 'JWT', command: 'jwt', formatHints: ['jwt'] },
          ],
          statusBarWidgets: [
            { id: 'second', title: 'Second', command: 'c2', order: 20 },
            { id: 'first', title: 'First', command: 'c1', refreshSeconds: 15, order: -5 },
          ],
        },
      },
      digest: 'a'.repeat(64),
      state: 'running',
      desiredEnabled: true,
      generation: 3,
      installedAt: 'now',
    };
    const stoppedPlugin: PluginStatus = { ...runningPlugin, state: 'disabled', desiredEnabled: false };

    expect(collectActiveQueryEditorActions([runningPlugin, stoppedPlugin], 'mysql').map((e) => e.action.id)).toEqual(['any-sql']);
    expect(collectActiveQueryEditorActions([runningPlugin], 'postgres').map((e) => e.action.id)).toEqual(['pg-only', 'any-sql']);
    expect(collectActiveDataGridCellRenderers([runningPlugin]).map((e) => e.renderer.id)).toEqual(['jwt']);
    expect(collectActiveDataGridCellRenderers([runningPlugin], 'xml')).toHaveLength(0);

    const widgets = collectActiveStatusBarWidgets([runningPlugin, stoppedPlugin]);
    expect(widgets.map((w) => [w.widget.id, w.refreshSeconds])).toEqual([
      ['first', 15],
      ['second', 30],
    ]);
  });
});
