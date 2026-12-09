import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Button, Empty, Spin, message } from 'antd';
import { ExportImageFile, ExportTextFile } from '../../../wailsjs/go/app/App';
import { t } from '../../i18n';
import { useStore } from '../../store';
import type { TabData } from '../../types';
import { BACKEND_CANCELLED_MESSAGE } from '../../utils/connectionExport';
import { normalizeErQualifiedName } from '../dataGridErDiagramModel';
import {
  buildDatabaseErGraph,
  collectPhysicalRelationsFromSnapshot,
  computeInitialSelectedTableKeys,
  DATABASE_ER_LARGE_DB_THRESHOLD,
  type DatabaseErFieldDisplayMode,
} from './databaseErDiagramModel';
import { type DatabaseErLayoutDirection } from './databaseErLayout';
import {
  DARK_SVG_PALETTE,
  LIGHT_SVG_PALETTE,
  renderErSvgToPngDataUrl,
  serializeErDiagramToMarkdown,
  serializeErDiagramToMermaid,
  serializeErDiagramToSvg,
} from './erDiagramExporters';
import DatabaseErDiagramCanvas, { type DatabaseErCanvasHandle } from './DatabaseErDiagramCanvas';
import DatabaseErDiagramTablePanel from './DatabaseErDiagramTablePanel';
import DatabaseErDiagramToolbar, { type DatabaseErExportFormat } from './DatabaseErDiagramToolbar';
import { useDatabaseErDiagram } from './useDatabaseErDiagram';
import './DatabaseErDiagramWorkbench.css';

export interface DatabaseErDiagramWorkbenchProps {
  tab: TabData;
}

