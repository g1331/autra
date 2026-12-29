import type { Appearance } from '../ipc/types';

export const THEME_PRESET_IDS = ['modern', 'harbor', 'slate', 'mono', 'coral'] as const;
export type ThemePresetId = (typeof THEME_PRESET_IDS)[number];

export const LEGACY_V1_PRESET_IDS = ['harbor', 'slate', 'mono', 'coral'] as const;
export type LegacyV1PresetId = (typeof LEGACY_V1_PRESET_IDS)[number];

export const THEME_MODES = ['system', 'dark', 'light'] as const;
export type ThemeMode = (typeof THEME_MODES)[number];
export type ResolvedThemeMode = 'dark' | 'light';

export const PRESET_SOURCES = ['default', 'explicit', 'legacy-unknown'] as const;
export type PresetSource = (typeof PRESET_SOURCES)[number];

export const DEFAULT_THEME_PRESET: ThemePresetId = 'modern';
export const DEFAULT_THEME_MODE: ThemeMode = 'system';
export const APPEARANCE_STORAGE_KEY = 'autra.appearance.v2';
export const LEGACY_APPEARANCE_STORAGE_KEY = 'autra.appearance.v1';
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
  version: 2;
  mode: ThemeMode;
  activePreset: ThemePresetId;
  presetSource: PresetSource;
  presets: Record<ThemePresetId, ThemePresetOverrides>;
};

export type CodeSyntaxPalette = {
  readonly comment: string;
  readonly keyword: string;
  readonly control: string;
  readonly preprocessor: string;
  readonly type: string;
  readonly fn: string;
  readonly variable: string;
  readonly number: string;
  readonly string: string;
  readonly tag: string;
  readonly attr: string;
  readonly xmlString: string;
  readonly punctuation: string;
  readonly lineNumber: string;
  readonly lineActive: string;
  readonly selection: string;
  readonly selectionText: string;
  readonly selectionInactive: string;
};

