import React, { useEffect, useId, useRef, useState } from 'react';
import { Button, Input, Popconfirm } from 'antd';
import { EyeInvisibleOutlined, EyeOutlined, LoadingOutlined } from '@ant-design/icons';
import { GnKeyIcon, GnShieldIcon } from '../icons/gnIcons';
import {
  countKeyringReadySlots,
  fallbackText,
  type CloudBackupConfig,
  type CloudBackupSecretDraft,
  type CloudBackupSecretField,
  type CloudBackupTranslate,
} from './cloudBackupTypes';

const SAVED_SECRET_MASK = '••••••••••••';

interface RevealableSecretInputProps {
  id: string;
  field: CloudBackupSecretField;
  draftValue: string;
  revealedValue?: string;
  hasSavedSecret: boolean;
  isRevealing: boolean;
  resetVersion: number;
  placeholder?: string;
  autoComplete?: string;
  disabled: boolean;
  onChange: (value: string) => void;
  onRevealSecret: (field: CloudBackupSecretField) => Promise<string | null>;
  onHideSecret: (field: CloudBackupSecretField) => void;
}

const RevealableSecretInput: React.FC<RevealableSecretInputProps> = ({
  id,
  field,
  draftValue,
  revealedValue,
  hasSavedSecret,
  isRevealing,
  resetVersion,
  placeholder,
  autoComplete,
  disabled,
  onChange,
  onRevealSecret,
  onHideSecret,
}) => {
  const [visible, setVisible] = useState(false);
  const [editingSaved, setEditingSaved] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    setVisible(false);
    setEditingSaved(false);
  }, [field, hasSavedSecret, resetVersion]);

  useEffect(() => {
    if (visible && !editingSaved && draftValue === '' && hasSavedSecret && revealedValue === undefined) {
      setVisible(false);
    }
  }, [draftValue, editingSaved, hasSavedSecret, revealedValue, visible]);

  const showingMask = hasSavedSecret && !editingSaved && draftValue === '' && !visible;
  const displayValue = draftValue !== ''
    ? draftValue
    : visible
      ? (revealedValue ?? '')
      : showingMask
        ? SAVED_SECRET_MASK
        : '';

  const handleToggleVisible = async () => {
    if (disabled || isRevealing) return;
    if (visible) {
      setVisible(false);
      onHideSecret(field);
      return;
    }
    if (draftValue === '' && hasSavedSecret && !revealedValue) {
      const fetched = await onRevealSecret(field);
      if (mountedRef.current && fetched !== null) {
        setVisible(true);
      }
      return;
    }
    setVisible(true);
  };

  const handleChange = (rawNext: string) => {
    setEditingSaved(true);
    if (!showingMask) {
      onChange(rawNext);
      return;
    }
    if (!rawNext.includes('•')) {
      onChange(rawNext);
      return;
    }
    if (rawNext.startsWith(SAVED_SECRET_MASK)) {
      onChange(rawNext.slice(SAVED_SECRET_MASK.length));
      return;
    }
    if (rawNext.endsWith(SAVED_SECRET_MASK)) {
      onChange(rawNext.slice(0, rawNext.length - SAVED_SECRET_MASK.length));
      return;
    }
    if (/^•+$/.test(rawNext)) {
      onChange('');
      return;
    }
    onChange(rawNext.replace(/•/g, ''));
  };

  const handleFocus = (event: React.FocusEvent<HTMLInputElement>) => {
    if (showingMask && typeof event.target.select === 'function') {
      event.target.select();
    }
  };

  const handleBlur = () => {
    if (editingSaved && draftValue === '' && hasSavedSecret && !visible) {
      setEditingSaved(false);
    }
  };

  const canToggle = Boolean(draftValue || hasSavedSecret);

  return (
    <Input
      id={id}
      type={visible ? 'text' : 'password'}
      value={displayValue}
      placeholder={placeholder}
      autoComplete={autoComplete}
      disabled={disabled}
      onFocus={handleFocus}
      onBlur={handleBlur}
      onChange={(event) => handleChange(event.target.value)}
      suffix={(
        <button
          type="button"
          className="gn-v2-cb-reveal-btn"
          aria-pressed={visible}
          aria-label={visible ? 'Hide secret' : 'Show secret'}
          disabled={disabled || !canToggle || isRevealing}
          onClick={() => void handleToggleVisible()}
        >
          {isRevealing ? <LoadingOutlined /> : visible ? <EyeOutlined /> : <EyeInvisibleOutlined />}
        </button>
      )}
    />
  );
};