const DatabaseErDiagramWorkbench: React.FC<DatabaseErDiagramWorkbenchProps> = ({ tab }) => {
  const connections = useStore((state) => state.connections);
  const theme = useStore((state) => state.theme);
  const addTab = useStore((state) => state.addTab);

  const canvasRef = useRef<DatabaseErCanvasHandle | null>(null);
  const [panelOpen, setPanelOpen] = useState(true);
  const [direction, setDirection] = useState<DatabaseErLayoutDirection>('LR');
  const [layoutNonce, setLayoutNonce] = useState(0);
  const [fieldDisplayMode, setFieldDisplayMode] = useState<DatabaseErFieldDisplayMode>('preview');
  const [includeInferredRelations, setIncludeInferredRelations] = useState(false);
  const [hideIsolatedTables, setHideIsolatedTables] = useState(false);
  const [showMiniMap, setShowMiniMap] = useState(true);
  const [searchKeyword, setSearchKeyword] = useState('');
  const [schemaFilter, setSchemaFilter] = useState('');
  const [selectedTableKeys, setSelectedTableKeys] = useState<Set<string>>(new Set());
  const [expandedNodeIds, setExpandedNodeIds] = useState<Set<string>>(new Set());
  const [largeDbNoticeVisible, setLargeDbNoticeVisible] = useState(false);
  const [exporting, setExporting] = useState(false);

  const initializedSignatureRef = useRef('');

  const { snapshot, loading, reloading, error, reload } = useDatabaseErDiagram({
    connections,
    connectionId: tab.connectionId,
    dbName: tab.dbName,
    schemaName: tab.schemaName,
  });

  const allPhysicalRelations = useMemo(
    () => (snapshot ? collectPhysicalRelationsFromSnapshot(snapshot.tables) : []),
    [snapshot],
  );

  useEffect(() => {
    if (!snapshot) {
      return;
    }
    const signature = [
      tab.connectionId,
      tab.dbName || '',
      tab.schemaName || '',
      tab.erDiagramRequestKey || '',
      (tab.erDiagramInitialTables || []).join(','),
      snapshot.tables.length,
    ].join('|');

    if (initializedSignatureRef.current === signature) {
      return;
    }
    initializedSignatureRef.current = signature;

    const initial = computeInitialSelectedTableKeys(
      snapshot.tables,
      allPhysicalRelations,
      tab.erDiagramInitialTables,
      DATABASE_ER_LARGE_DB_THRESHOLD,
    );
    setSelectedTableKeys(new Set(initial.selectedKeys));
    setLargeDbNoticeVisible(initial.truncatedByLargeDbGuard);
    setExpandedNodeIds(new Set());
  }, [
    allPhysicalRelations,
    snapshot,
    tab.connectionId,
    tab.dbName,
    tab.erDiagramInitialTables,
    tab.erDiagramRequestKey,
    tab.schemaName,
  ]);

  const graph = useMemo(() => {
    if (!snapshot) {
      return null;
    }
    return buildDatabaseErGraph({
      tables: snapshot.tables,
      selectedTableKeys,
      includeInferredRelations,
      hideIsolatedTables,
      fieldDisplayMode,
    });
  }, [fieldDisplayMode, hideIsolatedTables, includeInferredRelations, selectedTableKeys, snapshot]);

  const activeAllRelations = useMemo(() => {
    if (!graph) {
      return [];
    }
    return includeInferredRelations
      ? [...graph.allPhysicalRelations, ...graph.allInferredRelations]
      : graph.allPhysicalRelations;
  }, [graph, includeInferredRelations]);

  const title = useMemo(
    () => [tab.dbName || snapshot?.database, tab.schemaName || snapshot?.schema].filter(Boolean).join(' · ')
      || tab.title
      || t('er_diagram.tab.fallback_title'),
    [snapshot?.database, snapshot?.schema, tab.dbName, tab.schemaName, tab.title],
  );

  const handleToggleTable = useCallback((tableKey: string) => {
    setSelectedTableKeys((current) => {
      const next = new Set(current);
      if (next.has(tableKey)) {
        next.delete(tableKey);
      } else {
        next.add(tableKey);
      }
      return next;
    });
  }, []);

  const handleSelectAll = useCallback((tableKeys: string[]) => {
    setSelectedTableKeys((current) => {
      const next = new Set(current);
      tableKeys.forEach((key) => next.add(key));
      return next;
    });
    setLargeDbNoticeVisible(false);
  }, []);

  const handleLoadAllTables = useCallback(() => {
    if (!snapshot) {
      return;
    }
    setSelectedTableKeys(new Set(snapshot.tables.map((item) => normalizeErQualifiedName(item.tableName))));
    setLargeDbNoticeVisible(false);
  }, [snapshot]);

  const handleClearSelection = useCallback(() => {
    setSelectedTableKeys(new Set());
    setLargeDbNoticeVisible(false);
  }, []);

  const handleSelectRelatedOnly = useCallback(() => {
    if (!snapshot) {
      return;
    }
    const relatedKeys = new Set<string>();
    activeAllRelations.forEach((rel) => {
      relatedKeys.add(normalizeErQualifiedName(rel.sourceTableName));
      relatedKeys.add(normalizeErQualifiedName(rel.targetTableName));
    });
    setSelectedTableKeys(relatedKeys);
    setLargeDbNoticeVisible(false);
  }, [activeAllRelations, snapshot]);

  const handleInvertSelection = useCallback((tableKeys: string[]) => {
    setSelectedTableKeys((current) => {
      const next = new Set(current);
      tableKeys.forEach((key) => {
        if (next.has(key)) {
          next.delete(key);
        } else {
          next.add(key);
        }
      });
      return next;
    });
  }, []);

  const handleFocusTable = useCallback((nodeId: string, tableKey: string) => {
    const needsSelect = !selectedTableKeys.has(tableKey);
    const isHiddenIsolated = hideIsolatedTables && Boolean(graph && !graph.nodes.some((node) => node.id === nodeId));
    if (needsSelect) {
      setSelectedTableKeys((current) => new Set([...current, tableKey]));
    }
    if (isHiddenIsolated) {
      setHideIsolatedTables(false);
    }
    if (needsSelect || isHiddenIsolated) {
      globalThis.setTimeout(() => {
        canvasRef.current?.focusNode(nodeId);
      }, 60);
      return;
    }
    canvasRef.current?.focusNode(nodeId);
  }, [graph, hideIsolatedTables, selectedTableKeys]);

  const handleToggleNodeExpanded = useCallback((nodeId: string) => {
    setExpandedNodeIds((current) => {
      const next = new Set(current);
      if (next.has(nodeId)) {
        next.delete(nodeId);
      } else {
        next.add(nodeId);
      }
      return next;
    });
  }, []);

  const handleOpenTable = useCallback((tableName: string) => {
    const cleanName = String(tableName || '').trim();
    if (!cleanName) {
      return;
    }
    addTab({
      id: `table-${tab.connectionId}-${tab.dbName || ''}-${cleanName}`,
      title: cleanName,
      type: 'table',
      connectionId: tab.connectionId,
      dbName: tab.dbName,
      tableName: cleanName,
      schemaName: tab.schemaName,
    });
  }, [addTab, tab.connectionId, tab.dbName, tab.schemaName]);

  const handleDesignTable = useCallback((tableName: string) => {
    const cleanName = String(tableName || '').trim();
    if (!cleanName) {
      return;
    }
    addTab({
      id: `design-${tab.connectionId}-${tab.dbName || ''}-${cleanName}`,
      title: t('table_overview.tab.design_table_title', { table: cleanName }),
      type: 'design',
      connectionId: tab.connectionId,
      dbName: tab.dbName,
      tableName: cleanName,
      schemaName: tab.schemaName,
    });
  }, [addTab, tab.connectionId, tab.dbName, tab.schemaName]);

  const handleExport = useCallback(async (format: DatabaseErExportFormat) => {
    if (!graph || graph.visibleTableCount === 0) {
      return;
    }
    const baseFileName = [tab.dbName || snapshot?.database || 'database', tab.schemaName || snapshot?.schema, 'er']
      .filter(Boolean)
      .join('-');

    setExporting(true);
    try {
      if (format === 'copy-mermaid') {
        const mermaidSource = serializeErDiagramToMermaid(graph);
        await navigator.clipboard.writeText(mermaidSource);
        message.success(t('er_diagram.export.copy_mermaid_success'));
        return;
      }

      if (format === 'mmd' || format === 'md') {
        const content = format === 'mmd'
          ? serializeErDiagramToMermaid(graph)
          : serializeErDiagramToMarkdown(graph, {
            database: tab.dbName || snapshot?.database || '',
            schema: tab.schemaName || snapshot?.schema || '',
          });
        const res = await ExportTextFile(baseFileName, content, format);
        if (!res?.success) {
          if (res?.message && res.message !== BACKEND_CANCELLED_MESSAGE) {
            message.error(t('er_diagram.export.failed', { detail: res.message }));
          }
          return;
        }
        message.success(t('er_diagram.export.success'));
        return;
      }

      const exportNodes = canvasRef.current?.getExportNodes() || [];
      const svgMarkup = serializeErDiagramToSvg({
        nodes: exportNodes,
        edges: graph.edges,
        direction,
        palette: theme === 'dark' ? DARK_SVG_PALETTE : LIGHT_SVG_PALETTE,
        title,
      });

      if (format === 'svg') {
        const res = await ExportTextFile(baseFileName, svgMarkup, 'svg');
        if (!res?.success) {
          if (res?.message && res.message !== BACKEND_CANCELLED_MESSAGE) {
            message.error(t('er_diagram.export.failed', { detail: res.message }));
          }
          return;
        }
        message.success(t('er_diagram.export.success'));
        return;
      }

      const pngDataUrl = await renderErSvgToPngDataUrl(svgMarkup, 2);
      const res = await ExportImageFile(baseFileName, pngDataUrl, 'png');
      if (!res?.success) {
        if (res?.message && res.message !== BACKEND_CANCELLED_MESSAGE) {
          message.error(t('er_diagram.export.failed', { detail: res.message }));
        }
        return;
      }
      message.success(t('er_diagram.export.success'));
    } catch (err: unknown) {
      const detail = err instanceof Error ? err.message : String(err || '');
      message.error(t('er_diagram.export.failed', { detail }));
    } finally {
      setExporting(false);
    }
  }, [direction, graph, snapshot?.database, snapshot?.schema, tab.dbName, tab.schemaName, theme, title]);

  return (
    <div className="gn-db-er-workbench" data-db-er-workbench="true">
      <DatabaseErDiagramToolbar
        title={title}
        graph={graph}
        panelOpen={panelOpen}
        direction={direction}
        fieldDisplayMode={fieldDisplayMode}
        includeInferredRelations={includeInferredRelations}
        hideIsolatedTables={hideIsolatedTables}
        showMiniMap={showMiniMap}
        loading={loading}
        reloading={reloading}
        exporting={exporting}
        onTogglePanel={() => setPanelOpen((open) => !open)}
        onDirectionChange={setDirection}
        onAutoLayout={() => setLayoutNonce((nonce) => nonce + 1)}
        onFieldDisplayModeChange={setFieldDisplayMode}
        onToggleInferredRelations={setIncludeInferredRelations}
        onToggleHideIsolated={setHideIsolatedTables}
        onToggleMiniMap={setShowMiniMap}
        onExport={(format) => {
          void handleExport(format);
        }}
        onReload={reload}
      />

      <div className="gn-db-er-body">
        {panelOpen && snapshot && (
          <DatabaseErDiagramTablePanel
            tables={snapshot.tables}
            selectedTableKeys={selectedTableKeys}
            activeRelations={activeAllRelations}
            searchKeyword={searchKeyword}
            schemaFilter={schemaFilter}
            onSearchChange={setSearchKeyword}
            onSchemaFilterChange={setSchemaFilter}
            onToggleTable={handleToggleTable}
            onSelectAll={handleSelectAll}
            onClearSelection={handleClearSelection}
            onSelectRelatedOnly={handleSelectRelatedOnly}
            onInvertSelection={handleInvertSelection}
            onFocusTable={handleFocusTable}
          />
        )}

        <main className="gn-db-er-stage">
          {error && (
            <div className="gn-db-er-banner">
              <Alert type="error" showIcon message={error} />
            </div>
          )}

          {!error && snapshot?.partial && (
            <div className="gn-db-er-banner">
              <Alert
                type="warning"
                showIcon
                message={t('er_diagram.banner.partial_warning', { count: snapshot.warnings.length || 1 })}
              />
            </div>
          )}

          {!error && largeDbNoticeVisible && snapshot && (
            <div className="gn-db-er-banner" data-db-er-large-db-banner="true">
              <Alert
                type="info"
                showIcon
                message={t('er_diagram.banner.large_db_guard', {
                  shown: selectedTableKeys.size,
                  total: snapshot.tables.length,
                })}
                action={(
                  <Button
                    size="small"
                    type="primary"
                    ghost
                    data-db-er-action="load-all-tables"
                    onClick={handleLoadAllTables}
                  >
                    {t('er_diagram.banner.load_all_tables', { total: snapshot.tables.length })}
                  </Button>
                )}
              />
            </div>
          )}

          <div className="gn-db-er-canvas-wrap">
            <Spin spinning={loading || reloading}>
              {graph && graph.visibleTableCount > 0 ? (
                <DatabaseErDiagramCanvas
                  ref={canvasRef}
                  graph={graph}
                  direction={direction}
                  fieldDisplayMode={fieldDisplayMode}
                  layoutNonce={layoutNonce}
                  expandedNodeIds={expandedNodeIds}
                  showMiniMap={showMiniMap}
                  includeInferredRelations={includeInferredRelations}
                  onToggleNodeExpanded={handleToggleNodeExpanded}
                  onOpenTable={handleOpenTable}
                  onDesignTable={handleDesignTable}
                />
              ) : !loading && !error ? (
                <div className="gn-db-er-empty-state">
                  <Empty
                    description={
                      snapshot && snapshot.tables.length === 0
                        ? t('er_diagram.empty.no_tables')
                        : hideIsolatedTables && graph && graph.hiddenIsolatedCount > 0
                          ? t('er_diagram.empty.all_isolated_hidden')
                          : t('er_diagram.empty.no_selected_tables')
                    }
                  >
                    {hideIsolatedTables && graph && graph.hiddenIsolatedCount > 0 && (
                      <Button size="small" onClick={() => setHideIsolatedTables(false)}>
                        {t('er_diagram.empty.show_isolated_tables')}
                      </Button>
                    )}
                  </Empty>
                </div>
              ) : (
                <div className="gn-db-er-loading-placeholder" />
              )}
            </Spin>
          </div>
        </main>
      </div>
    </div>
  );
};

export default DatabaseErDiagramWorkbench;
