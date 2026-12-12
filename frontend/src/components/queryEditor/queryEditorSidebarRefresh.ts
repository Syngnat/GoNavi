import {
    dispatchSidebarDatabaseListRefresh,
    dispatchSidebarDatabaseRefresh,
    dispatchTableTabsCleared,
    dispatchTableTabsDropped,
    type SidebarDatabaseRefreshRequest,
} from '../../utils/sidebarDatabaseRefresh';
import { findPotentiallyMutatingConnectionStatements } from '../../utils/connectionReadOnly';
import { isMysqlFamilyDialect, isOracleLikeDialect, isPgLikeDialect, quoteSqlIdentifierPart, resolveSqlDialect } from '../../utils/sqlDialect';
import { collectQueryEditorTableReferences } from './queryEditorTableReferences';
import { maskQueryEditorSqlLiteralsAndComments } from './queryEditorSqlScan';
import { isSqlEditorSchemaChangingStatement } from '../../utils/sqlEditorTransaction';

const OWNER_AS_DATABASE_DIALECTS = new Set(['dameng', 'oracle', 'yashandb', 'trino', 'presto']);
const TWO_LEVEL_SCHEMA_DIALECTS = new Set(['sqlserver', 'duckdb']);

const isTwoLevelSchemaDialect = (dialect: string): boolean => (
    isPgLikeDialect(dialect) || TWO_LEVEL_SCHEMA_DIALECTS.has(dialect)
);

const isDatabaseListChangingStatement = (masked: string, dialect: string): boolean => {
    if (/^\s*(?:CREATE|DROP)\s+DATABASE\b/i.test(masked)) return true;
    if (/^\s*ALTER\s+DATABASE\b[\s\S]*\bRENAME\b/i.test(masked)) return true;
    if (/^\s*DELETE\s+DATABASE\b/i.test(masked)) return true;
    if (OWNER_AS_DATABASE_DIALECTS.has(dialect)) {
        if (/^\s*(?:CREATE|DROP)\s+(?:SCHEMA|USER)\b/i.test(masked)) return true;
    }
    return false;
};

const isSchemaListChangingStatement = (masked: string, dialect: string): boolean => (
    isTwoLevelSchemaDialect(dialect)
    && /^\s*(?:CREATE|DROP|ALTER)\s+SCHEMA\b/i.test(masked)
);

