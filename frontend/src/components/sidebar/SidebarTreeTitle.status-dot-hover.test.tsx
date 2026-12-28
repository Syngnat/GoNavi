// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { renderSidebarV2TreeTitle, type SidebarTreeConnectionStatus } from './SidebarTreeTitle';

const parseHtmlFragment = (markup: string): HTMLDivElement => {
  const host = document.createElement('div');
  host.innerHTML = markup;
  return host;
};

const renderNodeTitleHtml = (
  node: Record<string, unknown>,
  connectionStatus?: SidebarTreeConnectionStatus,
): HTMLDivElement => {
  const markup = renderToStaticMarkup(
    <>{renderSidebarV2TreeTitle({
      node,
      hoverTitle: String(node.title ?? ''),
      connectionStatus,
      getV2TreeMetaText: () => '',
      sidebarTableMetadataFields: [],
    })}</>,
  );
  return parseHtmlFragment(markup);
};

describe('SidebarTreeTitle status dot containing-block isolation', () => {
  it.each<SidebarTreeConnectionStatus>(['success', 'loading', 'error'])(
    'renders connection %s status dot outside .gn-v2-tree-title so hover transforms cannot hijack its containing block',
    (status) => {
      const fragment = renderNodeTitleHtml(
        {
          type: 'connection',
          key: 'conn-redis-240',
          title: 'Redis-开发240',
          dataRef: {
            id: 'conn-redis-240',
            name: 'Redis-开发240',
            config: { type: 'redis', host: '127.0.0.1', port: 6379 },
          },
        },
        status,
      );

      const titleEl = fragment.querySelector('.gn-v2-tree-title.is-connection');
      const statusDot = fragment.querySelector(`.gn-v2-tree-status.is-${status}`);

      expect(titleEl).not.toBeNull();
      expect(statusDot).not.toBeNull();
      // Right-pinned status dots use position:absolute against the row wrapper;
      // nesting them inside .gn-v2-tree-title causes hover transform to capture
      // them as a new containing block and teleport the dot onto the label text.
      expect(statusDot?.closest('.gn-v2-tree-title')).toBeNull();
      expect(titleEl?.contains(statusDot)).toBe(false);
    },
  );

  it('renders database status dot outside .gn-v2-tree-title alongside pin indicator', () => {
    const fragment = renderNodeTitleHtml(
      {
        type: 'database',
        key: 'conn-1-db-app',
        title: 'app_db',
        dataRef: {
          id: 'conn-1',
          dbName: 'app_db',
          pinnedSidebarDatabase: true,
        },
      },
      'success',
    );

    const titleEl = fragment.querySelector('.gn-v2-tree-title[data-node-type="database"]');
    const pinEl = fragment.querySelector('.gn-v2-database-pin-indicator');
    const statusDot = fragment.querySelector('.gn-v2-tree-status.is-success');

    expect(titleEl).not.toBeNull();
    expect(pinEl).not.toBeNull();
    expect(statusDot).not.toBeNull();
    expect(statusDot?.closest('.gn-v2-tree-title')).toBeNull();
    expect(pinEl?.closest('.gn-v2-tree-title')).toBeNull();
  });

  it('omits status dot when connection status is default', () => {
    const fragment = renderNodeTitleHtml(
      {
        type: 'connection',
        key: 'conn-idle',
        title: 'Idle Host',
        dataRef: { id: 'conn-idle', name: 'Idle Host', config: { type: 'mysql' } },
      },
      'default',
    );

    expect(fragment.querySelector('.gn-v2-tree-status')).toBeNull();
  });

  it('guards tree-title hover transform in controlsAndWorkspacesMotion.css against status dots and reduced motion', () => {
    const css = readFileSync(
      resolve(__dirname, '../../styles/motion/controlsAndWorkspacesMotion.css'),
      'utf8',
    ).replace(/\/\*[\s\S]*?\*\//g, '');

    const treeHoverRules = Array.from(css.matchAll(/([^{}@]+)\{([^{}]+)\}/g))
      .filter(([, selector, body]) => selector.includes('.gn-v2-tree-title') && /\btransform\s*:/i.test(body));

    expect(treeHoverRules.length).toBeGreaterThan(0);
    for (const [, selector] of treeHoverRules) {
      expect(selector).toContain(':not(:has(.gn-v2-tree-status))');
      expect(selector).toContain(':not([data-motion-level="reduced"])');
      expect(selector).toContain(':not(.gn-reduce-motion)');
      expect(selector).toContain(':not(.gn-low-spec)');
    }
  });
});
