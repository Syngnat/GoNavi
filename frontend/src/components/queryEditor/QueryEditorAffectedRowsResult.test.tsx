// @vitest-environment jsdom

import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ConfigProvider, message } from 'antd';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setCurrentLanguage } from '../../i18n';
import { loadAllCatalogs } from '../../i18n/catalog';
import QueryEditorAffectedRowsResult from './QueryEditorAffectedRowsResult';

describe('QueryEditorAffectedRowsResult', () => {
    let container: HTMLDivElement;
    let root: Root;
    const writeClipboard = vi.fn<(text: string) => Promise<void>>();
    const clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');

    beforeEach(async () => {
        vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
        await loadAllCatalogs();
        setCurrentLanguage('zh-CN');
        vi.spyOn(message, 'success').mockImplementation(() => (() => {}) as ReturnType<typeof message.success>);
        vi.spyOn(message, 'error').mockImplementation(() => (() => {}) as ReturnType<typeof message.error>);
        writeClipboard.mockReset().mockResolvedValue(undefined);
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: writeClipboard } });
        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);
    });

    afterEach(async () => {
        await act(async () => { root.unmount(); });
        container.remove();
        if (clipboardDescriptor) Object.defineProperty(navigator, 'clipboard', clipboardDescriptor);
        else Reflect.deleteProperty(navigator, 'clipboard');
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    it('renders affected rows alongside the full executed SQL and copies it on click', async () => {
        const sql = "UPDATE vaccine_plan_record r\nSET r.status = 1\nWHERE r.id = 42";
        await act(async () => {
            root.render(
                <ConfigProvider theme={{ token: { motion: false } }} wave={{ disabled: true }}>
                    <QueryEditorAffectedRowsResult
                        affectedRows={3}
                        rowCountMeaningless={false}
                        executedSql={sql}
                        darkMode={false}
                    />
                </ConfigProvider>,
            );
        });

        expect(container.textContent).toContain('执行成功');
        expect(container.textContent).toContain('影响行数：3');
        expect(container.textContent).toContain('已执行 SQL');
        expect(container.querySelector('[data-query-result-executed-sql="true"]')?.textContent).toBe(sql);

        const copyButton = Array.from(container.querySelectorAll('button')).find((btn) => btn.textContent?.includes('复制 SQL'));
        expect(copyButton).toBeDefined();
        await act(async () => { copyButton!.click(); });
        expect(writeClipboard).toHaveBeenCalledWith(sql);
        expect(message.success).toHaveBeenCalledTimes(1);
    });

    it('shows schema-change notice for DDL statements and reports clipboard failures', async () => {
        writeClipboard.mockRejectedValue(new Error('denied'));
        const ddl = 'ALTER TABLE vaccine_plan_record ADD COLUMN note varchar(64)';
        await act(async () => {
            root.render(
                <ConfigProvider theme={{ token: { motion: false } }} wave={{ disabled: true }}>
                    <QueryEditorAffectedRowsResult
                        affectedRows={0}
                        rowCountMeaningless
                        executedSql={ddl}
                        darkMode
                    />
                </ConfigProvider>,
            );
        });

        expect(container.textContent).toContain('结构变更已直接生效');
        expect(container.textContent).not.toContain('影响行数：0');
        expect(container.querySelector('[data-query-result-executed-sql="true"]')?.textContent).toBe(ddl);

        const copyButton = Array.from(container.querySelectorAll('button')).find((btn) => btn.textContent?.includes('复制 SQL'));
        await act(async () => { copyButton!.click(); });
        expect(message.error).toHaveBeenCalledWith('复制消息失败：denied');
    });
});