const buildSyntheticDeleteSource = (rest: string): string => {
    // 截断建表/改表语句里紧跟在表名后的列定义括号，避免引用扫描器把 `table(col)` 误判为表函数调用。
    const sanitized = rest.replace(/\(/g, ' ; ');
    return `DELETE FROM ${sanitized}`;
};

const extractUseDatabaseTarget = (statement: string, masked: string, dialect: string): string | null => {
    const match = /^\s*(?:USE|SET\s+SCHEMA)\s+/i.exec(masked);
    if (!match) return null;
    const refs = collectQueryEditorTableReferences(buildSyntheticDeleteSource(statement.slice(match[0].length)), dialect);
    const first = refs[0]?.segments?.[0];
    if (!first?.value) return null;
    if (first.quoted) return first.value;
    if (isOracleLikeDialect(dialect)) return first.value.toUpperCase();
    return first.value;
};

const rewriteTableOrViewDdlToReferenceSource = (
    statement: string,
    masked: string,
): { source: string; kind: 'dml' | 'clear' | 'drop' | 'ddl' } | null => {
    const truncate = /^\s*TRUNCATE\s+(?:TABLE\s+)?/i.exec(masked);
    if (truncate) {
        return { source: buildSyntheticDeleteSource(statement.slice(truncate[0].length)), kind: 'clear' };
    }
    const dropTable = /^\s*DROP\s+(?:TEMPORARY\s+)?TABLE\s+(?:IF\s+EXISTS\s+)?/i.exec(masked);
    if (dropTable) {
        return { source: buildSyntheticDeleteSource(statement.slice(dropTable[0].length)), kind: 'drop' };
    }
    const createTable = /^\s*CREATE\s+(?:(?:OR\s+REPLACE|TEMPORARY|TEMP|GLOBAL|LOCAL|UNLOGGED|EXTERNAL)\s+)*TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?/i.exec(masked);
    if (createTable) {
        return { source: buildSyntheticDeleteSource(statement.slice(createTable[0].length)), kind: 'ddl' };
    }
    const alterTable = /^\s*ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?/i.exec(masked);
    if (alterTable) {
        return { source: buildSyntheticDeleteSource(statement.slice(alterTable[0].length)), kind: 'ddl' };
    }
    const renameTable = /^\s*RENAME\s+TABLE\s+/i.exec(masked);
    if (renameTable) {
        return { source: buildSyntheticDeleteSource(statement.slice(renameTable[0].length).replace(/\bTO\b/gi, ',')), kind: 'ddl' };
    }
    const createView = /^\s*CREATE\s+(?:(?:OR\s+REPLACE|MATERIALIZED|FORCE|NOFORCE|TEMP|TEMPORARY)\s+)*VIEW\s+(?:IF\s+NOT\s+EXISTS\s+)?/i.exec(masked);
    if (createView) {
        return { source: buildSyntheticDeleteSource(statement.slice(createView[0].length)), kind: 'ddl' };
    }
    const dropView = /^\s*DROP\s+(?:MATERIALIZED\s+)?VIEW\s+(?:IF\s+EXISTS\s+)?/i.exec(masked);
    if (dropView) {
        return { source: buildSyntheticDeleteSource(statement.slice(dropView[0].length)), kind: 'ddl' };
    }
    return null;
};

// 数据库统计可能迟于写入更新；通知侧栏只为语句引用的已加载表补查行数，并在建库/删库/建表/删表时实时刷新侧栏。
export const dispatchSidebarSqlDataRefresh = (
    request: SidebarDatabaseRefreshRequest,
    statements: string[],
    dbType: string,
    committed = true,
): void => {
    const dialect = resolveSqlDialect(dbType);
    const targets = new Map<string, Set<string>>();
    const outcomes = new Map<string, Map<string, 'count' | 'clear' | 'drop'>>();
    const targetSchemas = new Map<string, Set<string>>();
    const ddlTouchedDatabases = new Set<string>();
    const schemaChanged = statements.some((statement) => (
        isSqlEditorSchemaChangingStatement(statement, dbType)
    ));
    let databaseListChanged = false;
    let schemaListChanged = false;
    let currentDbName = request.dbName || '';
    targets.set(currentDbName, new Set());
    for (const statement of statements) {
        const masked = maskQueryEditorSqlLiteralsAndComments(statement, dialect);
        const switchedDb = extractUseDatabaseTarget(statement, masked, dialect);
        if (switchedDb) {
            currentDbName = switchedDb;
            continue;
        }
        if (isDatabaseListChangingStatement(masked, dialect)) {
            databaseListChanged = true;
            continue;
        }
        if (isSchemaListChangingStatement(masked, dialect)) {
            schemaListChanged = true;
            ddlTouchedDatabases.add(currentDbName);
            if (!targets.has(currentDbName)) targets.set(currentDbName, new Set());
            continue;
        }
        if (!findPotentiallyMutatingConnectionStatements({ type: dbType }, statement).length) continue;
        const rewritten = rewriteTableOrViewDdlToReferenceSource(statement, masked);
        const source = rewritten ? rewritten.source : statement;
        const kind = rewritten ? rewritten.kind : 'dml';
        const references = collectQueryEditorTableReferences(source, dialect);
        if (kind === 'ddl' && references.length === 0) {
            ddlTouchedDatabases.add(currentDbName);
            if (!targets.has(currentDbName)) targets.set(currentDbName, new Set());
        }
        for (const reference of references) {
            const segments = reference.segments || [];
            if (!segments.length) continue;
            const normalized = segments.map((segment) => {
                if (segment.quoted) return segment;
                const value = isOracleLikeDialect(dialect) ? segment.value.toUpperCase()
                    : isPgLikeDialect(dialect) ? segment.value.toLowerCase() : segment.value;
                return { ...segment, raw: value, value };
            });
            let dbName = currentDbName;
            let schemaName = '';
            let tableSegments = normalized;
            if (
                normalized.length === 2
                && (isMysqlFamilyDialect(dialect) || isOracleLikeDialect(dialect) || dialect === 'clickhouse' || dialect === 'hive' || dialect === 'tdengine' || dialect === 'greptimedb')
            ) {
                dbName = normalized[0].value;
                tableSegments = normalized.slice(1);
            } else if (normalized.length === 2 && isTwoLevelSchemaDialect(dialect)) {
                schemaName = normalized[0].value;
            } else if (normalized.length === 3 && (dialect === 'sqlserver' || isTwoLevelSchemaDialect(dialect))) {
                dbName = normalized[0].value;
                schemaName = normalized[1].value;
                tableSegments = normalized.slice(1);
            }
            const tables = targets.get(dbName) || new Set<string>();
            targets.set(dbName, tables);
            if (kind === 'ddl') {
                ddlTouchedDatabases.add(dbName);
            }
            if (schemaName && (kind === 'ddl' || kind === 'drop')) {
                const schemas = targetSchemas.get(dbName) || new Set<string>();
                schemas.add(schemaName);
                targetSchemas.set(dbName, schemas);
            }
            if (kind === 'ddl') continue;
            const tableName = tableSegments.map((segment) => quoteSqlIdentifierPart(dialect, segment.raw)).join('.');
            tables.add(tableName);
            const changes = outcomes.get(dbName) || new Map<string, 'count' | 'clear' | 'drop'>();
            changes.set(tableName, kind === 'clear' ? 'clear' : kind === 'drop' ? 'drop' : 'count');
            outcomes.set(dbName, changes);
        }
    }
    if (databaseListChanged && committed) {
        dispatchSidebarDatabaseListRefresh({
            connectionId: request.connectionId,
            reason: 'sql-database-ddl',
        });
    }
    for (const [dbName, tables] of targets) {
        // 仅执行建库/删库且该库本身无表级变更时，跳过冗余的单库刷新，由连接级刷新统一重水合已展开节点。
        if (databaseListChanged && committed && tables.size === 0 && !ddlTouchedDatabases.has(dbName)) continue;
        const changes = outcomes.get(dbName);
        const clearedTables = [...tables].filter(table => committed && changes?.get(table) === 'clear');
        const droppedTables = [...tables].filter(table => committed && changes?.get(table) === 'drop');
        const detectedSchemas = targetSchemas.get(dbName);
        const resolvedSchemaName = !schemaListChanged
            ? (request.schemaName || (detectedSchemas && detectedSchemas.size === 1 ? [...detectedSchemas][0] : undefined))
            : undefined;
        dispatchSidebarDatabaseRefresh({
            ...request,
            dbName,
            ...(resolvedSchemaName ? { schemaName: resolvedSchemaName } : { schemaName: undefined }),
            rowCountTables: [...tables],
            ...(clearedTables.length ? { clearedTables } : {}),
            ...(droppedTables.length ? { droppedTables } : {}),
            ...(schemaChanged ? { schemaChanged: true } : {}),
            ...(schemaListChanged ? { schemaListChanged: true } : {}),
        });
        if (droppedTables.length) {
            dispatchTableTabsDropped({
                connectionId: request.connectionId,
                dbName,
                schemaName: resolvedSchemaName,
                tableNames: droppedTables,
            });
        }
        if (clearedTables.length) {
            dispatchTableTabsCleared({
                connectionId: request.connectionId,
                dbName,
                schemaName: resolvedSchemaName,
                tableNames: clearedTables,
            });
        }
    }
};
