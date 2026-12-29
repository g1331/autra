import i18next from 'i18next';
import { initReactI18next, useTranslation } from 'react-i18next';
import { backendResources } from './backend';
import { shellResources } from './shell';
import { editorResources } from './editors';
import { workflowResources } from './workflow';
import { controllerResources } from './controller';
import { actionResources } from './actions';
import { displayPath } from '../pathDisplay';

import type { Language as LanguagePreference } from '../ipc/bindings';
export type { Language as LanguagePreference } from '../ipc/bindings';
export type Language = 'zh-CN' | 'en';
export type MessageParams = Record<string, string | number | boolean | null>;
export type { LocalizedText } from '../ipc/bindings';
import type { LocalizedText, ProductMessage as Message } from '../ipc/bindings';
export type { ProductMessage as Message } from '../ipc/bindings';

type AssertEqualKeys<A, B> = [A] extends [B]
  ? [B] extends [A]
    ? true
    : { readonly missingInZh: Exclude<B, A> }
  : { readonly missingInEn: Exclude<A, B> };

export type CatalogParityChecks = [
  AssertEqualKeys<keyof (typeof shellResources)['zh-CN'], keyof (typeof shellResources)['en']>,
  AssertEqualKeys<keyof (typeof editorResources)['zh-CN'], keyof (typeof editorResources)['en']>,
  AssertEqualKeys<
    keyof (typeof workflowResources)['zh-CN'],
    keyof (typeof workflowResources)['en']
  >,
  AssertEqualKeys<
    keyof (typeof controllerResources)['zh-CN'],
    keyof (typeof controllerResources)['en']
  >,
  AssertEqualKeys<keyof (typeof actionResources)['zh-CN'], keyof (typeof actionResources)['en']>,
];
const _catalogParityVerified: CatalogParityChecks = [true, true, true, true, true];
void _catalogParityVerified;

/** Compile-time union of frontend localization keys verified for bilingual parity. */
export type I18nKey =
  | keyof (typeof shellResources)['zh-CN']
  | keyof (typeof editorResources)['zh-CN']
  | keyof (typeof workflowResources)['zh-CN']
  | keyof (typeof controllerResources)['zh-CN']
  | keyof (typeof actionResources)['zh-CN'];
/** Frontend-only composition retains nested messages until presentation. IPC stays LocalizedText. */
export type Text =
  LocalizedText | { key: string; params: MessageParams; values: Record<string, Text> } | Text[];
