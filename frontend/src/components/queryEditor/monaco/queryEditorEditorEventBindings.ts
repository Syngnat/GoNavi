import { message } from 'antd';
import { buildQueryEditorMonacoActionLabel } from '../queryEditorRunHelpers';
import { t as translate } from '../../../i18n';
import {
    normalizeEditorPosition, normalizeMetadataDialect, QUERY_EDITOR_LIVE_DECORATION_MAX_TEXT_LENGTH,
    QUERY_EDITOR_OBJECT_DECORATION_MAX_TEXT_LENGTH, getQueryEditorModelValueLength,
    clearQueryEditorLinkDecorations,
} from '../QueryEditorHelpers';
import { bindQueryEditorSelectionPublisher } from '../queryEditorAiSelection';
import {
    resolveQueryEditorInlineCompletionIntentDetails, type QueryEditorAiEditorSnapshot,
} from '../QueryEditorAiAssist';
import { buildQueryEditorMetadataIdentityKey } from '../queryEditorCompletionTables';
import { collectQueryEditorReferencedDatabaseNamesForModel } from '../queryEditorReferencedDatabasesCache';
import { setQueryEditorMouseCursor } from './queryEditorMouseCursor';
import {
    isQueryEditorTabActive,
    subscribeQueryEditorTabActivation,
} from '../hooks/useActivationGatedEffect';
import type { OnMount } from '../../MonacoEditor';
import type { TabData } from '../../../types';
import type { createQueryEditorAiInlineGhostState } from './queryEditorAiInlineGhostState';
import type { QueryEditorMonacoLanguage } from '../queryEditorEditorState';
import type { SavedConnection } from '../../../typeDefs/connectionTypes';
import type { createQueryEditorImeAndDropHandlers } from './queryEditorImeAndDropHandlers';
import type { createQueryEditorAiInlineGhostActions } from './queryEditorAiInlineGhostActions';
import type { createQueryEditorNavigationHover } from './queryEditorNavigationHover';
import { bindQueryEditorLastLineMouseEvents } from './queryEditorLastLineMouseBindings';
import { bindQueryEditorBracketMouseEvents } from './queryEditorBracketMouseBindings';
import { bindQueryEditorBracketHighlight } from './queryEditorBracketHighlight';

// 超大文档的引用库扫描延后到安静期，避免每次停顿都付一次全文成本。
const QUERY_EDITOR_LARGE_DOC_METADATA_SETTLE_DELAY_MS = 1_550;

