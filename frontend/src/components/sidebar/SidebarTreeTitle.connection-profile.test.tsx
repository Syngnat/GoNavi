import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { renderSidebarV2TreeTitle } from './SidebarTreeTitle';
import { t } from '../../i18n';

const baseOptions = {
  hoverTitle: 'Connection A',
  connectionStatus: 'default' as const,
  getV2TreeMetaText: () => '',
  sidebarTableMetadataFields: [],
};

describe('SidebarTreeTitle active connection profile badge', () => {
  it('omits profile badge when connection is using default profile', () => {
    const markup = renderToStaticMarkup(
      renderSidebarV2TreeTitle({
        ...baseOptions,
        node: {
          type: 'connection',
          key: 'conn-1',
          title: 'Conn A',
          dataRef: {
            id: 'conn-1',
            name: 'Conn A',
            config: { type: 'mysql', host: '127.0.0.1', port: 3306 },
            profiles: [{ id: 'p1', name: 'A_user1', createdAt: 1, config: { type: 'mysql' } }],
          },
        },
      }),
    );

    expect(markup).toContain('Conn A');
    expect(markup).not.toContain('data-sidebar-connection-profile-badge="true"');
  });

  it('renders tag icon and profile pill badge right after connection name when switched to sub-profile', () => {
    const markup = renderToStaticMarkup(
      renderSidebarV2TreeTitle({
        ...baseOptions,
        node: {
          type: 'connection',
          key: 'conn-1',
          title: 'Conn A',
          dataRef: {
            id: 'conn-1',
            name: 'Conn A',
            activeProfileId: 'p1',
            activeProfileName: 'A_user1',
            config: { type: 'mysql', host: '127.0.0.1', port: 3306 },
            profiles: [{ id: 'p1', name: 'A_user1', createdAt: 1, config: { type: 'mysql' } }],
          },
        },
      }),
    );

    expect(markup).toContain('data-sidebar-connection-profile-badge="true"');
    expect(markup).toContain('gn-v2-tree-connection-profile-badge-icon');
    expect(markup).toContain('<span class="gn-v2-tree-connection-profile-badge-text">A_user1</span>');
    expect(markup).toContain(t('connection.profile.badge.tooltip', { name: 'A_user1' }));
    const labelIndex = markup.indexOf('>Conn A</span>');
    const badgeIndex = markup.indexOf('data-sidebar-connection-profile-badge="true"');
    expect(labelIndex).toBeGreaterThan(-1);
    expect(badgeIndex).toBeGreaterThan(labelIndex);
  });
});
