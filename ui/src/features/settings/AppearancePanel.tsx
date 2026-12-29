import { useMemo, useRef, useState, type ChangeEvent } from 'react';
import { Check, Download, Monitor, Moon, RotateCcw, Sun, Undo2, Upload } from 'lucide-react';
import { useLocale, type I18nKey } from '../../i18n';
import { Button, iconSize } from '../../shared/ui';
import {
  ACCENT_SWATCH_PRESETS,
  THEME_MODES,
  THEME_PRESET_IDS,
  exportThemeJsonV1,
  isValidHexColor,
  readAndValidateThemeJsonFile,
  resolveThemePalette,
  type ThemeJsonImportErrorCode,
  type ThemeJsonV1,
  type ThemeMode,
  type ThemePresetId,
} from '../../app/theme';
import { useAppearance } from '../../app/useAppearance';

type PendingImport = {
  doc: ThemeJsonV1;
  preview: {
    base: ThemePresetId;
    darkAccent: string;
    lightAccent: string;
    darkCanvas: string;
    lightCanvas: string;
  };
};

type FeedbackState = {
  tone: 'info' | 'error';
  text: string;
} | null;

const IMPORT_ERROR_KEYS: Record<ThemeJsonImportErrorCode, I18nKey> = {
  'too-large': 'shell.settings.themeImportErr.tooLarge',
  'read-failed': 'shell.settings.themeImportErr.readFailed',
  'invalid-utf8': 'shell.settings.themeImportErr.invalidUtf8',
  'invalid-json': 'shell.settings.themeImportErr.invalidJson',
  'invalid-root': 'shell.settings.themeImportErr.invalidRoot',
  'invalid-version-or-base': 'shell.settings.themeImportErr.invalidVersionOrBase',
  'invalid-mode-object': 'shell.settings.themeImportErr.invalidModeObject',
  'invalid-override-key': 'shell.settings.themeImportErr.invalidOverrideKey',
  'invalid-hex': 'shell.settings.themeImportErr.invalidHex',
  'low-contrast-dark': 'shell.settings.themeImportErr.lowContrastDark',
  'low-contrast-light': 'shell.settings.themeImportErr.lowContrastLight',
};

const MODE_LABEL_KEYS: Record<ThemeMode, I18nKey> = {
  system: 'shell.settings.system',
  dark: 'shell.settings.dark',
  light: 'shell.settings.light',
};

const PRESET_LABEL_KEYS: Record<ThemePresetId, I18nKey> = {
  modern: 'shell.settings.preset.modern',
  harbor: 'shell.settings.preset.harbor',
  slate: 'shell.settings.preset.slate',
  mono: 'shell.settings.preset.mono',
  coral: 'shell.settings.preset.coral',
};

const PRESET_SUMMARY_KEYS: Record<ThemePresetId, I18nKey> = {
  modern: 'shell.settings.presetSummary.modern',
  harbor: 'shell.settings.presetSummary.harbor',
  slate: 'shell.settings.presetSummary.slate',
  mono: 'shell.settings.presetSummary.mono',
  coral: 'shell.settings.presetSummary.coral',
};

function ModeIcon({ mode }: { mode: ThemeMode }) {
  if (mode === 'dark') return <Moon size={iconSize.inline} aria-hidden="true" />;
  if (mode === 'light') return <Sun size={iconSize.inline} aria-hidden="true" />;
  return <Monitor size={iconSize.inline} aria-hidden="true" />;
}

