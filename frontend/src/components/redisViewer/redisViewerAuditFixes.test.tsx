import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FormInstance } from 'antd';
import RedisViewer from '../RedisViewer';
import { RedisValueInspectorPane } from './RedisValueInspectorPane';
import { RedisKeyModals, type RedisKeyModalsProps } from './RedisKeyModals';
import { RedisHashFieldColumnHeader } from './redisHashValueView';
import { REDIS_LOAD_ALL_MAX_KEY_COUNT } from './redisViewerHelpers';
import { clearRedisSidebarOverviewCache } from '../sidebar/redisSidebarOverviewCache';

interface MockTreeNode {
    key?: string;
    nodeType?: string;
    rawKey?: string;
    children?: MockTreeNode[];
}

interface MockTreeProps {
    treeData?: MockTreeNode[];
    onSelect?: (keys: string[]) => void;
}

interface MockEditorProps {
    value?: string;
    defaultValue?: string;
    language?: string;
    onMount?: (editor: {
        getValue: () => string;
        setValue: (next: string) => void;
        layout: () => void;
        trigger: () => void;
        focus: () => void;
        onDidDispose: (cb: () => void) => { dispose: () => void };
    }) => void;
    onChange?: (next: string | undefined) => void;
}

interface MockModalRecord {
    open?: boolean;
    destroyOnHidden?: boolean;
    title?: React.ReactNode;
    onOk?: () => void;
    onCancel?: () => void;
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
    RedisSetString: vi.fn(),
}));

