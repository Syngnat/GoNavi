import { useCallback, useEffect, useState } from 'react';
import { pluginAPI } from '../plugins/api';

// Local installed versions and declared permissions power market update badges and permission-diff alerts.
export function useInstalledPluginVersions(revision: number) {
  const [installed, setInstalled] = useState<Map<string, string>>(new Map());
  const [installedPermissions, setInstalledPermissions] = useState<Map<string, readonly string[]>>(new Map());
  const [epoch, setEpoch] = useState(0);
  useEffect(() => {
    let alive = true;
    pluginAPI.list()
      .then((items) => {
        if (!alive) return;
        setInstalled(new Map(items.map((item) => [item.manifest.id, item.manifest.version])));
        setInstalledPermissions(
          new Map(items.map((item) => [item.manifest.id, item.manifest.permissions ?? []])),
        );
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [revision, epoch]);
  const refresh = useCallback(() => {
    setEpoch((value) => value + 1);
  }, []);
  return { installed, installedPermissions, refresh };
}
