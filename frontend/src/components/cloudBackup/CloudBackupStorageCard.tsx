import React, { useId } from 'react';
import { Input, Switch } from 'antd';
import { GnCloudIcon } from '../icons/gnIcons';
import { CloudBackupSlidingSwitch } from './CloudBackupSlidingSwitch';
import {
  fallbackText,
  type CloudBackupConfig,
  type CloudBackupProvider,
  type CloudBackupProxyMode,
  type CloudBackupS3AddressingStyle,
  type CloudBackupTranslate,
} from './cloudBackupTypes';

interface ProviderFieldsProps {
  idPrefix: string;
  config: CloudBackupConfig;
  unavailable: boolean;
  t: CloudBackupTranslate;
  onPatchConfig: (patch: Partial<CloudBackupConfig>) => void;
}

const CloudBackupS3Fields: React.FC<ProviderFieldsProps> = ({
  idPrefix,
  config,
  unavailable,
  t,
  onPatchConfig,
}) => (
  <div className="gn-v2-cb-field-stack">
    <div className="gn-v2-cb-field">
      <label htmlFor={`${idPrefix}-s3-endpoint`} className="gn-v2-cb-label">
        {fallbackText(t, 'app.cloud_backup.s3.endpoint', 'S3 endpoint')}
      </label>
      <Input
        id={`${idPrefix}-s3-endpoint`}
        className="gn-v2-cb-mono-input"
        value={config.s3Endpoint}
        placeholder="https://oss-cn-hangzhou.aliyuncs.com"
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
        disabled={unavailable}
        onChange={(event) => onPatchConfig({ s3Endpoint: event.target.value })}
      />
    </div>

    <div className="gn-v2-cb-field-row">
      <div className="gn-v2-cb-field">
        <label htmlFor={`${idPrefix}-s3-bucket`} className="gn-v2-cb-label">
          {fallbackText(t, 'app.cloud_backup.s3.bucket', 'Bucket')}
        </label>
        <Input
          id={`${idPrefix}-s3-bucket`}
          className="gn-v2-cb-mono-input"
          value={config.s3Bucket || ''}
          placeholder="my-gonavi-backups"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          disabled={unavailable}
          onChange={(event) => onPatchConfig({ s3Bucket: event.target.value })}
        />
      </div>
      <div className="gn-v2-cb-field">
        <label htmlFor={`${idPrefix}-s3-region`} className="gn-v2-cb-label">
          {fallbackText(t, 'app.cloud_backup.s3.region', 'Region')}
        </label>
        <Input
          id={`${idPrefix}-s3-region`}
          className="gn-v2-cb-mono-input"
          value={config.s3Region || ''}
          placeholder="us-east-1 / auto"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          disabled={unavailable}
          onChange={(event) => onPatchConfig({ s3Region: event.target.value })}
        />
      </div>
    </div>

    <div className="gn-v2-cb-field">
      <label htmlFor={`${idPrefix}-s3-key`} className="gn-v2-cb-label">
        {fallbackText(t, 'app.cloud_backup.s3.object_key', 'Object key')}
      </label>
      <Input
        id={`${idPrefix}-s3-key`}
        className="gn-v2-cb-mono-input"
        value={config.s3ObjectKey}
        placeholder="gonavi/backup.gonavi"
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
        disabled={unavailable}
        onChange={(event) => onPatchConfig({ s3ObjectKey: event.target.value })}
      />
    </div>

    <div className="gn-v2-cb-inline-row">
      <span className="gn-v2-cb-label">
        {fallbackText(t, 'app.cloud_backup.s3.addressing_style', 'Addressing style')}
      </span>
      <CloudBackupSlidingSwitch<CloudBackupS3AddressingStyle>
        className="gn-v2-cloud-backup-s3-addressing-switch"
        ariaLabel={fallbackText(t, 'app.cloud_backup.s3.addressing_style', 'Addressing style')}
        value={config.s3AddressingStyle}
        disabled={unavailable}
        size="sm"
        options={[
          { value: 'auto', label: fallbackText(t, 'app.cloud_backup.s3.addressing.auto', 'Auto') },
          { value: 'virtual-host', label: 'Virtual-Host' },
          { value: 'path', label: 'Path-Style' },
        ]}
        onChange={(s3AddressingStyle) => onPatchConfig({ s3AddressingStyle })}
      />
    </div>
  </div>
);

