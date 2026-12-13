import React from 'react';
import { Button, Dropdown, Segmented, Switch, Tooltip, type MenuProps } from 'antd';
import {
  ApartmentOutlined,
  BranchesOutlined,
  CompassOutlined,
  CopyOutlined,
  DatabaseOutlined,
  DownloadOutlined,
  EyeInvisibleOutlined,
  FileImageOutlined,
  FileMarkdownOutlined,
  FileTextOutlined,
  LayoutOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  ReloadOutlined,
} from '@ant-design/icons';
import { t } from '../../i18n';
import type { DatabaseErFieldDisplayMode, DatabaseErGraphResult } from './databaseErDiagramModel';
import type { DatabaseErLayoutDirection } from './databaseErLayout';

export type DatabaseErExportFormat = 'copy-mermaid' | 'mmd' | 'md' | 'svg' | 'png';

export interface DatabaseErDiagramToolbarProps {
  title: string;
  graph: DatabaseErGraphResult | null;
  panelOpen: boolean;
  direction: DatabaseErLayoutDirection;
  fieldDisplayMode: DatabaseErFieldDisplayMode;
  includeInferredRelations: boolean;
  hideIsolatedTables: boolean;
  showMiniMap: boolean;
  loading: boolean;
  reloading: boolean;
  exporting: boolean;
  onTogglePanel: () => void;
  onDirectionChange: (direction: DatabaseErLayoutDirection) => void;
  onAutoLayout: () => void;
  onFieldDisplayModeChange: (mode: DatabaseErFieldDisplayMode) => void;
  onToggleInferredRelations: (checked: boolean) => void;
  onToggleHideIsolated: (checked: boolean) => void;
  onToggleMiniMap: (checked: boolean) => void;
  onExport: (format: DatabaseErExportFormat) => void;
  onReload: () => void;
}

