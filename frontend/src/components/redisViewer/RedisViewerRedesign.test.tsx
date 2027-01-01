import React from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import RedisViewer from '../RedisViewer';
import {
    clearRedisSidebarOverviewCache,
    getRedisSidebarOverviewCache,
} from '../sidebar/redisSidebarOverviewCache';
import { isElementTextOverflowing, RedisOverflowTooltip } from './RedisInspectorControls';

const storeState = vi.hoisted(() => ({
    connections: [
        {
            id: 'redis-1',
            name: 'redis-dev',
            config: {
                type: 'redis',
                host: '127.0.0.1',
                port: 6379,
                password: '',
                database: '',
            },
        },
    ],
    theme: 'light',
    appearance: {
        enabled: true,
        opacity: 1,
        blur: 0,
    },
}));

const redisBackend = vi.hoisted(() => ({
    RedisScanKeys: vi.fn(),
    RedisGetDatabases: vi.fn(),
    RedisGetValue: vi.fn(),
    RedisSetHashField: vi.fn(),
    RedisDeleteHashField: vi.fn(),
    RedisSetString: vi.fn(),
}));

const antdState = vi.hoisted(() => ({
    treeProps: null as any,
    tableProps: [] as any[],
    editorProps: [] as any[],
    message: {
        error: vi.fn(),
        success: vi.fn(),
        warning: vi.fn(),
    },
}));

vi.mock('../../store', () => {
    const useStore = Object.assign(
        (selector: (state: typeof storeState) => any) => selector(storeState),
        { getState: () => storeState },
    );
    return { useStore };
});

vi.mock('@monaco-editor/react', async () => {
    const React = await import('react');
    return {
        default: (props: any) => {
            antdState.editorProps.push(props);
            return React.createElement('div', { 'data-monaco-editor': true, 'data-value': props.value });
        },
    };
});

vi.mock('@ant-design/icons', async () => {
    const React = await import('react');
    const Icon = () => React.createElement('span', { 'data-icon': true });
    return {
        ReloadOutlined: Icon,
        DeleteOutlined: Icon,
        PlusOutlined: Icon,
        EditOutlined: Icon,
        EyeOutlined: Icon,
        SearchOutlined: Icon,
        ClockCircleOutlined: Icon,
        CopyOutlined: Icon,
        FolderOpenOutlined: Icon,
        KeyOutlined: Icon,
        PartitionOutlined: Icon,
        UnorderedListOutlined: Icon,
        TagsOutlined: Icon,
        RightOutlined: Icon,
        DownOutlined: Icon,
    };
});

vi.mock('antd', async () => {
    const React = await import('react');
    const passthrough = (tag: string) => ({ children, ...props }: any) => React.createElement(tag, props, children);
    const Button = ({ children, ...props }: any) => React.createElement('button', props, children);
    const Input = Object.assign(
        ({ ...props }: any) => React.createElement('input', props),
        {
            Search: ({ ...props }: any) => React.createElement('input', props),
            TextArea: ({ ...props }: any) => React.createElement('textarea', props),
        },
    );
    const FormComponent = Object.assign(
        ({ children, ...props }: any) => React.createElement('form', props, children),
        {
            Item: passthrough('div'),
            useForm: () => [{
                validateFields: vi.fn(),
                resetFields: vi.fn(),
                setFieldsValue: vi.fn(),
            }],
        },
    );

    return {
        Table: (props: any) => {
            antdState.tableProps.push(props);
            return React.createElement('redis-table');
        },
        Input,
        Button,
        Space: Object.assign(passthrough('div'), { Compact: passthrough('div') }),
        Tag: passthrough('span'),
        Tree: (props: any) => {
            antdState.treeProps = props;
            return React.createElement('redis-tree');
        },
        Spin: ({ children }: any) => React.createElement(React.Fragment, null, children),
        message: antdState.message,
        Modal: Object.assign(({ children, open }: any) => (open ? React.createElement('div', null, children) : null), {
            confirm: vi.fn(),
        }),
        Form: FormComponent,
        InputNumber: ({ ...props }: any) => React.createElement('input', props),
        Popconfirm: passthrough('span'),
        Progress: passthrough('span'),
        Tooltip: ({ children, open, onOpenChange, title }: any) => React.createElement(
            'span',
            {
                'data-mock-tooltip': 'true',
                'data-tooltip-open': open === undefined ? undefined : String(Boolean(open)),
                'data-tooltip-title': typeof title === 'function' ? undefined : title,
                onOpenChange,
                renderTitle: typeof title === 'function' ? title : undefined,
            },
            children,
        ),
        Typography: {
            Text: passthrough('span'),
            Paragraph: passthrough('div'),
        },
        Radio: {
            Group: passthrough('div'),
            Button,
        },
    };
});

