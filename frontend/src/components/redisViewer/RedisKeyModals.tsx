import React, { useEffect, useMemo, useRef } from 'react';
import { Form, Input, InputNumber } from 'antd';
import Modal from '../common/ResizableDraggableModal';
import Editor, { type OnMount } from '../MonacoEditor';
import {
    isEditorFindShortcutEvent,
    openMonacoEditorFind,
} from '../../utils/editorFindShortcutGuard';
import { noAutoCapInputProps } from '../../utils/inputAutoCap';
import type { RedisViewerStateApi } from './useRedisViewerState';
import type { RedisViewerStylesApi } from './useRedisViewerStyles';
import type { RedisViewerKeyActionsApi } from './useRedisViewerKeyActions';

export interface RedisKeyModalsProps {
    tr: RedisViewerStateApi['tr'];
    darkMode: RedisViewerStateApi['darkMode'];
    workbenchTheme: RedisViewerStateApi['workbenchTheme'];
    redisModalContentStyle: RedisViewerStylesApi['redisModalContentStyle'];
    editModalOpen: RedisViewerStateApi['editModalOpen'];
    setEditModalOpen: RedisViewerStateApi['setEditModalOpen'];
    editModalInitial: RedisViewerStateApi['editModalInitial'];
    setEditModalInitial: RedisViewerStateApi['setEditModalInitial'];
    handleSaveString: RedisViewerKeyActionsApi['handleSaveString'];
    newKeyModalOpen: RedisViewerStateApi['newKeyModalOpen'];
    setNewKeyModalOpen: RedisViewerStateApi['setNewKeyModalOpen'];
    newKeyForm: RedisViewerStateApi['newKeyForm'];
    handleCreateKey: RedisViewerKeyActionsApi['handleCreateKey'];
    renameKeyModalOpen: RedisViewerStateApi['renameKeyModalOpen'];
    setRenameKeyModalOpen: RedisViewerStateApi['setRenameKeyModalOpen'];
    renameKeyForm: RedisViewerStateApi['renameKeyForm'];
    renameTargetKey: RedisViewerStateApi['renameTargetKey'];
    setRenameTargetKey: RedisViewerStateApi['setRenameTargetKey'];
    handleRenameKey: RedisViewerKeyActionsApi['handleRenameKey'];
    ttlModalOpen: RedisViewerStateApi['ttlModalOpen'];
    setTtlModalOpen: RedisViewerStateApi['setTtlModalOpen'];
    ttlForm: RedisViewerStateApi['ttlForm'];
    handleSetTTL: RedisViewerKeyActionsApi['handleSetTTL'];
}

