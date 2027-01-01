import React, { useEffect } from 'react';
import { Alert, Button, Checkbox, Segmented, Select, message } from 'antd';
import {
  DatabaseOutlined,
  TableOutlined,
} from '@ant-design/icons';
import type { TabData } from '../types';
import { isWebRuntime } from '../utils/browserFileTransfer';
import ImportJobHistoryPanel from './ImportJobHistoryPanel';
import './DataImportWorkbench.css';
import {
  Title,
  Text,
  targetSelectStyle,
} from './dataImport/dataImportWorkbenchModel';
import { useDataImportWorkbenchState } from './dataImport/hooks/useDataImportWorkbenchState';
import {
  useDataImportWorkbenchFileSource,
} from './dataImport/hooks/useDataImportWorkbenchFileSource';
import { DataImportSourceFileField } from './dataImport/DataImportSourceFileField';
import { DataImportAdvancedOptions } from './dataImport/DataImportAdvancedOptions';
import { DataImportPreviewPanel } from './dataImport/DataImportPreviewPanel';
import { ImportTableCreateModal } from './dataImport/ImportTableCreateModal';
import { useImportTableCreateFlow } from './dataImport/hooks/useImportTableCreateFlow';

export interface DataImportWorkbenchProps { tab: TabData }

const DataImportWorkbench: React.FC<DataImportWorkbenchProps> = ({ tab }) => {
  const {
    t, darkMode, importMode, connectionOptions, selectedConnectionId, selectedDbName,
    selectedTableName, databaseOptions, tableOptions, filePath, setFilePath, fileName, setFileName,
    autoCreateTable,
    fileSizeMB, setFileSizeMB, loadingDatabases, loadingTables, selectingFile, setSelectingFile,
    importing, setImporting, tableExecutionView, setTableExecutionView, conflictKeyColumnsInput, setConflictKeyColumnsInput,
    historyRefreshToken, setHistoryRefreshToken, databaseError, tableError,
    setCapabilityRequestToken, fileSelectionRequestRef, browserFileInputRef, workbenchScrollRef, wasImportingRef,
    selectedConnection, selectedConnectionConfig, targetLocked, modeCapability,
    capabilityAllowsImport, activePreferences, continueOnError, createRollbackSnapshot, supportedConflictPolicies,
    conflictPolicySupported, conflictKeysValid, tableImportOptionsValid, capabilityReason,
    capabilityMessageKey, capabilityDetails, syncWorkbenchTab, updateImportPreferences,
    applyAutoCreateTable, markAutoCreateTableCreated,
    clearSelectedFile, handleModeChange, handleConnectionChange, handleDatabaseChange,
    handleTableChange,
  } = useDataImportWorkbenchState({ tab });

  const canStartImportTableCreate = importMode === 'table'
    && Boolean(selectedConnectionId && selectedDbName)
    && capabilityAllowsImport
    && !importing
    && modeCapability.supported;
  const importTableCreateFlow = useImportTableCreateFlow({
    t,
    enabled: canStartImportTableCreate,
    selectedConnectionId,
    selectedDbName,
    selectedConnectionConfig,
    importMode,
    activePreferences,
    continueOnError,
    applyAutoCreateTable,
  });

  const {
    handleImportingChange, handleSelectFile, handleBrowserFileChange, shellBackground,
    panelBackground, panelBorder, selectedFileBackground,
  } = useDataImportWorkbenchFileSource({
    wasImportingRef, setHistoryRefreshToken, setImporting, setTableExecutionView, syncWorkbenchTab, selectedConnectionId,
    selectedDbName, importMode, selectedTableName, capabilityAllowsImport, selectedConnectionConfig,
    selectedConnection, loadingDatabases, loadingTables, tableImportOptionsValid, autoCreateTable,
    browserFileInputRef, fileSelectionRequestRef, setSelectingFile, setFilePath, setFileName,
    setFileSizeMB, t, darkMode,
  });

  const isTableExecutionPage = importMode === 'table'
    && tableExecutionView
    && Boolean(filePath)
    && capabilityAllowsImport;

  useEffect(() => {
    if (isTableExecutionPage && workbenchScrollRef.current) {
      workbenchScrollRef.current.scrollTop = 0;
    }
  }, [isTableExecutionPage, workbenchScrollRef]);

  return (
    <div
      data-data-import-workbench="true"
      style={{
        display: 'flex',
        flex: 1,
        minWidth: 0,
        minHeight: 0,
        flexDirection: 'column',
        overflow: 'hidden',
        background: shellBackground,
      }}
    >
      {isWebRuntime() ? (
        <>
          <input
            ref={browserFileInputRef}
            data-import-browser-file-input="true"
            type="file"
            accept={importMode === 'database' ? '.sql,.sql.gz' : '.csv,.json,.xlsx'}
            style={{ display: 'none' }}
            onChange={(event) => { void handleBrowserFileChange(event); }}
          />
          <input
            ref={importTableCreateFlow.webFileInputRef}
            data-import-create-table-browser-input="true"
            type="file"
            accept=".csv,.json,.xlsx"
            style={{ display: 'none' }}
            onChange={(event) => { void importTableCreateFlow.handleBrowserFileChange(event); }}
          />
        </>
      ) : null}
      <header
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 16,
          flexWrap: 'wrap',
          padding: '20px 24px 16px',
          background: panelBackground,
          borderBottom: panelBorder,
        }}
      >
        <div>
          <Title level={4} style={{ margin: 0, letterSpacing: 0 }}>
            {t('data_import.workbench.title')}
          </Title>
          <Text type="secondary">
            {importMode === 'database'
              ? t('data_import.workbench.description.database')
              : t('data_import.workbench.description')}
          </Text>
        </div>
        <Segmented
          data-import-mode-selector="true"
          value={importMode}
          disabled={importing}
          options={[
            {
              value: 'table',
              label: t('data_import.workbench.mode.table'),
              icon: <TableOutlined />,
            },
            {
              value: 'database',
              label: t('data_import.workbench.mode.database'),
              icon: <DatabaseOutlined />,
            },
          ]}
          onChange={handleModeChange}
        />
      </header>

      <div
        ref={workbenchScrollRef}
        data-data-import-workbench-layout="true"
        style={{
          display: 'grid',
          flex: 1,
          minWidth: 0,
          minHeight: 0,
          gridTemplateColumns: 'minmax(280px, 340px) minmax(0, 1fr)',
          gridAutoRows: 'max-content',
          gap: 20,
          overflow: 'auto',
          padding: 24,
          alignItems: 'start',
        }}
      >
        <section
          data-data-import-target-config="true"
          style={{
            padding: 20,
            border: panelBorder,
            borderRadius: 8,
            background: panelBackground,
            ...(isTableExecutionPage ? { display: 'none' } : {}),
          }}
        >
          <div style={{ marginBottom: 16, fontSize: 13, fontWeight: 600 }}>
            {t('data_import.workbench.section.target')}
          </div>

          <div style={{ display: 'grid', gap: 14 }}>
            <label style={{ display: 'grid', gap: 6 }}>
              <Text type="secondary">{t('data_import.workbench.label.connection')}</Text>
              <Select
                data-import-target-field="connection"
                style={targetSelectStyle}
                value={selectedConnectionId || undefined}
                options={connectionOptions}
                placeholder={t('data_import.workbench.placeholder.select_connection')}
                showSearch
                optionFilterProp="title"
                disabled={targetLocked}
                onChange={handleConnectionChange}
              />
            </label>

            <label style={{ display: 'grid', gap: 6 }}>
              <Text type="secondary">
                {importMode === 'database'
                  ? t('data_import.workbench.label.default_database')
                  : t('data_import.workbench.label.database')}
              </Text>
              <Select
                data-import-target-field="database"
                style={targetSelectStyle}
                value={selectedDbName || undefined}
                options={databaseOptions}
                placeholder={loadingDatabases
                  ? t('data_import.workbench.placeholder.loading_databases')
                  : importMode === 'database'
                    ? t('data_import.workbench.placeholder.select_default_database')
                    : t('data_import.workbench.placeholder.select_database')}
                loading={loadingDatabases}
                showSearch
                allowClear={importMode === 'database'}
                optionFilterProp="title"
                disabled={targetLocked || !selectedConnectionId || loadingDatabases}
                onChange={handleDatabaseChange}
              />
            </label>

            {importMode === 'table' ? (
              <div style={{ display: 'grid', gap: 6 }}>
                <Text type="secondary">{t('data_import.workbench.label.table')}</Text>
                <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto', gap: 8 }}>
                  <Select
                    data-import-target-field="table"
                    style={targetSelectStyle}
                    value={selectedTableName || undefined}
                    options={tableOptions}
                    placeholder={!selectedDbName
                      ? t('data_import.workbench.placeholder.select_database_first')
                      : loadingTables
                        ? t('data_import.workbench.placeholder.loading_tables')
                        : t('data_import.workbench.placeholder.select_table')}
                    loading={loadingTables}
                    showSearch
                    optionFilterProp="title"
                    disabled={targetLocked || !selectedDbName || loadingTables}
                    onChange={handleTableChange}
                  />
                  <Button
                    data-import-create-table-action="true"
                    size="middle"
                    loading={importTableCreateFlow.busy}
                    disabled={!canStartImportTableCreate || importTableCreateFlow.busy}
                    onClick={() => { void importTableCreateFlow.handleStart(); }}
                  >
                    {t('data_import.create_table.entry')}
                  </Button>
                </div>
              </div>
            ) : null}

            {databaseError && <Alert type="error" showIcon message={databaseError} />}
            {importMode === 'table' && tableError && <Alert type="error" showIcon message={tableError} />}
            {capabilityReason && (
              <Alert
                data-import-capability-alert="true"
                data-import-capability-reason={capabilityReason}
                type={capabilityReason === 'loading' ? 'info' : 'error'}
                showIcon
                message={t(capabilityMessageKey)}
                action={capabilityReason === 'rpc_failed' ? (
                  <Button
                    data-import-capability-retry="true"
                    type="link"
                    size="small"
                    onClick={() => setCapabilityRequestToken((current) => current + 1)}
                  >
                    {t('common.retry')}
                  </Button>
                ) : undefined}
              />
            )}

            <DataImportSourceFileField
              importMode={importMode} t={t} filePath={filePath} fileName={fileName}
              selectedFileBackground={selectedFileBackground} selectingFile={selectingFile}
              importing={importing} capabilityAllowsImport={capabilityAllowsImport}
              selectedConnectionConfig={selectedConnectionConfig}
              loadingDatabases={loadingDatabases} loadingTables={loadingTables}
              tableImportOptionsValid={tableImportOptionsValid} selectedDbName={selectedDbName}
              selectedTableName={selectedTableName} autoCreateTable={autoCreateTable}
              handleSelectFile={handleSelectFile}
              capabilityDetails={capabilityDetails}
            />

            <div
              data-import-error-policy="true"
              style={{
                display: 'grid',
                gap: 8,
                padding: '12px 14px',
                border: panelBorder,
                borderRadius: 8,
                background: selectedFileBackground,
              }}
            >
              <Text strong>{t('data_import.workbench.error_policy.title')}</Text>
              <Checkbox
                data-import-continue-on-error="true"
                checked={continueOnError}
                disabled={importing || !capabilityAllowsImport || !modeCapability.supportsContinue}
                onChange={(event) => {
                  if (capabilityAllowsImport && modeCapability.supportsContinue) {
                    updateImportPreferences(importMode, {
                      continueOnError: event.target.checked,
                    });
                  }
                }}
              >
                {importMode === 'database'
                  ? t('data_import.workbench.error_policy.continue')
                  : t('data_import.workbench.error_policy.continue_table')}
              </Checkbox>
              <Text type="secondary" style={{ fontSize: 12 }}>
                {importMode === 'database'
                  ? continueOnError
                    ? t('data_import.workbench.error_policy.continue_description')
                    : t('data_import.workbench.error_policy.stop_description')
                  : continueOnError
                    ? t('data_import.workbench.error_policy.continue_table_description')
                    : t('data_import.workbench.error_policy.stop_table_description')}
              </Text>
            </div>

            <div
              data-import-rollback-snapshot="true"
              style={{
                display: 'grid',
                gap: 8,
                padding: '12px 14px',
                border: panelBorder,
                borderRadius: 8,
                background: selectedFileBackground,
              }}
            >
              <Text strong>{t('data_import.workbench.rollback_snapshot.title')}</Text>
              <Checkbox
                data-import-create-rollback-snapshot="true"
                checked={createRollbackSnapshot}
                disabled={importing || !capabilityAllowsImport}
                onChange={(event) => {
                  if (capabilityAllowsImport) {
                    updateImportPreferences(importMode, {
                      createRollbackSnapshot: event.target.checked,
                    });
                  }
                }}
              >
                {t('data_import.workbench.rollback_snapshot.enable')}
              </Checkbox>
              <Text type="secondary" style={{ fontSize: 12 }}>
                {createRollbackSnapshot
                  ? t('data_import.workbench.rollback_snapshot.enabled_description')
                  : t('data_import.workbench.rollback_snapshot.disabled_description')}
              </Text>
            </div>

            {importMode === 'table' ? (
              <DataImportAdvancedOptions
                panelBorder={panelBorder} selectedFileBackground={selectedFileBackground}
                importing={importing} t={t} activePreferences={activePreferences}
                updateImportPreferences={updateImportPreferences}
                capabilityAllowsImport={capabilityAllowsImport}
                supportedConflictPolicies={supportedConflictPolicies}
                conflictKeyColumnsInput={conflictKeyColumnsInput}
                setConflictKeyColumnsInput={setConflictKeyColumnsInput}
                conflictPolicySupported={conflictPolicySupported}
                conflictKeysValid={conflictKeysValid}
              />
            ) : null}
          </div>
        </section>

        <DataImportPreviewPanel
          panelBorder={panelBorder} panelBackground={panelBackground} filePath={filePath}
          capabilityAllowsImport={capabilityAllowsImport} importMode={importMode}
          selectedConnectionId={selectedConnectionId} selectedDbName={selectedDbName}
          selectedConnection={selectedConnection}
          selectedConnectionConfig={selectedConnectionConfig} fileName={fileName}
          fileSizeMB={fileSizeMB} darkMode={darkMode} continueOnError={continueOnError}
          createRollbackSnapshot={createRollbackSnapshot}
          handleImportingChange={handleImportingChange} selectedTableName={selectedTableName}
          activePreferences={activePreferences} autoCreateTable={autoCreateTable}
          onAutoCreateTableCreated={markAutoCreateTableCreated}
          clearSelectedFile={clearSelectedFile}
          executionPage={isTableExecutionPage}
          importing={importing}
          t={t}
        />
        <div
          data-data-import-history-panel="true"
          style={{ gridColumn: '1 / -1', minWidth: 0 }}
        >
          <ImportJobHistoryPanel refreshToken={historyRefreshToken} />
        </div>
      </div>
      <ImportTableCreateModal
        open={importTableCreateFlow.modalOpen}
        inference={importTableCreateFlow.inference}
        dialect={importTableCreateFlow.dialect}
        fileName={importTableCreateFlow.pendingSelection?.fileName}
        typeRow={importTableCreateFlow.typeRow}
        commentRow={importTableCreateFlow.commentRow}
        reinferring={importTableCreateFlow.reinferring}
        t={t}
        onApplyRows={importTableCreateFlow.applyRows}
        onCancel={importTableCreateFlow.handleCancel}
        onConfirm={importTableCreateFlow.handleConfirm}
      />
    </div>
  );
};

export default DataImportWorkbench;
