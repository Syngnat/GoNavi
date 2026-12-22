// @vitest-environment jsdom
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  extractFailedPreloadCssHref,
  lazyWithPreloadRetry,
  loadModuleWithPreloadRetry,
  reloadStylesheetOnce,
} from './lazyWithPreloadRetry';

class TestErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return <div data-testid="err">{this.state.error.message}</div>;
    }
    return this.props.children;
  }
}

afterEach(() => {
  document.head.innerHTML = '';
  vi.restoreAllMocks();
});

describe('lazyWithPreloadRetry', () => {
  it('extracts stylesheet path from Vite CSS preload error messages', () => {
    expect(
      extractFailedPreloadCssHref(new Error('Unable to preload CSS for /assets/DataSyncWorkbench-18uNFBR7.css')),
    ).toBe('/assets/DataSyncWorkbench-18uNFBR7.css');
    expect(extractFailedPreloadCssHref(new Error('Network timeout'))).toBeNull();
  });

  it('removes broken link tag, reloads stylesheet with retry query, and retries module import', async () => {
    const brokenLink = document.createElement('link');
    brokenLink.rel = 'stylesheet';
    brokenLink.setAttribute('href', '/assets/DataSyncWorkbench-18uNFBR7.css');
    document.head.appendChild(brokenLink);

    const OriginalComponent: React.FC = () => <div>loaded</div>;
    let calls = 0;
    const loader = vi.fn(async () => {
      calls += 1;
      if (calls === 1) {
        throw new Error('Unable to preload CSS for /assets/DataSyncWorkbench-18uNFBR7.css');
      }
      return { default: OriginalComponent };
    });

    const loadPromise = loadModuleWithPreloadRetry(loader, (href) => {
      const p = reloadStylesheetOnce(href, 1, document);
      const retryLink = document.head.querySelector('link[href*="gonavi_preload_retry=1"]');
      expect(retryLink).not.toBeNull();
      // The broken original link must have been removed before appending the retried link.
      expect(document.head.querySelector('link[href="/assets/DataSyncWorkbench-18uNFBR7.css"]')).toBeNull();
      retryLink?.dispatchEvent(new Event('load'));
      return p;
    });

    const mod = await loadPromise;
    expect(mod.default).toBe(OriginalComponent);
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it('cleans up failed retry link and surfaces original error when CSS reload also fails', async () => {
    const loader = vi.fn(async () => {
      throw new Error('Unable to preload CSS for /assets/DataSyncWorkbench-18uNFBR7.css');
    });

    await expect(
      loadModuleWithPreloadRetry(loader, (href) => {
        const p = reloadStylesheetOnce(href, 1, document);
        const retryLink = document.head.querySelector('link[href*="gonavi_preload_retry=1"]');
        retryLink?.dispatchEvent(new Event('error'));
        return p;
      }),
    ).rejects.toThrow('Unable to preload CSS for /assets/DataSyncWorkbench-18uNFBR7.css');

    expect(document.head.querySelector('link[href*="gonavi_preload_retry=1"]')).toBeNull();
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it('recovers on subsequent tab mount instead of staying permanently poisoned by React.lazy', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    let shouldFail = true;
    const LoadedView: React.FC<{ label: string }> = ({ label }) => <span data-ok="true">{label}</span>;

    const LazyView = lazyWithPreloadRetry(async () => {
      if (shouldFail) {
        throw new Error('non-retryable load failure');
      }
      return { default: LoadedView };
    });

    let firstRenderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      firstRenderer = TestRenderer.create(
        <TestErrorBoundary>
          <React.Suspense fallback={<div>loading</div>}>
            <LazyView label="first" />
          </React.Suspense>
        </TestErrorBoundary>,
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(firstRenderer.root.findByProps({ 'data-testid': 'err' }).children).toEqual([
      'non-retryable load failure',
    ]);
    await act(async () => {
      firstRenderer.unmount();
    });

    // Closing and reopening the tab must get a fresh lazy instance and succeed.
    shouldFail = false;
    let secondRenderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      secondRenderer = TestRenderer.create(
        <TestErrorBoundary>
          <React.Suspense fallback={<div>loading</div>}>
            <LazyView label="recovered" />
          </React.Suspense>
        </TestErrorBoundary>,
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(secondRenderer.root.findByProps({ 'data-ok': 'true' }).children).toEqual(['recovered']);
    await act(async () => {
      secondRenderer.unmount();
    });
    expect(consoleErrorSpy).toHaveBeenCalled();
  });
});
