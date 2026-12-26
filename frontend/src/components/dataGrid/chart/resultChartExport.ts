import { resultChartTheme } from './resultChartPalette';

export interface ResultChartExportOptions {
  darkMode?: boolean;
  fileName?: string;
  scale?: number;
}

const resolveSvgDimensions = (svg: SVGSVGElement): { width: number; height: number } => {
  const rect = typeof svg.getBoundingClientRect === 'function' ? svg.getBoundingClientRect() : null;
  const attrWidth = Number(svg.getAttribute('width')) || 0;
  const attrHeight = Number(svg.getAttribute('height')) || 0;
  const width = Math.max(320, Math.round(rect?.width || attrWidth || 640));
  const height = Math.max(200, Math.round(rect?.height || attrHeight || 360));
  return { width, height };
};

export const serializeResultChartSvg = (
  container: HTMLElement | null,
  darkMode = false,
): { svgMarkup: string; width: number; height: number } | null => {
  if (!container || typeof container.querySelector !== 'function') return null;
  const svg = (container.querySelector('svg.recharts-surface') ?? container.querySelector('svg')) as SVGSVGElement | null;
  if (!svg) return null;

  const { width, height } = resolveSvgDimensions(svg);
  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('width', String(width));
  clone.setAttribute('height', String(height));
  if (!clone.getAttribute('viewBox')) {
    clone.setAttribute('viewBox', `0 0 ${width} ${height}`);
  }

  const theme = resultChartTheme(darkMode);
  if (typeof document !== 'undefined' && typeof document.createElementNS === 'function') {
    const bgRect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    bgRect.setAttribute('x', '0');
    bgRect.setAttribute('y', '0');
    bgRect.setAttribute('width', String(width));
    bgRect.setAttribute('height', String(height));
    bgRect.setAttribute('fill', theme.surface);
    clone.insertBefore(bgRect, clone.firstChild);
  }

  const serializer = typeof XMLSerializer !== 'undefined' ? new XMLSerializer() : null;
  const svgMarkup = serializer ? serializer.serializeToString(clone) : clone.outerHTML;
  return svgMarkup ? { svgMarkup, width, height } : null;
};

const triggerBlobDownload = (blob: Blob, fileName: string): void => {
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function' || typeof document === 'undefined') {
    return;
  }
  const url = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileName;
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
  } finally {
    globalThis.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
};

const sanitizeBaseFileName = (raw?: string): string => {
  const cleaned = String(raw || 'gonavi-chart').trim().replace(/[^a-zA-Z0-9._-]+/gu, '-').replace(/^-+|-+$/gu, '');
  return cleaned || 'gonavi-chart';
};

export const exportResultChartAsSvg = (
  container: HTMLElement | null,
  options: ResultChartExportOptions = {},
): boolean => {
  const serialized = serializeResultChartSvg(container, Boolean(options.darkMode));
  if (!serialized) return false;
  const blob = new Blob([serialized.svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
  triggerBlobDownload(blob, `${sanitizeBaseFileName(options.fileName)}.svg`);
  return true;
};

export const exportResultChartAsPng = async (
  container: HTMLElement | null,
  options: ResultChartExportOptions = {},
): Promise<boolean> => {
  const serialized = serializeResultChartSvg(container, Boolean(options.darkMode));
  if (!serialized || typeof document === 'undefined' || typeof Image === 'undefined') {
    return false;
  }
  const scale = Math.max(1, Math.min(4, Number(options.scale) || 2));
  const svgBlob = new Blob([serialized.svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
  const svgUrl = URL.createObjectURL(svgBlob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Failed to rasterize chart SVG'));
      image.src = svgUrl;
    });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(serialized.width * scale);
    canvas.height = Math.round(serialized.height * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) return false;
    ctx.scale(scale, scale);
    ctx.drawImage(img, 0, 0, serialized.width, serialized.height);
    const pngBlob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!pngBlob) return false;
    triggerBlobDownload(pngBlob, `${sanitizeBaseFileName(options.fileName)}.png`);
    return true;
  } finally {
    URL.revokeObjectURL(svgUrl);
  }
};