export type CoreThemePalette = {
  readonly shell: string;
  readonly well: string;
  readonly canvas: string;
  readonly raised: string;
  readonly quickInput: string;
  readonly welcomeTile: string;
  readonly control: string;
  readonly input: string;
  readonly hover: string;
  readonly active: string;
  readonly text: string;
  readonly secondary: string;
  readonly muted: string;
  readonly description: string;
  readonly placeholder: string;
  readonly titleFg: string;
  readonly railFg: string;
  readonly railMuted: string;
  readonly tabActiveFg: string;
  readonly tabInactiveFg: string;
  readonly line: string;
  readonly widgetLine: string;
  readonly inputLine: string;
  readonly borderControl: string;
  readonly primary: string;
  readonly primaryHover: string;
  readonly primaryActive: string;
  readonly primaryText: string;
  readonly accentFg: string;
  readonly buttonSecondary: string;
  readonly buttonSecondaryHover: string;
  readonly selection: string;
  readonly selectionText: string;
  readonly selectionInactive: string;
  readonly focusBase: string;
  readonly focus: string;
  readonly code: CodeSyntaxPalette;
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
    readonly primarySoft: string;
    readonly primaryRing: string;
    readonly linkFg: string;
    readonly linkFgHover: string;
    readonly inputFocusBorder: string;
    readonly dangerHover: string;
    readonly dangerActive: string;
    readonly grid: string;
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

function legacyCodePalette(
  mode: ResolvedThemeMode,
  base: {
    text: string;
    secondary: string;
    muted: string;
    selection: string;
    selectionText: string;
  },
): CodeSyntaxPalette {
  const locked = LOCKED_ENGINEERING_COLORS[mode];
  return {
    comment: base.muted,
    keyword: locked.rx,
    control: locked.rx,
    preprocessor: locked.signalLavender,
    type: locked.tx,
    fn: base.text,
    variable: base.text,
    number: locked.signalWheat,
    string: locked.success,
    tag: locked.rx,
    attr: locked.tx,
    xmlString: locked.success,
    punctuation: base.secondary,
    lineNumber: base.muted,
    lineActive: base.text,
    selection: base.selection,
    selectionText: base.selectionText,
    selectionInactive: base.selection,
  };
}

export const BUILT_IN_THEMES: Record<ThemePresetId, Record<ResolvedThemeMode, CoreThemePalette>> = {
  modern: {
    dark: {
      shell: '#181818',
      well: '#181818',
      canvas: '#1F1F1F',
      raised: '#202020',
      quickInput: '#222222',
      welcomeTile: '#2B2B2B',
      control: '#313131',
      input: '#313131',
      hover: '#2A2D2E',
      active: '#04395E',
      text: '#CCCCCC',
      secondary: '#A6A6A6',
      muted: '#A6A6A6',
      description: '#9D9D9D',
      placeholder: '#989898',
      titleFg: '#CCCCCC',
      railFg: '#D7D7D7',
      railMuted: '#868686',
      tabActiveFg: '#FFFFFF',
      tabInactiveFg: '#9D9D9D',
      line: '#2B2B2B',
      widgetLine: '#313131',
      inputLine: '#3C3C3C',
      borderControl: '#868686',
      primary: '#0078D4',
      primaryHover: '#026EC1',
      primaryActive: '#005FA9',
      primaryText: '#FFFFFF',
      accentFg: '#4DAAFC',
      buttonSecondary: '#00000000',
      buttonSecondaryHover: '#2B2B2B',
      selection: '#04395E',
      selectionText: '#FFFFFF',
      selectionInactive: '#37373D',
      focusBase: '#0078D4',
      focus: '#2488DB',
      code: {
        comment: '#6A9955',
        keyword: '#569CD6',
        control: '#C586C0',
        preprocessor: '#569CD6',
        type: '#4EC9B0',
        fn: '#DCDCAA',
        variable: '#9CDCFE',
        number: '#B5CEA8',
        string: '#CE9178',
        tag: '#569CD6',
        attr: '#9CDCFE',
        xmlString: '#CE9178',
        punctuation: '#CCCCCC',
        lineNumber: '#868686',
        lineActive: '#CCCCCC',
        selection: '#264F78',
        selectionText: '#FFFFFF',
        selectionInactive: '#3A3D41',
      },
    },
    light: {
      shell: '#F8F8F8',
      well: '#F8F8F8',
      canvas: '#FFFFFF',
      raised: '#F8F8F8',
      quickInput: '#F8F8F8',
      welcomeTile: '#F3F3F3',
      control: '#FFFFFF',
      input: '#FFFFFF',
      hover: '#F2F2F2',
      active: '#E8E8E8',
      text: '#3B3B3B',
      secondary: '#616161',
      muted: '#616161',
      description: '#3B3B3B',
      placeholder: '#767676',
      titleFg: '#1E1E1E',
      railFg: '#1F1F1F',
      railMuted: '#616161',
      tabActiveFg: '#3B3B3B',
      tabInactiveFg: '#616161',
      line: '#E5E5E5',
      widgetLine: '#E5E5E5',
      inputLine: '#CECECE',
      borderControl: '#707070',
      primary: '#005FB8',
      primaryHover: '#0258A8',
      primaryActive: '#004F99',
      primaryText: '#FFFFFF',
      accentFg: '#005FB8',
      buttonSecondary: '#E5E5E5',
      buttonSecondaryHover: '#CCCCCC',
      selection: '#E8E8E8',
      selectionText: '#000000',
      selectionInactive: '#E4E6F1',
      focusBase: '#005FB8',
      focus: '#005FB8',
      code: {
        comment: '#008000',
        keyword: '#0000FF',
        control: '#AF00DB',
        preprocessor: '#0000FF',
        type: '#267F99',
        fn: '#795E26',
        variable: '#001080',
        number: '#098658',
        string: '#A31515',
        tag: '#800000',
        attr: '#E50000',
        xmlString: '#0000FF',
        punctuation: '#3B3B3B',
        lineNumber: '#6E7681',
        lineActive: '#171184',
        selection: '#ADD6FF',
        selectionText: '#000000',
        selectionInactive: '#E5EBF1',
      },
    },
  },
  harbor: {
    dark: {
      shell: '#191F2B',
      well: '#1E2532',
      canvas: '#242B39',
      raised: '#2C3545',
      quickInput: '#2C3545',
      welcomeTile: '#1E2532',
      control: '#2C3545',
      input: '#1E2532',
      hover: '#394150',
      active: '#434B59',
      text: '#E5EBF5',
      secondary: '#B2BFD3',
      muted: '#A9B7CC',
      description: '#B2BFD3',
      placeholder: '#A9B7CC',
      titleFg: '#E5EBF5',
      railFg: '#E5EBF5',
      railMuted: '#B2BFD3',
      tabActiveFg: '#E5EBF5',
      tabInactiveFg: '#B2BFD3',
      line: '#3B475B',
      widgetLine: '#3B475B',
      inputLine: '#3B475B',
      borderControl: '#8999B1',
      primary: '#F6C879',
      primaryHover: '#F7CC84',
      primaryActive: '#F7D18E',
      primaryText: '#262014',
      accentFg: '#F6C879',
      buttonSecondary: '#2C3545',
      buttonSecondaryHover: '#394150',
      selection: '#313F54',
      selectionText: '#E5EBF5',
      selectionInactive: '#313F54',
      focusBase: '#9CD8FF',
      focus: '#9CD8FF',
      code: legacyCodePalette('dark', {
        text: '#E5EBF5',
        secondary: '#B2BFD3',
        muted: '#A9B7CC',
        selection: '#313F54',
        selectionText: '#E5EBF5',
      }),
    },
    light: {
      shell: '#E7ECF3',
      well: '#F1F5FA',
      canvas: '#FDFEFF',
      raised: '#E9EFF7',
      quickInput: '#E9EFF7',
      welcomeTile: '#F1F5FA',
      control: '#FDFEFF',
      input: '#FDFEFF',
      hover: '#E2E8F0',
      active: '#D9DEE6',
      text: '#182538',
      secondary: '#48596E',
      muted: '#4E5F74',
      description: '#48596E',
      placeholder: '#4E5F74',
      titleFg: '#182538',
      railFg: '#182538',
      railMuted: '#48596E',
      tabActiveFg: '#182538',
      tabInactiveFg: '#48596E',
      line: '#CFD8E5',
      widgetLine: '#CFD8E5',
      inputLine: '#CFD8E5',
      borderControl: '#65758B',
      primary: '#895407',
      primaryHover: '#7E4D06',
      primaryActive: '#734706',
      primaryText: '#FFFFFF',
      accentFg: '#895407',
      buttonSecondary: '#FDFEFF',
      buttonSecondaryHover: '#E2E8F0',
      selection: '#DEEBFB',
      selectionText: '#182538',
      selectionInactive: '#DEEBFB',
      focusBase: '#195BB5',
      focus: '#195BB5',
      code: legacyCodePalette('light', {
        text: '#182538',
        secondary: '#48596E',
        muted: '#4E5F74',
        selection: '#DEEBFB',
        selectionText: '#182538',
      }),
    },
  },
  slate: {
    dark: {
      shell: '#191B20',
      well: '#20232A',
      canvas: '#282C34',
      raised: '#303640',
      quickInput: '#303640',
      welcomeTile: '#20232A',
      control: '#303640',
      input: '#20232A',
      hover: '#3C424B',
      active: '#474C55',
      text: '#E6EAF0',
      secondary: '#B7C0CE',
      muted: '#AFB9C7',
      description: '#B7C0CE',
      placeholder: '#AFB9C7',
      titleFg: '#E6EAF0',
      railFg: '#E6EAF0',
      railMuted: '#B7C0CE',
      tabActiveFg: '#E6EAF0',
      tabInactiveFg: '#B7C0CE',
      line: '#414956',
      widgetLine: '#414956',
      inputLine: '#414956',
      borderControl: '#949FAF',
      primary: '#82BDFF',
      primaryHover: '#8CC2FF',
      primaryActive: '#96C8FF',
      primaryText: '#112235',
      accentFg: '#82BDFF',
      buttonSecondary: '#303640',
      buttonSecondaryHover: '#3C424B',
      selection: '#2D4157',
      selectionText: '#E6EAF0',
      selectionInactive: '#2D4157',
      focusBase: '#C1ADFF',
      focus: '#C1ADFF',
      code: legacyCodePalette('dark', {
        text: '#E6EAF0',
        secondary: '#B7C0CE',
        muted: '#AFB9C7',
        selection: '#2D4157',
        selectionText: '#E6EAF0',
      }),
    },
    light: {
      shell: '#E2E8F0',
      well: '#EBF0F6',
      canvas: '#F7F9FD',
      raised: '#E6EDF6',
      quickInput: '#E6EDF6',
      welcomeTile: '#EBF0F6',
      control: '#F7F9FD',
      input: '#F7F9FD',
      hover: '#DFE6EF',
      active: '#D6DCE5',
      text: '#182235',
      secondary: '#46566C',
      muted: '#4C5C72',
      description: '#46566C',
      placeholder: '#4C5C72',
      titleFg: '#182235',
      railFg: '#182235',
      railMuted: '#46566C',
      tabActiveFg: '#182235',
      tabInactiveFg: '#46566C',
      line: '#CBD4E1',
      widgetLine: '#CBD4E1',
      inputLine: '#CBD4E1',
      borderControl: '#607188',
      primary: '#1559BB',
      primaryHover: '#1352AC',
      primaryActive: '#124B9D',
      primaryText: '#FFFFFF',
      accentFg: '#1559BB',
      buttonSecondary: '#F7F9FD',
      buttonSecondaryHover: '#DFE6EF',
      selection: '#DFEAFE',
      selectionText: '#182235',
      selectionInactive: '#DFEAFE',
      focusBase: '#6B35B1',
      focus: '#6B35B1',
      code: legacyCodePalette('light', {
        text: '#182235',
        secondary: '#46566C',
        muted: '#4C5C72',
        selection: '#DFEAFE',
        selectionText: '#182235',
      }),
    },
  },
  mono: {
    dark: {
      shell: '#101010',
      well: '#181818',
      canvas: '#202020',
      raised: '#2A2A2A',
      quickInput: '#2A2A2A',
      welcomeTile: '#181818',
      control: '#2A2A2A',
      input: '#181818',
      hover: '#373737',
      active: '#414141',
      text: '#F4F4F4',
      secondary: '#BCBDBE',
      muted: '#B3B4B4',
      description: '#BCBDBE',
      placeholder: '#B3B4B4',
      titleFg: '#F4F4F4',
      railFg: '#F4F4F4',
      railMuted: '#BCBDBE',
      tabActiveFg: '#F4F4F4',
      tabInactiveFg: '#BCBDBE',
      line: '#3D3D3D',
      widgetLine: '#3D3D3D',
      inputLine: '#3D3D3D',
      borderControl: '#929292',
      primary: '#EAEAEA',
      primaryHover: '#ECECEC',
      primaryActive: '#EDEDED',
      primaryText: '#191919',
      accentFg: '#EAEAEA',
      buttonSecondary: '#2A2A2A',
      buttonSecondaryHover: '#373737',
      selection: '#373737',
      selectionText: '#F4F4F4',
      selectionInactive: '#373737',
      focusBase: '#ABD3FF',
      focus: '#ABD3FF',
      code: legacyCodePalette('dark', {
        text: '#F4F4F4',
        secondary: '#BCBDBE',
        muted: '#B3B4B4',
        selection: '#373737',
        selectionText: '#F4F4F4',
      }),
    },
    light: {
      shell: '#EBEBEB',
      well: '#F6F6F6',
      canvas: '#FFFFFF',
      raised: '#EEEEEE',
      quickInput: '#EEEEEE',
      welcomeTile: '#F6F6F6',
      control: '#FFFFFF',
      input: '#FFFFFF',
      hover: '#E7E7E7',
      active: '#DDDDDD',
      text: '#181818',
      secondary: '#525252',
      muted: '#595959',
      description: '#525252',
      placeholder: '#595959',
      titleFg: '#181818',
      railFg: '#181818',
      railMuted: '#525252',
      tabActiveFg: '#181818',
      tabInactiveFg: '#525252',
      line: '#DADADA',
      widgetLine: '#DADADA',
      inputLine: '#DADADA',
      borderControl: '#707070',
      primary: '#252525',
      primaryHover: '#222222',
      primaryActive: '#1F1F1F',
      primaryText: '#FFFFFF',
      accentFg: '#252525',
      buttonSecondary: '#FFFFFF',
      buttonSecondaryHover: '#E7E7E7',
      selection: '#E5E5E5',
      selectionText: '#181818',
      selectionInactive: '#E5E5E5',
      focusBase: '#245FAC',
      focus: '#245FAC',
      code: legacyCodePalette('light', {
        text: '#181818',
        secondary: '#525252',
        muted: '#595959',
        selection: '#E5E5E5',
        selectionText: '#181818',
      }),
    },
  },
  coral: {
    dark: {
      shell: '#151616',
      well: '#1B1C1C',
      canvas: '#222323',
      raised: '#2C2D2D',
      quickInput: '#2C2D2D',
      welcomeTile: '#1B1C1C',
      control: '#2C2D2D',
      input: '#1B1C1C',
      hover: '#393A3A',
      active: '#434444',
      text: '#F5F2EA',
      secondary: '#B9B9B4',
      muted: '#B1B2AE',
      description: '#B9B9B4',
      placeholder: '#B1B2AE',
      titleFg: '#F5F2EA',
      railFg: '#F5F2EA',
      railMuted: '#B9B9B4',
      tabActiveFg: '#F5F2EA',
      tabInactiveFg: '#B9B9B4',
      line: '#414443',
      widgetLine: '#414443',
      inputLine: '#414443',
      borderControl: '#969B98',
      primary: '#FF896E',
      primaryHover: '#FF927A',
      primaryActive: '#FF9C85',
      primaryText: '#29160E',
      accentFg: '#FF896E',
      buttonSecondary: '#2C2D2D',
      buttonSecondaryHover: '#393A3A',
      selection: '#45332E',
      selectionText: '#F5F2EA',
      selectionInactive: '#45332E',
      focusBase: '#FFD684',
      focus: '#FFD684',
      code: legacyCodePalette('dark', {
        text: '#F5F2EA',
        secondary: '#B9B9B4',
        muted: '#B1B2AE',
        selection: '#45332E',
        selectionText: '#F5F2EA',
      }),
    },
    light: {
      shell: '#E6E3DB',
      well: '#F1EEE7',
      canvas: '#FCFBF6',
      raised: '#EAE7DE',
      quickInput: '#EAE7DE',
      welcomeTile: '#F1EEE7',
      control: '#FCFBF6',
      input: '#FCFBF6',
      hover: '#E3E0D7',
      active: '#DAD7CE',
      text: '#222321',
      secondary: '#535750',
      muted: '#595D56',
      description: '#535750',
      placeholder: '#595D56',
      titleFg: '#222321',
      railFg: '#222321',
      railMuted: '#535750',
      tabActiveFg: '#222321',
      tabInactiveFg: '#535750',
      line: '#D3D0C6',
      widgetLine: '#D3D0C6',
      inputLine: '#D3D0C6',
      borderControl: '#6E726B',
      primary: '#AE3821',
      primaryHover: '#A0341E',
      primaryActive: '#922F1C',
      primaryText: '#FFFFFF',
      accentFg: '#AE3821',
      buttonSecondary: '#FCFBF6',
      buttonSecondaryHover: '#E3E0D7',
      selection: '#F8E3D8',
      selectionText: '#222321',
      selectionInactive: '#F8E3D8',
      focusBase: '#5F3AB5',
      focus: '#5F3AB5',
      code: legacyCodePalette('light', {
        text: '#222321',
        secondary: '#535750',
        muted: '#595D56',
        selection: '#F8E3D8',
        selectionText: '#222321',
      }),
    },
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
  '--button-secondary',
  '--grid',
  '--primary',
  '--primary-hover',
  '--primary-active',
  '--primary-text',
  '--accent-fg',
  '--link-fg',
  '--link-fg-hover',
  '--input-focus-border',
  '--selection',
  '--selection-text',
  '--focus',
  '--focus-base',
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

export function isLegacyV1PresetId(value: unknown): value is LegacyV1PresetId {
  return typeof value === 'string' && (LEGACY_V1_PRESET_IDS as readonly string[]).includes(value);
}

export function isThemeMode(value: unknown): value is ThemeMode {
  return typeof value === 'string' && (THEME_MODES as readonly string[]).includes(value);
}

export function isPresetSource(value: unknown): value is PresetSource {
  return typeof value === 'string' && (PRESET_SOURCES as readonly string[]).includes(value);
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

function deriveReadableForeground(
  seedHex: string,
  endpointHex: string,
  backgrounds: readonly string[],
  minRatio: number,
): string | null {
  for (let step = 0; step <= 100; step += 1) {
    const candidate = step === 0 ? seedHex : mixSrgb(seedHex, endpointHex, step / 100);
    if (worstContrast(candidate, backgrounds) >= minRatio) {
      return candidate;
    }
  }
  return null;
}

export function createDefaultAppearancePreferences(): AppearancePreferences {
  return {
    version: 2,
    mode: DEFAULT_THEME_MODE,
    activePreset: DEFAULT_THEME_PRESET,
    presetSource: 'default',
    presets: {
      modern: { dark: {}, light: {} },
      harbor: { dark: {}, light: {} },
      slate: { dark: {}, light: {} },
      mono: { dark: {}, light: {} },
      coral: { dark: {}, light: {} },
    },
  };
}

export function cloneAppearancePreferences(prefs: AppearancePreferences): AppearancePreferences {
  return {
    version: 2,
    mode: prefs.mode,
    activePreset: prefs.activePreset,
    presetSource: prefs.presetSource,
    presets: {
      modern: { dark: { ...prefs.presets.modern.dark }, light: { ...prefs.presets.modern.light } },
      harbor: { dark: { ...prefs.presets.harbor.dark }, light: { ...prefs.presets.harbor.light } },
      slate: { dark: { ...prefs.presets.slate.dark }, light: { ...prefs.presets.slate.light } },
      mono: { dark: { ...prefs.presets.mono.dark }, light: { ...prefs.presets.mono.light } },
      coral: { dark: { ...prefs.presets.coral.dark }, light: { ...prefs.presets.coral.light } },
    },
  };
}

export function hasAnyPresetOverrides(
  presets: Record<ThemePresetId, ThemePresetOverrides>,
): boolean {
  return THEME_PRESET_IDS.some((preset) => {
    const entry = presets[preset];
    return Boolean(
      entry.dark.accent || entry.dark.canvas || entry.light.accent || entry.light.canvas,
    );
  });
}

export function resolveThemeMode(mode: ThemeMode, systemDark: boolean): ResolvedThemeMode {
  if (mode === 'system') return systemDark ? 'dark' : 'light';
  return mode;
}

export type PaletteResolutionResult =
  { ok: true; palette: ResolvedThemePalette } | { ok: false; mode: ResolvedThemeMode };

const BUILT_IN_PALETTE_CACHE = new Map<string, ResolvedThemePalette>();

/**
 * Resolves a preset + mode + optional overrides (`accent`, `canvas`) into a full semantic palette.
 * - For `modern`:
 *   - Uses exact VS Code Dark/Light Modern table values when no overrides are present or when
 *     overrides explicitly match the official values.
 *   - Custom `accent` affects solid button (`primary`), derives readable `primaryText`, shifts
 *     `primaryHover` / `primaryActive` 8% / 16% away from `primaryText`, and independently derives
 *     `accentFg` (>= 4.5:1) and `focus` / `focusBase` (>= 3:1) in 1% sRGB steps toward the
 *     higher-contrast endpoint.
 *   - Custom `canvas` recalculates `grid`, `primarySoft`, engineering canvas tints, and re-checks
 *     all code syntax colors on `canvas` (>= 4.5:1).
 *   - Strict mode (`autoAdjustAccent: false`, JSON v1 import) rejects any input color that would
 *     require rewriting `primary` or fails canvas/engineering/code contrast.
 * - For legacy 4 presets (`harbor`, `slate`, `mono`, `coral`):
 *   - Preserves original validation, 8%/16% mixing, and `accentFg === primary` with zero drift.
 */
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
  const isModern = preset === 'modern';
  const isCustomAccent = Boolean(
    requestedAccent && (!isModern || requestedAccent !== builtIn.primary),
  );
  const maxSteps = autoAdjustAccent && isCustomAccent ? 100 : 0;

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
  const muted = builtIn.muted;
  const control = isModern ? (isDark ? builtIn.control : canvas) : isDark ? builtIn.raised : canvas;
  const input = isModern ? (isDark ? builtIn.input : canvas) : isDark ? builtIn.well : canvas;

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
  if (!dataFillPairs.every(([fg, bg]) => contrastRatio(fg, bg) >= 4.5)) {
    return { ok: false, mode };
  }

  if (isModern) {
    const codeTokensOnCanvas = [
      builtIn.code.comment,
      builtIn.code.keyword,
      builtIn.code.control,
      builtIn.code.preprocessor,
      builtIn.code.type,
      builtIn.code.fn,
      builtIn.code.variable,
      builtIn.code.number,
      builtIn.code.string,
      builtIn.code.tag,
      builtIn.code.attr,
      builtIn.code.xmlString,
      builtIn.code.punctuation,
      builtIn.code.lineNumber,
      builtIn.code.lineActive,
    ];
    if (!codeTokensOnCanvas.every((fg) => contrastRatio(fg, canvas) >= 4.5)) {
      return { ok: false, mode };
    }
    if (contrastRatio(builtIn.placeholder, input) < 4.5) {
      return { ok: false, mode };
    }
    const fixedDescSurfaces = [builtIn.shell, builtIn.well, canvas, builtIn.raised] as const;
    if (worstContrast(builtIn.description, fixedDescSurfaces) < 4.5) {
      return { ok: false, mode };
    }
  }

  for (let step = 0; step <= maxSteps; step += 1) {
    let primary = builtIn.primary;
    let primaryHover = builtIn.primaryHover;
    let primaryActive = builtIn.primaryActive;
    let primaryText = builtIn.primaryText;
    let accentFg = builtIn.accentFg;
    let selection = builtIn.selection;
    let selectionText = builtIn.selectionText;
    let focusBase = builtIn.focusBase;
    let focus = builtIn.focus;

    if (isModern) {
      if (isCustomAccent && requestedAccent) {
        primary = step === 0 ? requestedAccent : mixSrgb(requestedAccent, shiftTarget, step / 100);
        primaryText =
          contrastRatio(primary, TEXT_INK_DARK) > contrastRatio(primary, TEXT_INK_LIGHT)
            ? TEXT_INK_DARK
            : TEXT_INK_LIGHT;
        const hoverEndpoint = primaryText === TEXT_INK_LIGHT ? '#000000' : '#FFFFFF';
        primaryHover = mixSrgb(primary, hoverEndpoint, 0.08);
        primaryActive = mixSrgb(primary, hoverEndpoint, 0.16);
        selection = mixSrgb(canvas, primary, 0.12);
        selectionText =
          contrastRatio(selection, '#FFFFFF') > contrastRatio(selection, '#000000')
            ? '#FFFFFF'
            : '#000000';
      }

      const primarySoft = mixSrgb(canvas, primary, 0.1);
      const baseSurfaces = [builtIn.shell, builtIn.well, canvas, builtIn.raised] as const;
      const allSurfaces = [
        builtIn.shell,
        builtIn.well,
        canvas,
        builtIn.raised,
        selection,
        builtIn.selectionInactive,
        builtIn.hover,
        input,
        primarySoft,
      ] as const;

      if (isCustomAccent) {
        const fgEndpoint =
          worstContrast('#FFFFFF', allSurfaces) >= worstContrast('#000000', allSurfaces)
            ? '#FFFFFF'
            : '#000000';
        const derivedAccentFg = deriveReadableForeground(primary, fgEndpoint, allSurfaces, 4.5);
        const derivedFocusBase = deriveReadableForeground(primary, fgEndpoint, baseSurfaces, 3);
        const derivedFocus = deriveReadableForeground(primary, fgEndpoint, allSurfaces, 3);
        if (!derivedAccentFg || !derivedFocusBase || !derivedFocus) continue;
        accentFg = derivedAccentFg;
        focusBase = derivedFocusBase;
        focus = derivedFocus;
      }

      const textInks = [
        builtIn.text,
        builtIn.secondary,
        muted,
        accentFg,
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

      const inksPass = textInks.every((ink) => worstContrast(ink, allSurfaces) >= 4.5);
      const selectionTextPass = contrastRatio(selectionText, selection) >= 4.5;
      const borderPass = worstContrast(builtIn.borderControl, allSurfaces) >= 3;
      const focusBasePass = worstContrast(focusBase, baseSurfaces) >= 3;
      const focusPass = worstContrast(focus, allSurfaces) >= 3;
      const buttonTextPass = [primary, primaryHover, primaryActive].every(
        (bg) => contrastRatio(bg, primaryText) >= 4.5,
      );
      const buttonSurfacePass = worstContrast(primary, baseSurfaces) >= 3;

      if (
        inksPass &&
        selectionTextPass &&
        borderPass &&
        focusBasePass &&
        focusPass &&
        buttonTextPass &&
        buttonSurfacePass
      ) {
        const [pr, pg, pb] = hexToRgb(primary);
        const palette: ResolvedThemePalette = {
          preset,
          mode,
          ...builtIn,
          canvas,
          control,
          input,
          primary,
          primaryHover,
          primaryActive,
          primaryText,
          accentFg,
          linkFg: accentFg,
          linkFgHover: accentFg,
          inputFocusBorder: focus,
          selection,
          selectionText,
          focusBase,
          focus,
          primarySoft,
          primaryRing: `rgb(${pr} ${pg} ${pb} / ${isDark ? '0.34' : '0.24'})`,
          grid: mixSrgb(canvas, builtIn.line, 0.45),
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
            accentText: worstContrast(accentFg, allSurfaces),
            focusRing: worstContrast(focus, allSurfaces),
          },
        };
        if (overrides.canvas === undefined && overrides.accent === undefined) {
          BUILT_IN_PALETTE_CACHE.set(`${preset}:${mode}`, palette);
        }
        return { ok: true, palette };
      }
      continue;
    }

    // Legacy 4 presets (harbor / slate / mono / coral): exact existing resolution & zero drift.
    if (requestedAccent) {
      primary = step === 0 ? requestedAccent : mixSrgb(requestedAccent, shiftTarget, step / 100);
      accentFg = primary;
      selection = mixSrgb(canvas, primary, 0.12);
      focus = mixSrgb(primary, builtIn.text, 0.42);
      focusBase = focus;
      primaryText =
        contrastRatio(primary, TEXT_INK_DARK) > contrastRatio(primary, TEXT_INK_LIGHT)
          ? TEXT_INK_DARK
          : TEXT_INK_LIGHT;
    }

    primaryHover = mixSrgb(primary, shiftTarget, 0.08);
    primaryActive = mixSrgb(primary, shiftTarget, 0.16);
    const primarySoft = mixSrgb(canvas, primary, 0.1);
    const surfaces = [builtIn.shell, builtIn.well, canvas, builtIn.raised, selection] as const;

    const textInks = [
      builtIn.text,
      builtIn.secondary,
      muted,
      accentFg,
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
      contrastRatio(builtIn.text, primarySoft) >= 4.5 &&
      contrastRatio(accentFg, primarySoft) >= 4.5;
    const borderPass = worstContrast(builtIn.borderControl, surfaces) >= 3;
    const focusPass = worstContrast(focus, surfaces) >= 3;
    const buttonPass = [primary, primaryHover, primaryActive].every(
      (bg) => contrastRatio(bg, primaryText) >= 4.5,
    );

    if (inksPass && primarySoftPass && borderPass && focusPass && buttonPass) {
      const [pr, pg, pb] = hexToRgb(primary);
      const palette: ResolvedThemePalette = {
        preset,
        mode,
        ...builtIn,
        canvas,
        control,
        input,
        buttonSecondary: isDark ? builtIn.buttonSecondary : control,
        primary,
        primaryHover,
        primaryActive,
        primaryText,
        accentFg,
        linkFg: locked.rx,
        linkFgHover: primaryHover,
        inputFocusBorder: primary,
        selection,
        selectionText,
        focusBase,
        focus,
        primarySoft,
        primaryRing: `rgb(${pr} ${pg} ${pb} / ${isDark ? '0.34' : '0.24'})`,
        grid: mixSrgb(canvas, builtIn.line, 0.45),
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
          accentText: worstContrast(accentFg, surfaces),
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
 * - Root object has EXACTLY 4 required keys: `version`, `base`, `dark`, `light` (never leaks `presetSource`)
 * - `base` accepts all 5 built-in preset IDs (`modern | harbor | slate | mono | coral`)
 * - Rejects prototype-pollution keys, extra keys, alpha/CSS/URL/script values, layout & engineering overrides
 * - Validates BOTH dark and light WCAG AA contrast without silently auto-adjusting input colors.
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

function sanitizePresetsRecord(
  rawPresets: unknown,
  allowedIds: readonly ThemePresetId[],
  target: Record<ThemePresetId, ThemePresetOverrides>,
): boolean {
  if (!isPlainRecord(rawPresets) || hasForbiddenOwnKey(rawPresets)) return false;
  for (const preset of allowedIds) {
    if (!Object.prototype.hasOwnProperty.call(rawPresets, preset)) continue;
    const entry = rawPresets[preset];
    if (entry === undefined) continue;
    if (!isPlainRecord(entry) || hasForbiddenOwnKey(entry)) return false;
    for (const mode of ['dark', 'light'] as const) {
      if (!Object.prototype.hasOwnProperty.call(entry, mode)) continue;
      const section = entry[mode];
      if (section === undefined) continue;
      if (!isPlainRecord(section) || hasForbiddenOwnKey(section)) return false;
      const candidate: ThemeModeOverrides = {};
      for (const key of Object.getOwnPropertyNames(section)) {
        if (!ALLOWED_MODE_OVERRIDE_KEYS.has(key)) return false;
        const val = section[key];
        if (!isValidHexColor(val)) return false;
        candidate[key as keyof ThemeModeOverrides] = normalizeHex(val);
      }
      const checked = resolveThemePalette(preset, mode, candidate, { autoAdjustAccent: false });
      if (!checked.ok) return false;
      target[preset][mode] = cleanModeOverrides(candidate);
    }
  }
  return true;
}

function sanitizeStoredV2Preferences(raw: unknown): AppearancePreferences | null {
  if (!isPlainRecord(raw) || hasForbiddenOwnKey(raw)) return null;
  if (
    !Object.prototype.hasOwnProperty.call(raw, 'version') ||
    !Object.prototype.hasOwnProperty.call(raw, 'mode') ||
    !Object.prototype.hasOwnProperty.call(raw, 'activePreset') ||
    !Object.prototype.hasOwnProperty.call(raw, 'presetSource') ||
    !Object.prototype.hasOwnProperty.call(raw, 'presets') ||
    raw.version !== 2 ||
    !isThemeMode(raw.mode) ||
    !isThemePresetId(raw.activePreset) ||
    !isPresetSource(raw.presetSource)
  ) {
    return null;
  }

  const result = createDefaultAppearancePreferences();
  result.mode = raw.mode;
  result.activePreset = raw.activePreset;
  result.presetSource = raw.presetSource;

  if (!sanitizePresetsRecord(raw.presets, THEME_PRESET_IDS, result.presets)) {
    return null;
  }
  return result;
}

function sanitizeStoredV1Preferences(raw: unknown): {
  mode: ThemeMode;
  activePreset: LegacyV1PresetId;
  presets: Record<ThemePresetId, ThemePresetOverrides>;
} | null {
  if (!isPlainRecord(raw) || hasForbiddenOwnKey(raw)) return null;
  if (
    !Object.prototype.hasOwnProperty.call(raw, 'version') ||
    !Object.prototype.hasOwnProperty.call(raw, 'mode') ||
    !Object.prototype.hasOwnProperty.call(raw, 'activePreset') ||
    !Object.prototype.hasOwnProperty.call(raw, 'presets') ||
    raw.version !== 1 ||
    !isThemeMode(raw.mode) ||
    !isLegacyV1PresetId(raw.activePreset)
  ) {
    return null;
  }

  const defaults = createDefaultAppearancePreferences();
  if (!sanitizePresetsRecord(raw.presets, LEGACY_V1_PRESET_IDS, defaults.presets)) {
    return null;
  }
  return {
    mode: raw.mode,
    activePreset: raw.activePreset,
    presets: defaults.presets,
  };
}

export type AppearanceStorageStatus = 'empty' | 'corrupt' | 'unreadable' | 'persisted';

export type LoadedAppearancePreferences = {
  prefs: AppearancePreferences;
  hasPersisted: boolean;
  status: AppearanceStorageStatus;
  /** True when loaded from valid legacy `v1` and `v2` has not been persisted yet. */
  needsPersistMigration: boolean;
  /** True only when legacy `v1` default Harbor (all overrides empty) is reversibly migrated to Modern. */
  migratedFromLegacyHarbor: boolean;
};

/**
 * Pure 5-rule reader for local appearance storage (`autra.appearance.v2` with reversible
 * migration from `autra.appearance.v1`):
 *   1. Valid `v2` exists -> respect `activePreset` & `mode`, never re-run v1 rules.
 *   2. No `v2`, valid `v1` with `activePreset !== 'harbor'` or any override -> preserve intact + add empty `modern`.
 *   3. No `v2`, valid `v1` with `activePreset === 'harbor'` and all overrides empty -> switch once to `modern`
 *      preserving `mode`, flag `migratedFromLegacyHarbor: true` for reversible "Switch back to Harbor" notice.
 *   4. Neither `v2` nor `v1` exists -> fresh `modern` + `system` (`status: 'empty'`).
 *   5. Unreadable storage (`status: 'unreadable'`) or corrupt JSON / unknown version (`status: 'corrupt'`)
 *      -> fallback to `modern` + `system` in memory without overwriting stored raw data.
 */
export function loadAppearancePreferences(): LoadedAppearancePreferences {
  let rawV2: string | null;
  let rawV1: string | null;
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return {
        prefs: createDefaultAppearancePreferences(),
        hasPersisted: false,
        status: 'unreadable',
        needsPersistMigration: false,
        migratedFromLegacyHarbor: false,
      };
    }
    rawV2 = window.localStorage.getItem(APPEARANCE_STORAGE_KEY);
    rawV1 = rawV2 === null ? window.localStorage.getItem(LEGACY_APPEARANCE_STORAGE_KEY) : null;
  } catch {
    return {
      prefs: createDefaultAppearancePreferences(),
      hasPersisted: false,
      status: 'unreadable',
      needsPersistMigration: false,
      migratedFromLegacyHarbor: false,
    };
  }

  // Rule 1: `autra.appearance.v2` present
  if (rawV2 !== null) {
    let parsedV2: unknown;
    try {
      parsedV2 = JSON.parse(rawV2);
    } catch {
      return {
        prefs: createDefaultAppearancePreferences(),
        hasPersisted: false,
        status: 'corrupt',
        needsPersistMigration: false,
        migratedFromLegacyHarbor: false,
      };
    }
    const sanitizedV2 = sanitizeStoredV2Preferences(parsedV2);
    if (!sanitizedV2) {
      return {
        prefs: createDefaultAppearancePreferences(),
        hasPersisted: false,
        status: 'corrupt',
        needsPersistMigration: false,
        migratedFromLegacyHarbor: false,
      };
    }
    return {
      prefs: sanitizedV2,
      hasPersisted: true,
      status: 'persisted',
      needsPersistMigration: false,
      migratedFromLegacyHarbor: false,
    };
  }

  // Rules 2 & 3: No `v2`, inspect legacy `autra.appearance.v1` (never delete or overwrite `v1`)
  if (rawV1 !== null) {
    let parsedV1: unknown;
    try {
      parsedV1 = JSON.parse(rawV1);
    } catch {
      return {
        prefs: createDefaultAppearancePreferences(),
        hasPersisted: false,
        status: 'corrupt',
        needsPersistMigration: false,
        migratedFromLegacyHarbor: false,
      };
    }
    const sanitizedV1 = sanitizeStoredV1Preferences(parsedV1);
    if (!sanitizedV1) {
      return {
        prefs: createDefaultAppearancePreferences(),
        hasPersisted: false,
        status: 'corrupt',
        needsPersistMigration: false,
        migratedFromLegacyHarbor: false,
      };
    }

    const hasOverrides = hasAnyPresetOverrides(sanitizedV1.presets);
    if (sanitizedV1.activePreset === 'harbor' && !hasOverrides) {
      // Rule 3: legacy Harbor with all overrides empty -> reversible migration to Modern, preserving mode.
      const migrated: AppearancePreferences = {
        version: 2,
        mode: sanitizedV1.mode,
        activePreset: 'modern',
        presetSource: 'legacy-unknown',
        presets: sanitizedV1.presets,
      };
      return {
        prefs: migrated,
        hasPersisted: false,
        status: 'persisted',
        needsPersistMigration: true,
        migratedFromLegacyHarbor: true,
      };
    }

    // Rule 2: non-harbor preset or any custom override -> keep entire v1 intact + empty modern.
    const preserved: AppearancePreferences = {
      version: 2,
      mode: sanitizedV1.mode,
      activePreset: sanitizedV1.activePreset,
      presetSource: 'explicit',
      presets: sanitizedV1.presets,
    };
    return {
      prefs: preserved,
      hasPersisted: false,
      status: 'persisted',
      needsPersistMigration: true,
      migratedFromLegacyHarbor: false,
    };
  }

  // Rule 4: No local preference recorded yet
  return {
    prefs: createDefaultAppearancePreferences(),
    hasPersisted: false,
    status: 'empty',
    needsPersistMigration: false,
    migratedFromLegacyHarbor: false,
  };
}

export type AppearanceStorageWriteCheck = {
  readonly status: AppearanceStorageStatus;
  readonly allowed: boolean;
  readonly latestValidV2: AppearancePreferences | null;
  readonly rawV2: string | null;
  readonly rawV1: string | null;
};

/**
 * Re-verifies raw localStorage contents immediately before persisting a regular edit.
 * Protects corrupt or future-version `v2` (and corrupt `v1`) bytes from silent overwrite,
 * while surfacing the latest valid `v2` record for cross-window merge.
 */
export function inspectAppearanceStorageForWrite(): AppearanceStorageWriteCheck {
  let rawV2: string | null;
  let rawV1: string | null;
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return {
        status: 'unreadable',
        allowed: false,
        latestValidV2: null,
        rawV2: null,
        rawV1: null,
      };
    }
    rawV2 = window.localStorage.getItem(APPEARANCE_STORAGE_KEY);
    rawV1 = window.localStorage.getItem(LEGACY_APPEARANCE_STORAGE_KEY);
  } catch {
    return {
      status: 'unreadable',
      allowed: false,
      latestValidV2: null,
      rawV2: null,
      rawV1: null,
    };
  }

  if (rawV2 !== null) {
    try {
      const parsed = JSON.parse(rawV2);
      const valid = sanitizeStoredV2Preferences(parsed);
      if (!valid) {
        return {
          status: 'corrupt',
          allowed: false,
          latestValidV2: null,
          rawV2,
          rawV1,
        };
      }
      return {
        status: 'persisted',
        allowed: true,
        latestValidV2: valid,
        rawV2,
        rawV1,
      };
    } catch {
      return {
        status: 'corrupt',
        allowed: false,
        latestValidV2: null,
        rawV2,
        rawV1,
      };
    }
  }

  if (rawV1 !== null) {
    try {
      const parsed = JSON.parse(rawV1);
      const valid = sanitizeStoredV1Preferences(parsed);
      if (!valid) {
        return {
          status: 'corrupt',
          allowed: false,
          latestValidV2: null,
          rawV2: null,
          rawV1,
        };
      }
      return {
        status: 'persisted',
        allowed: true,
        latestValidV2: null,
        rawV2: null,
        rawV1,
      };
    } catch {
      return {
        status: 'corrupt',
        allowed: false,
        latestValidV2: null,
        rawV2: null,
        rawV1,
      };
    }
  }

  return {
    status: 'empty',
    allowed: true,
    latestValidV2: null,
    rawV2: null,
    rawV1: null,
  };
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
 * ONLY when storage is clean & empty (`status === 'empty'`), preserving `activePreset: 'modern'`
 * and never clobbering persisted, corrupt, or unreadable local storage.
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
        if (prefs.activePreset !== 'modern' && resolvedMode === 'light') {
          root.style.setProperty('--button-secondary', palette.buttonSecondary.toLowerCase());
        } else {
          root.style.removeProperty('--button-secondary');
        }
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
          '--button-secondary',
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
        root.style.setProperty('--accent-fg', palette.accentFg.toLowerCase());
        if (prefs.activePreset === 'modern') {
          root.style.setProperty('--link-fg', palette.linkFg.toLowerCase());
        } else {
          root.style.removeProperty('--link-fg');
        }
        root.style.setProperty('--link-fg-hover', palette.linkFgHover.toLowerCase());
        root.style.setProperty('--input-focus-border', palette.inputFocusBorder.toLowerCase());
        root.style.setProperty('--selection', palette.selection.toLowerCase());
        root.style.setProperty('--selection-text', palette.selectionText.toLowerCase());
        root.style.setProperty('--focus', palette.focus.toLowerCase());
        root.style.setProperty('--focus-base', palette.focusBase.toLowerCase());
        root.style.setProperty('--primary-soft', palette.primarySoft.toLowerCase());
        root.style.setProperty('--primary-ring', palette.primaryRing);
        root.style.setProperty('--check-mark', encodeCheckMarkSvg(palette.primaryText));
      } else {
        for (const prop of [
          '--primary',
          '--primary-hover',
          '--primary-active',
          '--primary-text',
          '--accent-fg',
          '--link-fg',
          '--link-fg-hover',
          '--input-focus-border',
          '--selection',
          '--selection-text',
          '--focus',
          '--focus-base',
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
