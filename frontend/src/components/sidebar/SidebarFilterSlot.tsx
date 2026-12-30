import React, { useRef } from 'react';
import { Tooltip } from 'antd';

import { GonaviSlidingActivePill } from '../../ui-kit/primitives/SlidingActivePill';
import { t } from '../../i18n';
import { useStore } from '../../store';
import {
  resolveExplorerFilterFamily,
  resolveExplorerFilterOrder,
  V2_EXPLORER_FILTER_LABEL_KEYS,
  V2_EXPLORER_FILTER_ORDER,
  type V2ExplorerFilter,
} from './sidebarExplorerFilter';
import {
  isRedisConnection,
  resolveRedisSidebarOverview,
} from './redisSidebarOverview';
import { useCachedRedisSidebarOverview } from './redisSidebarOverviewCache';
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
 * The fixed-height strip for explorer object-kind filters and Redis key summary.
 *
 * In Classic layout it sits above the tree and keeps its height across hosts so
 * switching connections never shifts the tree's vertical origin.
 * In Navicat layout the explorer toolbar offers the relational buttons directly
 * and empty slots would leave a blank void above the tree, so Navicat docks
 * this slot below the tree and renders it only when Nacos tabs or a loaded
 * Redis summary actually have content to show.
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
  // Navicat 布局下关系型对象筛选页签由顶部工具栏承载，侧栏不再预留空槽；
  // Nacos 双分支页签与已展开的 Redis 概览放在树下方，仅在有内容时挂载，
  // 既避免树上方出现空白条，也不影响双击时树顶部的纵向起点。
  const navicatLayout = useStore(state => state.appearance.uiLayoutMode === 'navicat');
  const liquidGlass = useStore(state => state.appearance.liquidGlass === true);
  const filterTabsRef = useRef<HTMLDivElement>(null);
  const family = resolveExplorerFilterFamily(activeConnection);
  const options = resolveExplorerFilterOrder(family, activeConnection);
  const cachedRedisOverview = useCachedRedisSidebarOverview(
    isRedisConnection(activeConnection) ? activeConnection : null,
  );
  const redisOverview = cachedRedisOverview ?? resolveRedisSidebarOverview(activeConnection, treeData);
  const showTabs = navicatLayout
    ? family === 'nacos' && options.length > 0
    : options.length > 0 || (!activeConnection && hasRelationalFilterConnection);
  const effectiveOptions = options.length > 0 ? options : V2_EXPLORER_FILTER_ORDER.relational;

  if (!navicatLayout && !hasRelationalFilterConnection && !hasDedicatedFilterConnection) {
    return null;
  }

  if (navicatLayout && !showTabs && !redisOverview) {
    return null;
  }

  return (
    <div
      className="gn-v2-explorer-filter-slot"
      data-object-kind-filter-slot="true"
      data-object-kind-filter-visible={showTabs ? 'true' : 'false'}
      data-object-kind-filter-placement={navicatLayout ? 'bottom' : 'top'}
    >
      <RedisSidebarOverviewBar
        connection={activeConnection}
        overview={redisOverview}
        showConnectionFallback={!navicatLayout}
      />
      {showTabs && (
        <div
          ref={filterTabsRef}
          className="gn-v2-explorer-filter-tabs"
          aria-label={t('sidebar.command_search.object_kind.filter_aria')}
        >
          <GonaviSlidingActivePill
            containerRef={filterTabsRef}
            activeSelector="button.is-active"
            deps={[activeFilter, effectiveOptions.join('|'), showTabs, navicatLayout, liquidGlass]}
            className="gn-explorer-filter-active-pill"
          />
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
