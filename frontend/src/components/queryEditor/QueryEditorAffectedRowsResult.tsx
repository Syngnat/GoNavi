import React from 'react';
import { Button, message } from 'antd';
import { CopyOutlined } from '@ant-design/icons';

import { t as defaultTranslate } from '../../i18n';
import { useOptionalI18n } from '../../i18n/provider';
import './QueryEditorAffectedRowsResult.css';

export type QueryEditorAffectedRowsResultProps = {
    affectedRows: number;
    rowCountMeaningless: boolean;
    executedSql: string;
    darkMode: boolean;
    extraMessageNode?: React.ReactNode;
};

// 单条影响行结果页：在执行成功与影响行数下方保留对应 SQL 原文，
// 避免与多条日志切换对照时无法识别该结果对应的具体语句。
const QueryEditorAffectedRowsResult: React.FC<QueryEditorAffectedRowsResultProps> = ({
    affectedRows,
    rowCountMeaningless,
    executedSql,
    darkMode,
    extraMessageNode,
}) => {
    const i18n = useOptionalI18n();
    const t = i18n?.t ?? defaultTranslate;
    const trimmedSql = String(executedSql || '').trim();

    const handleCopySql = async () => {
        if (!trimmedSql) return;
        try {
            if (typeof navigator?.clipboard?.writeText !== 'function') {
                throw new Error(t('query_editor.results_panel.message.copy_unsupported'));
            }
            await navigator.clipboard.writeText(trimmedSql);
            message.success(t('data_grid.message.copied_to_clipboard'));
        } catch (error: unknown) {
            message.error(t('query_editor.results_panel.message.copy_failed', {
                detail: error instanceof Error ? error.message : t('common.unknown'),
            }));
        }
    };

    return (
        <div className="gn-v2-query-success gn-query-affected-result-host" data-dark={darkMode ? 'true' : 'false'}>
            <section className="gn-query-affected-result" data-dark={darkMode ? 'true' : 'false'}>
                <header className="gn-query-affected-result-status">
                    <span className="gn-query-affected-result-icon" aria-hidden="true">✓</span>
                    <div className="gn-query-affected-result-meta">
                        <span className="gn-query-affected-result-title">
                            {t('query_editor.result.execution_success')}
                        </span>
                        <span className="gn-query-affected-result-count">
                            {rowCountMeaningless
                                ? t('query_editor.result.schema_change_applied')
                                : t('query_editor.result.affected_rows', { count: affectedRows })}
                        </span>
                    </div>
                </header>
                {trimmedSql ? (
                    <div className="gn-query-affected-sql-card">
                        <div className="gn-query-affected-sql-header">
                            <span className="gn-query-affected-sql-label">
                                {t('query_editor.result.executed_sql')}
                            </span>
                            <Button
                                size="small"
                                icon={<CopyOutlined />}
                                onClick={() => { void handleCopySql(); }}
                            >
                                {t('query_editor.result.summary.action.copy_sql')}
                            </Button>
                        </div>
                        <pre
                            className="gn-query-affected-sql-body"
                            data-query-result-executed-sql="true"
                        >
                            {trimmedSql}
                        </pre>
                    </div>
                ) : null}
                {extraMessageNode}
            </section>
        </div>
    );
};

QueryEditorAffectedRowsResult.displayName = 'QueryEditorAffectedRowsResult';

export default React.memo(QueryEditorAffectedRowsResult);
