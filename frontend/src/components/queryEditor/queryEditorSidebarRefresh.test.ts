import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dispatchSidebarSqlDataRefresh } from './queryEditorSidebarRefresh';

describe('SQL write sidebar refresh targets', () => {
    const dispatchEvent = vi.fn();
    beforeEach(() => {
        dispatchEvent.mockReset();
        vi.stubGlobal('window', { dispatchEvent });
    });
    afterEach(() => vi.unstubAllGlobals());

    it.each([
        ['INSERT INTO users(id) VALUES(1)', '`users`'],
        ['DELETE FROM users WHERE id = 1', '`users`'],
        ['TRUNCATE TABLE users', '`users`'],
        ['-- truncate\nTRUNCATE `audit.log`', '`audit.log`'],
        ['UPDATE users SET name = \'DELETE FROM fake\'', '`users`'],
    ])('carries the table reference for %s', (sql, table) => {
        dispatchSidebarSqlDataRefresh({ connectionId: 'conn-1', dbName: 'main' }, [sql], 'mysql');
        expect(dispatchEvent).toHaveBeenCalledWith(expect.objectContaining({
            detail: { connectionId: 'conn-1', dbName: 'main', rowCountTables: [table],
                ...(/TRUNCATE/i.test(sql) ? { clearedTables: [table] } : {}), },
        }));
    });

    it('refreshes explicit MySQL database targets separately and deduplicates repeated writes', () => {
        dispatchSidebarSqlDataRefresh({ connectionId: 'conn-1', dbName: 'main' }, [
            'INSERT INTO archive.users(id) VALUES (1)', 'DELETE FROM archive.users WHERE id = 1',
        ], 'mysql');
        const details = dispatchEvent.mock.calls.map(([event]) => event.detail);
        expect(details).toContainEqual({ connectionId: 'conn-1', dbName: 'archive', rowCountTables: ['`users`'] });
    });

    it('keeps PostgreSQL schema targets in their database and ignores read-only SQL text', () => {
        dispatchSidebarSqlDataRefresh({ connectionId: 'conn-1', dbName: 'main', schemaName: 'public' }, [
            'WITH source AS (SELECT 1) DELETE FROM reporting.orders WHERE id = 1',
            'SELECT \'DELETE FROM users\'',
        ], 'postgres');
        expect(dispatchEvent).toHaveBeenCalledOnce();
        expect(dispatchEvent.mock.calls[0][0].detail.rowCountTables).toEqual(['reporting.orders']);
    });

    it.each([
        // Oracle 家族按需定界：`ORDERS` 折叠后即 `ORDERS`，无需引号；
        // 显式定界的 `"Orders"` 必须保留引号，否则语义从区分大小写变成折叠。
        ['oracle', 'DELETE FROM app.Orders', 'APP', 'ORDERS'],
        ['dameng', 'DELETE FROM "app"."Orders"', 'app', '"Orders"'],
        ['sqlserver', 'DELETE FROM sales.dbo.orders', 'sales', '[dbo].[orders]'],
        ['postgres', 'DELETE FROM "reporting"."Orders"', 'main', 'reporting."Orders"'],
    ])('preserves %s identifier semantics for live counts', (type, sql, dbName, table) => {
        dispatchSidebarSqlDataRefresh({ connectionId: 'conn-1', dbName: 'main' }, [sql], type);
        expect(dispatchEvent.mock.calls.map(([event]) => event.detail)).toContainEqual({
            connectionId: 'conn-1', dbName, rowCountTables: [table],
        });
    });
    it('uses only the final write outcome for truncate followed by insert', () => {
        dispatchSidebarSqlDataRefresh({ connectionId: 'conn-1', dbName: 'main' },
            ['TRUNCATE TABLE users', 'INSERT INTO users(id) VALUES(1)'], 'mysql');
        expect(dispatchEvent.mock.calls[0][0].detail).toEqual({ connectionId: 'conn-1', dbName: 'main', rowCountTables: ['`users`'] });
    });
    it('removes committed DROP targets but never assumes an unknown execution cleared or dropped a table', () => {
        dispatchSidebarSqlDataRefresh({ connectionId: 'conn-1', dbName: 'main' }, ['DROP TABLE IF EXISTS users'], 'mysql');
        expect(dispatchEvent.mock.calls[0][0].detail.droppedTables).toEqual(['`users`']);
        dispatchEvent.mockClear();
        dispatchSidebarSqlDataRefresh({ connectionId: 'conn-1', dbName: 'main' }, ['TRUNCATE TABLE users'], 'mysql', false);
        expect(dispatchEvent.mock.calls[0][0].detail.clearedTables).toBeUndefined();
    });

    it('marks view DDL as a schema refresh so object definition viewers reload', () => {
        dispatchSidebarSqlDataRefresh(
            { connectionId: 'conn-1', dbName: 'main', schemaName: 'reporting' },
            ['CREATE OR REPLACE VIEW reporting.active_users AS SELECT id FROM users'],
            'postgres',
        );
        expect(dispatchEvent).toHaveBeenCalledWith(expect.objectContaining({
            detail: expect.objectContaining({
                connectionId: 'conn-1',
                schemaChanged: true,
            }),
        }));
    });

    it('dispatches database list refresh when SQL creates or drops databases or Dameng/Oracle schemas', () => {
        dispatchSidebarSqlDataRefresh(
            { connectionId: 'conn-dm', dbName: 'SYSDBA' },
            ['CREATE SCHEMA app_biz'],
            'dameng',
        );
        expect(dispatchEvent).toHaveBeenCalledTimes(1);
        expect(dispatchEvent).toHaveBeenCalledWith(expect.objectContaining({
            type: 'gonavi:sidebar-database-list-refresh',
            detail: { connectionId: 'conn-dm', reason: 'sql-database-ddl' },
        }));

        dispatchEvent.mockClear();
        dispatchSidebarSqlDataRefresh(
            { connectionId: 'conn-mysql', dbName: 'main' },
            ['CREATE DATABASE analytics'],
            'mysql',
        );
        expect(dispatchEvent).toHaveBeenCalledWith(expect.objectContaining({
            type: 'gonavi:sidebar-database-list-refresh',
            detail: { connectionId: 'conn-mysql', reason: 'sql-database-ddl' },
        }));

        dispatchEvent.mockClear();
        dispatchSidebarSqlDataRefresh(
            { connectionId: 'conn-iotdb', dbName: '' },
            ['DELETE DATABASE root.factory'],
            'iotdb',
        );
        expect(dispatchEvent).toHaveBeenCalledWith(expect.objectContaining({
            type: 'gonavi:sidebar-database-list-refresh',
            detail: { connectionId: 'conn-iotdb', reason: 'sql-database-ddl' },
        }));
    });

    it('refreshes target database on cross-database CREATE TABLE and USE statements', () => {
        dispatchSidebarSqlDataRefresh(
            { connectionId: 'conn-dm', dbName: 'SYSDBA' },
            ['CREATE TABLE app_biz.orders (id INT)'],
            'dameng',
        );
        expect(dispatchEvent.mock.calls.map(([event]) => event.detail)).toContainEqual(
            expect.objectContaining({
                connectionId: 'conn-dm',
                dbName: 'APP_BIZ',
                schemaChanged: true,
            }),
        );

        dispatchEvent.mockClear();
        dispatchSidebarSqlDataRefresh(
            { connectionId: 'conn-mysql', dbName: 'main' },
            ['USE reporting', 'CREATE TABLE metrics (id INT)'],
            'mysql',
        );
        expect(dispatchEvent.mock.calls.map(([event]) => event.detail)).toContainEqual(
            expect.objectContaining({
                connectionId: 'conn-mysql',
                dbName: 'reporting',
                schemaChanged: true,
            }),
        );
    });

    it('marks PostgreSQL CREATE SCHEMA with schemaListChanged and detects schemaName for CREATE TABLE', () => {
        dispatchSidebarSqlDataRefresh(
            { connectionId: 'conn-pg', dbName: 'main' },
            ['CREATE SCHEMA analytics'],
            'postgres',
        );
        expect(dispatchEvent).toHaveBeenCalledWith(expect.objectContaining({
            detail: expect.objectContaining({
                connectionId: 'conn-pg',
                dbName: 'main',
                schemaChanged: true,
                schemaListChanged: true,
            }),
        }));

        dispatchEvent.mockClear();
        dispatchSidebarSqlDataRefresh(
            { connectionId: 'conn-pg', dbName: 'main' },
            ['CREATE TABLE reporting.orders (id INT)'],
            'postgres',
        );
        expect(dispatchEvent).toHaveBeenCalledWith(expect.objectContaining({
            detail: expect.objectContaining({
                connectionId: 'conn-pg',
                dbName: 'main',
                schemaName: 'reporting',
                schemaChanged: true,
            }),
        }));
    });

});
