import { useEffect, useRef } from 'react';

import {
  TABLE_TABS_CLEARED_EVENT,
  type TableTabsClearedRequest,
} from '../../../utils/sidebarDatabaseRefresh';
import { splitQualifiedNameSegmentsDetailed } from '../../../utils/qualifiedName';

type Params = {
    isActive: boolean;
    viewMode: string;
    connectionId: unknown;
    dbName: unknown;
    schemaName?: unknown;
    tableName: unknown;
    canRefresh: boolean;
    onRefresh: () => void;
};

const normalizeText = (value: unknown): string => String(value ?? '').trim();

const parseName = (value: unknown): { full: string; objectName: string; qualifier: string } => {
    const source = normalizeText(value);
    if (!source) return { full: '', objectName: '', qualifier: '' };
    const segments = splitQualifiedNameSegmentsDetailed(source, '');
    if (segments.length === 0) return { full: source, objectName: source, qualifier: '' };
    return {
        full: segments.map((segment) => segment.value).join('.'),
        objectName: segments[segments.length - 1]?.value || source,
        qualifier: segments.length > 1 ? segments.slice(0, -1).map((segment) => segment.value).join('.') : '',
    };
};

const equalsCI = (left: string, right: string): boolean => (
    !!left && !!right && left.localeCompare(right, undefined, { sensitivity: 'accent' }) === 0
);

// 清空/截断事件是否命中当前表格：连接必须一致；表名先按完整限定名大小写不敏感匹配，
// 再退化到「对象名相同且事件里的限定符落在表格的 schema/db 上」，避免关错同名表。
export const clearedTableEventMatches = (
    detail: TableTabsClearedRequest,
    grid: { connectionId: unknown; dbName: unknown; schemaName?: unknown; tableName: unknown },
): boolean => {
    if (normalizeText(detail.connectionId) !== normalizeText(grid.connectionId)) return false;
    const gridName = parseName(grid.tableName);
    if (!gridName.full) return false;
    const gridDb = normalizeText(grid.dbName);
    const gridSchema = normalizeText(grid.schemaName);
    for (const rawTarget of detail.tableNames || []) {
        const target = parseName(rawTarget);
        if (!target.full) continue;
        if (equalsCI(target.full, gridName.full)) return true;
        if (equalsCI(target.objectName, gridName.objectName) && target.qualifier) {
            if (equalsCI(target.qualifier, gridSchema) || equalsCI(target.qualifier, gridDb)) return true;
        }
    }
    return false;
};

/**
 * 侧栏/总览对某张表执行「清空表 / 截断表」成功后，已打开的表数据页签自动重新查询。
 * 只在表格视图（viewMode === 'table'）生效；查询结果视图不跟着清空刷新。
 */
export const useDataGridClearedRefresh = ({
    isActive,
    viewMode,
    connectionId,
    dbName,
    schemaName,
    tableName,
    canRefresh,
    onRefresh,
}: Params) => {
    const latest = useRef({ isActive, viewMode, connectionId, dbName, schemaName, tableName, canRefresh, onRefresh });
    latest.current = { isActive, viewMode, connectionId, dbName, schemaName, tableName, canRefresh, onRefresh };

    useEffect(() => {
        const handleCleared = (event: Event) => {
            const current = latest.current;
            if (!current.isActive || current.viewMode !== 'table' || !current.canRefresh) return;
            const detail = (event as CustomEvent<TableTabsClearedRequest>).detail;
            if (!detail) return;
            if (!clearedTableEventMatches(detail, {
                connectionId: current.connectionId,
                dbName: current.dbName,
                schemaName: current.schemaName,
                tableName: current.tableName,
            })) return;
            current.onRefresh();
        };
        window.addEventListener(TABLE_TABS_CLEARED_EVENT, handleCleared);
        return () => {
            window.removeEventListener(TABLE_TABS_CLEARED_EVENT, handleCleared);
        };
    }, []);
};
