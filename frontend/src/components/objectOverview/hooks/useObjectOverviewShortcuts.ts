import { useEffect, useRef, type RefObject } from 'react';
import { message } from 'antd';

import { t } from '../../../i18n';
import { isEditableElement, isShortcutMatch, type ShortcutPlatform } from '../../../utils/shortcuts';
import type { ObjectListKind } from '../objectOverviewModel';

const MODAL_TARGET_SELECTOR = '.ant-modal-wrap, [role="dialog"]';

type UseObjectOverviewShortcutsInput = {
  contentRef: RefObject<HTMLDivElement | null>;
  kind: ObjectListKind;
  loading: boolean;
  tabId: string;
  activeTabId: string | null | undefined;
  selectedNames: string[];
  activeShortcutPlatform: ShortcutPlatform;
  hasOpenContextMenu: boolean;
  contextMenuRowName?: string;
  onCloseContextMenu: () => void;
  onEditView: (viewName: string) => void;
  onRenameView: (viewName: string) => void;
};

const hasActiveTextSelection = (): boolean => {
  try {
    return Boolean(window.getSelection?.()?.toString());
  } catch {
    return false;
  }
};

// 对象概览快捷键：按焦点/指针归属仅在概览区激活时响应，避免拦截侧栏或日志区快捷键。
export const useObjectOverviewShortcuts = (input: UseObjectOverviewShortcutsInput): void => {
  const overviewActiveRef = useRef(false);
  const stateRef = useRef(input);
  stateRef.current = input;

  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;

    const isInsideOverview = (target: EventTarget | null): boolean => (
      Boolean(target instanceof Node && stateRef.current.contentRef.current?.contains(target))
    );
    const trackRegion = (event: Event) => {
      overviewActiveRef.current = isInsideOverview(event.target);
    };

    const onKeyDown = (event: KeyboardEvent) => {
      const state = stateRef.current;
      if (event.defaultPrevented || state.loading) return;
      if (state.activeTabId && state.activeTabId !== state.tabId) return;
      if (event.key === 'Escape' && state.hasOpenContextMenu) {
        state.onCloseContextMenu();
        return;
      }

      const target = event.target as HTMLElement | null;
      const activeElement = document.activeElement as HTMLElement | null;
      if (
        target?.closest?.(MODAL_TARGET_SELECTOR)
        || activeElement?.closest?.(MODAL_TARGET_SELECTOR)
        || isEditableElement(event.target)
        || isEditableElement(activeElement)
      ) {
        return;
      }

      const inOverviewRegion = overviewActiveRef.current
        || isInsideOverview(event.target)
        || isInsideOverview(activeElement)
        || state.hasOpenContextMenu;
      if (!inOverviewRegion || !state.contentRef.current) return;

      if (state.kind === 'views') {
        const singleTarget = state.hasOpenContextMenu && state.selectedNames.length <= 1
          ? (state.contextMenuRowName || state.selectedNames[0])
          : (state.selectedNames.length === 1 ? state.selectedNames[0] : '');
        if (!singleTarget) return;
        const designShortcut = state.activeShortcutPlatform === 'mac' ? 'Meta+D' : 'Ctrl+D';
        if (isShortcutMatch(event, designShortcut)) {
          event.preventDefault();
          event.stopPropagation();
          state.onCloseContextMenu();
          state.onEditView(singleTarget);
          return;
        }
        if (event.key === 'F2') {
          event.preventDefault();
          event.stopPropagation();
          state.onCloseContextMenu();
          state.onRenameView(singleTarget);
        }
        return;
      }

      if (state.selectedNames.length === 0) return;
      const copyShortcut = state.activeShortcutPlatform === 'mac' ? 'Meta+C' : 'Ctrl+C';
      const copyNamesShortcut = state.activeShortcutPlatform === 'mac' ? 'Meta+Shift+C' : 'Ctrl+Shift+C';
      const isPlainCopy = isShortcutMatch(event, copyShortcut);
      if ((isPlainCopy && !hasActiveTextSelection()) || isShortcutMatch(event, copyNamesShortcut)) {
        event.preventDefault();
        event.stopPropagation();
        void navigator.clipboard.writeText(state.selectedNames.join('\n'))
          .then(() => message.success(t('object_overview.message.copy_name_success')))
          .catch((error: any) => message.error(t('object_overview.message.copy_name_failed', {
            detail: error?.message || String(error),
          })));
      }
    };

    document.addEventListener('pointerdown', trackRegion, true);
    document.addEventListener('mousedown', trackRegion, true);
    document.addEventListener('focusin', trackRegion, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', trackRegion, true);
      document.removeEventListener('mousedown', trackRegion, true);
      document.removeEventListener('focusin', trackRegion, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, []);
};
