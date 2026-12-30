/** @vitest-environment jsdom */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ConfigProvider, theme as antdTheme } from 'antd';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CloudBackupRestoreModal,
  showCloudBackupRestoreDialog,
  type CloudBackupRestorePreview,
} from './CloudBackupRestoreDialog';

const SAMPLE_PREVIEW: CloudBackupRestorePreview = {
  createdAt: '2026-12-29T07:06:52Z',
  connectionCount: 20,
  fileCount: 33,
  files: ['ai_config.json', 'global_proxy.json', 'daily_secrets.json', 'update_channel.json'],
  restartRequired: true,
  confirmationToken: 'tok-v2-bento',
  categories: [
    { id: 'connections', itemCount: 20, restartRequired: false },
    { id: 'saved_queries', itemCount: 29, restartRequired: false },
    { id: 'ai_settings', itemCount: 1, restartRequired: true },
    { id: 'proxy_settings', itemCount: 1, restartRequired: true },
    { id: 'daily_secrets', itemCount: 1, restartRequired: true },
    { id: 'update_settings', itemCount: 1, restartRequired: true },
  ],
};

describe('CloudBackupRestoreModal V2 Bento dialog', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    if (typeof window.matchMedia !== 'function') {
      Object.defineProperty(window, 'matchMedia', {
        writable: true,
        value: vi.fn().mockImplementation((query: string) => ({
          matches: false,
          media: query,
          onchange: null,
          addListener: vi.fn(),
          removeListener: vi.fn(),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          dispatchEvent: vi.fn(),
        })),
      });
    }
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    document.body.innerHTML = '';
    delete (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;
  });

  const renderModal = async (
    props: Partial<React.ComponentProps<typeof CloudBackupRestoreModal>> = {},
    dark = false,
  ) => {
    const onConfirm = props.onConfirm ?? vi.fn();
    const onCancel = props.onCancel ?? vi.fn();
    await act(async () => {
      root.render(
        <ConfigProvider
          theme={{
            algorithm: dark ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
            token: { motion: false },
          }}
          wave={{ disabled: true }}
        >
          <CloudBackupRestoreModal
            open
            preview={SAMPLE_PREVIEW}
            providerLabel="WebDAV"
            remoteObjectName="backup.gonavi"
            t={(key) => key}
            onConfirm={onConfirm}
            onCancel={onCancel}
            {...props}
          />
        </ConfigProvider>,
      );
    });
    return { onConfirm, onCancel };
  };

  it('removes double warning banners and renders summary strip, 2x3 Bento tiles with strategy badges, and dynamic footer', async () => {
    const { onConfirm, onCancel } = await renderModal();

    // No warning Alert banner and no confirm-warning icon chrome.
    expect(document.querySelector('.ant-alert-warning')).toBeNull();
    expect(document.querySelector('.ant-modal-confirm-warning')).toBeNull();

    // Top summary strip shows provider, object name, and snapshot counts.
    const summaryBar = document.querySelector('.gn-v2-cb-restore-summary-bar');
    expect(summaryBar).not.toBeNull();
    expect(summaryBar!.textContent).toContain('WebDAV');
    expect(summaryBar!.textContent).toContain('backup.gonavi');
    expect(summaryBar!.textContent).toContain('20 connections');
    expect(summaryBar!.textContent).toContain('33 files');

    // 2x3 Bento icon tiles render all 6 categories with strategy + restart badges.
    const tiles = Array.from(document.querySelectorAll('.gn-v2-cb-cat-tile.is-restore-tile'));
    expect(tiles).toHaveLength(6);
    expect(document.querySelectorAll('.gn-v2-cb-restore-badge.is-merge')).toHaveLength(2);
    expect(document.querySelectorAll('.gn-v2-cb-restore-badge.is-replace')).toHaveLength(4);
    // 4 tile restart badges + 1 footer restart badge = 5
    expect(document.querySelectorAll('.gn-v2-cb-restore-badge.is-restart')).toHaveLength(5);

    const footer = document.querySelector('.gn-v2-cb-restore-footer')!;
    expect(footer.textContent).toContain('Selected 6/6 categories (2 merge · 4 replace)');
    expect(footer.textContent).toContain('Restart required after restore');

    // Uncheck the 4 replace categories -> footer updates to "Applies immediately".
    const checkboxes = Array.from(
      document.querySelectorAll('.gn-v2-cb-cat-tile input[type="checkbox"]'),
    ) as HTMLInputElement[];
    expect(checkboxes).toHaveLength(6);
    for (let i = 2; i < 6; i += 1) {
      await act(async () => {
        checkboxes[i].click();
      });
    }
    expect(footer.textContent).toContain('Selected 2/6 categories (2 merge · 0 replace)');
    expect(footer.textContent).toContain('Applies immediately');
    expect(footer.querySelector('.gn-v2-cb-restore-badge.is-restart')).toBeNull();

    // Confirm submits only the selected 2 merge categories.
    const confirmBtn = Array.from(footer.querySelectorAll('button')).find(
      (btn) => btn.textContent?.includes('Restore from cloud'),
    ) as HTMLButtonElement;
    expect(confirmBtn).toBeDefined();
    expect(confirmBtn.disabled).toBe(false);
    await act(async () => {
      confirmBtn.click();
    });
    expect(onConfirm).toHaveBeenCalledWith(['connections', 'saved_queries']);

    // Clicking "Select none" disables confirm and shows validation message.
    const selectNoneBtn = Array.from(document.querySelectorAll('.gn-v2-cb-category-toolbar button')).find(
      (btn) => btn.textContent?.includes('Select none'),
    ) as HTMLButtonElement;
    await act(async () => {
      selectNoneBtn.click();
    });
    expect(confirmBtn.disabled).toBe(true);
    expect(footer.textContent).toContain('Select at least one category to restore.');

    // Cancel invokes onCancel.
    const cancelBtn = Array.from(footer.querySelectorAll('button')).find(
      (btn) => btn.textContent?.includes('Cancel'),
    ) as HTMLButtonElement;
    await act(async () => {
      cancelBtn.click();
    });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('renders empty backup state and inline error banner cleanly in dark theme', async () => {
    await renderModal({
      preview: {
        createdAt: '2026-12-29T07:06:52Z',
        connectionCount: 0,
        fileCount: 0,
        files: [],
        categories: [],
        confirmationToken: 'tok-empty',
      },
      providerLabel: 'S3',
      error: 'confirmation expired',
    }, true);

    expect(document.querySelector('.gn-v2-cb-restore-empty')).not.toBeNull();
    expect(document.querySelector('[role="alert"]')?.textContent).toContain('confirmation expired');
    const confirmBtn = Array.from(document.querySelectorAll('.gn-v2-cb-restore-footer button')).find(
      (btn) => btn.textContent?.includes('Restore from cloud'),
    ) as HTMLButtonElement;
    expect(confirmBtn.disabled).toBe(true);
  });

  it('preserves user category selection when parent re-renders with an equivalent preview object', async () => {
    const { onConfirm, onCancel } = await renderModal();
    const checkboxes = Array.from(
      document.querySelectorAll('.gn-v2-cb-cat-tile input[type="checkbox"]'),
    ) as HTMLInputElement[];
    await act(async () => {
      checkboxes[5].click(); // uncheck update_settings
    });
    expect(document.querySelector('.gn-v2-cb-restore-footer')?.textContent).toContain('Selected 5/6 categories');

    // Re-render with a cloned preview object having the same confirmationToken & category IDs.
    await renderModal({
      preview: {
        ...SAMPLE_PREVIEW,
        categories: SAMPLE_PREVIEW.categories.map((cat) => ({ ...cat })),
      },
      onConfirm,
      onCancel,
    });
    expect(document.querySelector('.gn-v2-cb-restore-footer')?.textContent).toContain('Selected 5/6 categories');
  });

  it('supports imperative showCloudBackupRestoreDialog with draggable header and blocks close mid-restore', async () => {
    let resolveRestore!: (value: any) => void;
    const restorePromise = new Promise((resolve) => { resolveRestore = resolve; });
    const restoreFn = vi.fn().mockReturnValue(restorePromise);
    const previewFn = vi.fn().mockResolvedValue(SAMPLE_PREVIEW);

    let outcomePromise!: ReturnType<typeof showCloudBackupRestoreDialog>;
    await act(async () => {
      outcomePromise = showCloudBackupRestoreDialog({
        bindings: {
          CloudBackupPreviewRestore: previewFn,
          CloudBackupRestore: restoreFn,
        },
        providerLabel: 'WebDAV',
        remoteObjectName: 'backup.gonavi',
        t: (key) => key,
      });
      await new Promise((resolve) => setTimeout(resolve, 30));
    });

    // Header carries ant-modal-confirm-title so ResizableDraggableModal allows dragging.
    const dragHeader = document.querySelector('.gn-v2-cb-restore-imperative-header.ant-modal-confirm-title');
    expect(dragHeader).not.toBeNull();

    const confirmBtn = Array.from(document.querySelectorAll('.gn-v2-cb-restore-footer button')).find(
      (btn) => btn.textContent?.includes('Restore from cloud'),
    ) as HTMLButtonElement;
    expect(confirmBtn).toBeDefined();

    // Start restore and verify cancel button is disabled and close button cannot cancel while in-flight.
    await act(async () => {
      confirmBtn.click();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(restoreFn).toHaveBeenCalledTimes(1);
    const cancelBtn = Array.from(document.querySelectorAll('.gn-v2-cb-restore-footer button')).find(
      (btn) => btn.textContent?.includes('Cancel'),
    ) as HTMLButtonElement;
    expect(cancelBtn.disabled).toBe(true);
    expect(document.querySelector('.ant-modal-close')).toBeNull();

    // Resolve restore and await final outcome.
    const restoreResult = {
      createdAt: SAMPLE_PREVIEW.createdAt,
      connectionCount: 20,
      fileCount: 33,
      files: SAMPLE_PREVIEW.files,
      restartRequired: true,
      categories: SAMPLE_PREVIEW.categories,
    };
    await act(async () => {
      resolveRestore(restoreResult);
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    const outcome = await outcomePromise;
    expect(outcome).toEqual({ cancelled: false, result: restoreResult });
  });

  it('enforces single-layer Liquid Glass gating, low-spec fallback, scroll safety, hover lift release, and zero transition:all in modal CSS', () => {
    const css = readFileSync(
      resolve(process.cwd(), 'src/styles/v2ThemeWorkbench/v2-theme-workbench-13-v2-cloud-backup-restore-modal.css'),
      'utf8',
    ).replace(/\/\*[\s\S]*?\*\//g, '');

    expect(css).not.toMatch(/transition\s*:\s*all\b/i);
    expect(css).toContain('body[data-ui-version="v2"] .ant-modal.gn-v2-cb-restore-modal .ant-modal-body');
    expect(css).toContain('body[data-ui-version="v2"] .ant-modal.gn-v2-cb-restore-modal.is-imperative .ant-modal-body');
    expect(css).toContain('overflow-y: auto;');
    expect(css).toContain('animation-fill-mode: backwards;');
    expect(css).toContain('body[data-theme="dark"] .gn-v2-cb-restore-badge.is-merge');
    expect(css).toContain('body[data-liquid-glass="on"] .gn-v2-cb-restore-modal .ant-modal-content');
    expect(css).toContain('body[data-liquid-glass="on"][data-theme="dark"] .gn-v2-cb-restore-modal .ant-modal-content');
    expect(css).toContain('body.gn-low-spec .gn-v2-cb-restore-modal .ant-modal-content');
    // Only the outer modal content shell uses backdrop-filter (single-layer blur rule).
    const blurMatches = css.match(/backdrop-filter\s*:\s*(?!none\b)\S/gi) || [];
    expect(blurMatches.length).toBe(2); // standard + -webkit- prefix on single outer rule
  });
});
