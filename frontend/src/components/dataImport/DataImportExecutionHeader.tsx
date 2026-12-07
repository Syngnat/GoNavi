import React from 'react';
import { Button } from 'antd';
import { Text, Title } from './dataImportWorkbenchModel';
import type { DataImportWorkbenchStateApi } from './hooks/useDataImportWorkbenchState';

export interface DataImportExecutionHeaderProps {
  connectionName: string;
  dbName: string;
  tableName: string;
  fileName: string;
  importing: boolean;
  dividerBorder: string;
  t: DataImportWorkbenchStateApi['t'];
  onBackToConfig: () => void;
}

export const DataImportExecutionHeader: React.FC<DataImportExecutionHeaderProps> = ({
  connectionName,
  dbName,
  tableName,
  fileName,
  importing,
  dividerBorder,
  t,
  onBackToConfig,
}) => {
  const targetSummary = [connectionName, dbName, tableName].filter(Boolean).join(' / ');

  return (
    <div
      data-data-import-execution-header="true"
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 16,
        flexWrap: 'wrap',
        marginBottom: 16,
        paddingBottom: 14,
        borderBottom: dividerBorder,
      }}
    >
      <div style={{ display: 'grid', gap: 4, minWidth: 0 }}>
        <Title level={5} style={{ margin: 0, letterSpacing: 0 }}>
          {t('data_import.workbench.execution_page.title')}
        </Title>
        <Text type="secondary" style={{ fontSize: 12, wordBreak: 'break-all' }}>
          {[targetSummary, fileName].filter(Boolean).join(' · ')}
        </Text>
      </div>
      <Button
        data-import-execution-back="true"
        disabled={importing}
        onClick={onBackToConfig}
      >
        {t('data_import.workbench.execution_page.back')}
      </Button>
    </div>
  );
};
