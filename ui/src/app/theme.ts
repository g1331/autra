import type { Appearance } from '../ipc/types';

export const THEME_PRESET_IDS = ['harbor', 'slate', 'mono', 'coral'] as const;
export type ThemePresetId = (typeof THEME_PRESET_IDS)[number];

export const THEME_MODES = ['system', 'dark', 'light'] as const;
export type ThemeMode = (typeof THEME_MODES)[number];
export type ResolvedThemeMode = 'dark' | 'light';

export const DEFAULT_THEME_PRESET: ThemePresetId = 'harbor';
export const DEFAULT_THEME_MODE: ThemeMode = 'system';
export const APPEARANCE_STORAGE_KEY = 'autra.appearance.v1';
export const MAX_THEME_JSON_BYTES = 4096;

export type AccentSwatchPreset = {
  readonly id: 'gold' | 'sky' | 'violet' | 'rose' | 'coral' | 'mint' | 'slate';
  readonly hex: string;
  readonly labelKey: string;
};

export const ACCENT_SWATCH_PRESETS: readonly AccentSwatchPreset[] = [
  { id: 'gold', hex: '#F6C879', labelKey: 'shell.settings.accentSwatch.gold' },
  { id: 'sky', hex: '#72B6FF', labelKey: 'shell.settings.accentSwatch.sky' },
  { id: 'violet', hex: '#A591FF', labelKey: 'shell.settings.accentSwatch.violet' },
  { id: 'rose', hex: '#EE94CB', labelKey: 'shell.settings.accentSwatch.rose' },
  { id: 'coral', hex: '#F87F67', labelKey: 'shell.settings.accentSwatch.coral' },
  { id: 'mint', hex: '#54CCB1', labelKey: 'shell.settings.accentSwatch.mint' },
  { id: 'slate', hex: '#9098A6', labelKey: 'shell.settings.accentSwatch.slate' },
] as const;

export type ThemeModeOverrides = {
  accent?: string;
  canvas?: string;
};

export type ThemePresetOverrides = {
  dark: ThemeModeOverrides;
  light: ThemeModeOverrides;
};

export type ThemeJsonV1 = {
  version: 1;
  base: ThemePresetId;
  dark: ThemeModeOverrides;
  light: ThemeModeOverrides;
};

export type AppearancePreferences = {
  version: 1;
  mode: ThemeMode;
  activePreset: ThemePresetId;
  presets: Record<ThemePresetId, ThemePresetOverrides>;
};

export type CoreThemePalette = {
  readonly shell: string;
  readonly well: string;
  readonly canvas: string;
  readonly raised: string;
  readonly text: string;
  readonly secondary: string;
  readonly line: string;
  readonly borderControl: string;
  readonly primary: string;
  readonly primaryText: string;
  readonly selection: string;
  readonly focus: string;
};

export type LockedEngineeringPalette = {
  readonly rx: string;
  readonly tx: string;
  readonly conflict: string;
  readonly success: string;
  readonly warning: string;
  readonly signalWheat: string;
  readonly signalLavender: string;
  readonly signalTerracotta: string;
  readonly signalSlate: string;
  readonly dangerText: string;
};

export type ResolvedThemePalette = CoreThemePalette &
  LockedEngineeringPalette & {
    readonly preset: ThemePresetId;
    readonly mode: ResolvedThemeMode;
    readonly primaryHover: string;
    readonly primaryActive: string;
    readonly primarySoft: string;
    readonly primaryRing: string;
    readonly dangerHover: string;
    readonly dangerActive: string;
    readonly control: string;
    readonly input: string;
    readonly hover: string;
    readonly active: string;
    readonly grid: string;
    readonly muted: string;
    readonly rxBg: string;
    readonly txBg: string;
    readonly successBg: string;
    readonly warningBg: string;
    readonly errorBg: string;
    readonly conflictFill: string;
    readonly conflictFillCanvas: string;
    readonly signalWheatFill: string;
    readonly signalWheatSwatch: string;
    readonly signalLavenderFill: string;
    readonly signalLavenderSwatch: string;
    readonly signalTerracottaFill: string;
    readonly signalTerracottaSwatch: string;
    readonly signalSlateFill: string;
    readonly signalSlateSwatch: string;
    readonly adjustedAccent: boolean;
    readonly contrast: {
      readonly primaryButton: number;
      readonly accentText: number;
      readonly focusRing: number;
    };
  };

