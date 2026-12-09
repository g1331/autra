import { useMemo, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { ChevronDown, ChevronRight, CircleCheck } from 'lucide-react';
import { useLocale } from '../../i18n';
import type { Workbench } from '../../app/useWorkbench';
import { BatchBar } from '../editing/ObjectEditor';
import { SelectField } from '../../shared/ui/SelectField';
import { iconSize } from '../../shared/ui/icons';
import { formatDecIdentifier } from './bitLayout';
import {
  buildDiagnosticsModel,
  effectiveFieldReference,
  findStagedChange,
  stageFieldReference,
} from './model';
import { useEquivalentFieldDrafts } from './useEquivalentFieldDrafts';

export function DiagnosticsView({ controller: c }: { controller: Workbench }) {
  const { t } = useLocale();
  const [m2SlotOpen, setM2SlotOpen] = useState(false);
  const equivDrafts = useEquivalentFieldDrafts();

  const diag = useMemo(
    () => buildDiagnosticsModel(c.projection, c.integrationInspection, c.changes),
    [c.projection, c.integrationInspection, c.changes],
  );

  const editBlocked = Boolean(c.actionReason('prepare-change')) && !c.busy;

  const handleFieldKeyDown = (fieldId: string) => (event: KeyboardEvent<HTMLElement>) => {
    const staged = findStagedChange(c.changes, fieldId);
    const hasDraft = equivDrafts.has(fieldId);
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape' && (staged || hasDraft)) {
      event.preventDefault();
      event.stopPropagation();
      equivDrafts.clear(fieldId);
      if (staged) c.discardChanges(fieldId);
      return;
    }
    if (event.key === 'Enter' && (staged || hasDraft)) {
      event.preventDefault();
      equivDrafts.clear(fieldId);
      if (staged) void c.applyField(fieldId);
    }
  };

  const jumpToDcmTree = () => {
    const targetId = diag.dcmObjectId ?? diag.canTpObjectId;
    if (targetId) void c.selectObject(targetId);
    else c.openDocument({ kind: 'configuration' });
  };

  if (!c.projection) {
    return (
      <div className="document-page stage-centered">
        <p className="empty-state">{t('editor.tree.loading')}</p>
      </div>
    );
  }

  return (
    <div className="document-page stage-centered diag-stage" data-testid="diagnostics-view">
      <header className="stage-header">
        <div className="stage-title-group">
          <h1>
            <span className="stage-title-text">{t('editor.diag.title')}</span>
            <span className="role-tag role-gold">Dcm · CanTp</span>
          </h1>
          <p className="stage-subtitle">
            {t('editor.diag.subtitle', { addressing: diag.addressingSummary })}
          </p>
        </div>
        <div className="stage-actions">
          <button
            type="button"
            onClick={() => c.openDocument({ kind: 'testbench' })}
            data-testid="diag-open-testbench"
          >
            {t('editor.diag.openTestbench')}
          </button>
          <button type="button" onClick={jumpToDcmTree}>
            {t('editor.views.openInEcuc')}
          </button>
        </div>
      </header>

      {!diag.available ? (
        <div className="scope-notice">
          <span className="role-tag role-gold">Dcm / CanTp</span>
          <span>{t('editor.diag.notConfigured')}</span>
        </div>
      ) : (
        <>
          {/* DoCAN Connection & Timing Summary Strip */}
          <section className="kv-strip" aria-label={t('editor.diag.connectionSummary')}>
            {diag.params.map((param) => {
              const editable = Boolean(param.field?.writable && !editBlocked);
              const decHint = param.isHex ? formatDecIdentifier(param.rawValue) : '';
              const hexTitle =
                param.isHex && decHint && decHint !== '—' ? `DEC: ${decHint}` : undefined;
              return (
                <div key={param.id} className={`kv-cell${param.staged ? ' is-staged' : ''}`}>
                  <span className="kv-label">{t(param.labelKey)}</span>
                  <div className="kv-val">
                    {editable && param.field ? (
                      <>
                        <input
                          type="text"
                          className={`cell-input ${param.isHex ? 'cell-hex' : 'cell-num'}`}
                          aria-label={t(param.labelKey)}
                          data-field-id={param.field.fieldId}
                          title={hexTitle}
                          value={
                            param.isHex
                              ? equivDrafts.displayIdentifierValue(
                                  param.field,
                                  c.changes,
                                  'hex',
                                  param.minHexDigits ?? 3,
                                )
                              : equivDrafts.displayValue(param.field, c.changes)
                          }
                          readOnly={Boolean(c.busy)}
                          onFocus={() => c.setActiveFieldId(param.field!.fieldId)}
                          onBlur={() => equivDrafts.clear(param.field!.fieldId)}
                          onKeyDown={handleFieldKeyDown(param.field.fieldId)}
                          onChange={(event) =>
                            param.isHex
                              ? equivDrafts.stageIdentifier(
                                  c,
                                  param.field!,
                                  event.target.value,
                                  param.minHexDigits ?? 3,
                                )
                              : equivDrafts.stage(c, param.field!, event.target.value)
                          }
                        />
                        {!param.isHex && param.unit ? (
                          <span className="mono kv-hint">{param.unit}</span>
                        ) : null}
                      </>
                    ) : (
                      <span className="mono kv-readonly-val" title={hexTitle ?? param.displayValue}>
                        {param.displayValue}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
            {diag.bufferBytes !== null ? (
              <div className="kv-cell">
                <span className="kv-label">{t('editor.diag.bufferSize')}</span>
                <div className="kv-val">
                  <span className="mono kv-readonly-val">{diag.bufferBytes} B</span>
                </div>
              </div>
            ) : null}
          </section>

          {/* Supported M1 Services vs M2 Planned Services */}
          <div className="service-bar" aria-label={t('editor.diag.servicesLabel')}>
            <span className="service-bar-label">{t('editor.diag.baselineServices')}</span>
            <span className="svc-chip mono">
              <CircleCheck size={12} className="status-icon-ok" aria-hidden="true" />
              0x10 {t('editor.diag.svcSession')}
            </span>
            <span className="svc-chip mono">
              <CircleCheck size={12} className="status-icon-ok" aria-hidden="true" />
              0x3E {t('editor.diag.svcTesterPresent')}
            </span>
            <span className="svc-chip mono">
              <CircleCheck size={12} className="status-icon-ok" aria-hidden="true" />
              0x22 {t('editor.diag.svcReadDid')}
            </span>
            <span className="service-bar-sep" aria-hidden="true">
              |
            </span>
            <span className="svc-chip planned mono">
              0x2E {t('editor.diag.svcWriteDid')} · M2-A
            </span>
            <span className="svc-chip planned mono">
              0x27 {t('editor.diag.svcSecurity')} · M2-A
            </span>
            <span className="svc-chip planned mono">0x31 {t('editor.diag.svcRoutine')} · M2-A</span>
            <span className="svc-chip planned mono">
              0x19/0x14 {t('editor.diag.svcDtc')} · M2-A
            </span>
          </div>

          {/* Spacious DID List Table */}
          <div className="eng-table-wrap">
            <table className="eng-table diag-did-table">
              <thead>
                <tr>
                  <th scope="col" className="col-did-hex">
                    DID (Hex)
                  </th>
                  <th scope="col" className="col-did-name">
                    {t('editor.diag.didName')}
                  </th>
                  <th scope="col" className="col-did-sessions">
                    {t('editor.diag.allowedSessions')}
                  </th>
                  <th scope="col" className="col-did-signals">
                    {t('editor.diag.boundSignals')}
                  </th>
                  <th scope="col" className="col-did-len">
                    {t('editor.diag.byteLength')}
                  </th>
                  <th scope="col" className="col-did-access">
                    {t('editor.diag.access')}
                  </th>
                  <th scope="col" className="col-did-action">
                    {t('editor.comm.routeAction')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {diag.dids.length ? (
                  diag.dids.map((did) => {
                    const canEditId = Boolean(did.didIdentifierField?.writable && !editBlocked);
                    return (
                      <tr
                        key={did.id}
                        data-did-row={did.id}
                        className={did.staged ? 'row-modified' : undefined}
                      >
                        <td onClick={(event) => event.stopPropagation()}>
                          {(() => {
                            const decHint = formatDecIdentifier(did.rawIdentifier);
                            const didTitle =
                              decHint && decHint !== '—' ? `DEC: ${decHint}` : undefined;
                            return canEditId && did.didIdentifierField ? (
                              <div className="did-hex-edit">
                                <input
                                  type="text"
                                  className="cell-input cell-hex"
                                  aria-label={`${did.name} DID`}
                                  data-field-id={did.didIdentifierField.fieldId}
                                  title={didTitle}
                                  value={equivDrafts.displayIdentifierValue(
                                    did.didIdentifierField,
                                    c.changes,
                                    'hex',
                                    4,
                                  )}
                                  readOnly={Boolean(c.busy)}
                                  onFocus={() =>
                                    c.setActiveFieldId(did.didIdentifierField!.fieldId)
                                  }
                                  onBlur={() => equivDrafts.clear(did.didIdentifierField!.fieldId)}
                                  onKeyDown={handleFieldKeyDown(did.didIdentifierField.fieldId)}
                                  onChange={(event) =>
                                    equivDrafts.stageIdentifier(
                                      c,
                                      did.didIdentifierField!,
                                      event.target.value,
                                      4,
                                      'dec',
                                    )
                                  }
                                />
                              </div>
                            ) : (
                              <span className="mono cell-strong" title={didTitle}>
                                {did.hexDisplay}
                              </span>
                            );
                          })()}
                        </td>
                        <td className="mono cell-strong" title={did.name}>
                          <span className="cell-ellipsis">{did.name}</span>
                        </td>
                        <td className="cell-nowrap">
                          <span className="mono secondary">{did.sessionsText}</span>
                        </td>
                        <td onClick={(event) => event.stopPropagation()}>
                          <div className="did-bindings-wrap">
                            {did.bindings.length ? (
                              did.bindings.map((binding) => {
                                const canEditRef = Boolean(
                                  binding.dataRefField?.writable &&
                                  binding.dataRefCandidates.length > 0 &&
                                  !editBlocked,
                                );
                                const refState = effectiveFieldReference(
                                  binding.dataRefField,
                                  c.changes,
                                );
                                const refVal =
                                  refState?.state === 'explicit' &&
                                  refState.target?.kind === 'existing'
                                    ? `${refState.target.objectId}:${refState.dest}`
                                    : '';

                                if (canEditRef && binding.dataRefField) {
                                  return (
                                    <div key={binding.id} className="did-binding-editor">
                                      <span className="mono kv-hint">+{binding.byteOffset}B</span>
                                      <SelectField
                                        variant="cell"
                                        className="did-ref-select"
                                        ariaLabel={`${did.name} · ${binding.name}`}
                                        dataFieldId={binding.dataRefField.fieldId}
                                        value={refVal}
                                        disabled={Boolean(c.busy)}
                                        onFocus={() =>
                                          c.setActiveFieldId(binding.dataRefField!.fieldId)
                                        }
                                        onKeyDown={handleFieldKeyDown(binding.dataRefField.fieldId)}
                                        onValueChange={(next) => {
                                          const candidate = binding.dataRefCandidates.find(
                                            (cand) => `${cand.targetId}:${cand.dest}` === next,
                                          );
                                          if (candidate) {
                                            stageFieldReference(
                                              c,
                                              binding.dataRefField!,
                                              candidate,
                                            );
                                          }
                                        }}
                                        options={binding.dataRefCandidates.map((cand) => ({
                                          value: `${cand.targetId}:${cand.dest}`,
                                          label: cand.shortName,
                                        }))}
                                      />
                                      {binding.bitLength !== null ? (
                                        <span className="mono kv-hint">({binding.bitLength}b)</span>
                                      ) : null}
                                    </div>
                                  );
                                }
                                return (
                                  <span
                                    key={binding.id}
                                    className="svc-chip mono did-binding-chip"
                                    title={`${binding.name} · +${binding.byteOffset}B → ${binding.targetName}`}
                                  >
                                    {binding.targetName}
                                    {binding.bitLength !== null ? ` (${binding.bitLength}b)` : ''}
                                  </span>
                                );
                              })
                            ) : (
                              <span className="secondary">{t('editor.diag.noBindings')}</span>
                            )}
                          </div>
                        </td>
                        <td className="mono cell-nowrap">
                          {did.totalBytes !== null ? (
                            <>
                              {did.totalBytes} B{' '}
                              <span className="secondary">({did.totalBits}b)</span>
                            </>
                          ) : (
                            <span className="secondary">—</span>
                          )}
                        </td>
                        <td className="cell-nowrap">
                          <span className="role-tag role-gold">Read-Only (0x22)</span>
                        </td>
                        <td className="cell-nowrap">
                          {did.objectId ? (
                            <button
                              type="button"
                              className="ghost-button comm-locate-btn"
                              onClick={() => void c.selectObject(did.objectId!)}
                            >
                              {t('action.locate')}
                            </button>
                          ) : (
                            <span className="secondary">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                ) : (
                  <tr>
                    <td colSpan={7} className="empty-table-cell">
                      {t('editor.diag.noDids')}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* Honest M2-A Extension Slot */}
      <div className={`disclosure-box${m2SlotOpen ? ' open' : ''}`} data-testid="diag-m2-slot">
        <button
          type="button"
          className="disclosure-head"
          aria-expanded={m2SlotOpen}
          onClick={() => setM2SlotOpen((prev) => !prev)}
        >
          <span className="disclosure-head-title">
            {m2SlotOpen ? (
              <ChevronDown size={iconSize.inline} aria-hidden="true" />
            ) : (
              <ChevronRight size={iconSize.inline} aria-hidden="true" />
            )}
            <span>{t('editor.diag.m2SlotTitle')}</span>
          </span>
          <span className="m2-tag">{t('editor.diag.m2SlotTag')}</span>
        </button>
        {m2SlotOpen ? <div className="disclosure-body">{t('editor.diag.m2SlotBody')}</div> : null}
      </div>

      <BatchBar controller={c} />
    </div>
  );
}
