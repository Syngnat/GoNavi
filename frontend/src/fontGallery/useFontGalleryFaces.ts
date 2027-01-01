import { useEffect } from 'react';
import { getFontGalleryAdapter } from './adapter';
import { injectDownloadedFontFaces } from './faces';
import { FONT_GALLERY_CHANGED } from './types';
import { scheduleAfterStartupPaint } from '../utils/postStartupWork';

export function useFontGalleryFaces(): void {
  useEffect(() => {
    let cancelled = false;
    let revision = 0;
    const apply = async () => {
      const current = ++revision;
      try {
        const state = await getFontGalleryAdapter().status();
        if (!cancelled && revision === current) injectDownloadedFontFaces(state.installed);
      } catch {
        if (!cancelled && revision === current) injectDownloadedFontFaces([]);
      }
    };
    let cancelInitialLoad: (() => void) | null = null;
    cancelInitialLoad = scheduleAfterStartupPaint(() => {
      cancelInitialLoad = null;
      void apply();
    });
    const onChange = () => {
      cancelInitialLoad?.();
      cancelInitialLoad = null;
      void apply();
    };
    window.addEventListener(FONT_GALLERY_CHANGED, onChange);
    return () => {
      cancelled = true;
      cancelInitialLoad?.();
      window.removeEventListener(FONT_GALLERY_CHANGED, onChange);
    };
  }, []);
}