export function composedMessage(
  key: string,
  values: Record<string, Text>,
  params: MessageParams = {},
): Text {
  return { key, params, values };
}
export class ProductError extends Error {
  constructor(readonly text: Text) {
    super(typeof text === 'string' ? text : 'Product operation failed');
  }
}
export const message = (key: string, params: MessageParams = {}): Message => ({ key, params });
export function isMessage(value: unknown): value is Message {
  return (
    typeof value === 'object' &&
    value !== null &&
    'key' in value &&
    typeof value.key === 'string' &&
    'params' in value &&
    typeof value.params === 'object' &&
    value.params !== null &&
    !Array.isArray(value.params) &&
    Object.values(value.params).every(
      (param) =>
        param === null ||
        typeof param === 'string' ||
        typeof param === 'number' ||
        typeof param === 'boolean',
    )
  );
}
export function isLocalizedText(value: unknown): value is LocalizedText {
  return (
    typeof value === 'string' ||
    isMessage(value) ||
    (Array.isArray(value) && value.every(isLocalizedText))
  );
}
export function resolveLanguage(
  preference: LanguagePreference,
  systemLanguage = typeof navigator === 'undefined' ? 'en' : navigator.language,
): Language {
  return preference === 'system'
    ? systemLanguage.toLowerCase().startsWith('zh')
      ? 'zh-CN'
      : 'en'
    : preference;
}
const preferenceKey = 'autra.language';
export function readLanguagePreference(): LanguagePreference {
  try {
    const storage = typeof window !== 'undefined' ? window.localStorage : globalThis.localStorage;
    const saved = storage ? storage.getItem(preferenceKey) : null;
    return saved === 'zh-CN' || saved === 'en' ? saved : 'system';
  } catch {
    return 'system';
  }
}
export function persistLanguagePreference(preference: LanguagePreference): void {
  localStorage.setItem(preferenceKey, preference);
}
function catalogSlice(
  catalog: Record<Language, Record<string, string>>,
  language: Language,
): Record<string, string> {
  return catalog[language];
}
export const resources: Record<Language, { translation: Record<string, string> }> = {
  'zh-CN': {
    translation: {
      ...catalogSlice(backendResources, 'zh-CN'),
      ...catalogSlice(shellResources, 'zh-CN'),
      ...catalogSlice(editorResources, 'zh-CN'),
      ...catalogSlice(workflowResources, 'zh-CN'),
      ...catalogSlice(controllerResources, 'zh-CN'),
      ...catalogSlice(actionResources, 'zh-CN'),
    },
  },
  en: {
    translation: {
      ...catalogSlice(backendResources, 'en'),
      ...catalogSlice(shellResources, 'en'),
      ...catalogSlice(editorResources, 'en'),
      ...catalogSlice(workflowResources, 'en'),
      ...catalogSlice(controllerResources, 'en'),
      ...catalogSlice(actionResources, 'en'),
    },
  },
};
const chineseKeys = Object.keys(resources['zh-CN'].translation);
const englishKeys = Object.keys(resources.en.translation);
if (
  chineseKeys.length !== englishKeys.length ||
  chineseKeys.some((key) => !(key in resources.en.translation))
) {
  throw new Error('Incomplete bilingual localization resources');
}
export const i18n = i18next.createInstance();
void i18n.use(initReactI18next).init({
  resources,
  lng: resolveLanguage(readLanguagePreference()),
  supportedLngs: ['zh-CN', 'en'],
  fallbackLng: false,
  keySeparator: false,
  interpolation: { escapeValue: false },
  initAsync: false,
});
/**
 * `{{name, bare}}` inserts a backend message without its sentence-final mark: the template supplies
 * the punctuation (or bracket) that follows, so the result has exactly one whatever the backend wrote.
 */
i18n.services.formatter?.add('bare', (value) => String(value).replace(/\s*[。.！!？?；;]+$/, ''));
/**
 * `{{name, zhSpaceAfter}}` inserts a trailing space after an ASCII alphanumeric token in Chinese
 * templates (e.g. `预检 DBC` -> `预检 DBC 失败`) while leaving CJK-ending labels unchanged.
 */
i18n.services.formatter?.add('zhSpaceAfter', (value) => {
  const text = String(value);
  return /[A-Za-z0-9]$/.test(text) ? `${text} ` : text;
});
export function translate(key: string, params: Message['params'] = {}): string {
  const displayParams = { ...params };
  for (const name of ['path', 'file', 'directory', 'backup']) {
    const value = displayParams[name];
    if (typeof value === 'string') displayParams[name] = displayPath(value);
  }
  if (!i18n.exists(key, { ...displayParams, lng: i18n.language }))
    throw new Error(`Missing localization key: ${i18n.language}:${key}`);
  return i18n.t(key, displayParams);
}
export function localize(value: Text | null | undefined): string {
  if (value == null) return '';
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(localize).join('\n');
  const params =
    'values' in value
      ? {
          ...value.params,
          ...Object.fromEntries(
            Object.entries(value.values).map(([key, item]) => [key, localize(item)]),
          ),
        }
      : value.params;
  return translate(value.key, params);
}
export function useLocale() {
  useTranslation(undefined, { i18n });
  return { t: translate, text: localize, language: i18n.language as Language };
}
export function previewLanguage(preference: LanguagePreference): void {
  void i18n.changeLanguage(resolveLanguage(preference));
  if (typeof document !== 'undefined') document.documentElement.lang = i18n.language;
}
i18n.on('languageChanged', (language) => {
  if (typeof document !== 'undefined') {
    document.documentElement.lang = language;
    document.title = translate('controller.app.title');
  }
});
if (typeof document !== 'undefined') {
  document.documentElement.lang = i18n.language;
  document.title = translate('controller.app.title');
}
