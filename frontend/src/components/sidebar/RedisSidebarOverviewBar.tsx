import React from 'react';

import { t } from '../../i18n';
import {
  isRedisConnection,
  resolveRedisSidebarOverview,
  type RedisSidebarOverview,
} from './redisSidebarOverview';
import {
  buildRedisSeedAddresses,
  getRedisTopologyTagLabel,
  resolveRedisTopology,
} from '../redisViewer/redisViewerHelpers';
import { resolveConnectionHostSummary } from '../../utils/tabDisplay';

interface RedisSidebarOverviewConnectionConfig {
  type?: string;
  host?: string;
  port?: number | string;
  hosts?: string[];
  topology?: string;
  dsn?: string;
  uri?: string;
}

type RedisSidebarOverviewBarProps = {
  // The currently active connection, or null when no host is selected.
  connection?: { id?: unknown; config?: RedisSidebarOverviewConnectionConfig } | null;
  // The sidebar tree; the connection's children are read out of it.
  treeData?: ReadonlyArray<unknown> | null;
  // Precomputed overview when the parent already resolved it for slot gating.
  overview?: RedisSidebarOverview | null;
  // When true (Classic layout's fixed top slot), render factual local connection
  // metadata instead of an empty 44px void while database counts are unmeasured.
  showConnectionFallback?: boolean;
};

/**
 * Header strip shown in place of the object-kind filter slot when a dedicated
 * Redis workbench is active.
 *
 * Three constraints shape this component:
 *
 * 1. It must fit the slot's fixed 36px height, because that slot exists to keep
 *    the tree's vertical origin stable when switching connections (see
 *    `.gn-v2-explorer-filter-slot`). It therefore renders inline, not as a block.
 *
 * 2. When the connection has not been expanded, the counts genuinely do not exist
 *    yet. `foldRedisSidebarOverview` returns null and this renders nothing, rather
 *    than claiming "0 keys" for a database that was simply never measured.
 *
 * 3. It decides its own applicability from the connection type, so the sidebar
 *    only has to render it — that file is far past the repo's size limit and must
 *    not absorb new branching.
 */
const RedisSidebarOverviewBar = React.memo(({
  connection,
  treeData,
  overview,
  showConnectionFallback = false,
}: RedisSidebarOverviewBarProps) => {
  const resolvedOverview = overview !== undefined
    ? overview
    : resolveRedisSidebarOverview(connection, treeData);
  if (!resolvedOverview) {
    if (!showConnectionFallback || !isRedisConnection(connection)) {
      return null;
    }
    const topology = resolveRedisTopology(connection ?? undefined);
    const topologyLabel = getRedisTopologyTagLabel(topology);
    const seedAddresses = buildRedisSeedAddresses(connection ?? undefined);
    const hostSummary = resolveConnectionHostSummary(connection?.config);
    const endpointLabel = topology !== 'single'
      ? t('redis_viewer.label.node_count', { count: Math.max(seedAddresses.length, 1) })
      : hostSummary;

    return (
      <div
        className="gn-v2-explorer-redis-overview is-fallback"
        data-redis-sidebar-fallback="true"
      >
        <span className="gn-v2-explorer-redis-overview-item">Redis</span>
        <span className="gn-v2-explorer-redis-overview-item">{topologyLabel}</span>
        {endpointLabel && (
          <span className="gn-v2-explorer-redis-overview-item">{endpointLabel}</span>
        )}
      </div>
    );
  }

  const { totalKeys, usedDatabases, totalDatabases } = resolvedOverview;
  const keysLabel = t('redis_sidebar.overview.total_keys', { count: totalKeys.toLocaleString() });
  const dbsLabel = t('redis_sidebar.overview.databases', {
    used: usedDatabases,
    total: totalDatabases,
  });
  const ariaLabel = `${t('redis_sidebar.overview.aria')}: ${keysLabel}, ${dbsLabel}`;

  return (
    <div
      className="gn-v2-explorer-redis-overview"
      role="status"
      aria-label={ariaLabel}
      data-redis-sidebar-overview="true"
      data-redis-total-keys={totalKeys}
      data-redis-used-dbs={usedDatabases}
      data-redis-total-dbs={totalDatabases}
    >
      <span className="gn-v2-explorer-redis-overview-item">{keysLabel}</span>
      <span className="gn-v2-explorer-redis-overview-item">{dbsLabel}</span>
    </div>
  );
});

RedisSidebarOverviewBar.displayName = 'RedisSidebarOverviewBar';

export default RedisSidebarOverviewBar;
