import { useCallback, useEffect, useRef } from 'react';
import {
  AlertTriangle,
  CircleCheck,
  CircleDashed,
  CircleX,
  FolderOpen,
  Hammer,
  Info,
  LoaderCircle,
  Search,
  X,
} from 'lucide-react';
import { CopyText, OwnedLog } from '../../shared/ui/Dialog';
import { SelectField } from '../../shared/ui/SelectField';
import { iconSize } from '../../shared/ui/icons';
import { useLocale } from '../../i18n';
import { displayPath } from '../../pathDisplay';
import type { Workbench } from '../../app/useWorkbench';
import {
  deriveExternalSdkStatus,
  formatAutosarReleaseDisplay,
  normalizeExternalMcalArMinor,
} from './externalSdkStatus';

export function ExternalSdkSeamSection({
  controller,
  active = true,
}: {
  controller: Workbench;
  active?: boolean;
}) {
  const { t, text } = useLocale();
  const sectionRef = useRef<HTMLElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const {
    native,
    externalSdkDirectory,
    externalMcalArMinor = null,
    externalSdkProbe: probe,
    externalSdkProbeError: probeError = null,
    externalSdkProbing: probing = false,
    externalSdkFocusRequestId = null,
    consumeExternalSdkFocus,
    externalSdkBuild: build,
    chooseDirectory,
    changeExternalSdkDirectory,
    clearExternalSdkDirectory,
    changeExternalMcalArMinor,
    probeExternalSdk,
    verifyExternalSdkBuild,
    persistProjectPaths,
  } = controller;
  const handledFocusIdRef = useRef<number | null>(null);
  const busy = Boolean(controller.busy);
  const projectPaths = controller.capabilities?.projectPaths ?? null;
  const hasPath = Boolean(externalSdkDirectory.trim());
  const normalizedArMinor = normalizeExternalMcalArMinor(externalMcalArMinor);
  const sdkStatus = deriveExternalSdkStatus({
    directory: externalSdkDirectory,
    probe: probe ?? null,
    probeError: probeError ?? null,
  });
  const missingHeaderCount = probe?.missingRequiredHeaders.length ?? 0;
  const detectedReleaseDisplay = formatAutosarReleaseDisplay(probe?.detectedAutosarRelease);
  const overrideReleaseDisplay = formatAutosarReleaseDisplay(normalizedArMinor);
  const releaseBadge = (() => {
    if (!probe) return null;
    if (overrideReleaseDisplay) {
      return {
        isOverride: true,
        label: t('shell.delivery.externalSdkReleaseOverrideTag', {
          release: overrideReleaseDisplay,
        }),
      };
    }
    if (detectedReleaseDisplay) {
      return {
        isOverride: false,
        label: t('shell.delivery.externalSdkReleaseAutoTag', {
          release: detectedReleaseDisplay,
        }),
      };
    }
    if (!probe.autosarReleaseDiagnostic) {
      return {
        isOverride: false,
        label: t('shell.delivery.externalSdkReleaseDefaultTag', {
          release: 'R24-11 (4.10)',
        }),
      };
    }
    return null;
  })();
  const foundOptionalHeaders = probe?.optionalHeaders.filter((item) => item.found) ?? [];
  const verifyBlockedByProbe = Boolean(
    (probe !== null && !probe.readyForConfigOnlyBuild) || probeError !== null,
  );
  const verifyDisabled = busy || probing || !native || !hasPath || verifyBlockedByProbe;
  const verifyDisabledTitle = !verifyDisabled
    ? undefined
    : busy
      ? t('shell.busy', { operation: text(controller.busy) })
      : probing
        ? t('shell.delivery.externalSdkStatusProbing')
        : !native
          ? t('controller.error.desktopRequired')
          : !hasPath
            ? t('shell.delivery.externalSdkVerifyNeedPath')
            : sdkStatus === 'release-confirmation'
              ? t('shell.delivery.externalSdkVerifyBlockedRelease')
              : probeError
                ? t('shell.delivery.externalSdkVerifyBlockedProbeError')
                : missingHeaderCount > 0
                  ? t('shell.delivery.externalSdkVerifyBlockedMissingHeaders')
                  : t('shell.delivery.externalSdkVerifyBlockedProbeError');

  const focusSdkInput = useCallback(() => {
    const section = sectionRef.current;
    if (section && typeof section.scrollIntoView === 'function') {
      const reduced =
        document.documentElement.dataset.reducedMotion === 'true' ||
        (typeof window.matchMedia === 'function' &&
          window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      section.scrollIntoView({ block: 'start', behavior: reduced ? 'auto' : 'smooth' });
    }
    const input = inputRef.current;
    if (input) {
      input.focus();
      if (typeof input.select === 'function') input.select();
    }
  }, []);

  useEffect(() => {
    if (
      !active ||
      externalSdkFocusRequestId === null ||
      handledFocusIdRef.current === externalSdkFocusRequestId
    ) {
      return;
    }
    const input = inputRef.current;
    if (!input) return;
    handledFocusIdRef.current = externalSdkFocusRequestId;
    focusSdkInput();
    consumeExternalSdkFocus?.(externalSdkFocusRequestId);
  }, [active, externalSdkFocusRequestId, consumeExternalSdkFocus, focusSdkInput]);

  const body = (
    <div className="sdk-seam-body">
      <div className="form-fields">
        <label>
          {t('shell.delivery.externalSdkPathLabel')}
          <div className="path-picker">
            <input
              ref={inputRef}
              aria-label={t('shell.delivery.externalSdkPathLabel')}
              data-testid="external-sdk-path-input"
              placeholder={t('shell.delivery.externalSdkPathPlaceholder')}
              value={displayPath(externalSdkDirectory)}
              disabled={busy}
              onChange={(e) => changeExternalSdkDirectory?.(e.target.value)}
              onBlur={() =>
                void persistProjectPaths?.({
                  ecuOutputDirectory: null,
                  buildDirectory: null,
                  dbcExportDirectory: null,
                  externalSdkDirectory: externalSdkDirectory.trim(),
                })
              }
            />
            <button
              type="button"
              disabled={busy || !native}
              data-testid="external-sdk-browse-btn"
              onClick={() =>
                void chooseDirectory(
                  (path) => changeExternalSdkDirectory?.(path, true),
                  externalSdkDirectory || projectPaths?.projectRoot,
                )
              }
            >
              <FolderOpen size={iconSize.control} aria-hidden="true" />
              {t('action.browse')}
            </button>
            <button
              type="button"
              disabled={busy || !hasPath}
              data-testid="external-sdk-clear-btn"
              onClick={() => clearExternalSdkDirectory?.()}
            >
              <X size={iconSize.control} aria-hidden="true" />
              {t('action.clearBinding')}
            </button>
          </div>
        </label>
        <div className="sdk-release-field">
          <label>
            {t('shell.delivery.externalSdkReleaseLabel')}
            <SelectField
              id="external-sdk-ar-release"
              name="externalMcalArMinor"
              ariaLabel={t('shell.delivery.externalSdkReleaseLabel')}
              value={normalizedArMinor === null ? 'auto' : String(normalizedArMinor)}
              disabled={busy || probing || !native}
              className="sdk-release-select"
              onValueChange={(next) => {
                const parsed = next === 'auto' ? null : Number.parseInt(next, 10);
                changeExternalMcalArMinor?.(Number.isNaN(parsed) ? null : parsed);
              }}
              options={[
                { value: 'auto', label: t('shell.delivery.externalSdkReleaseAuto') },
                { value: '4', label: 'R4.4 (4.4)' },
                { value: '7', label: 'R21-11 (4.7)' },
                { value: '10', label: 'R24-11 (4.10)' },
              ]}
            />
          </label>
          <p
            className="field-help sdk-release-help"
            data-copy-role="standing"
            data-copy-key="shell.delivery.externalSdkReleaseHelp"
          >
            {t('shell.delivery.externalSdkReleaseHelp')}
          </p>
        </div>
      </div>
      <div className="section-actions sdk-seam-actions">
        <button
          type="button"
          disabled={busy || probing || !native || !hasPath}
          data-testid="external-sdk-probe-btn"
          onClick={() => probeExternalSdk?.()}
        >
          {probing ? (
            <LoaderCircle size={iconSize.control} className="sdk-spin" aria-hidden="true" />
          ) : (
            <Search size={iconSize.control} aria-hidden="true" />
          )}
          {t('action.probeExternalSdk')}
        </button>
        <button
          type="button"
          className="primary-button"
          disabled={verifyDisabled}
          title={verifyDisabledTitle}
          data-testid="external-sdk-verify-btn"
          onClick={() => verifyExternalSdkBuild?.()}
        >
          <Hammer size={iconSize.control} aria-hidden="true" />
          {t('action.verifyExternalSdkBuild')}
        </button>
      </div>

      <div
        className="sdk-probe-summary-bar"
        data-testid="external-sdk-status-bar"
        data-sdk-status={sdkStatus}
      >
        <span
          className={`sdk-status-badge ${
            probing
              ? 'is-neutral'
              : sdkStatus === 'probe-passed'
                ? 'is-ready'
                : sdkStatus === 'release-confirmation'
                  ? 'is-missing'
                  : sdkStatus === 'probe-failed'
                    ? probeError || missingHeaderCount === 0
                      ? 'is-failed'
                      : 'is-missing'
                    : 'is-neutral'
          }`}
          data-testid="external-sdk-status-badge"
          data-sdk-status={sdkStatus}
        >
          {probing ? (
            <LoaderCircle size={iconSize.inline} className="sdk-spin" aria-hidden="true" />
          ) : sdkStatus === 'probe-passed' ? (
            <CircleCheck size={iconSize.inline} aria-hidden="true" />
          ) : sdkStatus === 'release-confirmation' ? (
            <AlertTriangle size={iconSize.inline} aria-hidden="true" />
          ) : sdkStatus === 'probe-failed' ? (
            probeError || missingHeaderCount === 0 ? (
              <CircleX size={iconSize.inline} aria-hidden="true" />
            ) : (
              <AlertTriangle size={iconSize.inline} aria-hidden="true" />
            )
          ) : (
            <CircleDashed size={iconSize.inline} aria-hidden="true" />
          )}
          <span>
            {probing
              ? t('shell.delivery.externalSdkStatusProbing')
              : sdkStatus === 'probe-passed'
                ? build
                  ? build.passed
                    ? t('shell.delivery.externalSdkStatusBuildPassed')
                    : build.stage === 'probe'
                      ? t('shell.delivery.externalSdkStatusBuildBlocked')
                      : t('shell.delivery.externalSdkStatusBuildFailed')
                  : t('shell.delivery.externalSdkStatusPassedDetail')
                : sdkStatus === 'release-confirmation'
                  ? t('shell.delivery.externalSdkStatusReleaseNeeded')
                  : sdkStatus === 'probe-failed'
                    ? probeError || missingHeaderCount === 0
                      ? t('shell.delivery.externalSdkStatusFailed')
                      : `${t('shell.delivery.externalSdkStatusFailed')} · ${t(
                          'shell.delivery.externalSdkStatusMissing',
                          { count: missingHeaderCount },
                        )}`
                    : sdkStatus === 'unprobed'
                      ? t('shell.delivery.externalSdkStatusUnprobedDetail')
                      : t('shell.delivery.externalSdkStatusUnbound')}
          </span>
        </span>
        {!probing && releaseBadge ? (
          <span
            className={`sdk-release-badge mono${releaseBadge.isOverride ? ' is-override' : ''}`}
            data-testid="external-sdk-release-badge"
          >
            {releaseBadge.label}
          </span>
        ) : null}
        {probe ? (
          <span className="sdk-scan-meta">
            {t('shell.delivery.externalSdkScanSummary', {
              entries: probe.scannedEntries,
              symlinks: probe.skippedSymlinks,
            })}
            {probe.truncated ? ` · ${t('shell.delivery.externalSdkTruncated')}` : ''}
          </span>
        ) : null}
      </div>

      {!probing && sdkStatus === 'unprobed' ? (
        <p
          className="field-help sdk-unprobed-hint"
          data-testid="external-sdk-unprobed-hint"
          data-copy-role="standing"
          data-copy-key="shell.delivery.externalSdkUnprobedHint"
        >
          {t('shell.delivery.externalSdkUnprobedHint')}
        </p>
      ) : null}

      {!probing && probeError ? (
        <div className="sdk-error-callout" role="alert" data-testid="external-sdk-probe-error">
          <div className="sdk-error-head">
            <CircleX size={iconSize.inline} aria-hidden="true" />
            <strong>{t('shell.delivery.externalSdkProbeFailedTitle')}</strong>
          </div>
          <p className="sdk-error-path mono" data-testid="external-sdk-probe-error-path">
            {t('shell.delivery.externalSdkProbeFailedPath', {
              path: displayPath(probeError.path),
            })}
          </p>
          <p className="sdk-error-message">{text(probeError.message)}</p>
          {probeError.remedy ? <p className="sdk-error-remedy">{text(probeError.remedy)}</p> : null}
          <div className="sdk-error-actions">
            <button
              type="button"
              data-testid="external-sdk-error-focus-btn"
              onClick={focusSdkInput}
            >
              {t('action.focusExternalSdkInput')}
            </button>
          </div>
        </div>
      ) : null}

      {probe ? (
        <div className="sdk-probe-panel" data-testid="external-sdk-probe-result">
          {probe.missingRequiredHeaders.length > 0 ? (
            <div
              className="sdk-missing-callout"
              role="alert"
              data-testid="external-sdk-missing-list"
            >
              <div className="sdk-missing-head">
                <AlertTriangle size={iconSize.inline} aria-hidden="true" />
                <strong>{t('shell.delivery.externalSdkMissingTitle')}</strong>
              </div>
              <div className="sdk-chip-row">
                {probe.missingRequiredHeaders.map((header) => (
                  <span key={header} className="sdk-chip is-missing mono">
                    {header}
                  </span>
                ))}
              </div>
              <p>{t('shell.delivery.externalSdkMissingHint')}</p>
            </div>
          ) : null}

          {probe.autosarReleaseDiagnostic ? (
            normalizedArMinor === null ? (
              <div
                className="sdk-release-callout"
                role="alert"
                data-testid="external-sdk-release-diagnostic"
              >
                <div className="sdk-release-callout-head">
                  <AlertTriangle size={iconSize.inline} aria-hidden="true" />
                  <strong>{t('shell.delivery.externalSdkReleaseDiagnosticTitle')}</strong>
                </div>
                <p className="sdk-release-diagnostic-message">{probe.autosarReleaseDiagnostic}</p>
                <p className="sdk-release-diagnostic-hint">
                  {t('shell.delivery.externalSdkReleaseDiagnosticHint')}
                </p>
              </div>
            ) : (
              <div
                className="sdk-release-callout is-overridden"
                data-testid="external-sdk-release-override-note"
              >
                <div className="sdk-release-callout-head">
                  <Info size={iconSize.inline} aria-hidden="true" />
                  <strong>
                    {t('shell.delivery.externalSdkReleaseOverriddenTitle', {
                      release: overrideReleaseDisplay ?? '',
                    })}
                  </strong>
                </div>
                <div className="sdk-release-original-diagnostic">
                  <span className="sdk-release-original-label">
                    {t('shell.delivery.externalSdkReleaseOriginalDiagnosticLabel')}
                  </span>
                  <p className="sdk-release-diagnostic-message is-muted">
                    {probe.autosarReleaseDiagnostic}
                  </p>
                </div>
              </div>
            )
          ) : null}

          <div className="sdk-inventory-grid">
            <div className="sdk-inventory-card">
              <h4>{t('shell.delivery.externalSdkRequiredHeadersTitle')}</h4>
              <ul className="sdk-header-list">
                {probe.requiredHeaders.map((item) => {
                  const firstPath = item.relativePaths[0] ?? '';
                  return (
                    <li key={item.header} className="sdk-header-row">
                      <span
                        className={`sdk-row-icon ${item.found ? 'is-ok' : 'is-missing'}`}
                        aria-hidden="true"
                      >
                        {item.found ? (
                          <CircleCheck size={iconSize.inline} />
                        ) : (
                          <CircleX size={iconSize.inline} />
                        )}
                      </span>
                      <span className="sdk-header-name mono">{item.header}</span>
                      <span className="sdk-chip">{item.module}</span>
                      <span
                        className="sdk-header-path mono"
                        title={
                          item.found
                            ? item.relativePaths.join(', ')
                            : t('shell.delivery.externalSdkNoneDetected')
                        }
                      >
                        {item.found ? firstPath : t('shell.delivery.externalSdkNoneDetected')}
                      </span>
                    </li>
                  );
                })}
              </ul>
              {foundOptionalHeaders.length > 0 ? (
                <div className="sdk-optional-block">
                  <span className="sdk-sublabel">
                    {t('shell.delivery.externalSdkOptionalHeadersTitle')}
                  </span>
                  <div className="sdk-chip-row">
                    {foundOptionalHeaders.map((item) => (
                      <span
                        key={item.header}
                        className="sdk-chip mono"
                        title={item.relativePaths.join(', ')}
                      >
                        {item.header}
                      </span>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>

            <div className="sdk-inventory-card">
              <h4>{t('shell.delivery.externalSdkArtifactsTitle')}</h4>
              <dl className="sdk-artifact-dl">
                <div className="sdk-artifact-row">
                  <dt>{t('shell.delivery.externalSdkStartupLabel')}</dt>
                  <dd
                    className="mono"
                    title={
                      probe.startupFiles.join(', ') || t('shell.delivery.externalSdkNoneDetected')
                    }
                  >
                    {probe.startupFiles.length > 0
                      ? probe.startupFiles.slice(0, 3).join(', ')
                      : t('shell.delivery.externalSdkNoneDetected')}
                  </dd>
                </div>
                <div className="sdk-artifact-row">
                  <dt>{t('shell.delivery.externalSdkLinkerLabel')}</dt>
                  <dd
                    className="mono"
                    title={
                      probe.linkerScripts.join(', ') || t('shell.delivery.externalSdkNoneDetected')
                    }
                  >
                    {probe.linkerScripts.length > 0
                      ? probe.linkerScripts.slice(0, 3).join(', ')
                      : t('shell.delivery.externalSdkNoneDetected')}
                  </dd>
                </div>
                <div className="sdk-artifact-row">
                  <dt>{t('shell.delivery.externalSdkCmakeLabel')}</dt>
                  <dd
                    className="mono"
                    title={
                      probe.cmakeFiles.join(', ') || t('shell.delivery.externalSdkNoneDetected')
                    }
                  >
                    {probe.cmakeFiles.length > 0
                      ? probe.cmakeFiles.slice(0, 3).join(', ')
                      : t('shell.delivery.externalSdkNoneDetected')}
                  </dd>
                </div>
              </dl>
              <div className="sdk-toolchain-block">
                <span className="sdk-sublabel">
                  {t('shell.delivery.externalSdkToolchainsTitle')}
                </span>
                <ul className="sdk-toolchain-list">
                  {probe.toolchains.map((tool) => (
                    <li key={tool.name} className="sdk-toolchain-row">
                      <span className="mono sdk-toolchain-name">{tool.name}</span>
                      <span
                        className={`sdk-toolchain-path mono${tool.found ? '' : ' is-absent'}`}
                        title={tool.path ?? t('shell.delivery.externalSdkToolMissing')}
                      >
                        {tool.found && tool.path
                          ? displayPath(tool.path)
                          : t('shell.delivery.externalSdkToolMissing')}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>

          <div className="sdk-snippet-block" data-testid="external-sdk-cmake-snippet">
            <div className="sdk-snippet-head">
              <span>{t('shell.delivery.externalSdkCmakeSnippetTitle')}</span>
              <CopyText text={probe.cmakeIntegrationSnippet} label={t('action.copy')} />
            </div>
            <pre className="sdk-snippet-code mono">{probe.cmakeIntegrationSnippet}</pre>
          </div>
        </div>
      ) : null}

      {build ? (
        <div className="sdk-build-result" data-testid="external-sdk-build-result">
          <div
            className={`page-guidance delivery-result-bar ${build.passed ? 'success' : 'error'}`}
          >
            <div className="delivery-result-copy">
              {build.passed ? (
                <CircleCheck
                  size={iconSize.control}
                  className="delivery-result-icon"
                  aria-hidden="true"
                />
              ) : (
                <CircleX
                  size={iconSize.control}
                  className="delivery-result-icon"
                  aria-hidden="true"
                />
              )}
              <span role="status">
                {build.passed
                  ? t('shell.delivery.externalSdkBuildPassedStatus')
                  : build.stage === 'probe'
                    ? t('shell.delivery.externalSdkVerifyBlockedProbe', {
                        summary: build.summary,
                      })
                    : t('shell.delivery.externalSdkVerifyFailed', {
                        summary: build.summary,
                      })}
              </span>
            </div>
            {build.passed || build.stage !== 'probe' ? (
              <span className="sdk-chip mono">
                {t('shell.delivery.externalSdkBuildUnits', {
                  units: build.compiledUnits,
                  ms: build.durationMs,
                })}
              </span>
            ) : null}
          </div>
          {build.log ? (
            <OwnedLog text={build.log} label={t('shell.delivery.externalSdkBuildLog')} />
          ) : null}
        </div>
      ) : null}

      <div className="sdk-boundary-note" data-testid="external-sdk-boundary-notice">
        <Info size={iconSize.inline} aria-hidden="true" />
        <p data-copy-role="standing" data-copy-key="shell.delivery.externalSdkBoundaryBody">
          {t('shell.delivery.externalSdkBoundaryBody')}
        </p>
      </div>
    </div>
  );

  return (
    <section
      ref={sectionRef}
      className="delivery-step delivery-sdk-section"
      data-testid="delivery-external-sdk-seam"
    >
      <h3>{t('shell.delivery.externalSdkTitle')}</h3>
      {body}
    </section>
  );
}
