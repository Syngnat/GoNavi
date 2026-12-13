import { useEffect, useRef, type RefObject } from 'react';
import { useStore } from '../../../store';
import { isEditableElement, isShortcutMatch, type ShortcutPlatform } from '../../../utils/shortcuts';

type UseTableOverviewShortcutsInput = {
  rootRef: RefObject<HTMLDivElement | null>;
  tabId: string;
  selectedNames: string[];
  activeShortcutPlatform: ShortcutPlatform;
  loading: boolean;
  contextMenuTableName?: string;
  onCloseContextMenu: () => void;
  onOpenDesign: (tableName: string) => void;
};

const MODAL_TARGET_SELECTOR = '.ant-modal-wrap, [role="dialog"]';

export const useTableOverviewShortcuts = ({
  rootRef,
  tabId,
  selectedNames,
  activeShortcutPlatform,
  loading,
  contextMenuTableName,
  onCloseContextMenu,
  onOpenDesign,
}: UseTableOverviewShortcutsInput): void => {
  const activeTabId = useStore((state) => state.activeTabId);
  const stateRef = useRef({
    rootRef,
    tabId,
    activeTabId,
    selectedNames,
    activeShortcutPlatform,
    loading,
    contextMenuTableName,
    onCloseContextMenu,
    onOpenDesign,
  });
  stateRef.current = {
    rootRef,
    tabId,
    activeTabId,
    selectedNames,
    activeShortcutPlatform,
    loading,
    contextMenuTableName,
    onCloseContextMenu,
    onOpenDesign,
  };

  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;

    const onKeyDown = (event: KeyboardEvent) => {
      const state = stateRef.current;
      if (event.defaultPrevented || state.loading) return;
      if (state.activeTabId && state.activeTabId !== state.tabId) return;

      const designShortcut = state.activeShortcutPlatform === 'mac' ? 'Meta+D' : 'Ctrl+D';
      if (!isShortcutMatch(event, designShortcut)) return;

      const menuTableName = String(state.contextMenuTableName || '').trim();
      if (menuTableName) {
        event.preventDefault();
        event.stopPropagation();
        state.onCloseContextMenu();
        state.onOpenDesign(menuTableName);
        return;
      }

      if (state.selectedNames.length !== 1 || !state.rootRef.current) return;

      const target = event.target as HTMLElement | null;
      const activeElement = document.activeElement as HTMLElement | null;
      if (
        target?.closest?.(MODAL_TARGET_SELECTOR)
        || activeElement?.closest?.(MODAL_TARGET_SELECTOR)
      ) {
        return;
      }
      if (isEditableElement(event.target) || isEditableElement(activeElement)) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      state.onOpenDesign(state.selectedNames[0]);
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, []);
};
