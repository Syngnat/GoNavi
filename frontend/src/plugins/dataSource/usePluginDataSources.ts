import { useEffect, useSyncExternalStore } from 'react';
import { getPluginDataSourceSnapshot, subscribePluginDataSources } from './snapshot';
import { retainPluginDataSourceDiscovery } from './discovery';
import { scheduleAfterStartupPaint } from '../../utils/postStartupWork';
const getItems = () => getPluginDataSourceSnapshot().items;
export function usePluginDataSourceDiscovery(active: boolean) {
  useSyncExternalStore(subscribePluginDataSources, getItems, getItems);
  useEffect(() => {
    if (!active) return;
    let retained: (() => void) | undefined;
    let cancelled = false;
    const cancelScheduled = scheduleAfterStartupPaint(() => {
      if (!cancelled) retained = retainPluginDataSourceDiscovery();
    });
    return () => {
      cancelled = true;
      cancelScheduled();
      retained?.();
    };
  }, [active]);
}
export function usePluginDataSources(active = true) {
  const snapshot = useSyncExternalStore(subscribePluginDataSources, getPluginDataSourceSnapshot, getPluginDataSourceSnapshot);
  useEffect(() => active ? retainPluginDataSourceDiscovery() : undefined, [active]);
  return snapshot;
}
