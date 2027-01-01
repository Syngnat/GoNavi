import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import RedisViewer from '../RedisViewer';
import {
    getRedisScanLoadCount,
    matchesRedisExactSearchPattern,
    matchesRedisSearchPattern,
    mergeRedisKeyInfoListsKeepingExisting,
    REDIS_LOAD_ALL_MAX_KEY_COUNT,
    resolveRedisKeyCountDisplay,
} from './redisViewerHelpers';
import { isElementTextOverflowing } from './RedisInspectorControls';
import {
    clearRedisSidebarOverviewCache,
    foldRedisDatabaseKeyCounts,
    getRedisSidebarDbKeyCount,
    getRedisSidebarOverviewCache,
    setRedisSidebarOverviewCache,
} from '../sidebar/redisSidebarOverviewCache';
import SidebarFilterSlot from '../sidebar/SidebarFilterSlot';
import { renderSidebarV2TreeTitle } from '../sidebar/SidebarTreeTitle';

interface MockTreeNode {
    key?: string;
    nodeType?: string;
    groupKind?: string;
    groupName?: string;
    groupLeafCount?: number;
    rawKey?: string;
    ttl?: number;
    children?: MockTreeNode[];
}

interface MockTreeProps {
    treeData?: MockTreeNode[];
    titleRender?: (node: MockTreeNode) => React.ReactNode;
    onSelect?: (keys: string[]) => void;
    onCheck?: (checked: unknown, info: { checked: boolean; node: MockTreeNode }) => void;
    onRightClick?: (info: { event: { preventDefault: () => void; stopPropagation: () => void; clientX: number; clientY: number }; node: MockTreeNode }) => void;
}

type MockElementProps = Record<string, unknown> & { children?: React.ReactNode };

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
            } as Record<string, unknown>,
        },
    ],
    theme: 'light',
    appearance: {
        enabled: true,
        opacity: 1,
        blur: 0,
        uiLayoutMode: 'classic',
        liquidGlass: false,
    },
}));

const redisBackend = vi.hoisted(() => ({
    RedisScanKeys: vi.fn(),
    RedisGetDatabases: vi.fn(),
    RedisGetValue: vi.fn(),
    RedisGetListValue: vi.fn(),
    RedisSetString: vi.fn(),
    RedisSetTTL: vi.fn(),
    RedisKeyExists: vi.fn(),
    RedisRenameKey: vi.fn(),
    RedisDeleteKeys: vi.fn(),
    RedisExportKeys: vi.fn(),
    RedisPreviewImportKeys: vi.fn(),
    RedisImportKeys: vi.fn(),
}));

const formState = vi.hoisted(() => ({
    values: {} as Record<string, unknown>,
    instances: [] as Array<{
        validateFields: ReturnType<typeof vi.fn>;
        resetFields: ReturnType<typeof vi.fn>;
        setFieldsValue: ReturnType<typeof vi.fn>;
    }>,
}));

const antdState = vi.hoisted(() => ({
    treeProps: null as MockTreeProps | null,
    message: {
        error: vi.fn(),
        success: vi.fn(),
        warning: vi.fn(),
        info: vi.fn(),
    },
}));

vi.mock('../../store', () => {
    const useStore = Object.assign(
        (selector: (state: typeof storeState) => unknown) => selector(storeState),
        { getState: () => storeState },
    );
    return { useStore };
});

vi.mock('@monaco-editor/react', async () => {
    const React = await import('react');
    return {
        default: () => React.createElement('div', { 'data-monaco-editor': true }),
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
        StarFilled: Icon,
        TagOutlined: Icon,
    };
});

