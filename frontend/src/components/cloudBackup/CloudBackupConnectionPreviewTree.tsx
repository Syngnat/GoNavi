import React from 'react';
import { getDbIcon } from '../DatabaseIcons';
import {
  GnChevronDownIcon,
  GnDatabaseIcon,
  GnFolderIcon,
  GnFolderOpenIcon,
} from '../icons/gnIcons';
import { RedisOverflowTooltip } from '../redisViewer/RedisInspectorControls';
import type { CloudBackupConnectionTreeNode } from './cloudBackupConnectionTree';

interface CloudBackupConnectionPreviewTreeProps {
  nodes: CloudBackupConnectionTreeNode[];
  categoryId: string;
  depth?: number;
  collapsedGroups: Record<string, boolean>;
  activeItemKey?: string | null;
  loadingItemKey?: string | null;
  onToggleGroup: (groupId: string) => void;
  onSelectItem?: (category: string, itemKey: string) => void;
}

export const CloudBackupConnectionPreviewTree: React.FC<CloudBackupConnectionPreviewTreeProps> = ({
  nodes,
  categoryId,
  depth = 0,
  collapsedGroups,
  activeItemKey = null,
  loadingItemKey = null,
  onToggleGroup,
  onSelectItem,
}) => {
  if (nodes.length === 0) return null;

  return (
    <ul
      className={
        depth === 0
          ? 'gonavi-cloud-backup-remote-preview__files gonavi-cloud-backup-remote-preview__connections gn-v2-cb-conn-tree'
          : 'gn-v2-cb-conn-group-children'
      }
    >
      {nodes.map((node, index) => {
        if (node.kind === 'group') {
          const isCollapsed = Boolean(collapsedGroups[node.id]);
          return (
            <li
              key={`group:${node.id}`}
              className={`gn-v2-cb-conn-group${isCollapsed ? ' is-collapsed' : ''}`}
            >
              <button
                type="button"
                className="gn-v2-cb-conn-group-btn"
                aria-expanded={!isCollapsed}
                onClick={() => onToggleGroup(node.id)}
              >
                <GnChevronDownIcon
                  className={`gonavi-cloud-backup-remote-preview__chevron${isCollapsed ? ' is-collapsed' : ''}`}
                  aria-hidden="true"
                />
                <span className="gn-v2-cb-conn-group-icon" aria-hidden="true">
                  {isCollapsed ? <GnFolderIcon /> : <GnFolderOpenIcon />}
                </span>
                <RedisOverflowTooltip text={node.name}>
                  <span className="gn-v2-cb-conn-group-name">{node.name}</span>
                </RedisOverflowTooltip>
                <span className="gn-v2-cb-conn-group-count is-mono">{node.totalConnectionCount}</span>
              </button>
              {!isCollapsed && node.children.length > 0 ? (
                <CloudBackupConnectionPreviewTree
                  nodes={node.children}
                  categoryId={categoryId}
                  depth={depth + 1}
                  collapsedGroups={collapsedGroups}
                  activeItemKey={activeItemKey}
                  loadingItemKey={loadingItemKey}
                  onToggleGroup={onToggleGroup}
                  onSelectItem={onSelectItem}
                />
              ) : null}
            </li>
          );
        }

        const conn = node.connection;
        const id = String(conn.id || '').trim();
        const name = String(conn.name || '').trim() || id;
        const host = String(conn.host || '').trim();
        const itemKey = id || name;
        const compositeKey = `${categoryId}:${itemKey}`;
        const isActive = activeItemKey === compositeKey;
        const isLoading = loadingItemKey === compositeKey;
        const title = host ? `${name} · ${host}` : name;
        const resolvedIconType = String(conn.iconType || conn.type || '').trim();

        return (
          <li
            key={`conn:${itemKey}:${index}`}
            title={title}
            className={[
              'gn-v2-cb-conn-leaf',
              onSelectItem ? 'is-selectable' : '',
              isActive ? 'is-active' : '',
              isLoading ? 'is-loading' : '',
            ].filter(Boolean).join(' ')}
            onClick={onSelectItem ? () => onSelectItem(categoryId, itemKey) : undefined}
          >
            <span className="gn-v2-cb-conn-db-icon" aria-hidden="true">
              {resolvedIconType
                ? getDbIcon(resolvedIconType, conn.iconColor || undefined, 16)
                : <GnDatabaseIcon />}
            </span>
            <span className="gn-v2-cb-conn-inline">
              <RedisOverflowTooltip text={name}>
                <span className="gonavi-cloud-backup-remote-preview__connection-name">{name}</span>
              </RedisOverflowTooltip>
              {host ? (
                <RedisOverflowTooltip text={host} monospace>
                  <span className="gonavi-cloud-backup-remote-preview__connection-host">{host}</span>
                </RedisOverflowTooltip>
              ) : null}
            </span>
          </li>
        );
      })}
    </ul>
  );
};