export const BUILT_IN_THEMES: Record<ThemePresetId, Record<ResolvedThemeMode, CoreThemePalette>> = {
  harbor: {
    dark: {
      shell: '#191F2B',
      well: '#1E2532',
      canvas: '#242B39',
      raised: '#2C3545',
      text: '#E5EBF5',
      secondary: '#B2BFD3',
      line: '#3B475B',
      borderControl: '#8999B1',
      primary: '#F6C879',
      primaryText: '#262014',
      selection: '#313F54',
      focus: '#9CD8FF',
    },
    light: {
      shell: '#E7ECF3',
      well: '#F1F5FA',
      canvas: '#FDFEFF',
      raised: '#E9EFF7',
      text: '#182538',
      secondary: '#48596E',
      line: '#CFD8E5',
      borderControl: '#65758B',
      primary: '#895407',
      primaryText: '#FFFFFF',
      selection: '#DEEBFB',
      focus: '#195BB5',
    },
  },
  slate: {
    dark: {
      shell: '#191B20',
      well: '#20232A',
      canvas: '#282C34',
      raised: '#303640',
      text: '#E6EAF0',
      secondary: '#B7C0CE',
      line: '#414956',
      borderControl: '#949FAF',
      primary: '#82BDFF',
      primaryText: '#112235',
      selection: '#2D4157',
      focus: '#C1ADFF',
    },
    light: {
      shell: '#E2E8F0',
      well: '#EBF0F6',
      canvas: '#F7F9FD',
      raised: '#E6EDF6',
      text: '#182235',
      secondary: '#46566C',
      line: '#CBD4E1',
      borderControl: '#607188',
      primary: '#1559BB',
      primaryText: '#FFFFFF',
      selection: '#DFEAFE',
      focus: '#6B35B1',
    },
  },
  mono: {
    dark: {
      shell: '#101010',
      well: '#181818',
      canvas: '#202020',
      raised: '#2A2A2A',
      text: '#F4F4F4',
      secondary: '#BCBDBE',
      line: '#3D3D3D',
      borderControl: '#929292',
      primary: '#EAEAEA',
      primaryText: '#191919',
      selection: '#373737',
      focus: '#ABD3FF',
    },
    light: {
      shell: '#EBEBEB',
      well: '#F6F6F6',
      canvas: '#FFFFFF',
      raised: '#EEEEEE',
      text: '#181818',
      secondary: '#525252',
      line: '#DADADA',
      borderControl: '#707070',
      primary: '#252525',
      primaryText: '#FFFFFF',
      selection: '#E5E5E5',
      focus: '#245FAC',
    },
  },
  coral: {
    dark: {
      shell: '#151616',
      well: '#1B1C1C',
      canvas: '#222323',
      raised: '#2C2D2D',
      text: '#F5F2EA',
      secondary: '#B9B9B4',
      line: '#414443',
      borderControl: '#969B98',
      primary: '#FF896E',
      primaryText: '#29160E',
      selection: '#45332E',
      focus: '#FFD684',
    },
    light: {
      shell: '#E6E3DB',
      well: '#F1EEE7',
      canvas: '#FCFBF6',
      raised: '#EAE7DE',
      text: '#222321',
      secondary: '#535750',
      line: '#D3D0C6',
      borderControl: '#6E726B',
      primary: '#AE3821',
      primaryText: '#FFFFFF',
      selection: '#F8E3D8',
      focus: '#5F3AB5',
    },
  },
};

export const LOCKED_ENGINEERING_COLORS: Record<ResolvedThemeMode, LockedEngineeringPalette> = {
  dark: {
    rx: '#8CB6FF',
    tx: '#70DDDA',
    conflict: '#FFADBC',
    success: '#96DFAF',
    warning: '#FFD080',
    signalWheat: '#F1CA7E',
    signalLavender: '#CEB7FF',
    signalTerracotta: '#EDB996',
    signalSlate: '#B8C7D5',
    dangerText: '#2E0B16',
  },
  light: {
    rx: '#164CA9',
    tx: '#005D59',
    conflict: '#A71F48',
    success: '#12633F',
    warning: '#855000',
    signalWheat: '#815300',
    signalLavender: '#634397',
    signalTerracotta: '#80442B',
    signalSlate: '#48596A',
    dangerText: '#FFFFFF',
  },
};

const HEX_COLOR_RE = /^#[0-9A-F]{6}$/i;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const REQUIRED_JSON_ROOT_KEYS = ['version', 'base', 'dark', 'light'] as const;
const ALLOWED_MODE_OVERRIDE_KEYS = new Set(['accent', 'canvas']);
const TEXT_INK_DARK = '#10141C';
const TEXT_INK_LIGHT = '#FFFFFF';

