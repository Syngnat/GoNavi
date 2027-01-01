import React from 'react';
import { Progress, Spin, Typography } from 'antd';

const { Text } = Typography;

export interface SQLFileSnapshotProgressProps {
  testIdPrefix: 'database-import' | 'sql-file-execution';
  snapshotTable: string;
  snapshotTableIndex: number;
  snapshotTableTotal: number;
  stageText: string;
}

export const SQLFileSnapshotProgress: React.FC<SQLFileSnapshotProgressProps> = ({
  testIdPrefix,
  snapshotTable,
  snapshotTableIndex,
  snapshotTableTotal,
  stageText,
}) => {
  const containerAttr = testIdPrefix === 'database-import'
    ? { 'data-database-import-snapshot-progress': 'true' }
    : { 'data-sql-file-execution-snapshot-progress': 'true' };
  const barAttr = testIdPrefix === 'database-import'
    ? { 'data-database-import-snapshot-bar': 'true' }
    : { 'data-sql-file-execution-snapshot-bar': 'true' };
  const detailAttr = testIdPrefix === 'database-import'
    ? { 'data-database-import-snapshot-detail': 'true' }
    : { 'data-sql-file-execution-snapshot-detail': 'true' };

  const tablePercent = snapshotTableTotal > 1
    ? Math.min(
      99,
      Math.max(
        1,
        Math.round(((Math.max(1, snapshotTableIndex) - 1) / snapshotTableTotal) * 100),
      ),
    )
    : 0;

  return (
    <div
      {...containerAttr}
      style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, padding: '8px 0' }}
    >
      {snapshotTableTotal > 1 ? (
        <div style={{ width: '100%' }}>
          <Progress {...barAttr} percent={tablePercent} status="active" />
        </div>
      ) : (
        <Spin size="large" />
      )}
      {snapshotTable ? (
        <Text {...detailAttr} type="secondary" style={{ fontSize: 12 }}>
          {stageText}
        </Text>
      ) : null}
    </div>
  );
};
