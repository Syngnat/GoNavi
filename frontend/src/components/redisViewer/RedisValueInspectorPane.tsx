import React, { useEffect, useState, useCallback, useMemo, useRef, useDeferredValue } from 'react';
import { Button, Popconfirm, Tooltip, message } from 'antd';
import { CopyOutlined, DeleteOutlined, SearchOutlined } from '@ant-design/icons';
import Editor, { type OnMount } from '../MonacoEditor';
import type { I18nParams } from '../../i18n';
import {
    hasOpenEditorFindModal,
    isEditorFindShortcutEvent,
    isNonMonacoInputTarget,
    openMonacoEditorFind,
} from '../../utils/editorFindShortcutGuard';
import {
    countTextLines,
    formatByteSize,
    getUtf8ByteLength,
} from './redisFieldInspectorUtils';
import { formatJsonPreservingNumberLiterals } from '../../utils/redisValueDisplay';
import { FormatJsonIcon, SaveIcon } from './RedisWorkbenchIcons';
import { RedisOverflowTooltip } from './RedisInspectorControls';
import { GonaviSlidingActivePill } from '../../ui-kit/primitives/SlidingActivePill';

export interface RedisInspectedEntry {
    id: string;
    label: string;
    labelKind: 'field' | 'item';
    copyLabel?: string;
    rawValue: string;
    displayValue: string;
    isJson: boolean;
    isBinary: boolean;
    encoding?: string;
    metaBadge?: string;
    editable: boolean;
    onSave?: (nextValue: string) => Promise<void>;
    deleteConfirmTitle?: string;
    onDelete?: () => Promise<void> | void;
    extraAction?: {
        label: string;
        icon: React.ReactNode;
        onClick: () => void;
    };
}

export interface RedisValueInspectorPaneProps {
    entry: RedisInspectedEntry | null;
    viewMode: 'auto' | 'text' | 'utf8' | 'hex';
    onViewModeChange: (nextMode: 'auto' | 'text' | 'utf8' | 'hex') => void;
    darkMode: boolean;
    tr: (key: string, params?: I18nParams) => string;
}

const VIEW_MODE_OPTIONS: Array<{ value: 'auto' | 'text' | 'utf8' | 'hex'; labelKey?: string; staticLabel?: string }> = [
    { value: 'auto', labelKey: 'redis_viewer.view.auto' },
    { value: 'text', labelKey: 'redis_viewer.view.text' },
    { value: 'utf8', staticLabel: 'UTF-8' },
    { value: 'hex', labelKey: 'redis_viewer.view.hex' },
];

