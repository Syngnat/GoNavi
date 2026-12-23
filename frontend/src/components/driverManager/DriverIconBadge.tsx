import React, { useState } from 'react';
import { getDbIconAssetSrc, getDbIconContainerBg, hasDbIconAsset } from '../DatabaseIcons';
import { resolveDriverMonogram } from './driverMonogram';

const DRIVER_ICON_ALIASES: Record<string, string> = {
  doris: 'diros',
  postgresql: 'postgres',
  hiveserver2: 'hive',
  dm: 'dameng',
};

export const resolveDriverIconKey = (type: string): string => {
  const normalized = String(type || '').trim().toLowerCase();
  return DRIVER_ICON_ALIASES[normalized] || normalized;
};

export interface DriverIconBadgeProps {
  type: string;
  name?: string;
  size?: 'sm' | 'lg';
  tone?: 'ok' | 'warning' | 'idle' | 'error' | 'checking';
}

export const DriverIconBadge: React.FC<DriverIconBadgeProps> = ({
  type,
  name,
  size = 'sm',
  tone = 'idle',
}) => {
  const iconKey = resolveDriverIconKey(type);
  const hasAsset = Boolean(iconKey) && hasDbIconAsset(iconKey);
  const assetSrc = hasAsset ? getDbIconAssetSrc(iconKey) : '';
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  if (hasAsset && assetSrc && failedSrc !== assetSrc) {
    const containerBg = getDbIconContainerBg(iconKey);
    const normalizedBg = containerBg.trim().toLowerCase();
    const isDarkBg = normalizedBg !== '#ffffff' && normalizedBg !== '#fff';
    return (
      <span
        className={`driver-manager-icon-badge${size === 'lg' ? ' is-lg' : ''}${isDarkBg ? ' is-dark-bg' : ''}`}
        style={{ background: containerBg }}
        data-driver-icon={iconKey}
        aria-hidden="true"
      >
        <img
          className="driver-manager-icon-img"
          src={assetSrc}
          alt=""
          draggable={false}
          onError={() => setFailedSrc(assetSrc)}
        />
      </span>
    );
  }

  return (
    <span
      className={`driver-manager-monogram${size === 'lg' ? ' is-lg' : ''} is-tone-${tone}`}
      aria-hidden="true"
    >
      {resolveDriverMonogram(type, name)}
    </span>
  );
};
