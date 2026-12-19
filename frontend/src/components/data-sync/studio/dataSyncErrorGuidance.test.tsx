import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import { createDataSyncWorkbenchTranslate } from '../text';
import { DataSyncErrorGuidanceCard } from './DataSyncErrorGuidanceCard';
import { DataSyncStudioApprovalModal } from './DataSyncStudioApprovalModal';
import { diagnoseDataSyncError } from './dataSyncErrorGuidance';

vi.mock('../../common/ResizableDraggableModal', () => ({
  default: ({ open, children }: { open?: boolean; children?: React.ReactNode }) =>
    open === false ? null : <div role="dialog">{children}</div>,
}));

describe('dataSyncErrorGuidance', () => {
  it('diagnoses Dameng -7021 invalid index name with object, error code, and guided steps', () => {
    const raw =
      'recreate target table XC_YTH.DWM_ESF_BOROUGH_DAY -> YTH.DWM_ESF_BOROUGH_DAY: 创建索引失败：表=XC_YTH.DWM_ESF_BOROUGH_DAY 错误=执行 SQL 失败：CREATE UNIQUE INDEX "YTH"."INDEX33568146" ON "YTH"."DWM_ESF_BOROUGH_DAY" ("BOROUGH_NAME", "DAY"): Error -7021: 第1 行附近出现错误: 无效的索引名';
    const diagnosis = diagnoseDataSyncError(raw);
    expect(diagnosis.category).toBe('index_failed');
    expect(diagnosis.affectedObject).toBe('XC_YTH.DWM_ESF_BOROUGH_DAY');
    expect(diagnosis.errorCode).toBe('Error -7021');
    expect(diagnosis.stepKeys).toHaveLength(3);

    const t = createDataSyncWorkbenchTranslate('zh-CN');
    const html = renderToStaticMarkup(<DataSyncErrorGuidanceCard message={raw} t={t} />);
    expect(html).toContain('同步未全部完成：目标端创建索引失败');
    expect(html).toContain('涉及对象：XC_YTH.DWM_ESF_BOROUGH_DAY');
    expect(html).toContain('错误码：Error -7021');
    expect(html).toContain('排查与建议步骤');
    expect(html).toContain('查看原始报错详情');
  });

  it('classifies config-changed, permission, ddl, key-conflict, connection, and generic errors', () => {
    expect(
      diagnoseDataSyncError('本次同步未启动：任务配置在启动过程中发生变化，请直接重新点击执行。')
        .category,
    ).toBe('config_changed');
    expect(diagnoseDataSyncError('target connection is read-only').category).toBe('permission');
    expect(diagnoseDataSyncError('create target table orders: column type invalid').category).toBe(
      'ddl_failed',
    );
    expect(diagnoseDataSyncError('duplicate entry for primary key').category).toBe('key_conflict');
    expect(diagnoseDataSyncError('dial tcp 10.0.0.1:5236: i/o timeout').category).toBe(
      'connection',
    );
    expect(diagnoseDataSyncError('unexpected internal error').category).toBe('generic');
  });

  it('renders table mappingId, backend column diff detail, and actionable fix hint in blocker modal', () => {
    const t = createDataSyncWorkbenchTranslate('zh-CN');
    const html = renderToStaticMarkup(
      <DataSyncStudioApprovalModal
        guard={{
          kind: 'blockers',
          issues: [
            {
              id: 'w-1',
              severity: 'warning',
              code: 'target_column_missing',
              stage: 'mappings',
              mappingId: 'XC_YTH.LOGS -> YTH.LOGS',
            },
            {
              id: 'b-1',
              severity: 'blocker',
              code: 'schema_unsupported_difference',
              stage: 'mappings',
              mappingId: 'XC_YTH.ORDERS -> YTH.ORDERS',
              message:
                'target table has schema differences that cannot be repaired automatically (AMOUNT: DECIMAL(18,2) -> VARCHAR(32))',
            },
          ],
        }}
        challenge={null}
        approving={false}
        approvalError=""
        t={t}
        onClose={() => undefined}
        onApproveAndRun={() => undefined}
      />,
    );

    expect(html).toContain('共 1 项阻断，1 项警告');
    expect(html).toContain('XC_YTH.ORDERS -&gt; YTH.ORDERS');
    expect(html).toContain('AMOUNT: DECIMAL(18,2) -&gt; VARCHAR(32)');
    expect(html).toContain('解决建议：若只需同步已有表数据');
    // Blockers must sort before warnings.
    expect(html.indexOf('XC_YTH.ORDERS')).toBeLessThan(html.indexOf('XC_YTH.LOGS'));
  });
});
