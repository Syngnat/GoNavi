import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { describe, expect, it } from 'vitest';

import type { DataSyncRunEvent } from '../model';
import { createDataSyncWorkbenchTranslate } from '../text';
import { DataSyncStudioVirtualLogTable } from './DataSyncStudioVirtualLogTable';

const buildEvents = (count: number): DataSyncRunEvent[] =>
  Array.from({ length: count }, (_, index) => {
    const seq = index + 1;
    return {
      runId: 'run-virtual-1',
      sequence: seq,
      type: seq % 100 === 0 ? 'failed' : 'log',
      message: seq === 1190 ? 'Completed table DWM_ESF_BOROUGH_DAY' : `Log event #${seq}`,
      createdAt: '2026-12-15T12:00:00Z',
    };
  });

const mountedSequences = (renderer: TestRenderer.ReactTestRenderer): number[] =>
  renderer.root
    .findAll((node) => node.type === 'div' && node.props['data-event-sequence'] !== undefined)
    .map((node) => Number(node.props['data-event-sequence']));

describe('DataSyncStudioVirtualLogTable', () => {
  it('virtualizes 2,000 events into a bounded DOM slice, defaults newest-first, and scrolls smoothly', () => {
    const t = createDataSyncWorkbenchTranslate('zh-CN');
    const items = buildEvents(2_000);
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = TestRenderer.create(<DataSyncStudioVirtualLogTable events={items} t={t} />);
    });

    const initialSeqs = mountedSequences(renderer);
    // Bounded viewport window + overscan (never mounts all 2,000 rows).
    expect(initialSeqs.length).toBeGreaterThan(10);
    expect(initialSeqs.length).toBeLessThan(60);
    // Newest-first by default: #2000 is at the very top without any pagination click.
    expect(initialSeqs[0]).toBe(2_000);

    // Scrolling deep down updates the virtual window to middle rows.
    const viewport = renderer.root.findByProps({ 'data-studio-virtual-viewport': 'true' });
    act(() => {
      viewport.props.onScroll({ currentTarget: { scrollTop: 40_000 } });
    });
    const midSeqs = mountedSequences(renderer);
    expect(midSeqs[0]).toBeLessThan(1_100);
    expect(midSeqs[0]).toBeGreaterThan(950);

    // Toggle order to oldest-first: resets to top with #1 first.
    act(() => {
      renderer.root.findByProps({ 'data-vlog-order': 'desc' }).props.onClick();
    });
    expect(mountedSequences(renderer)[0]).toBe(1);

    // Filter by keyword finds #1190 directly across all 2,000 rows.
    act(() => {
      renderer.root
        .findByProps({ 'data-vlog-search': 'true' })
        .props.onChange({ target: { value: 'DWM_ESF_BOROUGH_DAY' } });
    });
    expect(mountedSequences(renderer)).toEqual([1_190]);

    // Clear search and toggle Errors only -> shows only the 20 failed events (seq % 100 === 0).
    act(() => {
      renderer.root
        .findByProps({ 'data-vlog-search': 'true' })
        .props.onChange({ target: { value: '' } });
    });
    act(() => {
      renderer.root.findByProps({ 'data-vlog-errors-only': 'false' }).props.onClick();
    });
    expect(mountedSequences(renderer)).toHaveLength(20);
    expect(mountedSequences(renderer)[0]).toBe(100);

    act(() => renderer.unmount());
  });
});
