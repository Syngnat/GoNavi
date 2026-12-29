/** @vitest-environment jsdom */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CloudBackupSnapshotDrawer } from './CloudBackupSnapshotDrawer';
import { DEFAULT_CLOUD_BACKUP_CONFIG } from './cloudBackupTypes';

vi.mock('../MonacoEditor', () => ({
  default: ({ value }: { value?: string }) => <pre data-testid="monaco-preview">{value}</pre>,
}));

vi.mock('../CloudBackupRemotePreview', () => ({
  default: () => <div data-testid="remote-preview" />,
}));

describe('CloudBackupSnapshotDrawer preview resize contract', () => {
  let container: HTMLDivElement;
  let root: Root;
  let originalRaf: typeof window.requestAnimationFrame;
  let originalCancelRaf: typeof window.cancelAnimationFrame;

  beforeEach(() => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    originalRaf = window.requestAnimationFrame;
    originalCancelRaf = window.cancelAnimationFrame;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    window.requestAnimationFrame = originalRaf;
    window.cancelAnimationFrame = originalCancelRaf;
    delete (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;
  });

  const renderDrawer = async () => {
    await act(async () => {
      root.render(
        <CloudBackupSnapshotDrawer
          config={DEFAULT_CLOUD_BACKUP_CONFIG}
          preview={{
            createdAt: '2026-12-29T08:00:00Z',
            connectionCount: 1,
            fileCount: 0,
            files: [],
            categories: [],
            confirmationToken: 'tok-1',
          }}
          selectedItem={{
            category: 'connections',
            itemKey: 'c1',
            title: 'Prod',
            format: 'json',
            content: '{"name":"Prod"}',
          }}
          loadingItemKey={null}
          itemError=""
          providerLabel="WebDAV"
          activeAction="idle"
          remoteOperationsDisabled={false}
          hasUnsavedChanges={false}
          t={(key) => key}
          onRefresh={vi.fn()}
          onSelectItem={vi.fn()}
          onClearSelectedItem={vi.fn()}
          onRestore={vi.fn()}
        />,
      );
    });
  };

  it('rAF-throttles pointermove CSS var updates, toggles data-cb-preview-resizing, and tears down on window blur', async () => {
    const queuedFrames = new Map<number, FrameRequestCallback>();
    let nextFrameId = 1;
    window.requestAnimationFrame = vi.fn((cb: FrameRequestCallback) => {
      const id = nextFrameId++;
      queuedFrames.set(id, cb);
      return id;
    });
    window.cancelAnimationFrame = vi.fn((id: number) => {
      queuedFrames.delete(id);
    });

    await renderDrawer();

    const host = container.querySelector('.gn-v2-cb-inspector-pane') as HTMLElement;
    const previewPane = container.querySelector('.gn-v2-cb-item-preview') as HTMLElement;
    const resizer = container.querySelector('.gn-v2-cb-item-preview-resizer') as HTMLElement;
    expect(host).not.toBeNull();
    expect(host.getAttribute('data-cb-preview-resizing')).toBeNull();

    // Start drag: host immediately receives data-cb-preview-resizing="true".
    await act(async () => {
      resizer.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientY: 400 }));
    });
    expect(host.getAttribute('data-cb-preview-resizing')).toBe('true');

    // Multiple pointermoves before a single frame only schedule one rAF write.
    window.dispatchEvent(new MouseEvent('pointermove', { clientY: 360 }));
    window.dispatchEvent(new MouseEvent('pointermove', { clientY: 320 }));
    expect(window.requestAnimationFrame).toHaveBeenCalledTimes(1);
    expect(previewPane.style.getPropertyValue('--gn-cb-preview-height')).toBe('250px');

    // Flush rAF: latest height (250 + 80 = 330px) is applied.
    const frameCallbacks = Array.from(queuedFrames.values());
    queuedFrames.clear();
    frameCallbacks.forEach((cb) => cb(16));
    expect(previewPane.style.getPropertyValue('--gn-cb-preview-height')).toBe('330px');

    // Window blur cleanly terminates the drag, clears host attribute, and stops tracking pointermove.
    await act(async () => {
      window.dispatchEvent(new Event('blur'));
    });
    expect(host.getAttribute('data-cb-preview-resizing')).toBeNull();

    window.dispatchEvent(new MouseEvent('pointermove', { clientY: 200 }));
    expect(window.requestAnimationFrame).toHaveBeenCalledTimes(1);
  });

  it('cancels pending rAF and detaches drag listeners on unmount', async () => {
    const queuedFrames = new Map<number, FrameRequestCallback>();
    let nextFrameId = 1;
    window.requestAnimationFrame = vi.fn((cb: FrameRequestCallback) => {
      const id = nextFrameId++;
      queuedFrames.set(id, cb);
      return id;
    });
    window.cancelAnimationFrame = vi.fn((id: number) => {
      queuedFrames.delete(id);
    });

    await renderDrawer();
    const resizer = container.querySelector('.gn-v2-cb-item-preview-resizer') as HTMLElement;

    await act(async () => {
      resizer.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientY: 400 }));
    });
    window.dispatchEvent(new MouseEvent('pointermove', { clientY: 340 }));
    expect(queuedFrames.size).toBe(1);

    await act(async () => {
      root.unmount();
    });
    expect(window.cancelAnimationFrame).toHaveBeenCalledTimes(1);
    expect(queuedFrames.size).toBe(0);

    // Further pointermoves do not schedule any frames after unmount.
    window.dispatchEvent(new MouseEvent('pointermove', { clientY: 250 }));
    expect(window.requestAnimationFrame).toHaveBeenCalledTimes(1);
  });
});
