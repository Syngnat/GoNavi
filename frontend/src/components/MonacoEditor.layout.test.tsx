import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import MonacoEditor from './MonacoEditor';

interface MockMonacoEditorInstance {
  layout: ReturnType<typeof vi.fn>;
  getDomNode: ReturnType<typeof vi.fn>;
  onDidDispose: ReturnType<typeof vi.fn>;
  triggerDispose: () => void;
}

interface MockEditorComponentProps {
  onMount?: (editor: MockMonacoEditorInstance, monaco: Record<string, unknown>) => void;
  options?: Record<string, unknown>;
}

const storeState = vi.hoisted(() => ({
  theme: 'light',
  fontSize: 14,
  appearance: {
    enabled: true,
    opacity: 1,
    blur: 0,
    customUIFontFamily: null as string | null,
    customMonoFontFamily: null as string | null,
    showDataTableVerticalBorders: false,
    dataTableDensity: 'comfortable' as const,
    dataTableFontSize: null as number | null,
    dataTableFontSizeFollowGlobal: true,
    sqlEditorFontSize: null as number | null,
    sqlEditorFontSizeFollowGlobal: true,
    sidebarTreeFontSize: null as number | null,
    sidebarTreeFontSizeFollowGlobal: true,
  },
}));

const monacoConfigMocks = vi.hoisted(() => ({
  isMonacoConfigured: vi.fn(() => true),
  ensureMonacoConfigured: vi.fn(() => Promise.resolve()),
}));

const capturedEditorProps = vi.hoisted(() => ({
  latest: null as MockEditorComponentProps | null,
}));

vi.mock('../store', () => ({
  useStore: <T,>(selector: (state: typeof storeState) => T): T => selector(storeState),
}));

vi.mock('./monacoEditor/monacoConfiguration', () => ({
  isMonacoConfigured: () => monacoConfigMocks.isMonacoConfigured(),
  ensureMonacoConfigured: () => monacoConfigMocks.ensureMonacoConfigured(),
}));

vi.mock('./monacoEditor/oceanBaseNavigationFallback', () => ({
  installOceanBaseOracleNavigationFallback: vi.fn(),
}));

vi.mock('./monacoEditor/printableInputFallback', () => ({
  installPrintableInputFallback: vi.fn(),
}));

vi.mock('./monacoEditor/webKitImeScrollStabilizer', () => ({
  installWebKitImeScrollStabilizer: vi.fn(),
}));

vi.mock('@monaco-editor/react', () => ({
  loader: { config: vi.fn() },
  default: (props: MockEditorComponentProps) => {
    capturedEditorProps.latest = props;
    return React.createElement('mock-monaco-editor', {
      'data-automatic-layout': String(props.options?.automaticLayout),
    });
  },
}));

type ResizeObserverCallback = (entries: Array<{ contentRect: { width: number; height: number } }>) => void;