vi.mock('antd', async () => {
    const React = await import('react');
    const passthrough = (tag: string) => ({ children, ...props }: MockElementProps) => React.createElement(tag, props, children);
    const Button = ({ children, ...props }: MockElementProps) => React.createElement('button', props, children);
    const Input = Object.assign(
        ({ ...props }: MockElementProps) => React.createElement('input', props),
        {
            Search: ({ ...props }: MockElementProps) => React.createElement('input', props),
            TextArea: ({ ...props }: MockElementProps) => React.createElement('textarea', props),
        },
    );
    const FormComponent = Object.assign(
        ({ children, ...props }: MockElementProps) => React.createElement('form', props, children),
        {
            Item: passthrough('div'),
            useForm: () => {
                const inst = {
                    validateFields: vi.fn(async () => ({ ...formState.values })),
                    resetFields: vi.fn(),
                    setFieldsValue: vi.fn((next: Record<string, unknown>) => {
                        formState.values = { ...formState.values, ...next };
                    }),
                };
                formState.instances.push(inst);
                return [inst];
            },
        },
    );

    const Modal = Object.assign(
        ({ children, open, onOk, onCancel, title, ...props }: MockElementProps & {
            open?: boolean;
            onOk?: () => void;
            onCancel?: () => void;
            title?: React.ReactNode;
        }) => {
            if (!open) return null;
            return React.createElement(
                'div',
                { ...props, 'data-modal-title': title },
                children,
                onOk ? React.createElement('button', { 'data-modal-ok': title, onClick: onOk }, 'modal-ok') : null,
                onCancel ? React.createElement('button', { 'data-modal-cancel': title, onClick: onCancel }, 'modal-cancel') : null,
            );
        },
        { confirm: vi.fn() },
    );

    const Popconfirm = ({ children, onConfirm }: MockElementProps & { onConfirm?: () => void }) => (
        React.createElement('span', { 'data-popconfirm': 'true', onConfirm }, children)
    );

    return {
        Table: () => React.createElement('redis-table'),
        Input,
        Button,
        Space: Object.assign(passthrough('div'), { Compact: passthrough('div') }),
        Tag: passthrough('span'),
        Tree: (props: MockTreeProps) => {
            antdState.treeProps = props;
            return React.createElement('redis-tree');
        },
        Spin: ({ children }: { children?: React.ReactNode }) => React.createElement(React.Fragment, null, children),
        message: antdState.message,
        Modal,
        Form: FormComponent,
        InputNumber: ({ ...props }: MockElementProps) => React.createElement('input', props),
        Popconfirm,
        Progress: passthrough('span'),
        Tooltip: ({ children, title }: { children?: React.ReactNode; title?: React.ReactNode }) => (
            React.createElement('span', { 'data-mock-tooltip': 'true', 'data-tooltip-title': typeof title === 'string' ? title : '' }, children)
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

const collectText = (node: unknown): string => {
    if (node == null || typeof node === 'boolean') return '';
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) return node.map(collectText).join('');
    if (typeof node === 'object') {
        const record = node as { children?: unknown; props?: { children?: unknown } };
        if (record.children !== undefined) return collectText(record.children);
        if (record.props?.children !== undefined) return collectText(record.props.children);
    }
    return '';
};

const collectLeafNodes = (nodes: MockTreeNode[] | undefined): MockTreeNode[] => {
    const leaves: MockTreeNode[] = [];
    for (const node of nodes || []) {
        if (node.nodeType === 'leaf') {
            leaves.push(node);
        } else if (Array.isArray(node.children)) {
            leaves.push(...collectLeafNodes(node.children));
        }
    }
    return leaves;
};

describe('redisViewerHelpers pure scan & display logic', () => {
    it('returns 2000 for browse scans and 1000 for searches across standalone and cluster topologies', () => {
        expect(getRedisScanLoadCount('*', false, false)).toBe(2000);
        expect(getRedisScanLoadCount('*', true, false)).toBe(2000);
        expect(getRedisScanLoadCount('*', false, true)).toBe(2000);
        expect(getRedisScanLoadCount('*', true, true)).toBe(2000);
        expect(getRedisScanLoadCount('crypt', false, false)).toBe(1000);
        expect(getRedisScanLoadCount('crypt', true, false)).toBe(1000);
        expect(getRedisScanLoadCount('crypt', false, true)).toBe(1000);
        expect(getRedisScanLoadCount('*crypt*', false, true)).toBe(1000);
    });

    it('resolves exact vs partial key count labels without showing stale INFO keyspace gaps on completed scans', () => {
        expect(resolveRedisKeyCountDisplay({
            loadedCount: 185,
            hasMore: false,
            isCluster: false,
            searchPattern: '*',
            dbApproxKeyCount: 188,
        })).toEqual({ mode: 'exact', loadedCount: 185 });

        expect(resolveRedisKeyCountDisplay({
            loadedCount: 2000,
            hasMore: true,
            isCluster: false,
            searchPattern: '*',
            dbApproxKeyCount: 5432,
        })).toEqual({ mode: 'partial-estimated', loadedCount: 2000, estimatedTotal: 5432 });

        expect(resolveRedisKeyCountDisplay({
            loadedCount: 2000,
            hasMore: true,
            isCluster: false,
            searchPattern: '*',
            dbApproxKeyCount: 1990,
        })).toEqual({ mode: 'partial-unknown', loadedCount: 2000 });

        expect(resolveRedisKeyCountDisplay({
            loadedCount: 2000,
            hasMore: true,
            isCluster: false,
            searchPattern: '*',
            dbApproxKeyCount: 2000,
        })).toEqual({ mode: 'partial-unknown', loadedCount: 2000 });

        expect(resolveRedisKeyCountDisplay({
            loadedCount: 1000,
            hasMore: true,
            isCluster: false,
            searchPattern: 'crypt',
            dbApproxKeyCount: 5432,
        })).toEqual({ mode: 'partial-unknown', loadedCount: 1000 });

        expect(resolveRedisKeyCountDisplay({
            loadedCount: 2000,
            hasMore: true,
            isCluster: true,
            searchPattern: '*',
            dbApproxKeyCount: 5432,
        })).toEqual({ mode: 'partial-unknown', loadedCount: 2000 });
    });

    it('keeps existing key metadata when merging with skip conflict strategy', () => {
        const merged = mergeRedisKeyInfoListsKeepingExisting(
            [{ key: 'a', type: 'hash', ttl: 90 }],
            [
                { key: 'a', type: 'string', ttl: -1 },
                { key: 'b', type: 'string', ttl: 30 },
            ],
        );
        expect(merged).toEqual([
            { key: 'a', type: 'hash', ttl: 90 },
            { key: 'b', type: 'string', ttl: 30 },
        ]);
    });
});

describe('RedisViewer partial scan UX, cluster exact search, and non-bouncing mutations', () => {
    beforeEach(() => {
        vi.resetAllMocks();
        clearRedisSidebarOverviewCache();
        antdState.treeProps = null;
        formState.values = {};
        formState.instances = [];
        storeState.connections = [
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
        ];

        redisBackend.RedisGetDatabases.mockResolvedValue({
            success: true,
            data: [
                { index: 0, keys: 12 },
                { index: 11, keys: 5432 },
            ],
        });
        redisBackend.RedisScanKeys.mockResolvedValue({
            success: true,
            data: {
                cursor: '42',
                keys: [
                    { key: 'app:user:1', type: 'string', ttl: -1 },
                    { key: 'app:user:2', type: 'string', ttl: 60 },
                ],
            },
        });
        redisBackend.RedisGetValue.mockImplementation(async (_cfg: unknown, key: string) => ({
            success: true,
            data: { key, type: 'string', ttl: 60, length: 4, value: 'demo' },
        }));
        redisBackend.RedisSetString.mockResolvedValue({ success: true });
        redisBackend.RedisSetTTL.mockResolvedValue({ success: true });
        redisBackend.RedisKeyExists.mockResolvedValue({ success: true, data: { exists: false } });
        redisBackend.RedisRenameKey.mockResolvedValue({ success: true });
        redisBackend.RedisDeleteKeys.mockResolvedValue({ success: true, data: { deleted: 1 } });
        redisBackend.RedisPreviewImportKeys.mockResolvedValue({
            success: true,
            data: {
                file: '/tmp/keys.json',
                database: 11,
                total: 2,
                keys: [
                    { key: 'app:user:1', type: 'hash', ttl: 300 },
                    { key: 'imported:new:1', type: 'string', ttl: 120 },
                ],
            },
        });
        redisBackend.RedisImportKeys.mockResolvedValue({
            success: true,
            data: { imported: 2, skipped: 0, total: 2 },
        });

        vi.stubGlobal('window', {
            innerWidth: 1440,
            innerHeight: 900,
            addEventListener: vi.fn(),
            removeEventListener: vi.fn(),
            go: { app: { App: redisBackend } },
        });
        vi.stubGlobal('ResizeObserver', undefined);
    });

    afterEach(() => {
        clearRedisSidebarOverviewCache();
        vi.unstubAllGlobals();
    });

    it('renders partial count (~total), unordered-SCAN notice, group badge tooltip, and side-by-side Load more/Load all buttons, then clears them once complete', async () => {
        redisBackend.RedisScanKeys
            .mockResolvedValueOnce({
                success: true,
                data: {
                    cursor: '42',
                    keys: [
                        { key: 'app:user:1', type: 'string', ttl: -1 },
                        { key: 'app:user:2', type: 'string', ttl: -1 },
                    ],
                },
            })
            .mockResolvedValueOnce({
                success: true,
                data: {
                    cursor: '0',
                    keys: [
                        { key: 'crypt:token:1', type: 'string', ttl: -1 },
                    ],
                },
            });

        let renderer: ReactTestRenderer;
        await act(async () => {
            renderer = create(<RedisViewer connectionId="redis-1" redisDB={11} />);
        });
        await flushEffects();

        const countTag = renderer!.root.findByProps({ 'data-redis-keys-count-mode': 'partial-estimated' });
        expect(collectText(countTag.props.children)).toBe('Loaded 2 / ~5432 Keys');

        const notice = renderer!.root.findByProps({ 'data-redis-partial-scan-notice': 'true' });
        expect(collectText(notice.props.children)).toContain('Redis SCAN is unordered');

        const footer = renderer!.root.findByProps({ 'data-redis-pagination-footer': 'true' });
        const loadMoreBtn = footer.findByProps({ 'data-redis-load-more-btn': 'true' });
        const loadAllBtn = footer.findByProps({ 'data-redis-load-all-btn': 'true' });
        expect(collectText(loadMoreBtn.props.children)).toBe('Load more');
        expect(collectText(loadAllBtn.props.children)).toBe('Load all');

        const appGroup = antdState.treeProps?.treeData?.find((node) => node.key === 'group:app');
        expect(appGroup).toBeTruthy();
        const groupTitlePartial = create(<>{antdState.treeProps!.titleRender!(appGroup!)}</>);
        const partialBadge = groupTitlePartial.root.findByProps({ 'data-redis-partial-group-count': 'true' });
        expect(partialBadge.props.children).toBe(2);
        const partialBadgeTooltip = partialBadge.parent;
        expect(partialBadgeTooltip?.props['data-tooltip-title']).toContain('Counts currently loaded Keys only');
        groupTitlePartial.unmount();

        // Click bottom Load all: resumes from cursor '42' with batch 2000.
        await act(async () => {
            await loadAllBtn.props.onClick?.();
        });
        await flushEffects();

        expect(redisBackend.RedisScanKeys).toHaveBeenCalledTimes(2);
        expect(redisBackend.RedisScanKeys.mock.calls[1]?.slice(1)).toEqual(['*', '42', 2000]);

        // Even though cached INFO keyspace is still 5432, cursor === '0' MUST render exact count without '~5432'.
        const exactCountTag = renderer!.root.findByProps({ 'data-redis-keys-count-mode': 'exact' });
        expect(collectText(exactCountTag.props.children)).toBe('Loaded 3 Keys');
        expect(renderer!.root.findAllByProps({ 'data-redis-partial-scan-notice': 'true' })).toHaveLength(0);
        expect(renderer!.root.findAllByProps({ 'data-redis-pagination-footer': 'true' })).toHaveLength(0);

        const appGroupComplete = antdState.treeProps?.treeData?.find((node) => node.key === 'group:app');
        const groupTitleComplete = create(<>{antdState.treeProps!.titleRender!(appGroupComplete!)}</>);
        expect(groupTitleComplete.root.findAllByProps({ 'data-redis-partial-group-count': 'true' })).toHaveLength(0);
        groupTitleComplete.unmount();

        renderer!.unmount();
    });

    it('falls back to X+ partial count when DB count is unavailable or a search filter is active', async () => {
        redisBackend.RedisGetDatabases.mockResolvedValue({ success: false, message: 'INFO denied' });

        let renderer: ReactTestRenderer;
        await act(async () => {
            renderer = create(<RedisViewer connectionId="redis-1" redisDB={11} />);
        });
        await flushEffects();

        const unknownTag = renderer!.root.findByProps({ 'data-redis-keys-count-mode': 'partial-unknown' });
        expect(collectText(unknownTag.props.children)).toBe('Loaded 2+ Keys');
        expect(unknownTag.parent?.props['data-tooltip-title']).toBe(
            'Only part of the Keys is loaded. Click "Load all" for the full list.',
        );
        expect(unknownTag.parent?.props['data-tooltip-title']).not.toContain('approximate DB count');

        // Even when DB count is populated, exact search with hasMore stays X+ instead of showing total DB count.
        setRedisSidebarOverviewCache(
            storeState.connections[0],
            { totalKeys: 5432, usedDatabases: 1, totalDatabases: 16 },
            { 11: 5432 },
        );
        const searchModeGroup = renderer!.root.findAll(
            (node) => node.props.buttonStyle === 'solid' && typeof node.props.onChange === 'function',
        )[0];
        await act(async () => {
            searchModeGroup.props.onChange({ target: { value: 'exact' } });
        });
        await flushEffects();
        const searchInput = renderer!.root.findAllByType('input').find((node) => typeof node.props.onSearch === 'function');
        await act(async () => {
            searchInput!.props.onSearch('app:user');
        });
        await flushEffects();

        const filteredTag = renderer!.root.findByProps({ 'data-redis-keys-count-mode': 'partial-unknown' });
        expect(collectText(filteredTag.props.children)).toBe('Loaded 2+ Keys');

        renderer!.unmount();
    });

    it('uses 1000 instead of 100 for Cluster exact namespace search', async () => {
        storeState.connections = [
            {
                id: 'redis-cluster',
                name: 'cluster',
                config: {
                    type: 'redis',
                    host: '10.0.0.1',
                    port: 6379,
                    hosts: ['10.0.0.2:6379'],
                    topology: 'cluster',
                },
            },
        ];
        redisBackend.RedisScanKeys.mockResolvedValue({
            success: true,
            data: { cursor: '0', keys: [{ key: 'crypt:1', type: 'string', ttl: -1 }] },
        });

        let renderer: ReactTestRenderer;
        await act(async () => {
            renderer = create(<RedisViewer connectionId="redis-cluster" redisDB={0} />);
        });
        await flushEffects();

        expect(redisBackend.RedisScanKeys).toHaveBeenLastCalledWith(expect.any(Object), '*', '0', 2000);

        const searchModeGroup = renderer!.root.findAll(
            (node) => node.props.buttonStyle === 'solid' && typeof node.props.onChange === 'function',
        )[0];
        await act(async () => {
            searchModeGroup.props.onChange({ target: { value: 'exact' } });
        });
        await flushEffects();

        const searchInput = renderer!.root.findAllByType('input').find((node) => typeof node.props.onSearch === 'function');
        await act(async () => {
            searchInput!.props.onSearch('crypt');
        });
        await flushEffects();

        expect(redisBackend.RedisScanKeys).toHaveBeenLastCalledWith(expect.any(Object), 'crypt', '0', 1000);

        renderer!.unmount();
    });

    it('localizes the Load all cap warning and keeps hasMore when cap truncates a final cursor-0 batch', async () => {
        const makeBatch = (prefix: string, count: number) => Array.from({ length: count }, (_, idx) => ({
            key: `${prefix}:${idx}`,
            type: 'string',
            ttl: -1,
        }));

        redisBackend.RedisScanKeys.mockReset()
            .mockResolvedValueOnce({
                success: true,
                data: { cursor: '9', keys: makeBatch('p1', 10) },
            })
            .mockResolvedValueOnce({
                success: true,
                data: { cursor: '0', keys: makeBatch('p2', REDIS_LOAD_ALL_MAX_KEY_COUNT) },
            });

        let renderer: ReactTestRenderer;
        await act(async () => {
            renderer = create(<RedisViewer connectionId="redis-1" redisDB={11} />);
        });
        await flushEffects();

        const loadAllBtn = renderer!.root.findByProps({ 'data-redis-load-all-btn': 'true' });
        await act(async () => {
            await loadAllBtn.props.onClick?.();
        });
        await flushEffects();

        expect(antdState.message.warning).toHaveBeenCalledWith(
            `Load limit reached (${REDIS_LOAD_ALL_MAX_KEY_COUNT} Keys). Use search to narrow the scope.`,
        );
        // Truncated final batch must stay in partial state rather than claiming all keys are loaded.
        expect(renderer!.root.findAllByProps({ 'data-redis-pagination-footer': 'true' })).toHaveLength(1);
        expect(renderer!.root.findByProps({ 'data-redis-keys-count-mode': 'partial-unknown' })).toBeTruthy();

        renderer!.unmount();
    });

    it('updates Rename, Set TTL, Create, Delete, and Import without bouncing back loaded pages and syncs sidebar counts', async () => {
        redisBackend.RedisScanKeys.mockReset()
            .mockResolvedValueOnce({
                success: true,
                data: {
                    cursor: '10',
                    keys: [{ key: 'page1:a', type: 'string', ttl: -1 }],
                },
            })
            .mockResolvedValueOnce({
                success: true,
                data: {
                    cursor: '20',
                    keys: [{ key: 'page2:b', type: 'string', ttl: 60 }],
                },
            });

        let renderer: ReactTestRenderer;
        await act(async () => {
            renderer = create(<RedisViewer connectionId="redis-1" redisDB={11} />);
        });
        await flushEffects();

        // Load page 2 so we have multi-page partial state (cursor = '20', hasMore = true).
        await act(async () => {
            renderer!.root.findByProps({ 'data-redis-load-more-btn': 'true' }).props.onClick?.();
        });
        await flushEffects();
        expect(redisBackend.RedisScanKeys).toHaveBeenCalledTimes(2);
        expect(collectLeafNodes(antdState.treeProps?.treeData).map((n) => n.rawKey)).toEqual(['page1:a', 'page2:b']);

        // Select page2:b.
        const page2Leaf = collectLeafNodes(antdState.treeProps?.treeData).find((n) => n.rawKey === 'page2:b')!;
        await act(async () => {
            antdState.treeProps?.onSelect?.([page2Leaf.key!]);
        });
        await flushEffects();

        // 1. Set TTL to 180s -> updates TTL in-place without rescanning!
        const setTtlButton = renderer!.root.findAllByType('button').find((b) => collectText(b.props.children).includes('Set TTL'))!;
        await act(async () => {
            setTtlButton.props.onClick?.();
        });
        formState.values = { ttl: 180 };
        await act(async () => {
            await renderer!.root.findByProps({ 'data-modal-ok': 'Set TTL' }).props.onClick?.();
        });
        await flushEffects();
        expect(redisBackend.RedisSetTTL).toHaveBeenCalledWith(expect.any(Object), 'page2:b', 180);
        expect(redisBackend.RedisScanKeys).toHaveBeenCalledTimes(2);
        expect(collectLeafNodes(antdState.treeProps?.treeData).find((n) => n.rawKey === 'page2:b')?.ttl).toBe(180);

        // 2. Rename page2:b -> page2:renamed -> renames in-place without rescanning!
        const renameButton = renderer!.root.findAllByType('button').find((b) => collectText(b.props.children).includes('Rename Key'))!;
        await act(async () => {
            renameButton.props.onClick?.();
        });
        formState.values = { key: 'page2:renamed' };
        await act(async () => {
            await renderer!.root.findByProps({ 'data-modal-ok': 'Rename Key' }).props.onClick?.();
        });
        await flushEffects();
        expect(redisBackend.RedisRenameKey).toHaveBeenCalledWith(expect.any(Object), 'page2:b', 'page2:renamed');
        expect(redisBackend.RedisScanKeys).toHaveBeenCalledTimes(2);
        expect(collectLeafNodes(antdState.treeProps?.treeData).map((n) => n.rawKey)).toEqual(['page1:a', 'page2:renamed']);

        // 3. Create new key -> merges locally without rescanning & syncs sidebar DB counts!
        const dbCallsBeforeCreate = redisBackend.RedisGetDatabases.mock.calls.length;
        redisBackend.RedisGetDatabases.mockResolvedValueOnce({
            success: true,
            data: [{ index: 0, keys: 12 }, { index: 11, keys: 5433 }],
        });
        const newKeyBtn = renderer!.root.findAllByType('button').find((b) => collectText(b.props.children) === 'New')!;
        await act(async () => {
            newKeyBtn.props.onClick?.();
        });
        formState.values = { key: 'created:key', value: 'hello', ttl: 30 };
        await act(async () => {
            await renderer!.root.findByProps({ 'data-modal-ok': 'New Key' }).props.onClick?.();
        });
        await flushEffects();
        expect(redisBackend.RedisScanKeys).toHaveBeenCalledTimes(2);
        expect(redisBackend.RedisGetDatabases).toHaveBeenCalledTimes(dbCallsBeforeCreate + 1);
        expect(collectLeafNodes(antdState.treeProps?.treeData).map((n) => n.rawKey)).toContain('created:key');
        expect(getRedisSidebarDbKeyCount(storeState.connections[0], 11)).toBe(5433);

        // 4. Import keys on partial view -> merges in-place without rescanning & syncs sidebar DB counts!
        const dbCallsBeforeImport = redisBackend.RedisGetDatabases.mock.calls.length;
        redisBackend.RedisGetDatabases.mockResolvedValueOnce({
            success: true,
            data: [{ index: 0, keys: 12 }, { index: 11, keys: 5435 }],
        });
        const importBtn = renderer!.root.findAllByType('button').find((b) => collectText(b.props.children) === 'Import')!;
        await act(async () => {
            importBtn.props.onClick?.();
        });
        const chooseFileBtn = renderer!.root.findAllByType('button').find((b) => collectText(b.props.children) === 'Select import file')!;
        await act(async () => {
            await chooseFileBtn.props.onClick?.();
        });
        await flushEffects();
        await act(async () => {
            await renderer!.root.findByProps({ 'data-modal-ok': 'Import Redis Keys' }).props.onClick?.();
        });
        await flushEffects();
        expect(redisBackend.RedisScanKeys).toHaveBeenCalledTimes(2);
        expect(redisBackend.RedisGetDatabases).toHaveBeenCalledTimes(dbCallsBeforeImport + 1);
        expect(collectLeafNodes(antdState.treeProps?.treeData).map((n) => n.rawKey)).toEqual(
            expect.arrayContaining(['page1:a', 'page2:renamed', 'created:key', 'imported:new:1']),
        );
        expect(getRedisSidebarDbKeyCount(storeState.connections[0], 11)).toBe(5435);
        expect(renderer!.root.findAllByProps({ 'data-redis-pagination-footer': 'true' })).toHaveLength(1);

        // 5. Set TTL to 0 on selected key -> removes immediately without rescanning & syncs sidebar counts!
        const createdLeaf = collectLeafNodes(antdState.treeProps?.treeData).find((n) => n.rawKey === 'created:key')!;
        await act(async () => {
            antdState.treeProps?.onSelect?.([createdLeaf.key!]);
        });
        await flushEffects();
        const dbCallsBeforeExpire = redisBackend.RedisGetDatabases.mock.calls.length;
        redisBackend.RedisGetDatabases.mockResolvedValueOnce({
            success: true,
            data: [{ index: 0, keys: 12 }, { index: 11, keys: 5434 }],
        });
        const ttlBtnAgain = renderer!.root.findAllByType('button').find((b) => collectText(b.props.children).includes('Set TTL'))!;
        await act(async () => {
            ttlBtnAgain.props.onClick?.();
        });
        formState.values = { ttl: 0 };
        await act(async () => {
            await renderer!.root.findByProps({ 'data-modal-ok': 'Set TTL' }).props.onClick?.();
        });
        await flushEffects();
        expect(redisBackend.RedisScanKeys).toHaveBeenCalledTimes(2);
        expect(redisBackend.RedisGetDatabases).toHaveBeenCalledTimes(dbCallsBeforeExpire + 1);
        expect(collectLeafNodes(antdState.treeProps?.treeData).map((n) => n.rawKey)).not.toContain('created:key');
        expect(getRedisSidebarDbKeyCount(storeState.connections[0], 11)).toBe(5434);

        // 6. Delete key -> removes locally without rescanning & syncs sidebar counts!
        const leafToDelete = collectLeafNodes(antdState.treeProps?.treeData).find((n) => n.rawKey === 'page1:a')!;
        await act(async () => {
            antdState.treeProps?.onSelect?.([leafToDelete.key!]);
        });
        await flushEffects();
        const dbCallsBeforeDelete = redisBackend.RedisGetDatabases.mock.calls.length;
        redisBackend.RedisGetDatabases.mockResolvedValueOnce({
            success: true,
            data: [{ index: 0, keys: 12 }, { index: 11, keys: 5433 }],
        });
        const deleteKeyBtn = renderer!.root.findAllByType('button').find((b) => collectText(b.props.children).includes('Delete Key'))!;
        let popconfirmNode = deleteKeyBtn.parent;
        while (popconfirmNode && typeof popconfirmNode.props?.onConfirm !== 'function') {
            popconfirmNode = popconfirmNode.parent;
        }
        expect(popconfirmNode).toBeTruthy();
        await act(async () => {
            await popconfirmNode!.props.onConfirm();
        });
        await flushEffects();
        expect(redisBackend.RedisScanKeys).toHaveBeenCalledTimes(2);
        expect(redisBackend.RedisGetDatabases).toHaveBeenCalledTimes(dbCallsBeforeDelete + 1);
        expect(collectLeafNodes(antdState.treeProps?.treeData).map((n) => n.rawKey)).not.toContain('page1:a');
        expect(getRedisSidebarDbKeyCount(storeState.connections[0], 11)).toBe(5433);

        renderer!.unmount();
    });

    it('keeps sidebar overview bar and per-db tree row counts in sync with fresher overview cache updates', () => {
        const conn = {
            id: 'redis-sync',
            name: 'Redis-240',
            config: { type: 'redis', host: '10.0.0.240', port: 6379 },
        };
        const staleTreeData = [{
            key: 'redis-sync',
            type: 'connection',
            children: [
                { key: 'redis-sync-db0', type: 'redis-db', dataRef: { ...conn, redisDB: 0, redisKeyCount: 10 } },
                { key: 'redis-sync-db11', type: 'redis-db', dataRef: { ...conn, redisDB: 11, redisKeyCount: 188 } },
            ],
        }];

        expect(foldRedisDatabaseKeyCounts([
            { index: 0, keys: 10 },
            { index: 11, keys: 192 },
            { index: 12, keys: '' },
        ])).toEqual({ 0: 10, 11: 192 });

        setRedisSidebarOverviewCache(
            conn,
            { totalKeys: 202, usedDatabases: 2, totalDatabases: 16 },
            { 0: 10, 11: 192 },
        );
        expect(getRedisSidebarOverviewCache(conn)).toEqual({
            totalKeys: 202,
            usedDatabases: 2,
            totalDatabases: 16,
        });

        const slot = create(
            <SidebarFilterSlot
                activeConnection={conn}
                treeData={staleTreeData}
                hasRelationalFilterConnection
                hasDedicatedFilterConnection
                activeFilter="all"
                onFilterChange={vi.fn()}
            />,
        );
        expect(JSON.stringify(slot.toJSON())).toContain('202');

        const dbNode = staleTreeData[0].children[1];
        const titleRenderer = create(
            <>
                {renderSidebarV2TreeTitle({
                    node: dbNode,
                    hoverTitle: 'db11',
                    getV2TreeMetaText: () => '188',
                    sidebarTableMetadataFields: [],
                })}
            </>,
        );
        expect(collectText(titleRenderer.toJSON())).toContain('192');

        act(() => {
            setRedisSidebarOverviewCache(
                conn,
                { totalKeys: 205, usedDatabases: 2, totalDatabases: 16 },
                { 0: 10, 11: 195 },
            );
        });
        expect(JSON.stringify(slot.toJSON())).toContain('205');
        expect(collectText(titleRenderer.toJSON())).toContain('195');

        titleRenderer.unmount();
        slot.unmount();
    });

    it('matches escaped exact namespace patterns and guards null/empty redisDB against reading db0 cache', () => {
        expect(matchesRedisExactSearchPattern('crypt', 'crypt')).toBe(true);
        expect(matchesRedisExactSearchPattern('crypt:token:1', 'crypt')).toBe(true);
        expect(matchesRedisExactSearchPattern('crypt2:token:1', 'crypt')).toBe(false);
        expect(matchesRedisExactSearchPattern('app[1]:item', 'app\\[1\\]')).toBe(true);
        expect(matchesRedisExactSearchPattern('app*x:item', 'app\\*x')).toBe(true);
        expect(matchesRedisSearchPattern('user:100', 'user:*', 'prefix')).toBe(true);
        expect(matchesRedisSearchPattern('order:100', 'user:*', 'prefix')).toBe(false);
        expect(matchesRedisSearchPattern('app:token:9', '*token*', 'fuzzy')).toBe(true);
        expect(matchesRedisSearchPattern('app:other:9', '*token*', 'fuzzy')).toBe(false);

        const conn = {
            id: 'redis-null-db',
            name: 'Redis-Null-DB',
            config: { type: 'redis', host: '10.0.0.241', port: 6379 },
        };
        setRedisSidebarOverviewCache(
            conn,
            { totalKeys: 99, usedDatabases: 1, totalDatabases: 16 },
            { 0: 99 },
        );
        const nullDbRenderer = create(
            <>
                {renderSidebarV2TreeTitle({
                    node: { key: 'null-db', type: 'redis-db', title: 'db?', dataRef: { ...conn, redisDB: null } },
                    hoverTitle: 'db?',
                    getV2TreeMetaText: () => '',
                    sidebarTableMetadataFields: [],
                })}
            </>,
        );
        expect(collectText(nullDbRenderer.toJSON())).not.toContain('99');
        nullDbRenderer.unmount();
    });

    it('keeps pre-batch cursor when Load all hits the 50000 cap mid-batch on a non-final cursor so Load more recovers dropped keys', async () => {
        const makeBatch = (prefix: string, start: number, count: number) => Array.from({ length: count }, (_, idx) => ({
            key: `${prefix}:${start + idx}`,
            type: 'string',
            ttl: -1,
        }));

        redisBackend.RedisScanKeys.mockReset()
            .mockResolvedValueOnce({
                success: true,
                data: { cursor: '42', keys: makeBatch('p1', 0, REDIS_LOAD_ALL_MAX_KEY_COUNT - 5) },
            })
            .mockResolvedValueOnce({
                success: true,
                data: { cursor: '84', keys: makeBatch('p2', 0, 10) },
            })
            .mockResolvedValueOnce({
                success: true,
                data: { cursor: '84', keys: makeBatch('p2', 0, 10) },
            });

        let renderer: ReactTestRenderer;
        await act(async () => {
            renderer = create(<RedisViewer connectionId="redis-1" redisDB={11} />);
        });
        await flushEffects();

        const loadAllBtn = renderer!.root.findByProps({ 'data-redis-load-all-btn': 'true' });
        await act(async () => {
            await loadAllBtn.props.onClick?.();
        });
        await flushEffects();

        expect(antdState.message.warning).toHaveBeenCalledWith(
            `Load limit reached (${REDIS_LOAD_ALL_MAX_KEY_COUNT} Keys). Use search to narrow the scope.`,
        );

        // Clicking Load more must resume from cursor '42' (not '84') so p2:5..p2:9 are recovered!
        const loadMoreBtn = renderer!.root.findByProps({ 'data-redis-load-more-btn': 'true' });
        await act(async () => {
            await loadMoreBtn.props.onClick?.();
        });
        await flushEffects();

        expect(redisBackend.RedisScanKeys.mock.calls[2]?.slice(1)).toEqual(['*', '42', 2000]);
        expect(collectLeafNodes(antdState.treeProps?.treeData)).toHaveLength(REDIS_LOAD_ALL_MAX_KEY_COUNT + 5);

        renderer!.unmount();
    });

    it('rejects null/empty TTL without calling EXPIRE 0, trims/reloads overwritten created keys, and preserves multi-page exact search on import', async () => {
        // Out-of-order overview sync: initial call resolves AFTER a newer delete sync call.
        let resolveSlowInitialOverview!: (value: unknown) => void;
        redisBackend.RedisGetDatabases.mockReset()
            .mockImplementationOnce(() => new Promise((resolve) => {
                resolveSlowInitialOverview = resolve;
            }))
            .mockResolvedValueOnce({
                success: true,
                data: [{ index: 0, keys: 12 }, { index: 11, keys: 5433 }],
            });

        redisBackend.RedisScanKeys.mockReset()
            .mockResolvedValueOnce({
                success: true,
                data: { cursor: '10', keys: [{ key: 'app:user:1', type: 'string', ttl: 60 }] },
            })
            .mockResolvedValueOnce({
                success: true,
                data: { cursor: '20', keys: [{ key: 'crypt:1', type: 'string', ttl: -1 }] },
            });

        let renderer: ReactTestRenderer;
        await act(async () => {
            renderer = create(<RedisViewer connectionId="redis-1" redisDB={11} />);
        });
        await flushEffects();

        // Select app:user:1.
        const leaf = collectLeafNodes(antdState.treeProps?.treeData)[0]!;
        await act(async () => {
            antdState.treeProps?.onSelect?.([leaf.key!]);
        });
        await flushEffects();

        // 1. Empty/null TTL must NOT call RedisSetTTL(..., 0) and delete the key!
        const setTtlButton = renderer!.root.findAllByType('button').find((b) => collectText(b.props.children).includes('Set TTL'))!;
        await act(async () => {
            setTtlButton.props.onClick?.();
        });
        formState.values = { ttl: null };
        await act(async () => {
            await renderer!.root.findByProps({ 'data-modal-ok': 'Set TTL' }).props.onClick?.();
        });
        await flushEffects();
        expect(redisBackend.RedisSetTTL).not.toHaveBeenCalled();
        expect(antdState.message.warning).toHaveBeenCalledWith('Enter a valid TTL (-1 for no expiration)');

        // 2. Overwriting selected key via New Key with surrounding spaces trims key, parses string TTL, reloads value,
        // and its newer syncSidebarOverview wins over the slower earlier initial sync!
        const getValCallsBeforeCreate = redisBackend.RedisGetValue.mock.calls.length;
        const newKeyBtn = renderer!.root.findAllByType('button').find((b) => collectText(b.props.children) === 'New')!;
        await act(async () => {
            newKeyBtn.props.onClick?.();
        });
        formState.values = { key: '  app:user:1  ', value: 'updated-val', ttl: '120' };
        await act(async () => {
            await renderer!.root.findByProps({ 'data-modal-ok': 'New Key' }).props.onClick?.();
        });
        await flushEffects();
        expect(redisBackend.RedisSetString).toHaveBeenCalledWith(
            expect.anything(),
            'app:user:1',
            'updated-val',
            120,
        );
        expect(redisBackend.RedisGetValue).toHaveBeenCalledTimes(getValCallsBeforeCreate + 1);
        expect(collectLeafNodes(antdState.treeProps?.treeData).map((n) => n.rawKey)).toEqual(['app:user:1']);
        expect(collectLeafNodes(antdState.treeProps?.treeData)[0]?.ttl).toBe(120);
        expect(getRedisSidebarDbKeyCount(storeState.connections[0], 11)).toBe(5433);

        // Now resolve the stale initial overview (count 5400) — must NOT overwrite fresher 5433!
        await act(async () => {
            resolveSlowInitialOverview({
                success: true,
                data: [{ index: 0, keys: 12 }, { index: 11, keys: 5400 }],
            });
        });
        await flushEffects();
        expect(getRedisSidebarDbKeyCount(storeState.connections[0], 11)).toBe(5433);

        // 3. Switch to exact search 'crypt' (hasMore = true), then import:
        //    - When imported === 0 (all skipped), do not trigger a redundant RedisScanKeys.
        //    - When imported > 0 on partial exact view, merge only matching exact-namespace keys without bouncing back.
        const searchModeGroup = renderer!.root.findAll(
            (node) => node.props.buttonStyle === 'solid' && typeof node.props.onChange === 'function',
        )[0];
        await act(async () => {
            searchModeGroup.props.onChange({ target: { value: 'exact' } });
        });
        await flushEffects();
        const searchInput = renderer!.root.findAllByType('input').find((node) => typeof node.props.onSearch === 'function');
        await act(async () => {
            searchInput!.props.onSearch('crypt');
        });
        await flushEffects();
        const scansAfterExactSearch = redisBackend.RedisScanKeys.mock.calls.length;

        redisBackend.RedisPreviewImportKeys.mockResolvedValueOnce({
            success: true,
            data: {
                file: '/tmp/exact.json',
                database: 11,
                total: 2,
                keys: [
                    { key: 'crypt:imported', type: 'string', ttl: -1 },
                    { key: 'other:ignored', type: 'string', ttl: -1 },
                ],
            },
        });
        redisBackend.RedisImportKeys.mockResolvedValueOnce({
            success: true,
            data: { imported: 0, skipped: 2, total: 2 },
        });
        const importBtn = renderer!.root.findAllByType('button').find((b) => collectText(b.props.children) === 'Import')!;
        await act(async () => {
            importBtn.props.onClick?.();
        });
        const chooseFileBtn = renderer!.root.findAllByType('button').find((b) => collectText(b.props.children) === 'Select import file')!;
        await act(async () => {
            await chooseFileBtn.props.onClick?.();
        });
        await flushEffects();
        await act(async () => {
            await renderer!.root.findByProps({ 'data-modal-ok': 'Import Redis Keys' }).props.onClick?.();
        });
        await flushEffects();
        expect(redisBackend.RedisScanKeys).toHaveBeenCalledTimes(scansAfterExactSearch);

        redisBackend.RedisPreviewImportKeys.mockResolvedValueOnce({
            success: true,
            data: {
                file: '/tmp/exact2.json',
                database: 11,
                total: 2,
                keys: [
                    { key: 'crypt:imported', type: 'string', ttl: -1 },
                    { key: 'other:ignored', type: 'string', ttl: -1 },
                ],
            },
        });
        redisBackend.RedisImportKeys.mockResolvedValueOnce({
            success: true,
            data: { imported: 2, skipped: 0, total: 2 },
        });
        await act(async () => {
            importBtn.props.onClick?.();
        });
        const chooseFileBtn2 = renderer!.root.findAllByType('button').find((b) => collectText(b.props.children) === 'Select import file')!;
        await act(async () => {
            await chooseFileBtn2.props.onClick?.();
        });
        await flushEffects();
        await act(async () => {
            await renderer!.root.findByProps({ 'data-modal-ok': 'Import Redis Keys' }).props.onClick?.();
        });
        await flushEffects();
        expect(redisBackend.RedisScanKeys).toHaveBeenCalledTimes(scansAfterExactSearch);
        const exactKeys = collectLeafNodes(antdState.treeProps?.treeData).map((n) => n.rawKey);
        expect(exactKeys).toContain('crypt:1');
        expect(exactKeys).toContain('crypt:imported');
        expect(exactKeys).not.toContain('other:ignored');

        renderer!.unmount();
    });

    it('detects truncated button label spans in isElementTextOverflowing for narrow sidebars', () => {
        const labelSpan = {
            tagName: 'SPAN',
            classList: { contains: () => false },
            scrollWidth: 120,
            clientWidth: 80,
            scrollHeight: 20,
            clientHeight: 20,
        };
        const buttonEl = {
            tagName: 'BUTTON',
            scrollWidth: 88,
            clientWidth: 88,
            scrollHeight: 26,
            clientHeight: 26,
            children: [labelSpan],
            querySelectorAll: () => [],
        } as unknown as HTMLElement;
        expect(isElementTextOverflowing(buttonEl)).toBe(true);

        labelSpan.scrollWidth = 70;
        expect(isElementTextOverflowing(buttonEl)).toBe(false);
    });
});
