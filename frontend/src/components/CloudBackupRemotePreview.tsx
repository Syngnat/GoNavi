import React, { useMemo, useState } from 'react';
import { Tooltip, Typography } from 'antd';
import {
  GnChevronDownIcon,
  GnConfigFileIcon,
  GnDatabaseIcon,
  GnFolderOpenIcon,
  GnRefreshIcon,
} from './icons/gnIcons';
import { RedisOverflowTooltip } from './redisViewer/RedisInspectorControls';
import type { CloudBackupRestorePreview } from './CloudBackupRestoreDialog';
import {
  getCloudBackupCategoryCountLabel,
  getCloudBackupCategoryLabel,
} from './CloudBackupCategorySelector';
import {
  buildCloudBackupConnectionPreviewTree,
  collectCloudBackupConnectionGroupIds,
} from './cloudBackup/cloudBackupConnectionTree';
import { CloudBackupConnectionPreviewTree } from './cloudBackup/CloudBackupConnectionPreviewTree';

type Translate = (key: string, params?: any) => string;

type Props = {
  preview: CloudBackupRestorePreview;
  providerLabel: string;
  t: Translate;
  embedded?: boolean;
  activeItemKey?: string | null;
  loadingItemKey?: string | null;
  onSelectItem?: (category: string, itemKey: string) => void;
};

const fallback = (t: Translate, key: string, value: string, params?: any): string => {
  const translated = t(key, params);
  return translated === key ? value : translated;
};

const formatTimestamp = (value?: string): string => {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
};

const splitFilePath = (value: string): { directory: string; name: string } => {
  const normalized = String(value || '').replace(/\\/g, '/');
  const separator = normalized.lastIndexOf('/');
  if (separator < 0) return { directory: '', name: normalized };
  return {
    directory: normalized.slice(0, separator),
    name: normalized.slice(separator + 1),
  };
};

