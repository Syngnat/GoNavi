// PostCSS plugin that inserts a Chromium 109-safe fallback declaration before
// every CSS declaration using `color-mix(...)` (which requires Chromium 111+).
// Modern browsers (>= Chrome 111, Safari 16.2+, Firefox 113+) override the
// fallback with the following `color-mix(...)` line; WebView2 109 on Windows 7
// ignores the unsupported `color-mix(...)` line and renders the fallback cleanly.

const SEMANTIC_TOKEN_RGB = [
  ['danger', [239, 68, 68]],
  ['error', [239, 68, 68]],
  ['warn', [245, 158, 11]],
  ['success', [34, 197, 94]],
  ['status-connected', [34, 197, 94]],
  ['info', [59, 130, 246]],
  ['accent', [22, 119, 255]],
  ['fg', [148, 163, 184]],
  ['text', [148, 163, 184]],
  ['br', [148, 163, 184]],
  ['border', [148, 163, 184]],
  ['bg', [148, 163, 184]],
];

const parseHexColor = (raw) => {
  const hex = raw.trim().replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(hex)) {
    return [
      parseInt(hex[0] + hex[0], 16),
      parseInt(hex[1] + hex[1], 16),
      parseInt(hex[2] + hex[2], 16),
      1,
    ];
  }
  if (/^[0-9a-f]{4}$/i.test(hex)) {
    return [
      parseInt(hex[0] + hex[0], 16),
      parseInt(hex[1] + hex[1], 16),
      parseInt(hex[2] + hex[2], 16),
      parseInt(hex[3] + hex[3], 16) / 255,
    ];
  }
  if (/^[0-9a-f]{6}$/i.test(hex)) {
    return [
      parseInt(hex.slice(0, 2), 16),
      parseInt(hex.slice(2, 4), 16),
      parseInt(hex.slice(4, 6), 16),
      1,
    ];
  }
  if (/^[0-9a-f]{8}$/i.test(hex)) {
    return [
      parseInt(hex.slice(0, 2), 16),
      parseInt(hex.slice(2, 4), 16),
      parseInt(hex.slice(4, 6), 16),
      parseInt(hex.slice(6, 8), 16) / 255,
    ];
  }
  return null;
};

const parseRgbColor = (raw) => {
  const match = raw.trim().match(/^rgba?\(\s*([0-9.]+)\s*[,\s]\s*([0-9.]+)\s*[,\s]\s*([0-9.]+)(?:\s*[,/]\s*([0-9.]+%?))?\s*\)$/i);
  if (!match) return null;
  let alpha = 1;
  if (match[4] !== undefined) {
    alpha = match[4].endsWith('%') ? parseFloat(match[4]) / 100 : parseFloat(match[4]);
  }
  return [
    Math.min(255, Math.max(0, Math.round(parseFloat(match[1])))),
    Math.min(255, Math.max(0, Math.round(parseFloat(match[2])))),
    Math.min(255, Math.max(0, Math.round(parseFloat(match[3])))),
    Math.min(1, Math.max(0, Number.isFinite(alpha) ? alpha : 1)),
  ];
};

