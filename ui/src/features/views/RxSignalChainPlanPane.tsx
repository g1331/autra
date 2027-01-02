import { Fragment } from 'react';
import { ArrowRight, Layers, Plus, ShieldAlert, Users } from 'lucide-react';
import { useLocale } from '../../i18n';
import type { RxSignalChainPreview } from '../../ipc/types';
import { displayPath } from '../../pathDisplay';
import { Badge, Banner, Button, EmptyState, iconSize } from '../../shared/ui';
import type { Notice } from '../../shared/ui/forms';
import { shortPathName } from './model/assembly';
import { RX_CHAIN_ITEM_KIND_LABEL_KEYS } from './rxSignalChainHelpers';

function renderBreakablePath(value: string) {
  if (!value.includes('/')) return value;
  const parts = value.split('/');
  return parts.map((part, index) => (
    <Fragment key={index}>
      {index > 0 ? (
        <>
          /<wbr />
        </>
      ) : null}
      {part}
    </Fragment>
  ));
}

export function RxSignalChainPlanPane({
  activePreview,
  previewError,
  assemblyWaiting,
  previewing,
  hasValidRequest,
  hasBlockers,
  hasTimingOrTaskBlocker,
  onOpenOsScheduling,
}: {
  activePreview: RxSignalChainPreview | null;
  previewError: Notice;
  assemblyWaiting: boolean;
  previewing: boolean;
  hasValidRequest: boolean;
  hasBlockers: boolean;
  hasTimingOrTaskBlocker: boolean;
  onOpenOsScheduling: () => void;
}) {
  const { t, text } = useLocale();
  const blockers = activePreview?.blockers ?? [];
  const generationDiagnostics = activePreview?.generationDiagnostics ?? [];
  const impacts = activePreview?.impactsOtherInstances ?? [];
  const createdItems = activePreview?.created ?? [];
  const reusedItems = activePreview?.reused ?? [];

  return (
    <section
      className="rx-chain-preview-pane"
      aria-label={t('editor.comm.rxChain.tabPlan')}
      data-testid="rx-chain-preview-pane"
    >
      {previewError ? (
        <Banner tone="error" className="rx-chain-alert-banner" data-testid="rx-chain-preview-error">
          <div className="rx-chain-alert-main">
            <ShieldAlert size={iconSize.inline} aria-hidden="true" />
            <span data-copy-role="diagnostic">{text(previewError.text)}</span>
          </div>
        </Banner>
      ) : null}

      {!activePreview ? (
        <EmptyState
          compact
          title={
            assemblyWaiting
              ? t('editor.comm.rxChain.loadingAssemblyStatus')
              : previewing
                ? t('editor.comm.rxChain.previewingStatus')
                : !hasValidRequest
                  ? t('editor.comm.rxChain.invalidFormReason')
                  : t('editor.comm.rxChain.previewPendingStatus')
          }
        />
      ) : (
        <div className="rx-chain-plan-sections">
          {/* 1. Blockers & Generation Diagnostics */}
          {hasBlockers ? (
            <section
              className="rx-chain-section is-blockers"
              data-testid="rx-chain-blockers-section"
            >
              <header className="rx-chain-section-head">
                <ShieldAlert size={iconSize.inline} aria-hidden="true" />
                <h3>
                  {t('editor.comm.rxChain.sectionBlockers', {
                    count: blockers.length + generationDiagnostics.length || 1,
                  })}
                </h3>
                {hasTimingOrTaskBlocker ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    className="rx-chain-section-action"
                    icon={<ArrowRight size={iconSize.inline - 2} aria-hidden="true" />}
                    data-testid="rx-chain-blocker-open-os-scheduling"
                    onClick={onOpenOsScheduling}
                  >
                    {t('editor.comm.rxChain.configureOsTasksAction')}
                  </Button>
                ) : null}
              </header>
              <ul className="rx-chain-item-list">
                {blockers.map((item, idx) => (
                  <li
                    key={`${item.code}-${item.objectPath}-${idx}`}
                    className="rx-chain-blocker-row"
                    data-testid="rx-chain-blocker-item"
                    data-blocker-code={item.code}
                  >
                    <div className="rx-chain-row-top">
                      <Badge tone="error" className="mono">
                        {item.code}
                      </Badge>
                      {item.objectPath ? (
                        <span className="mono rx-chain-path" title={item.objectPath}>
                          {renderBreakablePath(item.objectPath)}
                        </span>
                      ) : null}
                    </div>
                    <p className="rx-chain-row-detail" data-copy-role="diagnostic">
                      {text(item.reason)}
                    </p>
                  </li>
                ))}
                {generationDiagnostics.map((diag, idx) => (
                  <li
                    key={`diag-${diag.code}-${idx}`}
                    className="rx-chain-blocker-row"
                    data-testid="rx-chain-gen-diag-item"
                    data-blocker-code={diag.code}
                  >
                    <div className="rx-chain-row-top">
                      <Badge tone="error" className="mono">
                        {diag.code}
                      </Badge>
                      {diag.object ? (
                        <span className="mono rx-chain-path" title={diag.object}>
                          {renderBreakablePath(diag.object)}
                        </span>
                      ) : null}
                    </div>
                    <p className="rx-chain-row-detail" data-copy-role="diagnostic">
                      {text(diag.message)}
                    </p>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {/* 2. Impacts Other Instances */}
          {impacts.length > 0 ? (
            <section className="rx-chain-section is-impacts" data-testid="rx-chain-impacts-section">
              <header className="rx-chain-section-head">
                <Users size={iconSize.inline} aria-hidden="true" />
                <h3>{t('editor.comm.rxChain.sectionImpacts', { count: impacts.length })}</h3>
              </header>
              <ul className="rx-chain-item-list">
                {impacts.map((imp, idx) => (
                  <li
                    key={`${imp.kind}-${imp.instancePath}-${idx}`}
                    className="rx-chain-impact-row"
                    data-testid="rx-chain-impact-item"
                    data-impact-kind={imp.kind}
                  >
                    <div className="rx-chain-row-top">
                      <Badge tone="warning">
                        {imp.kind === 'sharedSwcTypeInstance'
                          ? t('editor.comm.rxChain.impactSharedSwcType')
                          : t('editor.comm.rxChain.impactExistingReader')}
                      </Badge>
                      <strong className="mono" title={imp.instancePath}>
                        {shortPathName(imp.instancePath)}
                      </strong>
                      <span className="mono rx-chain-path" title={imp.instancePath}>
                        {renderBreakablePath(imp.instancePath)}
                      </span>
                    </div>
                    <p className="rx-chain-row-detail" data-copy-role="diagnostic">
                      {text(imp.reason)}
                    </p>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {/* 3. Created Items */}
          <section className="rx-chain-section" data-testid="rx-chain-created-section">
            <header className="rx-chain-section-head">
              <Plus size={iconSize.inline} aria-hidden="true" />
              <h3>{t('editor.comm.rxChain.sectionCreated', { count: createdItems.length })}</h3>
            </header>
            {createdItems.length > 0 ? (
              <ul className="rx-chain-item-list">
                {createdItems.map((item, idx) => (
                  <li
                    key={`created-${item.kind}-${item.path}-${idx}`}
                    className="rx-chain-plan-row"
                    data-testid="rx-chain-created-item"
                    data-item-kind={item.kind}
                  >
                    <div className="rx-chain-row-top">
                      <Badge tone="info">{t(RX_CHAIN_ITEM_KIND_LABEL_KEYS[item.kind])}</Badge>
                      <span className="mono rx-chain-path" title={item.path}>
                        {renderBreakablePath(item.path)}
                      </span>
                      {item.file ? (
                        <span className="mono rx-chain-file" title={displayPath(item.file)}>
                          {displayPath(item.file)}
                        </span>
                      ) : null}
                    </div>
                    {item.detail ? (
                      <p className="rx-chain-row-detail" data-copy-role="detail">
                        {text(item.detail)}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="rx-chain-empty-note">{t('editor.comm.rxChain.noneCreated')}</p>
            )}
          </section>

          {/* 4. Reused Items */}
          <section className="rx-chain-section" data-testid="rx-chain-reused-section">
            <header className="rx-chain-section-head">
              <Layers size={iconSize.inline} aria-hidden="true" />
              <h3>{t('editor.comm.rxChain.sectionReused', { count: reusedItems.length })}</h3>
            </header>
            {reusedItems.length > 0 ? (
              <ul className="rx-chain-item-list">
                {reusedItems.map((item, idx) => (
                  <li
                    key={`reused-${item.kind}-${item.path}-${idx}`}
                    className="rx-chain-plan-row is-reused"
                    data-testid="rx-chain-reused-item"
                    data-item-kind={item.kind}
                  >
                    <div className="rx-chain-row-top">
                      <Badge tone="neutral">{t(RX_CHAIN_ITEM_KIND_LABEL_KEYS[item.kind])}</Badge>
                      <span className="mono rx-chain-path" title={item.path}>
                        {renderBreakablePath(item.path)}
                      </span>
                      {item.file ? (
                        <span className="mono rx-chain-file" title={displayPath(item.file)}>
                          {displayPath(item.file)}
                        </span>
                      ) : null}
                    </div>
                    {item.detail ? (
                      <p className="rx-chain-row-detail" data-copy-role="detail">
                        {text(item.detail)}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="rx-chain-empty-note">{t('editor.comm.rxChain.noneReused')}</p>
            )}
          </section>
        </div>
      )}
    </section>
  );
}
