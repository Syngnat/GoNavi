import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DBGetDatabaseErSnapshot } from '../../../wailsjs/go/app/App';
import type { SavedConnection } from '../../types';
import { createBoundedAsyncCache } from '../../utils/boundedAsyncCache';
import { buildRpcConnectionConfig } from '../../utils/connectionRpcConfig';
import {
  normalizeDatabaseErSnapshotPayload,
  type DatabaseErSnapshotData,
} from './databaseErDiagramModel';

const ER_SNAPSHOT_CACHE_MAX = 24;
const databaseErSnapshotCache = createBoundedAsyncCache<DatabaseErSnapshotData>(ER_SNAPSHOT_CACHE_MAX);

export const invalidateDatabaseErSnapshotCache = (prefix: string) => {
  databaseErSnapshotCache.invalidatePrefix(prefix);
};

export interface UseDatabaseErDiagramParams {
  connections: SavedConnection[];
  connectionId?: string;
  dbName?: string;
  schemaName?: string;
}

export interface UseDatabaseErDiagramState {
  snapshot: DatabaseErSnapshotData | null;
  loading: boolean;
  reloading: boolean;
  error: string;
  reload: () => void;
}

const normalizeConnectionConfig = (connection: SavedConnection) => ({
  ...connection.config,
  id: connection.id,
  port: Number(connection.config?.port),
  password: connection.config?.password || '',
  database: connection.config?.database || '',
  useSSH: connection.config?.useSSH || false,
  ssh: connection.config?.ssh || { host: '', port: 22, user: '', password: '', keyPath: '' },
});

export const useDatabaseErDiagram = ({
  connections,
  connectionId,
  dbName,
  schemaName,
}: UseDatabaseErDiagramParams): UseDatabaseErDiagramState => {
  const [snapshot, setSnapshot] = useState<DatabaseErSnapshotData | null>(null);
  const [loading, setLoading] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [error, setError] = useState('');
  const [reloadVersion, setReloadVersion] = useState(0);
  const requestSeqRef = useRef(0);

  const normalizedConnId = useMemo(() => String(connectionId || '').trim(), [connectionId]);
  const normalizedDbName = useMemo(() => String(dbName || '').trim(), [dbName]);
  const normalizedSchemaName = useMemo(() => String(schemaName || '').trim(), [schemaName]);
  const targetConnection = useMemo(
    () => connections.find((item) => item.id === normalizedConnId),
    [connections, normalizedConnId],
  );
  const cacheKey = useMemo(
    () => `${normalizedConnId}|${normalizedDbName}|${normalizedSchemaName}`,
    [normalizedConnId, normalizedDbName, normalizedSchemaName],
  );
  const hasSnapshotRef = useRef(false);
  hasSnapshotRef.current = Boolean(snapshot);

  const reload = useCallback(() => {
    if (!normalizedConnId) {
      return;
    }
    databaseErSnapshotCache.invalidatePrefix(`${normalizedConnId}|${normalizedDbName}|`);
    requestSeqRef.current += 1;
    setReloadVersion((version) => version + 1);
  }, [normalizedConnId, normalizedDbName]);

  useEffect(() => {
    if (!normalizedConnId) {
      setSnapshot(null);
      setLoading(false);
      setReloading(false);
      setError('');
      return;
    }
    if (!targetConnection) {
      setSnapshot(null);
      setLoading(false);
      setReloading(false);
      setError('Connection not found');
      return;
    }

    const seq = ++requestSeqRef.current;
    const rpcConfig = buildRpcConnectionConfig(normalizeConnectionConfig(targetConnection), {
      id: targetConnection.id,
      database: normalizedDbName || targetConnection.config?.database || '',
    });

    setError('');
    setLoading(!hasSnapshotRef.current);
    setReloading(hasSnapshotRef.current);

    const load = async () => databaseErSnapshotCache.getOrLoad(cacheKey, async () => {
      const response = await DBGetDatabaseErSnapshot(
        rpcConfig as any,
        normalizedDbName,
        normalizedSchemaName,
        [],
      );
      if (!response?.success) {
        throw new Error(response?.message || 'Failed to load database ER metadata');
      }
      const normalized = normalizeDatabaseErSnapshotPayload(
        response.data,
        normalizedDbName,
        normalizedSchemaName,
      );
      if (response.partial && !normalized.partial) {
        normalized.partial = true;
      }
      if (Array.isArray(response.warnings) && response.warnings.length > 0 && normalized.warnings.length === 0) {
        normalized.warnings = response.warnings.map((item) => String(item || '')).filter(Boolean);
      }
      return normalized;
    });

    void load()
      .then((data) => {
        if (seq !== requestSeqRef.current) {
          return;
        }
        setSnapshot(data);
        setLoading(false);
        setReloading(false);
        setError('');
      })
      .catch((err) => {
        if (seq !== requestSeqRef.current) {
          return;
        }
        setLoading(false);
        setReloading(false);
        setError(err instanceof Error ? err.message : String(err || 'Failed to load database ER metadata'));
      });
  }, [cacheKey, normalizedConnId, normalizedDbName, normalizedSchemaName, reloadVersion, targetConnection]);

  return {
    snapshot,
    loading,
    reloading,
    error,
    reload,
  };
};
