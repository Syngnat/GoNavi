import { message, theme } from 'antd';
import { useCallback, useEffect, useState } from 'react';
import { useI18n } from '../i18n/provider';
import { useStore } from '../store';
import type { TabData } from '../types';
import {
  DOWNLOAD_SOURCE_CHANGED_EVENT,
  normalizeDownloadSource,
  notifyDownloadSourceChanged,
  requestGlobalProxySettings,
  type DownloadSourceId,
} from '../utils/driverManagerTab';
import DriverManagerModal from './DriverManagerModal';
import DownloadSourceSelect from './DownloadSourceSelect';
import './DriverManagerWorkbench.css';

interface DriverManagerWorkbenchProps {
  tab: TabData;
  isActive?: boolean;
  onRequestClose?: () => void;
}

export default function DriverManagerWorkbench({
  tab,
  isActive = true,
  onRequestClose,
}: DriverManagerWorkbenchProps) {
  const { t } = useI18n();
  const { token } = theme.useToken();
  const closeTab = useStore((state) => state.closeTab);
  const darkMode = useStore((state) => state.theme === 'dark');
  const [downloadSource, setDownloadSource] = useState<DownloadSourceId>('aliyun');
  const [downloadSourceSwitching, setDownloadSourceSwitching] = useState(false);
  const loadDownloadSource = useCallback(async () => {
    const backendApp = (window as any).go?.app?.App;
    if (typeof backendApp?.GetDownloadSourceConfig !== 'function') return;
    try {
      const result = await backendApp.GetDownloadSourceConfig();
      setDownloadSource(normalizeDownloadSource(result?.source));
    } catch (error) {
      console.warn('Failed to load download source preference in driver workbench', error);
    }
  }, []);

  useEffect(() => {
    if (isActive) void loadDownloadSource();
  }, [isActive, loadDownloadSource]);

  useEffect(() => {
    const handleDownloadSourceChanged = (event: Event) => {
      setDownloadSource(normalizeDownloadSource((event as CustomEvent<{ source?: unknown }>).detail?.source));
    };
    const handleWindowFocus = () => void loadDownloadSource();
    window.addEventListener(DOWNLOAD_SOURCE_CHANGED_EVENT, handleDownloadSourceChanged);
    window.addEventListener('focus', handleWindowFocus);
    return () => {
      window.removeEventListener(DOWNLOAD_SOURCE_CHANGED_EVENT, handleDownloadSourceChanged);
      window.removeEventListener('focus', handleWindowFocus);
    };
  }, [loadDownloadSource]);

  const handleSelectDownloadSource = useCallback(async (value: DownloadSourceId) => {
    if (downloadSourceSwitching) return;
    const nextSource = normalizeDownloadSource(value);
    const previousSource = downloadSource;
    setDownloadSource(nextSource);
    notifyDownloadSourceChanged(nextSource);
    const backendApp = (window as any).go?.app?.App;
    if (typeof backendApp?.SaveDownloadSourceConfig !== 'function') {
      return;
    }

    setDownloadSourceSwitching(true);
    try {
      const result = await backendApp.SaveDownloadSourceConfig(nextSource);
      const savedSource = normalizeDownloadSource(result?.source ?? nextSource);
      setDownloadSource(savedSource);
      notifyDownloadSourceChanged(savedSource);
      void message.success(t('app.download_source.message.saved'));
    } catch (error) {
      setDownloadSource(previousSource);
      notifyDownloadSourceChanged(previousSource);
      void message.error(error instanceof Error ? error.message : t('app.download_source.message.save_failed'));
    } finally {
      setDownloadSourceSwitching(false);
    }
  }, [downloadSource, downloadSourceSwitching, t]);

  const workbenchStyle = {
    '--driver-manager-workbench-surface': token.colorBgContainer,
    '--driver-manager-workbench-text': token.colorText,
    '--driver-manager-workbench-muted': token.colorTextSecondary,
    '--driver-manager-workbench-primary': token.colorPrimary,
  } as React.CSSProperties;

  const headerMirrorControl = (
    <DownloadSourceSelect
      className="preview-settings-source-select"
      value={downloadSource}
      darkMode={darkMode}
      saving={downloadSourceSwitching}
      onChange={(source) => void handleSelectDownloadSource(source)}
      size="small"
    />
  );

  return (
    <main
      className="gn-driver-manager-workbench"
      style={workbenchStyle}
      aria-labelledby="driver-manager-workbench-title"
    >
      <section className="preview-settings">
        <div className="gn-driver-manager-workbench-content">
          <DriverManagerModal
            embedded
            open={isActive}
            onClose={() => (onRequestClose ? onRequestClose() : closeTab(tab.id))}
            onOpenGlobalProxySettings={requestGlobalProxySettings}
            onChangeDownloadSource={(source) => void handleSelectDownloadSource(source)}
            downloadSourceSwitching={downloadSourceSwitching}
            downloadSource={downloadSource}
            headerMirrorControl={headerMirrorControl}
          />
        </div>
      </section>
    </main>
  );
}
