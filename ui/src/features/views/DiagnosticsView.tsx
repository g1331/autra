import { useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { AlertTriangle, CircleCheck } from 'lucide-react';
import { useLocale } from '../../i18n';
import type { Workbench } from '../../app/useWorkbench';
import type { DiagFocusTab } from '../../app/shellState';
import { BatchBar } from '../editing/ObjectEditor';
import { SelectField } from '../../shared/ui/SelectField';
import { formatDecIdentifier } from './bitLayout';
import {
  buildDiagnosticsModel,
  effectiveFieldReference,
  findStagedChange,
  stageFieldLexeme,
  stageFieldReference,
} from './model';
import { useEquivalentFieldDrafts } from './useEquivalentFieldDrafts';

function printableAsciiPreview(hex: string): string | null {
  const clean = hex.replace(/\s+/g, '');
  if (!clean || clean.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(clean)) return null;
  let out = '';
  for (let i = 0; i < clean.length; i += 2) {
    const code = Number.parseInt(clean.slice(i, i + 2), 16);
    if (code < 0x20 || code > 0x7e) return null;
    out += String.fromCharCode(code);
  }
  return out.length >= 2 ? out : null;
}

export function DiagnosticsView({ controller: c }: { controller: Workbench }) {
  const { t } = useLocale();
  const viewRef = useRef<HTMLDivElement>(null);
  const [activeTab, setActiveTab] = useState<DiagFocusTab>(() => c.diagFocus?.tab ?? 'did');
  const [highlightBlockId, setHighlightBlockId] = useState<number | null>(
    () => c.diagFocus?.highlightBlockId ?? null,
  );
  const [highlightDidId, setHighlightDidId] = useState<string | null>(
    () => c.diagFocus?.didId ?? null,
  );
  const [highlightDemEventId, setHighlightDemEventId] = useState<string | null>(
    () => c.diagFocus?.demEventId ?? null,
  );
  const [highlightRoutineId, setHighlightRoutineId] = useState<string | null>(
    () => c.diagFocus?.routineId ?? null,
  );
  const [highlightSecurityRowId, setHighlightSecurityRowId] = useState<string | null>(
    () => c.diagFocus?.securityRowId ?? null,
  );
  const [focusSeq, setFocusSeq] = useState(0);
  const [appliedFocus, setAppliedFocus] = useState(c.diagFocus);
  const equivDrafts = useEquivalentFieldDrafts();

  if (c.diagFocus !== appliedFocus) {
    setAppliedFocus(c.diagFocus);
    if (c.diagFocus) {
      setActiveTab(c.diagFocus.tab);
      setHighlightBlockId(c.diagFocus.highlightBlockId ?? null);
      setHighlightDidId(c.diagFocus.didId ?? null);
      setHighlightDemEventId(c.diagFocus.demEventId ?? null);
      setHighlightRoutineId(c.diagFocus.routineId ?? null);
      setHighlightSecurityRowId(c.diagFocus.securityRowId ?? null);
      setFocusSeq((seq) => seq + 1);
    }
  }

  const diag = useMemo(
    () => buildDiagnosticsModel(c.projection, c.integrationInspection, c.changes),
    [c.projection, c.integrationInspection, c.changes],
  );

  // Clear consumed one-shot navigation focus in external shell store.
  const incomingFocus = c.diagFocus;
  const clearDiagFocus = c.setDiagFocus;
  useEffect(() => {
    if (incomingFocus) clearDiagFocus(null);
  }, [incomingFocus, clearDiagFocus]);

  useEffect(() => {
    const highlighted = viewRef.current?.querySelector<HTMLElement>('.diag-row-highlight');
    if (!highlighted) return;
    const reducedMotion =
      document.documentElement.dataset.reducedMotion === 'true' ||
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    highlighted.scrollIntoView?.({
      block: 'nearest',
      behavior: reducedMotion ? 'auto' : 'smooth',
    });
  }, [
    focusSeq,
    activeTab,
    highlightBlockId,
    highlightDidId,
    highlightDemEventId,
    highlightRoutineId,
    highlightSecurityRowId,
  ]);

  const editBlocked = Boolean(c.actionReason('prepare-change')) && !c.busy;
  const effectiveBufferBytes = diag.bufferBytes ?? 64;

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

  const jumpToModuleTree = () => {
    const targetId =
      activeTab === 'dem'
        ? (diag.dem.moduleObjectId ?? diag.dcmObjectId)
        : activeTab === 'nvm'
          ? (diag.nvm.nvmObjectId ?? diag.nvm.feeObjectId ?? diag.dcmObjectId)
          : (diag.dcmObjectId ?? diag.canTpObjectId);
    if (targetId) void c.selectObject(targetId);
    else c.openDocument({ kind: 'configuration' });
  };

  const jumpToNvmBlock = (blockId: number | null) => {
    setActiveTab('nvm');
    setHighlightBlockId(blockId);
    setHighlightDidId(null);
    setHighlightDemEventId(null);
    setHighlightRoutineId(null);
    setHighlightSecurityRowId(null);
  };

  if (!c.projection) {
    return (
      <div className="document-page stage-wide">
        <p className="empty-state">{t('editor.tree.loading')}</p>
      </div>
    );
  }

  return (
    <div
      ref={viewRef}
      className="document-page stage-wide diag-stage"
      data-testid="diagnostics-view"
    >
      <header className="stage-header">
        <div className="stage-title-group">
          <h1>
            <span className="stage-title-text">{t('editor.diag.title')}</span>
            <span className="role-tag role-gold">Dcm · CanTp</span>
            {diag.dem.available ? <span className="role-tag role-gold">Dem</span> : null}
            {diag.nvm.available ? <span className="role-tag role-teal">NvM · Fee</span> : null}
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
          <button type="button" onClick={jumpToModuleTree} data-testid="diag-open-ecuc">
            {t('editor.views.openInEcuc')}
          </button>
        </div>
      </header>

      {!diag.available && !diag.dem.available && !diag.nvm.available ? (
        <div className="scope-notice">
          <span className="role-tag role-gold">Dcm / CanTp</span>
          <span>{t('editor.diag.notConfigured')}</span>
        </div>
      ) : (
        <>
          {/* DoCAN Connection & Timing Summary Strip */}
          {diag.available ? (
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
                        <span
                          className="mono kv-readonly-val"
                          title={hexTitle ?? param.displayValue}
                        >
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
          ) : null}

          {/* Honest 9-Service UDS Bar (from real DcmDsdServiceTable) */}
          <div
            className="service-bar"
            aria-label={t('editor.diag.servicesLabel')}
            data-testid="diag-service-bar"
          >
            <span className="service-bar-label">
              {t('editor.diag.baselineServices', { count: diag.enabledServiceCount })}
            </span>
            {diag.services.map((svc) =>
              svc.enabled ? (
                <button
                  key={svc.sid}
                  type="button"
                  className="svc-chip-btn mono"
                  data-testid={`diag-svc-${svc.sid.toString(16)}`}
                  data-enabled="true"
                  onClick={() => setActiveTab(svc.targetTab)}
                >
                  <CircleCheck size={12} className="status-icon-ok" aria-hidden="true" />
                  {svc.hex} {t(svc.labelKey)}
                </button>
              ) : (
                <span
                  key={svc.sid}
                  className="svc-chip planned mono"
                  data-testid={`diag-svc-${svc.sid.toString(16)}`}
                  data-enabled="false"
                  title={t('editor.diag.serviceDisabledTitle')}
                >
                  {svc.hex} {t(svc.labelKey)}
                </span>
              ),
            )}
          </div>

          {/* 4-Domain Sub-Tabs */}
          <div className="diag-subtab-row">
            <div className="seg-group" role="tablist" aria-label={t('editor.diag.title')}>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'did'}
                className={`seg-btn${activeTab === 'did' ? ' active' : ''}`}
                data-testid="diag-tab-did"
                onClick={() => setActiveTab('did')}
              >
                {t('editor.diag.tabDid')}
                <span className="diag-subtab-count mono">{diag.dids.length}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'security'}
                className={`seg-btn${activeTab === 'security' ? ' active' : ''}`}
                data-testid="diag-tab-security"
                onClick={() => setActiveTab('security')}
              >
                {t('editor.diag.tabSecurity')}
                <span className="diag-subtab-count mono">
                  {diag.securityRows.length} · {diag.routines.length}
                </span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'dem'}
                className={`seg-btn${activeTab === 'dem' ? ' active' : ''}`}
                data-testid="diag-tab-dem"
                onClick={() => setActiveTab('dem')}
              >
                {t('editor.diag.tabDem')}
                <span className="diag-subtab-count mono">{diag.dem.events.length}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'nvm'}
                className={`seg-btn${activeTab === 'nvm' ? ' active' : ''}`}
                data-testid="diag-tab-nvm"
                onClick={() => setActiveTab('nvm')}
              >
                {t('editor.diag.tabNvm')}
                <span className="diag-subtab-count mono">{diag.nvm.blocks.length}</span>
              </button>
            </div>
          </div>

          {/* SUB-TAB 1: DIDs (0x22 / 0x2E) */}
          {activeTab === 'did' ? (
            <div className="eng-table-wrap view-fade-pane" data-testid="diag-panel-did">
              <table className="eng-table diag-did-table">
                <thead>
                  <tr>
                    <th scope="col" className="col-did-hex">
                      DID (Hex)
                    </th>
                    <th scope="col" className="col-did-name">
                      {t('editor.diag.didName')}
                    </th>
                    <th scope="col" className="col-did-access">
                      {t('editor.diag.access')}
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
                    <th scope="col" className="col-did-action">
                      {t('editor.comm.routeAction')}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {diag.available ? (
                    <tr data-did-row="builtin-f186">
                      <td className="mono cell-strong">0xF186</td>
                      <td className="mono cell-strong" title="ActiveDiagnosticSession">
                        <span className="cell-ellipsis">ActiveDiagnosticSession</span>
                      </td>
                      <td className="cell-nowrap">
                        <span className="role-tag">{t('editor.diag.accessBuiltIn')}</span>
                      </td>
                      <td className="mono secondary cell-nowrap">
                        {t('editor.diag.readGate', { sessions: 'Default / Ext' })}
                      </td>
                      <td className="mono secondary">{t('editor.diag.builtinSessionBinding')}</td>
                      <td className="mono cell-nowrap">1 B</td>
                      <td className="cell-nowrap">
                        <span className="secondary">—</span>
                      </td>
                    </tr>
                  ) : null}
                  {diag.dids.length ? (
                    diag.dids.map((did) => {
                      const canEditId = Boolean(did.didIdentifierField?.writable && !editBlocked);
                      const decHint = formatDecIdentifier(did.rawIdentifier);
                      const didTitle = decHint && decHint !== '—' ? `DEC: ${decHint}` : undefined;
                      const accessLabel =
                        did.readable && did.writable
                          ? t('editor.diag.accessReadWrite')
                          : did.writable
                            ? t('editor.diag.accessWriteOnly')
                            : t('editor.diag.accessReadOnly');
                      const writeSecDisplay = did.writeSecurityText
                        ? t('editor.diag.securityLevelTag', { level: did.writeSecurityText })
                        : t('editor.diag.securityNoLock');

                      const isHighlighted = highlightDidId !== null && did.id === highlightDidId;
                      return (
                        <tr
                          key={did.id}
                          data-did-row={did.id}
                          data-highlighted={isHighlighted ? 'true' : undefined}
                          className={
                            [
                              did.staged ? 'row-modified' : '',
                              isHighlighted ? 'diag-row-highlight' : '',
                            ]
                              .filter(Boolean)
                              .join(' ') || undefined
                          }
                        >
                          <td onClick={(event) => event.stopPropagation()}>
                            {canEditId && did.didIdentifierField ? (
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
                            )}
                          </td>
                          <td className="mono cell-strong" title={did.name}>
                            <span className="cell-ellipsis">{did.name}</span>
                          </td>
                          <td className="cell-nowrap">
                            <span className={`role-tag${did.writable ? ' role-gold' : ''}`}>
                              {accessLabel}
                            </span>
                          </td>
                          <td className="mono cell-nowrap">
                            <div className="cell-stack">
                              {did.readable ? (
                                <span className="secondary">
                                  {t('editor.diag.readGate', { sessions: did.readSessionsText })}
                                </span>
                              ) : null}
                              {did.writable ? (
                                <span>
                                  {t('editor.diag.writeGate', {
                                    sessions: did.writeSessionsText,
                                    security: writeSecDisplay,
                                  })}
                                </span>
                              ) : null}
                            </div>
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
                                          onKeyDown={handleFieldKeyDown(
                                            binding.dataRefField.fieldId,
                                          )}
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
                                        {binding.byteLength !== null ? (
                                          <span className="mono kv-hint">
                                            ({binding.byteLength}B)
                                          </span>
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
                                      {binding.byteLength !== null
                                        ? ` (${binding.byteLength}B)`
                                        : ''}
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
                              <span
                                title={
                                  did.exceedsBuffer
                                    ? t('editor.diag.didLengthExceedsBuffer', {
                                        bytes: did.totalBytes,
                                        max: Math.max(0, effectiveBufferBytes - 3),
                                      })
                                    : undefined
                                }
                              >
                                {did.totalBytes} B
                                {did.exceedsBuffer ? (
                                  <AlertTriangle
                                    size={13}
                                    className="diag-warn-icon"
                                    aria-label={t('editor.diag.didLengthExceedsBuffer', {
                                      bytes: did.totalBytes,
                                      max: Math.max(0, effectiveBufferBytes - 3),
                                    })}
                                  />
                                ) : null}
                              </span>
                            ) : (
                              <span className="secondary">—</span>
                            )}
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
          ) : null}

          {/* SUB-TAB 2: Security (0x27) & Routines (0x31) */}
          {activeTab === 'security' ? (
            <div className="view-fade-pane" data-testid="diag-panel-security">
              <div className="diag-section-head">
                <h2 className="diag-section-title">
                  {t('editor.diag.secSectionTitle')}
                  <span className="role-tag mono">DcmDspSecurityRow</span>
                </h2>
                <div className="diag-section-meta">
                  {diag.securityResetOnTimeoutField ? (
                    <span className="cell-inline-pair">
                      <span>{t('editor.diag.secResetOnTimeout')}:</span>
                      {diag.securityResetOnTimeoutField.writable && !editBlocked ? (
                        <SelectField
                          variant="cell"
                          ariaLabel={t('editor.diag.secResetOnTimeout')}
                          dataFieldId={diag.securityResetOnTimeoutField.fieldId}
                          value={diag.securityResetOnTimeout ? 'true' : 'false'}
                          disabled={Boolean(c.busy)}
                          onValueChange={(next) =>
                            stageFieldLexeme(c, diag.securityResetOnTimeoutField!, next)
                          }
                          options={[
                            { value: 'true', label: 'true' },
                            { value: 'false', label: 'false' },
                          ]}
                        />
                      ) : (
                        <strong className="mono">
                          {diag.securityResetOnTimeout ? 'true' : 'false'}
                        </strong>
                      )}
                    </span>
                  ) : null}
                  <span>{t('editor.diag.secRelockFact')}</span>
                </div>
              </div>
              <div className="eng-table-wrap">
                <table className="eng-table diag-sec-table">
                  <thead>
                    <tr>
                      <th scope="col" className="col-sec-level">
                        {t('editor.diag.secColLevel')}
                      </th>
                      <th scope="col" className="col-sec-name">
                        {t('editor.diag.secColName')}
                      </th>
                      <th scope="col" className="col-sec-sizes">
                        {t('editor.diag.secColSizes')}
                      </th>
                      <th scope="col" className="col-sec-att">
                        {t('editor.diag.secColAttempts')}
                      </th>
                      <th scope="col" className="col-sec-delay">
                        {t('editor.diag.secColDelay')}
                      </th>
                      <th scope="col" className="col-sec-port">
                        {t('editor.diag.secColPort')}
                      </th>
                      <th scope="col" className="col-did-action">
                        {t('editor.comm.routeAction')}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {diag.securityRows.length ? (
                      diag.securityRows.map((row) => {
                        const isHighlighted =
                          highlightSecurityRowId !== null && row.id === highlightSecurityRowId;
                        return (
                          <tr
                            key={row.id}
                            data-security-row={row.id}
                            data-highlighted={isHighlighted ? 'true' : undefined}
                            className={
                              [
                                row.staged ? 'row-modified' : '',
                                isHighlighted ? 'diag-row-highlight' : '',
                              ]
                                .filter(Boolean)
                                .join(' ') || undefined
                            }
                          >
                            <td className="mono cell-strong cell-nowrap">
                              L{row.level}{' '}
                              <span className="secondary">
                                ({row.seedSubFnHex}/{row.keySubFnHex})
                              </span>
                            </td>
                            <td className="mono cell-strong" title={row.name}>
                              <span className="cell-ellipsis">{row.name}</span>
                            </td>
                            <td className="mono cell-nowrap">
                              {row.seedSizeField?.writable && !editBlocked ? (
                                <div className="cell-inline-pair">
                                  <input
                                    type="text"
                                    className="cell-input cell-num cell-input-narrow"
                                    aria-label={`${row.name} Seed Size`}
                                    value={equivDrafts.displayValue(row.seedSizeField, c.changes)}
                                    readOnly={Boolean(c.busy)}
                                    onBlur={() => equivDrafts.clear(row.seedSizeField!.fieldId)}
                                    onKeyDown={handleFieldKeyDown(row.seedSizeField.fieldId)}
                                    onChange={(e) =>
                                      equivDrafts.stage(c, row.seedSizeField!, e.target.value)
                                    }
                                  />
                                  <span className="secondary">/</span>
                                  {row.keySizeField?.writable ? (
                                    <input
                                      type="text"
                                      className="cell-input cell-num cell-input-narrow"
                                      aria-label={`${row.name} Key Size`}
                                      value={equivDrafts.displayValue(row.keySizeField, c.changes)}
                                      readOnly={Boolean(c.busy)}
                                      onBlur={() => equivDrafts.clear(row.keySizeField!.fieldId)}
                                      onKeyDown={handleFieldKeyDown(row.keySizeField.fieldId)}
                                      onChange={(e) =>
                                        equivDrafts.stage(c, row.keySizeField!, e.target.value)
                                      }
                                    />
                                  ) : (
                                    <span>{row.keySize ?? '—'}</span>
                                  )}
                                  <span className="kv-hint">B</span>
                                </div>
                              ) : (
                                `${row.seedSize ?? '—'} B / ${row.keySize ?? '—'} B`
                              )}
                            </td>
                            <td className="mono cell-nowrap">
                              {row.maxAttemptsField?.writable && !editBlocked ? (
                                <input
                                  type="text"
                                  className="cell-input cell-num cell-input-narrow"
                                  aria-label={`${row.name} Max Attempts`}
                                  value={equivDrafts.displayValue(row.maxAttemptsField, c.changes)}
                                  readOnly={Boolean(c.busy)}
                                  onBlur={() => equivDrafts.clear(row.maxAttemptsField!.fieldId)}
                                  onKeyDown={handleFieldKeyDown(row.maxAttemptsField.fieldId)}
                                  onChange={(e) =>
                                    equivDrafts.stage(c, row.maxAttemptsField!, e.target.value)
                                  }
                                />
                              ) : row.maxAttempts !== null ? (
                                row.maxAttempts
                              ) : (
                                <span className="secondary">
                                  {t('editor.diag.secAttemptDisabled')}
                                </span>
                              )}
                            </td>
                            <td className="mono cell-nowrap">
                              <div className="cell-inline-pair">
                                {row.delayField?.writable && !editBlocked ? (
                                  <input
                                    type="text"
                                    className="cell-input cell-num cell-input-delay"
                                    aria-label={`${row.name} Delay Time`}
                                    value={equivDrafts.displayValue(row.delayField, c.changes)}
                                    readOnly={Boolean(c.busy)}
                                    onBlur={() => equivDrafts.clear(row.delayField!.fieldId)}
                                    onKeyDown={handleFieldKeyDown(row.delayField.fieldId)}
                                    onChange={(e) =>
                                      equivDrafts.stage(c, row.delayField!, e.target.value)
                                    }
                                  />
                                ) : (
                                  <span>{row.delaySeconds}</span>
                                )}
                                <span className="secondary">s / {row.bootDelaySeconds} s</span>
                              </div>
                            </td>
                            <td className="mono secondary col-sec-port" title={row.callbackSummary}>
                              <span className="cell-ellipsis">{row.callbackSummary}</span>
                            </td>
                            <td className="cell-nowrap">
                              <button
                                type="button"
                                className="ghost-button comm-locate-btn"
                                onClick={() => void c.selectObject(row.objectId)}
                              >
                                {t('action.locate')}
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    ) : (
                      <tr>
                        <td colSpan={7} className="empty-table-cell">
                          {t('editor.diag.noSecurityRows')}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              <div className="diag-section-head">
                <h2 className="diag-section-title">
                  {t('editor.diag.routineSectionTitle')}
                  <span className="role-tag mono">DcmDspRoutine</span>
                </h2>
                <div className="diag-section-meta mono">
                  {t('editor.diag.routineBudgetFact', {
                    max: Math.max(0, effectiveBufferBytes - 4),
                    buf: effectiveBufferBytes,
                  })}
                </div>
              </div>
              <div className="eng-table-wrap">
                <table className="eng-table diag-sec-table">
                  <thead>
                    <tr>
                      <th scope="col" className="col-rtn-id">
                        {t('editor.diag.routineColId')}
                      </th>
                      <th scope="col" className="col-rtn-name">
                        {t('editor.diag.routineColName')}
                      </th>
                      <th scope="col" className="col-rtn-subfn">
                        {t('editor.diag.routineColSubfn')}
                      </th>
                      <th scope="col" className="col-rtn-access">
                        {t('editor.diag.routineColAccess')}
                      </th>
                      <th scope="col" className="col-rtn-params">
                        {t('editor.diag.routineColParams')}
                      </th>
                      <th scope="col" className="col-did-action">
                        {t('editor.comm.routeAction')}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {diag.routines.length ? (
                      diag.routines.map((rtn) => {
                        const subList = [
                          rtn.supportsStart ? 'Start (01)' : null,
                          rtn.supportsStop ? 'Stop (02)' : null,
                          rtn.supportsResults ? 'Result (03)' : null,
                        ].filter(Boolean);
                        const secDisplay = rtn.securityText
                          ? t('editor.diag.securityLevelTag', { level: rtn.securityText })
                          : t('editor.diag.securityNoLock');
                        const isHighlighted =
                          highlightRoutineId !== null && rtn.id === highlightRoutineId;
                        return (
                          <tr
                            key={rtn.id}
                            data-routine-row={rtn.id}
                            data-highlighted={isHighlighted ? 'true' : undefined}
                            className={
                              [
                                rtn.staged ? 'row-modified' : '',
                                isHighlighted ? 'diag-row-highlight' : '',
                              ]
                                .filter(Boolean)
                                .join(' ') || undefined
                            }
                          >
                            <td>
                              {rtn.identifierField?.writable && !editBlocked ? (
                                <input
                                  type="text"
                                  className="cell-input cell-hex cell-input-hex"
                                  aria-label={`${rtn.name} Routine ID`}
                                  data-field-id={rtn.identifierField.fieldId}
                                  value={equivDrafts.displayIdentifierValue(
                                    rtn.identifierField,
                                    c.changes,
                                    'hex',
                                    4,
                                  )}
                                  readOnly={Boolean(c.busy)}
                                  onBlur={() => equivDrafts.clear(rtn.identifierField!.fieldId)}
                                  onKeyDown={handleFieldKeyDown(rtn.identifierField.fieldId)}
                                  onChange={(e) =>
                                    equivDrafts.stageIdentifier(
                                      c,
                                      rtn.identifierField!,
                                      e.target.value,
                                      4,
                                      'dec',
                                    )
                                  }
                                />
                              ) : (
                                <span className="mono cell-strong">{rtn.hexDisplay}</span>
                              )}
                            </td>
                            <td className="mono cell-strong" title={rtn.name}>
                              <span className="cell-ellipsis">{rtn.name}</span>
                            </td>
                            <td className="mono cell-nowrap">
                              {subList.length ? subList.join(' · ') : '—'}
                            </td>
                            <td className="mono cell-nowrap">
                              {rtn.sessionsText} · {secDisplay}
                            </td>
                            <td className="mono cell-nowrap">
                              {rtn.maxRequestBytes} B / {rtn.maxResponseBytes} B
                              {rtn.exceedsBuffer ? (
                                <AlertTriangle
                                  size={13}
                                  className="diag-warn-icon"
                                  aria-label={t('editor.diag.routineExceedsBuffer', {
                                    max: Math.max(0, effectiveBufferBytes - 4),
                                  })}
                                />
                              ) : null}
                            </td>
                            <td className="cell-nowrap">
                              <button
                                type="button"
                                className="ghost-button comm-locate-btn"
                                onClick={() => void c.selectObject(rtn.objectId)}
                              >
                                {t('action.locate')}
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    ) : (
                      <tr>
                        <td colSpan={6} className="empty-table-cell">
                          {t('editor.diag.noRoutines')}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}

          {/* SUB-TAB 3: Fault Events & DTC (Dem) */}
          {activeTab === 'dem' ? (
            <div className="view-fade-pane" data-testid="diag-panel-dem">
              {!diag.dem.available ? (
                <div className="scope-notice" data-testid="diag-dem-unconfigured">
                  <span className="role-tag role-gold">Dem</span>
                  <span>{t('editor.diag.demNotConfigured')}</span>
                </div>
              ) : (
                <>
                  <section className="kv-strip cols-5" aria-label={t('editor.diag.tabDem')}>
                    <div className="kv-cell">
                      <span className="kv-label">{t('editor.diag.demMaskLabel')}</span>
                      <div className="kv-val">
                        <span className="mono kv-readonly-val">{diag.dem.statusMaskHex}</span>
                      </div>
                    </div>
                    <div className="kv-cell">
                      <span className="kv-label">{t('editor.diag.demCapacityLabel')}</span>
                      <div className="kv-val">
                        <span className="mono kv-readonly-val">
                          {diag.dem.dtcCount} / {diag.dem.maxPrimaryEntries ?? '—'}
                        </span>
                      </div>
                    </div>
                    <div className="kv-cell">
                      <span className="kv-label">{t('editor.diag.demCycleLabel')}</span>
                      <div className="kv-val">
                        <span className="mono kv-readonly-val" title={diag.dem.cyclesSummary}>
                          {diag.dem.cyclesSummary}
                        </span>
                      </div>
                    </div>
                    <div className="kv-cell">
                      <span className="kv-label">{t('editor.diag.demCondLabel')}</span>
                      <div className="kv-val">
                        <span className="mono kv-readonly-val" title={diag.dem.conditionsSummary}>
                          {diag.dem.conditionsSummary}
                        </span>
                      </div>
                    </div>
                    <div className="kv-cell">
                      <span className="kv-label">{t('editor.diag.demNvmLinkLabel')}</span>
                      <div className="kv-val">
                        {diag.dem.nvmBlockId !== null ? (
                          <button
                            type="button"
                            className="kv-link mono"
                            data-testid="dem-jump-nvm-block"
                            onClick={() => jumpToNvmBlock(diag.dem.nvmBlockId)}
                          >
                            Block #{diag.dem.nvmBlockId}
                            {diag.dem.nvmBlockLength !== null
                              ? ` (${diag.dem.nvmBlockLength} B)`
                              : ''}{' '}
                            →
                          </button>
                        ) : (
                          <span className="mono kv-readonly-val">—</span>
                        )}
                      </div>
                    </div>
                  </section>

                  <div className="eng-table-wrap">
                    <table className="eng-table">
                      <thead>
                        <tr>
                          <th scope="col" className="col-dem-id">
                            {t('editor.diag.demColEvent')}
                          </th>
                          <th scope="col" className="col-dem-name">
                            {t('editor.diag.demColName')}
                          </th>
                          <th scope="col" className="col-dem-dtc">
                            {t('editor.diag.demColDtc')}
                          </th>
                          <th scope="col" className="col-dem-conf">
                            {t('editor.diag.demColConfirm')}
                          </th>
                          <th scope="col" className="col-dem-deb">
                            {t('editor.diag.demColDebounce')}
                          </th>
                          <th scope="col" className="col-dem-storage">
                            {t('editor.diag.demColStorage')}
                          </th>
                          <th scope="col" className="col-dem-cycle">
                            {t('editor.diag.demColCycleCond')}
                          </th>
                          <th scope="col" className="col-did-action">
                            {t('editor.comm.routeAction')}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {diag.dem.events.length ? (
                          diag.dem.events.map((ev) => {
                            const isHighlighted =
                              highlightDemEventId !== null && ev.id === highlightDemEventId;
                            return (
                              <tr
                                key={ev.id}
                                data-dem-event-row={ev.id}
                                data-highlighted={isHighlighted ? 'true' : undefined}
                                className={
                                  [
                                    ev.staged ? 'row-modified' : '',
                                    isHighlighted ? 'diag-row-highlight' : '',
                                  ]
                                    .filter(Boolean)
                                    .join(' ') || undefined
                                }
                              >
                                <td className="mono secondary cell-nowrap">
                                  {ev.eventId !== null ? `#${ev.eventId}` : '—'}
                                </td>
                                <td className="mono cell-strong" title={ev.name}>
                                  <span className="cell-ellipsis">{ev.name}</span>
                                </td>
                                <td>
                                  {ev.dtcField?.writable && !editBlocked ? (
                                    <input
                                      type="text"
                                      className="cell-input cell-hex cell-input-hex"
                                      aria-label={`${ev.name} DTC`}
                                      data-field-id={ev.dtcField.fieldId}
                                      value={equivDrafts.displayIdentifierValue(
                                        ev.dtcField,
                                        c.changes,
                                        'hex',
                                        6,
                                      )}
                                      readOnly={Boolean(c.busy)}
                                      onBlur={() => equivDrafts.clear(ev.dtcField!.fieldId)}
                                      onKeyDown={handleFieldKeyDown(ev.dtcField.fieldId)}
                                      onChange={(e) =>
                                        equivDrafts.stageIdentifier(
                                          c,
                                          ev.dtcField!,
                                          e.target.value,
                                          6,
                                          'dec',
                                        )
                                      }
                                    />
                                  ) : (
                                    <span className="mono cell-strong">{ev.dtcHex}</span>
                                  )}
                                </td>
                                <td>
                                  {ev.confirmationField?.writable && !editBlocked ? (
                                    <input
                                      type="text"
                                      className="cell-input cell-num cell-input-narrow"
                                      aria-label={`${ev.name} Confirmation`}
                                      value={equivDrafts.displayValue(
                                        ev.confirmationField,
                                        c.changes,
                                      )}
                                      readOnly={Boolean(c.busy)}
                                      onBlur={() =>
                                        equivDrafts.clear(ev.confirmationField!.fieldId)
                                      }
                                      onKeyDown={handleFieldKeyDown(ev.confirmationField.fieldId)}
                                      onChange={(e) =>
                                        equivDrafts.stage(c, ev.confirmationField!, e.target.value)
                                      }
                                    />
                                  ) : (
                                    <span className="mono">{ev.confirmationThreshold}</span>
                                  )}
                                </td>
                                <td className="mono secondary cell-nowrap">
                                  {ev.debounceKind === 'monitor'
                                    ? t('editor.diag.demMonitorInternal')
                                    : ev.debounceSummary}
                                </td>
                                <td>
                                  {ev.storageStrategyField?.writable && !editBlocked ? (
                                    <SelectField
                                      variant="cell"
                                      ariaLabel={`${ev.name} Storage Strategy`}
                                      dataFieldId={ev.storageStrategyField.fieldId}
                                      value={ev.storageStrategy || 'DURING_SHUTDOWN'}
                                      disabled={Boolean(c.busy)}
                                      onValueChange={(next) =>
                                        stageFieldLexeme(c, ev.storageStrategyField!, next)
                                      }
                                      options={[
                                        {
                                          value: 'IMMEDIATE_AT_FIRST_OCCURRENCE',
                                          label: t('editor.diag.demStorageImmediate'),
                                        },
                                        {
                                          value: 'DURING_SHUTDOWN',
                                          label: t('editor.diag.demStorageShutdown'),
                                        },
                                      ]}
                                    />
                                  ) : ev.storageStrategy ? (
                                    <span className="mono">
                                      {ev.storageStrategy === 'IMMEDIATE_AT_FIRST_OCCURRENCE'
                                        ? t('editor.diag.demStorageImmediate')
                                        : t('editor.diag.demStorageShutdown')}
                                    </span>
                                  ) : (
                                    <span className="secondary">—</span>
                                  )}
                                </td>
                                <td className="mono secondary cell-nowrap">
                                  {ev.cycleLabel}
                                  {ev.conditionLabel ? ` · ${ev.conditionLabel}` : ''}
                                </td>
                                <td className="cell-nowrap">
                                  <button
                                    type="button"
                                    className="ghost-button comm-locate-btn"
                                    onClick={() => void c.selectObject(ev.objectId)}
                                  >
                                    {t('action.locate')}
                                  </button>
                                </td>
                              </tr>
                            );
                          })
                        ) : (
                          <tr>
                            <td colSpan={8} className="empty-table-cell">
                              {t('editor.diag.demNoEvents')}
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          ) : null}

          {/* SUB-TAB 4: Non-Volatile Storage (NvM / Fee / Crc) */}
          {activeTab === 'nvm' ? (
            <div className="view-fade-pane" data-testid="diag-panel-nvm">
              {!diag.nvm.available ? (
                <div className="scope-notice" data-testid="diag-nvm-unconfigured">
                  <span className="role-tag role-teal">NvM · Fee</span>
                  <span>{t('editor.diag.nvmNotConfigured')}</span>
                </div>
              ) : (
                <>
                  <section className="kv-strip" aria-label={t('editor.diag.tabNvm')}>
                    <div className="kv-cell">
                      <span className="kv-label">{t('editor.diag.nvmConfigId')}</span>
                      <div className="kv-val">
                        {diag.nvm.compiledConfigIdField?.writable && !editBlocked ? (
                          <input
                            type="text"
                            className="cell-input cell-num"
                            aria-label={t('editor.diag.nvmConfigId')}
                            value={equivDrafts.displayValue(
                              diag.nvm.compiledConfigIdField,
                              c.changes,
                            )}
                            readOnly={Boolean(c.busy)}
                            onBlur={() =>
                              equivDrafts.clear(diag.nvm.compiledConfigIdField!.fieldId)
                            }
                            onKeyDown={handleFieldKeyDown(diag.nvm.compiledConfigIdField.fieldId)}
                            onChange={(e) =>
                              equivDrafts.stage(c, diag.nvm.compiledConfigIdField!, e.target.value)
                            }
                          />
                        ) : (
                          <span className="mono kv-readonly-val">{diag.nvm.compiledConfigId}</span>
                        )}
                      </div>
                    </div>
                    <div className="kv-cell">
                      <span className="kv-label">{t('editor.diag.nvmDatasetBits')}</span>
                      <div className="kv-val">
                        {diag.nvm.datasetSelectionBitsField?.writable && !editBlocked ? (
                          <SelectField
                            variant="cell"
                            ariaLabel={t('editor.diag.nvmDatasetBits')}
                            dataFieldId={diag.nvm.datasetSelectionBitsField.fieldId}
                            value={String(diag.nvm.datasetSelectionBits)}
                            disabled={Boolean(c.busy)}
                            onValueChange={(next) =>
                              stageFieldLexeme(c, diag.nvm.datasetSelectionBitsField!, next)
                            }
                            options={[
                              { value: '0', label: t('editor.diag.nvmDatasetBits0') },
                              { value: '1', label: t('editor.diag.nvmDatasetBits1') },
                            ]}
                          />
                        ) : (
                          <span className="mono kv-readonly-val">
                            {diag.nvm.datasetSelectionBits === 0
                              ? t('editor.diag.nvmDatasetBits0')
                              : t('editor.diag.nvmDatasetBits1')}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="kv-cell">
                      <span className="kv-label">{t('editor.diag.nvmHostDriver')}</span>
                      <div className="kv-val">
                        <span className="mono kv-readonly-val">
                          Dual-Bank Fee → Fls (Virtual NOR)
                        </span>
                      </div>
                    </div>
                    <div className="kv-cell">
                      <span className="kv-label">{t('editor.diag.nvmTotalSummary')}</span>
                      <div className="kv-val">
                        <span className="mono kv-readonly-val">
                          {diag.nvm.blocks.length} Block · {diag.nvm.totalBytes} B
                        </span>
                      </div>
                    </div>
                  </section>

                  <div className="eng-table-wrap">
                    <table className="eng-table">
                      <thead>
                        <tr>
                          <th scope="col" className="col-nvm-id">
                            {t('editor.diag.nvmColBlockId')}
                          </th>
                          <th scope="col" className="col-nvm-name">
                            {t('editor.diag.nvmColName')}
                          </th>
                          <th scope="col" className="col-nvm-mgmt">
                            {t('editor.diag.nvmColMgmt')}
                          </th>
                          <th scope="col" className="col-nvm-crc">
                            {t('editor.diag.nvmColCrc')}
                          </th>
                          <th scope="col" className="col-nvm-len">
                            {t('editor.diag.nvmColLength')}
                          </th>
                          <th scope="col" className="col-nvm-rom">
                            {t('editor.diag.nvmColRom')}
                          </th>
                          <th scope="col" className="col-did-action">
                            {t('editor.comm.routeAction')}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {diag.nvm.blocks.length ? (
                          diag.nvm.blocks.map((blk) => {
                            const isHighlighted =
                              highlightBlockId !== null && blk.blockId === highlightBlockId;
                            const ascii = !blk.romDefaultError
                              ? printableAsciiPreview(blk.romDefaultHex)
                              : null;
                            const romErrorText =
                              blk.romDefaultError === 'odd_or_invalid'
                                ? t('editor.diag.nvmRomInvalid')
                                : blk.romDefaultError === 'length_mismatch'
                                  ? t('editor.diag.nvmRomLengthErr', {
                                      bytes: blk.length ?? 0,
                                      digits: (blk.length ?? 0) * 2,
                                    })
                                  : blk.romDefaultError === 'dem_nonzero'
                                    ? t('editor.diag.nvmRomDemNonZero')
                                    : null;
                            return (
                              <tr
                                key={blk.id}
                                data-nvm-block-id={blk.blockId ?? undefined}
                                className={
                                  [
                                    blk.staged ? 'row-modified' : '',
                                    isHighlighted ? 'diag-row-highlight' : '',
                                  ]
                                    .filter(Boolean)
                                    .join(' ') || undefined
                                }
                              >
                                <td className="mono cell-strong cell-nowrap">
                                  {blk.blockId !== null ? `#${blk.blockId}` : '—'}
                                </td>
                                <td>
                                  <div className="cell-stack">
                                    <span className="mono cell-strong" title={blk.name}>
                                      {blk.name}
                                    </span>
                                    <span className="cell-hint-sub">
                                      {blk.isDemPrimary
                                        ? t('editor.diag.nvmConsumerDem')
                                        : t('editor.diag.nvmConsumerApp')}
                                    </span>
                                  </div>
                                </td>
                                <td>
                                  <div className="cell-stack">
                                    {blk.managementTypeField?.writable && !editBlocked ? (
                                      <SelectField
                                        variant="cell"
                                        ariaLabel={`${blk.name} Management Type`}
                                        dataFieldId={blk.managementTypeField.fieldId}
                                        value={blk.managementType}
                                        disabled={Boolean(c.busy)}
                                        onValueChange={(next) => {
                                          stageFieldLexeme(c, blk.managementTypeField!, next);
                                          if (blk.nvBlockNumField?.writable) {
                                            stageFieldLexeme(
                                              c,
                                              blk.nvBlockNumField,
                                              next === 'NVM_BLOCK_REDUNDANT' ? '2' : '1',
                                            );
                                          }
                                        }}
                                        options={[
                                          {
                                            value: 'NVM_BLOCK_NATIVE',
                                            label: t('editor.diag.nvmMgmtNative'),
                                          },
                                          {
                                            value: 'NVM_BLOCK_REDUNDANT',
                                            label: t('editor.diag.nvmMgmtRedundant'),
                                          },
                                        ]}
                                      />
                                    ) : (
                                      <span className="mono">
                                        {blk.managementType === 'NVM_BLOCK_REDUNDANT'
                                          ? t('editor.diag.nvmMgmtRedundant')
                                          : t('editor.diag.nvmMgmtNative')}
                                      </span>
                                    )}
                                    {blk.slotA !== null ? (
                                      <span className="mono cell-hint-sub">
                                        Slot A: {blk.slotA}
                                        {blk.slotB !== null ? ` / B: ${blk.slotB}` : ''}
                                      </span>
                                    ) : null}
                                    {blk.redundantConflict ? (
                                      <span
                                        className="cell-hint-err"
                                        role="alert"
                                        data-testid={`nvm-redundant-conflict-${blk.blockId}`}
                                      >
                                        {t('editor.diag.nvmRedundantConflict')}
                                      </span>
                                    ) : null}
                                  </div>
                                </td>
                                <td>
                                  {blk.crcTypeField?.writable && !editBlocked ? (
                                    <SelectField
                                      variant="cell"
                                      ariaLabel={`${blk.name} CRC`}
                                      dataFieldId={blk.crcTypeField.fieldId}
                                      value={blk.crcType}
                                      disabled={Boolean(c.busy)}
                                      onValueChange={(next) =>
                                        stageFieldLexeme(c, blk.crcTypeField!, next)
                                      }
                                      options={[
                                        { value: 'NVM_CRC8', label: 'NVM_CRC8 (1 B)' },
                                        { value: 'NVM_CRC16', label: 'NVM_CRC16 (2 B)' },
                                        { value: 'NVM_CRC32', label: 'NVM_CRC32 (4 B)' },
                                      ]}
                                    />
                                  ) : (
                                    <span className="mono">
                                      {blk.crcType} ({blk.crcBytes} B)
                                    </span>
                                  )}
                                </td>
                                <td className="mono cell-nowrap">
                                  <span>{blk.length !== null ? `${blk.length} B` : '—'}</span>
                                  {blk.demLengthMismatch ? (
                                    <div className="cell-hint-warn">
                                      {t('editor.diag.nvmDemLengthHint', {
                                        expected: diag.dem.events.length * 2,
                                      })}
                                    </div>
                                  ) : null}
                                </td>
                                <td>
                                  {blk.romDefaultField?.writable && !editBlocked ? (
                                    <input
                                      type="text"
                                      className={`cell-input mono cell-input-rom${romErrorText ? ' is-invalid' : ''}`}
                                      aria-label={`${blk.name} ROM Default Hex`}
                                      data-field-id={blk.romDefaultField.fieldId}
                                      value={equivDrafts.displayValue(
                                        blk.romDefaultField,
                                        c.changes,
                                      )}
                                      readOnly={Boolean(c.busy)}
                                      onBlur={() => equivDrafts.clear(blk.romDefaultField!.fieldId)}
                                      onKeyDown={handleFieldKeyDown(blk.romDefaultField.fieldId)}
                                      onChange={(e) =>
                                        equivDrafts.stage(
                                          c,
                                          blk.romDefaultField!,
                                          e.target.value.toUpperCase(),
                                        )
                                      }
                                    />
                                  ) : (
                                    <span className="mono">{blk.romDefaultHex || '—'}</span>
                                  )}
                                  {romErrorText ? (
                                    <div
                                      className="cell-hint-err"
                                      role="alert"
                                      data-testid={`nvm-rom-error-${blk.blockId}`}
                                    >
                                      {romErrorText}
                                    </div>
                                  ) : ascii ? (
                                    <div className="cell-hint-sub mono">
                                      ASCII &quot;{ascii}&quot;
                                    </div>
                                  ) : null}
                                </td>
                                <td className="cell-nowrap">
                                  <button
                                    type="button"
                                    className="ghost-button comm-locate-btn"
                                    onClick={() => void c.selectObject(blk.objectId)}
                                  >
                                    {t('action.locate')}
                                  </button>
                                </td>
                              </tr>
                            );
                          })
                        ) : (
                          <tr>
                            <td colSpan={7} className="empty-table-cell">
                              {t('editor.diag.nvmNoBlocks')}
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          ) : null}
        </>
      )}

      <BatchBar controller={c} />
    </div>
  );
}
