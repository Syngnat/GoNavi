import { describe, expect, it } from 'vitest';

import { createSqlCompletionRankingContext } from './sqlCompletionRankingContext';

const buildContext = (overrides: Record<string, unknown> = {}) => createSqlCompletionRankingContext({
    completionReferenceText: 'SELECT * FROM crh_',
    activeDialect: 'mysql' as any,
    getActiveCompletionDbName: () => 'CRH_MAIN',
    activeConnectionHasScopedMetadata: false,
    word: { word: 'crh_', startColumn: 15, endColumn: 19 } as any,
    isTableSourceCompletion: true,
    linePrefix: 'SELECT * FROM crh_',
    dialectKeywords: ['SELECT', 'FROM', 'WHERE'],
    currentStatementPrefix: 'SELECT * FROM crh_',
    ...overrides,
});

describe('createSqlCompletionRankingContext', () => {
    it('ranks prefix-matched databases ahead of current and other tables in FROM when prefix is non-empty', () => {
        const ctx = buildContext();

        expect(ctx.expectsTableName).toBe(true);
        expect(ctx.sortGroups.db < ctx.sortGroups.tableCurrent).toBe(true);
        expect(ctx.sortGroups.tableCurrent < ctx.sortGroups.tableOther).toBe(true);
        expect(ctx.sortGroups.tableOther < ctx.sortGroups.keyword).toBe(true);
    });

    it('ranks current-database tables ahead of databases when FROM prefix is empty', () => {
        const ctx = buildContext({
            completionReferenceText: 'SELECT * FROM ',
            word: { word: '', startColumn: 15, endColumn: 15 },
            linePrefix: 'SELECT * FROM ',
            currentStatementPrefix: 'SELECT * FROM ',
        });

        expect(ctx.expectsTableName).toBe(true);
        expect(ctx.sortGroups.tableCurrent < ctx.sortGroups.db).toBe(true);
        expect(ctx.sortGroups.db < ctx.sortGroups.tableOther).toBe(true);
        expect(ctx.sortGroups.tableOther < ctx.sortGroups.keyword).toBe(true);
    });

    it('keeps existing priority groups for non-table contexts such as SELECT and CALL', () => {
        const selectCtx = buildContext({
            completionReferenceText: 'SELECT ',
            word: { word: '', startColumn: 8, endColumn: 8 },
            isTableSourceCompletion: false,
            linePrefix: 'SELECT ',
            currentStatementPrefix: 'SELECT ',
        });
        expect(selectCtx.expectsTableName).toBe(false);
        expect(selectCtx.sortGroups.columnCurrent < selectCtx.sortGroups.tableCurrent).toBe(true);
        expect(selectCtx.sortGroups.tableCurrent < selectCtx.sortGroups.db).toBe(true);

        const callCtx = buildContext({
            completionReferenceText: 'CALL ',
            word: { word: '', startColumn: 6, endColumn: 6 },
            isTableSourceCompletion: false,
            linePrefix: 'CALL ',
            currentStatementPrefix: 'CALL ',
        });
        expect(callCtx.expectsRoutineName).toBe(true);
        expect(callCtx.sortGroups.routineCurrent < callCtx.sortGroups.tableCurrent).toBe(true);
        expect(callCtx.sortGroups.tableCurrent < callCtx.sortGroups.db).toBe(true);
    });

    it('ranks referenced table columns ahead of keywords in WHERE/AND/ORDER BY even when prefix matches a keyword', () => {
        const whereEmptyCtx = buildContext({
            completionReferenceText: 'SELECT * FROM wechat_customer_company_info WHERE ',
            word: { word: '', startColumn: 50, endColumn: 50 },
            isTableSourceCompletion: false,
            linePrefix: 'SELECT * FROM wechat_customer_company_info WHERE ',
            currentStatementPrefix: 'SELECT * FROM wechat_customer_company_info WHERE ',
            dialectKeywords: ['CREATE', 'CROSS', 'SELECT', 'FROM', 'WHERE', 'AND'],
        });
        expect(whereEmptyCtx.expectsColumnName).toBe(true);
        expect(whereEmptyCtx.sortGroups.columnCurrent < whereEmptyCtx.sortGroups.keyword).toBe(true);

        const wherePrefixCtx = buildContext({
            completionReferenceText: 'SELECT * FROM wechat_customer_company_info WHERE cr',
            word: { word: 'cr', startColumn: 50, endColumn: 52 },
            isTableSourceCompletion: false,
            linePrefix: 'SELECT * FROM wechat_customer_company_info WHERE cr',
            currentStatementPrefix: 'SELECT * FROM wechat_customer_company_info WHERE cr',
            dialectKeywords: ['CREATE', 'CROSS', 'SELECT', 'FROM', 'WHERE', 'AND'],
        });
        expect(wherePrefixCtx.expectsColumnName).toBe(true);
        expect(wherePrefixCtx.sortGroups.columnCurrent < wherePrefixCtx.sortGroups.keyword).toBe(true);

        // After a full predicate (`WHERE id = 1 an`), keywords like AND still stay prioritized.
        const afterPredicateCtx = buildContext({
            completionReferenceText: 'SELECT * FROM wechat_customer_company_info WHERE id = 1 an',
            word: { word: 'an', startColumn: 57, endColumn: 59 },
            isTableSourceCompletion: false,
            linePrefix: 'SELECT * FROM wechat_customer_company_info WHERE id = 1 an',
            currentStatementPrefix: 'SELECT * FROM wechat_customer_company_info WHERE id = 1 an',
            dialectKeywords: ['SELECT', 'FROM', 'WHERE', 'AND'],
        });
        expect(afterPredicateCtx.expectsColumnName).toBe(false);
        expect(afterPredicateCtx.sortGroups.keyword < afterPredicateCtx.sortGroups.columnCurrent).toBe(true);
    });
});