export const CUSTOM_OVERRIDE_CSS_VARS = [
  '--canvas',
  '--control',
  '--input',
  '--grid',
  '--primary',
  '--primary-hover',
  '--primary-active',
  '--primary-text',
  '--selection',
  '--focus',
  '--primary-soft',
  '--primary-ring',
  '--check-mark',
  '--info-bg',
  '--direction-rx-bg',
  '--data-teal-bg',
  '--direction-tx-bg',
  '--success-bg',
  '--warning-bg',
  '--error-bg',
  '--conflict-fill-canvas',
] as const;

export function isThemePresetId(value: unknown): value is ThemePresetId {
  return typeof value === 'string' && (THEME_PRESET_IDS as readonly string[]).includes(value);
}

export function isThemeMode(value: unknown): value is ThemeMode {
  return typeof value === 'string' && (THEME_MODES as readonly string[]).includes(value);
}

export function isValidHexColor(value: unknown): value is string {
  return typeof value === 'string' && HEX_COLOR_RE.test(value);
}

export function normalizeHex(hex: string): string {
  return hex.toUpperCase();
}

export function hexToRgb(hex: string): [number, number, number] {
  return [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ];
}

export function mixSrgb(baseHex: string, mixHex: string, weight: number): string {
  const a = hexToRgb(baseHex);
  const b = hexToRgb(mixHex);
  const channel = (index: number) =>
    Math.round(a[index] * (1 - weight) + b[index] * weight)
      .toString(16)
      .padStart(2, '0');
  return `#${channel(0)}${channel(1)}${channel(2)}`.toUpperCase();
}

export function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(hexA: string, hexB: string): number {
  const lumA = relativeLuminance(hexA);
  const lumB = relativeLuminance(hexB);
  const hi = Math.max(lumA, lumB);
  const lo = Math.min(lumA, lumB);
  return (hi + 0.05) / (lo + 0.05);
}

export function worstContrast(fg: string, backgrounds: readonly string[]): number {
  let min = Infinity;
  for (const bg of backgrounds) {
    const ratio = contrastRatio(fg, bg);
    if (ratio < min) min = ratio;
  }
  return min;
}

export function createDefaultAppearancePreferences(): AppearancePreferences {
  return {
    version: 1,
    mode: DEFAULT_THEME_MODE,
    activePreset: DEFAULT_THEME_PRESET,
    presets: {
      harbor: { dark: {}, light: {} },
      slate: { dark: {}, light: {} },
      mono: { dark: {}, light: {} },
      coral: { dark: {}, light: {} },
    },
  };
}

export function cloneAppearancePreferences(prefs: AppearancePreferences): AppearancePreferences {
  return {
    version: 1,
    mode: prefs.mode,
    activePreset: prefs.activePreset,
    presets: {
      harbor: { dark: { ...prefs.presets.harbor.dark }, light: { ...prefs.presets.harbor.light } },
      slate: { dark: { ...prefs.presets.slate.dark }, light: { ...prefs.presets.slate.light } },
      mono: { dark: { ...prefs.presets.mono.dark }, light: { ...prefs.presets.mono.light } },
      coral: { dark: { ...prefs.presets.coral.dark }, light: { ...prefs.presets.coral.light } },
    },
  };
}

export function resolveThemeMode(mode: ThemeMode, systemDark: boolean): ResolvedThemeMode {
  if (mode === 'system') return systemDark ? 'dark' : 'light';
  return mode;
}

export type PaletteResolutionResult =
  { ok: true; palette: ResolvedThemePalette } | { ok: false; mode: ResolvedThemeMode };

/**
 * Resolves a preset + mode + optional overrides (`accent`, `canvas`) into a full semantic palette.
 * - When `autoAdjustAccent` is `true` (interactive color picker), shifts custom `accent` in 1% sRGB steps
 *   toward `#FFFFFF` (dark) or `#000000` (light) until all WCAG AA invariants pass.
 * - When `autoAdjustAccent` is `false` (strict JSON v1 import), NEVER adjusts colors silently and fails if
 *   any contrast pair drops below WCAG AA (text >= 4.5:1, boundaries & focus >= 3:1).
 */
const BUILT_IN_PALETTE_CACHE = new Map<string, ResolvedThemePalette>();

