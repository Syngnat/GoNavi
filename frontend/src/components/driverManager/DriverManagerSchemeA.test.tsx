import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

const storeState = {
  theme: 'light',
  languagePreference: 'zh-CN',
  appearance: { opacity: 1 },
};

const backendApp = {
  CancelDriverPackageDownload: vi.fn(),
  CheckDriverNetworkStatus: vi.fn(),
  GetDriverVersionList: vi.fn(),
  GetDriverVersionPackageSize: vi.fn(),
  GetDriverStatusList: vi.fn(),
  InstallLocalDriverPackage: vi.fn(),
  ListDriverDownloadTasks: vi.fn(),
  OpenDriverDownloadDirectory: vi.fn(),
  RemoveDriverPackage: vi.fn(),
  SelectDriverPackageDirectory: vi.fn(),
  SelectDriverPackageFile: vi.fn(),
  StartDriverPackageDownload: vi.fn(),
};

vi.mock('../../store', () => ({
  useStore: (selector: (state: typeof storeState) => unknown) => selector(storeState),
}));

vi.mock('../../../wailsjs/go/app/App', () => backendApp);

vi.mock('../../../wailsjs/runtime/runtime', () => ({
  EventsOn: vi.fn(() => vi.fn()),
}));

vi.mock('../DownloadSourceSelect', () => ({
  default: ({ value }: { value: string }) => <div data-testid="mirror-select">{value}</div>,
}));

vi.mock('@ant-design/icons', async () => {
  const ReactMod = await import('react');
  const makeIcon = (name: string) => () => ReactMod.createElement('i', { 'data-icon': name });
  return {
    AppstoreOutlined: makeIcon('appstore'),
    CheckCircleOutlined: makeIcon('check-circle'),
    DeleteOutlined: makeIcon('delete'),
    DownOutlined: makeIcon('down'),
    DownloadOutlined: makeIcon('download'),
    ExportOutlined: makeIcon('export'),
    FileSearchOutlined: makeIcon('file-search'),
    FolderOpenOutlined: makeIcon('folder-open'),
    ImportOutlined: makeIcon('import'),
    InfoCircleFilled: makeIcon('info-circle'),
    ReloadOutlined: makeIcon('reload'),
    StopOutlined: makeIcon('stop'),
    WarningOutlined: makeIcon('warning'),
  };
});

vi.mock('antd', () => {
  const Button = ({ children, disabled, loading, onClick, ...rest }: any) => (
    <button type="button" disabled={disabled || loading} onClick={onClick} {...rest}>
      {children}
    </button>
  );
  const Dropdown: any = ({ children }: any) => <>{children}</>;
  Dropdown.Button = ({ children }: any) => <>{children}</>;
  const Modal: any = ({ children, open }: any) => (open ? <section>{children}</section> : null);
  Modal.confirm = vi.fn();
  const Input: any = ({ value, onChange, placeholder, ...rest }: any) => (
    <input value={value} onChange={onChange} placeholder={placeholder} {...rest} />
  );
  Input.Search = Input;
  const Select = ({ value }: any) => <div data-testid="select">{value}</div>;
  const Tag = ({ children }: any) => <span>{children}</span>;
  const Space = ({ children }: any) => <div>{children}</div>;
  const Tooltip = ({ children }: any) => <>{children}</>;
  const Popover = ({ children }: any) => <>{children}</>;
  const Collapse = () => null;
  const Progress = ({ percent }: any) => <div>{percent}</div>;
  const Alert = ({ message }: any) => <div>{message}</div>;
  const Empty: any = ({ description }: any) => <div>{description}</div>;
  Empty.PRESENTED_IMAGE_SIMPLE = 'empty';
  const Typography = {
    Text: ({ children }: any) => <span>{children}</span>,
    Paragraph: ({ children }: any) => <div>{children}</div>,
  };
  const Checkbox: any = ({ children }: any) => <label>{children}</label>;
  Checkbox.Group = ({ children }: any) => <div>{children}</div>;
  const Table = () => <table />;
  return {
    Alert,
    Button,
    Checkbox,
    Collapse,
    Dropdown,
    Empty,
    Input,
    Modal,
    Popover,
    Progress,
    Select,
    Space,
    Table,
    Tag,
    Tooltip,
    Typography,
    message: { error: vi.fn(), warning: vi.fn(), success: vi.fn(), info: vi.fn() },
    theme: { useToken: () => ({ token: { colorPrimary: '#15803d' } }) },
  };
});

const textContent = (node: any): string => {
  if (node === null || node === undefined) return '';
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map(textContent).join('');
  return textContent(node.children || []);
};