export interface BindQueryEditorEditorEventsInput {
    monaco: Parameters<OnMount>[1];
    darkMode: boolean;
    objectHoverActionRef: React.MutableRefObject<any>;
    editor: Parameters<OnMount>[0];
    lastHoverTargetPositionRef: React.MutableRefObject<{ lineNumber: number; column: number; } | null>;
    showObjectInfoAtPosition: (position?: { lineNumber: number; column: number; } | null) => boolean;
    lastEditorCursorPositionRef: React.MutableRefObject<any>;
    aiInlineGhostRef: React.MutableRefObject<{ insertText: string; editText: string; replacePrefixLength: number; modelUri: string; position: { lineNumber: number; column: number; }; snapshot: QueryEditorAiEditorSnapshot; } | null>;
    clearAiInlineGhost: ReturnType<typeof createQueryEditorAiInlineGhostState>['clearAiInlineGhost'];
    tab: TabData;
    currentConnectionIdRef: React.MutableRefObject<string>;
    currentDbRef: React.MutableRefObject<string>;
    queryEditorMonacoLanguage: QueryEditorMonacoLanguage;
    triggerSqlAiCompletionFallbackApplyingRef: React.MutableRefObject<boolean>;
    triggerSqlAiCompletionFallbackRef: React.MutableRefObject<{ observedAt: number; } | null>;
    triggerSqlAiCompletionAltGestureAtRef: React.MutableRefObject<number>;
    buildInlineGhostEditorSnapshotFromInsertedTextRemoval: ReturnType<typeof createQueryEditorAiInlineGhostState>['buildInlineGhostEditorSnapshotFromInsertedTextRemoval'];
    connectionsRef: React.MutableRefObject<SavedConnection[]>;
    syncQueryDraft: (nextQuery: string) => void;
    getEditorText: ReturnType<typeof createQueryEditorAiInlineGhostState>['getEditorText'];
    triggerAiInlineCompletionRef: React.MutableRefObject<(() => void) | null>;
    objectDecorationsDirtyRef: React.MutableRefObject<boolean>;
    cancelPendingObjectDecorationRefresh: () => void;
    cancelPendingSqlReferencedMetadataRefresh: () => void;
    imeCompositionFallbackTimerRef: React.MutableRefObject<ReturnType<typeof setTimeout> | null>;
    clearImeCompositionFallbackTimer: ReturnType<typeof createQueryEditorImeAndDropHandlers>['clearImeCompositionFallbackTimer'];
    refreshObjectDecorations: (maxTextLength?: number) => void;
    sqlReferencedMetadataTimerRef: React.MutableRefObject<number | null>;
    editorRef: React.MutableRefObject<any>;
    visibleDbsRef: React.MutableRefObject<string[]>;
    lastSqlReferencedMetadataKeyRef: React.MutableRefObject<string>;
    metadataRetryPendingRef: React.MutableRefObject<boolean>;
    setQueryEditorMetadataReloadTick: React.Dispatch<React.SetStateAction<number>>;
    scheduleObjectDecorationRefresh: (editor: any, maxTextLength?: number) => void;
    setSqlReferencedMetadataKey: React.Dispatch<React.SetStateAction<string>>;
    aiInlineGhostAcceptingRef: React.MutableRefObject<boolean>;
    didModelContentAcceptCurrentAiInlineGhost: ReturnType<typeof createQueryEditorAiInlineGhostState>['didModelContentAcceptCurrentAiInlineGhost'];
    requestAiInlineGhost: ReturnType<typeof createQueryEditorAiInlineGhostActions>['requestAiInlineGhost'];
    scheduleAiInlineGhost: ReturnType<typeof createQueryEditorAiInlineGhostActions>['scheduleAiInlineGhost'];
    repositionAiInlineGhost: ReturnType<typeof createQueryEditorAiInlineGhostActions>['repositionAiInlineGhost'];
    syncModifierState: ReturnType<typeof createQueryEditorNavigationHover>['syncModifierState'];
    applyNavigationHoverState: ReturnType<typeof createQueryEditorNavigationHover>['applyNavigationHoverState'];
    linkDecorationIdsRef: React.MutableRefObject<string[]>;
    handleWindowBlur: ReturnType<typeof createQueryEditorNavigationHover>['handleWindowBlur'];
    handleSqlFieldDragEnd: ReturnType<typeof createQueryEditorImeAndDropHandlers>['handleSqlFieldDragEnd'];
    editorDomNode: ReturnType<typeof createQueryEditorImeAndDropHandlers>['editorDomNode'];
    handleImeBeforeInput: ReturnType<typeof createQueryEditorImeAndDropHandlers>['handleImeBeforeInput'];
    handleImeCompositionStart: ReturnType<typeof createQueryEditorImeAndDropHandlers>['handleImeCompositionStart'];
    handleImeCompositionEnd: ReturnType<typeof createQueryEditorImeAndDropHandlers>['handleImeCompositionEnd'];
    handleEditorDragOver: ReturnType<typeof createQueryEditorImeAndDropHandlers>['handleEditorDragOver'];
    handleEditorDragLeave: ReturnType<typeof createQueryEditorImeAndDropHandlers>['handleEditorDragLeave'];
    handleEditorDrop: ReturnType<typeof createQueryEditorImeAndDropHandlers>['handleEditorDrop'];
}