export function resolveThemePalette(
  preset: ThemePresetId,
  mode: ResolvedThemeMode,
  overrides: ThemeModeOverrides = {},
  options: { autoAdjustAccent?: boolean } = {},
): PaletteResolutionResult {
  const autoAdjustAccent = Boolean(options.autoAdjustAccent);
  if (overrides.canvas === undefined && overrides.accent === undefined) {
    const cached = BUILT_IN_PALETTE_CACHE.get(`${preset}:${mode}`);
    if (cached) return { ok: true, palette: cached };
  }
  const builtIn = BUILT_IN_THEMES[preset][mode];
  const locked = LOCKED_ENGINEERING_COLORS[mode];
  const isDark = mode === 'dark';
  const shiftTarget = isDark ? '#FFFFFF' : '#000000';

  if (overrides.canvas !== undefined && !isValidHexColor(overrides.canvas)) {
    return { ok: false, mode };
  }
  if (overrides.accent !== undefined && !isValidHexColor(overrides.accent)) {
    return { ok: false, mode };
  }

  const canvas = overrides.canvas ? normalizeHex(overrides.canvas) : builtIn.canvas;
  const requestedAccent = overrides.accent ? normalizeHex(overrides.accent) : null;
  const maxSteps = autoAdjustAccent && requestedAccent ? 100 : 0;

  const signalWheatFill = mixSrgb(builtIn.well, locked.signalWheat, 0.1);
  const signalWheatSwatch = mixSrgb(builtIn.well, locked.signalWheat, 0.3);
  const signalLavenderFill = mixSrgb(builtIn.well, locked.signalLavender, 0.1);
  const signalLavenderSwatch = mixSrgb(builtIn.well, locked.signalLavender, 0.3);
  const signalTerracottaFill = mixSrgb(builtIn.well, locked.signalTerracotta, 0.1);
  const signalTerracottaSwatch = mixSrgb(builtIn.well, locked.signalTerracotta, 0.3);
  const signalSlateFill = mixSrgb(builtIn.well, locked.signalSlate, 0.1);
  const signalSlateSwatch = mixSrgb(builtIn.well, locked.signalSlate, 0.3);
  const conflictFill = mixSrgb(builtIn.well, locked.conflict, 0.14);
  const conflictFillCanvas = mixSrgb(canvas, locked.conflict, 0.14);

  const rxBg = mixSrgb(canvas, locked.rx, 0.12);
  const txBg = mixSrgb(canvas, locked.tx, 0.12);
  const successBg = mixSrgb(canvas, locked.success, 0.12);
  const warningBg = mixSrgb(canvas, locked.warning, 0.12);
  const errorBg = mixSrgb(canvas, locked.conflict, 0.12);
  const muted = mixSrgb(builtIn.secondary, builtIn.borderControl, 0.22);

  const dataFillPairs: readonly [string, string][] = [
    [locked.signalWheat, signalWheatFill],
    [locked.signalLavender, signalLavenderFill],
    [locked.signalTerracotta, signalTerracottaFill],
    [locked.signalSlate, signalSlateFill],
    [locked.conflict, conflictFill],
    [locked.rx, rxBg],
    [locked.tx, txBg],
    [locked.success, successBg],
    [locked.warning, warningBg],
    [locked.conflict, errorBg],
    [locked.conflict, conflictFillCanvas],
    [builtIn.text, rxBg],
    [builtIn.text, txBg],
    [builtIn.text, successBg],
    [builtIn.text, warningBg],
    [builtIn.text, errorBg],
    [builtIn.text, conflictFillCanvas],
  ];
  const dataFillsOk = dataFillPairs.every(([fg, bg]) => contrastRatio(fg, bg) >= 4.5);
  if (!dataFillsOk) return { ok: false, mode };

  for (let step = 0; step <= maxSteps; step += 1) {
    let primary = builtIn.primary;
    let selection = builtIn.selection;
    let focus = builtIn.focus;
    let primaryText = builtIn.primaryText;

    if (requestedAccent) {
      primary = step === 0 ? requestedAccent : mixSrgb(requestedAccent, shiftTarget, step / 100);
      selection = mixSrgb(canvas, primary, 0.12);
      focus = mixSrgb(primary, builtIn.text, 0.42);
      primaryText =
        contrastRatio(primary, TEXT_INK_DARK) > contrastRatio(primary, TEXT_INK_LIGHT)
          ? TEXT_INK_DARK
          : TEXT_INK_LIGHT;
    }

    const primaryHover = mixSrgb(primary, shiftTarget, 0.08);
    const primaryActive = mixSrgb(primary, shiftTarget, 0.16);
    const primarySoft = mixSrgb(canvas, primary, 0.1);
    const surfaces = [builtIn.shell, builtIn.well, canvas, builtIn.raised, selection] as const;

    const textInks = [
      builtIn.text,
      builtIn.secondary,
      muted,
      primary,
      locked.rx,
      locked.tx,
      locked.conflict,
      locked.success,
      locked.warning,
      locked.signalWheat,
      locked.signalLavender,
      locked.signalTerracotta,
      locked.signalSlate,
    ];

    const inksPass = textInks.every((ink) => worstContrast(ink, surfaces) >= 4.5);
    const primarySoftPass =
      contrastRatio(builtIn.text, primarySoft) >= 4.5 && contrastRatio(primary, primarySoft) >= 4.5;
    const borderPass = worstContrast(builtIn.borderControl, surfaces) >= 3;
    const focusPass = worstContrast(focus, surfaces) >= 3;
    const buttonPass = [primary, primaryHover, primaryActive].every(
      (bg) => contrastRatio(bg, primaryText) >= 4.5,
    );

    if (inksPass && primarySoftPass && borderPass && focusPass && buttonPass) {
      const [pr, pg, pb] = hexToRgb(primary);
      const hover = isDark
        ? mixSrgb(builtIn.raised, '#FFFFFF', 0.06)
        : mixSrgb(builtIn.raised, '#000000', 0.03);
      const active = isDark
        ? mixSrgb(builtIn.raised, '#FFFFFF', 0.11)
        : mixSrgb(builtIn.raised, '#000000', 0.07);

      const palette: ResolvedThemePalette = {
        preset,
        mode,
        shell: builtIn.shell,
        well: builtIn.well,
        canvas,
        raised: builtIn.raised,
        text: builtIn.text,
        secondary: builtIn.secondary,
        line: builtIn.line,
        borderControl: builtIn.borderControl,
        primary,
        primaryHover,
        primaryActive,
        primaryText,
        primarySoft,
        primaryRing: `rgb(${pr} ${pg} ${pb} / ${isDark ? '0.34' : '0.24'})`,
        selection,
        focus,
        control: isDark ? builtIn.raised : canvas,
        input: isDark ? builtIn.well : canvas,
        hover,
        active,
        grid: mixSrgb(canvas, builtIn.line, 0.45),
        muted,
        ...locked,
        dangerHover: mixSrgb(locked.conflict, shiftTarget, 0.08),
        dangerActive: mixSrgb(locked.conflict, shiftTarget, 0.16),
        rxBg,
        txBg,
        successBg,
        warningBg,
        errorBg,
        conflictFill,
        conflictFillCanvas,
        signalWheatFill,
        signalWheatSwatch,
        signalLavenderFill,
        signalLavenderSwatch,
        signalTerracottaFill,
        signalTerracottaSwatch,
        signalSlateFill,
        signalSlateSwatch,
        adjustedAccent: Boolean(requestedAccent && primary !== requestedAccent),
        contrast: {
          primaryButton: contrastRatio(primary, primaryText),
          accentText: worstContrast(primary, surfaces),
          focusRing: worstContrast(focus, surfaces),
        },
      };
      if (overrides.canvas === undefined && overrides.accent === undefined) {
        BUILT_IN_PALETTE_CACHE.set(`${preset}:${mode}`, palette);
      }
      return { ok: true, palette };
    }
  }

  return { ok: false, mode };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function hasForbiddenOwnKey(record: Record<string, unknown>): boolean {
  return Object.getOwnPropertyNames(record).some((key) => FORBIDDEN_KEYS.has(key));
}

export type ThemeJsonImportErrorCode =
  | 'too-large'
  | 'read-failed'
  | 'invalid-utf8'
  | 'invalid-json'
  | 'invalid-root'
  | 'invalid-version-or-base'
  | 'invalid-mode-object'
  | 'invalid-override-key'
  | 'invalid-hex'
  | 'low-contrast-dark'
  | 'low-contrast-light';

export type ThemeJsonValidationResult =
  | {
      ok: true;
      doc: ThemeJsonV1;
      preview: {
        base: ThemePresetId;
        darkAccent: string;
        lightAccent: string;
        darkCanvas: string;
        lightCanvas: string;
      };
    }
  | {
      ok: false;
      code: ThemeJsonImportErrorCode;
    };

function cleanModeOverrides(overrides: ThemeModeOverrides): ThemeModeOverrides {
  const clean: ThemeModeOverrides = {};
  if (overrides.accent && isValidHexColor(overrides.accent)) {
    clean.accent = normalizeHex(overrides.accent);
  }
  if (overrides.canvas && isValidHexColor(overrides.canvas)) {
    clean.canvas = normalizeHex(overrides.canvas);
  }
  return clean;
}

/**
 * Strictly validates UTF-8 JSON v1 theme payload:
 * - <= 4096 bytes
 * - Root object has EXACTLY 4 required keys: `version`, `base`, `dark`, `light`
 * - Rejects prototype-pollution keys, extra keys, alpha/CSS/URL/script values, layout & engineering overrides
 * - Validates BOTH dark and light WCAG AA contrast without silently auto-adjusting colors.
 */
export function parseAndValidateThemeJsonV1(
  rawText: string,
  declaredByteLength?: number,
): ThemeJsonValidationResult {
  const actualByteLength = new TextEncoder().encode(rawText).byteLength;
  if (
    actualByteLength > MAX_THEME_JSON_BYTES ||
    (declaredByteLength !== undefined && declaredByteLength > MAX_THEME_JSON_BYTES)
  ) {
    return { ok: false, code: 'too-large' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, code: 'invalid-json' };
  }

  if (!isPlainRecord(parsed) || hasForbiddenOwnKey(parsed)) {
    return { ok: false, code: 'invalid-root' };
  }

  const rootKeys = Object.getOwnPropertyNames(parsed);
  if (
    rootKeys.length !== REQUIRED_JSON_ROOT_KEYS.length ||
    !REQUIRED_JSON_ROOT_KEYS.every((key) => Object.prototype.hasOwnProperty.call(parsed, key))
  ) {
    return { ok: false, code: 'invalid-root' };
  }

  if (parsed.version !== 1 || !isThemePresetId(parsed.base)) {
    return { ok: false, code: 'invalid-version-or-base' };
  }

  const base: ThemePresetId = parsed.base;
  const validatedOverrides: Record<ResolvedThemeMode, ThemeModeOverrides> = {
    dark: {},
    light: {},
  };

  for (const mode of ['dark', 'light'] as const) {
    const rawSection = parsed[mode];
    if (!isPlainRecord(rawSection) || hasForbiddenOwnKey(rawSection)) {
      return { ok: false, code: 'invalid-mode-object' };
    }
    for (const key of Object.getOwnPropertyNames(rawSection)) {
      if (!ALLOWED_MODE_OVERRIDE_KEYS.has(key)) {
        return { ok: false, code: 'invalid-override-key' };
      }
      const value = rawSection[key];
      if (!isValidHexColor(value)) {
        return { ok: false, code: 'invalid-hex' };
      }
      validatedOverrides[mode][key as keyof ThemeModeOverrides] = normalizeHex(value);
    }
  }

  const darkResult = resolveThemePalette(base, 'dark', validatedOverrides.dark, {
    autoAdjustAccent: false,
  });
  if (!darkResult.ok) {
    return { ok: false, code: 'low-contrast-dark' };
  }
  const lightResult = resolveThemePalette(base, 'light', validatedOverrides.light, {
    autoAdjustAccent: false,
  });
  if (!lightResult.ok) {
    return { ok: false, code: 'low-contrast-light' };
  }

  return {
    ok: true,
    doc: {
      version: 1,
      base,
      dark: cleanModeOverrides(validatedOverrides.dark),
      light: cleanModeOverrides(validatedOverrides.light),
    },
    preview: {
      base,
      darkAccent: darkResult.palette.primary,
      lightAccent: lightResult.palette.primary,
      darkCanvas: darkResult.palette.canvas,
      lightCanvas: lightResult.palette.canvas,
    },
  };
}

export function parseAndValidateThemeJsonBytes(bytes: Uint8Array): ThemeJsonValidationResult {
  if (bytes.byteLength > MAX_THEME_JSON_BYTES) {
    return { ok: false, code: 'too-large' };
  }
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return { ok: false, code: 'invalid-utf8' };
  }
  return parseAndValidateThemeJsonV1(text, bytes.byteLength);
}

