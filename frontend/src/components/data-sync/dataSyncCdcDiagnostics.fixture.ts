import type { DataSyncCdcSourceStatus } from './model';

export const DataSyncOperationalViewsFixture: {
  unsupportedOracle: DataSyncCdcSourceStatus;
} = {
  unsupportedOracle: {
    taskId: 'cdc-ora-1',
    connectionId: 'ora-1',
    connectionName: 'oracle-prod',
    type: 'oracle',
    adapter: '',
    status: 'unsupported',
    lagMs: null,
    checkpoint: '',
    reason:
      'DataSyncCDCProbe: no CDC adapter is available for source type "oracle": CDC adapter is not registered in this build: source type oracle',
  },
};
