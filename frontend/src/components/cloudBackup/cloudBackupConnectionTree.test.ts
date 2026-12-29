import { describe, expect, it } from 'vitest';
import {
  buildCloudBackupConnectionPreviewTree,
  collectCloudBackupConnectionGroupIds,
} from './cloudBackupConnectionTree';

describe('cloudBackupConnectionTree', () => {
  it('returns a flat connection list when sidebar layout has no tags', () => {
    const nodes = buildCloudBackupConnectionPreviewTree([
      { id: 'c1', name: 'Local', type: 'mysql', host: 'localhost' },
      { id: 'c2', name: 'Cache', type: 'redis', host: '127.0.0.1' },
    ], null);

    expect(nodes.map((node) => node.kind)).toEqual(['connection', 'connection']);
    expect(collectCloudBackupConnectionGroupIds(nodes)).toEqual([]);
  });

  it('builds nested connection groups matching sidebar order and totals', () => {
    const nodes = buildCloudBackupConnectionPreviewTree(
      [
        { id: 'c1', name: 'Prod MySQL', type: 'mysql', host: '10.0.0.1' },
        { id: 'c2', name: 'Dev Redis', type: 'redis', host: '10.0.0.2' },
        { id: 'c3', name: 'Standalone SQLite', type: 'sqlite', host: '/tmp/app.db' },
      ],
      {
        initialized: true,
        revision: 3,
        connectionTags: [
          {
            id: 'tag-root',
            name: 'BeroHost',
            connectionIds: ['c1'],
            childOrder: ['connection:c1', 'tag:tag-sub'],
          },
          {
            id: 'tag-sub',
            name: '缓存',
            parentTagId: 'tag-root',
            connectionIds: ['c2'],
            childOrder: ['connection:c2'],
          },
        ],
        sidebarRootOrder: ['tag:tag-root', 'connection:c3'],
        rootSortMode: 'manual',
        rootConnectionSortMode: 'manual',
      },
    );

    expect(nodes).toHaveLength(2);
    expect(nodes[0]).toMatchObject({
      kind: 'group',
      id: 'tag-root',
      name: 'BeroHost',
      totalConnectionCount: 2,
    });
    if (nodes[0].kind === 'group') {
      expect(nodes[0].children).toHaveLength(2);
      expect(nodes[0].children[0]).toMatchObject({ kind: 'connection', id: 'c1' });
      expect(nodes[0].children[1]).toMatchObject({
        kind: 'group',
        id: 'tag-sub',
        name: '缓存',
        totalConnectionCount: 1,
      });
    }
    expect(nodes[1]).toMatchObject({ kind: 'connection', id: 'c3' });
    expect(collectCloudBackupConnectionGroupIds(nodes)).toEqual(['tag-root', 'tag-sub']);
  });
});
