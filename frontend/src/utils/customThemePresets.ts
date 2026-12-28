import {
  CUSTOM_THEME_SCHEMA_VERSION,
  resolveActiveCustomTheme,
  type CustomThemeDefinition,
} from './customTheme';

type BuiltinThemePalette = {
  mode: 'light' | 'dark';
  app: string;
  chrome: string;
  panel: string;
  panel2: string;
  input: string;
  hover: string;
  active: string;
  selected: string;
  fg1: string;
  fg2: string;
  fg3: string;
  fg4: string;
  fg5: string;
  border1: string;
  border2: string;
  border3: string;
  accent: string;
  accent2: string;
  accentSoft: string;
  accentSoftHover: string;
  accentOutline: string;
  onAccent: string;
  info: string;
  infoSoft: string;
  onInfo: string;
  warn: string;
  warnSoft: string;
  danger: string;
  dangerStrong: string;
  dangerHover: string;
  onDanger: string;
  purple: string;
  purpleSoft: string;
  shadowSm: string;
  shadowMd: string;
  shadowLg: string;
  shadowCard: string;
  kbdBg: string;
  kbdFg: string;
  /**
   * 标题栏 / 工具条彩色图标的核心色（见 titlebarIconTokens.css）。
   * 刻意选用与主题强调色色相拉开的高饱和色，让图标在低饱和的主题底色上一眼可辨。
   */
  icons: {
    primary: string;
    accent: string;
    badge: string;
    warm: string;
  };
};

export type BuiltinCustomThemePreset = CustomThemeDefinition & {
  kind: 'builtin';
  nameKey: string;
  descriptionKey: string;
  badgeKey?: string;
  preview: {
    app: string;
    chrome: string;
    panel: string;
    text: string;
    muted: string;
    accent: string;
  };
};

const BUILTIN_THEME_REVISION = 2026090604;

/**
 * 主要操作按钮交互态的派生比例（强调色占比，其余混入面板底色）。
 *
 * 原先 --gn-ant-primary-hover 与 --gn-ant-primary-active 都直接取 palette.accent2，
 * 二者取值完全相同，因此 hover 与按下态在视觉上无任何区别；而 accent2 本身又是 accent 的
 * 近邻色（内置主题的强调色刻意低饱和），实测 base→hover 对比度仅 1.05–1.29，
 * 其中 Deep Ocean 的 accent2 甚至比 accent 更亮（调色板方向反了），几乎完全看不出状态变化。
 *
 * 改为按固定比例混合派生「逐级加深」的三态：与调色板自身的取值无关，
 * 因此内置主题与用户自定义主题都能得到一致可辨的三态。
 * 实测深色主题下 base→hover 1.31–1.39、hover→active 1.43–1.55，
 * 且强调色占比不低于 60%，色相仍可辨认。
 *
 * 混合锚点必须按模式区分，否则方向会反：
 *   - 深色主题的面板底色比强调色更暗，向面板混合即加深，且能留在主题自身的色系里；
 *   - 浅色主题的面板底色比强调色更亮（如 warm-paper 的 #fffcf5 vs accent #2d7864），
 *     向面板混合会把按钮**冲淡**、与页面对比更弱，看起来像被禁用。
 *     浅色主题改为向纯黑混合：其 fg1 与 accent 都偏深（#292722 vs #2d7864），
 *     用 fg1 作锚点亮度变化太小（base→hover 仅 1.19–1.22，仍不达阈值），
 *     纯黑可得 1.35 / 1.45，与深色主题的 1.31 / 1.43 观感一致。
 */
const ACCENT_HOVER_RATIO = 0.82;
const ACCENT_ACTIVE_RATIO = 0.60;

/** accentStateAnchor 返回让强调色「加深」的混合锚点。 */
const accentStateAnchor = (palette: BuiltinThemePalette): string => (
  palette.mode === 'light' ? '#000000' : palette.panel
);

const parseHexColor = (value: string): [number, number, number] | null => {
  const text = value.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(text)) {
    return null;
  }
  return [
    Number.parseInt(text.slice(0, 2), 16),
    Number.parseInt(text.slice(2, 4), 16),
    Number.parseInt(text.slice(4, 6), 16),
  ];
};