export async function readAndValidateThemeJsonFile(file: File): Promise<ThemeJsonValidationResult> {
  if (file.size > MAX_THEME_JSON_BYTES) {
    return { ok: false, code: 'too-large' };
  }
  let buffer: ArrayBuffer;
  try {
    buffer = await file.arrayBuffer();
  } catch {
    return { ok: false, code: 'read-failed' };
  }
  return parseAndValidateThemeJsonBytes(new Uint8Array(buffer));
}

export function buildExportThemeJsonV1(prefs: AppearancePreferences): ThemeJsonV1 {
  const active = prefs.presets[prefs.activePreset];
  return {
    version: 1,
    base: prefs.activePreset,
    dark: cleanModeOverrides(active.dark),
    light: cleanModeOverrides(active.light),
  };
}

export function exportThemeJsonV1(prefs: AppearancePreferences): string {
  return `${JSON.stringify(buildExportThemeJsonV1(prefs), null, 2)}\n`;
}

function sanitizeStoredPreferences(raw: unknown): AppearancePreferences | null {
  if (!isPlainRecord(raw) || hasForbiddenOwnKey(raw)) return null;
  if (raw.version !== 1 || !isThemeMode(raw.mode) || !isThemePresetId(raw.activePreset)) {
    return null;
  }
  if (!isPlainRecord(raw.presets) || hasForbiddenOwnKey(raw.presets)) return null;

  const result = createDefaultAppearancePreferences();
  result.mode = raw.mode;
  result.activePreset = raw.activePreset;

  for (const preset of THEME_PRESET_IDS) {
    const entry = raw.presets[preset];
    if (entry === undefined) continue;
    if (!isPlainRecord(entry) || hasForbiddenOwnKey(entry)) return null;
    for (const mode of ['dark', 'light'] as const) {
      const section = entry[mode];
      if (section === undefined) continue;
      if (!isPlainRecord(section) || hasForbiddenOwnKey(section)) return null;
      const candidate: ThemeModeOverrides = {};
      for (const key of Object.getOwnPropertyNames(section)) {
        if (!ALLOWED_MODE_OVERRIDE_KEYS.has(key)) return null;
        const val = section[key];
        if (!isValidHexColor(val)) return null;
        candidate[key as keyof ThemeModeOverrides] = normalizeHex(val);
      }
      const checked = resolveThemePalette(preset, mode, candidate, { autoAdjustAccent: false });
      if (!checked.ok) return null;
      result.presets[preset][mode] = cleanModeOverrides(candidate);
    }
  }
  return result;
}