export const RedisKeyModals: React.FC<RedisKeyModalsProps> = ({
    tr,
    darkMode,
    workbenchTheme,
    redisModalContentStyle,
    editModalOpen,
    setEditModalOpen,
    editModalInitial,
    setEditModalInitial,
    handleSaveString,
    newKeyModalOpen,
    setNewKeyModalOpen,
    newKeyForm,
    handleCreateKey,
    renameKeyModalOpen,
    setRenameKeyModalOpen,
    renameKeyForm,
    renameTargetKey,
    setRenameTargetKey,
    handleRenameKey,
    ttlModalOpen,
    setTtlModalOpen,
    ttlForm,
    handleSetTTL,
}) => {
    const editEditorRef = useRef<Parameters<OnMount>[0] | null>(null);
    const editDraftValueRef = useRef<string>('');
    const prevEditOpenRef = useRef(false);
    const initialEditValue = editModalInitial?.value ?? '';
    const editLanguage: 'json' | 'plaintext' = editModalInitial?.isJson ? 'json' : 'plaintext';

    if (editModalOpen && !prevEditOpenRef.current) {
        editDraftValueRef.current = initialEditValue;
    }
    prevEditOpenRef.current = editModalOpen;

    useEffect(() => {
        if (!editModalOpen) {
            editEditorRef.current = null;
            editDraftValueRef.current = '';
        }
    }, [editModalOpen]);

    useEffect(() => {
        if (!editModalOpen || typeof window === 'undefined') {
            return;
        }
        const handleModalFindShortcut = (event: KeyboardEvent) => {
            if (!isEditorFindShortcutEvent(event)) return;
            if (openMonacoEditorFind(editEditorRef.current)) {
                event.preventDefault();
                event.stopPropagation();
            }
        };
        window.addEventListener('keydown', handleModalFindShortcut);
        return () => {
            window.removeEventListener('keydown', handleModalFindShortcut);
        };
    }, [editModalOpen]);

    const simpleModalStyles = useMemo(() => ({
        content: redisModalContentStyle,
        header: { background: 'transparent', borderBottom: 'none', color: workbenchTheme.textPrimary },
        body: { paddingTop: 8 },
        footer: { background: 'transparent', borderTop: 'none' },
    }), [redisModalContentStyle, workbenchTheme.textPrimary]);

    const editModalStyles = useMemo(() => ({
        content: redisModalContentStyle,
        header: { background: 'transparent', borderBottom: 'none', color: workbenchTheme.textPrimary, flex: '0 0 auto' },
        body: {
            flex: '1 1 auto',
            paddingTop: 8,
            display: 'flex',
            flexDirection: 'column' as const,
            overflow: 'hidden',
        },
        footer: { background: 'transparent', borderTop: 'none', flex: '0 0 auto' },
    }), [redisModalContentStyle, workbenchTheme.textPrimary]);

    const editEditorOptions = useMemo(() => ({
        minimap: { enabled: false },
        lineNumbers: 'on' as const,
        wordWrap: 'on' as const,
        scrollBeyondLastLine: false,
        automaticLayout: true,
        folding: true,
    }), []);

    return (
        <>
            <Modal
                title={tr('redis_viewer.modal.edit_value')}
                open={editModalOpen}
                destroyOnHidden
                onOk={() => handleSaveString(editDraftValueRef.current)}
                onCancel={() => {
                    setEditModalOpen(false);
                    setEditModalInitial(null);
                }}
                width={800}
                styles={editModalStyles}
            >
                {editModalOpen ? (
                    <div
                        className="gn-modal-fill-body"
                        data-gonavi-editor-find-modal="true"
                        data-gonavi-editor-find-scope="true"
                    >
                        <Editor
                            height="100%"
                            gonaviTypography="data"
                            language={editLanguage}
                            theme={darkMode ? 'transparent-dark' : 'transparent-light'}
                            defaultValue={initialEditValue}
                            onMount={(editor) => {
                                editEditorRef.current = editor;
                                editDraftValueRef.current = initialEditValue;
                                if (editor.getValue() !== initialEditValue) {
                                    editor.setValue(initialEditValue);
                                }
                                editor.onDidDispose?.(() => {
                                    if (editEditorRef.current === editor) {
                                        editEditorRef.current = null;
                                    }
                                });
                                window.requestAnimationFrame?.(() => {
                                    try { editor.layout(); } catch { /* ignore */ }
                                });
                            }}
                            onChange={(value) => {
                                editDraftValueRef.current = value || '';
                            }}
                            options={editEditorOptions}
                        />
                    </div>
                ) : null}
            </Modal>

            <Modal
                title={tr('redis_viewer.modal.new_key')}
                open={newKeyModalOpen}
                onOk={handleCreateKey}
                onCancel={() => setNewKeyModalOpen(false)}
                styles={simpleModalStyles}
            >
                <Form form={newKeyForm} layout="vertical" initialValues={{ ttl: -1 }}>
                    <Form.Item name="key" label={tr('redis_viewer.field.key')} rules={[{ required: true, message: tr('redis_viewer.validation.key_required') }]}>
                        <Input {...noAutoCapInputProps} placeholder={tr('redis_viewer.placeholder.key_name')} />
                    </Form.Item>
                    <Form.Item name="value" label={tr('redis_viewer.field.value')} rules={[{ required: true, message: tr('redis_viewer.validation.value_required') }]}>
                        <Input.TextArea rows={4} placeholder={tr('redis_viewer.placeholder.value')} />
                    </Form.Item>
                    <Form.Item name="ttl" label={tr('redis_viewer.field.ttl_seconds')} help={tr('redis_viewer.help.ttl_forever')}>
                        <InputNumber style={{ width: '100%' }} min={-1} />
                    </Form.Item>
                </Form>
            </Modal>

            <Modal
                title={tr('redis_viewer.modal.rename_key')}
                open={renameKeyModalOpen}
                onOk={handleRenameKey}
                onCancel={() => {
                    setRenameKeyModalOpen(false);
                    setRenameTargetKey(null);
                    renameKeyForm.resetFields();
                }}
                styles={simpleModalStyles}
            >
                <Form form={renameKeyForm} layout="vertical">
                    <Form.Item
                        name="key"
                        label={tr('redis_viewer.field.new_key_name')}
                        rules={[{ required: true, message: tr('redis_viewer.validation.new_key_name_required') }]}
                        extra={renameTargetKey ? tr('redis_viewer.label.original_key', { key: renameTargetKey }) : undefined}
                    >
                        <Input {...noAutoCapInputProps} placeholder={tr('redis_viewer.placeholder.new_key_name')} />
                    </Form.Item>
                </Form>
            </Modal>

            <Modal
                title={tr('redis_viewer.modal.set_ttl')}
                open={ttlModalOpen}
                onOk={handleSetTTL}
                onCancel={() => setTtlModalOpen(false)}
                styles={simpleModalStyles}
            >
                <Form form={ttlForm} layout="vertical">
                    <Form.Item
                        name="ttl"
                        label={tr('redis_viewer.field.ttl_seconds')}
                        help={tr('redis_viewer.help.ttl_forever')}
                        rules={[{ required: true, message: tr('redis_viewer.validation.ttl_required') }]}
                    >
                        <InputNumber style={{ width: '100%' }} min={-1} precision={0} />
                    </Form.Item>
                </Form>
            </Modal>
        </>
    );
};