const channelLuminance = (channel: number): number => {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

/**
 * readableOnColor 按底色亮度挑选可读的前景色。
 *
 * warn 在各预设间跨度很大（浅色主题为 #9f5f1d 这类深琥珀，深色主题为 #ebcb8b 这类浅琥珀），
 * 固定用深色或白色都会在另一端失效，因此按相对亮度择优。
 */
const DARK_ON_COLOR = '#17130a';

const readableOnColor = (background: string): string => {
  const rgb = parseHexColor(background);
  if (!rgb) {
    return '#ffffff';
  }
  const relativeLuminance = (channels: [number, number, number]): number => (
    0.2126 * channelLuminance(channels[0])
    + 0.7152 * channelLuminance(channels[1])
    + 0.0722 * channelLuminance(channels[2])
  );
  const contrast = (a: number, b: number): number => {
    const [hi, lo] = a >= b ? [a, b] : [b, a];
    return (hi + 0.05) / (lo + 0.05);
  };

  const backgroundLuminance = relativeLuminance(rgb);
  const darkRgb = parseHexColor(DARK_ON_COLOR);
  const darkContrast = darkRgb
    ? contrast(backgroundLuminance, relativeLuminance(darkRgb))
    : 1;
  const whiteContrast = contrast(backgroundLuminance, 1);
  return darkContrast >= whiteContrast ? DARK_ON_COLOR : '#ffffff';
};

/**
 * badgeBackground 计算「按钮内计数徽标」的底色。
 *
 * 叠加方向必须跟随前景色，不能写死成半透明白：
 * warn 在浅色主题下是深琥珀（#9f5f1d），前景色随之取白，此时若把徽标底往白色叠加，
 * 白字只剩 2.65 的对比度；反之深色主题的浅琥珀底配深字，则必须往白色叠加。
 * 因此按前景色是深还是浅，决定徽标底往相反方向偏移。
 */
/**
 * 主操作按钮填充色的饱和度提升倍数。
 *
 * 内置主题的强调色刻意低饱和（Comfort Dark 仅 20%、Deep Ocean 28%），淡到接近灰蓝，
 * 填充在按钮上读起来"没有颜色"、不像可点的主操作。这里只提升**按钮填充**用的派生色，
 * 侧边栏高亮、文字、边框等仍用原 accent，保持主题整体的淡雅气质。
 *
 * 取 1.55：实测 4 个深色内置主题的饱和度提升到 31%–72%，同时对工具栏底的对比度仍 ≥6.0、
 * 标签可读性 ≥6.1；再往上（1.75）Midnight Navy 会到 82%，偏霓虹。
 *
 * 只对深色主题生效：浅色主题的强调色本身已有约 46% 饱和（如 warm-paper 的 #2d7864），
 * 不存在"淡到没颜色"的问题；对其提饱和反而会把白色标签的对比度从 4.5+ 压到 4.14，跌破 AA。
 */
const ACCENT_STRONG_SATURATION = 1.55;

const accentStrongSaturation = (palette: BuiltinThemePalette): number => (
  palette.mode === 'light' ? 1 : ACCENT_STRONG_SATURATION
);

const rgbToHsl = ([r, g, b]: [number, number, number]): [number, number, number] => {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const lightness = (max + min) / 2;
  if (max === min) {
    return [0, 0, lightness];
  }
  const delta = max - min;
  const saturation = delta / (1 - Math.abs(2 * lightness - 1));
  let hue: number;
  if (max === rn) {
    hue = ((gn - bn) / delta + (gn < bn ? 6 : 0)) * 60;
  } else if (max === gn) {
    hue = ((bn - rn) / delta + 2) * 60;
  } else {
    hue = ((rn - gn) / delta + 4) * 60;
  }
  return [hue, saturation, lightness];
};

const hslToHex = ([hue, saturation, lightness]: [number, number, number]): string => {
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const secondary = chroma * (1 - Math.abs(((hue / 60) % 2) - 1));
  const offset = lightness - chroma / 2;
  const sector = Math.floor(hue / 60) % 6;
  const table: [number, number, number][] = [
    [chroma, secondary, 0],
    [secondary, chroma, 0],
    [0, chroma, secondary],
    [0, secondary, chroma],
    [secondary, 0, chroma],
    [chroma, 0, secondary],
  ];
  const [r, g, b] = table[sector < 0 ? 0 : sector];
  const channel = (value: number): string => Math.max(0, Math.min(255, Math.round((value + offset) * 255)))
    .toString(16)
    .padStart(2, '0');
  return `#${channel(r)}${channel(g)}${channel(b)}`;
};

/** saturate 保持色相与明度，仅提升饱和度。 */
const saturate = (color: string, factor: number): string => {
  const rgb = parseHexColor(color);
  if (!rgb) {
    return color;
  }
  const [hue, saturation, lightness] = rgbToHsl(rgb);
  return hslToHex([hue, Math.min(1, saturation * factor), lightness]);
};

const badgeBackground = (base: string, onColor: string): string => {
  const rgb = parseHexColor(onColor);
  // 前景偏深时把徽标底往白色偏移，前景偏浅（白字）时往黑色偏移。
  const onIsDark = rgb
    ? 0.2126 * channelLuminance(rgb[0]) + 0.7152 * channelLuminance(rgb[1]) + 0.0722 * channelLuminance(rgb[2]) < 0.5
    : true;
  return mixHex(base, onIsDark ? '#ffffff' : '#000000', 0.65);
};

/** mixHex 按 ratio 保留 accent、其余混入 towards，返回十六进制。 */
const mixHex = (accent: string, towards: string, ratio: number): string => {
  const a = parseHexColor(accent);
  const b = parseHexColor(towards);
  if (!a || !b) {
    // 任一侧不是 6 位十六进制（例如被改成 rgba）时保持原值，避免产出非法颜色。
    return accent;
  }
  const channel = (index: number): string => {
    const mixed = Math.round(a[index] * ratio + b[index] * (1 - ratio));
    return Math.max(0, Math.min(255, mixed)).toString(16).padStart(2, '0');
  };
  return `#${channel(0)}${channel(1)}${channel(2)}`;
};

const withWindowOpacity = (color: string): string => (
  `color-mix(in srgb, ${color} var(--gn-window-opacity-percent, 100%), transparent)`
);

const readableDarkForeground = (level: 1 | 2 | 3 | 4 | 5): string => ({
  1: '#ffffff',
  2: '#f5f5f5',
  3: '#e6e6e6',
  4: '#d9d9d9',
  5: '#cccccc',
}[level]);

const themeForeground = (palette: BuiltinThemePalette, level: 1 | 2 | 3 | 4 | 5): string => (
  palette.mode === 'dark'
    ? readableDarkForeground(level)
    : palette[`fg${level}`]
);

const createBuiltinThemeCss = (id: string, palette: BuiltinThemePalette): string => `/* GoNavi built-in theme: ${id} */
body[data-custom-theme],
body[data-custom-theme][data-ui-version="v2"] {
  color-scheme: ${palette.mode};
  --gn-bg-app: ${withWindowOpacity(palette.app)};
  --gn-bg-chrome: ${withWindowOpacity(palette.chrome)};
  --gn-bg-titlebar: ${withWindowOpacity(palette.panel2)};
  --gn-bg-panel: ${withWindowOpacity(palette.panel)};
  --gn-bg-panel-2: ${withWindowOpacity(palette.panel2)};
  --gn-monaco-bg: var(--gn-bg-panel-2);
  --gn-bg-input: ${withWindowOpacity(palette.input)};
  --gn-bg-subtle: ${withWindowOpacity(palette.panel2)};
  --gn-bg-hover: ${palette.hover};
  --gn-bg-active: ${palette.active};
  --gn-bg-selected: ${palette.selected};

  --gn-fg-1: ${themeForeground(palette, 1)};
  --gn-fg-2: ${themeForeground(palette, 2)};
  --gn-fg-3: ${themeForeground(palette, 3)};
  --gn-fg-4: ${themeForeground(palette, 4)};
  --gn-fg-5: ${themeForeground(palette, 5)};
  --gn-text-muted: ${themeForeground(palette, 4)};

  --gn-br-1: ${palette.border1};
  --gn-br-2: ${palette.border2};
  --gn-br-3: ${palette.border3};

  --gn-accent: ${palette.accent};
  --gn-accent-2: ${palette.accent2};
  --gn-accent-soft: ${palette.accentSoft};
  --gn-accent-text: ${palette.accent};
  --gn-accent-fill: ${palette.accent};
  --gn-accent-fill-hover: ${palette.accent2};
  --gn-on-accent: ${palette.onAccent};
  --gn-focus-ring: ${palette.accentOutline};

  --gn-info: ${palette.info};
  --gn-info-soft: ${palette.infoSoft};
  --gn-on-info: ${palette.onInfo};
  --gn-warn: ${palette.warn};
  --gn-warn-soft: ${palette.warnSoft};
  --gn-danger: ${palette.danger};
  --gn-danger-strong: ${palette.dangerStrong};
  --gn-danger-strong-hover: ${palette.dangerHover};
  --gn-on-danger: ${palette.onDanger};
  --gn-status-connected: ${palette.mode === 'dark' ? '#4ade80' : '#157d3c'};
  --gn-purple: ${palette.purple};
  --gn-purple-soft: ${palette.purpleSoft};

  --gn-shadow-sm: ${palette.shadowSm};
  --gn-shadow-md: ${palette.shadowMd};
  --gn-shadow-lg: ${palette.shadowLg};
  --gn-shadow-card: ${palette.shadowCard};
  --gn-kbd-bg: ${palette.kbdBg};
  --gn-kbd-fg: ${palette.kbdFg};

  --gn-titlebar-icon-primary: ${palette.icons.primary};
  --gn-titlebar-icon-accent: ${palette.icons.accent};
  --gn-titlebar-icon-badge: ${palette.icons.badge};
  --gn-titlebar-icon-warm: ${palette.icons.warm};

  --gn-accent-hover: ${mixHex(palette.accent, accentStateAnchor(palette), ACCENT_HOVER_RATIO)};
  --gn-accent-active: ${mixHex(palette.accent, accentStateAnchor(palette), ACCENT_ACTIVE_RATIO)};

  /* 只给主操作按钮填充用的提饱和派生色；侧边栏高亮、文字、边框仍用原 accent。 */
  --gn-accent-strong: ${saturate(palette.accent, accentStrongSaturation(palette))};
  --gn-accent-strong-hover: ${mixHex(saturate(palette.accent, accentStrongSaturation(palette)), accentStateAnchor(palette), ACCENT_HOVER_RATIO)};
  --gn-accent-strong-active: ${mixHex(saturate(palette.accent, accentStrongSaturation(palette)), accentStateAnchor(palette), ACCENT_ACTIVE_RATIO)};

  /* 手动事务的「提交」按钮刻意不跟随主题强调色：待提交事务是需要用户显式决断的状态，
     若与普通主操作同色则无法区分（回滚已用 danger，提交用 warn 形成语义配对）。
     on-warn 按亮度择优，因为 warn 在各预设间跨度很大（#9f5f1d ~ #ebcb8b）。 */
  --gn-on-warn: ${readableOnColor(palette.warn)};
  --gn-warn-hover: ${mixHex(palette.warn, accentStateAnchor(palette), ACCENT_HOVER_RATIO)};
  --gn-warn-active: ${mixHex(palette.warn, accentStateAnchor(palette), ACCENT_ACTIVE_RATIO)};
  --gn-warn-badge-bg: ${badgeBackground(palette.warn, readableOnColor(palette.warn))};
  --gn-accent-badge-bg: ${badgeBackground(palette.accent, palette.onAccent)};

  --gn-ant-primary: ${palette.accent};
  --gn-ant-primary-hover: ${mixHex(palette.accent, accentStateAnchor(palette), ACCENT_HOVER_RATIO)};
  --gn-ant-primary-active: ${mixHex(palette.accent, accentStateAnchor(palette), ACCENT_ACTIVE_RATIO)};
  --gn-ant-primary-bg: ${palette.accentSoft};
  --gn-ant-primary-bg-hover: ${palette.accentSoftHover};
  --gn-ant-primary-border: ${palette.accent};
  --gn-ant-primary-border-hover: ${palette.accent2};
  --gn-ant-control-active-bg: ${palette.accentSoft};
  --gn-ant-control-active-hover-bg: ${palette.accentSoftHover};
  --gn-ant-control-outline: ${palette.accentOutline};
  --gn-ant-on-primary: ${palette.onAccent};

  --gn-explain-scan: ${palette.danger};
  --gn-explain-index-scan: ${palette.info};
  --gn-explain-index-only: ${palette.accent};
  --gn-explain-join: ${palette.info};
  --gn-explain-aggregate: ${palette.purple};
  --gn-explain-sort: ${palette.warn};
  --gn-explain-limit: ${palette.fg3};
  --gn-explain-filter: ${palette.fg3};
  --gn-explain-subquery: ${palette.purple};
  --gn-explain-materialize: ${palette.warn};
  --gn-explain-other: ${palette.fg4};
  --gn-explain-critical: ${palette.dangerStrong};
  --gn-explain-warning: ${palette.warn};
  --gn-explain-info: ${palette.info};
}

body[data-custom-theme] .gonavi-theme-settings,
body[data-custom-theme] .gonavi-custom-theme-manager.is-legacy {
  --gn-settings-fg: var(--gn-fg-1);
  --gn-settings-muted: var(--gn-fg-4);
  --gn-settings-line: var(--gn-br-2);
  --gn-settings-track: var(--gn-br-3);
  --gn-settings-chip-bg: var(--gn-bg-panel-2);
  --gn-settings-chip-fg: var(--gn-fg-2);
  --gn-settings-seg-bg: var(--gn-bg-panel-2);
  --gn-settings-seg-border: var(--gn-br-2);
  --gn-settings-seg-item: var(--gn-fg-4);
  --gn-settings-seg-selected-bg: var(--gn-bg-panel);
  --gn-settings-seg-selected-fg: var(--gn-fg-1);
  --gn-settings-seg-shadow: var(--gn-shadow-sm);
  --gn-settings-accent: var(--gn-accent-text, var(--gn-accent));
  --gn-settings-accent-soft: var(--gn-accent-soft);
  --gn-settings-accent-border: var(--gn-ant-primary-border);
  --gn-settings-card-bg: var(--gn-bg-panel);
}

body[data-custom-theme][data-ui-version="v2"] .ant-btn-primary:not(.ant-btn-dangerous):not(.gn-v2-query-transaction-commit-button):not(:disabled):not(.ant-btn-disabled) {
  color: var(--gn-toolbar-action-primary-fg, var(--gn-ant-on-primary, var(--gn-on-accent, #fff))) !important;
}

body[data-custom-theme][data-ui-version="v2"] .ant-btn-primary.ant-btn-dangerous:not(:disabled):not(.ant-btn-disabled) {
  color: var(--gn-on-danger, #fff) !important;
}

/* 查询工具栏的停止按钮保留 danger 语义；只有显式声明 query scoped token 时才接管。 */
body[data-custom-theme][data-ui-version="v2"] .gn-v2-query-toolbar .ant-btn-primary.ant-btn-dangerous:not(:disabled):not(.ant-btn-disabled) {
  color: var(--gn-client-query-toolbar-primary-fg, var(--gn-query-toolbar-primary-fg, var(--gn-on-danger, #fff))) !important;
  background: var(--gn-client-query-toolbar-primary-bg, var(--gn-query-toolbar-primary-bg, var(--gn-danger-strong))) !important;
  border-color: var(--gn-client-query-toolbar-primary-border, var(--gn-query-toolbar-primary-border, var(--gn-danger-strong))) !important;
}

body[data-custom-theme][data-ui-version="v2"] .gn-v2-query-toolbar .ant-btn-primary.ant-btn-dangerous:not(:disabled):not(.ant-btn-disabled):hover,
body[data-custom-theme][data-ui-version="v2"] .gn-v2-query-toolbar .ant-btn-primary.ant-btn-dangerous:not(:disabled):not(.ant-btn-disabled):focus-visible {
  color: var(--gn-client-query-toolbar-primary-hover-fg, var(--gn-query-toolbar-primary-hover-fg, var(--gn-on-danger, #fff))) !important;
  background: var(--gn-client-query-toolbar-primary-hover-bg, var(--gn-query-toolbar-primary-hover-bg, var(--gn-danger-strong-hover, var(--gn-danger-strong)))) !important;
  border-color: var(--gn-client-query-toolbar-primary-hover-border, var(--gn-query-toolbar-primary-hover-border, var(--gn-danger-strong-hover, var(--gn-danger-strong)))) !important;
}

body[data-custom-theme][data-ui-version="v2"] .gn-v2-query-toolbar .ant-btn-primary.ant-btn-dangerous:not(:disabled):not(.ant-btn-disabled):active {
  color: var(--gn-client-query-toolbar-primary-active-fg, var(--gn-query-toolbar-primary-active-fg, var(--gn-on-danger, #fff))) !important;
  background: var(--gn-client-query-toolbar-primary-active-bg, var(--gn-query-toolbar-primary-active-bg, var(--gn-danger-strong-hover, var(--gn-danger-strong)))) !important;
  border-color: var(--gn-client-query-toolbar-primary-active-border, var(--gn-query-toolbar-primary-active-border, var(--gn-danger-strong-hover, var(--gn-danger-strong)))) !important;
}

body[data-custom-theme][data-ui-version="v2"] .gn-v2-query-transaction-commit-button:hover,
body[data-custom-theme][data-ui-version="v2"] .gn-v2-query-transaction-commit-button:focus,
body[data-custom-theme][data-ui-version="v2"] .gn-v2-query-transaction-commit-button:focus-visible {
  border-color: var(--gn-client-query-toolbar-primary-hover-border, var(--gn-query-toolbar-primary-hover-border, var(--gn-warn-hover, var(--gn-warn)))) !important;
  background: var(--gn-client-query-toolbar-primary-hover-bg, var(--gn-query-toolbar-primary-hover-bg, var(--gn-warn-hover, var(--gn-warn)))) !important;
  color: var(--gn-client-query-toolbar-primary-hover-fg, var(--gn-query-toolbar-primary-hover-fg, var(--gn-on-warn, #17130a))) !important;
  box-shadow: 0 0 0 1px var(--gn-ant-control-outline), var(--gn-shadow-sm) !important;
}

/* 按下态与 hover 必须可区分：原先 :active 与 :hover 共用同一条规则，
   点击时没有任何视觉反馈。 */
body[data-custom-theme][data-ui-version="v2"] .gn-v2-query-transaction-commit-button:active {
  border-color: var(--gn-client-query-toolbar-primary-active-border, var(--gn-query-toolbar-primary-active-border, var(--gn-warn-active, var(--gn-warn)))) !important;
  background: var(--gn-client-query-toolbar-primary-active-bg, var(--gn-query-toolbar-primary-active-bg, var(--gn-warn-active, var(--gn-warn)))) !important;
  color: var(--gn-client-query-toolbar-primary-active-fg, var(--gn-query-toolbar-primary-active-fg, var(--gn-on-warn, #17130a))) !important;
  box-shadow: none !important;
}

body[data-custom-theme][data-ui-version="v2"] .gn-v2-query-transaction-commit-button .gn-v2-toolbar-kbd {
  background: var(--gn-ant-primary-bg) !important;
  color: var(--gn-accent-text, var(--gn-accent)) !important;
}

/* 「保存」与工具栏 default 图标按钮同族（v2 已不用 type=primary），
   且使用公开工具栏变量，避免这组高优先级规则反压用户主题。 */
body[data-custom-theme][data-ui-version="v2"] .gn-v2-query-toolbar .gn-v2-query-toolbar-save-action.ant-btn:not(:disabled):not(.ant-btn-disabled) {
  background: var(--gn-toolbar-action-bg, var(--gn-bg-panel)) !important;
  border-color: var(--gn-toolbar-action-border, var(--gn-br-2)) !important;
  color: var(--gn-toolbar-action-fg, var(--gn-fg-2)) !important;
  box-shadow: none !important;
}

body[data-custom-theme][data-ui-version="v2"] .gn-v2-query-toolbar .gn-v2-query-toolbar-save-action.ant-btn:not(:disabled):not(.ant-btn-disabled) .anticon {
  color: inherit !important;
}

body[data-custom-theme][data-ui-version="v2"] .gn-v2-query-toolbar .gn-v2-query-toolbar-save-action.ant-btn:not(:disabled):not(.ant-btn-disabled):hover,
body[data-custom-theme][data-ui-version="v2"] .gn-v2-query-toolbar .gn-v2-query-toolbar-save-action.ant-btn:not(:disabled):not(.ant-btn-disabled):focus-visible {
  background: var(--gn-toolbar-action-hover-bg, var(--gn-bg-hover)) !important;
  border-color: var(--gn-toolbar-action-hover-border, var(--gn-br-3)) !important;
  color: var(--gn-toolbar-action-hover-fg, var(--gn-fg-1)) !important;
}

body[data-custom-theme][data-ui-version="v2"] .gn-v2-query-toolbar .gn-v2-query-toolbar-save-action.ant-btn:not(:disabled):not(.ant-btn-disabled):hover .anticon,
body[data-custom-theme][data-ui-version="v2"] .gn-v2-query-toolbar .gn-v2-query-toolbar-save-action.ant-btn:not(:disabled):not(.ant-btn-disabled):focus-visible .anticon {
  color: inherit !important;
}

body[data-custom-theme][data-ui-version="v2"] .gn-v2-query-toolbar .gn-v2-query-toolbar-save-action.ant-btn:not(:disabled):not(.ant-btn-disabled):active {
  background: var(--gn-toolbar-action-active-bg, var(--gn-bg-active)) !important;
  border-color: var(--gn-toolbar-action-active-border, var(--gn-br-3)) !important;
  color: var(--gn-toolbar-action-active-fg, var(--gn-fg-1)) !important;
}

body[data-custom-theme][data-ui-version="v2"] .gn-v2-query-toolbar .gn-v2-query-toolbar-save-action.ant-btn:not(:disabled):not(.ant-btn-disabled):active .anticon {
  color: inherit !important;
}

body[data-custom-theme][data-ui-version="v2"] .gn-v2-ai-quick-card.tone-purple .gn-v2-ai-quick-icon {
  background: var(--gn-purple-soft) !important;
  color: var(--gn-purple) !important;
}

body[data-custom-theme][data-ui-version="v2"] .gn-v2-live-dot.is-live,
body[data-custom-theme][data-ui-version="v2"] .gn-v2-rail-status.is-live,
body[data-custom-theme][data-ui-version="v2"] .gn-v2-tree-status.is-success::before {
  background: var(--gn-status-connected) !important;
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--gn-status-connected) 22%, transparent) !important;
}

body[data-custom-theme][data-ui-version="v2"] .gn-v2-live-dot.is-loading {
  border-color: var(--gn-info) !important;
}

body[data-custom-theme][data-ui-version="v2"] .gn-v2-tree-status.is-loading::before {
  border-color: rgba(37, 99, 235, 0.2) !important;
  border-color: color-mix(in srgb, var(--gn-info) 20%, transparent) !important;
  border-top-color: var(--gn-info) !important;
  border-right-color: var(--gn-info) !important;
}

body[data-custom-theme][data-ui-version="v2"] .gn-v2-tab-label-part-host {
  color: var(--gn-info) !important;
}

body[data-custom-theme][data-ui-version="v2"] .gn-v2-tab-label-part-database {
  color: var(--gn-accent) !important;
}

body[data-custom-theme][data-ui-version="v2"] .monaco-editor,
body[data-custom-theme][data-ui-version="v2"] .monaco-editor-background,
body[data-custom-theme][data-ui-version="v2"] .monaco-editor .margin,
body[data-custom-theme][data-ui-version="v2"] .monaco-editor .sticky-widget {
  background-color: var(--gn-monaco-bg, var(--gn-bg-panel-2)) !important;
}`;

const createPreset = (
  id: string,
  name: string,
  nameKey: string,
  descriptionKey: string,
  palette: BuiltinThemePalette,
  badgeKey?: string,
): BuiltinCustomThemePreset => ({
  kind: 'builtin',
  schemaVersion: CUSTOM_THEME_SCHEMA_VERSION,
  id,
  name,
  nameKey,
  descriptionKey,
  badgeKey,
  sourceFileName: `${id}.css`,
  baseMode: palette.mode,
  css: createBuiltinThemeCss(id, palette),
  createdAt: BUILTIN_THEME_REVISION,
  updatedAt: BUILTIN_THEME_REVISION,
  preview: {
    app: palette.app,
    chrome: palette.chrome,
    panel: palette.panel,
    text: palette.fg1,
    muted: palette.fg4,
    accent: palette.accent,
  },
});

export const BUILTIN_CUSTOM_THEME_PRESETS: readonly BuiltinCustomThemePreset[] = [
  createPreset(
    'builtin-comfort-dark',
    'Comfort Dark',
    'app.theme.custom.preset.comfort_dark.name',
    'app.theme.custom.preset.comfort_dark.description',
    {
      mode: 'dark', app: '#1b1d21', chrome: '#1f2227', panel: '#24272d', panel2: '#292d34', input: '#202329',
      hover: 'rgba(226, 232, 240, 0.045)', active: 'rgba(226, 232, 240, 0.075)', selected: 'rgba(121, 166, 147, 0.14)',
      fg1: '#d2d5da', fg2: '#bbc0c7', fg3: '#9ea5ae', fg4: '#9299a3', fg5: '#878e98',
      border1: 'rgba(226, 232, 240, 0.06)', border2: 'rgba(226, 232, 240, 0.10)', border3: 'rgba(226, 232, 240, 0.16)',
      accent: '#79a693', accent2: '#6b9887', accentSoft: 'rgba(121, 166, 147, 0.16)', accentSoftHover: 'rgba(121, 166, 147, 0.24)', accentOutline: 'rgba(141, 183, 166, 0.38)', onAccent: '#142019',
      info: '#79a6c9', infoSoft: 'rgba(121, 166, 201, 0.14)', onInfo: '#10202d', warn: '#c6a15b', warnSoft: 'rgba(198, 161, 91, 0.15)', danger: '#d47777', dangerStrong: '#b3575d', dangerHover: '#a74f56', onDanger: '#ffffff', purple: '#9b8ab5', purpleSoft: 'rgba(155, 138, 181, 0.16)',
      shadowSm: '0 1px 2px rgba(0, 0, 0, 0.16)', shadowMd: '0 4px 14px rgba(0, 0, 0, 0.24)', shadowLg: '0 12px 36px rgba(0, 0, 0, 0.32)', shadowCard: '0 0 0 0.5px rgba(255, 255, 255, 0.07), 0 1px 3px rgba(0, 0, 0, 0.18)',
      kbdBg: '#2d3138', kbdFg: '#bbc0c7',
      icons: { primary: '#60a5fa', accent: '#fb923c', badge: '#4ade80', warm: '#fbbf24' },
    },
    'app.theme.custom.preset.badge.recommended',
  ),
  createPreset(
    'builtin-midnight-navy',
    'Midnight Navy',
    'app.theme.custom.preset.midnight_navy.name',
    'app.theme.custom.preset.midnight_navy.description',
    {
      mode: 'dark', app: '#111821', chrome: '#15202c', panel: '#192533', panel2: '#1e2b3a', input: '#141e2a',
      hover: 'rgba(199, 210, 223, 0.05)', active: 'rgba(199, 210, 223, 0.08)', selected: 'rgba(104, 160, 200, 0.16)',
      fg1: '#e1e8f0', fg2: '#c7d2df', fg3: '#a8b7c7', fg4: '#8497aa', fg5: '#7a8e9f',
      border1: 'rgba(199, 210, 223, 0.06)', border2: 'rgba(199, 210, 223, 0.11)', border3: 'rgba(199, 210, 223, 0.18)',
      accent: '#68a0c8', accent2: '#5c91b8', accentSoft: 'rgba(104, 160, 200, 0.16)', accentSoftHover: 'rgba(104, 160, 200, 0.24)', accentOutline: 'rgba(104, 160, 200, 0.40)', onAccent: '#10202d',
      info: '#6cb6d9', infoSoft: 'rgba(108, 182, 217, 0.15)', onInfo: '#10202d', warn: '#d0a85c', warnSoft: 'rgba(208, 168, 92, 0.16)', danger: '#df7d84', dangerStrong: '#b15860', dangerHover: '#a04d55', onDanger: '#ffffff', purple: '#9c8bc4', purpleSoft: 'rgba(156, 139, 196, 0.16)',
      shadowSm: '0 1px 2px rgba(0, 0, 0, 0.20)', shadowMd: '0 4px 14px rgba(0, 0, 0, 0.28)', shadowLg: '0 12px 38px rgba(0, 0, 0, 0.38)', shadowCard: '0 0 0 0.5px rgba(199, 210, 223, 0.07), 0 1px 3px rgba(0, 0, 0, 0.22)',
      kbdBg: '#223142', kbdFg: '#c7d2df',
      icons: { primary: '#2dd4bf', accent: '#f472b6', badge: '#4ade80', warm: '#fbbf24' },
    },
  ),
  createPreset(
    'builtin-nord-slate',
    'Nord Slate',
    'app.theme.custom.preset.nord_slate.name',
    'app.theme.custom.preset.nord_slate.description',
    {
      mode: 'dark', app: '#282e38', chrome: '#2b313c', panel: '#2e3440', panel2: '#353c49', input: '#292f3a',
      hover: 'rgba(216, 222, 233, 0.055)', active: 'rgba(216, 222, 233, 0.09)', selected: 'rgba(136, 192, 208, 0.16)',
      fg1: '#eceff4', fg2: '#d8dee9', fg3: '#c1cad8', fg4: '#9aa7b8', fg5: '#929ead',
      border1: 'rgba(216, 222, 233, 0.07)', border2: 'rgba(216, 222, 233, 0.12)', border3: 'rgba(216, 222, 233, 0.20)',
      accent: '#88c0d0', accent2: '#6faabb', accentSoft: 'rgba(136, 192, 208, 0.16)', accentSoftHover: 'rgba(136, 192, 208, 0.24)', accentOutline: 'rgba(136, 192, 208, 0.42)', onAccent: '#17252a',
      info: '#89add0', infoSoft: 'rgba(137, 173, 208, 0.17)', onInfo: '#17212b', warn: '#ebcb8b', warnSoft: 'rgba(235, 203, 139, 0.16)', danger: '#df858d', dangerStrong: '#a94f59', dangerHover: '#943f49', onDanger: '#ffffff', purple: '#b993b2', purpleSoft: 'rgba(185, 147, 178, 0.17)',
      shadowSm: '0 1px 2px rgba(20, 24, 31, 0.24)', shadowMd: '0 4px 14px rgba(20, 24, 31, 0.32)', shadowLg: '0 12px 38px rgba(20, 24, 31, 0.42)', shadowCard: '0 0 0 0.5px rgba(216, 222, 233, 0.08), 0 1px 3px rgba(20, 24, 31, 0.25)',
      kbdBg: '#3b4351', kbdFg: '#d8dee9',
      icons: { primary: '#7aa2f7', accent: '#ff9e64', badge: '#9ece6a', warm: '#e0af68' },
    },
  ),
  createPreset(
    'builtin-deep-ocean',
    'Deep Ocean',
    'app.theme.custom.preset.deep_ocean.name',
    'app.theme.custom.preset.deep_ocean.description',
    {
      mode: 'dark', app: '#0f181c', chrome: '#142126', panel: '#18282e', panel2: '#1c2e35', input: '#111e23',
      hover: 'rgba(184, 214, 214, 0.05)', active: 'rgba(184, 214, 214, 0.08)', selected: 'rgba(98, 166, 163, 0.17)',
      fg1: '#deebea', fg2: '#c5d7d6', fg3: '#a6bcbb', fg4: '#879f9e', fg5: '#7b9392',
      border1: 'rgba(197, 215, 214, 0.06)', border2: 'rgba(197, 215, 214, 0.11)', border3: 'rgba(197, 215, 214, 0.18)',
      accent: '#62a6a3', accent2: '#66aaa6', accentSoft: 'rgba(98, 166, 163, 0.17)', accentSoftHover: 'rgba(98, 166, 163, 0.25)', accentOutline: 'rgba(117, 181, 178, 0.40)', onAccent: '#102321',
      info: '#69a9bd', infoSoft: 'rgba(105, 169, 189, 0.15)', onInfo: '#0d2026', warn: '#c5a36d', warnSoft: 'rgba(197, 163, 109, 0.16)', danger: '#cd787b', dangerStrong: '#b05a5f', dangerHover: '#9f4d52', onDanger: '#ffffff', purple: '#9b8bb3', purpleSoft: 'rgba(155, 139, 179, 0.16)',
      shadowSm: '0 1px 2px rgba(0, 0, 0, 0.22)', shadowMd: '0 4px 14px rgba(0, 0, 0, 0.30)', shadowLg: '0 12px 38px rgba(0, 0, 0, 0.40)', shadowCard: '0 0 0 0.5px rgba(197, 215, 214, 0.07), 0 1px 3px rgba(0, 0, 0, 0.24)',
      kbdBg: '#21363d', kbdFg: '#c5d7d6',
      icons: { primary: '#5eaefc', accent: '#fb7185', badge: '#34d399', warm: '#fcd34d' },
    },
  ),
  createPreset(
    'builtin-warm-paper',
    'Warm Paper',
    'app.theme.custom.preset.warm_paper.name',
    'app.theme.custom.preset.warm_paper.description',
    {
      mode: 'light', app: '#f4f0e7', chrome: '#eae4d8', panel: '#fffcf5', panel2: '#f8f3e9', input: '#fffdf8',
      hover: 'rgba(67, 59, 49, 0.05)', active: 'rgba(67, 59, 49, 0.09)', selected: 'rgba(47, 125, 104, 0.14)',
      fg1: '#292722', fg2: '#45413a', fg3: '#655f55', fg4: '#766e63', fg5: '#7a7267',
      border1: 'rgba(67, 59, 49, 0.08)', border2: 'rgba(67, 59, 49, 0.13)', border3: 'rgba(67, 59, 49, 0.20)',
      accent: '#2d7864', accent2: '#236553', accentSoft: '#dcede6', accentSoftHover: '#cce4da', accentOutline: 'rgba(45, 120, 100, 0.30)', onAccent: '#ffffff',
      info: '#3572a4', infoSoft: '#ddeaf4', onInfo: '#ffffff', warn: '#9f5f1d', warnSoft: '#f2e4cf', danger: '#b94a4a', dangerStrong: '#a83c3c', dangerHover: '#923333', onDanger: '#ffffff', purple: '#765b93', purpleSoft: '#eae1f2',
      shadowSm: '0 1px 2px rgba(67, 59, 49, 0.07)', shadowMd: '0 4px 14px rgba(67, 59, 49, 0.10)', shadowLg: '0 12px 36px rgba(67, 59, 49, 0.16)', shadowCard: '0 0 0 0.5px rgba(67, 59, 49, 0.10), 0 1px 3px rgba(67, 59, 49, 0.07)',
      kbdBg: '#ece5d9', kbdFg: '#45413a',
      icons: { primary: '#1d6fd6', accent: '#c2410c', badge: '#16a34a', warm: '#e08a00' },
    },
  ),
  createPreset(
    'builtin-mist-jade',
    'Mist Jade',
    'app.theme.custom.preset.mist_jade.name',
    'app.theme.custom.preset.mist_jade.description',
    {
      mode: 'light', app: '#eef4f0', chrome: '#e4eee8', panel: '#f7faf8', panel2: '#f1f6f3', input: '#ffffff',
      hover: 'rgba(38, 72, 60, 0.05)', active: 'rgba(38, 72, 60, 0.09)', selected: 'rgba(50, 122, 103, 0.14)',
      fg1: '#18231f', fg2: '#2d3d37', fg3: '#4d625a', fg4: '#5e7169', fg5: '#64776f',
      border1: 'rgba(38, 72, 60, 0.08)', border2: 'rgba(38, 72, 60, 0.13)', border3: 'rgba(38, 72, 60, 0.20)',
      accent: '#327a67', accent2: '#286452', accentSoft: '#d9ece5', accentSoftHover: '#c8e3d9', accentOutline: 'rgba(50, 122, 103, 0.30)', onAccent: '#ffffff',
      info: '#327386', infoSoft: '#dcebef', onInfo: '#ffffff', warn: '#946329', warnSoft: '#efe4d3', danger: '#b54f5e', dangerStrong: '#a43e4e', dangerHover: '#903442', onDanger: '#ffffff', purple: '#6f6590', purpleSoft: '#e5e1ee',
      shadowSm: '0 1px 2px rgba(38, 72, 60, 0.06)', shadowMd: '0 4px 14px rgba(38, 72, 60, 0.09)', shadowLg: '0 12px 36px rgba(38, 72, 60, 0.14)', shadowCard: '0 0 0 0.5px rgba(38, 72, 60, 0.10), 0 1px 3px rgba(38, 72, 60, 0.06)',
      kbdBg: '#e3ece7', kbdFg: '#2d3d37',
      icons: { primary: '#3a5bd9', accent: '#d9467a', badge: '#1f9d55', warm: '#f59e0b' },
    },
  ),

  createPreset(
    'builtin-navicat-classic',
    'Comfort White',
    'app.theme.custom.preset.navicat_classic.name',
    'app.theme.custom.preset.navicat_classic.description',
    {
      mode: 'light', app: '#f0f0f3', chrome: '#f2f2f5', panel: '#ffffff', panel2: '#f6f6f8', input: '#ffffff',
      hover: 'rgba(38, 38, 43, 0.055)', active: 'rgba(38, 38, 43, 0.09)', selected: 'rgba(43, 111, 216, 0.14)',
      fg1: '#26262b', fg2: '#45454e', fg3: '#5f5f68', fg4: '#6f6f78', fg5: '#6a6a72',
      border1: 'rgba(38, 38, 43, 0.09)', border2: 'rgba(38, 38, 43, 0.14)', border3: 'rgba(38, 38, 43, 0.22)',
      accent: '#2868cc', accent2: '#235ec2', accentSoft: '#e9f1fc', accentSoftHover: '#dbe8fa', accentOutline: 'rgba(43, 111, 216, 0.30)', onAccent: '#ffffff',
      info: '#3572a4', infoSoft: '#ddeaf4', onInfo: '#ffffff', warn: '#8a5a10', warnSoft: '#f6ead6', danger: '#c9463a', dangerStrong: '#b03a30', dangerHover: '#a93327', onDanger: '#ffffff', purple: '#8a4fb5', purpleSoft: '#f0e6f8',
      shadowSm: '0 1px 2px rgba(38, 38, 43, 0.06)', shadowMd: '0 4px 14px rgba(38, 38, 43, 0.09)', shadowLg: '0 12px 36px rgba(38, 38, 43, 0.15)', shadowCard: '0 0 0 0.5px rgba(38, 38, 43, 0.10), 0 1px 3px rgba(38, 38, 43, 0.06)',
      kbdBg: '#e3e3e8', kbdFg: '#45454e',
      icons: { primary: '#4f8ef7', accent: '#e8862f', badge: '#28c840', warm: '#f59e0b' },
    },
    'app.theme.custom.preset.badge.recommended',
  ),

  createPreset(
    'builtin-amber-ember',
    'Amber Ember',
    'app.theme.custom.preset.amber_ember.name',
    'app.theme.custom.preset.amber_ember.description',
    {
      mode: 'dark', app: '#1c1814', chrome: '#221d18', panel: '#2a241e', panel2: '#322b24', input: '#1f1a16',
      hover: 'rgba(232, 214, 188, 0.05)', active: 'rgba(232, 214, 188, 0.08)', selected: 'rgba(196, 148, 86, 0.16)',
      fg1: '#ebe2d6', fg2: '#d5c9b8', fg3: '#b6a790', fg4: '#9a8b74', fg5: '#8f806b',
      border1: 'rgba(232, 214, 188, 0.06)', border2: 'rgba(232, 214, 188, 0.11)', border3: 'rgba(232, 214, 188, 0.18)',
      accent: '#c49456', accent2: '#b3844a', accentSoft: 'rgba(196, 148, 86, 0.16)', accentSoftHover: 'rgba(196, 148, 86, 0.24)', accentOutline: 'rgba(212, 168, 108, 0.40)', onAccent: '#23180e',
      info: '#7eabbf', infoSoft: 'rgba(126, 171, 191, 0.15)', onInfo: '#102028', warn: '#d0a15a', warnSoft: 'rgba(208, 161, 90, 0.16)', danger: '#d48478', dangerStrong: '#aa5b51', dangerHover: '#9e564c', onDanger: '#ffffff', purple: '#a892b0', purpleSoft: 'rgba(168, 146, 176, 0.16)',
      shadowSm: '0 1px 2px rgba(0, 0, 0, 0.20)', shadowMd: '0 4px 14px rgba(0, 0, 0, 0.28)', shadowLg: '0 12px 38px rgba(0, 0, 0, 0.38)', shadowCard: '0 0 0 0.5px rgba(232, 214, 188, 0.07), 0 1px 3px rgba(0, 0, 0, 0.22)',
      kbdBg: '#3a322a', kbdFg: '#d5c9b8',
      icons: { primary: '#60a5fa', accent: '#c084fc', badge: '#4ade80', warm: '#fb923c' },
    },
  ),
  createPreset(
    'builtin-rose-graphite',
    'Rose Graphite',
    'app.theme.custom.preset.rose_graphite.name',
    'app.theme.custom.preset.rose_graphite.description',
    {
      mode: 'dark', app: '#1a1719', chrome: '#201c1f', panel: '#272225', panel2: '#2e292c', input: '#1d191c',
      hover: 'rgba(230, 214, 220, 0.05)', active: 'rgba(230, 214, 220, 0.08)', selected: 'rgba(184, 126, 146, 0.16)',
      fg1: '#ebe3e6', fg2: '#d4c8cd', fg3: '#b5a6ad', fg4: '#978990', fg5: '#8c7f86',
      border1: 'rgba(230, 214, 220, 0.06)', border2: 'rgba(230, 214, 220, 0.11)', border3: 'rgba(230, 214, 220, 0.18)',
      accent: '#bb8195', accent2: '#b37b8f', accentSoft: 'rgba(184, 126, 146, 0.16)', accentSoftHover: 'rgba(184, 126, 146, 0.24)', accentOutline: 'rgba(200, 148, 166, 0.40)', onAccent: '#27141c',
      info: '#7ea6bc', infoSoft: 'rgba(126, 166, 188, 0.15)', onInfo: '#102028', warn: '#c9a060', warnSoft: 'rgba(201, 160, 96, 0.16)', danger: '#d47d86', dangerStrong: '#b35a64', dangerHover: '#a34f58', onDanger: '#ffffff', purple: '#a18ab8', purpleSoft: 'rgba(161, 138, 184, 0.16)',
      shadowSm: '0 1px 2px rgba(0, 0, 0, 0.20)', shadowMd: '0 4px 14px rgba(0, 0, 0, 0.28)', shadowLg: '0 12px 38px rgba(0, 0, 0, 0.38)', shadowCard: '0 0 0 0.5px rgba(230, 214, 220, 0.07), 0 1px 3px rgba(0, 0, 0, 0.22)',
      kbdBg: '#372f33', kbdFg: '#d4c8cd',
      icons: { primary: '#38bdf8', accent: '#fbbf24', badge: '#4ade80', warm: '#fb923c' },
    },
  ),
  createPreset(
    'builtin-pine-smoke',
    'Pine Smoke',
    'app.theme.custom.preset.pine_smoke.name',
    'app.theme.custom.preset.pine_smoke.description',
    {
      mode: 'dark', app: '#161a17', chrome: '#1b211d', panel: '#222924', panel2: '#29312b', input: '#181e1a',
      hover: 'rgba(206, 220, 208, 0.05)', active: 'rgba(206, 220, 208, 0.08)', selected: 'rgba(122, 158, 126, 0.16)',
      fg1: '#e2ebe3', fg2: '#c8d4ca', fg3: '#a7b6aa', fg4: '#8a998d', fg5: '#7f8e82',
      border1: 'rgba(206, 220, 208, 0.06)', border2: 'rgba(206, 220, 208, 0.11)', border3: 'rgba(206, 220, 208, 0.18)',
      accent: '#7ca080', accent2: '#749778', accentSoft: 'rgba(122, 158, 126, 0.16)', accentSoftHover: 'rgba(122, 158, 126, 0.24)', accentOutline: 'rgba(142, 176, 146, 0.40)', onAccent: '#152018',
      info: '#76a5b5', infoSoft: 'rgba(118, 165, 181, 0.15)', onInfo: '#0f2228', warn: '#c2a35f', warnSoft: 'rgba(194, 163, 95, 0.16)', danger: '#cd8078', dangerStrong: '#b05f58', dangerHover: '#9f544e', onDanger: '#ffffff', purple: '#958eaa', purpleSoft: 'rgba(149, 142, 170, 0.16)',
      shadowSm: '0 1px 2px rgba(0, 0, 0, 0.20)', shadowMd: '0 4px 14px rgba(0, 0, 0, 0.28)', shadowLg: '0 12px 38px rgba(0, 0, 0, 0.38)', shadowCard: '0 0 0 0.5px rgba(206, 220, 208, 0.07), 0 1px 3px rgba(0, 0, 0, 0.22)',
      kbdBg: '#303832', kbdFg: '#c8d4ca',
      icons: { primary: '#7dd3fc', accent: '#f472b6', badge: '#bef264', warm: '#fbbf24' },
    },
  ),
  createPreset(
    'builtin-lilac-dusk',
    'Lilac Dusk',
    'app.theme.custom.preset.lilac_dusk.name',
    'app.theme.custom.preset.lilac_dusk.description',
    {
      mode: 'dark', app: '#18161e', chrome: '#1e1b27', panel: '#262231', panel2: '#2d2939', input: '#1b1823',
      hover: 'rgba(220, 212, 234, 0.05)', active: 'rgba(220, 212, 234, 0.08)', selected: 'rgba(156, 138, 196, 0.16)',
      fg1: '#e8e4f0', fg2: '#d0cadc', fg3: '#b0a8c0', fg4: '#9289a4', fg5: '#877e99',
      border1: 'rgba(220, 212, 234, 0.06)', border2: 'rgba(220, 212, 234, 0.11)', border3: 'rgba(220, 212, 234, 0.18)',
      accent: '#9c8ac4', accent2: '#9583bd', accentSoft: 'rgba(156, 138, 196, 0.16)', accentSoftHover: 'rgba(156, 138, 196, 0.24)', accentOutline: 'rgba(172, 156, 208, 0.40)', onAccent: '#1c152c',
      info: '#7ea8c4', infoSoft: 'rgba(126, 168, 196, 0.15)', onInfo: '#10202c', warn: '#c9a45f', warnSoft: 'rgba(201, 164, 95, 0.16)', danger: '#d48494', dangerStrong: '#af5b6c', dangerHover: '#a35363', onDanger: '#ffffff', purple: '#b09ad0', purpleSoft: 'rgba(176, 154, 208, 0.16)',
      shadowSm: '0 1px 2px rgba(0, 0, 0, 0.22)', shadowMd: '0 4px 14px rgba(0, 0, 0, 0.30)', shadowLg: '0 12px 38px rgba(0, 0, 0, 0.40)', shadowCard: '0 0 0 0.5px rgba(220, 212, 234, 0.07), 0 1px 3px rgba(0, 0, 0, 0.24)',
      kbdBg: '#342f40', kbdFg: '#d0cadc',
      icons: { primary: '#22d3ee', accent: '#fb923c', badge: '#4ade80', warm: '#facc15' },
    },
  ),
  createPreset(
    'builtin-cloud-apricot',
    'Cloud Apricot',
    'app.theme.custom.preset.cloud_apricot.name',
    'app.theme.custom.preset.cloud_apricot.description',
    {
      mode: 'light', app: '#f5efe8', chrome: '#ebe3d9', panel: '#fffcf8', panel2: '#f8f2ea', input: '#ffffff',
      hover: 'rgba(74, 58, 48, 0.05)', active: 'rgba(74, 58, 48, 0.09)', selected: 'rgba(138, 74, 46, 0.14)',
      fg1: '#2a231e', fg2: '#463a33', fg3: '#66574e', fg4: '#77675c', fg5: '#7b6b60',
      border1: 'rgba(74, 58, 48, 0.08)', border2: 'rgba(74, 58, 48, 0.13)', border3: 'rgba(74, 58, 48, 0.20)',
      accent: '#8a4a2e', accent2: '#6e3a24', accentSoft: '#f1e2d9', accentSoftHover: '#e8d4c8', accentOutline: 'rgba(138, 74, 46, 0.30)', onAccent: '#ffffff',
      info: '#3f7398', infoSoft: '#ddeaf4', onInfo: '#ffffff', warn: '#9f6820', warnSoft: '#f2e5d0', danger: '#b94f4f', dangerStrong: '#a84040', dangerHover: '#923636', onDanger: '#ffffff', purple: '#7a628f', purpleSoft: '#ebe3f1',
      shadowSm: '0 1px 2px rgba(74, 58, 48, 0.07)', shadowMd: '0 4px 14px rgba(74, 58, 48, 0.10)', shadowLg: '0 12px 36px rgba(74, 58, 48, 0.16)', shadowCard: '0 0 0 0.5px rgba(74, 58, 48, 0.10), 0 1px 3px rgba(74, 58, 48, 0.07)',
      kbdBg: '#ece4da', kbdFg: '#463a33',
      icons: { primary: '#2b6cb0', accent: '#9333ea', badge: '#16a34a', warm: '#ea8c00' },
    },
  ),
  createPreset(
    'builtin-celadon-breeze',
    'Celadon Breeze',
    'app.theme.custom.preset.celadon_breeze.name',
    'app.theme.custom.preset.celadon_breeze.description',
    {
      mode: 'light', app: '#eef3f8', chrome: '#e2ebf4', panel: '#f7fafc', panel2: '#eef4fa', input: '#ffffff',
      hover: 'rgba(36, 64, 92, 0.05)', active: 'rgba(36, 64, 92, 0.09)', selected: 'rgba(47, 106, 146, 0.14)',
      fg1: '#182433', fg2: '#2c3d50', fg3: '#4a6074', fg4: '#5b7184', fg5: '#5e7587',
      border1: 'rgba(36, 64, 92, 0.08)', border2: 'rgba(36, 64, 92, 0.13)', border3: 'rgba(36, 64, 92, 0.20)',
      accent: '#2f6a92', accent2: '#255878', accentSoft: '#dceaf3', accentSoftHover: '#cbe0ed', accentOutline: 'rgba(47, 106, 146, 0.30)', onAccent: '#ffffff',
      info: '#3a7590', infoSoft: '#dceaf0', onInfo: '#ffffff', warn: '#946628', warnSoft: '#efe4d2', danger: '#b4545c', dangerStrong: '#a2424b', dangerHover: '#8e3840', onDanger: '#ffffff', purple: '#6d668c', purpleSoft: '#e4e1ee',
      shadowSm: '0 1px 2px rgba(36, 64, 92, 0.06)', shadowMd: '0 4px 14px rgba(36, 64, 92, 0.09)', shadowLg: '0 12px 36px rgba(36, 64, 92, 0.14)', shadowCard: '0 0 0 0.5px rgba(36, 64, 92, 0.10), 0 1px 3px rgba(36, 64, 92, 0.06)',
      kbdBg: '#e2ebf3', kbdFg: '#2c3d50',
      icons: { primary: '#0f8a7e', accent: '#e0602a', badge: '#22a55b', warm: '#f2a007' },
    },
  ),

  createPreset(
    'builtin-lilac-bloom',
    'Lilac Bloom',
    'app.theme.custom.preset.lilac_bloom.name',
    'app.theme.custom.preset.lilac_bloom.description',
    {
      mode: 'light', app: '#f3f0f7', chrome: '#e9e4f0', panel: '#fbfafd', panel2: '#f4f0f8', input: '#ffffff',
      hover: 'rgba(58, 48, 78, 0.05)', active: 'rgba(58, 48, 78, 0.09)', selected: 'rgba(106, 79, 140, 0.14)',
      fg1: '#221c2c', fg2: '#3a3148', fg3: '#5a5068', fg4: '#6a6078', fg5: '#70667e',
      border1: 'rgba(58, 48, 78, 0.08)', border2: 'rgba(58, 48, 78, 0.13)', border3: 'rgba(58, 48, 78, 0.20)',
      accent: '#6a4f8c', accent2: '#57407a', accentSoft: '#ebe4f2', accentSoftHover: '#ddd3ea', accentOutline: 'rgba(106, 79, 140, 0.30)', onAccent: '#ffffff',
      info: '#4a6f98', infoSoft: '#e0e8f2', onInfo: '#ffffff', warn: '#9a6828', warnSoft: '#f0e5d2', danger: '#b45464', dangerStrong: '#a04050', dangerHover: '#8c3646', onDanger: '#ffffff', purple: '#7a68a0', purpleSoft: '#ebe4f4',
      shadowSm: '0 1px 2px rgba(58, 48, 78, 0.06)', shadowMd: '0 4px 14px rgba(58, 48, 78, 0.09)', shadowLg: '0 12px 36px rgba(58, 48, 78, 0.14)', shadowCard: '0 0 0 0.5px rgba(58, 48, 78, 0.10), 0 1px 3px rgba(58, 48, 78, 0.06)',
      kbdBg: '#e9e4f0', kbdFg: '#3a3148',
      icons: { primary: '#0f7fb8', accent: '#e0532f', badge: '#2fa84f', warm: '#f5a100' },
    },
  ),
  createPreset(
    'builtin-sakura-haze',
    'Sakura Haze',
    'app.theme.custom.preset.sakura_haze.name',
    'app.theme.custom.preset.sakura_haze.description',
    {
      mode: 'light', app: '#f8f0f2', chrome: '#f0e4e8', panel: '#fffafb', panel2: '#f9f1f3', input: '#ffffff',
      hover: 'rgba(82, 48, 58, 0.05)', active: 'rgba(82, 48, 58, 0.09)', selected: 'rgba(160, 69, 104, 0.14)',
      fg1: '#2a1c22', fg2: '#463038', fg3: '#685058', fg4: '#786068', fg5: '#7e666e',
      border1: 'rgba(82, 48, 58, 0.08)', border2: 'rgba(82, 48, 58, 0.13)', border3: 'rgba(82, 48, 58, 0.20)',
      accent: '#a04568', accent2: '#853753', accentSoft: '#f4e2e9', accentSoftHover: '#ebd3dd', accentOutline: 'rgba(160, 69, 104, 0.30)', onAccent: '#ffffff',
      info: '#4a7398', infoSoft: '#e0eaf2', onInfo: '#ffffff', warn: '#9f6820', warnSoft: '#f2e5d0', danger: '#b84858', dangerStrong: '#a03848', dangerHover: '#8c3040', onDanger: '#ffffff', purple: '#84608c', purpleSoft: '#eee4f0',
      shadowSm: '0 1px 2px rgba(82, 48, 58, 0.06)', shadowMd: '0 4px 14px rgba(82, 48, 58, 0.09)', shadowLg: '0 12px 36px rgba(82, 48, 58, 0.14)', shadowCard: '0 0 0 0.5px rgba(82, 48, 58, 0.10), 0 1px 3px rgba(82, 48, 58, 0.06)',
      kbdBg: '#f0e4e8', kbdFg: '#463038',
      icons: { primary: '#2563eb', accent: '#7c3aed', badge: '#16a34a', warm: '#f08c00' },
    },
  ),
  createPreset(
    'builtin-silver-frost',
    'Silver Frost',
    'app.theme.custom.preset.silver_frost.name',
    'app.theme.custom.preset.silver_frost.description',
    {
      mode: 'light', app: '#eef1f4', chrome: '#e3e7ec', panel: '#f7f9fb', panel2: '#eff2f5', input: '#ffffff',
      hover: 'rgba(40, 52, 68, 0.05)', active: 'rgba(40, 52, 68, 0.09)', selected: 'rgba(61, 90, 128, 0.14)',
      fg1: '#1a222c', fg2: '#2e3a48', fg3: '#4c5a68', fg4: '#5c6a78', fg5: '#62707e',
      border1: 'rgba(40, 52, 68, 0.08)', border2: 'rgba(40, 52, 68, 0.13)', border3: 'rgba(40, 52, 68, 0.20)',
      accent: '#3d5a80', accent2: '#314a6a', accentSoft: '#e0e7ef', accentSoftHover: '#d0dae6', accentOutline: 'rgba(61, 90, 128, 0.30)', onAccent: '#ffffff',
      info: '#3a7090', infoSoft: '#dceaf0', onInfo: '#ffffff', warn: '#946628', warnSoft: '#efe4d2', danger: '#b4545c', dangerStrong: '#a2424b', dangerHover: '#8e3840', onDanger: '#ffffff', purple: '#6a6688', purpleSoft: '#e4e2ee',
      shadowSm: '0 1px 2px rgba(40, 52, 68, 0.06)', shadowMd: '0 4px 14px rgba(40, 52, 68, 0.09)', shadowLg: '0 12px 36px rgba(40, 52, 68, 0.14)', shadowCard: '0 0 0 0.5px rgba(40, 52, 68, 0.10), 0 1px 3px rgba(40, 52, 68, 0.06)',
      kbdBg: '#e3e7ec', kbdFg: '#2e3a48',
      icons: { primary: '#2f80ed', accent: '#f97316', badge: '#1faa55', warm: '#f5a000' },
    },
  ),
  createPreset(
    'builtin-sea-foam',
    'Sea Foam',
    'app.theme.custom.preset.sea_foam.name',
    'app.theme.custom.preset.sea_foam.description',
    {
      mode: 'light', app: '#eaf6f8', chrome: '#dceef2', panel: '#f5fbfc', panel2: '#ebf5f7', input: '#ffffff',
      hover: 'rgba(20, 72, 84, 0.05)', active: 'rgba(20, 72, 84, 0.09)', selected: 'rgba(14, 124, 134, 0.14)',
      fg1: '#142830', fg2: '#28404a', fg3: '#466068', fg4: '#567078', fg5: '#5c7680',
      border1: 'rgba(20, 72, 84, 0.08)', border2: 'rgba(20, 72, 84, 0.13)', border3: 'rgba(20, 72, 84, 0.20)',
      accent: '#0d7983', accent2: '#0a6670', accentSoft: '#d5eef1', accentSoftHover: '#c2e5ea', accentOutline: 'rgba(14, 124, 134, 0.30)', onAccent: '#ffffff',
      info: '#3a7590', infoSoft: '#dceaf0', onInfo: '#ffffff', warn: '#946628', warnSoft: '#efe4d2', danger: '#b4545c', dangerStrong: '#a2424b', dangerHover: '#8e3840', onDanger: '#ffffff', purple: '#6d668c', purpleSoft: '#e4e1ee',
      shadowSm: '0 1px 2px rgba(20, 72, 84, 0.06)', shadowMd: '0 4px 14px rgba(20, 72, 84, 0.09)', shadowLg: '0 12px 36px rgba(20, 72, 84, 0.14)', shadowCard: '0 0 0 0.5px rgba(20, 72, 84, 0.10), 0 1px 3px rgba(20, 72, 84, 0.06)',
      kbdBg: '#dceef2', kbdFg: '#28404a',
      icons: { primary: '#3b5bdb', accent: '#e8590c', badge: '#2b9a4a', warm: '#f59f00' },
    },
  ),

] as const;

const BUILTIN_CUSTOM_THEME_PRESET_MAP = new Map(
  BUILTIN_CUSTOM_THEME_PRESETS.map((preset) => [preset.id, preset]),
);

export const resolveBuiltinCustomThemePreset = (id: unknown): BuiltinCustomThemePreset | null => (
  typeof id === 'string' ? BUILTIN_CUSTOM_THEME_PRESET_MAP.get(id) ?? null : null
);

export const resolveAvailableCustomTheme = (
  themes: CustomThemeDefinition[],
  activeThemeId: unknown,
): CustomThemeDefinition | null => (
  resolveBuiltinCustomThemePreset(activeThemeId)
  ?? resolveActiveCustomTheme(themes, activeThemeId)
);
