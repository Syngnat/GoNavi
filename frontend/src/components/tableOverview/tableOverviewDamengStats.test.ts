import { describe, expect, it } from 'vitest';

import {
    buildDamengTableLiveStatsSQL,
    buildDamengTableStatusSQL,
    buildTableStatusSQL,
    mergeDamengTableLiveStats,
    parseDamengTableLiveStats,
    parseTableStats,
    type TableStatRow,
} from './tableOverviewModel';

describe('table overview Dameng metadata', () => {
    it('queries table comments and object timestamps before live stats', () => {
        const sql = buildTableStatusSQL('dm', 'XFYJS');
        expect(sql).toContain('FROM all_tables t');
        expect(sql).toContain('LEFT JOIN all_tab_comments c');
        expect(sql).toContain('c.comments AS table_comment');
        expect(sql).toContain('LEFT JOIN all_objects o');
        expect(sql).toContain('o.created AS create_time');
        expect(sql).toContain('o.last_ddl_time AS update_time');
        expect(sql).toContain("o.object_type = 'TABLE'");
        expect(sql).toContain("WHERE t.owner = 'XFYJS'");
        expect(sql).not.toContain('TABLE_ROWCOUNT');
    });

    it('normalizes Dameng dialect aliases through the status query builder', () => {
        for (const dialect of ['dm', 'dm8', 'dameng']) {
            expect(buildTableStatusSQL(dialect, 'XFYJS')).toContain('FROM all_tables t');
        }
    });

    it('escapes the owner in the Dameng metadata query', () => {
        const sql = buildDamengTableStatusSQL("app'owner");
        expect(sql).toContain("WHERE t.owner = 'APP''OWNER'");
    });

    it('builds live row and storage statistics from Dameng system functions', () => {
        const sql = buildDamengTableLiveStatsSQL('XFYJS');
        expect(sql).toContain('TABLE_ROWCOUNT(t.owner, t.table_name) AS table_rows');
        expect(sql).toContain('TABLE_USED_SPACE(t.owner, t.table_name) AS table_pages');
        expect(sql).toContain('INDEX_USED_SPACE(i.owner, i.index_name)');
        expect(sql).toContain('SF_GET_PAGE_SIZE() AS page_size');
        expect(sql).toContain('FROM all_indexes i');
        expect(sql).toContain("<> 'CLUSTER'");
        expect(sql).not.toContain('8192');
        expect(sql).toContain("WHERE t.owner = 'XFYJS'");
    });

    it('maps live rows, total pages, and index pages into bytes without double counting indexes', () => {
        const stats = parseDamengTableLiveStats([{
            TABLE_NAME: 'APPLY_HOUSE',
            TABLE_ROWS: '17',
            TABLE_PAGES: 10,
            INDEX_PAGES: 2,
            PAGE_SIZE: 8192,
        }]);
        expect(stats.get('APPLY_HOUSE')).toEqual({
            rows: 17,
            dataSize: 8 * 8192,
            indexSize: 2 * 8192,
        });
    });

    it('keeps the row count when page size is missing and ignores unknown tables', () => {
        const stats = parseDamengTableLiveStats([
            { table_name: 'ORDERS', table_rows: 5, table_pages: 4, page_size: null },
            { table_name: '', table_rows: 1, table_pages: 1, page_size: 8192 },
            { table_name: 'EMPTY', table_rows: 0, table_pages: 0, index_pages: 0, page_size: 8192 },
        ]);
        expect(stats.get('ORDERS')).toEqual({ rows: 5 });
        expect(stats.size).toBe(2);
        expect(stats.get('EMPTY')).toEqual({ rows: 0, indexSize: 0, dataSize: 0 });
    });

    it('clamps data size to zero when index pages exceed table pages', () => {
        const stats = parseDamengTableLiveStats([{
            TABLE_NAME: 'ODD_TABLE',
            TABLE_ROWS: 1,
            TABLE_PAGES: 1,
            INDEX_PAGES: 3,
            PAGE_SIZE: 8192,
        }]);
        expect(stats.get('ODD_TABLE')).toEqual({ rows: 1, indexSize: 3 * 8192, dataSize: 0 });
    });

    it('merges live stats over base metadata while preserving comments and timestamps', () => {
        const baseRows: TableStatRow[] = [{
            name: 'APPLY_HOUSE',
            comment: '申请表',
            rows: -1,
            dataSize: -1,
            indexSize: -1,
            engine: '',
            charset: '',
            collation: '',
            createTime: '2026-01-02 03:04:05',
            updateTime: '2026-02-03 04:05:06',
        }];
        const merged = mergeDamengTableLiveStats(baseRows, new Map([[
            'APPLY_HOUSE',
            { rows: 17, dataSize: 65536, indexSize: 16384 },
        ]]));
        expect(merged[0]).toEqual({
            ...baseRows[0],
            rows: 17,
            dataSize: 65536,
            indexSize: 16384,
        });
        expect(mergeDamengTableLiveStats(baseRows, new Map())).toBe(baseRows);
    });

    it('keeps missing statistics unknown instead of inventing zero rows or size', () => {
        const [row] = parseTableStats('dm', [{
            TABLE_NAME: 'APPLY_HOUSE',
            TABLE_COMMENT: '申请表',
            TABLE_ROWS: null,
            CREATE_TIME: '2026-01-02 03:04:05',
            UPDATE_TIME: '2026-02-03 04:05:06',
        }]);
        expect(row).toBeDefined();
        expect(row!.rows).toBe(-1);
        expect(row!.dataSize).toBe(-1);
        expect(row!.indexSize).toBe(-1);
        expect(row!.comment).toBe('申请表');
        expect(row!.createTime).toBe('2026-01-02 03:04:05');
        expect(row!.updateTime).toBe('2026-02-03 04:05:06');
    });
});
