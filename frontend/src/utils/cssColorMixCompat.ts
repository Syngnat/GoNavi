// Chromium 109 (WebView2 109 on Windows 7) does not support CSS `color-mix()`
// (introduced in Chromium 111). This helper keeps modern browsers untouched
// while downgrading runtime-injected theme/table CSS on Chromium 109 so
// custom properties never become IACVT (invalid at computed-value time).

export const supportsCssColorMix = (
  cssObj: { supports?: (prop: string, val: string) => boolean } | undefined = (
    typeof CSS === 'undefined' ? undefined : CSS
  ),
): boolean => {
  if (!cssObj || typeof cssObj.supports !== 'function') {
    return true;
  }
  try {
    return cssObj.supports('color', 'color-mix(in srgb, red 50%, blue)');
  } catch {
    return true;
  }
};

export const downgradeRuntimeColorMixCss = (
  cssText: string,
  supported: boolean = supportsCssColorMix(),
): string => {
  if (supported || !cssText || !cssText.includes('color-mix(')) {
    return cssText;
  }

  // Built-in preset themes wrap solid hex/rgb colors with window opacity:
  // color-mix(in srgb, #1b1d21 var(--gn-window-opacity-percent, 100%), transparent)
  // On Chromium 109, fall back to the base opaque color so surfaces never turn transparent.
  let out = cssText.replace(
    /color-mix\(\s*in\s+srgb\s*,\s*([^,()]+?)\s+var\(--gn-window-opacity-percent[^)]*\)\s*,\s*transparent\s*\)/gi,
    (_match, baseColor: string) => baseColor.trim(),
  );

  // Also downgrade simple status/accent box-shadow or background tints in preset themes.
  out = out.replace(
    /color-mix\(\s*in\s+srgb\s*,\s*var\(--gn-status-connected[^)]*\)\s+([0-9.]+)%\s*,\s*transparent\s*\)/gi,
    (_match, pct: string) => `rgba(34, 197, 94, ${Math.min(1, Math.max(0, Number(pct) / 100))})`,
  );

  return out;
};