export function AppearancePanel() {
  const { t } = useLocale();
  const appearance = useAppearance();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [hexDraft, setHexDraft] = useState<string | null>(null);
  const [pendingImport, setPendingImport] = useState<PendingImport | null>(null);
  const [feedback, setFeedback] = useState<FeedbackState>(null);

  const activePreset = appearance.prefs.activePreset;
  const resolvedMode = appearance.resolvedMode;
  const activeOverrides = appearance.prefs.presets[activePreset][resolvedMode];
  const activeCanvasOverride = activeOverrides.canvas;
  const hasCustomAccent = Boolean(activeOverrides.accent);
  const appliedHex = appearance.palette.primary;
  const appliedHexUpper = appliedHex.toUpperCase();
  const hexValue = hexDraft ?? appliedHex;
  const resolvedSwatchHexes = useMemo(() => {
    const map = new Map<string, string>();
    for (const swatch of ACCENT_SWATCH_PRESETS) {
      const overrides = activeCanvasOverride
        ? { canvas: activeCanvasOverride, accent: swatch.hex }
        : { accent: swatch.hex };
      const resolved = resolveThemePalette(activePreset, resolvedMode, overrides, {
        autoAdjustAccent: true,
      });
      map.set(
        swatch.id,
        resolved.ok ? resolved.palette.primary.toUpperCase() : swatch.hex.toUpperCase(),
      );
    }
    return map;
  }, [activePreset, resolvedMode, activeCanvasOverride]);

  function handleSelectMode(mode: ThemeMode) {
    setHexDraft(null);
    setPendingImport(null);
    appearance.setMode(mode);
    setFeedback(null);
  }

  function handleSelectPreset(preset: ThemePresetId) {
    setHexDraft(null);
    setPendingImport(null);
    appearance.setPreset(preset);
    setFeedback(null);
  }

  function applyAccentColor(hex: string) {
    setPendingImport(null);
    const result = appearance.setCustomAccent(hex);
    if (!result.ok) {
      setFeedback({
        tone: 'error',
        text:
          result.reason === 'invalid-hex'
            ? t('shell.settings.accentInvalidHex')
            : t('shell.settings.accentUnresolvable'),
      });
      return;
    }
    setHexDraft(null);
    setFeedback(
      result.adjusted
        ? {
            tone: 'info',
            text: t('shell.settings.accentAdjusted', { hex: result.appliedHex }),
          }
        : null,
    );
  }

  function handleHexInputChange(event: ChangeEvent<HTMLInputElement>) {
    const raw = event.target.value;
    setHexDraft(raw);
    const trimmed = raw.trim();
    if (isValidHexColor(trimmed)) {
      applyAccentColor(trimmed);
    } else {
      setFeedback({ tone: 'error', text: t('shell.settings.accentInvalidHex') });
    }
  }

  function handleHexBlur() {
    if (hexDraft !== null && !isValidHexColor(hexDraft.trim())) {
      setHexDraft(null);
    }
  }

  function handleResetAccent() {
    setHexDraft(null);
    setPendingImport(null);
    appearance.clearCustomAccent();
    setFeedback(null);
  }

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const input = event.target;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    setPendingImport(null);
    setFeedback(null);
    try {
      const validation = await readAndValidateThemeJsonFile(file);
      if (!validation.ok) {
        setFeedback({ tone: 'error', text: t(IMPORT_ERROR_KEYS[validation.code]) });
        return;
      }
      setPendingImport({ doc: validation.doc, preview: validation.preview });
    } catch {
      setFeedback({ tone: 'error', text: t(IMPORT_ERROR_KEYS['read-failed']) });
    }
  }

  function handleApplyImport() {
    if (!pendingImport) return;
    appearance.applyImportedTheme(pendingImport.doc);
    setPendingImport(null);
    setHexDraft(null);
    setFeedback({ tone: 'info', text: t('shell.settings.themeImportApplied') });
  }

  function handleCancelImport() {
    setPendingImport(null);
    setFeedback(null);
  }

  function handleExportJson() {
    const payload = exportThemeJsonV1(appearance.prefs);
    const blob = new Blob([payload], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `autra-${appearance.prefs.activePreset}.json`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setFeedback({ tone: 'info', text: t('shell.settings.themeExported') });
  }

  function handleResetDefaults() {
    setHexDraft(null);
    setPendingImport(null);
    appearance.resetToDefaults();
    setFeedback({ tone: 'info', text: t('shell.settings.themeResetDone') });
  }

  function handleUndoReset() {
    setHexDraft(null);
    setPendingImport(null);
    if (appearance.undoReset()) {
      setFeedback({ tone: 'info', text: t('shell.settings.themeResetUndone') });
    }
  }

  return (
    <div className="appearance-panel" data-testid="appearance-panel">
      <div className="appearance-row">
        <span className="appearance-row-label">{t('shell.settings.colorMode')}</span>
        <div
          className="appearance-mode-group"
          role="group"
          aria-label={t('shell.settings.colorMode')}
          data-testid="appearance-mode-group"
        >
          {THEME_MODES.map((mode) => (
            <Button
              key={mode}
              variant="secondary"
              size="sm"
              className="appearance-mode-btn"
              icon={<ModeIcon mode={mode} />}
              aria-pressed={appearance.prefs.mode === mode}
              data-testid={`appearance-mode-${mode}`}
              onClick={() => handleSelectMode(mode)}
            >
              {t(MODE_LABEL_KEYS[mode])}
            </Button>
          ))}
        </div>
      </div>

      <div
        className="appearance-preset-grid"
        role="group"
        aria-label={t('shell.settings.themePreset')}
        data-testid="appearance-preset-grid"
      >
        {THEME_PRESET_IDS.map((presetId) => {
          const isActive = activePreset === presetId;
          return (
            <Button
              key={presetId}
              variant="ghost"
              size="md"
              className="appearance-preset-card"
              aria-pressed={isActive}
              title={t(PRESET_SUMMARY_KEYS[presetId])}
              data-testid={`appearance-preset-${presetId}`}
              onClick={() => handleSelectPreset(presetId)}
            >
              <span
                className="appearance-microdesk"
                data-theme-scope={presetId}
                data-theme={resolvedMode}
                aria-hidden="true"
              >
                <span className="appearance-micro-side">
                  <span className="appearance-micro-bar is-accent is-w80" />
                  <span className="appearance-micro-bar is-border is-w58" />
                  <span className="appearance-micro-bar is-border is-w72" />
                </span>
                <span className="appearance-micro-main">
                  <span className="appearance-micro-bar is-text is-w80" />
                  <span className="appearance-micro-bar is-secondary is-w58" />
                  <span className="appearance-micro-bar is-line is-w72" />
                  <span className="appearance-micro-bar is-accent is-w42" />
                </span>
              </span>
              <span className="appearance-preset-cap">
                <span className="appearance-preset-name">{t(PRESET_LABEL_KEYS[presetId])}</span>
                {isActive ? (
                  <Check
                    size={iconSize.inline}
                    className="appearance-preset-check"
                    aria-hidden="true"
                  />
                ) : null}
              </span>
            </Button>
          );
        })}
      </div>

      <div className="appearance-row appearance-accent-row">
        <span className="appearance-row-label" data-testid="appearance-accent-heading">
          {resolvedMode === 'dark'
            ? t('shell.settings.accentDark')
            : t('shell.settings.accentLight')}
        </span>
        <div className="appearance-accent-controls">
          <div className="appearance-swatches">
            {ACCENT_SWATCH_PRESETS.map((swatch) => {
              const isSelected =
                appliedHexUpper === swatch.hex.toUpperCase() ||
                resolvedSwatchHexes.get(swatch.id) === appliedHexUpper;
              return (
                <Button
                  key={swatch.id}
                  variant="ghost"
                  size="sm"
                  className="appearance-swatch-btn"
                  aria-label={t(swatch.labelKey)}
                  aria-pressed={isSelected}
                  title={swatch.hex}
                  data-testid={`appearance-swatch-${swatch.id}`}
                  icon={
                    <span
                      className={`appearance-swatch-dot${isSelected ? ' is-selected' : ''}`}
                      data-accent-swatch={swatch.id}
                    >
                      {isSelected ? (
                        <Check
                          size={iconSize.inline}
                          strokeWidth={2.75}
                          className="appearance-swatch-check"
                          aria-hidden="true"
                        />
                      ) : null}
                    </span>
                  }
                  onClick={() => applyAccentColor(swatch.hex)}
                />
              );
            })}
          </div>
          <input
            type="color"
            className="appearance-color-picker"
            aria-label={t('shell.settings.accentPick')}
            value={appliedHex}
            data-testid="appearance-color-picker"
            onChange={(event) => applyAccentColor(event.target.value)}
          />
          <input
            type="text"
            className="mono appearance-hex-input"
            aria-label={t('shell.settings.accentHex')}
            spellCheck={false}
            value={hexValue}
            data-testid="appearance-hex-input"
            onChange={handleHexInputChange}
            onBlur={handleHexBlur}
          />
          <Button
            variant="secondary"
            size="sm"
            disabled={!hasCustomAccent}
            disabledReason={t('shell.settings.accentUsingPreset')}
            data-testid="appearance-accent-reset"
            onClick={handleResetAccent}
          >
            {t('shell.settings.accentUsePreset')}
          </Button>
        </div>
      </div>

      <div className="appearance-metrics" data-testid="appearance-contrast-metrics">
        <div className="appearance-metric">
          <span className="appearance-metric-label">{t('shell.settings.contrastPrimaryBtn')}</span>
          <code className="mono appearance-metric-value" data-testid="contrast-primary-btn">
            {appearance.palette.contrast.primaryButton.toFixed(2)} : 1
          </code>
        </div>
        <div className="appearance-metric">
          <span className="appearance-metric-label">{t('shell.settings.contrastAccentText')}</span>
          <code className="mono appearance-metric-value" data-testid="contrast-accent-text">
            {appearance.palette.contrast.accentText.toFixed(2)} : 1
          </code>
        </div>
        <div className="appearance-metric">
          <span className="appearance-metric-label">{t('shell.settings.contrastFocusRing')}</span>
          <code className="mono appearance-metric-value" data-testid="contrast-focus-ring">
            {appearance.palette.contrast.focusRing.toFixed(2)} : 1
          </code>
        </div>
      </div>

      <div className="appearance-locked-strip" data-testid="appearance-locked-eng">
        <span className="appearance-locked-chip is-rx">{t('shell.settings.lockedEngRx')}</span>
        <span className="appearance-locked-chip is-tx">{t('shell.settings.lockedEngTx')}</span>
        <span className="appearance-locked-chip is-conflict">
          {t('shell.settings.lockedEngConflict')}
        </span>
        <span className="appearance-locked-chip is-warning">
          {t('shell.settings.lockedEngWarning')}
        </span>
        <span className="appearance-locked-chip is-pass">{t('shell.settings.lockedEngPass')}</span>
        <span className="appearance-locked-tag">{t('shell.settings.lockedEngLabel')}</span>
      </div>

      {pendingImport ? (
        <div className="appearance-import-preview" data-testid="appearance-import-preview">
          <div className="appearance-import-summary">
            <span className="mono">
              {t('shell.settings.themeImportPreview', {
                preset: t(PRESET_LABEL_KEYS[pendingImport.preview.base]),
                dark: pendingImport.preview.darkAccent,
                light: pendingImport.preview.lightAccent,
              })}
            </span>
            {pendingImport.doc.dark.canvas || pendingImport.doc.light.canvas ? (
              <span className="mono appearance-import-canvas">
                {t('shell.settings.themeImportPreviewCanvas', {
                  dark: pendingImport.preview.darkCanvas,
                  light: pendingImport.preview.lightCanvas,
                })}
              </span>
            ) : null}
          </div>
          <div className="appearance-import-actions">
            <Button
              variant="secondary"
              size="sm"
              className="appearance-apply-import-btn"
              data-testid="appearance-apply-import"
              onClick={handleApplyImport}
            >
              {t('shell.settings.themeApplyImport')}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              data-testid="appearance-cancel-import"
              onClick={handleCancelImport}
            >
              {t('action.cancel')}
            </Button>
          </div>
        </div>
      ) : null}

      <div className="appearance-actions-row">
        <div className="appearance-actions-group">
          <Button
            variant="secondary"
            size="sm"
            icon={<Upload size={iconSize.inline} aria-hidden="true" />}
            data-testid="appearance-import-btn"
            onClick={() => fileInputRef.current?.click()}
          >
            {t('shell.settings.themeImportJson')}
          </Button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            aria-label={t('shell.settings.themeImportFileLabel')}
            data-testid="appearance-import-input"
            hidden
            onChange={(event) => void handleFileChange(event)}
          />
          <Button
            variant="secondary"
            size="sm"
            icon={<Download size={iconSize.inline} aria-hidden="true" />}
            data-testid="appearance-export-btn"
            onClick={handleExportJson}
          >
            {t('shell.settings.themeExportJson')}
          </Button>
        </div>
        <div className="appearance-actions-group">
          {appearance.undoResetSnapshot ? (
            <Button
              variant="secondary"
              size="sm"
              icon={<Undo2 size={iconSize.inline} aria-hidden="true" />}
              data-testid="appearance-undo-reset"
              onClick={handleUndoReset}
            >
              {t('shell.settings.themeUndoReset')}
            </Button>
          ) : null}
          <Button
            variant="ghost"
            size="sm"
            icon={<RotateCcw size={iconSize.inline} aria-hidden="true" />}
            data-testid="appearance-reset-defaults"
            onClick={handleResetDefaults}
          >
            {t('action.restoreDefaults')}
          </Button>
        </div>
      </div>

      {feedback ? (
        <p
          className={`appearance-feedback${feedback.tone === 'error' ? ' is-error' : ''}`}
          role={feedback.tone === 'error' ? 'alert' : 'status'}
          aria-live="polite"
          data-testid="appearance-feedback"
        >
          {feedback.text}
        </p>
      ) : null}
      {!appearance.storageAvailable ? (
        <p
          className="appearance-feedback appearance-storage-warning"
          role="status"
          aria-live="polite"
          data-testid="appearance-storage-warning"
        >
          {appearance.storageStatus === 'corrupt'
            ? t('shell.settings.themeStorageCorruptSessionOnly')
            : t('shell.settings.themeStorageSessionOnly')}
        </p>
      ) : null}
    </div>
  );
}