export const RedisValueInspectorPane: React.FC<RedisValueInspectorPaneProps> = ({
    entry,
    viewMode,
    onViewModeChange,
    darkMode,
    tr,
}) => {
    const hasEntry = Boolean(entry);
    const entryId = entry?.id ?? '';
    const canEditNow = Boolean(entry?.editable && entry?.onSave && !entry.isBinary && viewMode === 'auto');
    const baselineText = entry ? entry.displayValue : '';

    const [syncedState, setSyncedState] = useState<{ id: string; baseline: string }>({
        id: entryId,
        baseline: baselineText,
    });
    const [draftValue, setDraftValue] = useState(baselineText);
    if (syncedState.id !== entryId || syncedState.baseline !== baselineText) {
        setSyncedState({ id: entryId, baseline: baselineText });
        setDraftValue(baselineText);
    }
    const [saving, setSaving] = useState(false);
    const rootRef = useRef<HTMLDivElement>(null);
    const viewModeRef = useRef<HTMLDivElement>(null);
    const editorRef = useRef<Parameters<OnMount>[0] | null>(null);
    const isBinaryEntry = Boolean(entry?.isBinary);
    const editorOptions = useMemo(() => ({
        readOnly: !canEditNow,
        minimap: { enabled: false },
        lineNumbers: 'on' as const,
        wordWrap: isBinaryEntry ? 'off' as const : 'on' as const,
        scrollBeyondLastLine: false,
        automaticLayout: true,
        folding: true,
        formatOnPaste: true,
    }), [canEditNow, isBinaryEntry]);

    const activeText = entry ? (canEditNow ? draftValue : entry.displayValue) : '';
    const rawText = entry ? (canEditNow ? draftValue : entry.rawValue) : '';
    const statsText = useDeferredValue(activeText);
    const deferredSeparateRawText = useDeferredValue(rawText === activeText ? '' : rawText);
    const rawStatsText = rawText === activeText ? statsText : deferredSeparateRawText;
    const byteCount = useMemo(() => getUtf8ByteLength(rawStatsText), [rawStatsText]);
    const lineCount = useMemo(() => countTextLines(statsText), [statsText]);

    const handleOpenFind = useCallback(() => {
        openMonacoEditorFind(editorRef.current);
    }, []);

    useEffect(() => {
        if (!hasEntry) {
            editorRef.current = null;
            return;
        }
        if (typeof window === 'undefined') return;
        const handleWindowFindShortcut = (event: KeyboardEvent) => {
            if (!isEditorFindShortcutEvent(event)) return;
            if (typeof document !== 'undefined' && hasOpenEditorFindModal(document)) return;
            const rootEl = rootRef.current;
            if (!rootEl) return;
            const valuePane = rootEl.closest?.('.gn-v2-redis-value-pane') ?? rootEl;
            const target = event.target as Node | null;
            const active = typeof document !== 'undefined' ? document.activeElement : null;
            const insidePane = Boolean(
                (target && valuePane.contains(target))
                || (active && valuePane.contains(active)),
            );
            if (!insidePane || isNonMonacoInputTarget(event.target)) return;
            if (openMonacoEditorFind(editorRef.current)) {
                event.preventDefault();
                event.stopPropagation();
            }
        };
        window.addEventListener('keydown', handleWindowFindShortcut);
        return () => {
            window.removeEventListener('keydown', handleWindowFindShortcut);
        };
    }, [hasEntry]);

    const isDirty = canEditNow && draftValue !== baselineText;

    const handleSave = useCallback(async () => {
        if (!entry?.onSave || !canEditNow || !isDirty || saving) return;
        setSaving(true);
        try {
            await entry.onSave(draftValue);
        } finally {
            setSaving(false);
        }
    }, [canEditNow, draftValue, entry, isDirty, saving]);

    const handleFormatJson = useCallback(() => {
        if (!canEditNow) return;
        const formatted = formatJsonPreservingNumberLiterals(draftValue);
        if (formatted === null) {
            message.warning(tr('redis_viewer.message.fields_json_invalid'));
            return;
        }
        setDraftValue(formatted);
    }, [canEditNow, draftValue, tr]);

    const handleKeyDown = useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
        if (isEditorFindShortcutEvent(event.nativeEvent)) {
            if (openMonacoEditorFind(editorRef.current)) {
                event.preventDefault();
                event.stopPropagation();
            }
            return;
        }
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
            if (!canEditNow) return;
            event.preventDefault();
            event.stopPropagation();
            void handleSave();
        }
    }, [canEditNow, handleSave]);

    if (!entry) {
        return (
            <div className="gn-v2-redis-inspector gn-v2-redis-inspector-empty" data-redis-value-inspector="empty">
                <span>{tr('redis_viewer.inspector.empty')}</span>
            </div>
        );
    }

    const editorLanguage = entry.isJson && viewMode === 'auto' ? 'json' : 'plaintext';

    return (
        <div
            ref={rootRef}
            className="gn-v2-redis-inspector"
            data-redis-value-inspector="active"
            data-redis-inspected-id={entry.id}
            data-gonavi-editor-find-scope="true"
            onKeyDown={handleKeyDown}
        >
            <div className="gn-v2-redis-inspector-header">
                <div className="gn-v2-redis-inspector-identity">
                    <span className="gn-v2-redis-inspector-label">
                        {entry.labelKind === 'field'
                            ? tr('redis_viewer.inspector.field_label')
                            : tr('redis_viewer.inspector.item_label')}
                    </span>
                    <RedisOverflowTooltip text={entry.label} monospace>
                        <span
                            className="gn-v2-redis-inspector-name"
                            data-redis-inspected-label="true"
                            data-redis-overflow-text="true"
                        >
                            {entry.label}
                        </span>
                    </RedisOverflowTooltip>
                    <Tooltip title={tr('redis_viewer.action.copy_field_name')}>
                        <Button
                            type="text"
                            size="small"
                            aria-label={tr('redis_viewer.action.copy_field_name')}
                            icon={<CopyOutlined />}
                            onClick={() => {
                                navigator.clipboard.writeText(entry.copyLabel ?? entry.label).then(() => {
                                    message.success(tr('redis_viewer.message.copied'));
                                }).catch(() => {
                                    message.error(tr('redis_viewer.message.copy_failed'));
                                });
                            }}
                        />
                    </Tooltip>
                    {entry.metaBadge && (
                        <span className="gn-v2-redis-meta-chip">{entry.metaBadge}</span>
                    )}
                    <span className="gn-v2-redis-meta-chip">{formatByteSize(byteCount)}</span>
                </div>

                <div className="gn-v2-redis-inspector-controls">
                    <div ref={viewModeRef} className="gn-v2-redis-segmented" role="group" aria-label={tr('redis_viewer.view.title')}>
                        <GonaviSlidingActivePill
                            containerRef={viewModeRef}
                            activeSelector=".gn-v2-redis-segmented-btn.is-active"
                            deps={[viewMode]}
                            className="gn-redis-seg-active-pill"
                        />
                        {VIEW_MODE_OPTIONS.map((option) => {
                            const label = option.labelKey ? tr(option.labelKey) : option.staticLabel;
                            return (
                                <button
                                    key={option.value}
                                    type="button"
                                    className={`gn-v2-redis-segmented-btn${viewMode === option.value ? ' is-active' : ''}`}
                                    aria-pressed={viewMode === option.value}
                                    onClick={() => onViewModeChange(option.value)}
                                >
                                    {label}
                                </button>
                            );
                        })}
                    </div>

                    <Tooltip title={tr('query_editor.action.find_in_editor')}>
                        <Button
                            type="text"
                            size="small"
                            data-redis-inspector-find="true"
                            aria-label={tr('query_editor.action.find_in_editor')}
                            icon={<SearchOutlined />}
                            onClick={handleOpenFind}
                        />
                    </Tooltip>

                    {canEditNow && entry.isJson && (
                        <Tooltip title={tr('redis_viewer.action.format_json')}>
                            <Button
                                type="text"
                                size="small"
                                aria-label={tr('redis_viewer.action.format_json')}
                                icon={<FormatJsonIcon />}
                                onClick={handleFormatJson}
                            />
                        </Tooltip>
                    )}

                    <Tooltip title={tr('redis_viewer.tooltip.copy_value')}>
                        <Button
                            type="text"
                            size="small"
                            aria-label={tr('redis_viewer.tooltip.copy_value')}
                            icon={<CopyOutlined />}
                            onClick={() => {
                                navigator.clipboard.writeText(activeText).then(() => {
                                    message.success(tr('redis_viewer.message.copied'));
                                }).catch(() => {
                                    message.error(tr('redis_viewer.message.copy_failed'));
                                });
                            }}
                        />
                    </Tooltip>

                    {entry.extraAction && (
                        <Tooltip title={entry.extraAction.label}>
                            <Button
                                type="text"
                                size="small"
                                aria-label={entry.extraAction.label}
                                icon={entry.extraAction.icon}
                                onClick={entry.extraAction.onClick}
                            />
                        </Tooltip>
                    )}

                    {entry.onDelete && (
                        <Popconfirm
                            title={entry.deleteConfirmTitle || tr('common.delete')}
                            onConfirm={() => entry.onDelete?.()}
                        >
                            <Button
                                type="text"
                                size="small"
                                danger
                                title={tr('common.delete')}
                                data-redis-inspector-delete="true"
                                aria-label={tr('common.delete')}
                                icon={<DeleteOutlined />}
                            />
                        </Popconfirm>
                    )}

                    {entry.editable && entry.onSave && (
                        <Button
                            type="primary"
                            size="small"
                            className="gn-v2-redis-inspector-save-btn"
                            data-redis-inspector-save="true"
                            icon={<SaveIcon />}
                            loading={saving}
                            disabled={!canEditNow || !isDirty}
                            onClick={() => void handleSave()}
                        >
                            {tr('redis_viewer.action.save_changes')}
                        </Button>
                    )}
                </div>
            </div>

            <div className="gn-v2-redis-inspector-editor">
                <Editor
                    height="100%"
                    gonaviTypography="data"
                    language={editorLanguage}
                    theme={darkMode ? 'transparent-dark' : 'transparent-light'}
                    value={activeText}
                    onMount={(editor) => {
                        editorRef.current = editor;
                        editor.onDidDispose?.(() => {
                            if (editorRef.current === editor) {
                                editorRef.current = null;
                            }
                        });
                    }}
                    onChange={(next) => {
                        if (canEditNow) {
                            setDraftValue(next ?? '');
                        }
                    }}
                    options={editorOptions}
                />
            </div>

            <div className="gn-v2-redis-inspector-footer">
                <div className="gn-v2-redis-inspector-stats">
                    <span>{entry.encoding || 'UTF-8'}</span>
                    {entry.isJson && viewMode === 'auto' && <span>JSON</span>}
                    <span>{formatByteSize(byteCount)}</span>
                    <span>{tr('redis_viewer.inspector.lines', { count: lineCount })}</span>
                </div>
                <div className="gn-v2-redis-inspector-status">
                    {isDirty ? (
                        <span className="gn-v2-redis-dirty-dot">{tr('redis_viewer.inspector.unsaved')}</span>
                    ) : !entry.editable ? (
                        <span>{tr('redis_viewer.inspector.readonly_hint')}</span>
                    ) : entry.isBinary ? (
                        <span>{tr('redis_viewer.hint.binary_readonly')}</span>
                    ) : viewMode !== 'auto' ? (
                        <span>{tr('redis_viewer.hint.switch_auto_to_edit')}</span>
                    ) : (
                        <span>⌘S / Ctrl+S</span>
                    )}
                </div>
            </div>
        </div>
    );
};
