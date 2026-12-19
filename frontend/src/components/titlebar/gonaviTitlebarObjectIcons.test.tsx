// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import zhCN from '../../../../shared/i18n/zh-CN.json';
import enUS from '../../../../shared/i18n/en-US.json';
import { TitlebarSavedQueryIcon } from './gonaviTitlebarObjectIcons';

describe('TitlebarSavedQueryIcon', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  it('renders a bookmarked SQL script sheet instead of a bar-chart report page', async () => {
    await act(async () => {
      root.render(<TitlebarSavedQueryIcon />);
    });
    const svg = container.querySelector('svg');
    expect(svg).not.toBeNull();
    expect(svg?.style.color).toContain('--gn-titlebar-icon-saved-query');
    expect(container.querySelector('rect')).not.toBeNull();
    const paths = [...container.querySelectorAll('path')].map((node) => node.getAttribute('d') || '');
    // Bookmark ribbon notch + horizontal query lines; must not regress to the old vertical bar chart
    expect(paths.some((d) => d.includes('l1.6-1.15 1.6 1.15'))).toBe(true);
    expect(paths.join(' ')).not.toContain('M5.7 12V9.9');
  });

  it('uses distinct saved-queries labels and hints rather than generic query wording', () => {
    expect(zhCN['workbench.toolbar.saved_queries']).toBe('已存查询');
    expect(zhCN['workbench.toolbar.saved_queries_hint']).toContain('已存查询');
    expect(enUS['workbench.toolbar.saved_queries']).toBe('Saved Queries');
    expect(enUS['workbench.toolbar.saved_queries_hint']).toContain('Saved Queries');
  });
});