describe('DriverManagerModal embedded Scheme A layout', () => {
  beforeEach(() => {
    vi.resetModules();
    Object.values(backendApp).forEach((fn) => fn.mockReset());
    backendApp.GetDriverStatusList.mockResolvedValue({
      success: true,
      data: {
        downloadDir: '/Users/dev/.gonavi/drivers',
        drivers: [
          {
            type: 'hive',
            name: 'Apache Hive / HiveServer2',
            builtIn: false,
            pinnedVersion: 'v1.8.1',
            installedVersion: 'v1.8.1',
            packageSizeText: '32.26 MB',
            runtimeAvailable: true,
            packageInstalled: true,
            connectable: true,
            optionalUpdate: true,
            expectedRevision: 'rev-2',
            affectedConnections: 1,
            installDir: '/Users/dev/.gonavi/drivers/hive',
            executablePath: '/Users/dev/.gonavi/drivers/hive/hive-driver-agent',
          },
          {
            type: 'unknown-custom-db',
            name: 'Unknown Custom DB',
            builtIn: false,
            pinnedVersion: 'v0.1.0',
            installedVersion: '',
            packageSizeText: '5.00 MB',
            runtimeAvailable: false,
            packageInstalled: false,
            connectable: false,
          },
        ],
      },
    });
    backendApp.CheckDriverNetworkStatus.mockResolvedValue({
      success: true,
      data: {
        reachable: true,
        summary: 'ok',
        downloadChainReachable: true,
        downloadRequiredHosts: [],
        recommendedProxy: false,
        proxyConfigured: false,
        proxyEnv: {},
        checks: [],
        logPath: '',
      },
    });
    backendApp.GetDriverVersionList.mockResolvedValue({ success: true, data: { versions: [] } });
    backendApp.GetDriverVersionPackageSize.mockResolvedValue({ success: true, data: { packageSizeText: '32.26 MB' } });
    backendApp.ListDriverDownloadTasks.mockResolvedValue({ success: true, data: [] });
    backendApp.OpenDriverDownloadDirectory.mockResolvedValue({ success: true });
    vi.stubGlobal('window', {
      localStorage: { getItem: vi.fn(() => null), setItem: vi.fn() },
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      setTimeout: globalThis.setTimeout,
      clearTimeout: globalThis.clearTimeout,
    });
  });

  it('renders a single unified header with one mirror selector, real DB icon assets, path boxes, and docked logs', async () => {
    const { setCurrentLanguage } = await import('../../i18n');
    setCurrentLanguage('zh-CN');
    const { default: DriverManagerModal } = await import('../DriverManagerModal');

    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(
        <DriverManagerModal
          embedded
          open
          downloadSource="aliyun"
          onChangeDownloadSource={vi.fn()}
          onClose={vi.fn()}
        />,
      );
      await Promise.resolve();
    });

    // Only one mirror selector in the entire embedded workbench (eliminating duplicate top + rail selectors).
    expect(renderer.root.findAllByProps({ 'data-testid': 'mirror-select' })).toHaveLength(1);
    // Unified Scheme A header present without redundant telemetry pill; old 7-button bulkbar omitted in embedded mode.
    expect(renderer.root.findAllByProps({ className: 'driver-manager-a-header' })).toHaveLength(1);
    expect(renderer.root.findAll((n) => String(n.props?.className || '').includes('driver-manager-a-telemetry-pill'))).toHaveLength(0);
    expect(renderer.root.findAll((n) => String(n.props?.className || '').includes('driver-manager-bulkbar'))).toHaveLength(0);

    // Known database drivers render official database icon assets in both list rail and detail summary header.
    const hiveIconBadges = renderer.root.findAllByProps({ 'data-driver-icon': 'hive' });
    expect(hiveIconBadges).toHaveLength(2);
    const hiveImages = hiveIconBadges.map((badge) => badge.findByType('img'));
    expect(hiveImages.every((img) => Boolean(img.props.src))).toBe(true);

    // Redundant upper amber update banner is omitted in embedded mode; dismiss action lives inline beside Runtime Status.
    expect(renderer.root.findAll((n) => String(n.props?.className || '').includes('driver-manager-update-note'))).toHaveLength(0);
    const runtimeInline = renderer.root.findByProps({ className: 'driver-manager-a-runtime-inline' });
    expect(textContent(runtimeInline)).toContain('需更新组件');
    expect(textContent(runtimeInline)).not.toContain('已安装 ·');
    expect(textContent(runtimeInline)).toContain('不再提示此版本');
    // Remove and single-driver local install buttons are surfaced directly beside reinstall (no single-item overflow menu).
    const summaryActions = renderer.root.findByProps({ className: 'driver-manager-a-summary-actions' });
    expect(textContent(summaryActions)).toContain('重装驱动');
    expect(textContent(summaryActions)).toContain('本地安装');
    expect(textContent(summaryActions)).toContain('移除');
    expect(renderer.root.findAll((n) => String(n.props?.className || '').includes('driver-manager-a-more-btn'))).toHaveLength(0);

    const content = textContent(renderer.toJSON());
    // Unknown driver without a DB icon asset still falls back gracefully to a 2-letter monogram.
    expect(content).toContain('UC');
    expect(content).toContain('批量与离线');
    expect(content).toContain('重装更新 (1)');
    expect(content).toContain('本地文件与路径');
    expect(content).toContain('/Users/dev/.gonavi/drivers/hive');
    expect(content).toContain('/Users/dev/.gonavi/drivers/hive/hive-driver-agent');
    expect(content).toContain('操作日志');
    expect(content).toContain('清空');
  });
});
