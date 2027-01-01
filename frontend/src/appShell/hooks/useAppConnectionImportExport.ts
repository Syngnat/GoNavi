import React, { useCallback, useRef, useState } from 'react';
import { message } from 'antd';
import { useStore } from '../../store';
import {
  BACKEND_CANCELLED_MESSAGE,
  type ConnectionImportSource,
  isConnectionPackagePasswordRequiredError,
  parseConnectionsExcelImportEnvelope,
  detectConnectionImportKind,
  normalizeConnectionPackagePassword,
  resolveConnectionPackageExportResult,
} from '../../utils/connectionExport';
import { normalizeConnectionPackageImportPayload, summarizeConnectionImport } from '../connectionPackageImport';
import {
  resolveConnectionImportPlacement,
} from '../../components/settings/connectionImportPlacement';
import { mergeRedisDbAliases } from '../../utils/redisDbAlias';
import {
  type ExcelGroupAssignment,
  type ExcelGroupPlanContext,
  planExcelGroupAssignments,
} from '../../utils/connectionExcelGroups';
import { SavedConnection } from '../../types';
import {
  downloadBrowserBase64File,
  downloadBrowserTextFile,
} from '../../utils/browserFileTransfer';
import type { ConnectionImportModalProps } from '../../components/ConnectionImportModal';
import type { AppCoreStateApi } from './useAppCoreState';
import type { AppShellStateApi } from './useAppShellState';
import type { AppSecurityUpdateApi } from './useAppSecurityUpdate';
import type { AppQuitAndUpdateApi } from './useAppQuitAndUpdate';

const BROWSER_IMPORT_ACCEPT_BY_SOURCE: Record<ConnectionImportSource, string> = {
  all: '.gonavi-conn,.json,.xml,.ncx,.xlsx',
  gonavi: '.gonavi-conn,.json',
  navicat: '.ncx',
  dbeaver: '.json',
  datagrip: '.xml',
  workbench: '.xml',
  excel: '.xlsx',
};

const EXCEL_MIME_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
// Matches backend connectionImportMaxFileBytes (~22.3MB) so dropping an oversized
// file never reads hundreds of MB into renderer memory.
const MAX_CONNECTION_IMPORT_FILE_BYTES = 24 * 1024 * 1024;

export interface UseAppConnectionImportExportInput {
  t: AppCoreStateApi['t'];
  connectionSidebarLayoutCoordinatorRef: AppShellStateApi['connectionSidebarLayoutCoordinatorRef'];
  connectionImportTargetTagId: AppShellStateApi['connectionImportTargetTagId'];
  setConnectionImportTargetTagId: AppShellStateApi['setConnectionImportTargetTagId'];
  connectionImportGroupOptions: AppSecurityUpdateApi['connectionImportGroupOptions'];
  connectionImportNotice: AppShellStateApi['connectionImportNotice'];
  setConnectionDisplaySortMode: AppSecurityUpdateApi['setConnectionDisplaySortMode'];
  refreshConnectionsAfterImport: AppQuitAndUpdateApi['refreshConnectionsAfterImport'];
  moveConnectionsToTag: AppSecurityUpdateApi['moveConnectionsToTag'];
  setConnectionImportNotice: AppShellStateApi['setConnectionImportNotice'];
  setConnectionPackageDialog: AppShellStateApi['setConnectionPackageDialog'];
  setPendingConnectionImportPayload: AppShellStateApi['setPendingConnectionImportPayload'];
  isWebRuntime: AppShellStateApi['isWebRuntime'];
  browserConnectionImportInputRef: AppShellStateApi['browserConnectionImportInputRef'];
  connections: AppSecurityUpdateApi['connections'];
  connectionPackageDialog: AppShellStateApi['connectionPackageDialog'];
  pendingConnectionImportPayload: AppShellStateApi['pendingConnectionImportPayload'];
}