export const bindQueryEditorEditorEvents = ({
    monaco, darkMode, objectHoverActionRef, editor, lastHoverTargetPositionRef,
    showObjectInfoAtPosition, lastEditorCursorPositionRef, aiInlineGhostRef, clearAiInlineGhost,
    tab, currentConnectionIdRef, currentDbRef, queryEditorMonacoLanguage,
    triggerSqlAiCompletionFallbackApplyingRef, triggerSqlAiCompletionFallbackRef,
    triggerSqlAiCompletionAltGestureAtRef, buildInlineGhostEditorSnapshotFromInsertedTextRemoval,
    connectionsRef, syncQueryDraft, getEditorText, triggerAiInlineCompletionRef,
    objectDecorationsDirtyRef, cancelPendingObjectDecorationRefresh,
    cancelPendingSqlReferencedMetadataRefresh, imeCompositionFallbackTimerRef,
    clearImeCompositionFallbackTimer, refreshObjectDecorations, sqlReferencedMetadataTimerRef,
    editorRef, visibleDbsRef, lastSqlReferencedMetadataKeyRef, metadataRetryPendingRef,
    setQueryEditorMetadataReloadTick, scheduleObjectDecorationRefresh, setSqlReferencedMetadataKey,
    aiInlineGhostAcceptingRef, didModelContentAcceptCurrentAiInlineGhost, requestAiInlineGhost,
    scheduleAiInlineGhost, repositionAiInlineGhost, syncModifierState, applyNavigationHoverState,
    linkDecorationIdsRef, handleWindowBlur, handleSqlFieldDragEnd, editorDomNode,
    handleImeBeforeInput, handleImeCompositionStart, handleImeCompositionEnd, handleEditorDragOver,
    handleEditorDragLeave, handleEditorDrop,
}: BindQueryEditorEditorEventsInput) => {
    // 应用透明主题（主题由 MonacoEditor 包装组件按需注册）
    monaco.editor.setTheme(darkMode ? 'transparent-dark' : 'transparent-light');

    objectHoverActionRef.current?.dispose?.();
    const showObjectInfoKeybinding = monaco.KeyMod?.CtrlCmd && monaco.KeyCode?.KeyQ
        ? [monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyQ]
        : undefined;
    objectHoverActionRef.current = editor.addAction({
        id: 'gonavi.queryEditor.showObjectInfo',
        label: buildQueryEditorMonacoActionLabel('query_editor.action.show_object_info'),
        keybindings: showObjectInfoKeybinding,
        run: () => {
            const preferredPosition = lastHoverTargetPositionRef.current || editor.getPosition?.();
            const shown = showObjectInfoAtPosition(preferredPosition);
            if (!shown) {
                void message.info({
                    key: 'gonavi-query-editor-object-info-miss',
                    content: translate('query_editor.message.object_info_target_not_found'),
                });
            }
        },
    });

    const editorDisposables: Array<{ dispose?: () => void } | null | undefined> = [];

    editorDisposables.push(editor.onDidChangeCursorPosition?.((event: any) => {
        const position = normalizeEditorPosition(event?.position);
        if (position) {
            lastEditorCursorPositionRef.current = position;
        }
        const ghost = aiInlineGhostRef.current;
        if (
            ghost
            && (!position
                || ghost.position.lineNumber !== position.lineNumber
                || ghost.position.column !== position.column)
        ) {
            clearAiInlineGhost();
        }
    }));

    const disposeSelectionPublisher = bindQueryEditorSelectionPublisher(editor, () => ({
        tabId: tab.id,
        tabTitle: tab.title,
        connectionId: currentConnectionIdRef.current || tab.connectionId,
        dbName: currentDbRef.current || tab.dbName,
        language: queryEditorMonacoLanguage,
    }));

    const recoverTriggerSqlAiCompletionFallback = (event: any): boolean => {
        if (triggerSqlAiCompletionFallbackApplyingRef.current) {
            return true;
        }

        const pending = triggerSqlAiCompletionFallbackRef.current;
        const altGestureAge = Date.now() - Number(triggerSqlAiCompletionAltGestureAtRef.current || 0);
        const hasRecentAltGesture = altGestureAge >= 0 && altGestureAge <= 1200;
        const changes = Array.isArray(event?.changes) ? event.changes : [];
        const backslashChange = changes.find((change: any) => String(change?.text ?? '') === '\\');
        if (!backslashChange) {
            if (pending && (Date.now() - pending.observedAt) > 1200) {
                triggerSqlAiCompletionFallbackRef.current = null;
            }
            return false;
        }

        const model = editor.getModel?.();
        if (!model || typeof model.getOffsetAt !== 'function') {
            return false;
        }

        let markerOffset = Number.NaN;
        let startPosition = normalizeEditorPosition(backslashChange?.range
            ? {
                lineNumber: Number(backslashChange.range.startLineNumber || 1),
                column: Number(backslashChange.range.startColumn || 1),
            }
            : null);
        let endPosition = normalizeEditorPosition(backslashChange?.range
            ? {
                lineNumber: Number(backslashChange.range.endLineNumber || 1),
                column: Number(backslashChange.range.endColumn || 1),
            }
            : null);

        const rangeOffset = Number(backslashChange?.rangeOffset);
        if (Number.isFinite(rangeOffset)) {
            markerOffset = rangeOffset;
        } else if (startPosition) {
            markerOffset = Number(model.getOffsetAt(startPosition));
        } else {
            const currentPosition = normalizeEditorPosition(editor.getPosition?.());
            const currentOffset = currentPosition ? Number(model.getOffsetAt(currentPosition)) : Number.NaN;
            if (Number.isFinite(currentOffset) && currentOffset > 0) {
                markerOffset = currentOffset - 1;
            }
        }

        if (!Number.isFinite(markerOffset) || markerOffset < 0) {
            return false;
        }
        const currentModelText = typeof model.getValue === 'function' ? String(model.getValue() ?? '') : '';
        if (currentModelText && currentModelText.slice(markerOffset, markerOffset + 1) !== '\\') {
            return false;
        }
        startPosition = normalizeEditorPosition(model?.getPositionAt?.(markerOffset));
        endPosition = normalizeEditorPosition(model?.getPositionAt?.(markerOffset + 1));
        // Alt+\ 回退路径原本无论是否需要都整篇 getValue + 构建整篇移除快照。
        // intent 结果只在「没有 Alt 手势」时才会被读取（无 pending 的分支，
        // 或 pending 已过期、随后被清掉的分支），所以先判断手势再决定是否
        // 扫描——10MB 文档下这原本是每次反斜杠都要付的全文成本。
        const needsIntentProbe = !hasRecentAltGesture
            && (!pending || (Date.now() - pending.observedAt) > 1200);
        const fallbackSnapshot = needsIntentProbe && currentModelText
            ? buildInlineGhostEditorSnapshotFromInsertedTextRemoval(
                currentModelText,
                markerOffset,
                1,
            )
            : null;
        const fallbackDialect = normalizeMetadataDialect(connectionsRef.current.find(
            (item) => item.id === currentConnectionIdRef.current,
        ));
        const fallbackIntent = fallbackSnapshot
            ? resolveQueryEditorInlineCompletionIntentDetails(fallbackSnapshot, fallbackDialect)
            : null;
        const hasStructuredSqlCompletionContext = fallbackIntent?.intent === 'table_name'
            || fallbackIntent?.intent === 'column_name';
        if (!pending && !hasRecentAltGesture && !hasStructuredSqlCompletionContext) {
            return false;
        }
        if (pending && (Date.now() - pending.observedAt) > 1200) {
            triggerSqlAiCompletionFallbackRef.current = null;
            if (!hasRecentAltGesture && !hasStructuredSqlCompletionContext) {
                return false;
            }
        }

        if (!startPosition || !endPosition) {
            return false;
        }

        triggerSqlAiCompletionFallbackRef.current = null;
        triggerSqlAiCompletionFallbackApplyingRef.current = true;
        try {
            editor.executeEdits?.('gonavi-trigger-sql-ai-completion-fallback', [{
                range: new monaco.Range(
                    startPosition.lineNumber,
                    startPosition.column,
                    endPosition.lineNumber,
                    endPosition.column,
                ),
                text: '',
                forceMoveMarkers: true,
            }]);
            editor.setPosition?.(startPosition);
            syncQueryDraft(getEditorText());
        } finally {
            triggerSqlAiCompletionFallbackApplyingRef.current = false;
        }
        triggerAiInlineCompletionRef.current?.();
        return true;
    };

    editorDisposables.push(editor.onDidChangeModelContent?.((event: any) => {
        objectDecorationsDirtyRef.current = true;
        cancelPendingObjectDecorationRefresh();
        cancelPendingSqlReferencedMetadataRefresh();
        if (recoverTriggerSqlAiCompletionFallback(event)) {
            return;
        }
        if (imeCompositionFallbackTimerRef.current !== null) {
            clearImeCompositionFallbackTimer();
            syncQueryDraft(getEditorText());
        }
        const hasSlashCommandMarker = Array.isArray(event?.changes)
            && event.changes.some((change: any) => /__AI_\w+__/.test(String(change?.text || '')));
        if (hasSlashCommandMarker) {
            refreshObjectDecorations(QUERY_EDITOR_LIVE_DECORATION_MAX_TEXT_LENGTH);
        }
        // SQL 文本变更后，按引用库集合防抖触发跨库元数据拉取（db.table / schema.table / db.schema.table）
        const runReferencedMetadataSettle = () => {
            sqlReferencedMetadataTimerRef.current = null;
            if (editorRef.current !== editor) {
                return;
            }
            // 超大文档：这次扫描是全文成本（10MB 约 0.5 秒），而它 450ms 后
            // 就要跑一次。先做不需要读文本的收尾（大文档的装饰本来就只会被
            // 清空），再把扫描推迟到安静期；重试分支必须留在扫描路径上，
            // 否则 lastSqlReferencedMetadataKeyRef 的记账与重试语义会丢。
            const modelForLength = editor.getModel?.();
            const modelLength = getQueryEditorModelValueLength(modelForLength);
            if (
                modelLength !== null
                && modelLength > QUERY_EDITOR_OBJECT_DECORATION_MAX_TEXT_LENGTH
                && !metadataRetryPendingRef.current
            ) {
                scheduleObjectDecorationRefresh(editor);
                sqlReferencedMetadataTimerRef.current = window.setTimeout(
                    runReferencedMetadataSettle,
                    QUERY_EDITOR_LARGE_DOC_METADATA_SETTLE_DELAY_MS,
                );
                return;
            }
            const referencedConnection = connectionsRef.current.find(
                (item) => item.id === String(currentConnectionIdRef.current || '').trim(),
            );
            // 与元数据 effect 共用「按 model 版本号」的结果：同一份文档在两条
            // 路径上各扫一遍，10MB 下等于白付一次约 0.5 秒。
            const referencedDbs = collectQueryEditorReferencedDatabaseNamesForModel(
                editor.getModel?.(),
                currentDbRef.current ?? '',
                visibleDbsRef.current,
                referencedConnection ? normalizeMetadataDialect(referencedConnection) : '',
            );
            const metadataDialect = referencedConnection
                ? normalizeMetadataDialect(referencedConnection)
                : '';
            const nextKey = [
                String(currentConnectionIdRef.current || '').trim(),
                // 与 useQueryEditorMetadataLoading 的 metadataFetchKey 保持同构（含显示范围段），
                // 否则 lastSqlReferencedMetadataKeyRef 存的是含范围段的 key，此处永远判为「引用集合变了」，
                // 会跳过下面 sameReferenceKey 分支的装饰重扫，输入的新表名不再标色。
                JSON.stringify(referencedConnection?.schemaVisibilityByDatabase || {}),
                ...referencedDbs.map((dbName) => (
                    buildQueryEditorMetadataIdentityKey(metadataDialect, dbName)
                )).sort(),
            ].join('\u0000');
            const sameReferenceKey = nextKey === lastSqlReferencedMetadataKeyRef.current;
            if (metadataRetryPendingRef.current) {
                metadataRetryPendingRef.current = false;
                lastSqlReferencedMetadataKeyRef.current = nextKey;
                setQueryEditorMetadataReloadTick((tick) => tick + 1);
                return;
            }
            if (sameReferenceKey) {
                if (!hasSlashCommandMarker) {
                    scheduleObjectDecorationRefresh(editor);
                }
                return;
            }
            lastSqlReferencedMetadataKeyRef.current = nextKey;
            setSqlReferencedMetadataKey(nextKey);
        };
        sqlReferencedMetadataTimerRef.current = window.setTimeout(runReferencedMetadataSettle, 450);
        const acceptedCurrentAiGhost = !aiInlineGhostAcceptingRef.current
            && didModelContentAcceptCurrentAiInlineGhost(event);
        if (acceptedCurrentAiGhost) {
            clearAiInlineGhost(false);
            window.setTimeout(() => {
                if (editorRef.current !== editor) {
                    return;
                }
                requestAiInlineGhost(0);
            }, 0);
            return;
        }
        if (!aiInlineGhostAcceptingRef.current) {
            scheduleAiInlineGhost();
        }
    }));

    // 滚动/布局事件可达每帧多次，rAF 合并避免高频 DOM 重排。
    let repositionAiInlineGhostRafId: number | null = null;
    const scheduleRepositionAiInlineGhost = () => {
        if (!aiInlineGhostRef.current || repositionAiInlineGhostRafId !== null) {
            return;
        }
        repositionAiInlineGhostRafId = window.requestAnimationFrame(() => {
            repositionAiInlineGhostRafId = null;
            if (editorRef.current !== editor) {
                return;
            }
            repositionAiInlineGhost();
        });
    };

    editorDisposables.push(editor.onDidScrollChange?.(() => {
        scheduleRepositionAiInlineGhost();
    }));
    editorDisposables.push(editor.onDidLayoutChange?.(() => {
        scheduleRepositionAiInlineGhost();
    }));

    editorDisposables.push(editor.onMouseMove?.((event: any) => {
        syncModifierState(event?.event || null);
        applyNavigationHoverState(event);
    }));
    editorDisposables.push(editor.onMouseLeave?.(() => {
        lastHoverTargetPositionRef.current = null;
        clearQueryEditorLinkDecorations(editor, linkDecorationIdsRef);
        editor.updateOptions?.({ mouseStyle: 'text' });
        setQueryEditorMouseCursor(editor, '');
    }));

    // 非激活 tab 副作用瘦身：window 级监听随激活挂/拆。
    // 为什么走模块级激活通道而不是新增入参：本文件是纯函数、拿不到 isActive，而调用方
    // useQueryEditorMonacoMount 不在本次改动白名单内，无法为它接线。发布方见
    // useQueryEditorShortcutsAndSnippets（同时持有 isActive 与 tab.id）。
    // 只门控 window 级监听：编辑器 DOM 上的 IME/拖放监听仅在编辑器自身交互时触发，
    // 且反复拆装会打断输入法组合状态，保持常驻。
    let windowListenersAttached = false;
    const attachWindowListeners = () => {
        if (windowListenersAttached) return;
        windowListenersAttached = true;
        window.addEventListener('keydown', syncModifierState);
        window.addEventListener('keyup', syncModifierState);
        window.addEventListener('blur', handleWindowBlur);
        window.addEventListener('dragend', handleSqlFieldDragEnd);
        window.addEventListener('drop', handleSqlFieldDragEnd);
    };
    const detachWindowListeners = (resetModifierState: boolean) => {
        if (!windowListenersAttached) return;
        windowListenersAttached = false;
        window.removeEventListener('keydown', syncModifierState);
        window.removeEventListener('keyup', syncModifierState);
        window.removeEventListener('blur', handleWindowBlur);
        window.removeEventListener('dragend', handleSqlFieldDragEnd);
        window.removeEventListener('drop', handleSqlFieldDragEnd);
        if (!resetModifierState) return;
        // 失活期间按下 Ctrl/Meta 不会再有 keyup 触达，必须主动复位修饰键状态与悬停装饰，
        // 否则切回后会以「修饰键仍按下」的陈旧状态渲染。
        // 销毁路径不调它：那时编辑器/装饰已被别的 dispose 回调清空，重复清理只会碰到已释放的对象。
        handleWindowBlur();
    };
    const syncWindowListenerActivation = () => {
        if (isQueryEditorTabActive(tab.id)) {
            attachWindowListeners();
            return;
        }
        detachWindowListeners(true);
    };
    const unsubscribeActivation = subscribeQueryEditorTabActivation(tab.id, syncWindowListenerActivation);
    // 订阅后立刻对齐一次：bind 发生在挂载时，此前的激活翻转不会再回调到订阅方。
    syncWindowListenerActivation();
    editorDomNode?.addEventListener('beforeinput', handleImeBeforeInput, true);
    editorDomNode?.addEventListener('compositionstart', handleImeCompositionStart, true);
    editorDomNode?.addEventListener('compositionend', handleImeCompositionEnd, true);
    editorDomNode?.addEventListener('dragover', handleEditorDragOver, true);
    editorDomNode?.addEventListener('dragleave', handleEditorDragLeave, true);
    editorDomNode?.addEventListener('drop', handleEditorDrop, true);

    const getBracketDialect = () => normalizeMetadataDialect(connectionsRef.current?.find(
        (item) => item.id === currentConnectionIdRef.current,
    ));
    const disposeLastLineMouseEvents = bindQueryEditorLastLineMouseEvents(editor, monaco, editorDomNode);
    const disposeBracketMouseEvents = bindQueryEditorBracketMouseEvents(
        editor,
        monaco,
        editorDomNode,
        getBracketDialect,
    );
    const disposeBracketHighlight = bindQueryEditorBracketHighlight(
        editor,
        monaco,
        getBracketDialect,
    );
    editor.onDidDispose?.(() => {
        unsubscribeActivation();
        detachWindowListeners(false);
        disposeLastLineMouseEvents();
        disposeBracketMouseEvents();
        disposeBracketHighlight();
        disposeSelectionPublisher();
        if (repositionAiInlineGhostRafId !== null) {
            window.cancelAnimationFrame(repositionAiInlineGhostRafId);
            repositionAiInlineGhostRafId = null;
        }
        objectHoverActionRef.current?.dispose?.();
        objectHoverActionRef.current = null;
        for (const disposable of editorDisposables) {
            disposable?.dispose?.();
        }
        editorDisposables.length = 0;
        editorDomNode?.removeEventListener('beforeinput', handleImeBeforeInput, true);
        editorDomNode?.removeEventListener('compositionstart', handleImeCompositionStart, true);
        editorDomNode?.removeEventListener('compositionend', handleImeCompositionEnd, true);
        editorDomNode?.removeEventListener('dragover', handleEditorDragOver, true);
        editorDomNode?.removeEventListener('dragleave', handleEditorDragLeave, true);
        editorDomNode?.removeEventListener('drop', handleEditorDrop, true);
    });
};
