// @vitest-environment jsdom

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfigProvider } from 'antd';
import { StyleProvider, createCache } from '@ant-design/cssinjs';
import Modal from './common/ResizableDraggableModal';
import { showDataExportDialog, type DataExportDialogValues } from './DataExportDialog';

const cssFromFrontendCwd = resolve(process.cwd(), 'src/components/common/ResizableDraggableModal.css');
const resizableModalCss = readFileSync(
  existsSync(cssFromFrontendCwd)
    ? cssFromFrontendCwd
    : resolve(process.cwd(), 'frontend/src/components/common/ResizableDraggableModal.css'),
  'utf8',
);

const nativeGetComputedStyle = window.getComputedStyle.bind(window);

const pluginExportersMock = vi.hoisted(() => vi.fn(async () => ({
  success: true,
  data: { items: [] as Array<Record<string, unknown>> },
})));

vi.mock('../../wailsjs/go/app/App', () => ({
  PluginExporters: pluginExportersMock,
}));

const flush = async (ms = 30) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

const userMouseDown = async (element: Element) => {
  if (window.getComputedStyle(element).pointerEvents === 'none') {
    return false;
  }
  await act(async () => {
    element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
  });
  await flush(60);
  return true;
};

const userMouseClick = async (element: Element) => {
  if (window.getComputedStyle(element).pointerEvents === 'none') {
    return false;
  }
  await act(async () => {
    element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
    element.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0 }));
    element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
  });
  await flush(40);
  return true;
};

const findOpenDropdown = (modalFrame: ParentNode, optionText: string) => Array.from(
  modalFrame.querySelectorAll<HTMLElement>('.ant-select-dropdown:not(.ant-select-dropdown-hidden)'),
).find((dropdown) => dropdown.textContent?.includes(optionText));

const findDropdownOption = (dropdown: ParentNode, optionText: string, exact = false) => Array.from(
  dropdown.querySelectorAll<HTMLElement>('.ant-select-item-option'),
).find((node) => (exact ? node.textContent?.trim() === optionText : node.textContent?.includes(optionText)));

const antdStyleCache = createCache();

