import React from 'react';
import { Tooltip } from 'antd';

import { t } from '../../i18n';
import { useStore } from '../../store';
import {
  resolveExplorerFilterFamily,
  resolveExplorerFilterOrder,
  V2_EXPLORER_FILTER_LABEL_KEYS,
  V2_EXPLORER_FILTER_ORDER,
  type V2ExplorerFilter,
} from './sidebarExplorerFilter';
import RedisSidebarOverviewBar from './RedisSidebarOverviewBar';
import { renderSidebarObjectIcon } from './sidebarObjectIcons';

type SidebarFilterSlotProps = {
  /** The active connection, used to decide what (if anything) this slot carries. */
  activeConnection: { id?: unknown; config?: any } | null | undefined;
  /** The sidebar tree; the Redis summary reads its connection children out of it. */
  treeData: ReadonlyArray<any> | null | undefined;
  /** True when any connection in the sidebar supports relational object-kind filters. */
  hasRelationalFilterConnection: boolean;
  /** True when any connection in the sidebar can fill this slot with dedicated tabs or its Redis summary. */
  hasDedicatedFilterConnection: boolean;
  activeFilter: V2ExplorerFilter;
  onFilterChange: (filter: V2ExplorerFilter) => void;
};

const V2_EXPLORER_FILTER_ICONS: Record<V2ExplorerFilter, React.ReactNode> = {
  all: renderSidebarObjectIcon('all'),
  tables: renderSidebarObjectIcon('table'),
  views: renderSidebarObjectIcon('view'),
  sequences: renderSidebarObjectIcon('sequence'),
  routines: renderSidebarObjectIcon('routine'),
  packages: renderSidebarObjectIcon('package'),
  events: renderSidebarObjectIcon('event'),
  jobs: renderSidebarObjectIcon('job'),
  // A Nacos workbench filters between its two explorer branches, so the icons echo
  // those rather than reusing the relational ones.
  'nacos-services': renderSidebarObjectIcon('nacosService'),
  'nacos-configs': renderSidebarObjectIcon('nacosConfig'),
};

/**
 * The fixed-height strip between the sidebar toolbar and the tree.
 *
 * It exists so switching connections never moves the tree's vertical origin: the
 * slot keeps its height even when it has no buttons to show. Three contents live
 * here — the relational object-kind tabs, a dedicated workbench's own tabs (Nacos
 * filters between its service and config explorers), or the Redis key summary.
 * The Navicat layout drops the relational tabs (the workbench toolbar already
 * offers the object buttons), but keeps the fixed-height slot whenever a
 * dedicated workbench or Redis summary could occupy it. Toggling the slot itself
 * would move the tree between a click and the second click of a double click.
 *
 * Extracted out of Sidebar.tsx, which is far past the repo's size limit and must
 * shrink rather than grow (AGENTS.md §1.1).
 */
const SidebarFilterSlot = React.memo(({
  activeConnection,
  treeData,
  hasRelationalFilterConnection,
  hasDedicatedFilterConnection,
  activeFilter,
  onFilterChange,
}: SidebarFilterSlotProps) => {
  // Navicat 布局下关系型对象筛选页签与顶部工具栏的对象按钮重复，页签隐藏；
  // 但槽位只要可能承载 Nacos 双分支或 Redis 概览就必须一直存在，否则切换
  // 连接会改变树的纵向起点，双击的第二下会落到下一行。
  const navicatLayout = useStore(state => state.appearance.uiLayoutMode === 'navicat');
  // Derived here rather than passed in, so the slot and the reset hook cannot
  // disagree about which family is active — a disagreement is what lets a stale
  // filter empty the tree.
  const family = resolveExplorerFilterFamily(activeConnection);
  const options = resolveExplorerFilterOrder(family, activeConnection);
  const canEverShowSlot = navicatLayout
    ? hasDedicatedFilterConnection
    : hasRelationalFilterConnection || hasDedicatedFilterConnection;
  if (!canEverShowSlot) {
    return null;
  }
  const relationalTabsHidden = navicatLayout && family !== 'nacos';
  // With no host selected the slot still previews the relational tabs, matching
  // the behaviour it had before dedicated workbenches existed.
  const showTabs = !relationalTabsHidden
    && (options.length > 0 || (!activeConnection && hasRelationalFilterConnection));
  const effectiveOptions = options.length > 0 ? options : V2_EXPLORER_FILTER_ORDER.relational;

  return (
    <div
      className="gn-v2-explorer-filter-slot"
      data-object-kind-filter-slot="true"
      data-object-kind-filter-visible={showTabs ? 'true' : 'false'}
    >
      <RedisSidebarOverviewBar connection={activeConnection} treeData={treeData} />
      {showTabs && (
        <div className="gn-v2-explorer-filter-tabs" aria-label={t('sidebar.command_search.object_kind.filter_aria')}>
          {effectiveOptions.map((key) => {
            const label = t(V2_EXPLORER_FILTER_LABEL_KEYS[key]);
            return (
              <Tooltip key={key} title={label} mouseEnterDelay={0.25}>
                <button
                  type="button"
                  className={activeFilter === key ? 'is-active' : undefined}
                  aria-label={label}
                  aria-pressed={activeFilter === key}
                  data-object-kind-filter={key}
                  onClick={() => onFilterChange(key)}
                >
                  {V2_EXPLORER_FILTER_ICONS[key]}
                </button>
              </Tooltip>
            );
          })}
        </div>
      )}
    </div>
  );
});

SidebarFilterSlot.displayName = 'SidebarFilterSlot';

export default SidebarFilterSlot;
