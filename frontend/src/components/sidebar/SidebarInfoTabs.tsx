import React, { useCallback, useEffect, useRef } from 'react';
import { TableOutlined, ProfileOutlined } from '@ant-design/icons';

import { t } from '../../i18n';
import { useStore } from '../../store';
import ObjectInfoContent from '../objectInfo/ObjectInfoPanel';
import SidebarObjectQuickList from './SidebarObjectQuickList';
import './SidebarInfoTabs.css';

const SIDE_INFO_MIN_HEIGHT = 120;
const SIDE_INFO_MAX_HEIGHT = 600;

// 侧栏底部「对象 / 信息」双页签面板（Navicat macOS 格局）：
// 顶部拖拽条调整高度，页签切换对象快览与选中对象的聚合信息。
// 显隐由 store.infoPanelVisible 控制（状态栏「信息」开关）。
export const SidebarInfoTabs: React.FC = () => {
  const infoPanelVisible = useStore(state => state.infoPanelVisible);
  const height = useStore(state => state.sideInfoPanelHeight);
  const activeTab = useStore(state => state.sideInfoPanelActiveTab);
  const setHeight = useStore(state => state.setSideInfoPanelHeight);
  const setActiveTab = useStore(state => state.setSideInfoPanelActiveTab);
  // 底部「对象 / 信息」面板只属于 Navicat 布局主题。
  const navicatLayout = useStore(state => state.appearance.uiLayoutMode === 'navicat');
  const panelRef = useRef<HTMLDivElement>(null);
  const cleanupResizeRef = useRef<(() => void) | null>(null);

  useEffect(() => () => {
    cleanupResizeRef.current?.();
    cleanupResizeRef.current = null;
  }, []);

  const handleResizeStart = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    cleanupResizeRef.current?.();

    const startY = event.clientY;
    const startHeight = height;
    let latestHeight = startHeight;
    let rafId: number | null = null;
    const canRaf = typeof window.requestAnimationFrame === 'function';
    const previousBodyStyles = typeof document !== 'undefined' && document.body?.style
      ? { cursor: document.body.style.cursor, userSelect: document.body.style.userSelect }
      : null;

    if (previousBodyStyles) {
      document.body.style.cursor = 'row-resize';
      document.body.style.userSelect = 'none';
    }

    const applyDomHeight = (next: number) => {
      if (panelRef.current?.style) {
        panelRef.current.style.height = `${next}px`;
      }
    };

    const detach = (commit: boolean) => {
      if (rafId !== null && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(rafId);
      }
      rafId = null;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('blur', onUp);
      if (previousBodyStyles && document.body?.style) {
        document.body.style.cursor = previousBodyStyles.cursor;
        document.body.style.userSelect = previousBodyStyles.userSelect;
      }
      cleanupResizeRef.current = null;
      if (commit) {
        applyDomHeight(latestHeight);
        if (latestHeight !== startHeight) {
          setHeight(latestHeight);
        }
      }
    };

    const onMove = (moveEvent: MouseEvent) => {
      if (moveEvent.buttons === 0) {
        detach(true);
        return;
      }
      latestHeight = Math.max(
        SIDE_INFO_MIN_HEIGHT,
        Math.min(SIDE_INFO_MAX_HEIGHT, Math.round(startHeight + (startY - moveEvent.clientY))),
      );
      if (!canRaf) {
        applyDomHeight(latestHeight);
        return;
      }
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        applyDomHeight(latestHeight);
      });
    };

    const onUp = () => detach(true);

    cleanupResizeRef.current = () => detach(false);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('blur', onUp);
  }, [height, setHeight]);

  if (!navicatLayout || !infoPanelVisible) return null;

  return (
    <div ref={panelRef} className="gn-side-info-tabs" style={{ height }}>
      <div
        className="gn-side-info-resize-handle"
        role="separator"
        aria-orientation="horizontal"
        onMouseDown={handleResizeStart}
      />
      <div className="gn-side-info-tabstrip" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'objects'}
          className={`gn-side-info-tab${activeTab === 'objects' ? ' is-active' : ''}`}
          onClick={() => setActiveTab('objects')}
        >
          <TableOutlined />
          <span>{t('sidebar.info_tabs.objects')}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'info'}
          className={`gn-side-info-tab${activeTab === 'info' ? ' is-active' : ''}`}
          onClick={() => setActiveTab('info')}
        >
          <ProfileOutlined />
          <span>{t('sidebar.info_tabs.info')}</span>
        </button>
      </div>
      <div className="gn-side-info-pane">
        {activeTab === 'objects' ? <SidebarObjectQuickList /> : <ObjectInfoContent />}
      </div>
    </div>
  );
};

export default SidebarInfoTabs;
