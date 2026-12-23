import { FolderOpenOutlined } from '@ant-design/icons';
import { Tooltip } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { t } from '../../i18n';

export interface DriverPathFieldProps {
  label: string;
  path: string;
  onOpenFolder?: () => void;
}

const CopyGlyph = () => (
  <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <rect x="5.25" y="5.25" width="8.5" height="8.5" rx="1.6" stroke="currentColor" strokeWidth="1.4" />
    <path d="M10.75 5.25V3.4C10.75 2.76 10.24 2.25 9.6 2.25H3.4C2.76 2.25 2.25 2.76 2.25 3.4V9.6C2.25 10.24 2.76 10.75 3.4 10.75H5.25" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
  </svg>
);

const CheckGlyph = () => (
  <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <path d="M3.25 8.5L6.5 11.75L12.75 4.75" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

let lastCopiedAnnouncement = '';

// Monospace path display with accessible one-click copy and optional folder-open action.
export const DriverPathField = ({
  label,
  path,
  onOpenFolder,
}: DriverPathFieldProps) => {
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [announcement, setAnnouncement] = useState('');
  const resetTimerRef = useRef<number | null>(null);

  useEffect(() => () => {
    if (resetTimerRef.current !== null) {
      window.clearTimeout(resetTimerRef.current);
    }
  }, []);

  const handleCopy = async () => {
    const value = String(path || '').trim();
    if (!value) return;
    if (resetTimerRef.current !== null) {
      window.clearTimeout(resetTimerRef.current);
    }
    let copied = false;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
        copied = true;
      }
    } catch {
      copied = false;
    }
    setCopyState(copied ? 'copied' : 'failed');
    let nextMessage = copied ? t('driver_manager.detail.path_copied') : t('driver_manager.detail.copy_path');
    if (nextMessage === lastCopiedAnnouncement) {
      nextMessage += '\u00A0';
    }
    lastCopiedAnnouncement = nextMessage;
    setAnnouncement(nextMessage);
    resetTimerRef.current = window.setTimeout(() => {
      setCopyState('idle');
      setAnnouncement('');
      resetTimerRef.current = null;
    }, 1800);
  };

  const copyLabel = copyState === 'copied'
    ? t('driver_manager.detail.path_copied')
    : t('driver_manager.detail.copy_path');

  return (
    <div className="driver-manager-path-row">
      <span className="driver-manager-path-label">{label}</span>
      <div className="driver-manager-path-box">
        <code className="driver-manager-path-code" title={path}>{path}</code>
        <span className="driver-manager-path-actions">
          <Tooltip title={copyLabel}>
            <button
              type="button"
              className="driver-manager-path-icon-btn"
              data-copied={copyState === 'copied' ? 'true' : undefined}
              aria-label={`${copyLabel}: ${label}`}
              onClick={() => { void handleCopy(); }}
            >
              {copyState === 'copied' ? <CheckGlyph /> : <CopyGlyph />}
            </button>
          </Tooltip>
          {onOpenFolder ? (
            <Tooltip title={t('driver.modal.toolbar.openDirectory')}>
              <button
                type="button"
                className="driver-manager-path-icon-btn"
                aria-label={t('driver.modal.toolbar.openDirectory')}
                onClick={onOpenFolder}
              >
                <FolderOpenOutlined />
              </button>
            </Tooltip>
          ) : null}
          <span className="driver-manager-sr-only" role="status">{announcement}</span>
        </span>
      </div>
    </div>
  );
};
