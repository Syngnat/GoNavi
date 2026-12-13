import { useEffect, useRef, type MutableRefObject } from 'react';
import { isShortcutMatch, type ShortcutPlatform } from '../../utils/shortcuts';
import type { V2MultiTableContextMenuActionKey } from '../v2ContextMenu/V2MultiTableContextMenuView';
import type { V2TableContextMenuActionKey } from '../v2ContextMenu/V2TableContextMenuView';
import { resolveMultiTableSelection } from './sidebarTableMultiSelect';

export type SidebarContextMenuShortcutTarget = {
  kind?: string;
  node?: any;
};

export const handleSidebarV2ContextMenuShortcut = ({
  event,
  contextMenu,
  shortcutPlatform,
  onTableAction,
  onMultiTableAction,
  onClose,
  selectedNodes,
}: {
  event: KeyboardEvent;
  contextMenu: SidebarContextMenuShortcutTarget | null;
  shortcutPlatform: ShortcutPlatform;
  onTableAction: (node: any, action: V2TableContextMenuActionKey) => void;
  onMultiTableAction?: (nodes: any[], action: V2MultiTableContextMenuActionKey) => void;
  onClose: () => void;
  selectedNodes?: ReadonlyArray<any>;
}): boolean => {
  if (event.key === 'Escape') {
    onClose();
    return true;
  }
  if (event.defaultPrevented || contextMenu?.kind !== 'v2-table' || !contextMenu.node) {
    return false;
  }

  if (event.key === 'F2') {
    event.preventDefault();
    event.stopPropagation();
    onClose();
    const multiTableNodes = resolveMultiTableSelection(contextMenu.node, selectedNodes);
    if (multiTableNodes && onMultiTableAction) {
      onMultiTableAction(multiTableNodes, 'rename-table');
    } else {
      onTableAction(contextMenu.node, 'rename-table');
    }
    return true;
  }

  const designShortcut = shortcutPlatform === 'mac' ? 'Meta+D' : 'Ctrl+D';
  if (isShortcutMatch(event, designShortcut)) {
    event.preventDefault();
    event.stopPropagation();
    onClose();
    onTableAction(contextMenu.node, 'design-table');
    return true;
  }

  const copyShortcut = shortcutPlatform === 'mac' ? 'Meta+C' : 'Ctrl+C';
  if (!isShortcutMatch(event, copyShortcut)) {
    return false;
  }

  event.preventDefault();
  event.stopPropagation();
  onClose();
  onTableAction(contextMenu.node, 'copy-table-name');
  return true;
};

type UseSidebarTableKeyboardShortcutsOptions = {
  activeShortcutPlatform: ShortcutPlatform;
  contextMenu: SidebarContextMenuShortcutTarget | null;
  selectedNodesRef: MutableRefObject<unknown[]>;
  lastSidebarPointerDownRef: MutableRefObject<boolean>;
  onTableAction: (node: any, action: V2TableContextMenuActionKey) => void;
  onMultiTableAction: (nodes: any[], action: V2MultiTableContextMenuActionKey) => void;
  onCloseContextMenu: () => void;
};

const EDITABLE_TARGET_SELECTOR = 'input, textarea, select, [contenteditable="true"]';
const MODAL_TARGET_SELECTOR = '.ant-modal-wrap, [role="dialog"]';

/**
 * Registers sidebar table keyboard shortcuts (F2 rename, Ctrl/Cmd+D design table)
 * plus open V2 context menu shortcuts on a stable window capture listener so they
 * take precedence over background QueryEditor window-level Ctrl/Cmd+D handling
 * whenever the user interacted with the sidebar tree.
 */
export const useSidebarTableKeyboardShortcuts = ({
  activeShortcutPlatform,
  contextMenu,
  selectedNodesRef,
  lastSidebarPointerDownRef,
  onTableAction,
  onMultiTableAction,
  onCloseContextMenu,
}: UseSidebarTableKeyboardShortcutsOptions): void => {
  const stateRef = useRef({
    activeShortcutPlatform,
    contextMenu,
    selectedNodesRef,
    lastSidebarPointerDownRef,
    onTableAction,
    onMultiTableAction,
    onCloseContextMenu,
  });
  stateRef.current = {
    activeShortcutPlatform,
    contextMenu,
    selectedNodesRef,
    lastSidebarPointerDownRef,
    onTableAction,
    onMultiTableAction,
    onCloseContextMenu,
  };

  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;

    const onPointerDown = (event: MouseEvent) => {
      stateRef.current.lastSidebarPointerDownRef.current = Boolean(
        (event.target as Element | null)?.closest?.('[data-sidebar-tree-panel="true"]'),
      );
    };

    const onFocusIn = (event: FocusEvent) => {
      const target = event.target as Element | null;
      if (!target) return;
      stateRef.current.lastSidebarPointerDownRef.current = Boolean(
        target.closest?.('[data-sidebar-tree-panel="true"]'),
      );
    };

    const onKeyDown = (event: KeyboardEvent) => {
      const state = stateRef.current;
      if (state.contextMenu?.kind) {
        handleSidebarV2ContextMenuShortcut({
          event,
          contextMenu: state.contextMenu,
          shortcutPlatform: state.activeShortcutPlatform,
          onTableAction: state.onTableAction,
          onMultiTableAction: state.onMultiTableAction,
          onClose: state.onCloseContextMenu,
          selectedNodes: state.selectedNodesRef.current,
        });
        return;
      }

      if (event.defaultPrevented) return;
      const isRenameKey = event.key === 'F2';
      const designShortcut = state.activeShortcutPlatform === 'mac' ? 'Meta+D' : 'Ctrl+D';
      const isDesignKey = isShortcutMatch(event, designShortcut);
      if (!isRenameKey && !isDesignKey) return;

      const target = event.target as HTMLElement | null;
      const activeElement = document.activeElement as HTMLElement | null;
      const isInsideModal = Boolean(
        target?.closest?.(MODAL_TARGET_SELECTOR)
        || activeElement?.closest?.(MODAL_TARGET_SELECTOR),
      );
      if (isInsideModal) return;

      const isSidebarTarget = Boolean(
        state.lastSidebarPointerDownRef.current
        || target?.closest?.('[data-sidebar-tree-panel="true"]')
        || activeElement?.closest?.('[data-sidebar-tree-panel="true"]'),
      );
      if (!isSidebarTarget) return;

      const isEditableTarget = Boolean(
        target?.closest?.(EDITABLE_TARGET_SELECTOR)
        || activeElement?.closest?.(EDITABLE_TARGET_SELECTOR),
      );
      if (isEditableTarget) return;

      const selectedNodes = (Array.isArray(state.selectedNodesRef.current) ? state.selectedNodesRef.current : [])
        .filter(Boolean);
      const selectedTableNodes = selectedNodes.filter((node) => (
        (node as { type?: string })?.type === 'table'
      )) as any[];
      if (selectedTableNodes.length === 0 || selectedTableNodes.length !== selectedNodes.length) return;

      if (isDesignKey) {
        if (selectedTableNodes.length !== 1) return;
        event.preventDefault();
        event.stopPropagation();
        state.onTableAction(selectedTableNodes[0], 'design-table');
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      if (selectedTableNodes.length === 1) {
        state.onTableAction(selectedTableNodes[0], 'rename-table');
      } else {
        state.onMultiTableAction(selectedTableNodes, 'rename-table');
      }
    };

    document.addEventListener('mousedown', onPointerDown, true);
    document.addEventListener('focusin', onFocusIn, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', onPointerDown, true);
      document.removeEventListener('focusin', onFocusIn, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, []);
};