const CloudBackupWebDAVFields: React.FC<ProviderFieldsProps> = ({
  idPrefix,
  config,
  unavailable,
  t,
  onPatchConfig,
}) => (
  <div className="gn-v2-cb-field-stack">
    <div className="gn-v2-cb-field">
      <label htmlFor={`${idPrefix}-dav-endpoint`} className="gn-v2-cb-label">
        {fallbackText(t, 'app.cloud_backup.webdav.endpoint', 'WebDAV server URL')}
      </label>
      <Input
        id={`${idPrefix}-dav-endpoint`}
        className="gn-v2-cb-mono-input"
        value={config.webdavEndpoint}
        placeholder="https://dav.example.com/remote.php/dav/files/user"
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
        disabled={unavailable}
        onChange={(event) => onPatchConfig({ webdavEndpoint: event.target.value })}
      />
    </div>

    <div className="gn-v2-cb-field">
      <label htmlFor={`${idPrefix}-dav-path`} className="gn-v2-cb-label">
        {fallbackText(t, 'app.cloud_backup.webdav.file_path', 'Backup file path')}
      </label>
      <Input
        id={`${idPrefix}-dav-path`}
        className="gn-v2-cb-mono-input"
        value={config.webdavFilePath}
        placeholder="gonavi/backup.gonavi"
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
        disabled={unavailable}
        onChange={(event) => onPatchConfig({ webdavFilePath: event.target.value })}
      />
    </div>

    <p className="gn-v2-cb-helper-note">
      {fallbackText(
        t,
        'app.cloud_backup.provider.webdav_hint',
        'WebDAV stores the encrypted backup as a file under the server URL.',
      )}
    </p>
  </div>
);

interface CloudBackupStorageCardProps {
  config: CloudBackupConfig;
  unavailable: boolean;
  t: CloudBackupTranslate;
  onPatchConfig: (patch: Partial<CloudBackupConfig>) => void;
}

export const CloudBackupStorageCard: React.FC<CloudBackupStorageCardProps> = ({
  config,
  unavailable,
  t,
  onPatchConfig,
}) => {
  const idPrefix = useId();
  const isS3 = config.provider === 's3';

  return (
    <section
      className="gn-v2-cb-card gn-v2-cb-stagger"
      style={{ '--gn-stagger-idx': 1 } as React.CSSProperties}
      aria-labelledby={`${idPrefix}-title`}
    >
      <header className="gn-v2-cb-card-header">
        <div className="gn-v2-cb-card-heading">
          <span className="gn-v2-cb-card-icon" aria-hidden="true">
            <GnCloudIcon />
          </span>
          <h3 id={`${idPrefix}-title`} className="gn-v2-cb-card-title">
            {fallbackText(t, 'app.cloud_backup.section.storage', 'Storage & network route')}
          </h3>
        </div>
        <CloudBackupSlidingSwitch<CloudBackupProvider>
          className="gn-v2-cloud-backup-provider-switch"
          ariaLabel={fallbackText(t, 'app.cloud_backup.provider', 'Provider')}
          value={isS3 ? 's3' : 'webdav'}
          disabled={unavailable}
          size="sm"
          options={[
            { value: 'webdav', label: fallbackText(t, 'app.cloud_backup.provider.webdav', 'WebDAV') },
            { value: 's3', label: fallbackText(t, 'app.cloud_backup.provider.s3_full', 'S3 storage') },
          ]}
          onChange={(provider) => onPatchConfig({ provider })}
        />
      </header>

      <div key={config.provider} className="gn-v2-cb-provider-stage">
        {isS3 ? (
          <CloudBackupS3Fields
            idPrefix={idPrefix}
            config={config}
            unavailable={unavailable}
            t={t}
            onPatchConfig={onPatchConfig}
          />
        ) : (
          <CloudBackupWebDAVFields
            idPrefix={idPrefix}
            config={config}
            unavailable={unavailable}
            t={t}
            onPatchConfig={onPatchConfig}
          />
        )}
      </div>

      <footer className="gn-v2-cb-card-footer gn-v2-cb-route-footer">
        <CloudBackupSlidingSwitch<CloudBackupProxyMode>
          className="gn-v2-cloud-backup-proxy-switch"
          ariaLabel={fallbackText(t, 'app.cloud_backup.proxy.label', 'Network route')}
          value={config.proxyMode}
          disabled={unavailable}
          size="sm"
          options={[
            {
              value: 'direct',
              label: fallbackText(t, 'app.cloud_backup.proxy.direct_recommended', 'Direct (Recommended)'),
            },
            {
              value: 'global',
              label: fallbackText(t, 'app.cloud_backup.proxy.global', 'Global proxy'),
            },
          ]}
          onChange={(proxyMode) => onPatchConfig({ proxyMode })}
        />

        <label className="gn-v2-cb-http-toggle">
          <span>{fallbackText(t, 'app.cloud_backup.allow_lan_http', 'Allow LAN HTTP')}</span>
          <Switch
            size="small"
            checked={config.allowInsecureHttp}
            disabled={unavailable}
            onChange={(allowInsecureHttp) => onPatchConfig({ allowInsecureHttp })}
          />
        </label>
      </footer>
    </section>
  );
};
