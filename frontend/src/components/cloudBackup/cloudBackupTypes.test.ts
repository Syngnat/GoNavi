import { describe, expect, it } from 'vitest';
import {
  buildCloudBackupPayloadInput,
  countKeyringReadySlots,
  DEFAULT_CLOUD_BACKUP_CONFIG,
  EMPTY_SECRET_DRAFT,
  formatByteSize,
  getActiveRemoteObjectLabel,
  hasUnsavedCloudBackupChanges,
  inferCloudBackupHint,
  normalizeLoadedCloudBackupConfig,
} from './cloudBackupTypes';

describe('cloudBackupTypes helpers', () => {
  it('normalizes missing proxy and S3 addressing fields to safe defaults', () => {
    const normalized = normalizeLoadedCloudBackupConfig({
      enabled: true,
      provider: 'webdav',
      webdavEndpoint: 'https://nas.example.test/dav',
    });
    expect(normalized.proxyMode).toBe('direct');
    expect(normalized.s3AddressingStyle).toBe('auto');
    expect(normalized.allowInsecureHttp).toBe(false);
    expect(normalized.backupCategories.length).toBeGreaterThan(0);

    const custom = normalizeLoadedCloudBackupConfig({
      provider: 's3',
      proxyMode: 'global',
      s3AddressingStyle: 'virtual-host',
      allowInsecureHttp: true,
    });
    expect(custom.proxyMode).toBe('global');
    expect(custom.s3AddressingStyle).toBe('virtual-host');
    expect(custom.allowInsecureHttp).toBe(true);
  });

  it('tracks unsaved changes across network options, S3 addressing, categories, and secret drafts', () => {
    const base = { ...DEFAULT_CLOUD_BACKUP_CONFIG };
    expect(hasUnsavedCloudBackupChanges(base, base, EMPTY_SECRET_DRAFT)).toBe(false);
    expect(hasUnsavedCloudBackupChanges({ ...base, proxyMode: 'global' }, base, EMPTY_SECRET_DRAFT)).toBe(true);
    expect(hasUnsavedCloudBackupChanges({ ...base, s3AddressingStyle: 'path' }, base, EMPTY_SECRET_DRAFT)).toBe(true);
    expect(hasUnsavedCloudBackupChanges({ ...base, allowInsecureHttp: true }, base, EMPTY_SECRET_DRAFT)).toBe(true);
    expect(hasUnsavedCloudBackupChanges(base, base, { ...EMPTY_SECRET_DRAFT, webdavUsername: 'alice' })).toBe(true);
  });

  it('builds complete save/test payloads including clear credential flags', () => {
    const payload = buildCloudBackupPayloadInput(
      {
        ...DEFAULT_CLOUD_BACKUP_CONFIG,
        enabled: true,
        provider: 's3',
        s3Endpoint: 'https://oss-cn-hangzhou.aliyuncs.com',
        s3Bucket: 'demo-bucket',
        s3Region: 'oss-cn-hangzhou',
        s3AddressingStyle: 'virtual-host',
        proxyMode: 'direct',
        allowInsecureHttp: false,
      },
      { ...EMPTY_SECRET_DRAFT, s3AccessKey: 'AKIA1234' },
      { clearS3Credential: true },
    );

    expect(payload).toMatchObject({
      enabled: true,
      provider: 's3',
      s3Bucket: 'demo-bucket',
      s3AddressingStyle: 'virtual-host',
      proxyMode: 'direct',
      allowInsecureHttp: false,
      s3AccessKey: 'AKIA1234',
      clearS3Credential: true,
    });
  });

  it('classifies actionable diagnostic hints from transport and provider errors', () => {
    expect(
      inferCloudBackupHint(
        { proxyMode: 'global' },
        'Mkcol "https://z.syngnat.top/dav/gonavi/": read tcp 127.0.0.1:53745->127.0.0.1:7890: read: connection reset by peer',
      ),
    ).toBe('proxy_reset');
    expect(inferCloudBackupHint({ proxyMode: 'direct' }, 'webdav authentication failed (HTTP 401)')).toBe('auth_failed');
    expect(inferCloudBackupHint({ proxyMode: 'direct' }, 's3 error SecondLevelDomainForbidden')).toBe('s3_addressing_or_region');
    expect(inferCloudBackupHint({ proxyMode: 'direct' }, 's3 error NoSuchBucket')).toBe('s3_bucket_not_found');
    expect(inferCloudBackupHint({ proxyMode: 'direct' }, 'cloud backup endpoint must use HTTPS')).toBe('lan_http_opt_in');
    expect(inferCloudBackupHint({ proxyMode: 'direct' }, 'x509: certificate signed by unknown authority')).toBe('tls_error');
    expect(inferCloudBackupHint({ proxyMode: 'direct' }, 'context deadline exceeded')).toBe('network_unreachable');
  });

  it('formats byte sizes, keyring readiness, and active object labels', () => {
    expect(formatByteSize(512)).toBe('512 B');
    expect(formatByteSize(145408)).toBe('142.0 KB');
    expect(formatByteSize(2 * 1024 * 1024)).toBe('2.00 MB');

    expect(countKeyringReadySlots({
      ...DEFAULT_CLOUD_BACKUP_CONFIG,
      provider: 'webdav',
      hasWebdavCredential: true,
      hasEncryptionKey: true,
    })).toEqual({ ready: 2, total: 2 });

    expect(getActiveRemoteObjectLabel({
      ...DEFAULT_CLOUD_BACKUP_CONFIG,
      provider: 'webdav',
      webdavFilePath: 'gonavi/prod/backup.gonavi',
    })).toBe('backup.gonavi');
  });
});
