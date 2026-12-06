import { readLanguagePreference } from '../../i18n';
import type { LanguagePreference, Text } from '../../i18n';
import type { Appearance, ExecutionTools, UpdateChannel, UpdateCheckResult } from '../../ipc/types';
import type { Notice } from '../../shared/ui/forms';

export type SettingsState = {
  settingsOpen: boolean;
  settingsCategory: 'appearance' | 'language' | 'definitions' | 'tools' | 'updates';
  toolDraft: ExecutionTools;
  toolErrors: Partial<Record<keyof ExecutionTools, Text>>;
  settingsNotice: Notice;
  appearanceDraft: Appearance;
  languageDraft: LanguagePreference;
  savedLanguage: LanguagePreference;
  languageSaving: boolean;
  updateChannelDraft: UpdateChannel;
  updateCheck: UpdateCheckResult | null;
  updateChecking: boolean;
  updateInstalling: boolean;
  updateNotice: Notice;
};

export function initialSettingsState(): SettingsState {
  return {
    settingsOpen: false,
    settingsCategory: 'appearance',
    toolDraft: { compiler: '', objdump: '', git: '', python: '' },
    toolErrors: {},
    settingsNotice: null,
    appearanceDraft: 'system',
    languageDraft: readLanguagePreference(),
    savedLanguage: readLanguagePreference(),
    languageSaving: false,
    updateChannelDraft: 'stable',
    updateCheck: null,
    updateChecking: false,
    updateInstalling: false,
    updateNotice: null,
  };
}