export type AppearanceStorageStatus = 'empty' | 'unreadable' | 'persisted';

export type LoadedAppearancePreferences = {
  prefs: AppearancePreferences;
  hasPersisted: boolean;
  status: AppearanceStorageStatus;
};

export function loadAppearancePreferences(): LoadedAppearancePreferences {
  let raw: string | null;
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return {
        prefs: createDefaultAppearancePreferences(),
        hasPersisted: false,
        status: 'unreadable',
      };
    }
    raw = window.localStorage.getItem(APPEARANCE_STORAGE_KEY);
  } catch {
    return {
      prefs: createDefaultAppearancePreferences(),
      hasPersisted: false,
      status: 'unreadable',
    };
  }
  if (raw === null) {
    return {
      prefs: createDefaultAppearancePreferences(),
      hasPersisted: false,
      status: 'empty',
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {
      prefs: createDefaultAppearancePreferences(),
      hasPersisted: false,
      status: 'empty',
    };
  }
  const sanitized = sanitizeStoredPreferences(parsed);
  if (!sanitized) {
    return {
      prefs: createDefaultAppearancePreferences(),
      hasPersisted: false,
      status: 'empty',
    };
  }
  return { prefs: sanitized, hasPersisted: true, status: 'persisted' };
}

export function saveAppearancePreferences(prefs: AppearancePreferences): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    window.localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(prefs));
    return true;
  } catch {
    return false;
  }
}