const DatabaseErDiagramToolbar: React.FC<DatabaseErDiagramToolbarProps> = ({
  title,
  graph,
  panelOpen,
  direction,
  fieldDisplayMode,
  includeInferredRelations,
  hideIsolatedTables,
  showMiniMap,
  loading,
  reloading,
  exporting,
  onTogglePanel,
  onDirectionChange,
  onAutoLayout,
  onFieldDisplayModeChange,
  onToggleInferredRelations,
  onToggleHideIsolated,
  onToggleMiniMap,
  onExport,
  onReload,
}) => {
  const hasVisibleNodes = Boolean(graph && graph.visibleTableCount > 0);

  const exportMenuItems: MenuProps['items'] = [
    {
      key: 'copy-mermaid',
      icon: <CopyOutlined />,
      label: t('er_diagram.export.copy_mermaid'),
    },
    {
      key: 'mmd',
      icon: <FileTextOutlined />,
      label: t('er_diagram.export.save_mmd'),
    },
    {
      key: 'md',
      icon: <FileMarkdownOutlined />,
      label: t('er_diagram.export.save_markdown'),
    },
    { type: 'divider' },
    {
      key: 'svg',
      icon: <FileImageOutlined />,
      label: t('er_diagram.export.save_svg'),
    },
    {
      key: 'png',
      icon: <FileImageOutlined />,
      label: t('er_diagram.export.save_png'),
    },
  ];

  return (
    <header className="gn-db-er-toolbar" data-db-er-toolbar="true">
      <div className="gn-db-er-toolbar-left">
        <Tooltip title={panelOpen ? t('er_diagram.toolbar.hide_panel') : t('er_diagram.toolbar.show_panel')}>
          <Button
            size="small"
            type="text"
            icon={panelOpen ? <MenuFoldOutlined /> : <MenuUnfoldOutlined />}
            onClick={onTogglePanel}
            data-db-er-action="toggle-panel"
          />
        </Tooltip>
        <div className="gn-db-er-toolbar-heading">
          <span className="gn-db-er-toolbar-badge">{t('er_diagram.toolbar.scope_badge')}</span>
          <strong title={title}>{title}</strong>
        </div>
        <div className="gn-db-er-summary-chips">
          <span className="gn-db-er-chip" data-db-er-stat="tables">
            <DatabaseOutlined />
            {t('er_diagram.toolbar.table_count', {
              visible: graph?.visibleTableCount ?? 0,
              total: graph?.totalTableCount ?? 0,
            })}
          </span>
          <span className="gn-db-er-chip" data-db-er-stat="physical-relations">
            <ApartmentOutlined />
            {t('er_diagram.toolbar.physical_relation_count', {
              count: graph?.physicalRelationCount ?? 0,
            })}
          </span>
          {includeInferredRelations && (
            <span className="gn-db-er-chip is-inferred" data-db-er-stat="inferred-relations">
              <BranchesOutlined />
              {t('er_diagram.toolbar.inferred_relation_count', {
                count: graph?.inferredRelationCount ?? 0,
              })}
            </span>
          )}
        </div>
      </div>

      <div className="gn-db-er-toolbar-right">
        <Segmented
          size="small"
          value={direction}
          onChange={(val) => onDirectionChange(val as DatabaseErLayoutDirection)}
          options={[
            { label: t('er_diagram.toolbar.layout_lr'), value: 'LR' },
            { label: t('er_diagram.toolbar.layout_tb'), value: 'TB' },
          ]}
        />

        <Tooltip title={t('er_diagram.toolbar.auto_layout')}>
          <Button
            size="small"
            icon={<LayoutOutlined />}
            onClick={onAutoLayout}
            disabled={!hasVisibleNodes}
            data-db-er-action="auto-layout"
          >
            {t('er_diagram.toolbar.auto_layout')}
          </Button>
        </Tooltip>

        <Segmented
          size="small"
          value={fieldDisplayMode}
          onChange={(val) => onFieldDisplayModeChange(val as DatabaseErFieldDisplayMode)}
          options={[
            { label: t('er_diagram.toolbar.fields_keys'), value: 'keys' },
            { label: t('er_diagram.toolbar.fields_preview'), value: 'preview' },
            { label: t('er_diagram.toolbar.fields_all'), value: 'all' },
          ]}
        />

        <Tooltip title={t('er_diagram.toolbar.infer_relations_tooltip')}>
          <label className="gn-db-er-switch-item">
            <BranchesOutlined />
            <span>{t('er_diagram.toolbar.infer_relations')}</span>
            <Switch
              size="small"
              checked={includeInferredRelations}
              onChange={onToggleInferredRelations}
              data-db-er-toggle="inferred"
            />
          </label>
        </Tooltip>

        <Tooltip title={t('er_diagram.toolbar.hide_isolated_tooltip')}>
          <label className="gn-db-er-switch-item">
            <EyeInvisibleOutlined />
            <span>{t('er_diagram.toolbar.hide_isolated')}</span>
            <Switch
              size="small"
              checked={hideIsolatedTables}
              onChange={onToggleHideIsolated}
              data-db-er-toggle="hide-isolated"
            />
          </label>
        </Tooltip>

        <Tooltip title={t('er_diagram.toolbar.minimap_tooltip')}>
          <Button
            size="small"
            type={showMiniMap ? 'primary' : 'default'}
            ghost={showMiniMap}
            icon={<CompassOutlined />}
            onClick={() => onToggleMiniMap(!showMiniMap)}
            data-db-er-action="toggle-minimap"
          />
        </Tooltip>

        <Dropdown
          menu={{
            items: exportMenuItems,
            onClick: ({ key }) => onExport(key as DatabaseErExportFormat),
          }}
          trigger={['click']}
          disabled={!hasVisibleNodes || exporting}
        >
          <Button
            size="small"
            icon={<DownloadOutlined />}
            loading={exporting}
            disabled={!hasVisibleNodes}
            data-db-er-action="export-menu"
          >
            {t('er_diagram.export.button')}
          </Button>
        </Dropdown>

        <Tooltip title={t('common.refresh')}>
          <Button
            size="small"
            icon={<ReloadOutlined />}
            onClick={onReload}
            loading={loading || reloading}
            data-db-er-action="refresh"
          />
        </Tooltip>
      </div>
    </header>
  );
};

export default DatabaseErDiagramToolbar;