export default function CloudBackupRemotePreview({
  preview,
  providerLabel,
  t,
  embedded = false,
  activeItemKey = null,
  loadingItemKey = null,
  onSelectItem,
}: Props) {
  const backupTime = formatTimestamp(preview.createdAt);
  const categories = useMemo(
    () => (Array.isArray(preview.categories) ? preview.categories : []),
    [preview.categories],
  );
  const connectionCategory = useMemo(
    () => categories.find((cat) => cat.id === 'connections'),
    [categories],
  );
  const connectionTreeNodes = useMemo(
    () => buildCloudBackupConnectionPreviewTree(
      Array.isArray(connectionCategory?.connections) ? connectionCategory.connections : [],
      preview.connectionSidebarLayout,
    ),
    [connectionCategory?.connections, preview.connectionSidebarLayout],
  );
  const connectionGroupIds = useMemo(
    () => collectCloudBackupConnectionGroupIds(connectionTreeNodes),
    [connectionTreeNodes],
  );
  const [collapsedMap, setCollapsedMap] = useState<Record<string, boolean>>({});
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const allCollapsed = categories.length > 0 && categories.every((cat) => Boolean(collapsedMap[cat.id]));

  const toggleCategory = (id: string) => {
    setCollapsedMap((current) => ({ ...current, [id]: !current[id] }));
  };

  const toggleConnectionGroup = (groupId: string) => {
    setCollapsedGroups((current) => ({ ...current, [groupId]: !current[groupId] }));
  };

  const toggleAllCategories = () => {
    if (allCollapsed) {
      setCollapsedMap({});
      setCollapsedGroups({});
      return;
    }
    const next: Record<string, boolean> = {};
    categories.forEach((cat) => { next[cat.id] = true; });
    setCollapsedMap(next);
    const nextGroups: Record<string, boolean> = {};
    connectionGroupIds.forEach((groupId) => { nextGroups[groupId] = true; });
    setCollapsedGroups(nextGroups);
  };

  const connectionCount = getCloudBackupCategoryCountLabel(t, {
    id: 'connections',
    itemCount: preview.connectionCount,
  });
  const fileCount = getCloudBackupCategoryCountLabel(t, {
    id: 'saved_queries',
    itemCount: preview.fileCount,
  });
  const restartTooltip = fallback(
    t,
    'app.cloud_backup.preview.restart_tooltip',
    'Restoring this category writes config files that are loaded on startup. Restart GoNavi after restore to take full effect (connections and queries apply immediately).',
  );

  return (
    <section
      className={`gonavi-cloud-backup-remote-preview${embedded ? ' is-embedded' : ''}`}
      aria-label={fallback(t, 'app.cloud_backup.preview.title', 'Remote backup contents')}
    >
      <header className="gonavi-cloud-backup-remote-preview__header">
        <div className="gonavi-cloud-backup-remote-preview__heading">
          {!embedded ? (
            <Typography.Text strong>
              {fallback(t, 'app.cloud_backup.preview.title', 'Remote backup contents')}
            </Typography.Text>
          ) : null}
          <Typography.Text type="secondary">
            {fallback(
              t,
              'app.cloud_backup.preview.subtitle',
              `${providerLabel} · Backed up at ${backupTime}`,
              { provider: providerLabel, time: backupTime },
            )}
          </Typography.Text>
        </div>
        <div className="gonavi-cloud-backup-remote-preview__metrics">
          <span><GnDatabaseIcon aria-hidden="true" />{connectionCount}</span>
          <span><GnConfigFileIcon aria-hidden="true" />{fileCount}</span>
          {categories.length > 1 ? (
            <button
              type="button"
              className="gonavi-cloud-backup-remote-preview__collapse-all"
              onClick={toggleAllCategories}
            >
              {allCollapsed
                ? fallback(t, 'app.cloud_backup.preview.expand_all', 'Expand all')
                : fallback(t, 'app.cloud_backup.preview.collapse_all', 'Collapse all')}
            </button>
          ) : null}
        </div>
      </header>

      <div className="gonavi-cloud-backup-remote-preview__categories">
        {categories.length === 0 ? (
          <Typography.Text type="secondary" className="gonavi-cloud-backup-remote-preview__empty">
            {fallback(t, 'app.cloud_backup.preview.empty', 'This backup does not contain restorable content.')}
          </Typography.Text>
        ) : categories.map((category) => {
          const files = Array.isArray(category.files) ? category.files : [];
          const connections = Array.isArray(category.connections) ? category.connections : [];
          const categoryLabel = getCloudBackupCategoryLabel(t, category.id);
          const collapsed = Boolean(collapsedMap[category.id]);
          return (
            <section
              className={`gonavi-cloud-backup-remote-preview__category${collapsed ? ' is-collapsed' : ''}`}
              aria-label={categoryLabel}
              key={category.id}
            >
              <button
                type="button"
                className="gonavi-cloud-backup-remote-preview__category-heading"
                aria-expanded={!collapsed}
                onClick={() => toggleCategory(category.id)}
              >
                <span className="gonavi-cloud-backup-remote-preview__category-name">
                  <GnChevronDownIcon
                    className={`gonavi-cloud-backup-remote-preview__chevron${collapsed ? ' is-collapsed' : ''}`}
                    aria-hidden="true"
                  />
                  {category.id === 'connections'
                    ? <GnDatabaseIcon aria-hidden="true" />
                    : <GnFolderOpenIcon aria-hidden="true" />}
                  <span>{categoryLabel}</span>
                </span>
                <Typography.Text type="secondary">
                  {getCloudBackupCategoryCountLabel(t, category)}
                </Typography.Text>
                {category.restartRequired ? (
                  <Tooltip title={restartTooltip}>
                    <span
                      className="gonavi-cloud-backup-remote-preview__restart"
                      onClick={(event) => event.stopPropagation()}
                    >
                      <GnRefreshIcon aria-hidden="true" />
                      {fallback(t, 'app.cloud_backup.preview.restart_required', 'Restart required')}
                    </span>
                  </Tooltip>
                ) : null}
              </button>

              {!collapsed && files.length > 0 ? (
                <ul className="gonavi-cloud-backup-remote-preview__files">
                  {files.map((filePath) => {
                    const file = splitFilePath(filePath);
                    const compositeKey = `${category.id}:${filePath}`;
                    const isActive = activeItemKey === compositeKey;
                    const isLoading = loadingItemKey === compositeKey;
                    return (
                      <li
                        key={filePath}
                        title={filePath}
                        className={[
                          onSelectItem ? 'is-selectable' : '',
                          isActive ? 'is-active' : '',
                          isLoading ? 'is-loading' : '',
                        ].filter(Boolean).join(' ') || undefined}
                        onClick={onSelectItem ? () => onSelectItem(category.id, filePath) : undefined}
                      >
                        <GnConfigFileIcon aria-hidden="true" />
                        <span className="gonavi-cloud-backup-remote-preview__file-copy">
                          <RedisOverflowTooltip text={file.name} monospace>
                            <span className="gonavi-cloud-backup-remote-preview__file-name">{file.name}</span>
                          </RedisOverflowTooltip>
                          {file.directory ? (
                            <RedisOverflowTooltip text={filePath} monospace>
                              <span className="gonavi-cloud-backup-remote-preview__file-directory">{file.directory}</span>
                            </RedisOverflowTooltip>
                          ) : null}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              ) : null}

              {!collapsed && connections.length > 0 ? (
                <CloudBackupConnectionPreviewTree
                  nodes={connectionTreeNodes}
                  categoryId={category.id}
                  collapsedGroups={collapsedGroups}
                  activeItemKey={activeItemKey}
                  loadingItemKey={loadingItemKey}
                  onToggleGroup={toggleConnectionGroup}
                  onSelectItem={onSelectItem}
                />
              ) : null}
            </section>
          );
        })}
      </div>
    </section>
  );
}
