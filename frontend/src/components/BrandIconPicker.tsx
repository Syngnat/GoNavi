import React from 'react';
import { Skeleton } from 'antd';
import {
  BUNDLED_BRAND_ICON_ZOOM,
  BRAND_ICONS,
  RIBBON_TILE_ART_FRACTION,
  isBrandAssetLoaded,
  previewBrandAssetKeys,
  resolveBrandIconSrc,
  type BrandIconId,
} from '../brand/brandIcons';
import { ensureBrandAssets, getBrandAssetsRevision, subscribeBrandAssets } from '../brand/brandAssetLoader';

type BrandIconPickerProps = {
  value: string;
  onChange: (id: BrandIconId) => void;
  darkMode?: boolean;
  accentColor?: string;
  ariaLabel?: string;
};

export default function BrandIconPicker({ value, onChange, darkMode = false, accentColor = '#16a34a', ariaLabel = 'GoNavi brand icon' }: BrandIconPickerProps) {
  const border = darkMode ? 'rgba(255,255,255,0.12)' : 'rgba(16,24,40,0.12)';
  const muted = darkMode ? 'rgba(255,255,255,0.55)' : 'rgba(16,24,40,0.55)';
  const title = darkMode ? 'rgba(255,255,255,0.88)' : 'rgba(16,24,40,0.88)';
  const [previewSettled, setPreviewSettled] = React.useState(false);
  // 吉祥物预览图不随安装包内嵌：打开选择器时按需拉取并缓存，到达后随加载修订号重绘。
  React.useSyncExternalStore(subscribeBrandAssets, getBrandAssetsRevision);
  React.useEffect(() => {
    let active = true;
    void ensureBrandAssets(previewBrandAssetKeys()).finally(() => {
      if (active) setPreviewSettled(true);
    });
    return () => {
      active = false;
    };
  }, []);

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))',
        columnGap: 14,
        rowGap: 0,
        borderTop: `1px solid ${border}`,
      }}
    >
      {BRAND_ICONS.map((item, itemIndex) => {
        const active = value === item.id;
        // The bundled dark-tile icon shares the mascot-style preview (white
        // backing sized to the ribbon tile fraction) even though it must not
        // carry the mascot flag: on macOS that flag drives the white tile
        // base behind the Apple grid, which a dark tile must not get.
        const usesBundledPreview = item.mascot === true || item.bundled === true;
        // 吉祥物资源未就绪时渲染中性骨架，而不是 GN 深色兜底 SVG——
        // 深色剪影会在资源到达后突变为白底真图，观感像图标坏掉了。
        // bundled 资源随包分发，视为始终就绪。
        const previewReady = item.bundled === true || isBrandAssetLoaded(item.id) || previewSettled;
        return (
          <button
            key={item.id}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(item.id)}
            onKeyDown={(event) => {
              if (!['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
                return;
              }
              event.preventDefault();
              const nextIndex = event.key === 'Home'
                ? 0
                : event.key === 'End'
                  ? BRAND_ICONS.length - 1
                  : event.key === 'ArrowRight' || event.key === 'ArrowDown'
                    ? (itemIndex + 1) % BRAND_ICONS.length
                    : (itemIndex - 1 + BRAND_ICONS.length) % BRAND_ICONS.length;
              onChange(BRAND_ICONS[nextIndex].id);
              const radios = event.currentTarget.parentElement?.querySelectorAll<HTMLElement>('[role="radio"]');
              radios?.[nextIndex]?.focus();
            }}
            style={{
              appearance: 'none',
              cursor: 'pointer',
              border: 'none',
              borderLeft: `3px solid ${active ? accentColor : 'transparent'}`,
              borderBottom: `1px solid ${border}`,
              background: active ? (darkMode ? 'rgba(34,197,94,0.12)' : 'rgba(34,197,94,0.08)') : 'transparent',
              borderRadius: 0,
              padding: '9px 10px',
              display: 'flex',
              flexDirection: 'row',
              alignItems: 'center',
              gap: 12,
              boxShadow: 'none',
              transition: 'border-color 120ms ease, background-color 120ms ease',
              overflow: 'visible',
              color: title,
              textAlign: 'left',
            }}
          >
            {/* Keep legacy mascot previews on the lossless 0.9.7 artwork. */}
            <div
              style={{
                width: 56,
                height: 56,
                flex: '0 0 56px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                overflow: 'visible',
                background: 'transparent',
                border: 'none',
                borderRadius: 12,
                boxShadow: 'none',
              }}
            >
              {usesBundledPreview ? (
                // The ribbon SVGs frame their tile at ~80% of the canvas; size
                // the mascot's white tile to the same fraction and crop the
                // artwork's white margins so both read as the same tile size.
                <div
                  style={{
                    width: `${RIBBON_TILE_ART_FRACTION * 100}%`,
                    height: `${RIBBON_TILE_ART_FRACTION * 100}%`,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    background: '#fff',
                    borderRadius: 9,
                    overflow: 'hidden',
                    boxShadow: `0 0 0 1px ${border}`,
                  }}
                >
                  {previewReady ? (
                    <img
                      src={resolveBrandIconSrc(item.id)}
                      alt={item.titleZh}
                      style={{
                        maxWidth: 'none',
                        maxHeight: 'none',
                        width: `${BUNDLED_BRAND_ICON_ZOOM * 100}%`,
                        height: `${BUNDLED_BRAND_ICON_ZOOM * 100}%`,
                        objectFit: 'cover',
                        display: 'block',
                      }}
                      draggable={false}
                    />
                  ) : (
                    <Skeleton.Node active style={{ width: '100%', height: '100%' }} />
                  )}
                </div>
              ) : (
                previewReady ? (
                  <img
                    src={resolveBrandIconSrc(item.id)}
                    alt={item.titleZh}
                    style={{
                      width: '100%',
                      height: '100%',
                      objectFit: 'cover',
                      borderRadius: 12,
                      display: 'block',
                    }}
                    draggable={false}
                  />
                ) : (
                  <Skeleton.Node active style={{ width: '100%', height: '100%', borderRadius: 12 }} />
                )
              )}
            </div>
            <div style={{ textAlign: 'left', minWidth: 0, flex: 1 }}>
              <div style={{ fontSize: 'var(--gn-font-size-sm, 12px)', fontWeight: 700, color: title }}>
                #{item.id} {item.titleZh}
              </div>
              <div
                style={{
                  fontSize: 'var(--gn-font-size-xs, 11px)',
                  color: muted,
                  marginTop: 2,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
                title={item.titleEn}
              >
                {item.titleEn}
              </div>
            </div>
          </button>
        );
      })}
    </div>
  );
}