const parseStaticColor = (raw) => {
  const trimmed = raw.trim();
  if (/^transparent$/i.test(trimmed)) return [0, 0, 0, 0];
  if (/^white$/i.test(trimmed)) return [255, 255, 255, 1];
  if (/^black$/i.test(trimmed)) return [0, 0, 0, 1];
  if (trimmed.startsWith('#')) return parseHexColor(trimmed);
  if (/^rgba?\(/i.test(trimmed)) return parseRgbColor(trimmed);
  return null;
};

const formatRgba = (r, g, b, a) => {
  const alpha = Math.round(Math.min(1, Math.max(0, a)) * 1000) / 1000;
  return `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${alpha})`;
};

// Splits top-level comma-separated arguments respecting nested parentheses.
const splitTopLevelComma = (text) => {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '(') depth += 1;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (ch === ',' && depth === 0) {
      parts.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(text.slice(start).trim());
  return parts;
};

const parseMixOperand = (operand) => {
  const trimmed = operand.trim();
  const trailingPct = trimmed.match(/^(.*?)\s+([0-9.]+)%$/);
  if (trailingPct) {
    return { colorExpr: trailingPct[1].trim(), pct: parseFloat(trailingPct[2]) };
  }
  const leadingPct = trimmed.match(/^([0-9.]+)%\s+(.*)$/);
  if (leadingPct) {
    return { colorExpr: leadingPct[2].trim(), pct: parseFloat(leadingPct[1]) };
  }
  return { colorExpr: trimmed, pct: null };
};

const extractVarFallbackStaticColor = (expr) => {
  const match = expr.trim().match(/^var\(\s*(--[a-zA-Z0-9_-]+)\s*(?:,\s*(.*))?\)$/);
  if (!match) return null;
  const varName = match[1].toLowerCase();
  const fallbackExpr = match[2]?.trim();
  if (fallbackExpr) {
    const direct = parseStaticColor(fallbackExpr);
    if (direct) return direct;
    // Handle nested var(--a, var(--b, #fff))
    const nested = extractVarFallbackStaticColor(fallbackExpr);
    if (nested) return nested;
  }
  for (const [token, rgb] of SEMANTIC_TOKEN_RGB) {
    if (varName.includes(token)) {
      return [rgb[0], rgb[1], rgb[2], 1];
    }
  }
  return [148, 163, 184, 1];
};

const resolveSingleColorMix = (innerArgs) => {
  const parts = splitTopLevelComma(innerArgs);
  if (parts.length < 3) return null;

  const first = parseMixOperand(parts[1]);
  const second = parseMixOperand(parts[2]);

  let w1 = first.pct;
  let w2 = second.pct;
  if (w1 === null && w2 === null) {
    w1 = 50;
    w2 = 50;
  } else if (w1 === null) {
    w1 = Math.max(0, 100 - w2);
  } else if (w2 === null) {
    w2 = Math.max(0, 100 - w1);
  }
  const total = w1 + w2;
  const r1 = total > 0 ? w1 / total : 0.5;
  const r2 = total > 0 ? w2 / total : 0.5;

  const c1 = parseStaticColor(first.colorExpr);
  const c2 = parseStaticColor(second.colorExpr);

  // Both static colors -> exact sRGB premultiplied mix.
  if (c1 && c2) {
    const outA = c1[3] * r1 + c2[3] * r2;
    if (outA <= 0.001) return 'transparent';
    const outR = (c1[0] * c1[3] * r1 + c2[0] * c2[3] * r2) / outA;
    const outG = (c1[1] * c1[3] * r1 + c2[1] * c2[3] * r2) / outA;
    const outB = (c1[2] * c1[3] * r1 + c2[2] * c2[3] * r2) / outA;
    return formatRgba(outR, outG, outB, outA);
  }

  const isFirstTransparent = /^transparent$/i.test(first.colorExpr);
  const isSecondTransparent = /^transparent$/i.test(second.colorExpr);

  if (isFirstTransparent !== isSecondTransparent) {
    const activeExpr = isFirstTransparent ? second.colorExpr : first.colorExpr;
    const activeRatio = isFirstTransparent ? r2 : r1;
    // High-opacity mixes (e.g. panel background 90%~96%) keep the theme CSS variable solid.
    if (activeRatio >= 0.75) {
      return activeExpr;
    }
    const staticRgb = parseStaticColor(activeExpr) || extractVarFallbackStaticColor(activeExpr);
    if (staticRgb) {
      return formatRgba(staticRgb[0], staticRgb[1], staticRgb[2], staticRgb[3] * activeRatio);
    }
    return activeExpr;
  }

  // Two non-transparent colors (at least one dynamic CSS var): pick dominant operand.
  return r1 >= r2 ? first.colorExpr : second.colorExpr;
};

export const replaceColorMixInValue = (value) => {
  if (typeof value !== 'string' || !value.includes('color-mix(')) {
    return null;
  }

  let out = '';
  let cursor = 0;
  let replaced = false;

  while (cursor < value.length) {
    const idx = value.indexOf('color-mix(', cursor);
    if (idx < 0) {
      out += value.slice(cursor);
      break;
    }
    out += value.slice(cursor, idx);
    let depth = 0;
    let end = -1;
    for (let i = idx + 'color-mix'.length; i < value.length; i += 1) {
      if (value[i] === '(') depth += 1;
      else if (value[i] === ')') {
        depth -= 1;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    if (end < 0) {
      return null;
    }
    const inner = value.slice(idx + 'color-mix('.length, end);
    const resolved = resolveSingleColorMix(inner);
    if (!resolved || resolved.includes('color-mix(')) {
      return null;
    }
    out += resolved;
    replaced = true;
    cursor = end + 1;
  }

  return replaced ? out : null;
};

export default function postcssColorMixFallback() {
  return {
    postcssPlugin: 'gonavi-postcss-color-mix-fallback',
    Rule(rule, { AtRule, Rule }) {
      if (rule.parent?.type === 'atrule' && rule.parent.name === 'supports' && rule.parent.params.includes('color-mix(')) {
        return;
      }

      const customPropUpgrades = [];

      rule.walkDecls((decl) => {
        if (!decl.value || !decl.value.includes('color-mix(')) {
          return;
        }
        const fallback = replaceColorMixInValue(decl.value);
        if (!fallback || fallback === decl.value) {
          return;
        }

        // CSS custom properties accept arbitrary token streams at parse time, so a
        // trailing `color-mix()` would override an earlier fallback and become IACVT
        // in Chromium 109. Guard custom-property upgrades behind `@supports` instead.
        if (decl.prop.startsWith('--')) {
          customPropUpgrades.push({
            prop: decl.prop,
            value: decl.value,
            important: decl.important,
          });
          decl.value = fallback;
          return;
        }

        const prev = decl.prev();
        if (prev && prev.type === 'decl' && prev.prop === decl.prop && !prev.value.includes('color-mix(')) {
          return;
        }
        decl.cloneBefore({ value: fallback });
      });

      if (customPropUpgrades.length > 0) {
        const supportsRule = new AtRule({
          name: 'supports',
          params: '(color: color-mix(in srgb, red 50%, blue))',
        });
        const clonedRule = new Rule({ selector: rule.selector });
        for (const item of customPropUpgrades) {
          clonedRule.append({
            prop: item.prop,
            value: item.value,
            important: item.important,
          });
        }
        supportsRule.append(clonedRule);
        rule.after(supportsRule);
      }
    },
  };
}
postcssColorMixFallback.postcss = true;
