import React, { useEffect } from 'react';
import { CloseOutlined } from '@ant-design/icons';
import { subscribePluginContributionInvalidation } from '../plugins/invalidation';
import { usePluginViewStore } from './store';
import './pluginViewDock.css';

// 插件页面宿主依赖 DeclarativeNode（含 antd Table/Pagination）与 SandboxedHTMLPanel，
// 空载无打开插件视图时不加载，避免把整套表格组件打进冷启动首屏。
const LazyPluginPageHost = React.lazy(() =>
  import('../pluginPages/PluginPageHost').then((mod) => ({ default: mod.PluginPageHost })),
);

/**
 * Right-hand dock for pages declared through `contributes.views`. A view keeps
 * the page bridge and its permissions; the host owns the dock chrome and the
 * lifetime of the entry.
 */
export const PluginViewDock = ({ location }: { location: 'right' | 'bottom' }) => {
  const allViews = usePluginViewStore((state) => state.views);
  const views = allViews.filter((view) => view.location === location);
  const activeKey = usePluginViewStore((state) => state.activeKey);
  const activate = usePluginViewStore((state) => state.activate);
  const close = usePluginViewStore((state) => state.close);
  const removePlugin = usePluginViewStore((state) => state.removePlugin);
  const closeAll = usePluginViewStore((state) => state.closeAll);

  useEffect(() => subscribePluginContributionInvalidation((event) => {
    if (event.reason === 'root') closeAll();
    else if (event.pluginId) removePlugin(event.pluginId);
  }), [closeAll, removePlugin]);

  if (views.length === 0) return null;
  const active = views.find((view) => view.key === activeKey) ?? views[0];

  return (
    <aside className={`gn-plugin-view-dock is-${location}`} data-plugin-view-dock={location} aria-label={active.title}>
      <header className="gn-plugin-view-dock-head">
        <div className="gn-plugin-view-dock-tabs" role="tablist">
          {views.map((view) => (
            <button
              key={view.key}
              type="button"
              role="tab"
              aria-selected={view.key === active.key}
              className={`gn-plugin-view-dock-tab${view.key === active.key ? ' is-active' : ''}`}
              title={view.title}
              onClick={() => activate(view.key)}
            >
              {view.title}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="gn-plugin-view-dock-close"
          aria-label={active.title}
          title={active.title}
          onClick={() => close(active.key)}
        >
          <CloseOutlined />
        </button>
      </header>
      <div className="gn-plugin-view-dock-body">
        <React.Suspense fallback={null}>
          <LazyPluginPageHost
            key={active.key + ':' + active.pageID}
            pluginID={active.pluginID}
            pageID={active.pageID}
            launch={active.launch}
          />
        </React.Suspense>
      </div>
    </aside>
  );
};

export default PluginViewDock;
