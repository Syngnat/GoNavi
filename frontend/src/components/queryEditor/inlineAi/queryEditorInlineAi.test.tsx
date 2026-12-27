import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_SHORTCUT_OPTIONS,
  findEnabledActionConflicts,
  normalizeShortcutCombo,
  SHORTCUT_ACTION_META,
} from '../../../utils/shortcuts';
import { QueryEditorExecutionErrorCard } from '../QueryEditorExecutionErrorCard';
import {
  buildInlineErrorFixInstruction,
  buildInlineRewriteInstruction,
  INLINE_ERROR_PATCH_REQUEST_EVENT,
} from './queryEditorInlineAiBridge';
import {
  computeSqlLineDiff,
  resolveErrorStatementTargetFromText,
  resolveInlineAiTargetFromText,
} from './queryEditorLineDiff';
import { QueryEditorInlineAiWidget } from './QueryEditorInlineAiWidget';

describe('Phase 4 QueryEditor Inline AI & Error Patch', () => {
  it('registers inlineAiRewrite on Cmd/Ctrl+K scoped to queryEditor without conflicting focusSidebarSearch', () => {
    expect(DEFAULT_SHORTCUT_OPTIONS.inlineAiRewrite).toEqual({
      mac: { combo: 'Meta+K', enabled: true },
      windows: { combo: 'Ctrl+K', enabled: true },
    });
    expect(SHORTCUT_ACTION_META.inlineAiRewrite).toMatchObject({
      scope: 'queryEditor',
      allowInEditable: true,
    });
    for (const platform of ['mac', 'windows'] as const) {
      expect(findEnabledActionConflicts(
        DEFAULT_SHORTCUT_OPTIONS,
        'inlineAiRewrite',
        normalizeShortcutCombo(DEFAULT_SHORTCUT_OPTIONS.inlineAiRewrite[platform].combo),
        platform,
      )).toEqual([]);
      expect(findEnabledActionConflicts(
        DEFAULT_SHORTCUT_OPTIONS,
        'focusSidebarSearch',
        normalizeShortcutCombo(DEFAULT_SHORTCUT_OPTIONS.focusSidebarSearch[platform].combo),
        platform,
      )).toEqual([]);
    }
  });

  it('computes accurate LCS line-by-line added, removed, and context diff summaries', () => {
    const before = [
      'SELECT id, name',
      'FROM users',
      'WHERE status = 1;',
    ].join('\n');
    const after = [
      'SELECT id, name, created_at',
      'FROM users',
      'WHERE status = 1',
      'ORDER BY created_at DESC',
      'LIMIT 20;',
    ].join('\n');

    const diff = computeSqlLineDiff(before, after);
    expect(diff.hasChanges).toBe(true);
    expect(diff.removedCount).toBe(2);
    expect(diff.addedCount).toBe(4);
    expect(diff.lines.some((l) => l.kind === 'context' && l.text === 'FROM users')).toBe(true);
    expect(diff.lines.some((l) => l.kind === 'added' && l.text === 'LIMIT 20;')).toBe(true);
  });

  it('resolves selection, current statement, and error-line statement spans accurately', () => {
    const multiSql = [
      'SELECT * FROM accounts;',
      '',
      'SELECT id, total',
      'FROM orders',
      'WHERE invalid_col = 42;',
    ].join('\n');

    const stmtTarget = resolveInlineAiTargetFromText(multiSql, 4, 3, null, '');
    expect(stmtTarget.mode).toBe('statement');
    expect(stmtTarget.originalText).toContain('FROM orders');
    expect(stmtTarget.range.startLineNumber).toBe(3);
    expect(stmtTarget.range.endLineNumber).toBe(5);

    const errTarget = resolveErrorStatementTargetFromText(multiSql, 'ERROR at line 5: Unknown column invalid_col');
    expect(errTarget.originalText).toContain('WHERE invalid_col = 42;');
    expect(errTarget.range.startLineNumber).toBe(3);
  });

  it('builds rewrite and error-fix prompts and renders inline diff widget + error card button', () => {
    const rewritePrompt = buildInlineRewriteInstruction({
      instruction: 'add limit 10',
      originalText: 'SELECT * FROM users',
    });
    expect(rewritePrompt).toContain('<target_query>');
    expect(rewritePrompt).toContain('add limit 10');

    const fixPrompt = buildInlineErrorFixInstruction({
      failingSql: 'SELEC * FROM users',
      errorText: 'syntax error near SELEC',
      dialect: 'postgresql',
    });
    expect(fixPrompt).toContain('<failing_statement>');
    expect(fixPrompt).toContain('postgresql');

    const diff = computeSqlLineDiff('SELEC * FROM users;', 'SELECT * FROM users;');
    const widgetRef = { current: null };
    const widgetHtml = renderToStaticMarkup(
      <QueryEditorInlineAiWidget
        widgetRootRef={widgetRef}
        open
        darkMode={false}
        source="error-fix"
        targetMode="statement"
        shortcutLabel="Ctrl+K"
        instruction=""
        generating={false}
        statusError=""
        diffSummary={diff}
        onInstructionChange={() => {}}
        onSubmit={() => {}}
        onAccept={() => {}}
        onAcceptAndRerun={() => {}}
        onReject={() => {}}
      />,
    );
    expect(widgetHtml).toContain('data-testid="query-inline-ai-widget"');
    expect(widgetHtml).toContain('+1');
    expect(widgetHtml).toContain('-1');
    expect(widgetHtml).toContain('SELECT * FROM users;');

    const onDiagnose = vi.fn();
    let capturedDetail: unknown = null;
    const prevWindow = globalThis.window;
    const mockTarget = new EventTarget();
    mockTarget.addEventListener(INLINE_ERROR_PATCH_REQUEST_EVENT, (ev) => {
      capturedDetail = (ev as CustomEvent).detail;
    });
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        dispatchEvent: (ev: Event) => mockTarget.dispatchEvent(ev),
      },
    });
    try {
      const errorHtml = renderToStaticMarkup(
        <QueryEditorExecutionErrorCard
          error="LINE 2: column foo does not exist"
          darkMode={false}
          onDiagnose={onDiagnose}
        />,
      );
      expect(errorHtml).toContain('gn-query-execution-error-inline-fix');
      expect(capturedDetail).toBeNull();
    } finally {
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        value: prevWindow,
      });
    }
  });
});