const flushEffects = async () => {
    await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
    });
};

const findLeafNodeByRawKey = (nodes: any[], rawKey: string): any | null => {
    for (const node of nodes || []) {
        if (!node || typeof node !== 'object') continue;
        if (node.nodeType === 'leaf' && node.rawKey === rawKey) return node;
        if (Array.isArray(node.children)) {
            const nested = findLeafNodeByRawKey(node.children, rawKey);
            if (nested) return nested;
        }
    }
    return null;
};

describe('RedisViewer redesign workbench interactions', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        clearRedisSidebarOverviewCache();
        antdState.treeProps = null;
        antdState.tableProps = [];
        antdState.editorProps = [];

        redisBackend.RedisGetDatabases.mockResolvedValue({
            success: true,
            data: [
                { index: 0, keys: 35 },
                { index: 11, keys: 179 },
                { index: 15, keys: 0 },
            ],
        });

        redisBackend.RedisScanKeys.mockResolvedValue({
            success: true,
            data: {
                cursor: '0',
                keys: [
                    { key: 'Dialog:L66661', type: 'hash', ttl: -1 },
                    { key: 'app:greeting', type: 'string', ttl: 120 },
                ],
            },
        });
        redisBackend.RedisGetValue.mockImplementation(async (_cfg: any, key: string) => {
            if (key === 'Dialog:L66661') {
                return {
                    success: true,
                    data: {
                        key: 'Dialog:L66661',
                        type: 'hash',
                        ttl: -1,
                        length: 2,
                        value: {
                            '"L66661_612e418617f84a8_10001"': '{"@class":"com.mkefu.bean.cache.DialogueCacheInfoCompatible","agent":"kf_204","status":"ACTIVE"}',
                            '"L66661_612e418617f84a8_10002"': '{"@class":"com.mkefu.bean.cache.DialogueCacheInfoCompatible","agent":"kf_209","status":"CLOSED"}',
                        },
                    },
                };
            }
            return {
                success: true,
                data: {
                    key: 'app:greeting',
                    type: 'string',
                    ttl: 120,
                    length: 5,
                    value: 'hello',
                },
            };
        });
        redisBackend.RedisSetHashField.mockResolvedValue({ success: true });
        redisBackend.RedisDeleteHashField.mockResolvedValue({ success: true });
        redisBackend.RedisSetString.mockResolvedValue({ success: true });

        (globalThis as any).window = {
            go: {
                app: {
                    App: redisBackend,
                },
            },
            addEventListener: vi.fn(),
            removeEventListener: vi.fn(),
            innerWidth: 1440,
            innerHeight: 900,
        };
    });

    it('folds long shared Hash prefixes, updates live inspector on row select, and saves inline edits', async () => {
        let renderer: ReactTestRenderer;
        await act(async () => {
            renderer = create(<RedisViewer connectionId="redis-1" redisDB={11} />);
        });
        await flushEffects();

        const hashLeaf = findLeafNodeByRawKey(antdState.treeProps.treeData, 'Dialog:L66661');
        expect(hashLeaf).toBeTruthy();
        await act(async () => {
            antdState.treeProps.onSelect?.([hashLeaf.key]);
        });
        await flushEffects();

        const prefixToggle = renderer!.root.findByProps({ 'data-redis-hash-prefix-toggle': 'true' });
        expect(prefixToggle.props['aria-pressed']).toBe(true);

        const latestTable = antdState.tableProps[antdState.tableProps.length - 1];
        const fieldColumn = latestTable.columns.find((col: any) => col.key === 'field');
        const foldedCell = create(fieldColumn.render('"L66661_612e418617f84a8_10001"'));
        expect(foldedCell.root.findByProps({ 'data-redis-folded-field': 'true' })).toBeTruthy();

        await act(async () => {
            prefixToggle.props.onClick?.();
        });
        expect(renderer!.root.findByProps({ 'data-redis-hash-prefix-toggle': 'true' }).props['aria-pressed']).toBe(false);

        const inspectedLabel = renderer!.root.findByProps({ 'data-redis-inspected-label': 'true' });
        expect(inspectedLabel.children).toEqual(['"L66661_612e418617f84a8_10001"']);

        // Select second row via onRow click handler.
        const row2Record = latestTable.dataSource[1];
        const rowProps = latestTable.onRow(row2Record);
        await act(async () => {
            rowProps.onClick({ target: null });
        });
        expect(renderer!.root.findByProps({ 'data-redis-inspected-label': 'true' }).children).toEqual([
            '"L66661_612e418617f84a8_10002"',
        ]);

        // Step back to first row with ArrowUp and back to second with ArrowDown.
        const tableShell = renderer!.root.findByProps({ className: 'redis-value-table-shell' });
        await act(async () => {
            tableShell.props.onKeyDown?.({ key: 'ArrowUp', target: null, preventDefault: vi.fn() });
        });
        expect(renderer!.root.findByProps({ 'data-redis-inspected-label': 'true' }).children).toEqual([
            '"L66661_612e418617f84a8_10001"',
        ]);
        await act(async () => {
            tableShell.props.onKeyDown?.({ key: 'ArrowDown', target: null, preventDefault: vi.fn() });
        });
        expect(renderer!.root.findByProps({ 'data-redis-inspected-label': 'true' }).children).toEqual([
            '"L66661_612e418617f84a8_10002"',
        ]);

        // Edit in inline Monaco inspector and click Save changes.
        const saveBtnBefore = renderer!.root.findByProps({ 'data-redis-inspector-save': 'true' });
        expect(saveBtnBefore.props.disabled).toBe(true);

        const latestEditor = antdState.editorProps[antdState.editorProps.length - 1];
        await act(async () => {
            latestEditor.onChange('{"status":"UPDATED"}');
        });

        const saveBtnAfter = renderer!.root.findByProps({ 'data-redis-inspector-save': 'true' });
        expect(saveBtnAfter.props.disabled).toBe(false);

        await act(async () => {
            await saveBtnAfter.props.onClick?.();
        });
        await flushEffects();

        expect(redisBackend.RedisSetHashField).toHaveBeenCalledWith(
            expect.any(Object),
            'Dialog:L66661',
            '"L66661_612e418617f84a8_10002"',
            '{"status":"UPDATED"}',
        );

        foldedCell.unmount();
        renderer!.unmount();
    });

    it('switches master-detail layouts and collapses/expands the Key Explorer sidebar', async () => {
        let renderer: ReactTestRenderer;
        await act(async () => {
            renderer = create(<RedisViewer connectionId="redis-1" redisDB={11} />);
        });
        await flushEffects();

        const hashLeaf = findLeafNodeByRawKey(antdState.treeProps.treeData, 'Dialog:L66661');
        expect(hashLeaf).toBeTruthy();
        await act(async () => {
            antdState.treeProps.onSelect?.([hashLeaf.key]);
        });
        await flushEffects();

        expect(renderer!.root.findAllByProps({ 'data-redis-value-inspector': 'active' })).toHaveLength(1);
        expect(
            renderer!.root.findAllByType('button').filter((node) => node.props['data-redis-inspector-delete'] === 'true'),
        ).toHaveLength(1);
        const splitTable = antdState.tableProps[antdState.tableProps.length - 1];
        expect(splitTable.columns.map((col: any) => col.key)).toEqual(['field']);

        const tableOnlyBtn = renderer!.root.findByProps({ 'data-redis-layout-mode': 'table-only' });
        await act(async () => {
            tableOnlyBtn.props.onClick?.();
        });
        expect(renderer!.root.findAllByProps({ 'data-redis-value-inspector': 'active' })).toHaveLength(0);
        expect(
            renderer!.root.findAllByType('button').filter((node) => node.props['data-redis-inspector-delete'] === 'true'),
        ).toHaveLength(0);
        const tableOnlyTable = antdState.tableProps[antdState.tableProps.length - 1];
        expect(tableOnlyTable.columns.map((col: any) => col.key)).toEqual(['field', 'value', 'action']);

        const splitHorizBtn = renderer!.root.findByProps({ 'data-redis-layout-mode': 'split-horizontal' });
        await act(async () => {
            splitHorizBtn.props.onClick?.();
        });
        expect(renderer!.root.findByProps({ 'data-redis-inspector-layout': 'split-horizontal' })).toBeTruthy();
        const splitHorizTable = antdState.tableProps[antdState.tableProps.length - 1];
        expect(splitHorizTable.columns.map((col: any) => col.key)).toEqual(['field']);

        const collapseBtn = renderer!.root.findByProps({ 'data-redis-sidebar-collapse': 'true' });
        await act(async () => {
            collapseBtn.props.onClick?.();
        });
        expect(renderer!.root.findByProps({ 'data-redis-sidebar-collapsed': 'true' })).toBeTruthy();

        const expandBtn = renderer!.root.findByProps({ 'data-redis-sidebar-expand': 'true' });
        await act(async () => {
            expandBtn.props.onClick?.();
        });
        expect(renderer!.root.findByProps({ 'data-redis-sidebar-collapsed': 'false' })).toBeTruthy();

        renderer!.unmount();
    });

    it('edits String values inline in the inspector and saves via RedisSetString', async () => {
        let renderer: ReactTestRenderer;
        await act(async () => {
            renderer = create(<RedisViewer connectionId="redis-1" redisDB={11} />);
        });
        await flushEffects();

        const stringLeaf = findLeafNodeByRawKey(antdState.treeProps.treeData, 'app:greeting');
        expect(stringLeaf).toBeTruthy();
        await act(async () => {
            antdState.treeProps.onSelect?.([stringLeaf.key]);
        });
        await flushEffects();

        const latestEditor = antdState.editorProps[antdState.editorProps.length - 1];
        await act(async () => {
            latestEditor.onChange('hello redis v2');
        });

        const saveBtn = renderer!.root.findByProps({ 'data-redis-inspector-save': 'true' });
        expect(saveBtn.props.disabled).toBe(false);
        await act(async () => {
            await saveBtn.props.onClick?.();
        });
        await flushEffects();

        expect(redisBackend.RedisSetString).toHaveBeenCalledWith(
            expect.any(Object),
            'app:greeting',
            'hello redis v2',
            120,
        );

        renderer!.unmount();
    });

    it('populates shared Redis sidebar overview cache via RedisGetDatabases on mount', async () => {
        let renderer: ReactTestRenderer;
        await act(async () => {
            renderer = create(<RedisViewer connectionId="redis-1" redisDB={11} />);
        });
        await flushEffects();

        expect(redisBackend.RedisGetDatabases).toHaveBeenCalledTimes(1);
        expect(getRedisSidebarOverviewCache(storeState.connections[0])).toEqual({
            totalKeys: 214,
            usedDatabases: 2,
            totalDatabases: 3,
        });

        renderer!.unmount();
    });

    it('separates Refresh from Delete Key with a divider and supports multi-select batch deletion of Hash fields', async () => {
        let renderer: ReactTestRenderer;
        await act(async () => {
            renderer = create(<RedisViewer connectionId="redis-1" redisDB={11} />);
        });
        await flushEffects();

        const hashLeaf = findLeafNodeByRawKey(antdState.treeProps.treeData, 'Dialog:L66661');
        expect(hashLeaf).toBeTruthy();
        await act(async () => {
            antdState.treeProps.onSelect?.([hashLeaf.key]);
        });
        await flushEffects();

        const actionsContainer = renderer!.root.findByProps({ className: 'redis-key-detail-actions' });
        const actionChildren = React.Children.toArray(actionsContainer.props.children);
        const classNames = actionChildren.map((child: any) => child?.props?.className ?? child?.type?.name ?? '');
        const refreshIdx = classNames.findIndex((name: string) => name.includes('gn-v2-redis-refresh-key-btn'));
        const dividerIdx = classNames.findIndex((name: string) => name.includes('gn-v2-redis-header-action-divider'));
        expect(refreshIdx).toBe(0);
        expect(dividerIdx).toBeGreaterThan(refreshIdx);
        expect(dividerIdx).toBe(actionChildren.length - 2);

        const deletePopconfirm: any = actionChildren[actionChildren.length - 1];
        expect(deletePopconfirm?.props?.okButtonProps).toEqual({ danger: true });
        expect(deletePopconfirm?.props?.placement).toBe('bottomRight');

        const latestTable = antdState.tableProps[antdState.tableProps.length - 1];
        expect(latestTable.rowSelection).toBeTruthy();
        expect(renderer!.root.findAllByProps({ 'data-redis-batch-actions': 'true' })).toHaveLength(0);

        await act(async () => {
            latestTable.rowSelection.onChange([
                '"L66661_612e418617f84a8_10001"',
                '"L66661_612e418617f84a8_10002"',
            ]);
        });

        const batchActions = renderer!.root.findByProps({ 'data-redis-batch-actions': 'true' });
        const batchPopconfirm: any = React.Children.toArray(batchActions.props.children)[0];
        expect(batchPopconfirm?.props?.okButtonProps).toEqual({ danger: true });

        await act(async () => {
            await batchPopconfirm.props.onConfirm();
        });
        await flushEffects();

        expect(redisBackend.RedisDeleteHashField).toHaveBeenCalledWith(
            expect.any(Object),
            'Dialog:L66661',
            ['"L66661_612e418617f84a8_10001"', '"L66661_612e418617f84a8_10002"'],
        );
        expect(renderer!.root.findAllByProps({ 'data-redis-batch-actions': 'true' })).toHaveLength(0);

        renderer!.unmount();
    });

    it('opens full-text hover tooltip only when text overflows or prefix is folded', async () => {
        const makeOverflowHost = (scrollWidth: number, clientWidth: number) => ({
            scrollWidth: 200,
            clientWidth: 200,
            scrollHeight: 20,
            clientHeight: 20,
            querySelectorAll: () => ([{
                scrollWidth,
                clientWidth,
                scrollHeight: 20,
                clientHeight: 20,
            }]),
        }) as unknown as HTMLElement;

        expect(isElementTextOverflowing(makeOverflowHost(420, 200))).toBe(true);
        expect(isElementTextOverflowing(makeOverflowHost(180, 200))).toBe(false);

        const fullField = '"L66666_264dc31a06ee4edc9c10586f0ab7f564_04bb1aecec2d490fb285c8650c27acd3"';
        let renderer: ReactTestRenderer;
        await act(async () => {
            renderer = create(
                <RedisOverflowTooltip text={fullField} monospace>
                    <span className="gn-v2-redis-field-cell">
                        <span className="gn-v2-redis-field-suffix" data-redis-overflow-text="true">
                            {fullField}
                        </span>
                    </span>
                </RedisOverflowTooltip>,
            );
        });

        const tooltipNode = () => renderer!.root.findByProps({ 'data-mock-tooltip': 'true' });
        const cellNode = renderer!.root.findByProps({ className: 'gn-v2-redis-field-cell' });

        // Non-overflowing text keeps tooltip closed on hover.
        await act(async () => {
            cellNode.props.onMouseEnter({ currentTarget: makeOverflowHost(160, 200) });
            tooltipNode().props.onOpenChange(true);
        });
        expect(tooltipNode().props['data-tooltip-open']).toBe('false');

        // Overflowing text opens tooltip with the full text content.
        await act(async () => {
            cellNode.props.onMouseEnter({ currentTarget: makeOverflowHost(460, 200) });
            tooltipNode().props.onOpenChange(true);
        });
        expect(tooltipNode().props['data-tooltip-open']).toBe('true');
        const renderedContent = create(tooltipNode().props.renderTitle());
        expect(renderedContent.root.findByType('span').children).toEqual([fullField]);
        renderedContent.unmount();

        // Closing resets tooltip open state.
        await act(async () => {
            tooltipNode().props.onOpenChange(false);
        });
        expect(tooltipNode().props['data-tooltip-open']).toBe('false');

        // Folded prefix always shows full text tooltip even if visible suffix fits.
        await act(async () => {
            renderer!.update(
                <RedisOverflowTooltip text={fullField} alwaysShow monospace>
                    <span className="gn-v2-redis-field-cell">
                        <span className="gn-v2-redis-field-suffix" data-redis-overflow-text="true">
                            04bb1aecec
                        </span>
                    </span>
                </RedisOverflowTooltip>,
            );
        });
        await act(async () => {
            renderer!.root.findByProps({ className: 'gn-v2-redis-field-cell' }).props.onMouseEnter({
                currentTarget: makeOverflowHost(90, 200),
            });
            tooltipNode().props.onOpenChange(true);
        });
        expect(tooltipNode().props['data-tooltip-open']).toBe('true');

        renderer!.unmount();
    });

    it('provides opt-in Liquid Glass styling with 12px floating cards, 1px micro-gaps, transparent Monaco surface, and low-spec fallback', () => {
        const css = readFileSync(
            resolve(process.cwd(), 'src/styles/v2ThemeWorkbench/v2-theme-workbench-17-v2-redis-liquid-glass.css'),
            'utf8',
        );
        expect(css).toContain('body[data-ui-version="v2"][data-liquid-glass="on"] .gn-v2-redis-sidebar');
        expect(css).toContain('body[data-ui-version="v2"][data-liquid-glass="on"] .gn-v2-redis-value-top');
        expect(css).toContain('body[data-ui-version="v2"][data-liquid-glass="on"] .gn-v2-redis-value-card');
        expect(css).toContain('gap: 1px !important;');
        expect(css).toContain('border-radius: 12px !important;');
        expect(css).toContain('--gn-monaco-bg: transparent;');
        expect(css).toContain('body.gn-low-spec[data-ui-version="v2"][data-liquid-glass="on"] .gn-v2-redis-sidebar');
        expect(css).toContain('body.gn-low-spec .gn-v2-redis-sidebar');
        expect(css).toContain('[data-redis-resizing="true"]');
        expect(css).toContain('[data-sidebar-resizing="true"]');
        const strippedCss = css.replace(/\/\*[\s\S]*?\*\//g, '');
        expect(strippedCss).not.toContain(':has(');
        expect(strippedCss).not.toMatch(/background:\s*var\(--gn-bg-panel\)(?:\s*!important)?;/);
    });
});
