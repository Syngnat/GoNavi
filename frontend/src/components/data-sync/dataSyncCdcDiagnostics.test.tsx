import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

import { DataSyncOperationalViewsFixture } from './dataSyncCdcDiagnostics.fixture';
import {
  formatDataSyncCdcAdapterLabel,
  formatDataSyncCdcReason,
  isUnregisteredCdcAdapterError,
} from './dataSyncCdcDiagnostics';
import { DataSyncCdcView } from './DataSyncOperationalViews';
import { createStaticDataSyncWorkbenchGateway } from './gateway';
import { createDataSyncTaskDraft, reviseDataSyncTask } from './model';
import { DataSyncStudioTaskConfig } from './studio/DataSyncStudioTaskConfig';
import { createDataSyncWorkbenchTranslate } from './text';
import { cdcSourceFromProbe, decodeCDCProbe } from './wailsDtoRuns';

const collectText = (node: TestRenderer.ReactTestRendererJSON | TestRenderer.ReactTestRendererJSON[] | string | null): string => {
  if (node === null || node === undefined) return '';
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map(collectText).join('');
  return (node.children || []).map((child) => collectText(child as TestRenderer.ReactTestRendererJSON | string | null)).join('');
};

describe('dataSyncCdcDiagnostics', () => {
  const tZh = createDataSyncWorkbenchTranslate('zh-CN');
  const tEn = createDataSyncWorkbenchTranslate('en-US');

  it('decodes unsupported CDC probe with empty adapter while requiring adapter when supported', () => {
    expect(
      decodeCDCProbe({
        adapter: '',
        supported: false,
        ready: false,
        reason: 'unsupported',
      }),
    ).toEqual({
      adapter: '',
      supported: false,
      ready: false,
      reason: 'unsupported',
    });

    expect(() =>
      decodeCDCProbe({
        adapter: '',
        supported: true,
        ready: false,
        reason: 'missing adapter',
      }),
    ).toThrow(/expected non-empty string/);
  });

  it('classifies legacy raw unregistered adapter errors as unsupported instead of unknown', () => {
    const task = reviseDataSyncTask(createDataSyncTaskDraft({ id: 'cdc-ora', kind: 'cdc' }), {
      source: {
        connectionId: 'ora-1',
        connectionName: 'oracle-main',
        type: 'oracle',
        database: 'ORCL',
        schema: '',
      },
    });
    const rawErr =
      'DataSyncCDCProbe: no CDC adapter is available for source type "oracle": CDC adapter is not registered in this build: source type oracle';
    expect(isUnregisteredCdcAdapterError(rawErr)).toBe(true);

    const status = cdcSourceFromProbe(task, null, null, rawErr);
    expect(status.status).toBe('unsupported');
    expect(formatDataSyncCdcAdapterLabel(status.adapter, status.status, status.type, tZh)).toBe(
      '未内置适配器',
    );
    const formatted = formatDataSyncCdcReason(status.reason, status.type, tZh);
    expect(formatted).toContain('oracle');
    expect(formatted).toContain('MySQL');
    expect(formatted).not.toContain('CDC adapter is not registered');
  });

  it('localizes common MySQL and MongoDB CDC probe reasons in zh-CN and en-US', () => {
    expect(
      formatDataSyncCdcReason(
        'MySQL binary logging is disabled (log_bin = OFF); enable log_bin = ON',
        'mysql',
        tZh,
      ),
    ).toContain('log_bin = OFF');
    expect(
      formatDataSyncCdcReason(
        'MySQL CDC requires binlog_format = ROW, server reported "STATEMENT"',
        'mysql',
        tZh,
      ),
    ).toContain('binlog_format = ROW');
    expect(
      formatDataSyncCdcReason(
        'MySQL CDC user lacks the REPLICATION SLAVE privilege',
        'mysql',
        tZh,
      ),
    ).toContain('REPLICATION SLAVE');
    expect(
      formatDataSyncCdcReason(
        'MongoDB CDC is unavailable on standalone servers',
        'mongodb',
        tEn,
      ),
    ).toContain('replica set');
    expect(
      formatDataSyncCdcReason(
        'PostgreSQL CDC requires wal_level = logical, server reported "replica"',
        'postgres',
        tZh,
      ),
    ).toContain('wal_level = logical');
    expect(
      formatDataSyncCdcReason(
        'SQL Server database does not have Change Data Capture enabled; run EXEC sys.sp_cdc_enable_db',
        'sqlserver',
        tZh,
      ),
    ).toContain('sp_cdc_enable_db');
    expect(
      formatDataSyncCdcReason(
        'SQL Server CDC requires a TCP/TLS/SSH/proxy connection; HTTP tunnelling is unsupported',
        'sqlserver',
        tZh,
      ),
    ).toContain('HTTP 隧道');
  });

  it('renders unsupported CDC source cleanly without raw English error in DataSyncCdcView', async () => {
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(
        <DataSyncCdcView
          sources={[DataSyncOperationalViewsFixture.unsupportedOracle]}
          t={tZh}
          refreshing={false}
          onRefresh={vi.fn()}
        />,
      );
    });

    const inspector = renderer.root.findByProps({ 'data-studio-cdc-inspector': 'true' });
    const text = collectText(renderer.toJSON());
    expect(inspector).toBeTruthy();
    expect(text).toContain('不支持');
    expect(text).toContain('未内置适配器');
    expect(text).not.toContain('CDC adapter is not registered');
    expect(text).toContain('MySQL / MariaDB');
    await act(async () => {
      renderer.unmount();
    });
  });

  it('shows inline CDC readiness banner in DataSyncStudioTaskConfig when MySQL binlog is not ready', async () => {
    const task = reviseDataSyncTask(createDataSyncTaskDraft({ id: 'cdc-mysql', kind: 'cdc' }), {
      source: {
        connectionId: 'mysql-1',
        connectionName: 'mysql',
        type: 'mysql',
        database: 'shop',
        schema: '',
      },
      target: {
        connectionId: 'mysql-2',
        connectionName: 'mysql-target',
        type: 'mysql',
        database: 'shop_copy',
        schema: '',
      },
    });
    const gateway = createStaticDataSyncWorkbenchGateway();
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(
        <DataSyncStudioTaskConfig
          task={task}
          gateway={gateway}
          capability={{
            level: 'full',
            canExecute: false,
            supportsAutoCreate: false,
            supportsCdc: true,
            cdcProbeReady: false,
            cdcProbeReason: 'MySQL binary logging is disabled (log_bin = OFF)',
            cdcAdapter: 'mysql-binlog',
          }}
          t={tZh}
          onPatch={vi.fn()}
        />,
      );
    });

    const banner = renderer.root.findByProps({ 'data-studio-cdc-banner': 'true' });
    expect(banner.props['data-state']).toBe('not-ready');
    const text = collectText(renderer.toJSON());
    expect(text).toContain('log_bin = OFF');
    await act(async () => {
      renderer.unmount();
    });
  });
});