describe('DataExportDialog select popup pointer-events inside ResizableDraggableModal', () => {
  let container: HTMLDivElement;
  let styleTag: HTMLStyleElement;
  let root: Root;
  let modalApi: ReturnType<typeof Modal.useModal>[0] | null = null;

  const Host: React.FC = () => {
    const [api, contextHolder] = Modal.useModal();
    modalApi = api;
    return <>{contextHolder}</>;
  };

  beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('ResizeObserver', class {
      observe() {}
      unobserve() {}
      disconnect() {}
    });
    vi.stubGlobal('matchMedia', vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })));
    // rc-util scrollbar measurement passes a pseudo-element argument unsupported by jsdom.
    window.getComputedStyle = ((element: Element) => nativeGetComputedStyle(element)) as typeof window.getComputedStyle;
    pluginExportersMock.mockResolvedValue({ success: true, data: { items: [] } });

    vi.useFakeTimers();
    styleTag = document.createElement('style');
    styleTag.textContent = resizableModalCss;
    document.head.appendChild(styleTag);

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(
        <StyleProvider cache={antdStyleCache}>
          <ConfigProvider theme={{ hashed: false }}>
            <Host />
          </ConfigProvider>
        </StyleProvider>,
      );
    });
    await flush(20);
  });

  afterEach(async () => {
    act(() => Modal.destroyAll());
    await flush(20);
    await act(async () => root.unmount());
    container.remove();
    styleTag.remove();
    document.body.innerHTML = '';
    modalApi = null;
    window.getComputedStyle = nativeGetComputedStyle;
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('keeps built-in format, plugin format, and CSV encoding dropdown options clickable by mouse', async () => {
    expect(modalApi).not.toBeNull();
    pluginExportersMock.mockResolvedValue({
      success: true,
      data: {
        items: [{
          format: 'plugin:sdk.example:ndjson',
          pluginId: 'sdk.example',
          id: 'ndjson',
          name: 'NDJSON',
          extension: 'ndjson',
          contentType: 'application/x-ndjson',
          version: '1.0.0',
          digest: 'a'.repeat(64),
          generation: 1,
          available: true,
          state: 'running',
        }],
      },
    });

    let resolvedValues: DataExportDialogValues | null | undefined;
    await act(async () => {
      void showDataExportDialog(modalApi!, {
        title: '导出查询结果',
        scopeOptions: [{ value: 'page', label: '当前结果集' }],
        availableColumns: ['id', 'name'],
        initialValues: { format: 'csv', scope: 'page', columns: ['id', 'name'] },
        allowInsertSql: true,
        allowColumnCommentHeaders: true,
        preparePluginSnapshot: () => ({ rows: [], columns: ['id', 'name'] }),
      }).then((result) => {
        resolvedValues = result;
      });
    });
    await flush(50);

    const modalRoot = document.querySelector<HTMLElement>('.ant-modal')!;
    const modalFrame = document.querySelector<HTMLElement>('.gn-resizable-draggable-modal')!;
    const modalContent = document.querySelector<HTMLElement>('.ant-modal-content')!;
    expect(window.getComputedStyle(modalRoot).pointerEvents).toBe('none');
    expect(window.getComputedStyle(modalFrame).pointerEvents).toBe('auto');

    // CSV encoding Select (4th selector while format is 'csv')
    const selectors = modalFrame.querySelectorAll<HTMLElement>('[data-export-config-modal="true"] .ant-select-selector');
    expect(selectors.length).toBe(4);
    expect(await userMouseDown(selectors[3])).toBe(true);
    const encodingDropdown = findOpenDropdown(modalFrame, 'GBK')!;
    expect(window.getComputedStyle(encodingDropdown).pointerEvents).toBe('auto');
    expect(await userMouseClick(findDropdownOption(encodingDropdown, 'GBK')!)).toBe(true);
    await flush(600);
    expect(window.getComputedStyle(encodingDropdown).pointerEvents).toBe('none');

    // Export format Select: plugin option then built-in Excel (XLSX)
    const formatSelector = selectors[0];
    expect(await userMouseDown(formatSelector)).toBe(true);
    const formatDropdown = findOpenDropdown(modalFrame, 'Excel (XLSX)')!;
    expect(modalContent.contains(formatDropdown)).toBe(false);
    expect(window.getComputedStyle(formatDropdown).pointerEvents).toBe('auto');
    const pluginOption = findDropdownOption(formatDropdown, 'NDJSON')!;
    expect(window.getComputedStyle(pluginOption).pointerEvents).toBe('auto');
    expect(await userMouseClick(pluginOption)).toBe(true);
    expect(modalFrame.textContent).toContain('plugin:sdk.example:ndjson');

    expect(await userMouseDown(formatSelector)).toBe(true);
    const reopenedDropdown = findOpenDropdown(modalFrame, 'Excel (XLSX)')!;
    const xlsxOption = findDropdownOption(reopenedDropdown, 'Excel (XLSX)')!;
    expect(window.getComputedStyle(xlsxOption).pointerEvents).toBe('auto');
    expect(await userMouseClick(xlsxOption)).toBe(true);

    const okButton = modalFrame.querySelector<HTMLElement>('.ant-modal-confirm-btns .ant-btn-primary')!;
    expect(await userMouseClick(okButton)).toBe(true);
    await flush(50);
    expect(resolvedValues).toMatchObject({ format: 'xlsx' });
  }, 30_000);

  it('keeps scope and multi-select column dropdown options clickable by mouse and suppresses frame/handles on leave', async () => {
    expect(modalApi).not.toBeNull();

    let resolvedValues: DataExportDialogValues | null | undefined;
    await act(async () => {
      void showDataExportDialog(modalApi!, {
        title: '导出查询结果',
        scopeOptions: [
          { value: 'selected', label: '已选行' },
          { value: 'page', label: '当前结果集' },
        ],
        availableColumns: ['id', 'name'],
        initialValues: { format: 'xlsx', scope: 'page', columns: ['id', 'name'] },
        allowInsertSql: true,
      }).then((result) => {
        resolvedValues = result;
      });
    });
    await flush(50);

    const modalRoot = document.querySelector<HTMLElement>('.ant-modal')!;
    const modalFrame = document.querySelector<HTMLElement>('.gn-resizable-draggable-modal')!;
    const resizeHandle = document.querySelector<HTMLElement>('.gn-modal-resize-handle')!;
    expect(window.getComputedStyle(resizeHandle).pointerEvents).toBe('auto');

    const selectors = modalFrame.querySelectorAll<HTMLElement>('[data-export-config-modal="true"] .ant-select-selector');
    expect(await userMouseDown(selectors[2])).toBe(true);
    const columnsDropdown = findOpenDropdown(modalFrame, 'name')!;
    expect(window.getComputedStyle(columnsDropdown).pointerEvents).toBe('auto');
    expect(await userMouseClick(findDropdownOption(columnsDropdown, 'name', true)!)).toBe(true);

    expect(await userMouseDown(selectors[1])).toBe(true);
    const scopeDropdown = findOpenDropdown(modalFrame, '已选行')!;
    expect(window.getComputedStyle(scopeDropdown).pointerEvents).toBe('auto');
    expect(await userMouseClick(findDropdownOption(scopeDropdown, '已选行')!)).toBe(true);

    for (const leaveClass of ['ant-zoom-leave', 'ant-fade-leave']) {
      modalRoot.classList.add(leaveClass);
      expect(window.getComputedStyle(modalFrame).pointerEvents).toBe('none');
      expect(window.getComputedStyle(resizeHandle).pointerEvents).toBe('none');
      modalRoot.classList.remove(leaveClass);
    }
    expect(window.getComputedStyle(modalFrame).pointerEvents).toBe('auto');
    expect(window.getComputedStyle(resizeHandle).pointerEvents).toBe('auto');

    const okButton = modalFrame.querySelector<HTMLElement>('.ant-modal-confirm-btns .ant-btn-primary')!;
    expect(await userMouseClick(okButton)).toBe(true);
    await flush(50);
    expect(resolvedValues).toMatchObject({ format: 'xlsx', scope: 'selected', columns: ['id'] });
  }, 30_000);
});