const antdState = vi.hoisted(() => ({
    treeProps: null as MockTreeProps | null,
    editorProps: [] as MockEditorProps[],
    modalProps: [] as MockModalRecord[],
    message: {
        error: vi.fn(),
        success: vi.fn(),
        warning: vi.fn(),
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
    const MockEditor = (props: MockEditorProps) => {
        const mountedRef = React.useRef(false);
        const onMountRef = React.useRef(props.onMount);
        onMountRef.current = props.onMount;
        const initialValueRef = React.useRef(props.defaultValue ?? props.value ?? '');

        React.useEffect(() => {
            if (mountedRef.current) return;
            mountedRef.current = true;
            const disposeHandlers: Array<() => void> = [];
            let currentValue = String(initialValueRef.current);
            const editorInstance = {
                getValue: () => currentValue,
                setValue: (next: string) => {
                    currentValue = next;
                },
                layout: vi.fn(),
                trigger: vi.fn(),
                focus: vi.fn(),
                onDidDispose: (cb: () => void) => {
                    disposeHandlers.push(cb);
                    return { dispose: vi.fn() };
                },
            };
            onMountRef.current?.(editorInstance);
            return () => {
                disposeHandlers.forEach((cb) => cb());
            };
        }, []);

        antdState.editorProps.push(props);
        return React.createElement('div', {
            'data-monaco-editor': true,
            'data-value': props.value ?? props.defaultValue ?? '',
            'data-language': props.language,
        });
    };
    return { default: MockEditor };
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
            useForm: () => [{
                validateFields: vi.fn(),
                resetFields: vi.fn(),
                setFieldsValue: vi.fn(),
            }],
        },
    );

    const Modal = Object.assign(
        ({
            children,
            open,
            destroyOnHidden,
            onOk,
            onCancel,
            title,
            ...props
        }: MockElementProps & MockModalRecord) => {
            antdState.modalProps.push({ open, destroyOnHidden, title, onOk, onCancel });
            if (!open && destroyOnHidden) {
                return null;
            }
            return React.createElement(
                'div',
                { ...props, 'data-modal-open': String(Boolean(open)), 'data-modal-title': title },
                children,
                onOk ? React.createElement('button', { 'data-modal-ok': title, onClick: onOk }, 'OK') : null,
                onCancel ? React.createElement('button', { 'data-modal-cancel': title, onClick: onCancel }, 'Cancel') : null,
            );
        },
        { confirm: vi.fn() },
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
        Popconfirm: passthrough('span'),
        Progress: passthrough('span'),
        Tooltip: ({ children }: { children?: React.ReactNode }) => React.createElement(React.Fragment, null, children),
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

const createDeferred = <T,>() => {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((res) => {
        resolve = res;
    });
    return { promise, resolve };
};

const flushEffects = async () => {
    await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
    });
};

const findLeafNodeByRawKey = (nodes: MockTreeNode[] | undefined, rawKey: string): MockTreeNode | null => {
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

describe('Redis Viewer audit regression fixes', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        clearRedisSidebarOverviewCache();
        antdState.treeProps = null;
        antdState.editorProps = [];
        antdState.modalProps = [];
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
            data: [{ index: 0, keys: 2 }],
        });
        redisBackend.RedisScanKeys.mockResolvedValue({
            success: true,
            data: {
                cursor: '0',
                keys: [
                    { key: 'key:slow', type: 'string', ttl: -1 },
                    { key: 'key:fast', type: 'string', ttl: -1 },
                ],
            },
        });
        redisBackend.RedisGetValue.mockResolvedValue({
            success: true,
            data: { key: 'key:fast', type: 'string', ttl: -1, length: 4, value: 'fast' },
        });
        redisBackend.RedisSetString.mockResolvedValue({ success: true });

        vi.stubGlobal('window', {
            go: { app: { App: redisBackend } },
            addEventListener: vi.fn(),
            removeEventListener: vi.fn(),
            innerWidth: 1440,
            innerHeight: 900,
        });
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('preserves 64-bit integer literals when clicking Format JSON in RedisValueInspectorPane', async () => {
        const rawJson = '{"snowflakeId":1494694751571226624,"uint64Max":18446744073709551615,"nextSafe":9007199254740993}';
        const onSave = vi.fn().mockResolvedValue(undefined);
        let renderer: ReactTestRenderer;

        await act(async () => {
            renderer = create(
                <RedisValueInspectorPane
                    entry={{
                        id: 'k1',
                        label: 'k1',
                        labelKind: 'item',
                        rawValue: rawJson,
                        displayValue: rawJson,
                        isJson: true,
                        isBinary: false,
                        encoding: 'UTF-8',
                        editable: true,
                        onSave,
                    }}
                    viewMode="auto"
                    onViewModeChange={vi.fn()}
                    darkMode={false}
                    tr={(key) => key}
                />,
            );
        });

        const formatBtn = renderer!.root.findByProps({ 'aria-label': 'redis_viewer.action.format_json' });
        await act(async () => {
            formatBtn.props.onClick();
        });

        const latestEditor = antdState.editorProps[antdState.editorProps.length - 1];
        expect(latestEditor.value).toContain('"snowflakeId": 1494694751571226624');
        expect(latestEditor.value).toContain('"uint64Max": 18446744073709551615');
        expect(latestEditor.value).toContain('"nextSafe": 9007199254740993');
        expect(latestEditor.value).not.toContain('1494694751571226600');

        // Invalid JSON warns without clobbering the editor draft.
        await act(async () => {
            latestEditor.onChange?.('{invalid');
        });
        await act(async () => {
            renderer!.root.findByProps({ 'aria-label': 'redis_viewer.action.format_json' }).props.onClick();
        });
        expect(antdState.message.warning).toHaveBeenCalledWith('redis_viewer.message.fields_json_invalid');

        renderer!.unmount();
    });

    it('destroys RedisKeyModals string editor on hide so Cmd+F works on 2nd open and drafts stay local', async () => {
        const keydownListeners: Array<(event: KeyboardEvent) => void> = [];
        vi.stubGlobal('window', {
            addEventListener: vi.fn((type: string, cb: (event: KeyboardEvent) => void) => {
                if (type === 'keydown') keydownListeners.push(cb);
            }),
            removeEventListener: vi.fn((type: string, cb: (event: KeyboardEvent) => void) => {
                if (type === 'keydown') {
                    const idx = keydownListeners.indexOf(cb);
                    if (idx >= 0) keydownListeners.splice(idx, 1);
                }
            }),
            requestAnimationFrame: vi.fn(),
        });

        const handleSaveString = vi.fn().mockResolvedValue(undefined);
        const setEditModalOpen = vi.fn();
        const setEditModalInitial = vi.fn();
        const dummyForm = {
            validateFields: vi.fn(),
            resetFields: vi.fn(),
            setFieldsValue: vi.fn(),
        } as unknown as FormInstance;
        const baseProps: Omit<RedisKeyModalsProps, 'editModalOpen' | 'editModalInitial'> = {
            tr: (key: string) => key,
            darkMode: false,
            workbenchTheme: { textPrimary: '#111' } as RedisKeyModalsProps['workbenchTheme'],
            redisModalContentStyle: { background: '', border: '', boxShadow: '' },
            setEditModalOpen,
            setEditModalInitial,
            handleSaveString,
            newKeyModalOpen: false,
            setNewKeyModalOpen: vi.fn(),
            newKeyForm: dummyForm,
            handleCreateKey: vi.fn(),
            renameKeyModalOpen: false,
            setRenameKeyModalOpen: vi.fn(),
            renameKeyForm: dummyForm,
            renameTargetKey: null,
            setRenameTargetKey: vi.fn(),
            handleRenameKey: vi.fn(),
            ttlModalOpen: false,
            setTtlModalOpen: vi.fn(),
            ttlForm: dummyForm,
            handleSetTTL: vi.fn(),
        };

        let renderer: ReactTestRenderer;
        await act(async () => {
            renderer = create(
                <RedisKeyModals
                    {...baseProps}
                    editModalOpen
                    editModalInitial={{ value: '{"a":1}', isJson: true }}
                />,
            );
        });
        expect(renderer!.root.findAllByProps({ 'data-monaco-editor': true })).toHaveLength(1);
        expect(antdState.editorProps[antdState.editorProps.length - 1].language).toBe('json');

        // Close modal: destroyOnHidden unmounts Monaco editor.
        await act(async () => {
            renderer!.update(
                <RedisKeyModals
                    {...baseProps}
                    editModalOpen={false}
                    editModalInitial={null}
                />,
            );
        });
        expect(renderer!.root.findAllByProps({ 'data-monaco-editor': true })).toHaveLength(0);

        // Reopen 2nd time: fresh Monaco mounts, Cmd+F triggers actions.find, and local edit saves on OK.
        await act(async () => {
            renderer!.update(
                <RedisKeyModals
                    {...baseProps}
                    editModalOpen
                    editModalInitial={{ value: 'plain-v2', isJson: false }}
                />,
            );
        });
        expect(renderer!.root.findAllByProps({ 'data-monaco-editor': true })).toHaveLength(1);
        const latestEditor = antdState.editorProps[antdState.editorProps.length - 1];
        expect(latestEditor.language).toBe('plaintext');

        const preventDefault = vi.fn();
        const stopPropagation = vi.fn();
        await act(async () => {
            keydownListeners[keydownListeners.length - 1]?.({
                key: 'f',
                metaKey: true,
                ctrlKey: false,
                altKey: false,
                shiftKey: false,
                preventDefault,
                stopPropagation,
            } as unknown as KeyboardEvent);
        });
        expect(preventDefault).toHaveBeenCalledTimes(1);

        // Typing updates local ref without calling parent state setters, and OK submits the new draft.
        await act(async () => {
            latestEditor.onChange?.('edited-local-draft');
        });
        expect(setEditModalInitial).not.toHaveBeenCalled();

        const okBtn = renderer!.root.findByProps({ 'data-modal-ok': 'redis_viewer.modal.edit_value' });
        await act(async () => {
            await okBtn.props.onClick();
        });
        expect(handleSaveString).toHaveBeenCalledWith('edited-local-draft');

        renderer!.unmount();
    });

    it('guards loadKeyValue against stale out-of-order responses and clears selection on DB switch', async () => {
        const slowDeferred = createDeferred<{
            success: boolean;
            data: { key: string; type: string; ttl: number; length: number; value: string };
        }>();
        redisBackend.RedisGetValue.mockImplementation((_cfg: unknown, key: string) => {
            if (key === 'key:slow') return slowDeferred.promise;
            return Promise.resolve({
                success: true,
                data: { key: 'key:fast', type: 'string', ttl: -1, length: 10, value: 'fast-value' },
            });
        });

        let renderer: ReactTestRenderer;
        await act(async () => {
            renderer = create(<RedisViewer connectionId="redis-1" redisDB={0} />);
        });
        await flushEffects();

        const slowLeaf = findLeafNodeByRawKey(antdState.treeProps?.treeData, 'key:slow');
        const fastLeaf = findLeafNodeByRawKey(antdState.treeProps?.treeData, 'key:fast');
        expect(slowLeaf?.key).toBeTruthy();
        expect(fastLeaf?.key).toBeTruthy();

        // Start slow Key A, then click fast Key B before A resolves.
        await act(async () => {
            antdState.treeProps?.onSelect?.([slowLeaf!.key!]);
        });
        await act(async () => {
            antdState.treeProps?.onSelect?.([fastLeaf!.key!]);
        });
        await flushEffects();

        expect(renderer!.root.findByProps({ 'data-redis-active-key': 'true' }).children).toEqual(['key:fast']);

        // Late resolution of Key A must be ignored.
        await act(async () => {
            slowDeferred.resolve({
                success: true,
                data: { key: 'key:slow', type: 'string', ttl: -1, length: 10, value: 'slow-value' },
            });
            await slowDeferred.promise;
        });
        await flushEffects();
        expect(renderer!.root.findByProps({ 'data-redis-active-key': 'true' }).children).toEqual(['key:fast']);

        // Switching redisDB clears selectedKey / keyValue immediately.
        await act(async () => {
            renderer!.update(<RedisViewer connectionId="redis-1" redisDB={1} />);
        });
        await flushEffects();
        expect(renderer!.root.findAllByProps({ 'data-redis-active-key': 'true' })).toHaveLength(0);

        renderer!.unmount();
    });

    it('cleans up hash column resizer document/window listeners and rAF on unmount mid-drag', async () => {
        const docListeners = new Map<string, Set<EventListener>>();
        const winListeners = new Map<string, Set<EventListener>>();
        const cancelRaf = vi.fn();
        const rafCallbacks: FrameRequestCallback[] = [];

        vi.stubGlobal('document', {
            addEventListener: vi.fn((type: string, cb: EventListener) => {
                if (!docListeners.has(type)) docListeners.set(type, new Set());
                docListeners.get(type)!.add(cb);
            }),
            removeEventListener: vi.fn((type: string, cb: EventListener) => {
                docListeners.get(type)?.delete(cb);
            }),
        });
        vi.stubGlobal('window', {
            addEventListener: vi.fn((type: string, cb: EventListener) => {
                if (!winListeners.has(type)) winListeners.set(type, new Set());
                winListeners.get(type)!.add(cb);
            }),
            removeEventListener: vi.fn((type: string, cb: EventListener) => {
                winListeners.get(type)?.delete(cb);
            }),
            requestAnimationFrame: vi.fn((cb: FrameRequestCallback) => {
                rafCallbacks.push(cb);
                return rafCallbacks.length;
            }),
            cancelAnimationFrame: cancelRaf,
        });

        const onResizeWidth = vi.fn();
        let renderer: ReactTestRenderer;
        await act(async () => {
            renderer = create(
                <RedisHashFieldColumnHeader
                    title="Field"
                    resizeTooltip="Resize"
                    columnWidth={300}
                    onResizeWidth={onResizeWidth}
                />,
            );
        });

        const handle = renderer!.root.findByProps({ className: 'gn-v2-redis-col-resizer' });
        await act(async () => {
            handle.props.onMouseDown({
                clientX: 100,
                preventDefault: vi.fn(),
                stopPropagation: vi.fn(),
            });
        });
        expect(docListeners.get('mousemove')?.size).toBe(1);
        expect(docListeners.get('mouseup')?.size).toBe(1);
        expect(winListeners.get('blur')?.size).toBe(1);

        // Schedule a pending rAF drag update, then unmount before mouseup or rAF flush.
        for (const cb of Array.from(docListeners.get('mousemove') || [])) {
            cb({ clientX: 160, buttons: 1 } as unknown as Event);
        }
        expect(rafCallbacks).toHaveLength(1);

        await act(async () => {
            renderer!.unmount();
        });
        expect(cancelRaf).toHaveBeenCalledWith(1);
        expect(docListeners.get('mousemove')?.size).toBe(0);
        expect(docListeners.get('mouseup')?.size).toBe(0);
        expect(winListeners.get('blur')?.size).toBe(0);
        expect(onResizeWidth).not.toHaveBeenCalled();
    });

    it('caps handleLoadAllKeys at REDIS_LOAD_ALL_MAX_KEY_COUNT and avoids refetching on unrelated connection metadata changes', async () => {
        let scanBatch = 0;
        const makeBatch = (batchIndex: number, count: number) => (
            Array.from({ length: count }, (_, idx) => ({
                key: `k:${batchIndex}:${idx}`,
                type: 'string',
                ttl: -1,
            }))
        );

        redisBackend.RedisScanKeys.mockReset().mockImplementation(async (_cfg: unknown, _pattern: string, cursor: string) => {
            if (cursor === '0' && scanBatch === 0) {
                scanBatch = 1;
                return { success: true, data: { cursor: '1', keys: makeBatch(0, 10) } };
            }
            const nextBatch = Number(cursor) + 1;
            return {
                success: true,
                data: {
                    cursor: String(nextBatch),
                    keys: makeBatch(nextBatch, 25_000),
                },
            };
        });

        let renderer: ReactTestRenderer;
        await act(async () => {
            renderer = create(<RedisViewer connectionId="redis-1" redisDB={0} />);
        });
        await flushEffects();

        expect(redisBackend.RedisScanKeys).toHaveBeenCalledTimes(1);
        expect(redisBackend.RedisGetDatabases).toHaveBeenCalledTimes(1);

        // Changing unrelated connection metadata (display name) must not refetch scan or database overview.
        storeState.connections = [
            {
                ...storeState.connections[0],
                name: 'redis-dev-renamed',
            },
        ];
        await act(async () => {
            renderer!.update(<RedisViewer connectionId="redis-1" redisDB={0} />);
        });
        await flushEffects();
        expect(redisBackend.RedisScanKeys).toHaveBeenCalledTimes(1);
        expect(redisBackend.RedisGetDatabases).toHaveBeenCalledTimes(1);

        // Trigger Load All: should stop cleanly at REDIS_LOAD_ALL_MAX_KEY_COUNT with a warning instead of looping forever.
        const loadAllBtn = renderer!.root.findAllByType('button').find((node) => {
            const text = Array.isArray(node.props.children) ? node.props.children.join('') : String(node.props.children || '');
            return text.includes('Load all');
        });
        expect(loadAllBtn).toBeTruthy();

        await act(async () => {
            await loadAllBtn!.props.onClick?.();
        });
        await flushEffects();

        expect(antdState.message.warning).toHaveBeenCalledWith(
            expect.stringContaining(String(REDIS_LOAD_ALL_MAX_KEY_COUNT)),
        );
        // 1 initial scan + 2 batches of 25,000 = 50,000 cap reached cleanly.
        expect(redisBackend.RedisScanKeys).toHaveBeenCalledTimes(3);

        renderer!.unmount();
    });
});
