import React from 'react';
import { Button } from 'antd';
import { ExportOutlined, WarningOutlined } from '@ant-design/icons';

import { t as defaultTranslate } from '../../i18n';
import { useOptionalI18n } from '../../i18n/provider';

export interface QueryEditorResultTruncatedBannerProps {
  rowCount: number;
  darkMode: boolean;
  onExportAll?: () => void;
}

const QueryEditorResultTruncatedBanner: React.FC<QueryEditorResultTruncatedBannerProps> = ({
  rowCount,
  darkMode,
  onExportAll,
}) => {
  const i18n = useOptionalI18n();
  const t = i18n?.t ?? defaultTranslate;
  const safeCount = Math.max(0, Math.trunc(Number(rowCount) || 0));

  return (
    <div
      role="status"
      data-query-result-truncated-banner="true"
      style={{
        flex: '0 0 auto',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
        flexWrap: 'wrap',
        padding: '6px 12px',
        fontSize: 12,
        lineHeight: 1.5,
        background: darkMode ? 'rgba(250, 173, 20, 0.14)' : '#fffbe6',
        borderBottom: darkMode
          ? '1px solid rgba(250, 173, 20, 0.35)'
          : '1px solid #ffe58f',
        color: darkMode ? '#ffd666' : '#874d00',
      }}
    >
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
        {WarningOutlined ? <WarningOutlined style={{ color: '#faad14', flexShrink: 0 }} /> : null}
        <span>
          {t('query_editor.results_panel.truncated_banner.message', {
            count: safeCount.toLocaleString(),
          })}
        </span>
      </span>
      {onExportAll ? (
        <Button
          size="small"
          type="primary"
          data-query-result-truncated-export="true"
          icon={ExportOutlined ? <ExportOutlined /> : undefined}
          onClick={onExportAll}
        >
          {t('query_editor.results_panel.truncated_banner.export_action')}
        </Button>
      ) : null}
    </div>
  );
};

QueryEditorResultTruncatedBanner.displayName = 'QueryEditorResultTruncatedBanner';

export default QueryEditorResultTruncatedBanner;