describe('MonacoEditor managed automaticLayout', () => {
  let resizeCallbacks: ResizeObserverCallback[];
  let rafQueue: Map<number, FrameRequestCallback>;
  let nextRafId: number;
  let windowListeners: Map<string, Set<EventListener>>;
  let surfaceElement: {
    clientWidth: number;
    clientHeight: number;
    resizing: boolean;
    closest: (selector: string) => unknown;
  };

  const flushAnimationFrames = () => {
    const pending = Array.from(rafQueue.entries());
    rafQueue.clear();
    for (const [, callback] of pending) {
      callback(16);
    }
  };

  const emitResize = (width: number, height: number) => {
    surfaceElement.clientWidth = width;
    surfaceElement.clientHeight = height;
    for (const cb of resizeCallbacks) {
      cb([{ contentRect: { width, height } }]);
    }
  };

  const createMockEditor = (): MockMonacoEditorInstance => {
    const disposeListeners: Array<() => void> = [];
    return {
      layout: vi.fn(),
      getDomNode: vi.fn(() => ({ parentElement: null })),
      onDidDispose: vi.fn((listener: () => void) => {
        disposeListeners.push(listener);
        return { dispose: vi.fn() };
      }),
      triggerDispose: () => {
        for (const listener of disposeListeners) {
          listener();
        }
      },
    };
  };

  beforeEach(() => {
    monacoConfigMocks.isMonacoConfigured.mockReturnValue(true);
    monacoConfigMocks.ensureMonacoConfigured.mockResolvedValue(undefined);
    capturedEditorProps.latest = null;
    resizeCallbacks = [];
    rafQueue = new Map();
    nextRafId = 1;
    windowListeners = new Map();
    surfaceElement = {
      clientWidth: 640,
      clientHeight: 420,
      resizing: false,
      closest: (selector: string) => (
        surfaceElement.resizing && selector.includes('data-redis-resizing')
          ? surfaceElement
          : null
      ),
    };

    class FakeResizeObserver {
      private callback: ResizeObserverCallback;

      constructor(callback: ResizeObserverCallback) {
        this.callback = callback;
        resizeCallbacks.push(callback);
      }

      observe() {
        this.callback([{
          contentRect: {
            width: surfaceElement.clientWidth,
            height: surfaceElement.clientHeight,
          },
        }]);
      }

      disconnect() {
        resizeCallbacks = resizeCallbacks.filter((cb) => cb !== this.callback);
      }
    }

    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    vi.stubGlobal('window', {
      requestAnimationFrame: (cb: FrameRequestCallback) => {
        const id = nextRafId++;
        rafQueue.set(id, cb);
        return id;
      },
      cancelAnimationFrame: (id: number) => {
        rafQueue.delete(id);
      },
      addEventListener: (type: string, listener: EventListener) => {
        const listeners = windowListeners.get(type) || new Set();
        listeners.add(listener);
        windowListeners.set(type, listeners);
      },
      removeEventListener: (type: string, listener: EventListener) => {
        windowListeners.get(type)?.delete(listener);
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const renderManagedEditor = async () => {
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(
        <MonacoEditor
          height="100%"
          gonaviTypography="data"
          options={{ automaticLayout: true }}
        />,
        {
          createNodeMock: (element) => (
            element.type === 'div' ? surfaceElement : null
          ),
        },
      );
    });
    return renderer;
  };

  it('lays out editor once when async onMount finishes after initial ResizeObserver rAF', async () => {
    const renderer = await renderManagedEditor();
    expect(capturedEditorProps.latest?.options?.automaticLayout).toBe(false);

    flushAnimationFrames();

    const editor = createMockEditor();
    await act(async () => {
      capturedEditorProps.latest?.onMount?.(editor, {});
    });
    flushAnimationFrames();

    expect(editor.layout).toHaveBeenCalledTimes(1);
    await act(async () => {
      renderer.unmount();
    });
  });

  it('lays out editor after cold-start ensureMonacoConfigured resolves asynchronously', async () => {
    let resolveConfigure!: () => void;
    monacoConfigMocks.isMonacoConfigured.mockReturnValue(false);
    monacoConfigMocks.ensureMonacoConfigured.mockImplementation(
      () => new Promise<void>((resolve) => { resolveConfigure = resolve; }),
    );

    const renderer = await renderManagedEditor();
    expect(capturedEditorProps.latest).toBeNull();

    await act(async () => {
      resolveConfigure();
      await Promise.resolve();
    });
    flushAnimationFrames();

    const editor = createMockEditor();
    await act(async () => {
      capturedEditorProps.latest?.onMount?.(editor, {});
    });
    flushAnimationFrames();

    expect(editor.layout).toHaveBeenCalledTimes(1);
    await act(async () => {
      renderer.unmount();
    });
  });

  it('re-lays out editor after keep-alive tab hides to 0x0 and becomes visible at the same size', async () => {
    const renderer = await renderManagedEditor();
    const editor = createMockEditor();

    await act(async () => {
      capturedEditorProps.latest?.onMount?.(editor, {});
    });
    flushAnimationFrames();
    editor.layout.mockClear();

    emitResize(0, 0);
    flushAnimationFrames();
    expect(editor.layout).not.toHaveBeenCalled();

    emitResize(640, 420);
    flushAnimationFrames();

    expect(editor.layout).toHaveBeenCalledTimes(1);
    await act(async () => {
      renderer.unmount();
    });
  });

  it('defers layout while split divider drag is active (including onMount during drag) and flushes on settle', async () => {
    surfaceElement.resizing = true;
    const renderer = await renderManagedEditor();
    const editor = createMockEditor();

    await act(async () => {
      capturedEditorProps.latest?.onMount?.(editor, {});
    });
    flushAnimationFrames();
    expect(editor.layout).not.toHaveBeenCalled();

    surfaceElement.resizing = false;
    windowListeners.get('gonavi:redis-resize-settled')?.forEach((listener) => listener(new Event('gonavi:redis-resize-settled')));
    flushAnimationFrames();

    expect(editor.layout).toHaveBeenCalledTimes(1);
    await act(async () => {
      renderer.unmount();
    });
  });

  it('stops laying out after editor is disposed', async () => {
    const renderer = await renderManagedEditor();
    const editor = createMockEditor();

    await act(async () => {
      capturedEditorProps.latest?.onMount?.(editor, {});
    });
    flushAnimationFrames();
    editor.layout.mockClear();

    editor.triggerDispose();
    emitResize(800, 500);
    flushAnimationFrames();

    expect(editor.layout).not.toHaveBeenCalled();
    await act(async () => {
      renderer.unmount();
    });
  });
});