interface CloudBackupCredentialsCardProps {
  config: CloudBackupConfig;
  secrets: CloudBackupSecretDraft;
  revealedSecrets: Partial<Record<CloudBackupSecretField, string>>;
  revealingField: CloudBackupSecretField | null;
  secretResetVersion: number;
  unavailable: boolean;
  saving: boolean;
  t: CloudBackupTranslate;
  onPatchSecrets: (patch: Partial<CloudBackupSecretDraft>) => void;
  onRevealSecret: (field: CloudBackupSecretField) => Promise<string | null>;
  onHideSecret: (field: CloudBackupSecretField) => void;
  onClearProviderCredential: () => void;
}

export const CloudBackupCredentialsCard: React.FC<CloudBackupCredentialsCardProps> = ({
  config,
  secrets,
  revealedSecrets,
  revealingField,
  secretResetVersion,
  unavailable,
  saving,
  t,
  onPatchSecrets,
  onRevealSecret,
  onHideSecret,
  onClearProviderCredential,
}) => {
  const idPrefix = useId();
  const isS3 = config.provider === 's3';
  const hasRemoteCredential = isS3 ? config.hasS3Credential : config.hasWebdavCredential;
  const keyringSlots = countKeyringReadySlots(config);
  const allReady = keyringSlots.ready === keyringSlots.total;

  const savedIdentityHint = isS3 ? config.s3AccessKeyHint : config.webdavUsernameHint;
  const identitySavedText = savedIdentityHint
    ? fallbackText(t, 'app.cloud_backup.secret.saved_value', `Saved: ${savedIdentityHint}`, { value: savedIdentityHint })
    : fallbackText(t, 'app.cloud_backup.secret.in_keyring', 'In keyring');

  const identityPlaceholder = savedIdentityHint
    ? fallbackText(t, 'app.cloud_backup.secret.keep_identity', `Saved: ${savedIdentityHint} (leave blank to keep)`, { value: savedIdentityHint })
    : hasRemoteCredential
      ? fallbackText(t, 'app.cloud_backup.secret.keep_keyring', 'Leave blank to keep keyring value')
      : undefined;

  const secretKeepPlaceholder = fallbackText(
    t,
    'app.cloud_backup.secret.keep_keyring',
    'Leave blank to keep keyring value',
  );

  return (
    <section
      className="gn-v2-cb-card gn-v2-cb-stagger"
      style={{ '--gn-stagger-idx': 2 } as React.CSSProperties}
      aria-labelledby={`${idPrefix}-title`}
    >
      <header className="gn-v2-cb-card-header">
        <div className="gn-v2-cb-card-heading">
          <span className="gn-v2-cb-card-icon" aria-hidden="true">
            <GnKeyIcon />
          </span>
          <h3 id={`${idPrefix}-title`} className="gn-v2-cb-card-title">
            {fallbackText(t, 'app.cloud_backup.section.credentials', 'Credential vault & encryption')}
          </h3>
          <span className={`gn-v2-cb-pill ${allReady ? 'is-ok' : 'is-neutral'}`}>
            {fallbackText(
              t,
              'app.cloud_backup.secret.keyring_count',
              `Keyring ${keyringSlots.ready}/${keyringSlots.total}`,
              { ready: keyringSlots.ready, total: keyringSlots.total },
            )}
          </span>
        </div>

        {hasRemoteCredential ? (
          <Popconfirm
            title={fallbackText(
              t,
              'app.cloud_backup.secret.clear_confirm',
              'Clear the saved credentials for this provider from the OS keyring?',
            )}
            okText={fallbackText(t, 'common.confirm', 'Confirm')}
            cancelText={fallbackText(t, 'common.cancel', 'Cancel')}
            okButtonProps={{ danger: true }}
            disabled={unavailable || saving}
            onConfirm={onClearProviderCredential}
          >
            <Button
              type="text"
              size="small"
              className="gn-v2-cb-clear-cred-btn"
              disabled={unavailable || saving}
            >
              {fallbackText(t, 'app.cloud_backup.secret.clear_action', 'Clear credentials')}
            </Button>
          </Popconfirm>
        ) : null}
      </header>

      <div className="gn-v2-cb-field-stack">
        <div className="gn-v2-cb-field">
          <div className="gn-v2-cb-label-row">
            <label htmlFor={isS3 ? `${idPrefix}-s3-ak` : `${idPrefix}-dav-user`} className="gn-v2-cb-label">
              {isS3
                ? fallbackText(t, 'app.cloud_backup.s3.access_key', 'Access key')
                : fallbackText(t, 'app.cloud_backup.webdav.username', 'Username')}
            </label>
            {hasRemoteCredential ? (
              <span className="gn-v2-cb-pill is-ok is-mono">{identitySavedText}</span>
            ) : null}
          </div>
          {isS3 ? (
            <RevealableSecretInput
              key="s3AccessKey"
              id={`${idPrefix}-s3-ak`}
              field="s3AccessKey"
              draftValue={secrets.s3AccessKey}
              revealedValue={revealedSecrets.s3AccessKey}
              hasSavedSecret={hasRemoteCredential}
              isRevealing={revealingField === 's3AccessKey'}
              resetVersion={secretResetVersion}
              placeholder={identityPlaceholder}
              autoComplete="off"
              disabled={unavailable}
              onChange={(s3AccessKey) => onPatchSecrets({ s3AccessKey })}
              onRevealSecret={onRevealSecret}
              onHideSecret={onHideSecret}
            />
          ) : (
            <Input
              id={`${idPrefix}-dav-user`}
              value={secrets.webdavUsername}
              placeholder={identityPlaceholder}
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              autoComplete="username"
              disabled={unavailable}
              onChange={(event) => onPatchSecrets({ webdavUsername: event.target.value })}
            />
          )}
        </div>

        <div className="gn-v2-cb-field">
          <div className="gn-v2-cb-label-row">
            <label htmlFor={isS3 ? `${idPrefix}-s3-sk` : `${idPrefix}-dav-pass`} className="gn-v2-cb-label">
              {isS3
                ? fallbackText(t, 'app.cloud_backup.s3.secret_key', 'Secret key')
                : fallbackText(t, 'app.cloud_backup.webdav.password', 'Password')}
            </label>
            {hasRemoteCredential ? (
              <span className="gn-v2-cb-pill is-ok">
                {fallbackText(t, 'app.cloud_backup.secret.in_keyring', 'In keyring')}
              </span>
            ) : null}
          </div>
          <RevealableSecretInput
            key={isS3 ? 's3SecretKey' : 'webdavPassword'}
            id={isS3 ? `${idPrefix}-s3-sk` : `${idPrefix}-dav-pass`}
            field={isS3 ? 's3SecretKey' : 'webdavPassword'}
            draftValue={isS3 ? secrets.s3SecretKey : secrets.webdavPassword}
            revealedValue={isS3 ? revealedSecrets.s3SecretKey : revealedSecrets.webdavPassword}
            hasSavedSecret={hasRemoteCredential}
            isRevealing={revealingField === (isS3 ? 's3SecretKey' : 'webdavPassword')}
            resetVersion={secretResetVersion}
            placeholder={hasRemoteCredential ? secretKeepPlaceholder : undefined}
            autoComplete={isS3 ? 'off' : 'current-password'}
            disabled={unavailable}
            onChange={(next) => onPatchSecrets(isS3 ? { s3SecretKey: next } : { webdavPassword: next })}
            onRevealSecret={onRevealSecret}
            onHideSecret={onHideSecret}
          />
        </div>

        <div className="gn-v2-cb-field">
          <div className="gn-v2-cb-label-row">
            <label htmlFor={`${idPrefix}-enc-pass`} className="gn-v2-cb-label">
              {fallbackText(t, 'app.cloud_backup.encryption_password', 'Encryption password')}
            </label>
            {config.hasEncryptionKey ? (
              <span className="gn-v2-cb-pill is-ok">
                {fallbackText(t, 'app.cloud_backup.secret.in_keyring', 'In keyring')}
              </span>
            ) : null}
          </div>
          <RevealableSecretInput
            key="encryptionPassword"
            id={`${idPrefix}-enc-pass`}
            field="encryptionPassword"
            draftValue={secrets.encryptionPassword}
            revealedValue={revealedSecrets.encryptionPassword}
            hasSavedSecret={config.hasEncryptionKey}
            isRevealing={revealingField === 'encryptionPassword'}
            resetVersion={secretResetVersion}
            placeholder={config.hasEncryptionKey ? secretKeepPlaceholder : undefined}
            autoComplete="new-password"
            disabled={unavailable}
            onChange={(encryptionPassword) => onPatchSecrets({ encryptionPassword })}
            onRevealSecret={onRevealSecret}
            onHideSecret={onHideSecret}
          />
        </div>
      </div>

      <footer className="gn-v2-cb-card-footer gn-v2-cb-security-note">
        <GnShieldIcon aria-hidden="true" />
        <span>
          {fallbackText(
            t,
            'app.cloud_backup.secret_hint',
            'Leave secret fields empty to keep the value in the OS keyring.',
          )}
        </span>
      </footer>
    </section>
  );
};
