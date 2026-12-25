/** @vitest-environment jsdom */

import React from 'react';
import { act, create } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

const selectState = vi.hoisted(() => ({ props: null as any }));

vi.mock('../data-sync/DataSyncConnectionTreeSelect', async (importOriginal) => {
  const original = await importOriginal<typeof import('../data-sync/DataSyncConnectionTreeSelect')>();
  return {
    ...original,
    BrowserSafeTreeSelect: (props: any) => {
      selectState.props = props;
      return <div data-workbench-connection-tree="true" />;
    },
  };
});

import { useStore } from '../../store';
import { WorkbenchConnectionTreeSelect } from './WorkbenchConnectionTreeSelect';

const makeConn = (id: string, name: string, type = 'mysql') => ({
  id,
  name,
  config: { id, type, host: `${id}.internal`, port: 3306, user: 'root' },
}) as any;

describe('WorkbenchConnectionTreeSelect', () => {
  it('renders grouped sidebar connection tree with unclamped popup width and unified classes', () => {
    useStore.setState({
      connectionTags: [{ id: 'prod', name: 'PROD', connectionIds: ['c-prod-3'] }],
      sidebarRootOrder: ['tag:prod', 'connection:c-local'],
    } as any);
    const onChange = vi.fn();
    selectState.props = null;

    act(() => {
      create(
        <WorkbenchConnectionTreeSelect
          className="gn-user-mgmt-connection-select"
          popupClassName="gn-user-mgmt-connection-popup"
          connections={[
            makeConn('c-local', 'local-dev'),
            makeConn('c-prod-3', 'jayx-prod-polardb-003'),
          ]}
          value="c-prod-3"
          onChange={onChange}
        />,
      );
    });

    const props = selectState.props;
    expect(props).toBeTruthy();
    expect(props.className).toContain('gn-workbench-connection-tree-select');
    expect(props.className).toContain('gn-user-mgmt-connection-select');
    expect(props.classNames.popup.root).toContain('gn-workbench-connection-tree-popup');
    expect(props.popupMatchSelectWidth).toBe(false);
    expect(props.treeExpandedKeys).toEqual(['group:prod']);
    expect(props.treeData.map((node: any) => node.value)).toEqual(['group:prod', 'connection:c-local']);

    act(() => props.onChange('group:prod'));
    expect(onChange).not.toHaveBeenCalled();

    act(() => props.onChange('connection:c-local'));
    expect(onChange).toHaveBeenCalledWith('c-local');
  });

  it('falls back cleanly when selected value is not in selectable connections and avoids remounting', () => {
    let mountCount = 0;
    const unsupportedConn = makeConn('c-unsupported', 'legacy-redis-01', 'redis');
    useStore.setState({
      connections: [makeConn('c-local', 'local-dev'), unsupportedConn],
      connectionTags: [],
      sidebarRootOrder: [],
    } as any);

    const onChange = vi.fn();
    let renderer: ReturnType<typeof create> | null = null;
    act(() => {
      renderer = create(
        <WorkbenchConnectionTreeSelect
          connections={[makeConn('c-local', 'local-dev')]}
          fallbackConnection={unsupportedConn}
          value="c-unsupported"
          onChange={onChange}
        />,
      );
    });
    expect(selectState.props.value).toBe('connection:c-unsupported');
    const fallbackNode = selectState.props.treeData.find((node: any) => node.value === 'connection:c-unsupported');
    expect(fallbackNode).toBeTruthy();
    expect(fallbackNode.label).toBe('legacy-redis-01');
    expect(fallbackNode.disabled).toBe(true);

    // Value missing everywhere clears to undefined instead of exposing raw "connection:<id>".
    act(() => {
      renderer?.update(
        <WorkbenchConnectionTreeSelect
          connections={[makeConn('c-local', 'local-dev')]}
          value="c-deleted"
          onChange={onChange}
        />,
      );
    });
    expect(selectState.props.value).toBeUndefined();

    // Toggling from empty value to a selected connection keeps the same Tooltip/host wrapper structure.
    const hostBefore = renderer!.root.findByProps({ className: 'gn-workbench-connection-tree-select-host' });
    act(() => {
      mountCount += 1;
      renderer?.update(
        <WorkbenchConnectionTreeSelect
          connections={[makeConn('c-local', 'local-dev')]}
          value="c-local"
          onChange={onChange}
        />,
      );
    });
    const hostAfter = renderer!.root.findByProps({ className: 'gn-workbench-connection-tree-select-host' });
    expect(mountCount).toBe(1);
    expect(hostAfter).toBe(hostBefore);
    act(() => renderer?.unmount());
  });
});