/**
 * Seamlessly migrates an existing user's explicit light/dark backend preference
 * when they upgrade to Wave 1D (readable storage with no local `autra.appearance.v1` saved yet),
 * while never overwriting persisted v1 preferences or unreadable storage.
 */
export function migrateLegacyAppearanceMode(
  current: AppearancePreferences,
  storageState: boolean | AppearanceStorageStatus,
  legacyAppearance: Appearance | undefined,
): { prefs: AppearancePreferences; migrated: boolean } {
  const canMigrate = typeof storageState === 'boolean' ? !storageState : storageState === 'empty';
  if (!canMigrate) return { prefs: current, migrated: false };
  if (legacyAppearance === 'dark' || legacyAppearance === 'light') {
    if (current.mode === legacyAppearance) return { prefs: current, migrated: false };
    const next = cloneAppearancePreferences(current);
    next.mode = legacyAppearance;
    return { prefs: next, migrated: true };
  }
  return { prefs: current, migrated: false };
}

export function querySystemDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return Boolean(window.matchMedia('(prefers-color-scheme: dark)').matches);
}

function encodeCheckMarkSvg(strokeHex: string): string {
  const encoded = `%23${strokeHex.slice(1).toLowerCase()}`;
  return `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='${encoded}' stroke-width='3' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M20 6 9 17l-5-5'/%3E%3C/svg%3E")`;
}