export const useAppConnectionImportExport = ({
  t, connectionSidebarLayoutCoordinatorRef, connectionImportTargetTagId,
  setConnectionImportTargetTagId, connectionImportGroupOptions, connectionImportNotice,
  setConnectionDisplaySortMode, refreshConnectionsAfterImport, moveConnectionsToTag,
  setConnectionImportNotice, setConnectionPackageDialog, setPendingConnectionImportPayload,
  isWebRuntime,
  browserConnectionImportInputRef, connections, connectionPackageDialog,
  pendingConnectionImportPayload,
}: UseAppConnectionImportExportInput) => {
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importSource, setImportSource] = useState<ConnectionImportSource>('gonavi');
  const [importLoading, setImportLoading] = useState(false);
  const [importError, setImportError] = useState('');

  const importConnectionsPayload = useCallback(async (raw: string, password: string) => {
    const backendApp = (window as any).go?.app?.App;
    if (typeof backendApp?.ImportConnectionsPayload !== 'function') {
      throw new Error(t('app.connection_package.error.import_capability_unavailable'));
    }

    await connectionSidebarLayoutCoordinatorRef.current?.bootstrap();
    const targetTagId = String(connectionImportTargetTagId || '').trim();
    if (
      targetTagId
      && !useStore.getState().connectionTags.some((tag) => tag.id === targetTagId)
    ) {
      throw new Error(t('app.connection_package.import.target_group_unavailable'));
    }

    let importedRaw: unknown;
    try {
      importedRaw = await backendApp.ImportConnectionsPayload(raw, password);
    } catch (error) {
      if (isConnectionPackagePasswordRequiredError(error)) {
        throw error;
      }
      const detail = error instanceof Error ? error.message : String(error ?? '').trim();
      throw new Error(
        detail
          ? t('app.connection_package.message.import_failed_with_error', { error: detail })
          : t('app.connection_package.message.import_failed'),
      );
    }
    const imported = normalizeConnectionPackageImportPayload(importedRaw);
    if (!imported) {
      throw new Error(t('app.connection_package.error.import_no_connections'));
    }
    const importedConnectionIDs = imported.connections
      .map((connection) => String(connection.id || '').trim())
      .filter(Boolean);
    const preRefreshState = useStore.getState();
    const placement = resolveConnectionImportPlacement(
      importedConnectionIDs,
      targetTagId,
      preRefreshState.connectionTags,
    );
    placement.manualOrderTargetGroupIds.forEach((groupID) => {
      setConnectionDisplaySortMode(groupID, 'manual');
    });
    await refreshConnectionsAfterImport(imported.connections);
    if (placement.groupAssignment) {
      moveConnectionsToTag(
        placement.groupAssignment.connectionIds,
        placement.groupAssignment.targetGroupId,
      );
    }
    if (placement.manualOrderTargetGroupIds.length > 0) {
      try {
        await connectionSidebarLayoutCoordinatorRef.current?.flush();
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error ?? '').trim();
        throw new Error(t('app.connection_package.import.group_save_failed', { detail }));
      }
    }
    // Redis DB 别名存在前端 appearance，需随连接包一并恢复
    if (Object.keys(imported.redisDbAliases).length > 0) {
      const currentAliases = useStore.getState().appearance.redisDbAliases;
      useStore.getState().setAppearance({
        redisDbAliases: mergeRedisDbAliases(currentAliases, imported.redisDbAliases),
      });
    }
    return imported;
  }, [connectionImportTargetTagId, moveConnectionsToTag, refreshConnectionsAfterImport, setConnectionDisplaySortMode, t]);

  // Excel / DBeaver / DataGrip 导入的分组归位：按连接名映射到已有或新建的多级分组树。
  const applyExcelGroupAssignments = async (excelGroups: ExcelGroupAssignment[], importedConnections: SavedConnection[]) => {
    if (!Array.isArray(excelGroups) || excelGroups.length === 0) return 0;
    await connectionSidebarLayoutCoordinatorRef.current?.bootstrap();
    const tags = useStore.getState().connectionTags;
    const resolveTagId = (name: string, parentTagId: string | undefined) => {
      const found = tags.find((tag) => (
        tag.parentTagId === (parentTagId || undefined)
        && String(tag.name || '').localeCompare(name, undefined, { sensitivity: 'accent' }) === 0
      ));
      return found?.id;
    };
    let nextTagSeq = 0;
    const context: ExcelGroupPlanContext = {
      resolveTagId,
      nextTagId: () => `${Date.now()}-${nextTagSeq++}`,
    };
    const plan = planExcelGroupAssignments(excelGroups, context);
    if (plan.tagsToCreate.length > 0) {
      plan.tagsToCreate.forEach((tag) => {
        useStore.getState().addConnectionTag({
          id: tag.id,
          name: tag.name,
          parentTagId: tag.parentTagId,
          connectionIds: [],
        });
      });
    }
    const nameToId = new Map(importedConnections.map((conn) => [conn.name, conn.id]));
    let movedCount = 0;
    Object.entries(plan.movesByLeafTagId).forEach(([leafTagId, connectionNames]) => {
      const ids = connectionNames
        .map((name) => nameToId.get(name))
        .filter((id): id is string => Boolean(id));
      if (ids.length === 0) return;
      useStore.getState().moveConnectionsToTag(ids, leafTagId);
      movedCount += ids.length;
    });
    if (movedCount > 0 || plan.tagsToCreate.length > 0) {
      try {
        await connectionSidebarLayoutCoordinatorRef.current?.flush();
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error ?? '').trim();
        throw new Error(t('app.connection_package.import.group_save_failed', { detail }));
      }
    }
    return movedCount;
  };

  const finishExcelImport = async (result: any) => {
    const imported = normalizeConnectionPackageImportPayload(result?.data);
    // 全部条目都已存在时后端返回空连接列表 + 跳过数，这不是失败。
    if (!imported || (imported.connections.length === 0 && imported.skippedCount === 0)) {
      throw new Error(t('app.connection_package.error.import_no_connections'));
    }
    const targetTagId = String(connectionImportTargetTagId || '').trim();
    const placement = resolveConnectionImportPlacement(
      imported.connections.map((connection) => connection.id),
      targetTagId,
      useStore.getState().connectionTags,
    );
    placement.manualOrderTargetGroupIds.forEach((groupID) => {
      setConnectionDisplaySortMode(groupID, 'manual');
    });
    await refreshConnectionsAfterImport(imported.connections);
    if (placement.groupAssignment) {
      moveConnectionsToTag(
        placement.groupAssignment.connectionIds,
        placement.groupAssignment.targetGroupId,
      );
    }
    const movedByExcel = await applyExcelGroupAssignments(imported.excelGroups || [], imported.connections);
    const summary = summarizeConnectionImport(t, imported, { groupedCount: movedByExcel });
    setConnectionImportNotice(summary);
    setImportError('');
    setImportModalOpen(false);
    void message[summary.type](summary.message);
  };

  const importConnectionPayloadFromFile = async (raw: string) => {
    // Excel 由后端在统一入口直接完成导入，返回信封结果而非文本载荷。
    const excelResult = parseConnectionsExcelImportEnvelope(raw);
    if (excelResult) {
      setImportLoading(true);
      try {
        await finishExcelImport({ data: excelResult });
      } catch (error: any) {
        const detail = error?.message || t('app.connection_package.message.import_failed');
        setImportError(detail);
        void message.error(detail);
      } finally {
        setImportLoading(false);
      }
      return;
    }

    const importKind = detectConnectionImportKind(raw);

    if (importKind === 'invalid') {
      const unsupported = t('app.connection_package.message.unsupported_file_format');
      setConnectionImportNotice(null);
      setImportError(unsupported);
      setConnectionPackageDialog((current) => ({
        ...current,
        mode: 'import',
        error: unsupported,
        confirmLoading: false,
      }));
      void message.error(unsupported);
      return;
    }

    try {
      setPendingConnectionImportPayload(null);
      setConnectionImportNotice(null);
      setImportError('');
      setImportLoading(true);
      setConnectionPackageDialog((current) => ({
        ...current,
        mode: 'import',
        password: '',
        error: '',
        confirmLoading: true,
      }));
      const imported = await importConnectionsPayload(raw, '');
      const groupedCount = (!String(connectionImportTargetTagId || '').trim() && imported.excelGroups?.length)
        ? await applyExcelGroupAssignments(imported.excelGroups, imported.connections)
        : 0;
      const missingPasswords = (
        importKind === 'mysql-workbench-xml'
        || importKind === 'navicat-ncx'
        || importKind === 'dbeaver-json'
        || importKind === 'datagrip-xml'
        || importKind === 'generic-json'
      ) && imported.connections.some((v) => !v.hasPrimaryPassword);
      const summary = summarizeConnectionImport(t, imported, { missingPasswords, groupedCount });
      setConnectionImportNotice(summary);
      setImportModalOpen(false);
      void message[summary.type](summary.message);
      setConnectionPackageDialog((current) => ({
        ...current,
        open: false,
        password: '',
        error: '',
        confirmLoading: false,
      }));
    } catch (e: any) {
      if (isConnectionPackagePasswordRequiredError(e)) {
        setPendingConnectionImportPayload(raw);
        setImportModalOpen(true);
        setImportError('');
        setConnectionPackageDialog((current) => ({
          ...current,
          open: false,
          mode: 'import',
          password: '',
          error: '',
          confirmLoading: false,
        }));
        return;
      }
      const detail = e?.message || t('app.connection_package.message.import_failed');
      setImportError(detail);
      setConnectionPackageDialog((current) => ({
        ...current,
        mode: 'import',
        error: detail,
        confirmLoading: false,
      }));
      void message.error(detail);
    } finally {
      setImportLoading(false);
    }
  };

  const processImportedBrowserFile = async (file: File) => {
    setImportError('');
    setConnectionImportNotice(null);
    if (file.size > MAX_CONNECTION_IMPORT_FILE_BYTES) {
      const tooLarge = t('file.backend.error.connection_import_file_too_large');
      setImportError(tooLarge);
      setConnectionPackageDialog((current) => ({
        ...current,
        mode: 'import',
        error: tooLarge,
        confirmLoading: false,
      }));
      void message.error(tooLarge);
      return;
    }
    setImportLoading(true);
    try {
      // Excel 为二进制格式：转 base64 走专用导入通道，其余格式按文本解析。
      if (/\.xlsx$/i.test(file.name)) {
        const backendApp = (window as any).go?.app?.App;
        if (typeof backendApp?.ImportConnectionsExcelFileBase64 !== 'function') {
          throw new Error(t('app.connection_package.error.import_capability_unavailable'));
        }
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.onerror = () => reject(reader.error || new Error(t('app.connection_package.message.import_failed')));
          reader.readAsDataURL(file);
        });
        const base64 = dataUrl.includes(',') ? dataUrl.slice(dataUrl.indexOf(',') + 1) : dataUrl;
        const res = await backendApp.ImportConnectionsExcelFileBase64(base64);
        if (!res?.success) {
          throw new Error(String(res?.message || ''));
        }
        await finishExcelImport(res);
        return;
      }
      await importConnectionPayloadFromFile(await file.text());
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error ?? '').trim();
      const resolvedDetail = detail || t('app.connection_package.message.import_failed');
      setImportError(resolvedDetail);
      setConnectionPackageDialog((current) => ({
        ...current,
        mode: 'import',
        error: resolvedDetail,
        confirmLoading: false,
      }));
      void message.error(resolvedDetail);
    } finally {
      setImportLoading(false);
    }
  };

  const handleBrowserConnectionImportFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) {
      return;
    }
    await processImportedBrowserFile(file);
  };

  const handlePickConnectionImportFile = async (source: ConnectionImportSource = 'all') => {
    setConnectionImportNotice(null);
    setImportError('');
    setConnectionPackageDialog((current) => ({
      ...current,
      mode: 'import',
      password: '',
      error: '',
      confirmLoading: false,
    }));
    if (isWebRuntime) {
      const input = browserConnectionImportInputRef.current;
      if (!input) {
        void message.error(t('app.connection_package.error.import_capability_unavailable'));
        return;
      }
      input.accept = BROWSER_IMPORT_ACCEPT_BY_SOURCE[source] || BROWSER_IMPORT_ACCEPT_BY_SOURCE.all;
      input.value = '';
      input.click();
      return;
    }

    const backendApp = (window as any).go?.app?.App;
    const res = typeof backendApp?.ImportConfigFileWithSource === 'function'
      ? await backendApp.ImportConfigFileWithSource(source)
      : await backendApp.ImportConfigFile();
    if (!res?.success) {
      if (res?.message !== BACKEND_CANCELLED_MESSAGE) {
        const detail = t('app.connection_package.message.import_failed_with_error', { error: res?.message || '' });
        setImportError(detail);
        setConnectionPackageDialog((current) => ({ ...current, error: detail }));
        void message.error(detail);
      }
      return;
    }

    const raw = typeof res.data === 'string' ? res.data : String(res.data ?? '');
    await importConnectionPayloadFromFile(raw);
  };

  const handleImportConnections = async (source?: ConnectionImportSource) => {
    setConnectionImportNotice(null);
    setImportError('');
    setPendingConnectionImportPayload(null);
    setConnectionPackageDialog((current) => ({
      ...current,
      open: false,
      mode: 'import',
      password: '',
      error: '',
      confirmLoading: false,
    }));
    if (source && source !== 'all') {
      setImportSource(source);
      await handlePickConnectionImportFile(source);
      return;
    }
    setImportModalOpen(true);
  };
  const handleImportConnectionsRef = useRef(handleImportConnections);
  handleImportConnectionsRef.current = handleImportConnections;

  const handleExportConnections = async () => {
    setConnectionPackageDialog({
      open: true,
      mode: 'export',
      exportFormat: 'package',
      includeSecrets: true,
      useFilePassword: false,
      password: '',
      error: '',
      confirmLoading: false,
      selectedConnectionIds: connections.map((item) => item.id),
    });
  };
  const handleExportConnectionsRef = useRef(handleExportConnections);
  handleExportConnectionsRef.current = handleExportConnections;

  const handleConfirmConnectionPackageDialog = async () => {
    const backendApp = (window as any).go?.app?.App;
    const password = normalizeConnectionPackagePassword(connectionPackageDialog.password);
    const isImportConfirm = importModalOpen && Boolean(pendingConnectionImportPayload);
    const activeMode = isImportConfirm ? 'import' : connectionPackageDialog.mode;
    const exportFormat = connectionPackageDialog.exportFormat ?? 'package';

    if (activeMode === 'import' && !password) {
      const errText = t('app.connection_package.error.restore_password_required');
      setImportError(errText);
      setConnectionPackageDialog((current) => ({ ...current, error: errText }));
      return;
    }

    if (activeMode === 'export' && connectionPackageDialog.selectedConnectionIds.length === 0) {
      setConnectionPackageDialog((current) => ({
        ...current,
        error: t('app.connection_package.error.no_selected_connections'),
      }));
      return;
    }

    if (
      activeMode === 'export'
      && exportFormat === 'package'
      && connectionPackageDialog.includeSecrets
      && connectionPackageDialog.useFilePassword
      && !password
    ) {
      setConnectionPackageDialog((current) => ({
        ...current,
        error: t('app.connection_package.error.file_password_required'),
      }));
      return;
    }

    if (activeMode === 'import') {
      setImportLoading(true);
      setImportError('');
    }
    setConnectionPackageDialog((current) => ({
      ...current,
      password: (
        activeMode === 'export'
        && (exportFormat === 'excel' || !current.includeSecrets || !current.useFilePassword)
      ) ? '' : password,
      error: '',
      confirmLoading: true,
    }));

    try {
      if (activeMode === 'export') {
        const exportMethod = exportFormat === 'excel'
          ? (isWebRuntime ? backendApp?.ExportConnectionsExcelPayload : backendApp?.ExportConnectionsExcel)
          : (isWebRuntime ? backendApp?.ExportConnectionsPayload : backendApp?.ExportConnectionsPackage);
        if (typeof exportMethod !== 'function') {
          throw new Error(t('app.connection_package.error.export_capability_unavailable'));
        }

        let res: unknown;
        try {
          res = await exportMethod({
            includeSecrets: connectionPackageDialog.includeSecrets,
            filePassword: (
              exportFormat === 'package'
              && connectionPackageDialog.includeSecrets
              && connectionPackageDialog.useFilePassword
            ) ? password : '',
            connectionIds: connectionPackageDialog.selectedConnectionIds,
            // Redis DB 别名仅存前端，导出时注入连接包
            redisDbAliases: useStore.getState().appearance.redisDbAliases,
          });
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error ?? '').trim();
          throw new Error(
            detail
              ? `${t('app.connection_package.message.export_failed')}: ${detail}`
              : t('app.connection_package.message.export_failed'),
          );
        }
        const exportResult = resolveConnectionPackageExportResult(connectionPackageDialog, res);
        if (exportResult.kind === 'canceled') {
          setConnectionPackageDialog(exportResult.nextDialog);
          return;
        }
        if (exportResult.kind === 'failed') {
          throw new Error(exportResult.error);
        }
        if (isWebRuntime) {
          const content = typeof (res as any)?.data === 'string' ? (res as any).data : '';
          const downloaded = exportFormat === 'excel'
            ? downloadBrowserBase64File(content, 'connections.xlsx', EXCEL_MIME_TYPE)
            : downloadBrowserTextFile(content, 'connections.gonavi-conn', 'application/json;charset=utf-8');
          if (!content || !downloaded) {
            throw new Error(t('app.connection_package.error.export_capability_unavailable'));
          }
        }

        setConnectionPackageDialog((current) => ({
          ...current,
          open: false,
          password: '',
          error: '',
          confirmLoading: false,
        }));
        void message.success(t('app.connection_package.message.export_succeeded'));
        return;
      }

      if (!pendingConnectionImportPayload) {
        throw new Error(t('app.connection_package.error.missing_import_payload'));
      }

      const imported = await importConnectionsPayload(pendingConnectionImportPayload, password);
      const groupedCount = (!String(connectionImportTargetTagId || '').trim() && imported.excelGroups?.length)
        ? await applyExcelGroupAssignments(imported.excelGroups, imported.connections)
        : 0;
      const summary = summarizeConnectionImport(t, imported, { groupedCount });
      setPendingConnectionImportPayload(null);
      setConnectionImportNotice(summary);
      setImportError('');
      setImportModalOpen(false);
      setConnectionPackageDialog((current) => ({
        ...current,
        open: false,
        password: '',
        error: '',
        confirmLoading: false,
      }));
      void message[summary.type](summary.message);
    } catch (e: any) {
      const errText = e?.message || t(
        activeMode === 'export'
          ? 'app.connection_package.message.export_failed'
          : 'app.connection_package.message.import_failed',
      );
      if (activeMode === 'import') {
        setImportError(errText);
      }
      setConnectionPackageDialog((current) => ({
        ...current,
        confirmLoading: false,
        error: errText,
      }));
    } finally {
      if (activeMode === 'import') {
        setImportLoading(false);
      }
    }
  };

  const connectionImportModalProps: ConnectionImportModalProps = {
    open: importModalOpen,
    source: importSource,
    targetGroupId: connectionImportTargetTagId,
    groupOptions: connectionImportGroupOptions,
    loading: importLoading,
    error: importError,
    notice: connectionImportNotice,
    requiresPassword: Boolean(pendingConnectionImportPayload),
    password: connectionPackageDialog.password,
    onSourceChange: (next) => {
      setImportSource(next);
      setImportError('');
    },
    onTargetGroupChange: (groupId) => {
      setConnectionImportTargetTagId(groupId);
      setImportError('');
    },
    onPickFile: (source) => {
      void handlePickConnectionImportFile(source);
    },
    onDropFile: (file) => {
      void processImportedBrowserFile(file);
    },
    onPasswordChange: (value) => {
      setImportError('');
      setConnectionPackageDialog((current) => ({ ...current, password: value, error: '' }));
    },
    onConfirmPassword: () => {
      void handleConfirmConnectionPackageDialog();
    },
    onClearPendingPassword: () => {
      setPendingConnectionImportPayload(null);
      setImportError('');
      setConnectionPackageDialog((current) => ({ ...current, password: '', error: '' }));
    },
    onCancel: () => {
      setImportModalOpen(false);
      setPendingConnectionImportPayload(null);
      setImportError('');
      setConnectionPackageDialog((current) => ({ ...current, password: '', error: '', confirmLoading: false }));
    },
  };

  return {
    handleBrowserConnectionImportFileChange, handleImportConnections, handleExportConnections,
    handleExportConnectionsRef, handleImportConnectionsRef, handleConfirmConnectionPackageDialog,
    connectionImportModalProps,
  };
};

export type AppConnectionImportExportApi = ReturnType<typeof useAppConnectionImportExport>;
