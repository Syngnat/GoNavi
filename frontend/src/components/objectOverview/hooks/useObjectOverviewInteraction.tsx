import type React from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useStore } from '../../../store';
import type { SavedConnection, TabData } from '../../../types';
import { isMacLikePlatform } from '../../../utils/appearance';
import { getShortcutPlatform } from '../../../utils/shortcuts';
import { useSidebarTableClipboard } from '../../sidebar/useSidebarTableClipboard';
import { useTableOverviewSelection } from '../../tableOverview/hooks/useTableOverviewSelection';
import {
  OVERVIEW_CONTEXT_MENU_WIDTH,
  resolveOverviewContextMenuPosition,
} from '../../tableOverview/tableOverviewModel';
import type { V2MultiViewContextMenuActionKey } from '../../v2ContextMenu/V2MultiViewContextMenuView';
import type { ObjectOverviewContextMenuState } from '../ObjectOverviewContextMenu';
import type { ObjectListKind, ObjectOverviewRow } from '../objectOverviewModel';
import { useObjectOverviewShortcuts } from './useObjectOverviewShortcuts';
import { useObjectOverviewViewActions } from './useObjectOverviewViewActions';

const OVERVIEW_CONTEXT_MENU_FALLBACK_HEIGHT = 280;

const useObjectOverviewContextMenuLifecycle = (
  contextMenu: ObjectOverviewContextMenuState | null,
  setContextMenu: React.Dispatch<React.SetStateAction<ObjectOverviewContextMenuState | null>>,
  portalRef: React.MutableRefObject<HTMLDivElement | null>,
): void => {
  useEffect(() => {
    if (!contextMenu) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target instanceof Node ? event.target : null;
      if (target && portalRef.current?.contains(target)) return;
      setContextMenu(null);
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [contextMenu, portalRef, setContextMenu]);

  useEffect(() => {
    if (!contextMenu) return;
    const frame = requestAnimationFrame(() => {
      const portal = portalRef.current;
      if (!portal) return;
      const rect = portal.getBoundingClientRect();
      const content = portal.querySelector('.gn-v2-table-context-menu') as HTMLElement | null;
      const measuredHeight = Math.max(rect.height, content?.scrollHeight || 0);
      const position = resolveOverviewContextMenuPosition(contextMenu.sourceX, contextMenu.sourceY, {
        width: rect.width || OVERVIEW_CONTEXT_MENU_WIDTH,
        height: measuredHeight || OVERVIEW_CONTEXT_MENU_FALLBACK_HEIGHT,
      });
      setContextMenu((prev) => {
        if (!prev) return prev;
        if (prev.x === position.x && prev.y === position.y && prev.maxHeight === position.maxHeight) return prev;
        return { ...prev, x: position.x, y: position.y, maxHeight: position.maxHeight };
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [contextMenu, portalRef, setContextMenu]);
};

type UseObjectOverviewInteractionInput = {
  tab: TabData;
  kind: ObjectListKind;
  connection: SavedConnection | undefined;
  schemaName?: string;
  loading: boolean;
  orderedNames: string[];
  loadData: () => Promise<void>;
};

export const useObjectOverviewInteraction = ({
  tab, kind, connection, schemaName, loading, orderedNames, loadData,
}: UseObjectOverviewInteractionInput) => {
  const connections = useStore((state) => state.connections);
  const activeTabId = useStore((state) => state.activeTabId);
  const activeShortcutPlatform = getShortcutPlatform(isMacLikePlatform());
  const contentRef = useRef<HTMLDivElement | null>(null);
  const contextMenuPortalRef = useRef<HTMLDivElement | null>(null);
  const [contextMenu, setContextMenu] = useState<ObjectOverviewContextMenuState | null>(null);
  const closeContextMenu = useCallback(() => setContextMenu(null), []);

  const selection = useTableOverviewSelection({ contentRef, orderedNames });
  const viewActions = useObjectOverviewViewActions({ tab, connection, schemaName, loadData });
  useObjectOverviewContextMenuLifecycle(contextMenu, setContextMenu, contextMenuPortalRef);

  const dbName = tab.dbName || '';
  const dataRef = { ...connection, id: tab.connectionId, dbName, schemaName: schemaName || '' };
  const viewClipboardNodes = selection.selectedNames.length > 0
    ? selection.selectedNames.map((name) => viewActions.buildViewNode(name))
    : [{ type: 'database', title: dbName, dataRef }];
  const selectedViewNodesRef = useRef<any[]>(viewClipboardNodes);
  selectedViewNodesRef.current = viewClipboardNodes;

  useSidebarTableClipboard({
    rootRef: contentRef,
    selectedNodesRef: selectedViewNodesRef,
    connectionIds: connections.map((item) => item.id),
    activeShortcutPlatform,
    blocked: kind !== 'views' || loading || Boolean(contextMenu) || Boolean(activeTabId && activeTabId !== tab.id),
    acceptedObjectKinds: ['view'],
    onCopyTables: async (sourceNodes, target) => {
      await viewActions.copyViewNodes(sourceNodes, target);
    },
  });

  useObjectOverviewShortcuts({
    contentRef, kind, loading, tabId: tab.id, activeTabId,
    selectedNames: selection.selectedNames, activeShortcutPlatform,
    hasOpenContextMenu: Boolean(contextMenu), contextMenuRowName: contextMenu?.row.name,
    onCloseContextMenu: closeContextMenu,
    onEditView: (viewName) => { void viewActions.openEditView(viewName); },
    onRenameView: viewActions.renameView,
  });

  const handleRowContextMenu = useCallback((event: React.MouseEvent, row: ObjectOverviewRow) => {
    event.preventDefault();
    event.stopPropagation();
    if (!selection.isSelected(row.name)) selection.setSelection([row.name]);
    const position = resolveOverviewContextMenuPosition(event.clientX, event.clientY, {
      width: OVERVIEW_CONTEXT_MENU_WIDTH,
      height: OVERVIEW_CONTEXT_MENU_FALLBACK_HEIGHT,
    });
    setContextMenu({
      x: position.x, y: position.y, sourceX: event.clientX, sourceY: event.clientY,
      maxHeight: position.maxHeight, row,
    });
  }, [selection]);

  const handleMultiViewAction = useCallback((names: string[], action: V2MultiViewContextMenuActionKey) => {
    switch (action) {
      case 'open-data': names.forEach((name) => viewActions.openViewData(name)); return;
      case 'view-definition': names.forEach((name) => viewActions.openViewDefinition(name)); return;
      case 'copy-view-name': void viewActions.copyViewNames(names); return;
      case 'copy-view-definition': void viewActions.copyViewDefinitions(names); return;
      case 'copy-view': void viewActions.copyViewNodes(names.map(viewActions.buildViewNode)); return;
      case 'drop-view': viewActions.dropViews(names); return;
      default: return;
    }
  }, [viewActions]);

  return {
    contentRef, contextMenu, contextMenuPortalRef, activeShortcutPlatform,
    selection, viewActions, closeContextMenu, handleRowContextMenu, handleMultiViewAction,
  };
};
