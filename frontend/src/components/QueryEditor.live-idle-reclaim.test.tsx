import React from 'react';
import { act, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import QueryEditor from './QueryEditor';
import { reclaimFrontendMemoryOnIdle } from '../utils/frontendIdleMemoryReclaim';
import {
  clearQueryEditorResultSession,
  peekQueryEditorResultSession,
} from '../utils/queryEditorResultSessionCache';
import { setQueryEditorPendingResultChanges } from './queryEditor/queryEditorPendingResultChanges';
import {
  backendApp,
  dataGridState,
  editorState,
  storeState,
} from './queryEditorResultsAndDropTestState';
import {
  create,
  createTab,
  findButton,
} from './queryEditorResultsAndDropTestHelpers';
import {
  setUpQueryEditorResultsAndDropTest,
  tearDownQueryEditorResultsAndDropTest,
} from './queryEditorResultsAndDropTestHooks';

vi.mock('../store', async (importOriginal) => (await import('./queryEditorResultsAndDropTestState')).mockModule1(importOriginal));
vi.mock('../../wailsjs/go/app/App', async () => (await import('./queryEditorResultsAndDropTestState')).mockModule2());
vi.mock('../utils/nativeDetachedWindowHost', async () => (await import('./queryEditorResultsAndDropTestState')).mockModule3());
vi.mock('../utils/autoFetchVisibility', async () => (await import('./queryEditorResultsAndDropTestState')).mockModule4());
vi.mock('@monaco-editor/react', async () => (await import('./queryEditorResultsAndDropTestState')).mockModule5());
vi.mock('./DataGrid', async () => (await import('./queryEditorResultsAndDropTestState')).mockModule6());
vi.mock('./resultDiff/ResultDiffWizard', async () => (await import('./queryEditorResultsAndDropTestState')).mockModule7());
vi.mock('./resultDiff/ViewDataVerifyWizard', async () => (await import('./queryEditorResultsAndDropTestState')).mockModule8());
vi.mock('./LogPanel', async () => (await import('./queryEditorResultsAndDropTestState')).mockModule9());
vi.mock('./DetachDragPreview', async () => (await import('./queryEditorResultsAndDropTestState')).mockModule10());
vi.mock('@ant-design/icons', async () => (await import('./queryEditorResultsAndDropTestState')).mockModule11());
vi.mock('antd', async () => (await import('./queryEditorResultsAndDropTestState')).mockModule12());

const FLUSH_PROMISES = async () => {
  for (let index = 0; index < 10; index += 1) {
    await Promise.resolve();
  }
  await new Promise((resolve) => setTimeout(resolve, 0));
};

const resultTabLabels = (renderer: ReactTestRenderer) => (
  renderer.root.findAll((node) => node.props?.['data-query-result-tab'] === 'true')
);

const runQuery = async (renderer: ReactTestRenderer, lineText: string) => {
  editorState.position = { lineNumber: 1, column: lineText.length + 1 };
  editorState.selection = null;
  await act(async () => {
    const runButton = findButton(renderer, '运行');
    runButton.props.onMouseDown?.({ preventDefault: vi.fn() });
    await runButton.props.onClick();
  });
  await act(FLUSH_PROMISES);
};

describe('QueryEditor mounted live deep-idle result reclaim', () => {
  beforeEach(setUpQueryEditorResultsAndDropTest);
  afterEach(() => {
    setQueryEditorPendingResultChanges('tab-1', false);
    clearQueryEditorResultSession('tab-1');
    delete (storeState as any).tabs;
    delete (storeState as any).detachedWorkbenchWindows;
    delete (storeState as any).detachedQueryResultWindows;
    tearDownQueryEditorResultsAndDropTest();
  });

  it('reclaims clean hidden QueryEditor resultSets and unmounts DataGrid on deep idle without re-saving rows on unmount', async () => {
    const tab = createTab({ id: 'tab-1', query: 'select id from users;', resultPanelVisible: true });
    (storeState as any).tabs = [tab];
    storeState.activeTabId = 'tab-1';
    backendApp.DBQueryMulti.mockResolvedValueOnce({
      success: true,
      data: [{
        columns: ['id'],
        rows: Array.from({ length: 25 }, (_, i) => ({ id: i + 1 })),
      }],
    });
    const savedViewState = { cursorState: [{ position: { lineNumber: 1, column: 8 } }], scrollTop: 128 };
    (editorState.editor as any).saveViewState = vi.fn(() => savedViewState);

    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<QueryEditor tab={tab} isActive />);
    });

    await runQuery(renderer, 'select id from users;');
    expect(resultTabLabels(renderer)).toHaveLength(1);
    expect(dataGridState.latestProps?.data).toHaveLength(25);

    // Switch away to another tab so this QueryEditor stays mounted but hidden.
    storeState.activeTabId = 'tab-other';
    await act(async () => {
      renderer.update(<QueryEditor tab={tab} isActive={false} />);
    });

    let deepStats!: ReturnType<typeof reclaimFrontendMemoryOnIdle>;
    await act(async () => {
      deepStats = reclaimFrontendMemoryOnIdle({ deep: true });
    });

    expect(deepStats.reclaimedLiveResultRows).toBe(25);
    expect(resultTabLabels(renderer)).toHaveLength(0);
    expect(storeState.updateQueryTabDraft).toHaveBeenCalledWith('tab-1', { resultPanelVisible: false });

    // Unmounting must preserve editorViewState and never re-save reclaimed rows.
    await act(async () => {
      renderer.unmount();
    });
    const saved = peekQueryEditorResultSession('tab-1');
    expect(saved?.resultSets).toEqual([]);
    expect(saved?.isResultPanelVisible).toBe(false);
    expect(saved?.editorViewState).toEqual(savedViewState);
  });

  it('protects a hidden mounted QueryEditor with pending inline DataGrid edits from deep idle reclaim', async () => {
    const tab = createTab({ id: 'tab-1', query: 'select id, name from users;', resultPanelVisible: true });
    (storeState as any).tabs = [tab];
    storeState.activeTabId = 'tab-1';
    backendApp.DBQueryMulti.mockResolvedValueOnce({
      success: true,
      data: [{
        columns: ['id', 'name'],
        rows: [
          { id: 1, name: 'alice' },
          { id: 2, name: 'bob' },
        ],
      }],
    });

    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<QueryEditor tab={tab} isActive />);
    });

    await runQuery(renderer, 'select id, name from users;');
    expect(resultTabLabels(renderer)).toHaveLength(1);
    expect(dataGridState.latestProps?.data).toHaveLength(2);

    // Simulate an uncommitted inline cell edit reported by DataGrid before blur/commit.
    await act(async () => {
      dataGridState.latestProps?.sessionState?.onPendingChangesChange?.(true);
    });

    // Switch to another tab while the inline edit is still pending.
    storeState.activeTabId = 'tab-other';
    await act(async () => {
      renderer.update(<QueryEditor tab={tab} isActive={false} />);
    });

    let deepStats!: ReturnType<typeof reclaimFrontendMemoryOnIdle>;
    await act(async () => {
      deepStats = reclaimFrontendMemoryOnIdle({ deep: true });
    });

    expect(deepStats.reclaimedLiveResultRows).toBe(0);
    expect(resultTabLabels(renderer)).toHaveLength(1);
    expect(dataGridState.latestProps?.data).toHaveLength(2);
  });
});
