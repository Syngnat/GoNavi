import React from 'react';

// Matches React.lazy's own generic constraint so callers with arbitrary component prop shapes infer cleanly.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyComponent = React.ComponentType<any>;
type LazyModule<T extends AnyComponent> = { default: T };
type LazyModuleLoader<T extends AnyComponent> = () => Promise<LazyModule<T>>;

const VITE_CSS_PRELOAD_ERROR_PATTERN = /^Unable to preload CSS for (.+)$/;
const TRANSIENT_CHUNK_ERROR_PATTERN = /(Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|ChunkLoadError)/i;
const CSS_RETRY_TIMEOUT_MS = 10_000;
const JS_RETRY_DELAY_MS = 120;

export const extractFailedPreloadCssHref = (error: unknown): string | null => {
  const message = error instanceof Error ? error.message : String(error ?? '');
  const match = message.trim().match(VITE_CSS_PRELOAD_ERROR_PATTERN);
  return match ? match[1].trim() : null;
};

const isTransientChunkLoadError = (error: unknown): boolean => {
  const message = error instanceof Error ? error.message : String(error ?? '');
  return TRANSIENT_CHUNK_ERROR_PATTERN.test(message);
};

const buildRetryHref = (href: string, attempt: number): string => {
  const [base, hash = ''] = href.split('#');
  const separator = base.includes('?') ? '&' : '?';
  const suffix = hash ? `#${hash}` : '';
  return `${base}${separator}gonavi_preload_retry=${attempt}${suffix}`;
};

const removeBrokenStylesheetLinks = (doc: Document, href: string): void => {
  const links = Array.from(doc.querySelectorAll('link[rel="stylesheet"]'));
  for (const link of links) {
    const attrHref = link.getAttribute('href') || '';
    if (attrHref !== href) {
      continue;
    }
    const htmlLink = link as HTMLLinkElement;
    if (!htmlLink.sheet) {
      htmlLink.remove();
    }
  }
};

export const reloadStylesheetOnce = (
  href: string,
  attempt = 1,
  doc: Document | undefined = typeof document !== 'undefined' ? document : undefined,
): Promise<boolean> => {
  if (!doc || !doc.head) {
    return Promise.resolve(false);
  }
  removeBrokenStylesheetLinks(doc, href);
  const retryHref = buildRetryHref(href, attempt);

  return new Promise<boolean>((resolve) => {
    const link = doc.createElement('link');
    link.rel = 'stylesheet';
    link.crossOrigin = '';
    link.href = retryHref;

    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      link.removeEventListener('load', onLoad);
      link.removeEventListener('error', onError);
      if (!ok) {
        link.remove();
      }
      resolve(ok);
    };
    const onLoad = () => finish(true);
    const onError = () => finish(false);
    const timer = setTimeout(() => finish(false), CSS_RETRY_TIMEOUT_MS);

    link.addEventListener('load', onLoad);
    link.addEventListener('error', onError);
    doc.head.appendChild(link);
  });
};

export const loadModuleWithPreloadRetry = async <T extends AnyComponent>(
  loader: LazyModuleLoader<T>,
  reloadCss: (href: string) => Promise<boolean> = (href) => reloadStylesheetOnce(href, 1),
): Promise<LazyModule<T>> => {
  try {
    return await loader();
  } catch (error) {
    const failedCssHref = extractFailedPreloadCssHref(error);
    if (failedCssHref) {
      const reloaded = await reloadCss(failedCssHref);
      if (reloaded) {
        return loader();
      }
      throw error;
    }
    if (isTransientChunkLoadError(error)) {
      await new Promise((resolve) => setTimeout(resolve, JS_RETRY_DELAY_MS));
      return loader();
    }
    throw error;
  }
};

// 包装 React.lazy：遇到 Vite CSS/JS 预加载瞬时失败时清理失效 link 并重试一次；
// 若仍失败则正常抛给页签 ErrorBoundary，并在下次重新打开页签时重建 lazy 实例，
// 避免 React.lazy 永久缓存失败的 Promise。
export function lazyWithPreloadRetry<T extends AnyComponent>(
  loader: LazyModuleLoader<T>,
): React.FC<React.ComponentProps<T>> {
  let poisoned = false;
  const createLazy = () => React.lazy(() => loadModuleWithPreloadRetry(loader).catch((error) => {
    poisoned = true;
    throw error;
  }));
  let currentLazy = createLazy();

  const RecoverableLazyComponent: React.FC<React.ComponentProps<T>> = (props) => {
    const LazyTarget = React.useMemo(() => {
      if (poisoned) {
        poisoned = false;
        currentLazy = createLazy();
      }
      return currentLazy;
    }, []);
    return React.createElement(
      LazyTarget as unknown as React.FC<Record<string, unknown>>,
      props as Record<string, unknown>,
    );
  };

  return RecoverableLazyComponent;
}