/**
 * Applies the active theme preset, resolved light/dark mode, and any custom overrides
 * directly to `:root` CSS attributes & custom properties without remounting React views.
 */
export function applyAppearanceToDocument(
  prefs: AppearancePreferences,
  systemDark = querySystemDark(),
): ResolvedThemePalette {
  const resolvedMode = resolveThemeMode(prefs.mode, systemDark);
  const overrides = prefs.presets[prefs.activePreset][resolvedMode];
  const resolved = resolveThemePalette(prefs.activePreset, resolvedMode, overrides, {
    autoAdjustAccent: false,
  });
  const palette = resolved.ok
    ? resolved.palette
    : (
        resolveThemePalette(
          prefs.activePreset,
          resolvedMode,
          {},
          {
            autoAdjustAccent: false,
          },
        ) as { ok: true; palette: ResolvedThemePalette }
      ).palette;

  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.dataset.theme = resolvedMode;
    root.dataset.themePreset = prefs.activePreset;
    root.style.colorScheme = resolvedMode;

    const hasAccent = Boolean(overrides.accent && resolved.ok);
    const hasCanvas = Boolean(overrides.canvas && resolved.ok);

    if (!hasAccent && !hasCanvas) {
      for (const prop of CUSTOM_OVERRIDE_CSS_VARS) {
        root.style.removeProperty(prop);
      }
    } else {
      if (hasCanvas) {
        root.style.setProperty('--canvas', palette.canvas.toLowerCase());
        root.style.setProperty('--control', palette.control.toLowerCase());
        root.style.setProperty('--input', palette.input.toLowerCase());
        root.style.setProperty('--grid', palette.grid.toLowerCase());
        root.style.setProperty('--info-bg', palette.rxBg.toLowerCase());
        root.style.setProperty('--direction-rx-bg', palette.rxBg.toLowerCase());
        root.style.setProperty('--data-teal-bg', palette.txBg.toLowerCase());
        root.style.setProperty('--direction-tx-bg', palette.txBg.toLowerCase());
        root.style.setProperty('--success-bg', palette.successBg.toLowerCase());
        root.style.setProperty('--warning-bg', palette.warningBg.toLowerCase());
        root.style.setProperty('--error-bg', palette.errorBg.toLowerCase());
        root.style.setProperty('--conflict-fill-canvas', palette.conflictFillCanvas.toLowerCase());
      } else {
        for (const prop of [
          '--canvas',
          '--control',
          '--input',
          '--grid',
          '--info-bg',
          '--direction-rx-bg',
          '--data-teal-bg',
          '--direction-tx-bg',
          '--success-bg',
          '--warning-bg',
          '--error-bg',
          '--conflict-fill-canvas',
        ] as const) {
          root.style.removeProperty(prop);
        }
      }

      if (hasAccent) {
        root.style.setProperty('--primary', palette.primary.toLowerCase());
        root.style.setProperty('--primary-hover', palette.primaryHover.toLowerCase());
        root.style.setProperty('--primary-active', palette.primaryActive.toLowerCase());
        root.style.setProperty('--primary-text', palette.primaryText.toLowerCase());
        root.style.setProperty('--selection', palette.selection.toLowerCase());
        root.style.setProperty('--focus', palette.focus.toLowerCase());
        root.style.setProperty('--primary-soft', palette.primarySoft.toLowerCase());
        root.style.setProperty('--primary-ring', palette.primaryRing);
        root.style.setProperty('--check-mark', encodeCheckMarkSvg(palette.primaryText));
      } else {
        for (const prop of [
          '--primary',
          '--primary-hover',
          '--primary-active',
          '--primary-text',
          '--selection',
          '--focus',
          '--primary-ring',
          '--check-mark',
        ] as const) {
          root.style.removeProperty(prop);
        }
        if (hasCanvas) {
          root.style.setProperty('--primary-soft', palette.primarySoft.toLowerCase());
        } else {
          root.style.removeProperty('--primary-soft');
        }
      }
    }

    document
      .querySelector<HTMLMetaElement>('meta[name="theme-color"]')
      ?.setAttribute('content', palette.shell.toLowerCase());
    document
      .querySelector<HTMLLinkElement>('link[rel="icon"]')
      ?.setAttribute(
        'href',
        resolvedMode === 'dark' ? '/logo-workbench-dark.png' : '/logo-workbench.png',
      );
  }

  return palette;
}

export function initializeAppearanceBeforePaint(): AppearancePreferences {
  const { prefs } = loadAppearancePreferences();
  applyAppearanceToDocument(prefs);
  return prefs;
}
