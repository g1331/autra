import { useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { AlertTriangle, CircleCheck, Code2, Cpu, Download, FolderTree } from 'lucide-react';
import { useLocale } from '../../i18n';
import type { Workbench } from '../../app/useWorkbench';
import type { DiagFocusTab } from '../../app/shellState';
import { BatchBar } from '../editing/ObjectEditor';
import {
  Badge,
  Banner,
  Button,
  Card,
  FilterBar,
  HelpHint,
  PageHeader,
  Section,
  SelectField,
  iconSize,
} from '../../shared/ui';
import { formatDecIdentifier, parseNonNegativeInt } from './bitLayout';
import {
  buildDiagnosticsModel,
  effectiveFieldReference,
  findStagedChange,
  stageFieldLexeme,
  stageFieldReference,
} from './model';
import type { DiagnosticDidView } from './model/diagnosticDids';
import { useEquivalentFieldDrafts } from './useEquivalentFieldDrafts';
import type {
  DiagnosticAuthoringKind,
  DiagnosticDeleteTarget,
} from './DiagnosticsAuthoringHelpers';
import { DiagAddButton, DiagEmptyCta, DiagRowActions } from './DiagnosticsAuthoringControls';
import { DiagnosticsCreateDialog } from './DiagnosticsCreateDialog';
import { DiagnosticsDeleteDialog } from './DiagnosticsDeleteDialog';
import { DemFaultPanel, NvmStoragePanel } from './DiagnosticsStoragePanels';

function joinProjectPath(root: string, relative: string): string {
  const sep = root.includes('\\') && !root.includes('/') ? '\\' : '/';
  const trimmedRoot = root.replace(/[\\/]+$/, '');
  const trimmedRel = relative.replace(/^[\\/]+/, '').replace(/[\\/]+/g, sep);
  return trimmedRel ? `${trimmedRoot}${sep}${trimmedRel}` : trimmedRoot;
}

function parseDidNumeric(did: DiagnosticDidView): number | null {
  const fromRaw = parseNonNegativeInt(did.rawIdentifier);
  if (fromRaw !== null && fromRaw <= 0xffff) return fromRaw;
  const fromHex = parseNonNegativeInt(did.hexDisplay);
  if (fromHex !== null && fromHex <= 0xffff) return fromHex;
  return null;
}

export function DiagnosticsView({ controller: c }: { controller: Workbench }) {
  const { t, text } = useLocale();
  const viewRef = useRef<HTMLDivElement>(null);
  const [activeTab, setActiveTab] = useState<DiagFocusTab>(() => c.diagFocus?.tab ?? 'did');
  const [highlightBlockId, setHighlightBlockId] = useState<number | null>(
    () => c.diagFocus?.highlightBlockId ?? null,
  );
  const [highlightNvmObjectId, setHighlightNvmObjectId] = useState<string | null>(
    () => c.diagFocus?.nvmBlockId ?? null,
  );
  const [highlightDidId, setHighlightDidId] = useState<string | null>(
    () => c.diagFocus?.didId ?? null,
  );
  const [selectedDidId, setSelectedDidId] = useState<string | null>(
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
  const [createKind, setCreateKind] = useState<DiagnosticAuthoringKind | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DiagnosticDeleteTarget | null>(null);
  const [pendingHighlight, setPendingHighlight] = useState<{
    kind: DiagnosticAuthoringKind;
    path: string;
  } | null>(null);
  const equivDrafts = useEquivalentFieldDrafts();

  if (c.diagFocus !== appliedFocus) {
    setAppliedFocus(c.diagFocus);
    if (c.diagFocus) {
      setActiveTab(c.diagFocus.tab);
      setHighlightBlockId(c.diagFocus.highlightBlockId ?? null);
      setHighlightNvmObjectId(c.diagFocus.nvmBlockId ?? null);
      setHighlightDidId(c.diagFocus.didId ?? null);
      if (c.diagFocus.didId) setSelectedDidId(c.diagFocus.didId);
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

  // Resolve newly created ARXML path into row highlight once projection refreshes.
  if (pendingHighlight) {
    const { kind, path } = pendingHighlight;
    let matched = false;
    if (kind === 'did') {
      const hit = diag.dids.find((item) => item.path === path);
      if (hit) {
        setActiveTab('did');
        setHighlightDidId(hit.id);
        setSelectedDidId(hit.id);
        setHighlightRoutineId(null);
        setHighlightSecurityRowId(null);
        setHighlightDemEventId(null);
        setHighlightBlockId(null);
        setHighlightNvmObjectId(null);
        matched = true;
      }
    } else if (kind === 'routine') {
      const hit = diag.routines.find((item) => item.path === path);
      if (hit) {
        setActiveTab('security');
        setHighlightRoutineId(hit.id);
        setHighlightDidId(null);
        setHighlightSecurityRowId(null);
        setHighlightDemEventId(null);
        setHighlightBlockId(null);
        setHighlightNvmObjectId(null);
        matched = true;
      }
    } else if (kind === 'security') {
      const hit = diag.securityRows.find((item) => item.path === path);
      if (hit) {
        setActiveTab('security');
        setHighlightSecurityRowId(hit.id);
        setHighlightDidId(null);
        setHighlightRoutineId(null);
        setHighlightDemEventId(null);
        setHighlightBlockId(null);
        setHighlightNvmObjectId(null);
        matched = true;
      }
    } else if (kind === 'dem') {
      const hit = diag.dem.events.find((item) => item.path === path);
      if (hit) {
        setActiveTab('dem');
        setHighlightDemEventId(hit.id);
        setHighlightDidId(null);
        setHighlightRoutineId(null);
        setHighlightSecurityRowId(null);
        setHighlightBlockId(null);
        setHighlightNvmObjectId(null);
        matched = true;
      }
    } else if (kind === 'nvm') {
      const hit = diag.nvm.blocks.find((item) => item.path === path);
      if (hit) {
        setActiveTab('nvm');
        setHighlightBlockId(hit.blockId);
        setHighlightNvmObjectId(hit.objectId);
        setHighlightDidId(null);
        setHighlightRoutineId(null);
        setHighlightSecurityRowId(null);
        setHighlightDemEventId(null);
        matched = true;
      }
    }
    if (matched) {
      setFocusSeq((seq) => seq + 1);
      setPendingHighlight(null);
    }
  }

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
    highlightNvmObjectId,
    highlightDidId,
    highlightDemEventId,
    highlightRoutineId,
    highlightSecurityRowId,
  ]);

  const editBlocked = Boolean(c.actionReason('prepare-change')) && !c.busy;
  const busyReason = c.busy ? t('shell.busy', { operation: text(c.busy) }) : undefined;
  const canAuthor = Boolean(c.workspace && !c.busy && !editBlocked);
  const canExportOdx = Boolean(c.workspace && !c.busy && (diag.available || diag.dem.available));
  const exportOdxDisabledReason = !canExportOdx
    ? (busyReason ??
      (!diag.available && !diag.dem.available
        ? t('editor.diag.exportOdxDisabled')
        : t('editor.diag.crud.editUnavailable')))
    : undefined;
  const authorDisabledReason = !canAuthor
    ? (busyReason ?? t('editor.diag.crud.editUnavailable'))
    : undefined;
  const effectiveBufferBytes = diag.bufferBytes ?? 64;
  const selectedDid = useMemo(() => {
    if (!diag.dids.length) return null;
    if (selectedDidId) {
      const explicit = diag.dids.find((item) => item.id === selectedDidId);
      if (explicit) return explicit;
    }
    return diag.dids[0]!;
  }, [diag.dids, selectedDidId]);

  const appNotInitialized = Boolean(c.workspace && c.workspace.applicationInitialized === false);
  const hasNativeAccess = Boolean(c.native);
  const projectRoot = c.capabilities?.projectPaths?.projectRoot ?? null;
  const resolveCallbackSourceId = (did: DiagnosticDidView): string | null => {
    if (did.callbackResolutionStatus !== 'resolved' || !did.callbackSourcePath) return null;
    if (!c.projection?.sources?.length) return null;
    const normalized = did.callbackSourcePath.replace(/\\/g, '/').toLowerCase();
    const matched = c.projection.sources.find((src) => {
      const candidate = src.path.replace(/\\/g, '/').toLowerCase();
      return candidate === normalized || candidate.endsWith(`/${normalized}`);
    });
    return matched?.sourceId ?? null;
  };
  const selectedDidCallbackResolved = Boolean(
    selectedDid &&
    selectedDid.callbackResolutionStatus === 'resolved' &&
    selectedDid.callbackSourcePath,
  );
  const selectedDidCallbackSourceId = selectedDid ? resolveCallbackSourceId(selectedDid) : null;
  const selectedDidCallbackAbsPath =
    selectedDid && selectedDidCallbackResolved && projectRoot && selectedDid.callbackSourcePath
      ? joinProjectPath(projectRoot, selectedDid.callbackSourcePath)
      : null;
  const canImplementCallback = Boolean(
    selectedDid &&
    !c.busy &&
    hasNativeAccess &&
    (appNotInitialized
      ? typeof c.previewApplicationInitialization === 'function'
      : selectedDidCallbackResolved &&
        Boolean(
          (selectedDidCallbackSourceId && typeof c.readSource === 'function') ||
          (selectedDidCallbackAbsPath && typeof c.openInFileManager === 'function'),
        )),
  );
  const implementCallbackTitle = !selectedDid
    ? undefined
    : appNotInitialized
      ? !hasNativeAccess || typeof c.previewApplicationInitialization !== 'function'
        ? t('editor.diag.implementCallbackUnavailable')
        : t('editor.diag.implementCallbackInitTitle')
      : selectedDid.callbackResolutionStatus === 'ambiguous'
        ? t('editor.diag.implementCallbackAmbiguousTitle')
        : !selectedDidCallbackResolved
          ? t('editor.diag.implementCallbackUnresolvedTitle')
          : !canImplementCallback
            ? t('editor.diag.implementCallbackUnavailable')
            : t('editor.diag.implementCallbackOpenTitle', {
                path: selectedDid.callbackSourcePath!,
              });

  const handleImplementCallback = (did: DiagnosticDidView) => {
    if (!hasNativeAccess || c.busy) return;
    if (appNotInitialized) {
      void c.previewApplicationInitialization?.();
      return;
    }
    if (did.callbackResolutionStatus !== 'resolved' || !did.callbackSourcePath) return;
    const sourceId = resolveCallbackSourceId(did);
    if (sourceId && typeof c.readSource === 'function') {
      void c.readSource(sourceId);
      return;
    }
    if (projectRoot && typeof c.openInFileManager === 'function') {
      const targetPath = joinProjectPath(projectRoot, did.callbackSourcePath);
      void c.openInFileManager(targetPath);
    }
  };

  const activeBuildVersion =
    c.testbenchSnapshot?.sessionId ??
    c.testbenchBuildFingerprint ??
    ((c.testbenchBuildGeneration ?? 0) > 0 ? `build-${c.testbenchBuildGeneration}` : null);

  const handleReadDidInTestbench = (did: DiagnosticDidView) => {
    if (!did.readable) return;
    const parsedNum = parseDidNumeric(did);
    if (typeof c.focusTestbench === 'function') {
      c.focusTestbench({
        udsTab: 'did',
        monitorTab: 'uds',
        didHex: did.hexDisplay,
        didNumeric: parsedNum,
        didName: did.name,
        expectedByteLength: did.totalBytes,
        buildVersion: activeBuildVersion,
      });
    } else {
      c.openDocument({ kind: 'testbench' });
    }
  };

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
    setHighlightNvmObjectId(null);
    setHighlightDidId(null);
    setHighlightDemEventId(null);
    setHighlightRoutineId(null);
    setHighlightSecurityRowId(null);
  };

  if (!c.projection) {
    return (
      <div className="document-page stage-fluid">
        <p className="empty-state">{t('editor.tree.loading')}</p>
      </div>
    );
  }

  return (
    <div
      ref={viewRef}
      className="document-page stage-fluid diag-stage"
      data-testid="diagnostics-view"
    >
      <PageHeader
        as="h1"
        title={t('editor.diag.title')}
        meta={
          <>
            <Badge tone="warning">Dcm · CanTp</Badge>
            {diag.dem.available ? <Badge tone="warning">Dem</Badge> : null}
            {diag.nvm.available ? <Badge tone="teal">NvM · Fee</Badge> : null}
          </>
        }
        subtitle={t('editor.diag.subtitle', { addressing: diag.addressingSummary })}
        actions={
          <>
            <Button
              variant="secondary"
              size="sm"
              icon={<Download size={iconSize.inline} aria-hidden="true" />}
              disabled={!canExportOdx}
              disabledReason={exportOdxDisabledReason}
              onClick={() => void c.exportOdxD?.()}
              data-testid="diag-export-odx"
            >
              {t('action.exportOdx')}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              icon={<Cpu size={iconSize.inline} aria-hidden="true" />}
              onClick={() => c.openDocument({ kind: 'testbench' })}
              data-testid="diag-open-testbench"
            >
              {t('editor.diag.openTestbench')}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              icon={<FolderTree size={iconSize.inline} aria-hidden="true" />}
              onClick={jumpToModuleTree}
              data-testid="diag-open-ecuc"
            >
              {t('editor.views.openInEcuc')}
            </Button>
          </>
        }
      />

      {!diag.available && !diag.dem.available && !diag.nvm.available ? (
        <Banner tone="warning" className="diag-unconfigured-banner">
          <Badge tone="warning">Dcm / CanTp</Badge>
          <span>{t('editor.diag.notConfigured')}</span>
        </Banner>
      ) : (
        <>
          {/* DoCAN Connection & Timing Summary Strip */}
          {diag.available ? (
            <Section className="kv-strip" aria-label={t('editor.diag.connectionSummary')}>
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
            </Section>
          ) : null}

          {/* Honest 9-Service UDS Bar (from real DcmDsdServiceTable) */}
          <FilterBar
            className="service-bar"
            aria-label={t('editor.diag.servicesLabel')}
            data-testid="diag-service-bar"
          >
            <span className="service-bar-label">
              {t('editor.diag.baselineServices', { count: diag.enabledServiceCount })}
            </span>
            {diag.services.map((svc) =>
              svc.enabled ? (
                <Button
                  key={svc.sid}
                  variant="secondary"
                  size="sm"
                  className="svc-chip-btn mono"
                  icon={<CircleCheck size={12} className="status-icon-ok" aria-hidden="true" />}
                  data-testid={`diag-svc-${svc.sid.toString(16)}`}
                  data-enabled="true"
                  onClick={() => setActiveTab(svc.targetTab)}
                >
                  {svc.hex} {t(svc.labelKey)}
                </Button>
              ) : (
                <Badge
                  key={svc.sid}
                  tone="neutral"
                  className="svc-chip planned mono"
                  data-testid={`diag-svc-${svc.sid.toString(16)}`}
                  data-enabled="false"
                  title={t('editor.diag.serviceDisabledTitle')}
                >
                  {svc.hex} {t(svc.labelKey)}
                </Badge>
              ),
            )}
          </FilterBar>

          {/* 4-Domain Sub-Tabs */}
          <FilterBar className="diag-subtab-row">
            <div className="seg-group" role="tablist" aria-label={t('editor.diag.title')}>
              <Button
                variant="ghost"
                size="sm"
                role="tab"
                aria-selected={activeTab === 'did'}
                className={`seg-btn${activeTab === 'did' ? ' active' : ''}`}
                data-testid="diag-tab-did"
                onClick={() => setActiveTab('did')}
              >
                <span>{t('editor.diag.tabDid')}</span>
                <span className="diag-subtab-count mono">{diag.dids.length}</span>
              </Button>
              <Button
                variant="ghost"
                size="sm"
                role="tab"
                aria-selected={activeTab === 'security'}
                className={`seg-btn${activeTab === 'security' ? ' active' : ''}`}
                data-testid="diag-tab-security"
                onClick={() => setActiveTab('security')}
              >
                <span>{t('editor.diag.tabSecurity')}</span>
                <span className="diag-subtab-count mono">
                  {diag.securityRows.length} · {diag.routines.length}
                </span>
              </Button>
              <Button
                variant="ghost"
                size="sm"
                role="tab"
                aria-selected={activeTab === 'dem'}
                className={`seg-btn${activeTab === 'dem' ? ' active' : ''}`}
                data-testid="diag-tab-dem"
                onClick={() => setActiveTab('dem')}
              >
                <span>{t('editor.diag.tabDem')}</span>
                <span className="diag-subtab-count mono">{diag.dem.events.length}</span>
              </Button>
              <Button
                variant="ghost"
                size="sm"
                role="tab"
                aria-selected={activeTab === 'nvm'}
                className={`seg-btn${activeTab === 'nvm' ? ' active' : ''}`}
                data-testid="diag-tab-nvm"
                onClick={() => setActiveTab('nvm')}
              >
                <span>{t('editor.diag.tabNvm')}</span>
                <span className="diag-subtab-count mono">{diag.nvm.blocks.length}</span>
              </Button>
            </div>
          </FilterBar>

          {/* SUB-TAB 1: DIDs (0x22 / 0x2E) */}
          {activeTab === 'did' ? (
            <Section className="view-fade-pane diag-panel-section" data-testid="diag-panel-did">
              <div className="diag-section-head">
                <h2 className="diag-section-title">
                  {t('editor.diag.tabDid')}
                  <Badge tone="neutral" className="mono">
                    DcmDspDid
                  </Badge>
                </h2>
                <div className="diag-section-actions">
                  {diag.available ? (
                    <DiagAddButton
                      label={t('editor.diag.crud.addDid')}
                      testId="diag-add-did-btn"
                      disabled={!canAuthor}
                      disabledReason={authorDisabledReason}
                      onClick={() => setCreateKind('did')}
                    />
                  ) : null}
                </div>
              </div>
              <div className="eng-table-wrap" data-allow-hscroll="true">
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
                        <span className="diag-th-with-help">
                          <span>{t('editor.diag.allowedSessions')}</span>
                          <HelpHint
                            label={t('editor.diag.allowedSessionsHelpLabel')}
                            content={t('editor.diag.allowedSessionsHelp')}
                            testId="diag-did-access-help"
                          />
                        </span>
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
                        <td
                          className="mono cell-strong col-did-name"
                          title="ActiveDiagnosticSession"
                        >
                          <span className="diag-wrap-name">ActiveDiagnosticSession</span>
                        </td>
                        <td className="col-did-access cell-nowrap">
                          <Badge tone="neutral">{t('editor.diag.accessBuiltIn')}</Badge>
                        </td>
                        <td className="mono secondary">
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
                        const isSelected = selectedDid?.id === did.id;
                        return (
                          <tr
                            key={did.id}
                            data-did-row={did.id}
                            data-highlighted={isHighlighted ? 'true' : undefined}
                            data-selected={isSelected ? 'true' : undefined}
                            aria-selected={isSelected}
                            onClick={() => setSelectedDidId(did.id)}
                            className={
                              [
                                'diag-selectable-row',
                                did.staged ? 'row-modified' : '',
                                isSelected ? 'diag-row-selected' : '',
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
                                    onBlur={() =>
                                      equivDrafts.clear(did.didIdentifierField!.fieldId)
                                    }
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
                            <td className="mono cell-strong col-did-name" title={did.name}>
                              <span className="diag-wrap-name">{did.name}</span>
                            </td>
                            <td className="col-did-access cell-nowrap">
                              <Badge tone={did.writable ? 'warning' : 'neutral'}>
                                {accessLabel}
                              </Badge>
                            </td>
                            <td className="mono">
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
                            <td
                              className="col-did-signals"
                              onClick={(event) => event.stopPropagation()}
                            >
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
                                          <span className="did-binding-meta mono">
                                            <span className="kv-hint">+{binding.byteOffset}B</span>
                                            {binding.byteLength !== null ? (
                                              <span className="kv-hint">
                                                ({binding.byteLength}B)
                                              </span>
                                            ) : null}
                                          </span>
                                        </div>
                                      );
                                    }
                                    return (
                                      <Badge
                                        key={binding.id}
                                        tone="neutral"
                                        className="mono did-binding-chip"
                                        title={`${binding.name} · +${binding.byteOffset}B → ${binding.targetName}`}
                                      >
                                        {binding.targetName}
                                        {binding.byteLength !== null
                                          ? ` (${binding.byteLength}B)`
                                          : ''}
                                      </Badge>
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
                            <td
                              className="cell-nowrap"
                              onClick={(event) => event.stopPropagation()}
                            >
                              <DiagRowActions
                                onLocate={
                                  did.objectId
                                    ? () => void c.selectObject(did.objectId!)
                                    : undefined
                                }
                                onDelete={
                                  did.path
                                    ? () =>
                                        setDeleteTarget({
                                          kind: 'did',
                                          name: did.name,
                                          path: did.path!,
                                          badge: did.hexDisplay,
                                        })
                                    : undefined
                                }
                                deleteDisabled={!canAuthor}
                                deleteTestId={`diag-delete-did-${did.id}`}
                                deleteDisabledReason={authorDisabledReason}
                              />
                            </td>
                          </tr>
                        );
                      })
                    ) : (
                      <DiagEmptyCta
                        colSpan={7}
                        message={t('editor.diag.noDids')}
                        actionLabel={diag.available ? t('editor.diag.crud.addFirstDid') : undefined}
                        actionTestId="diag-empty-add-did-btn"
                        canCreate={canAuthor}
                        disabledReason={authorDisabledReason}
                        onCreate={() => setCreateKind('did')}
                      />
                    )}
                  </tbody>
                </table>
              </div>

              {selectedDid ? (
                <Card
                  className="diag-did-detail-card"
                  role="region"
                  aria-label={t('editor.diag.didDetailTitle')}
                  data-testid="diag-did-detail-panel"
                  data-did-hex={selectedDid.hexDisplay}
                >
                  <div className="diag-did-detail-info">
                    <div className="diag-did-detail-top">
                      <span className="mono cell-strong" data-testid="diag-did-detail-hex">
                        {selectedDid.hexDisplay}
                      </span>
                      <strong
                        className="mono diag-did-detail-name"
                        title={selectedDid.name}
                        data-testid="diag-did-detail-name"
                      >
                        {selectedDid.name}
                      </strong>
                      {selectedDid.totalBytes !== null ? (
                        <Badge tone="neutral" className="mono" data-testid="diag-did-detail-len">
                          {selectedDid.totalBytes} B
                        </Badge>
                      ) : null}
                      <Badge tone={selectedDid.writable ? 'warning' : 'neutral'}>
                        {selectedDid.readable && selectedDid.writable
                          ? t('editor.diag.accessReadWrite')
                          : selectedDid.writable
                            ? t('editor.diag.accessWriteOnly')
                            : t('editor.diag.accessReadOnly')}
                      </Badge>
                    </div>
                    <div className="diag-did-detail-sub">
                      <span className="diag-did-detail-label">
                        {t('editor.diag.didCallbackLabel')}
                      </span>
                      <span
                        className="mono diag-did-detail-callback"
                        data-testid="diag-did-detail-callback"
                        data-resolution={selectedDid.callbackResolutionStatus}
                        title={
                          [
                            selectedDid.readCallbackSymbol,
                            selectedDid.writeCallbackSymbol,
                            selectedDid.callbackSourcePath,
                          ]
                            .filter(Boolean)
                            .join(' · ') || undefined
                        }
                      >
                        {appNotInitialized
                          ? t('editor.diag.didCallbackUnassigned')
                          : selectedDid.callbackResolutionStatus === 'ambiguous'
                            ? [
                                selectedDid.readCallbackSymbol,
                                selectedDid.writeCallbackSymbol,
                                t('editor.diag.didCallbackAmbiguous'),
                              ]
                                .filter(Boolean)
                                .join(' · ')
                            : selectedDid.callbackResolutionStatus === 'unresolved'
                              ? [
                                  selectedDid.readCallbackSymbol,
                                  selectedDid.writeCallbackSymbol,
                                  t('editor.diag.didCallbackNoSymbol'),
                                ]
                                  .filter(Boolean)
                                  .join(' · ')
                              : [
                                  selectedDid.readCallbackSymbol,
                                  selectedDid.writeCallbackSymbol,
                                  selectedDid.callbackSourcePath,
                                ]
                                  .filter(Boolean)
                                  .join(' · ') || t('editor.diag.didCallbackNoSymbol')}
                      </span>
                    </div>
                  </div>
                  <div className="diag-did-detail-actions">
                    <Button
                      variant="secondary"
                      size="sm"
                      icon={<Code2 size={iconSize.inline} aria-hidden="true" />}
                      disabled={!canImplementCallback}
                      disabledReason={!canImplementCallback ? implementCallbackTitle : undefined}
                      title={canImplementCallback ? implementCallbackTitle : undefined}
                      onClick={() => handleImplementCallback(selectedDid)}
                      data-testid="diag-did-implement-callback"
                    >
                      {t('editor.diag.implementCallback')}
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      icon={<Cpu size={iconSize.inline} aria-hidden="true" />}
                      disabled={!selectedDid.readable}
                      disabledReason={
                        selectedDid.readable ? undefined : t('editor.diag.readInTestbenchWriteOnly')
                      }
                      title={
                        selectedDid.readable
                          ? t('editor.diag.readInTestbenchTitle', {
                              did: selectedDid.hexDisplay,
                            })
                          : undefined
                      }
                      onClick={() => handleReadDidInTestbench(selectedDid)}
                      data-testid="diag-did-read-testbench"
                    >
                      {t('editor.diag.readInTestbench')}
                    </Button>
                  </div>
                </Card>
              ) : null}
            </Section>
          ) : null}

          {/* SUB-TAB 2: Security (0x27) & Routines (0x31) */}
          {activeTab === 'security' ? (
            <Section
              className="view-fade-pane diag-panel-section"
              data-testid="diag-panel-security"
            >
              <div className="diag-section-head">
                <h2 className="diag-section-title">
                  {t('editor.diag.secSectionTitle')}
                  <Badge tone="neutral" className="mono">
                    DcmDspSecurityRow
                  </Badge>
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
                  {diag.available ? (
                    <DiagAddButton
                      label={t('editor.diag.crud.addSecurity')}
                      testId="diag-add-security-btn"
                      disabled={!canAuthor}
                      disabledReason={authorDisabledReason}
                      onClick={() => setCreateKind('security')}
                    />
                  ) : null}
                </div>
              </div>
              <div className="eng-table-wrap" data-allow-hscroll="true">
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
                            <td
                              className="cell-nowrap"
                              onClick={(event) => event.stopPropagation()}
                            >
                              <DiagRowActions
                                onLocate={() => void c.selectObject(row.objectId)}
                                onDelete={() =>
                                  setDeleteTarget({
                                    kind: 'security',
                                    name: row.name,
                                    path: row.path,
                                    badge: `L${row.level}`,
                                  })
                                }
                                deleteDisabled={!canAuthor}
                                deleteTestId={`diag-delete-security-${row.id}`}
                                deleteDisabledReason={authorDisabledReason}
                              />
                            </td>
                          </tr>
                        );
                      })
                    ) : (
                      <DiagEmptyCta
                        colSpan={7}
                        message={t('editor.diag.noSecurityRows')}
                        actionLabel={
                          diag.available ? t('editor.diag.crud.addFirstSecurity') : undefined
                        }
                        actionTestId="diag-empty-add-security-btn"
                        canCreate={canAuthor}
                        disabledReason={authorDisabledReason}
                        onCreate={() => setCreateKind('security')}
                      />
                    )}
                  </tbody>
                </table>
              </div>

              <div className="diag-section-head">
                <h2 className="diag-section-title">
                  {t('editor.diag.routineSectionTitle')}
                  <Badge tone="neutral" className="mono">
                    DcmDspRoutine
                  </Badge>
                </h2>
                <div className="diag-section-meta mono">
                  <span>
                    {t('editor.diag.routineBudgetFact', {
                      max: Math.max(0, effectiveBufferBytes - 4),
                      buf: effectiveBufferBytes,
                    })}
                  </span>
                  {diag.available ? (
                    <DiagAddButton
                      label={t('editor.diag.crud.addRoutine')}
                      testId="diag-add-routine-btn"
                      variant="secondary"
                      disabled={!canAuthor}
                      disabledReason={authorDisabledReason}
                      onClick={() => setCreateKind('routine')}
                    />
                  ) : null}
                </div>
              </div>
              <div className="eng-table-wrap" data-allow-hscroll="true">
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
                            <td
                              className="cell-nowrap"
                              onClick={(event) => event.stopPropagation()}
                            >
                              <DiagRowActions
                                onLocate={() => void c.selectObject(rtn.objectId)}
                                onDelete={() =>
                                  setDeleteTarget({
                                    kind: 'routine',
                                    name: rtn.name,
                                    path: rtn.path,
                                    badge: rtn.hexDisplay,
                                  })
                                }
                                deleteDisabled={!canAuthor}
                                deleteTestId={`diag-delete-routine-${rtn.id}`}
                                deleteDisabledReason={authorDisabledReason}
                              />
                            </td>
                          </tr>
                        );
                      })
                    ) : (
                      <DiagEmptyCta
                        colSpan={6}
                        message={t('editor.diag.noRoutines')}
                        actionLabel={
                          diag.available ? t('editor.diag.crud.addFirstRoutine') : undefined
                        }
                        actionTestId="diag-empty-add-routine-btn"
                        canCreate={canAuthor}
                        disabledReason={authorDisabledReason}
                        onCreate={() => setCreateKind('routine')}
                      />
                    )}
                  </tbody>
                </table>
              </div>
            </Section>
          ) : null}

          {/* SUB-TAB 3: Fault Events & DTC (Dem) */}
          {activeTab === 'dem' ? (
            <DemFaultPanel
              controller={c}
              diag={diag}
              editBlocked={editBlocked}
              canAuthor={canAuthor}
              authorDisabledReason={authorDisabledReason}
              equivDrafts={equivDrafts}
              handleFieldKeyDown={handleFieldKeyDown}
              highlightDemEventId={highlightDemEventId}
              onJumpToNvmBlock={jumpToNvmBlock}
              onOpenCreate={setCreateKind}
              onRequestDelete={setDeleteTarget}
            />
          ) : null}

          {/* SUB-TAB 4: Non-Volatile Storage (NvM / Fee / Crc) */}
          {activeTab === 'nvm' ? (
            <NvmStoragePanel
              controller={c}
              diag={diag}
              editBlocked={editBlocked}
              canAuthor={canAuthor}
              authorDisabledReason={authorDisabledReason}
              equivDrafts={equivDrafts}
              handleFieldKeyDown={handleFieldKeyDown}
              highlightBlockId={highlightBlockId}
              highlightNvmObjectId={highlightNvmObjectId}
              onOpenCreate={setCreateKind}
              onRequestDelete={setDeleteTarget}
            />
          ) : null}
        </>
      )}

      <BatchBar controller={c} />

      {createKind ? (
        <DiagnosticsCreateDialog
          kind={createKind}
          controller={c}
          diag={diag}
          onClose={() => setCreateKind(null)}
          onCreated={(created) => setPendingHighlight(created)}
        />
      ) : null}

      {deleteTarget ? (
        <DiagnosticsDeleteDialog
          key={deleteTarget.path}
          target={deleteTarget}
          controller={c}
          onClose={() => setDeleteTarget(null)}
        />
      ) : null}
    </div>
  );
}
