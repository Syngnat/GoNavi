/** @vitest-environment jsdom */
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import CloudBackupSettings from './CloudBackupSettings';

vi.mock('../i18n/provider', () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));

vi.mock('../store', () => {
  const state = {
    connections: [{ id: 'c1' }, { id: 'c2' }],
    replaceConnections: vi.fn(),
    replaceConnectionSidebarLayout: vi.fn(),
    replaceSavedQueries: vi.fn(),
    replaceSavedQueryGroups: vi.fn(),
  };
  const useStore = (selector: (s: typeof state) => unknown) => selector(state);
  useStore.getState = () => state;
  return { useStore };
});

vi.mock('../ui-kit/primitives/SlidingActivePill', () => ({
  GonaviSlidingActivePill: () => <span data-testid="sliding-pill" />,
}));

vi.mock('./CloudBackupRestoreDialog', () => ({
  showCloudBackupRestoreDialog: vi.fn().mockResolvedValue({ cancelled: true }),
  CloudBackupRestoreModal: ({ open, providerLabel, remoteObjectName, preview, error, onConfirm, onCancel }: any) => (
    open ? (
      <div
        data-testid="cloud-backup-restore-modal"
        data-provider={providerLabel}
        data-object={remoteObjectName}
        data-token={preview?.confirmationToken || ''}
        data-error={error || ''}
      >
        <button type="button" data-testid="mock-restore-confirm" onClick={() => onConfirm(['connections'])}>
          Confirm restore
        </button>
        <button type="button" data-testid="mock-restore-cancel" onClick={onCancel}>
          Cancel restore
        </button>
      </div>
    ) : null
  ),
}));

vi.mock('./redisViewer/RedisInspectorControls', () => ({
  RedisOverflowTooltip: ({ children }: { children: React.ReactElement }) => children,
}));

vi.mock('./MonacoEditor', () => ({
  default: ({ value, language }: { value?: string; language?: string }) => (
    <pre data-testid="monaco-preview" data-language={language}>{value}</pre>
  ),
}));

vi.mock('antd', () => {
  const Input: any = ({ id, type, value, placeholder, onChange, onFocus, onBlur, disabled, suffix }: any) => (
    <span>
      <input
        id={id}
        type={type || 'text'}
        value={value ?? ''}
        placeholder={placeholder}
        disabled={disabled}
        onFocus={onFocus}
        onBlur={onBlur}
        onChange={(e) => onChange?.({ target: { value: e.target.value } })}
      />
      {suffix}
    </span>
  );
  Input.Password = ({ id, value, placeholder, onChange, disabled }: any) => (
    <input
      id={id}
      type="password"
      value={value ?? ''}
      placeholder={placeholder}
      disabled={disabled}
      onChange={(e) => onChange?.({ target: { value: e.target.value } })}
    />
  );
  const Checkbox: any = ({ children, value }: any) => <label data-value={value}>{children}</label>;
  Checkbox.Group = ({ children }: any) => <div>{children}</div>;
  return {
    Alert: ({ message }: any) => <div role="alert">{message}</div>,
    Button: ({ children, disabled, loading, onClick, danger }: any) => (
      <button
        type="button"
        disabled={disabled}
        data-loading={loading ? 'true' : 'false'}
        data-danger={danger ? 'true' : 'false'}
        onClick={onClick}
      >
        {children}
      </button>
    ),
    Checkbox,
    Input,
    Popconfirm: ({ children, onConfirm }: any) => (
      <div data-testid="popconfirm" onClick={onConfirm}>{children}</div>
    ),
    Select: ({ value, options, onChange }: any) => (
      <select value={value} onChange={(e) => onChange?.(e.target.value)}>
        {(options || []).map((opt: any) => (
          <option key={opt.value} value={opt.value}>{opt.label}</option>
        ))}
      </select>
    ),
    Space: ({ children }: any) => <div>{children}</div>,
    Spin: () => <div data-testid="spin" />,
    Tooltip: ({ children }: any) => children,
    Switch: ({ checked, disabled, onChange }: any) => (
      <input
        type="checkbox"
        role="switch"
        checked={Boolean(checked)}
        disabled={disabled}
        onChange={(e) => onChange?.(e.target.checked)}
      />
    ),
    Typography: {
      Text: ({ children }: any) => <span>{children}</span>,
    },
    message: {
      success: vi.fn(),
      warning: vi.fn(),
      error: vi.fn(),
    },
  };
});

