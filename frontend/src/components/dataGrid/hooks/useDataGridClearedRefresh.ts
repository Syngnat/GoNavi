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

// 清空/截断事件是否命中当前表格：连接与库名（两侧均非空时）必须一致；
// 表名先按完整限定名大小写不敏感匹配，再退化到「对象名相同且事件里的限定符落在表格的 schema/db 上」，
// 避免误刷跨库同名表。
export const clearedTableEventMatches = (
    detail: TableTabsClearedRequest,
    grid: { connectionId: unknown; dbName: unknown; schemaName?: unknown; tableName: unknown },
): boolean => {
    if (normalizeText(detail.connectionId) !== normalizeText(grid.connectionId)) return false;
    const detailDb = normalizeText(detail.dbName);
    const gridDb = normalizeText(grid.dbName);
    if (detailDb && gridDb && !equalsCI(detailDb, gridDb)) return false;
    const gridName = parseName(grid.tableName);
    if (!gridName.full) return false;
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

// 侧栏/总览/SQL 执行「清空表 / 截断表」成功后，已打开的表数据页签自动重新查询。
// 只在表格视图（viewMode === 'table'）生效；若触发时本页签在后台（如表概览清空）或正在加载，
// 先记下待刷新标记，等页签重新激活且可刷新时立刻补刷，避免切回后仍显示旧数据。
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
    const pendingRefreshRef = useRef(false);

    useEffect(() => {
        const handleCleared = (event: Event) => {
            const current = latest.current;
            if (current.viewMode !== 'table') return;
            const detail = (event as CustomEvent<TableTabsClearedRequest>).detail;
            if (!detail) return;
            if (!clearedTableEventMatches(detail, {
                connectionId: current.connectionId,
                dbName: current.dbName,
                schemaName: current.schemaName,
                tableName: current.tableName,
            })) return;
            if (current.isActive && current.canRefresh) {
                pendingRefreshRef.current = false;
                current.onRefresh();
                return;
            }
            pendingRefreshRef.current = true;
        };
        window.addEventListener(TABLE_TABS_CLEARED_EVENT, handleCleared);
        return () => {
            window.removeEventListener(TABLE_TABS_CLEARED_EVENT, handleCleared);
        };
    }, []);

    useEffect(() => {
        if (!pendingRefreshRef.current || !isActive || viewMode !== 'table' || !canRefresh) return;
        pendingRefreshRef.current = false;
        latest.current.onRefresh();
    }, [isActive, viewMode, canRefresh]);
};
