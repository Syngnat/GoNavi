import { useEffect, useRef, type MutableRefObject } from 'react';
import { isShortcutMatch, type ShortcutPlatform } from '../../utils/shortcuts';
import type { V2MultiTableContextMenuActionKey } from '../v2ContextMenu/V2MultiTableContextMenuView';
import type { V2MultiViewContextMenuActionKey } from '../v2ContextMenu/V2MultiViewContextMenuView';
import type { V2TableContextMenuActionKey } from '../v2ContextMenu/V2TableContextMenuView';
import {
  isSidebarViewNodeType,
  resolveMultiTableSelection,
  resolveMultiViewSelection,
} from './sidebarTableMultiSelect';

export type SidebarViewShortcutActionKey = 'rename-view' | 'edit-view' | 'view-definition' | 'copy-view-name';

export type SidebarContextMenuShortcutTarget = {
  kind?: string;
  node?: any;
};

type HandleSidebarContextMenuShortcutInput = {
  event: KeyboardEvent;
  contextMenu: SidebarContextMenuShortcutTarget | null;
  shortcutPlatform: ShortcutPlatform;
  onTableAction: (node: any, action: V2TableContextMenuActionKey) => void;
  onMultiTableAction?: (nodes: any[], action: V2MultiTableContextMenuActionKey) => void;
  onViewAction?: (node: any, action: SidebarViewShortcutActionKey) => void;
  onMultiViewAction?: (nodes: any[], action: V2MultiViewContextMenuActionKey) => void;
  onClose: () => void;
  selectedNodes?: ReadonlyArray<any>;
};

const handleSidebarViewContextMenuShortcut = ({
  event,
  contextMenu,
  shortcutPlatform,
  onViewAction,
  onMultiViewAction,
  onClose,
  selectedNodes,
}: Pick<
  HandleSidebarContextMenuShortcutInput,
  'event' | 'contextMenu' | 'shortcutPlatform' | 'onViewAction' | 'onMultiViewAction' | 'onClose' | 'selectedNodes'
>): boolean => {
  const node = contextMenu?.node;
  if (!node) return false;
  const multiViewNodes = resolveMultiViewSelection(node, selectedNodes);
  if (event.key === 'F2') {
    if (multiViewNodes || node.type !== 'view' || !onViewAction) return false;
    event.preventDefault();
    event.stopPropagation();
    onClose();
    onViewAction(node, 'rename-view');
    return true;
  }

  const designShortcut = shortcutPlatform === 'mac' ? 'Meta+D' : 'Ctrl+D';
  if (isShortcutMatch(event, designShortcut)) {
    if (multiViewNodes || !onViewAction) return false;
    event.preventDefault();
    event.stopPropagation();
    onClose();
    onViewAction(node, node.type === 'materialized-view' ? 'view-definition' : 'edit-view');
    return true;
  }

  const copyShortcut = shortcutPlatform === 'mac' ? 'Meta+C' : 'Ctrl+C';
  if (!isShortcutMatch(event, copyShortcut)) return false;
  event.preventDefault();
  event.stopPropagation();
  onClose();
  if (multiViewNodes && onMultiViewAction) {
    onMultiViewAction(multiViewNodes, 'copy-view-name');
  } else {
    onViewAction?.(node, 'copy-view-name');
  }
  return true;
};

export const handleSidebarV2ContextMenuShortcut = ({
  event,
  contextMenu,
  shortcutPlatform,
  onTableAction,
  onMultiTableAction,
  onViewAction,
  onMultiViewAction,
  onClose,
  selectedNodes,
}: HandleSidebarContextMenuShortcutInput): boolean => {
  if (event.key === 'Escape') {
    onClose();
    return true;
  }
  if (event.defaultPrevented || !contextMenu?.node) {
    return false;
  }
  if (contextMenu.kind === 'v2-view') {
    return handleSidebarViewContextMenuShortcut({
      event,
      contextMenu,
      shortcutPlatform,
      onViewAction,
      onMultiViewAction,
      onClose,
      selectedNodes,
    });
  }
  if (contextMenu.kind !== 'v2-table') {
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
  onViewAction?: (node: any, action: SidebarViewShortcutActionKey) => void;
  onMultiViewAction?: (nodes: any[], action: V2MultiViewContextMenuActionKey) => void;
  onCloseContextMenu: () => void;
};

const EDITABLE_TARGET_SELECTOR = 'input, textarea, select, [contenteditable="true"]';
const MODAL_TARGET_SELECTOR = '.ant-modal-wrap, [role="dialog"]';

const dispatchSidebarSelectedObjectShortcut = (
  event: KeyboardEvent,
  state: UseSidebarTableKeyboardShortcutsOptions,
  isRenameKey: boolean,
  isDesignKey: boolean,
): void => {
  const selectedNodes = (Array.isArray(state.selectedNodesRef.current) ? state.selectedNodesRef.current : [])
    .filter(Boolean);
  const selectedTableNodes = selectedNodes.filter((node) => (
    (node as { type?: string })?.type === 'table'
  )) as any[];
  if (selectedTableNodes.length > 0 && selectedTableNodes.length === selectedNodes.length) {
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
    return;
  }

  const selectedViewNodes = selectedNodes.filter((node) => (
    isSidebarViewNodeType((node as { type?: string })?.type)
  )) as any[];
  if (selectedViewNodes.length !== 1 || selectedViewNodes.length !== selectedNodes.length || !state.onViewAction) {
    return;
  }
  const viewNode = selectedViewNodes[0];
  if (isDesignKey) {
    event.preventDefault();
    event.stopPropagation();
    state.onViewAction(viewNode, viewNode.type === 'materialized-view' ? 'view-definition' : 'edit-view');
    return;
  }
  if (isRenameKey && viewNode.type === 'view') {
    event.preventDefault();
    event.stopPropagation();
    state.onViewAction(viewNode, 'rename-view');
  }
};

/**
 * Registers sidebar table/view keyboard shortcuts (F2 rename, Ctrl/Cmd+D design/edit)
 * plus open V2 context menu shortcuts on a stable window capture listener so they
 * take precedence over background QueryEditor window-level Ctrl/Cmd+D handling
 * whenever the user interacted with the sidebar tree.
 */
export const useSidebarTableKeyboardShortcuts = (
  options: UseSidebarTableKeyboardShortcutsOptions,
): void => {
  const stateRef = useRef(options);
  stateRef.current = options;

  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;

    const markSidebarFocus = (target: Element | null) => {
      stateRef.current.lastSidebarPointerDownRef.current = Boolean(
        target?.closest?.('[data-sidebar-tree-panel="true"]'),
      );
    };
    const onPointerDown = (event: MouseEvent) => markSidebarFocus(event.target as Element | null);
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target as Element | null;
      if (target) markSidebarFocus(target);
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
          onViewAction: state.onViewAction,
          onMultiViewAction: state.onMultiViewAction,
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
      if (
        target?.closest?.(MODAL_TARGET_SELECTOR)
        || activeElement?.closest?.(MODAL_TARGET_SELECTOR)
        || target?.closest?.(EDITABLE_TARGET_SELECTOR)
        || activeElement?.closest?.(EDITABLE_TARGET_SELECTOR)
      ) {
        return;
      }

      const isSidebarTarget = Boolean(
        state.lastSidebarPointerDownRef.current
        || target?.closest?.('[data-sidebar-tree-panel="true"]')
        || activeElement?.closest?.('[data-sidebar-tree-panel="true"]'),
      );
      if (!isSidebarTarget) return;

      dispatchSidebarSelectedObjectShortcut(event, state, isRenameKey, isDesignKey);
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