describe('CloudBackupSettings Plan B workbench', () => {
  const originalGo = (window as any).go;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    (window as any).go = originalGo;
  });

  it('shows readable saved username hint instead of bullet dots and tests unsaved config with proxy quick-fix', async () => {
    const getConfig = vi.fn().mockResolvedValue({
      enabled: true,
      provider: 'webdav',
      webdavEndpoint: 'https://z.syngnat.top/sata11/gonavi',
      webdavFilePath: 'gonavi/backup.gonavi',
      proxyMode: 'global',
      allowInsecureHttp: false,
      schedule: '1h',
      backupCategories: ['connections', 'saved_queries'],
      hasWebdavCredential: true,
      hasS3Credential: false,
      hasEncryptionKey: true,
      webdavUsernameHint: 'alice@nas',
      webdavLastSyncSuccess: false,
      webdavRemoteAvailable: false,
      s3LastSyncSuccess: false,
      s3RemoteAvailable: false,
    });

    const testConnection = vi.fn()
      .mockRejectedValueOnce(new Error('Mkcol "https://z.syngnat.top/dav": read tcp 127.0.0.1:53745->127.0.0.1:7890: read: connection reset by peer'))
      .mockResolvedValueOnce({
        success: true,
        provider: 'webdav',
        latencyMs: 19,
        remoteExists: true,
        remoteSize: 145408,
        remoteUpdatedAt: '2026-12-29T07:00:00Z',
      });

    (window as any).go = {
      app: {
        App: {
          CloudBackupGetConfig: getConfig,
          CloudBackupTestConnection: testConnection,
          SaveCloudBackupConfig: vi.fn(),
        },
      },
    };

    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<CloudBackupSettings t={(key) => key} />);
    });

    // Saved username hint is shown cleanly in the username field (not opaque dots).
    const allInputs = renderer.root.findAllByType('input');
    const usernameInput = allInputs.find((input) => String(input.props.placeholder || '').includes('alice@nas'));
    expect(usernameInput).toBeDefined();
    expect(String(usernameInput!.props.placeholder)).not.toContain('••••••••');

    // Click "Test connection" while using global proxy -> triggers proxy_reset diagnostic + quick-fix button.
    const findButtonByText = (label: string) => renderer.root.findAllByType('button').find(
      (btn) => JSON.stringify(btn.props.children).includes(label),
    );
    const testBtn = findButtonByText('Test connection');
    expect(testBtn).toBeDefined();

    await act(async () => {
      testBtn!.props.onClick();
    });

    expect(testConnection).toHaveBeenCalledTimes(1);
    const afterFailText = JSON.stringify(renderer.toJSON());
    expect(afterFailText).toContain('Switch to Direct');

    // Click "Switch to Direct" quick-fix -> switches proxyMode to direct and re-tests.
    const quickFixBtn = findButtonByText('Switch to Direct');
    expect(quickFixBtn).toBeDefined();
    await act(async () => {
      quickFixBtn!.props.onClick();
    });

    expect(testConnection).toHaveBeenCalledTimes(2);
    expect(testConnection.mock.calls[1][0]).toMatchObject({ proxyMode: 'direct' });
    const afterPassText = JSON.stringify(renderer.toJSON());
    expect(afterPassText).toContain('142.0 KB');
  });

  it('switches from WebDAV to S3 and saves addressing style and proxy mode', async () => {
    const getConfig = vi.fn().mockResolvedValue({
      enabled: false,
      provider: 'webdav',
      webdavEndpoint: '',
      webdavFilePath: 'gonavi/backup.gonavi',
      s3Endpoint: 'https://oss-cn-hangzhou.aliyuncs.com',
      s3Bucket: 'my-bucket',
      s3Region: 'oss-cn-hangzhou',
      s3ObjectKey: 'gonavi/backup.gonavi',
      s3AddressingStyle: 'auto',
      proxyMode: 'direct',
      allowInsecureHttp: false,
      schedule: 'manual',
      backupCategories: ['connections'],
      hasWebdavCredential: false,
      hasS3Credential: true,
      s3AccessKeyHint: 'AKIA••••WXYZ',
      hasEncryptionKey: true,
      webdavLastSyncSuccess: false,
      webdavRemoteAvailable: false,
      s3LastSyncSuccess: false,
      s3RemoteAvailable: false,
    });
    const saveConfig = vi.fn().mockImplementation(async (input) => ({
      ...input,
      hasWebdavCredential: false,
      hasS3Credential: true,
      s3AccessKeyHint: 'AKIA••••WXYZ',
      hasEncryptionKey: true,
      webdavLastSyncSuccess: false,
      webdavRemoteAvailable: false,
      s3LastSyncSuccess: false,
      s3RemoteAvailable: false,
    }));

    (window as any).go = {
      app: {
        App: {
          CloudBackupGetConfig: getConfig,
          SaveCloudBackupConfig: saveConfig,
        },
      },
    };

    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<CloudBackupSettings t={(key) => key} />);
    });

    const textOf = (node: any): string => {
      if (typeof node === 'string' || typeof node === 'number') return String(node);
      if (Array.isArray(node)) return node.map(textOf).join('');
      if (node && Array.isArray(node.children)) return node.children.map(textOf).join('');
      return '';
    };
    const findRadioByLabel = (label: string) => renderer.root.findAllByType('button').find(
      (btn) => btn.props.role === 'radio' && textOf(btn).includes(label),
    );

    const s3Tab = findRadioByLabel('S3 storage');
    expect(s3Tab).toBeDefined();
    await act(async () => {
      s3Tab!.props.onClick();
    });

    expect(JSON.stringify(renderer.toJSON())).toContain('AKIA••••WXYZ');

    const vhostBtn = findRadioByLabel('Virtual-Host');
    expect(vhostBtn).toBeDefined();
    await act(async () => {
      vhostBtn!.props.onClick();
    });

    const saveBtn = renderer.root.findAllByType('button').find(
      (btn) => JSON.stringify(btn.props.children).includes('Save settings'),
    );
    expect(saveBtn).toBeDefined();
    await act(async () => {
      saveBtn!.props.onClick();
    });

    expect(saveConfig).toHaveBeenCalledTimes(1);
    expect(saveConfig.mock.calls[0][0]).toMatchObject({
      provider: 's3',
      s3AddressingStyle: 'virtual-host',
      proxyMode: 'direct',
    });
  });

  it('spins only the clicked remote action button without spinning sibling sync or restore buttons', async () => {
    let resolvePreview!: (value: any) => void;
    const previewPromise = new Promise((resolve) => { resolvePreview = resolve; });
    const getConfig = vi.fn().mockResolvedValue({
      enabled: true,
      provider: 'webdav',
      webdavEndpoint: 'https://z.syngnat.top/dav',
      webdavFilePath: 'gonavi/backup.gonavi',
      proxyMode: 'direct',
      allowInsecureHttp: false,
      schedule: '1h',
      backupCategories: ['connections'],
      hasWebdavCredential: true,
      hasS3Credential: false,
      hasEncryptionKey: true,
      webdavLastSyncSuccess: true,
      webdavRemoteAvailable: false,
      s3LastSyncSuccess: false,
      s3RemoteAvailable: false,
    });

    (window as any).go = {
      app: {
        App: {
          CloudBackupGetConfig: getConfig,
          CloudBackupPreviewRestore: vi.fn().mockReturnValue(previewPromise),
          CloudBackupSyncNow: vi.fn(),
          CloudBackupRestore: vi.fn(),
        },
      },
    };

    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<CloudBackupSettings t={(key) => key} />);
    });

    const textOf = (node: any): string => {
      if (typeof node === 'string' || typeof node === 'number') return String(node);
      if (Array.isArray(node)) return node.map(textOf).join('');
      if (node && Array.isArray(node.children)) return node.children.map(textOf).join('');
      return '';
    };
    const buttonsWithText = (label: string) => renderer.root.findAllByType('button').filter(
      (btn) => textOf(btn).includes(label),
    );
    // Permanent right-side snapshot inspector is always visible on open.
    expect(renderer.root.findAllByType('aside')).toHaveLength(1);

    const checkButtons = buttonsWithText('Check remote');
    expect(checkButtons).toHaveLength(1);
    const [heroCheckBtn] = checkButtons;
    const [syncBtn] = buttonsWithText('Sync now');
    const [restoreBtn] = buttonsWithText('Restore');

    act(() => {
      heroCheckBtn.props.onClick();
    });

    expect(buttonsWithText('Check remote')).toHaveLength(1);
    const activeRestoreButtons = buttonsWithText('Restore');
    expect(activeRestoreButtons).toHaveLength(1);
    expect(heroCheckBtn.props['data-loading']).toBe('true');
    expect(syncBtn.props['data-loading']).toBe('false');
    expect(restoreBtn.props['data-loading']).toBe('false');
    expect(activeRestoreButtons[0].props['data-loading']).toBe('false');
    expect(syncBtn.props.disabled).toBe(true);

    await act(async () => {
      resolvePreview({
        createdAt: '2026-12-29T07:00:00Z',
        connectionCount: 1,
        fileCount: 1,
        files: [],
        categories: [],
        confirmationToken: 'tok-1',
      });
      await previewPromise;
    });

    expect(heroCheckBtn.props['data-loading']).toBe('false');
    expect(syncBtn.props.disabled).toBe(false);
  });

  it('auto-loads remote snapshot into the permanent right inspector when remote backup is available', async () => {
    const previewRestore = vi.fn().mockResolvedValue({
      createdAt: '2026-12-29T07:06:52Z',
      connectionCount: 2,
      fileCount: 1,
      files: ['ai_config.json'],
      categories: [
        {
          id: 'connections',
          itemCount: 2,
          connections: [{ id: 'c1', name: 'Prod', type: 'mysql', host: '10.0.0.1' }],
        },
      ],
      confirmationToken: 'tok-auto',
    });
    (window as any).go = {
      app: {
        App: {
          CloudBackupGetConfig: vi.fn().mockResolvedValue({
            enabled: true,
            provider: 'webdav',
            webdavEndpoint: 'https://z.syngnat.top/dav',
            webdavFilePath: 'gonavi/backup.gonavi',
            proxyMode: 'direct',
            allowInsecureHttp: false,
            schedule: '1h',
            backupCategories: ['connections'],
            hasWebdavCredential: true,
            hasS3Credential: false,
            hasEncryptionKey: true,
            webdavLastSyncSuccess: true,
            webdavRemoteAvailable: true,
            s3LastSyncSuccess: false,
            s3RemoteAvailable: false,
          }),
          CloudBackupPreviewRestore: previewRestore,
        },
      },
    };

    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<CloudBackupSettings t={(key) => key} />);
    });

    expect(renderer.root.findAllByType('aside')).toHaveLength(1);
    expect(previewRestore).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(renderer.toJSON())).toContain('Prod');
  });

  it('auto-refreshes expired preview token and retries CloudBackupPreviewItem seamlessly', async () => {
    const previewRestore = vi.fn()
      .mockResolvedValueOnce({
        createdAt: '2026-12-29T07:06:52Z',
        connectionCount: 1,
        fileCount: 0,
        files: [],
        categories: [
          {
            id: 'connections',
            itemCount: 1,
            connections: [{ id: 'conn-ch', name: 'ClickHouse', type: 'clickhouse', host: '127.0.0.1' }],
          },
        ],
        confirmationToken: 'tok-expired',
      })
      .mockResolvedValueOnce({
        createdAt: '2026-12-29T07:06:52Z',
        connectionCount: 1,
        fileCount: 0,
        files: [],
        categories: [
          {
            id: 'connections',
            itemCount: 1,
            connections: [{ id: 'conn-ch', name: 'ClickHouse', type: 'clickhouse', host: '127.0.0.1' }],
          },
        ],
        confirmationToken: 'tok-fresh',
      });
    const previewItem = vi.fn()
      .mockRejectedValueOnce(new Error('restore preview expired; check the remote backup again'))
      .mockResolvedValueOnce({
        category: 'connections',
        itemKey: 'conn-ch',
        title: 'ClickHouse',
        format: 'json',
        content: '{"name":"ClickHouse","host":"127.0.0.1"}',
        redacted: true,
      });
    (window as any).go = {
      app: {
        App: {
          CloudBackupGetConfig: vi.fn().mockResolvedValue({
            enabled: true,
            provider: 'webdav',
            webdavEndpoint: 'https://z.syngnat.top/dav',
            webdavFilePath: 'gonavi/backup.gonavi',
            proxyMode: 'direct',
            allowInsecureHttp: false,
            schedule: '1h',
            backupCategories: ['connections'],
            hasWebdavCredential: true,
            hasS3Credential: false,
            hasEncryptionKey: true,
            webdavLastSyncSuccess: true,
            webdavRemoteAvailable: true,
            s3LastSyncSuccess: false,
            s3RemoteAvailable: false,
          }),
          CloudBackupPreviewRestore: previewRestore,
          CloudBackupPreviewItem: previewItem,
        },
      },
    };

    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<CloudBackupSettings t={(key) => key} />);
    });

    const leaf = renderer.root.find((node) => node.type === 'li' && String(node.props.className || '').includes('gn-v2-cb-conn-leaf'));
    await act(async () => {
      await leaf.props.onClick();
    });

    expect(previewRestore).toHaveBeenCalledTimes(2);
    expect(previewItem).toHaveBeenNthCalledWith(1, 'tok-expired', 'connections', 'conn-ch');
    expect(previewItem).toHaveBeenNthCalledWith(2, 'tok-fresh', 'connections', 'conn-ch');
    expect(JSON.stringify(renderer.toJSON())).toContain('127.0.0.1');
  });

  it('reveals saved WebDAV password and encryption password on demand without marking unsaved', async () => {
    const revealSecret = vi.fn().mockImplementation(async (field: string) => (
      field === 'webdavPassword' ? 'my-dav-pass' : 'my-enc-pass'
    ));
    (window as any).go = {
      app: {
        App: {
          CloudBackupGetConfig: vi.fn().mockResolvedValue({
            enabled: true,
            provider: 'webdav',
            webdavEndpoint: 'https://z.syngnat.top/dav',
            webdavFilePath: 'gonavi/backup.gonavi',
            proxyMode: 'direct',
            allowInsecureHttp: false,
            schedule: '1h',
            backupCategories: ['connections'],
            hasWebdavCredential: true,
            hasS3Credential: false,
            hasEncryptionKey: true,
            webdavUsernameHint: 'alice@nas',
            webdavLastSyncSuccess: true,
            webdavRemoteAvailable: false,
            s3LastSyncSuccess: false,
            s3RemoteAvailable: false,
          }),
          CloudBackupRevealSecret: revealSecret,
        },
      },
    };

    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<CloudBackupSettings t={(key) => key} />);
    });

    const revealBtns = renderer.root.findAllByType('button').filter(
      (btn) => btn.props.className === 'gn-v2-cb-reveal-btn',
    );
    expect(revealBtns).toHaveLength(2);

    await act(async () => {
      await revealBtns[0].props.onClick();
    });
    await act(async () => {
      await revealBtns[1].props.onClick();
    });

    expect(revealSecret).toHaveBeenCalledWith('webdavPassword');
    expect(revealSecret).toHaveBeenCalledWith('encryptionPassword');
    const inputValues = renderer.root.findAllByType('input').map((n) => n.props.value);
    expect(inputValues).toContain('my-dav-pass');
    expect(inputValues).toContain('my-enc-pass');
    // Revealing stored secrets must not trigger unsaved state.
    expect(JSON.stringify(renderer.toJSON())).not.toContain('Unsaved changes');
  });

  it('preserves short (<12 char) replacement passwords over saved mask and restores mask after save', async () => {
    const saveConfig = vi.fn().mockImplementation(async (input) => ({
      ...input,
      hasWebdavCredential: true,
      hasS3Credential: false,
      hasEncryptionKey: true,
      webdavUsernameHint: 'alice@nas',
      webdavLastSyncSuccess: false,
      webdavRemoteAvailable: false,
      s3LastSyncSuccess: false,
      s3RemoteAvailable: false,
    }));
    (window as any).go = {
      app: {
        App: {
          CloudBackupGetConfig: vi.fn().mockResolvedValue({
            enabled: true,
            provider: 'webdav',
            webdavEndpoint: 'https://z.syngnat.top/dav',
            webdavFilePath: 'gonavi/backup.gonavi',
            proxyMode: 'direct',
            allowInsecureHttp: false,
            schedule: '1h',
            backupCategories: ['connections'],
            hasWebdavCredential: true,
            hasS3Credential: false,
            hasEncryptionKey: true,
            webdavUsernameHint: 'alice@nas',
            webdavLastSyncSuccess: false,
            webdavRemoteAvailable: false,
            s3LastSyncSuccess: false,
            s3RemoteAvailable: false,
          }),
          SaveCloudBackupConfig: saveConfig,
        },
      },
    };

    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<CloudBackupSettings t={(key) => key} />);
    });

    const getPasswordInputs = () => renderer.root.findAllByType('input').filter(
      (input) => String(input.props.id || '').endsWith('-dav-pass') || String(input.props.id || '').endsWith('-enc-pass'),
    );

    const [davPassInput, encPassInput] = getPasswordInputs();
    expect(davPassInput.props.value).toBe('••••••••••••');
    expect(davPassInput.props.type).toBe('password');

    // Replace masked password with a short 6-char password (<12 chars): must NOT be wiped to ''.
    await act(async () => {
      davPassInput.props.onChange({ target: { value: 'abc123' } });
    });
    expect(getPasswordInputs()[0].props.value).toBe('abc123');

    // Pressing backspace on a saved mask (11 bullets) still clears cleanly to ''.
    await act(async () => {
      encPassInput.props.onChange({ target: { value: '•••••••••••' } });
    });
    expect(getPasswordInputs()[1].props.value).toBe('');

    const saveBtn = renderer.root.findAllByType('button').find(
      (btn) => JSON.stringify(btn.props.children).includes('Save settings'),
    );
    expect(saveBtn).toBeDefined();
    await act(async () => {
      await saveBtn!.props.onClick();
    });

    expect(saveConfig).toHaveBeenCalledTimes(1);
    expect(saveConfig.mock.calls[0][0]).toMatchObject({
      webdavPassword: 'abc123',
      encryptionPassword: '',
    });

    // After save completes, editingSaved resets so the saved keyring mask reappears.
    const [davPassAfterSave, encPassAfterSave] = getPasswordInputs();
    expect(davPassAfterSave.props.type).toBe('password');
    expect(davPassAfterSave.props.value).toBe('••••••••••••');
    expect(encPassAfterSave.props.type).toBe('password');
    expect(encPassAfterSave.props.value).toBe('••••••••••••');
  });

  it('evicts revealed secret from state on hide and resets secret visibility across provider switches', async () => {
    const revealSecret = vi.fn().mockImplementation(async (field: string) => (
      field === 'webdavPassword' ? 'my-dav-pass' : 'my-s3-secret'
    ));
    (window as any).go = {
      app: {
        App: {
          CloudBackupGetConfig: vi.fn().mockResolvedValue({
            enabled: true,
            provider: 'webdav',
            webdavEndpoint: 'https://z.syngnat.top/dav',
            webdavFilePath: 'gonavi/backup.gonavi',
            s3Endpoint: 'https://oss-cn-hangzhou.aliyuncs.com',
            s3Bucket: 'my-bucket',
            s3Region: 'oss-cn-hangzhou',
            s3ObjectKey: 'gonavi/backup.gonavi',
            s3AddressingStyle: 'auto',
            proxyMode: 'direct',
            allowInsecureHttp: false,
            schedule: '1h',
            backupCategories: ['connections'],
            hasWebdavCredential: true,
            hasS3Credential: true,
            webdavUsernameHint: 'alice@nas',
            s3AccessKeyHint: 'AKIA••••WXYZ',
            hasEncryptionKey: true,
            webdavLastSyncSuccess: false,
            webdavRemoteAvailable: false,
            s3LastSyncSuccess: false,
            s3RemoteAvailable: false,
          }),
          CloudBackupRevealSecret: revealSecret,
        },
      },
    };

    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<CloudBackupSettings t={(key) => key} />);
    });

    const textOf = (node: any): string => {
      if (typeof node === 'string' || typeof node === 'number') return String(node);
      if (Array.isArray(node)) return node.map(textOf).join('');
      if (node && Array.isArray(node.children)) return node.children.map(textOf).join('');
      return '';
    };
    const findRadioByLabel = (label: string) => renderer.root.findAllByType('button').find(
      (btn) => btn.props.role === 'radio' && textOf(btn).includes(label),
    );
    const findInputBySuffix = (suffix: string) => renderer.root.findAllByType('input').find(
      (input) => String(input.props.id || '').endsWith(suffix),
    );
    const findRevealButtons = () => renderer.root.findAllByType('button').filter(
      (btn) => btn.props.className === 'gn-v2-cb-reveal-btn',
    );

    // Reveal WebDAV password -> plaintext shown.
    await act(async () => {
      await findRevealButtons()[0].props.onClick();
    });
    expect(revealSecret).toHaveBeenCalledTimes(1);
    expect(findInputBySuffix('-dav-pass')!.props.type).toBe('text');
    expect(findInputBySuffix('-dav-pass')!.props.value).toBe('my-dav-pass');

    // Click eye button again to hide -> returns to mask and evicts plaintext from revealedSecrets.
    await act(async () => {
      await findRevealButtons()[0].props.onClick();
    });
    expect(findInputBySuffix('-dav-pass')!.props.type).toBe('password');
    expect(findInputBySuffix('-dav-pass')!.props.value).toBe('••••••••••••');
    expect(JSON.stringify(renderer.toJSON())).not.toContain('my-dav-pass');

    // Re-revealing must re-fetch from backend, proving prior plaintext was evicted from heap state.
    await act(async () => {
      await findRevealButtons()[0].props.onClick();
    });
    expect(revealSecret).toHaveBeenCalledTimes(2);
    expect(findInputBySuffix('-dav-pass')!.props.type).toBe('text');
    expect(findInputBySuffix('-dav-pass')!.props.value).toBe('my-dav-pass');

    // Switching from WebDAV to S3 resets S3 secret input to masked password (not leaked cleartext).
    await act(async () => {
      findRadioByLabel('S3 storage')!.props.onClick();
    });
    const s3SecretInput = findInputBySuffix('-s3-sk')!;
    expect(s3SecretInput.props.type).toBe('password');
    expect(s3SecretInput.props.value).toBe('••••••••••••');
    expect(JSON.stringify(renderer.toJSON())).not.toContain('my-dav-pass');

    // Switching back to WebDAV also keeps it hidden and requires a fresh RPC on reveal.
    await act(async () => {
      findRadioByLabel('WebDAV')!.props.onClick();
    });
    expect(findInputBySuffix('-dav-pass')!.props.type).toBe('password');
    expect(findInputBySuffix('-dav-pass')!.props.value).toBe('••••••••••••');
    await act(async () => {
      await findRevealButtons()[0].props.onClick();
    });
    expect(revealSecret).toHaveBeenCalledTimes(3);
  });

  it('avoids duplicate decrypt RPC on first sync and ignores stale test connection result after provider switch', async () => {
    let remoteAvailable = false;
    let resolveWebdavTest!: (value: any) => void;
    const webdavTestPromise = new Promise((resolve) => { resolveWebdavTest = resolve; });

    const getConfig = vi.fn().mockImplementation(async () => ({
      enabled: true,
      provider: 'webdav',
      webdavEndpoint: 'https://z.syngnat.top/dav',
      webdavFilePath: 'gonavi/backup.gonavi',
      s3Endpoint: 'https://oss-cn-hangzhou.aliyuncs.com',
      s3Bucket: 'my-bucket',
      s3Region: 'oss-cn-hangzhou',
      s3ObjectKey: 'gonavi/backup.gonavi',
      s3AddressingStyle: 'auto',
      proxyMode: 'direct',
      allowInsecureHttp: false,
      schedule: '1h',
      backupCategories: ['connections'],
      hasWebdavCredential: true,
      hasS3Credential: true,
      hasEncryptionKey: true,
      webdavLastSyncSuccess: remoteAvailable,
      webdavRemoteAvailable: remoteAvailable,
      s3LastSyncSuccess: false,
      s3RemoteAvailable: false,
    }));
    const syncNow = vi.fn().mockImplementation(async () => {
      remoteAvailable = true;
      return { lastSyncAt: '2026-12-29T08:00:00Z' };
    });
    const previewRestore = vi.fn().mockResolvedValue({
      createdAt: '2026-12-29T08:00:00Z',
      connectionCount: 1,
      fileCount: 0,
      files: [],
      categories: [],
      confirmationToken: 'tok-sync-1',
    });
    const testConnection = vi.fn().mockReturnValue(webdavTestPromise);

    (window as any).go = {
      app: {
        App: {
          CloudBackupGetConfig: getConfig,
          CloudBackupSyncNow: syncNow,
          CloudBackupPreviewRestore: previewRestore,
          CloudBackupTestConnection: testConnection,
        },
      },
    };

    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<CloudBackupSettings t={(key) => key} />);
    });

    const textOf = (node: any): string => {
      if (typeof node === 'string' || typeof node === 'number') return String(node);
      if (Array.isArray(node)) return node.map(textOf).join('');
      if (node && Array.isArray(node.children)) return node.children.map(textOf).join('');
      return '';
    };
    const findButtonByText = (label: string) => renderer.root.findAllByType('button').find(
      (btn) => textOf(btn).includes(label),
    );
    const findRadioByLabel = (label: string) => renderer.root.findAllByType('button').find(
      (btn) => btn.props.role === 'radio' && textOf(btn).includes(label),
    );

    // First sync transitions webdavRemoteAvailable from false -> true: must trigger only 1 decrypt RPC.
    await act(async () => {
      await findButtonByText('Sync now')!.props.onClick();
    });
    expect(syncNow).toHaveBeenCalledTimes(1);
    expect(previewRestore).toHaveBeenCalledTimes(1);

    // Start WebDAV test connection, switch to S3 while in flight, then resolve stale WebDAV result.
    act(() => {
      findButtonByText('Test connection')!.props.onClick();
    });
    await act(async () => {
      findRadioByLabel('S3 storage')!.props.onClick();
    });
    await act(async () => {
      resolveWebdavTest({
        success: true,
        provider: 'webdav',
        latencyMs: 25,
        remoteExists: true,
        remoteSize: 204800,
        remoteUpdatedAt: '2026-12-29T08:01:00Z',
      });
      await webdavTestPromise;
    });

    // Stale WebDAV test result (200.0 KB) must NOT appear on S3 view.
    expect(JSON.stringify(renderer.toJSON())).not.toContain('200.0 KB');
  });

  it('executes one-click bidirectional Sync now, refreshes local store when remote-only items are pulled, and opens V2 Restore from cloud modal', async () => {
    const { message } = await import('antd');
    const getSavedConnections = vi.fn().mockResolvedValue([{ id: 'c1' }, { id: 'c2' }, { id: 'c-remote' }]);
    const getSavedQueries = vi.fn().mockResolvedValue([{ id: 'q-remote' }]);
    const getSavedQueryGroups = vi.fn().mockResolvedValue([{ id: 'qg-remote' }]);
    const syncNow = vi.fn().mockResolvedValue({
      lastSyncAt: '2026-12-30T03:00:00Z',
      pulledConnections: 1,
      pulledQueries: 1,
      pulledFiles: 1,
      restartRequired: true,
    });
    const restoreBinding = vi.fn().mockResolvedValue({
      createdAt: '2026-12-30T03:00:00Z',
      connectionCount: 3,
      fileCount: 0,
      files: [],
      restartRequired: false,
      categories: [{ id: 'connections', itemCount: 3 }],
    });
    const previewRestore = vi.fn().mockResolvedValue({
      createdAt: '2026-12-30T03:00:00Z',
      connectionCount: 3,
      fileCount: 1,
      files: ['ai_config.json'],
      categories: [
        { id: 'connections', itemCount: 3 },
        { id: 'ai_settings', itemCount: 1, restartRequired: true },
      ],
      confirmationToken: 'tok-modal-1',
    });

    (window as any).go = {
      app: {
        App: {
          CloudBackupGetConfig: vi.fn().mockResolvedValue({
            enabled: true,
            provider: 'webdav',
            webdavEndpoint: 'https://z.syngnat.top/dav',
            webdavFilePath: 'gonavi/backup.gonavi',
            proxyMode: 'direct',
            allowInsecureHttp: false,
            schedule: '1h',
            backupCategories: ['connections', 'saved_queries', 'ai_settings'],
            hasWebdavCredential: true,
            hasS3Credential: false,
            hasEncryptionKey: true,
            webdavLastSyncSuccess: true,
            webdavRemoteAvailable: true,
            s3LastSyncSuccess: false,
            s3RemoteAvailable: false,
          }),
          CloudBackupSyncNow: syncNow,
          CloudBackupPreviewRestore: previewRestore,
          CloudBackupRestore: restoreBinding,
          GetSavedConnections: getSavedConnections,
          GetSavedQueries: getSavedQueries,
          GetSavedQueryGroups: getSavedQueryGroups,
        },
      },
    };

    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<CloudBackupSettings t={(key) => key} />);
    });

    const textOf = (node: any): string => {
      if (typeof node === 'string' || typeof node === 'number') return String(node);
      if (Array.isArray(node)) return node.map(textOf).join('');
      if (node && Array.isArray(node.children)) return node.children.map(textOf).join('');
      return '';
    };
    const findButtonByText = (label: string) => renderer.root.findAllByType('button').find(
      (btn) => textOf(btn).includes(label),
    );

    // 1. One-click Sync now runs directly without opening any confirm dialog and refreshes pulled items.
    await act(async () => {
      await findButtonByText('Sync now')!.props.onClick();
    });
    expect(syncNow).toHaveBeenCalledTimes(1);
    expect(getSavedConnections).toHaveBeenCalledTimes(1);
    expect(getSavedQueries).toHaveBeenCalledTimes(1);
    expect(getSavedQueryGroups).toHaveBeenCalledTimes(1);
    expect(message.success).toHaveBeenCalled();
    expect(message.warning).toHaveBeenCalled();

    // 2. Right inspector button reads "Restore from cloud" and opens the declarative V2 Bento modal.
    const restoreBtn = findButtonByText('Restore from cloud');
    expect(restoreBtn).toBeDefined();
    await act(async () => {
      await restoreBtn!.props.onClick();
    });

    const modal = renderer.root.find((node) => node.props['data-testid'] === 'cloud-backup-restore-modal');
    expect(modal.props['data-provider']).toBe('WebDAV');
    expect(modal.props['data-object']).toBe('backup.gonavi');
    expect(modal.props['data-token']).toBe('tok-modal-1');

    const confirmBtn = renderer.root.find((node) => node.props['data-testid'] === 'mock-restore-confirm');
    await act(async () => {
      await confirmBtn.props.onClick();
    });
    expect(restoreBinding).toHaveBeenCalledWith({
      confirmationToken: 'tok-modal-1',
      categories: ['connections'],
    });
  });

  it('auto-refreshes expired restore confirmation token in-place and clears stale remoteExists=false test result after Sync now', async () => {
    let remoteAvailable = false;
    const getConfig = vi.fn().mockImplementation(async () => ({
      enabled: true,
      provider: 'webdav',
      webdavEndpoint: 'https://z.syngnat.top/dav',
      webdavFilePath: 'gonavi/backup.gonavi',
      proxyMode: 'direct',
      allowInsecureHttp: false,
      schedule: 'manual',
      backupCategories: ['connections'],
      hasWebdavCredential: true,
      hasS3Credential: false,
      hasEncryptionKey: true,
      webdavLastSyncSuccess: remoteAvailable,
      webdavRemoteAvailable: remoteAvailable,
      webdavRemoteUpdatedAt: remoteAvailable ? '2026-12-30T03:30:00Z' : '',
      s3LastSyncSuccess: false,
      s3RemoteAvailable: false,
    }));
    const testConnection = vi.fn().mockResolvedValue({
      success: true,
      provider: 'webdav',
      latencyMs: 12,
      remoteExists: false,
    });
    const syncNow = vi.fn().mockImplementation(async () => {
      remoteAvailable = true;
      return { lastSyncAt: '2026-12-30T03:30:00Z' };
    });
    const previewRestore = vi.fn()
      .mockResolvedValueOnce({
        createdAt: '2026-12-30T03:30:00Z',
        connectionCount: 2,
        fileCount: 0,
        files: [],
        categories: [{ id: 'connections', itemCount: 2 }],
        confirmationToken: 'tok-stale',
      })
      .mockResolvedValueOnce({
        createdAt: '2026-12-30T03:35:00Z',
        connectionCount: 3,
        fileCount: 0,
        files: [],
        categories: [{ id: 'connections', itemCount: 3 }],
        confirmationToken: 'tok-refreshed',
      });
    const restoreBinding = vi.fn()
      .mockRejectedValueOnce(new Error('cloud backup restore confirmation is invalid or expired; preview the backup again'))
      .mockResolvedValueOnce({
        createdAt: '2026-12-30T03:35:00Z',
        connectionCount: 3,
        fileCount: 0,
        files: [],
        restartRequired: false,
        categories: [{ id: 'connections', itemCount: 3 }],
      });

    (window as any).go = {
      app: {
        App: {
          CloudBackupGetConfig: getConfig,
          CloudBackupTestConnection: testConnection,
          CloudBackupSyncNow: syncNow,
          CloudBackupPreviewRestore: previewRestore,
          CloudBackupRestore: restoreBinding,
        },
      },
    };

    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<CloudBackupSettings t={(key) => key} />);
    });

    const textOf = (node: any): string => {
      if (typeof node === 'string' || typeof node === 'number') return String(node);
      if (Array.isArray(node)) return node.map(textOf).join('');
      if (node && Array.isArray(node.children)) return node.children.map(textOf).join('');
      return '';
    };
    const findButtonByText = (label: string) => renderer.root.findAllByType('button').find(
      (btn) => textOf(btn).includes(label),
    );

    // 1. Test connection reports remoteExists=false ("No backup file yet").
    await act(async () => {
      await findButtonByText('Test connection')!.props.onClick();
    });
    expect(JSON.stringify(renderer.toJSON())).toContain('No backup file yet');

    // 2. Sync now uploads first backup -> stale testResult must be cleared!
    await act(async () => {
      await findButtonByText('Sync now')!.props.onClick();
    });
    expect(JSON.stringify(renderer.toJSON())).not.toContain('No backup file yet');

    // 3. Open restore modal with tok-stale, confirm fails with expired token -> auto-refreshes to tok-refreshed!
    await act(async () => {
      await findButtonByText('Restore from cloud')!.props.onClick();
    });
    let modal = renderer.root.find((node) => node.props['data-testid'] === 'cloud-backup-restore-modal');
    expect(modal.props['data-token']).toBe('tok-stale');

    await act(async () => {
      await renderer.root.find((node) => node.props['data-testid'] === 'mock-restore-confirm').props.onClick();
    });
    modal = renderer.root.find((node) => node.props['data-testid'] === 'cloud-backup-restore-modal');
    expect(modal.props['data-token']).toBe('tok-refreshed');
    expect(modal.props['data-error']).toContain('Contents have been refreshed automatically');

    // 4. Confirming again succeeds with tok-refreshed!
    await act(async () => {
      await renderer.root.find((node) => node.props['data-testid'] === 'mock-restore-confirm').props.onClick();
    });
    expect(restoreBinding).toHaveBeenLastCalledWith({
      confirmationToken: 'tok-refreshed',
      categories: ['connections'],
    });
  });
});
