import {
  AlertTriangle,
  CircleCheck,
  CircleX,
  FolderOpen,
  Hammer,
  Info,
  Search,
  X,
} from 'lucide-react';
import { CopyText, OwnedLog } from '../../shared/ui/Dialog';
import { iconSize } from '../../shared/ui/icons';
import { useLocale } from '../../i18n';
import { displayPath } from '../../pathDisplay';
import type { Workbench } from '../../app/useWorkbench';

export function ExternalSdkSeamSection({ controller }: { controller: Workbench }) {
  const { t } = useLocale();
  const {
    native,
    externalSdkDirectory,
    externalSdkProbe: probe,
    externalSdkBuild: build,
    chooseDirectory,
    changeExternalSdkDirectory,
    clearExternalSdkDirectory,
    probeExternalSdk,
    verifyExternalSdkBuild,
    persistProjectPaths,
  } = controller;
  const busy = Boolean(controller.busy);
  const projectPaths = controller.capabilities?.projectPaths ?? null;
  const hasPath = Boolean(externalSdkDirectory.trim());
  const foundOptionalHeaders = probe?.optionalHeaders.filter((item) => item.found) ?? [];

  const body = (
    <div className="sdk-seam-body">
      <p className="field-help sdk-seam-subtitle">{t('shell.delivery.externalSdkSubtitle')}</p>
      <div className="form-fields">
        <label>
          {t('shell.delivery.externalSdkPathLabel')}
          <div className="path-picker">
            <input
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
      </div>
      <div className="section-actions sdk-seam-actions">
        <button
          type="button"
          disabled={busy || !native || !hasPath}
          data-testid="external-sdk-probe-btn"
          onClick={() => probeExternalSdk?.()}
        >
          <Search size={iconSize.control} aria-hidden="true" />
          {t('action.probeExternalSdk')}
        </button>
        <button
          type="button"
          className="primary-button"
          disabled={busy || !native || !hasPath}
          data-testid="external-sdk-verify-btn"
          onClick={() => verifyExternalSdkBuild?.()}
        >
          <Hammer size={iconSize.control} aria-hidden="true" />
          {t('action.verifyExternalSdkBuild')}
        </button>
      </div>

      {probe ? (
        <div className="sdk-probe-panel" data-testid="external-sdk-probe-result">
          <div className="sdk-probe-summary-bar">
            <span
              className={`sdk-status-badge ${probe.readyForConfigOnlyBuild ? 'is-ready' : 'is-missing'}`}
              data-testid="external-sdk-status-badge"
            >
              {probe.readyForConfigOnlyBuild ? (
                <CircleCheck size={iconSize.inline} aria-hidden="true" />
              ) : (
                <AlertTriangle size={iconSize.inline} aria-hidden="true" />
              )}
              <span>
                {probe.readyForConfigOnlyBuild
                  ? t('shell.delivery.externalSdkStatusReady')
                  : t('shell.delivery.externalSdkStatusMissing', {
                      count: probe.missingRequiredHeaders.length,
                    })}
              </span>
            </span>
            <span className="sdk-scan-meta">
              {t('shell.delivery.externalSdkScanSummary', {
                entries: probe.scannedEntries,
                symlinks: probe.skippedSymlinks,
              })}
              {probe.truncated ? ` · ${t('shell.delivery.externalSdkTruncated')}` : ''}
            </span>
          </div>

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
              <span role="status">{build.summary}</span>
            </div>
            <span className="sdk-chip mono">
              {t('shell.delivery.externalSdkBuildUnits', {
                units: build.compiledUnits,
                ms: build.durationMs,
              })}
            </span>
          </div>
          {build.log ? (
            <OwnedLog text={build.log} label={t('shell.delivery.externalSdkBuildLog')} />
          ) : null}
        </div>
      ) : null}

      <div className="sdk-boundary-note" data-testid="external-sdk-boundary-notice">
        <Info size={iconSize.inline} aria-hidden="true" />
        <p>
          <strong>{t('shell.delivery.externalSdkBoundaryTitle')}：</strong>
          {t('shell.delivery.externalSdkBoundaryBody')}
        </p>
      </div>
    </div>
  );

  return (
    <section
      className="delivery-step delivery-sdk-section"
      data-testid="delivery-external-sdk-seam"
    >
      <h3>{t('shell.delivery.externalSdkTitle')}</h3>
      {body}
    </section>
  );
}
