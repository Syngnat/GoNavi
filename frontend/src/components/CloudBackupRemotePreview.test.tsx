import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

import CloudBackupRemotePreview from './CloudBackupRemotePreview';

vi.mock('antd', () => ({
  Tooltip: ({ children }: any) => children,
  Typography: {
    Text: ({ children, ...props }: any) => <span {...props}>{children}</span>,
  },
}));

vi.mock('@ant-design/icons', () => ({
  CloudOutlined: () => <i data-icon="cloud" />,
  DatabaseOutlined: () => <i data-icon="database" />,
  FileTextOutlined: () => <i data-icon="file" />,
  FolderOpenOutlined: () => <i data-icon="folder" />,
  ReloadOutlined: () => <i data-icon="reload" />,
}));

vi.mock('./DatabaseIcons', () => ({
  getDbIcon: (type: string) => <i data-db-icon={type} />,
}));

describe('CloudBackupRemotePreview', () => {
  it('renders remote files as grouped rows with separate names and directories', async () => {
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(
        <CloudBackupRemotePreview
          providerLabel="WebDAV"
          t={(key) => key}
          preview={{
            createdAt: '2026-07-27T03:22:04Z',
            connectionCount: 2,
            fileCount: 2,
            files: ['saved_queries/folder/report.sql', 'ai_config.json'],
            categories: [
              {
                id: 'connections',
                itemCount: 2,
                connections: [
                  { id: 'conn-1', name: 'Production', host: 'db.example.test' },
                  { id: 'conn-2', name: '', host: '127.0.0.1' },
                ],
              },
              {
                id: 'saved_queries',
                itemCount: 1,
                files: ['saved_queries/folder/report.sql'],
              },
              {
                id: 'ai_settings',
                itemCount: 1,
                files: ['ai_config.json'],
                restartRequired: true,
              },
            ],
          }}
        />,
      );
    });

    expect(renderer.root.findAllByType('li')).toHaveLength(4);
    expect(renderer.root.findAll((node) => node.props.className === 'gonavi-cloud-backup-remote-preview__file-name').map((node) => node.children.join('')))
      .toEqual(['report.sql', 'ai_config.json']);
    expect(renderer.root.findAll((node) => node.props.className === 'gonavi-cloud-backup-remote-preview__file-directory').map((node) => node.children.join('')))
      .toEqual(['saved_queries/folder']);
    expect(renderer.root.findAll((node) => node.props.className === 'gonavi-cloud-backup-remote-preview__restart')).toHaveLength(1);
    expect(renderer.root.findAll((node) => node.props.className === 'gonavi-cloud-backup-remote-preview__connection-name').map((node) => node.children.join('')))
      .toEqual(['Production', 'conn-2']);
    expect(renderer.root.findAll((node) => node.props.className === 'gonavi-cloud-backup-remote-preview__connection-host').map((node) => node.children.join('')))
      .toEqual(['db.example.test', '127.0.0.1']);
  });

  it('renders grouped connection folders with database brand logos and supports collapsing groups', async () => {
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(
        <CloudBackupRemotePreview
          providerLabel="WebDAV"
          t={(key) => key}
          preview={{
            createdAt: '2026-12-29T07:06:52Z',
            connectionCount: 2,
            fileCount: 0,
            files: [],
            connectionSidebarLayout: {
              initialized: true,
              revision: 2,
              connectionTags: [
                {
                  id: 'tag-dev',
                  name: '开发',
                  connectionIds: ['conn-redis', 'conn-mysql'],
                  childOrder: ['connection:conn-redis', 'connection:conn-mysql'],
                },
              ],
              sidebarRootOrder: ['tag:tag-dev'],
              rootSortMode: 'manual',
              rootConnectionSortMode: 'manual',
            },
            categories: [
              {
                id: 'connections',
                itemCount: 2,
                connections: [
                  { id: 'conn-redis', name: 'Redis-开发240', type: 'redis', host: '192.168.1.240' },
                  { id: 'conn-mysql', name: '开发240', type: 'mysql', host: '192.168.1.240' },
                ],
              },
            ],
          }}
        />,
      );
    });

    const groupBtn = renderer.root.find((node) => node.type === 'button' && node.props.className === 'gn-v2-cb-conn-group-btn');
    expect(groupBtn.props['aria-expanded']).toBe(true);
    expect(renderer.root.findAll((node) => node.props['data-db-icon'] === 'redis')).toHaveLength(1);
    expect(renderer.root.findAll((node) => node.props['data-db-icon'] === 'mysql')).toHaveLength(1);

    await act(async () => {
      groupBtn.props.onClick();
    });
    expect(renderer.root.findAll((node) => node.props['data-db-icon'] === 'redis')).toHaveLength(0);
  });
});
