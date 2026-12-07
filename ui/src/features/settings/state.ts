import { readLanguagePreference } from '../../i18n';
import type { LanguagePreference, Text } from '../../i18n';
import type { Appearance, ExecutionTools, UpdateChannel, UpdateCheckResult } from '../../ipc/types';
import type { Notice } from '../../shared/ui/forms';

export type SettingsState = {
  settingsOpen: boolean;
  settingsCategory: 'appearance' | 'definitions' | 'tools' | 'updates';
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

export function normalizeToolDraft(tools?: ExecutionTools | null): ExecutionTools {
  return {
    compiler: tools?.compiler ?? '',
    objdump: tools?.objdump ?? '',
    git: tools?.git ?? '',
    python: tools?.python ?? '',
    cmake: tools?.cmake ?? '',
    ninja: tools?.ninja ?? '',
  };
}

export function initialSettingsState(): SettingsState {
  return {
    settingsOpen: false,
    settingsCategory: 'appearance',
    toolDraft: normalizeToolDraft(),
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
