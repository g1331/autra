import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CircleCheck, FileDiff, MapPin, RefreshCw, ShieldAlert } from 'lucide-react';
import { useLocale } from '../../i18n';
import type { Workbench } from '../../app/useWorkbench';
import type { AssemblyChange, AssemblyPreview, PortEndpoint, SwcInstance } from '../../ipc/types';
import {
  Badge,
  Banner,
  Button,
  Card,
  Dialog,
  Disclosure,
  Section,
  SelectField,
  iconSize,
} from '../../shared/ui';
import { errorText, type Notice } from '../../shared/ui/forms';
import { GitDiffViewer } from '../delivery/GitDiffViewer';
import {
  shortPathName,
  suggestUniqueShortName,
  type AssemblyConnectorView,
  type AssemblyViewModel,
} from './model/assembly';
import { formatDisambiguatedContext, formatDisambiguatedEndpoint } from './model/assemblyTopology';
import { isRxChainStaleError } from './rxSignalChainHelpers';

const VALID_SHORT_NAME_RE = /^[A-Za-z][A-Za-z0-9_]*$/;

function useAssemblyPreview(
  previewAssemblyChange: (change: AssemblyChange) => Promise<AssemblyPreview>,
) {
  const [preview, setPreview] = useState<AssemblyPreview | null>(null);
  const [diffOpen, setDiffOpen] = useState(false);
  const [diffPath, setDiffPath] = useState('');
  const [previewing, setPreviewing] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const seqRef = useRef(0);

  useEffect(
    () => () => {
      seqRef.current += 1;
    },
    [],
  );

  const invalidate = () => {
    seqRef.current += 1;
    setPreviewing(false);
    setPreview(null);
    setDiffOpen(false);
    setDiffPath('');
    setNotice((prev) => (prev?.tone === 'error' ? null : prev));
  };

  const runPreview = async (req: AssemblyChange) => {
    const seq = ++seqRef.current;
    setPreviewing(true);
    setNotice(null);
    try {
      const next = await previewAssemblyChange(req);
      if (seq !== seqRef.current) return;
      setPreview(next);
      setDiffPath(next.files[0]?.path ?? '');
      setDiffOpen(true);
    } catch (error) {
      if (seq !== seqRef.current) return;
      setPreview(null);
      setNotice({ tone: 'error', text: errorText(error) });
    } finally {
      if (seq === seqRef.current) setPreviewing(false);
    }
  };

  return {
    preview,
    diffOpen,
    diffPath,
    setDiffPath,
    previewing,
    notice,
    setNotice,
    invalidate,
    runPreview,
  };
}

export function AddInstanceDialog({
  controller: c,
  model,
  initialTypePath,
  initialMapped = false,
  onClose,
  onApplied,
}: {
  controller: Workbench;
  model: AssemblyViewModel;
  initialTypePath?: string | null;
  initialMapped?: boolean;
  onClose: () => void;
  onApplied: (createdPath: string) => void;
}) {
  const { t, text } = useLocale();
  const composition = model.selectedComposition ?? model.compositions[0] ?? '';
  const [mappedMode, setMappedMode] = useState<boolean>(initialMapped);
  const [typePath, setTypePath] = useState<string>(() => {
    if (initialTypePath && model.applicationTypes.some((ty) => ty.path === initialTypePath)) {
      return initialTypePath;
    }
    return (
      model.applicationTypes.find(
        (ty) => ty.instances.length === 0 || ty.supportsMultipleInstantiation === true,
      )?.path ??
      model.applicationTypes[0]?.path ??
      ''
    );
  });
  const existingNames = useMemo(
    () => new Set(model.instances.map((i) => i.shortName)),
    [model.instances],
  );
  const [shortName, setShortName] = useState<string>(() => {
    const firstType =
      model.applicationTypes.find((ty) => ty.path === typePath) ?? model.applicationTypes[0];
    return suggestUniqueShortName(
      firstType ? `${shortPathName(firstType.path)}Inst` : 'SwcInst',
      existingNames,
      'SwcInst',
    );
  });
  const {
    preview,
    diffOpen,
    diffPath,
    setDiffPath,
    previewing,
    notice,
    setNotice,
    invalidate,
    runPreview,
  } = useAssemblyPreview(c.previewAssemblyChange);
  const [submitting, setSubmitting] = useState(false);

  const selectedType = useMemo(
    () => model.applicationTypes.find((ty) => ty.path === typePath) ?? null,
    [model.applicationTypes, typePath],
  );
  const trimmedName = shortName.trim();
  const nameValid = VALID_SHORT_NAME_RE.test(trimmedName) && !existingNames.has(trimmedName);
  const multiBlocked = Boolean(
    selectedType &&
    selectedType.instances.length > 0 &&
    selectedType.supportsMultipleInstantiation !== true,
  );
  const hasDraftChanges = c.changes.length > 0 || c.integrationUnapplied;
  const generatedPath = composition && trimmedName ? `${composition}/${trimmedName}` : '';

  const buildRequest = (): AssemblyChange | null => {
    if (!composition || !typePath || !nameValid || multiBlocked) return null;
    if (mappedMode) {
      return {
        addMappedInstance: {
          composition,
          name: trimmedName,
          typePath,
        },
      };
    }
    return {
      addInstance: {
        composition,
        name: trimmedName,
        typePath,
      },
    };
  };

  const canSubmit = Boolean(buildRequest()) && !hasDraftChanges && !model.readOnlyReason;
  const addInstanceDisabledReason = submitting
    ? t('activity.applyAssemblyChange')
    : previewing
      ? t('editor.sched.assembly.previewing')
      : hasDraftChanges
        ? t('shell.reason.draft')
        : model.readOnlyReason
          ? text(model.readOnlyReason)
          : multiBlocked
            ? t('editor.sched.assembly.multipleNotSupported', { type: shortPathName(typePath) })
            : !nameValid
              ? t('editor.sched.assembly.shortNameInvalid')
              : undefined;

  const handleClose = () => {
    invalidate();
    onClose();
  };

  const handlePreview = async () => {
    const req = buildRequest();
    if (!req) return;
    await runPreview(req);
  };

  const handleApply = async () => {
    const req = buildRequest();
    if (!req) return;
    setSubmitting(true);
    setNotice(null);
    try {
      const outcome = await c.applyAssemblyChange(req, {
        revision: preview?.revision ?? null,
        label: trimmedName,
      });
      if (outcome) onApplied(outcome.result.path);
    } catch (error) {
      setNotice({ tone: 'error', text: errorText(error) });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      title={t('editor.sched.assembly.addInstanceTitle')}
      className={`diag-create-dialog${diffOpen && preview ? ' is-diff-open' : ''}`}
      onClose={handleClose}
      notice={notice}
      busy={submitting ? t('activity.applyAssemblyChange') : null}
      footer={
        <>
          <Button
            variant="secondary"
            icon={<FileDiff size={iconSize.inline} aria-hidden="true" />}
            disabled={!canSubmit || previewing || submitting}
            disabledReason={
              !canSubmit || previewing || submitting ? addInstanceDisabledReason : undefined
            }
            onClick={() => void handlePreview()}
            data-testid="add-instance-preview-btn"
          >
            {t('editor.sched.assembly.previewDiff')}
          </Button>
          <Button
            variant="secondary"
            disabled={submitting}
            disabledReason={submitting ? t('activity.applyAssemblyChange') : undefined}
            onClick={handleClose}
          >
            {t('action.cancel')}
          </Button>
          <Button
            variant="primary"
            disabled={!canSubmit || previewing || submitting}
            disabledReason={
              !canSubmit || previewing || submitting ? addInstanceDisabledReason : undefined
            }
            onClick={() => void handleApply()}
            data-testid="add-instance-apply-btn"
          >
            {mappedMode
              ? t('editor.sched.assembly.confirmAddMappedInstance')
              : t('editor.sched.assembly.confirmAddInstance')}
          </Button>
        </>
      }
    >
      <div className="diag-create-body" data-testid="add-instance-dialog">
        <p
          className="diag-inline-note"
          data-copy-role="standing"
          data-copy-key="editor.sched.assembly.addInstanceSharedHint"
        >
          {t('editor.sched.assembly.addInstanceSharedHint')}
        </p>
        <div className="diag-form-stack">
          <div className="diag-field">
            <span className="diag-field-label">
              {t('editor.sched.assembly.addInstanceModeLabel')}
            </span>
            <div
              className="diag-seg-inline"
              role="radiogroup"
              aria-label={t('editor.sched.assembly.addInstanceModeLabel')}
            >
              <Button
                variant="secondary"
                size="sm"
                role="radio"
                aria-checked={!mappedMode}
                className={`diag-toggle-chip${!mappedMode ? ' is-active' : ''}`}
                data-testid="add-instance-mode-prototype"
                onClick={() => {
                  setMappedMode(false);
                  invalidate();
                }}
              >
                {t('editor.sched.assembly.addInstanceModePrototype')}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                role="radio"
                aria-checked={mappedMode}
                className={`diag-toggle-chip${mappedMode ? ' is-active' : ''}`}
                data-testid="add-instance-mode-mapped"
                onClick={() => {
                  setMappedMode(true);
                  invalidate();
                }}
              >
                {t('editor.sched.assembly.addInstanceModeMapped')}
              </Button>
            </div>
            {mappedMode ? (
              <span
                className="diag-field-hint"
                data-testid="add-instance-mapped-scope"
                data-copy-role="detail"
              >
                {t('editor.sched.assembly.addMappedInstanceScope')}
              </span>
            ) : null}
          </div>
          <div className="diag-field">
            <label className="diag-field-label" htmlFor="asm-add-inst-type">
              <span>{t('editor.sched.assembly.swcTypeLabel')}</span>
              {selectedType ? (
                <span className="diag-field-hint mono">
                  {t('editor.sched.assembly.existingInstanceCount', {
                    count: selectedType.instances.length,
                  })}
                </span>
              ) : null}
            </label>
            <SelectField
              id="asm-add-inst-type"
              name="asm-add-inst-type"
              value={typePath}
              options={model.applicationTypes.map((ty) => ({
                value: ty.path,
                label: `${shortPathName(ty.path)} (${ty.path})`,
              }))}
              onValueChange={(next) => {
                setTypePath(next);
                invalidate();
              }}
              placeholder={t('editor.common.select')}
            />
          </div>

          {multiBlocked ? (
            <Banner
              tone="error"
              className="asm-inline-banner is-error"
              data-testid="add-instance-multi-blocked"
            >
              <ShieldAlert size={14} aria-hidden="true" />
              <span>
                {t('editor.sched.assembly.multipleNotSupported', {
                  type: shortPathName(typePath),
                })}
              </span>
            </Banner>
          ) : null}

          <div className="diag-field">
            <label className="diag-field-label" htmlFor="asm-add-inst-name">
              <span>{t('editor.sched.assembly.instanceShortNameLabel')}</span>
            </label>
            <input
              id="asm-add-inst-name"
              type="text"
              className={`mono${shortName && !nameValid ? ' is-invalid' : ''}`}
              value={shortName}
              onChange={(e) => {
                setShortName(e.target.value);
                invalidate();
              }}
              data-initial-focus=""
            />
            {shortName && !nameValid ? (
              <span className="cell-hint-err">{t('editor.sched.assembly.shortNameInvalid')}</span>
            ) : null}
          </div>

          {generatedPath ? (
            <Card className="asm-summary-card">
              <span className="diag-field-hint">
                {t('editor.sched.assembly.generatedPathLabel')}
              </span>
              <span className="mono asm-summary-title">{generatedPath}</span>
            </Card>
          ) : null}

          {preview && preview.generationDiagnostics.length > 0 ? (
            <Banner tone="warning" className="asm-inline-banner is-warning">
              <AlertTriangle size={14} aria-hidden="true" />
              <span>
                {preview.generationDiagnostics
                  .map((d) => `${d.code}: ${text(d.message)}`)
                  .join(' · ')}
              </span>
            </Banner>
          ) : null}

          {diffOpen && preview && preview.files.length > 0 ? (
            <Section className="diag-diff-section">
              <div className="diag-diff-head">
                <strong>{t('editor.sched.assembly.diffTitle')}</strong>
                <span className="mono">{preview.path}</span>
              </div>
              <GitDiffViewer
                files={preview.files}
                selectedPath={diffPath || preview.files[0].path}
                onSelectPath={setDiffPath}
              />
            </Section>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}

export function AddPortDialog({
  controller: c,
  model,
  initialTypePath,
  onClose,
  onApplied,
}: {
  controller: Workbench;
  model: AssemblyViewModel;
  initialTypePath?: string | null;
  onClose: () => void;
  onApplied: (createdPath: string) => void;
}) {
  const { t, text } = useLocale();
  const [typePath, setTypePath] = useState<string>(() => {
    if (initialTypePath && model.applicationTypes.some((ty) => ty.path === initialTypePath)) {
      return initialTypePath;
    }
    return model.applicationTypes[0]?.path ?? '';
  });
  const [provided, setProvided] = useState<boolean>(true);
  const [interfacePath, setInterfacePath] = useState<string>(model.interfaces[0]?.path ?? '');
  const [portName, setPortName] = useState<string>('');
  const [queueLengths, setQueueLengths] = useState<Record<string, string>>({});
  const {
    preview,
    diffOpen,
    diffPath,
    setDiffPath,
    previewing,
    notice,
    setNotice,
    invalidate,
    runPreview,
  } = useAssemblyPreview(c.previewAssemblyChange);
  const [submitting, setSubmitting] = useState(false);

  const selectedType = useMemo(
    () => model.applicationTypes.find((ty) => ty.path === typePath) ?? null,
    [model.applicationTypes, typePath],
  );
  const selectedInterface = useMemo(
    () => model.interfaces.find((iface) => iface.path === interfacePath) ?? null,
    [model.interfaces, interfacePath],
  );
  const isCs = selectedInterface?.kind === 'CLIENT-SERVER-INTERFACE';

  const queuedReceiverMembers = useMemo(() => {
    if (!selectedInterface || isCs || provided) return [];
    return selectedInterface.members.filter((m) => m.queued);
  }, [selectedInterface, isCs, provided]);

  const trimmedName = portName.trim();
  const nameValid = VALID_SHORT_NAME_RE.test(trimmedName);

  const parsedQueueLengths = useMemo(() => {
    const out: Record<string, number> = {};
    for (const member of queuedReceiverMembers) {
      const raw = queueLengths[member.path] ?? '4';
      const num = Number.parseInt(raw.trim(), 10);
      if (!Number.isInteger(num) || num < 1 || num > 65535) return null;
      out[member.path] = num;
    }
    return out;
  }, [queuedReceiverMembers, queueLengths]);

  const buildRequest = (): AssemblyChange | null => {
    if (!typePath || !interfacePath || !nameValid || parsedQueueLengths === null) return null;
    return {
      addPort: {
        typePath,
        name: trimmedName,
        provided,
        interface: interfacePath,
        queueLengths: parsedQueueLengths,
      },
    };
  };

  const hasDraftChanges = c.changes.length > 0 || c.integrationUnapplied;
  const canSubmit = Boolean(buildRequest()) && !hasDraftChanges && !model.readOnlyReason;
  const addPortDisabledReason = submitting
    ? t('activity.applyAssemblyChange')
    : previewing
      ? t('editor.sched.assembly.previewing')
      : hasDraftChanges
        ? t('shell.reason.draft')
        : model.readOnlyReason
          ? text(model.readOnlyReason)
          : !nameValid
            ? t('editor.sched.assembly.shortNameInvalid')
            : !interfacePath
              ? t('editor.sched.assembly.noInterfacesHint')
              : undefined;

  const handleClose = () => {
    invalidate();
    onClose();
  };

  const handlePreview = async () => {
    const req = buildRequest();
    if (!req) return;
    await runPreview(req);
  };

  const handleApply = async () => {
    const req = buildRequest();
    if (!req) return;
    setSubmitting(true);
    setNotice(null);
    try {
      const outcome = await c.applyAssemblyChange(req, {
        revision: preview?.revision ?? null,
        label: trimmedName,
      });
      if (outcome) onApplied(outcome.result.path);
    } catch (error) {
      setNotice({ tone: 'error', text: errorText(error) });
    } finally {
      setSubmitting(false);
    }
  };

  const affectedInstances = selectedType?.instances ?? [];

  return (
    <Dialog
      title={t('editor.sched.assembly.addPortTitle')}
      className={`diag-create-dialog${diffOpen && preview ? ' is-diff-open' : ''}`}
      onClose={handleClose}
      notice={notice}
      busy={submitting ? t('activity.applyAssemblyChange') : null}
      footer={
        <>
          <Button
            variant="secondary"
            icon={<FileDiff size={iconSize.inline} aria-hidden="true" />}
            disabled={!canSubmit || previewing || submitting}
            disabledReason={
              !canSubmit || previewing || submitting ? addPortDisabledReason : undefined
            }
            onClick={() => void handlePreview()}
            data-testid="add-port-preview-btn"
          >
            {t('editor.sched.assembly.previewDiff')}
          </Button>
          <Button
            variant="secondary"
            disabled={submitting}
            disabledReason={submitting ? t('activity.applyAssemblyChange') : undefined}
            onClick={handleClose}
          >
            {t('action.cancel')}
          </Button>
          <Button
            variant="primary"
            disabled={!canSubmit || previewing || submitting}
            disabledReason={
              !canSubmit || previewing || submitting ? addPortDisabledReason : undefined
            }
            onClick={() => void handleApply()}
            data-testid="add-port-apply-btn"
          >
            {t('editor.sched.assembly.confirmAddPort')}
          </Button>
        </>
      }
    >
      <div className="diag-create-body" data-testid="add-port-dialog">
        {model.interfaces.length === 0 ? (
          <Banner tone="warning" className="asm-inline-banner is-warning">
            <AlertTriangle size={14} aria-hidden="true" />
            <span>{t('editor.sched.assembly.noInterfacesHint')}</span>
            <Button
              variant="ghost"
              size="sm"
              className="gw-mini-btn"
              onClick={() => {
                onClose();
                c.openDocument({ kind: 'configuration' });
              }}
            >
              {t('editor.sched.assembly.locateTypeDefs')}
            </Button>
          </Banner>
        ) : null}

        <div className="diag-form-stack">
          <div className="diag-field">
            <label className="diag-field-label" htmlFor="asm-add-port-type">
              <span>{t('editor.sched.assembly.ownerTypeLabel')}</span>
              <span className="diag-field-hint">
                {t('editor.sched.assembly.affectedInstancesShort', {
                  count: affectedInstances.length,
                })}
              </span>
            </label>
            <SelectField
              id="asm-add-port-type"
              name="asm-add-port-type"
              value={typePath}
              options={model.applicationTypes.map((ty) => ({
                value: ty.path,
                label: `${shortPathName(ty.path)} (${t('editor.sched.assembly.existingInstanceCount', { count: ty.instances.length })})`,
              }))}
              onValueChange={(next) => {
                setTypePath(next);
                invalidate();
              }}
              placeholder={t('editor.common.select')}
            />
          </div>

          {affectedInstances.length > 0 ? (
            <Banner
              tone="warning"
              className="asm-shared-impact-box"
              data-testid="add-port-shared-impact"
            >
              <div className="asm-shared-impact-head">
                <AlertTriangle size={13} aria-hidden="true" />
                <span>
                  {t('editor.sched.assembly.sharedTypeImpactNotice', {
                    instances: affectedInstances.map((p) => shortPathName(p)).join('、'),
                    count: affectedInstances.length,
                  })}
                </span>
              </div>
              <Disclosure
                variant="inline"
                label={t('editor.sched.assembly.expandAffectedPaths', {
                  count: affectedInstances.length,
                })}
              >
                <ul className="diag-path-list mono">
                  {affectedInstances.map((instPath) => (
                    <li key={instPath}>{instPath}</li>
                  ))}
                </ul>
              </Disclosure>
            </Banner>
          ) : null}

          <div className="diag-form-grid">
            <div className="diag-field">
              <span className="diag-field-label">
                {t('editor.sched.assembly.portDirectionLabel')}
              </span>
              <div
                className="diag-seg-inline"
                role="radiogroup"
                aria-label={t('editor.sched.assembly.portDirectionLabel')}
              >
                <Button
                  variant="secondary"
                  size="sm"
                  role="radio"
                  aria-checked={provided}
                  className={`diag-toggle-chip${provided ? ' is-active' : ''}`}
                  onClick={() => {
                    setProvided(true);
                    invalidate();
                  }}
                >
                  P-Port (
                  {isCs
                    ? t('editor.sched.assembly.roleServer')
                    : t('editor.sched.assembly.roleSender')}
                  )
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  role="radio"
                  aria-checked={!provided}
                  className={`diag-toggle-chip${!provided ? ' is-active' : ''}`}
                  onClick={() => {
                    setProvided(false);
                    invalidate();
                  }}
                >
                  R-Port (
                  {isCs
                    ? t('editor.sched.assembly.roleClient')
                    : t('editor.sched.assembly.roleReceiver')}
                  )
                </Button>
              </div>
            </div>

            <div className="diag-field">
              <label className="diag-field-label" htmlFor="asm-add-port-name">
                <span>{t('editor.sched.assembly.portNameLabel')}</span>
              </label>
              <input
                id="asm-add-port-name"
                type="text"
                className={`mono${portName && !nameValid ? ' is-invalid' : ''}`}
                value={portName}
                placeholder={provided ? 'P_SpeedOut' : 'R_SpeedIn'}
                onChange={(e) => {
                  setPortName(e.target.value);
                  invalidate();
                }}
                data-initial-focus=""
              />
            </div>
          </div>

          <div className="diag-field">
            <label className="diag-field-label" htmlFor="asm-add-port-interface">
              <span>{t('editor.sched.assembly.interfaceLabel')}</span>
              {selectedInterface ? (
                <span className="diag-field-hint">
                  {isCs ? 'Client-Server (C/S)' : 'Sender-Receiver (S/R)'}
                </span>
              ) : null}
            </label>
            <SelectField
              id="asm-add-port-interface"
              name="asm-add-port-interface"
              value={interfacePath}
              options={model.interfaces.map((iface) => ({
                value: iface.path,
                label: `${shortPathName(iface.path)} · ${iface.kind === 'CLIENT-SERVER-INTERFACE' ? 'C/S' : 'S/R'} (${iface.members.length})`,
              }))}
              onValueChange={(next) => {
                setInterfacePath(next);
                invalidate();
              }}
              placeholder={t('editor.common.select')}
            />
          </div>

          {selectedInterface ? (
            <Card className="asm-interface-members" data-testid="add-port-interface-members">
              <div className="asm-summary-head">
                <span className="diag-field-hint">
                  {isCs
                    ? t('editor.sched.assembly.operationsHeading')
                    : t('editor.sched.assembly.dataElementsHeading')}
                </span>
                <span className="mono diag-field-hint" title={selectedInterface.path}>
                  {selectedInterface.path}
                </span>
              </div>
              {selectedInterface.members.map((member) => (
                <div key={member.path} className="asm-member-row">
                  <div className="asm-member-main">
                    <span className="mono cell-strong">{shortPathName(member.path)}</span>
                    {!isCs ? (
                      <>
                        <span className="mono secondary">
                          {shortPathName(member.dataType) || '—'}
                        </span>
                        <Badge tone={member.queued ? 'info' : 'neutral'}>
                          {member.queued
                            ? t('editor.sched.assembly.queuedBadge')
                            : t('editor.sched.assembly.nonQueuedBadge')}
                        </Badge>
                      </>
                    ) : (
                      <span className="mono secondary">
                        (
                        {member.arguments
                          .map(
                            (arg) =>
                              `${arg.direction} ${shortPathName(arg.path)}: ${shortPathName(arg.dataType)}`,
                          )
                          .join(', ')}
                        )
                      </span>
                    )}
                  </div>
                  {!isCs && !provided && member.queued ? (
                    <label className="asm-queue-len-input">
                      <span>{t('editor.sched.assembly.queueLengthLabel')}</span>
                      <input
                        type="text"
                        inputMode="numeric"
                        className="mono"
                        value={queueLengths[member.path] ?? '4'}
                        onChange={(e) => {
                          setQueueLengths((prev) => ({
                            ...prev,
                            [member.path]: e.target.value,
                          }));
                          invalidate();
                        }}
                      />
                    </label>
                  ) : null}
                </div>
              ))}
            </Card>
          ) : null}

          {preview && preview.generationDiagnostics.length > 0 ? (
            <Banner tone="warning" className="asm-inline-banner is-warning">
              <AlertTriangle size={14} aria-hidden="true" />
              <span>
                {preview.generationDiagnostics
                  .map((d) => `${d.code}: ${text(d.message)}`)
                  .join(' · ')}
              </span>
            </Banner>
          ) : null}

          {diffOpen && preview && preview.files.length > 0 ? (
            <Section className="diag-diff-section">
              <div className="diag-diff-head">
                <strong>{t('editor.sched.assembly.diffTitle')}</strong>
                <span className="mono">{preview.path}</span>
              </div>
              <GitDiffViewer
                files={preview.files}
                selectedPath={diffPath || preview.files[0].path}
                onSelectPath={setDiffPath}
              />
            </Section>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}

export function RenameInstanceDialog({
  controller: c,
  instance,
  existingNames,
  onClose,
  onApplied,
}: {
  controller: Workbench;
  instance: SwcInstance;
  existingNames: ReadonlySet<string>;
  onClose: () => void;
  onApplied: (newPath: string) => void;
}) {
  const { t } = useLocale();
  const currentShort = shortPathName(instance.path);
  const [name, setName] = useState(currentShort);
  const {
    preview,
    diffOpen,
    diffPath,
    setDiffPath,
    previewing,
    notice,
    setNotice,
    invalidate,
    runPreview,
  } = useAssemblyPreview(c.previewAssemblyChange);
  const [submitting, setSubmitting] = useState(false);

  const trimmed = name.trim();
  const valid =
    VALID_SHORT_NAME_RE.test(trimmed) && trimmed !== currentShort && !existingNames.has(trimmed);

  const request: AssemblyChange = {
    renameInstance: {
      path: instance.path,
      name: trimmed,
    },
  };

  const handleClose = () => {
    invalidate();
    onClose();
  };

  const handlePreview = async () => {
    if (!valid) return;
    await runPreview(request);
  };

  const handleApply = async () => {
    if (!valid) return;
    setSubmitting(true);
    setNotice(null);
    try {
      const outcome = await c.applyAssemblyChange(request, {
        revision: preview?.revision ?? null,
        label: `${currentShort} → ${trimmed}`,
      });
      if (outcome) onApplied(outcome.result.path);
    } catch (error) {
      setNotice({ tone: 'error', text: errorText(error) });
    } finally {
      setSubmitting(false);
    }
  };

  const renameDisabledReason = submitting
    ? t('activity.applyAssemblyChange')
    : previewing
      ? t('editor.sched.assembly.previewing')
      : !valid
        ? t('editor.sched.assembly.shortNameInvalid')
        : undefined;

  return (
    <Dialog
      title={t('editor.sched.assembly.renameInstanceTitle')}
      className={`diag-create-dialog${diffOpen && preview ? ' is-diff-open' : ''}`}
      onClose={handleClose}
      notice={notice}
      busy={submitting ? t('activity.applyAssemblyChange') : null}
      footer={
        <>
          <Button
            variant="secondary"
            icon={<FileDiff size={iconSize.inline} aria-hidden="true" />}
            disabled={!valid || previewing || submitting}
            disabledReason={!valid || previewing || submitting ? renameDisabledReason : undefined}
            onClick={() => void handlePreview()}
            data-testid="rename-instance-preview-btn"
          >
            {t('editor.sched.assembly.previewDiff')}
          </Button>
          <Button
            variant="secondary"
            disabled={submitting}
            disabledReason={submitting ? t('activity.applyAssemblyChange') : undefined}
            onClick={handleClose}
          >
            {t('action.cancel')}
          </Button>
          <Button
            variant="primary"
            disabled={!valid || previewing || submitting}
            disabledReason={!valid || previewing || submitting ? renameDisabledReason : undefined}
            onClick={() => void handleApply()}
            data-testid="rename-instance-apply-btn"
          >
            {t('editor.sched.assembly.confirmRename')}
          </Button>
        </>
      }
    >
      <div className="diag-create-body">
        <Card className="asm-summary-card">
          <span className="diag-field-hint">{t('editor.sched.assembly.currentPathLabel')}</span>
          <span className="mono asm-summary-title">{instance.path}</span>
        </Card>
        <div className="diag-field">
          <label className="diag-field-label" htmlFor="asm-rename-inst-input">
            <span>{t('editor.sched.assembly.newShortNameLabel')}</span>
          </label>
          <input
            id="asm-rename-inst-input"
            type="text"
            className="mono"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              invalidate();
            }}
            data-initial-focus=""
          />
        </div>
        {preview && preview.affected.length > 0 ? (
          <div className="diag-delete-ready">
            <p className="diag-delete-desc">
              {t('editor.sched.assembly.renameRefScope', { count: preview.affected.length })}
            </p>
            <ul className="diag-path-list mono">
              {preview.affected.map((refPath) => (
                <li key={refPath}>{refPath}</li>
              ))}
            </ul>
          </div>
        ) : null}
        {diffOpen && preview && preview.files.length > 0 ? (
          <Section className="diag-diff-section">
            <GitDiffViewer
              files={preview.files}
              selectedPath={diffPath || preview.files[0].path}
              onSelectPath={setDiffPath}
            />
          </Section>
        ) : null}
      </div>
    </Dialog>
  );
}

export type AssemblyRemoveTarget =
  | { kind: 'instance'; instance: SwcInstance }
  | { kind: 'connector'; connector: AssemblyConnectorView };

export function AssemblyRemoveDialog({
  target,
  controller: c,
  model,
  onClose,
  onApplied,
}: {
  target: AssemblyRemoveTarget;
  controller: Workbench;
  model: AssemblyViewModel;
  onClose: () => void;
  onApplied: () => void;
}) {
  const { t } = useLocale();
  const [previewState, setPreviewState] = useState<{
    request: AssemblyChange;
    preview: AssemblyPreview | null;
    error: Notice;
  } | null>(null);
  const [diffOpen, setDiffOpen] = useState(false);
  const [diffPath, setDiffPath] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitNotice, setSubmitNotice] = useState<Notice>(null);

  const request: AssemblyChange = useMemo(
    () =>
      target.kind === 'instance'
        ? { deleteInstance: { path: target.instance.path } }
        : { disconnect: { path: target.connector.connector.path } },
    [target],
  );

  const loadRemovalPreview = useEffectEvent((req: AssemblyChange, isActive: () => boolean) => {
    void c
      .previewAssemblyChange(req)
      .then((next) => {
        if (!isActive()) return;
        setPreviewState({ request: req, preview: next, error: null });
        setDiffPath(next.files[0]?.path ?? '');
      })
      .catch((error) => {
        if (!isActive()) return;
        setPreviewState({
          request: req,
          preview: null,
          error: { tone: 'error', text: errorText(error) },
        });
      });
  });

  useEffect(() => {
    let active = true;
    loadRemovalPreview(request, () => active);
    return () => {
      active = false;
    };
  }, [request]);

  const loading = previewState?.request !== request;
  const preview = previewState?.request === request ? previewState.preview : null;
  const notice = submitNotice ?? (previewState?.request === request ? previewState.error : null);
  const blockers = preview?.blockers ?? [];
  const blocked = blockers.length > 0;

  const handleConfirm = async () => {
    if (blocked || loading) return;
    setSubmitting(true);
    setSubmitNotice(null);
    try {
      const label =
        target.kind === 'instance'
          ? shortPathName(target.instance.path)
          : target.connector.shortName;
      const outcome = await c.applyAssemblyChange(request, {
        revision: preview?.revision ?? null,
        label,
      });
      if (outcome) onApplied();
    } catch (error) {
      setSubmitNotice({ tone: 'error', text: errorText(error) });
    } finally {
      setSubmitting(false);
    }
  };

  const title =
    target.kind === 'instance'
      ? t('editor.sched.assembly.deleteInstanceTitle')
      : t('editor.sched.assembly.disconnectTitle');

  const removeConfirmDisabledReason = submitting
    ? t('activity.deleteAssemblyItem')
    : loading
      ? t('editor.sched.assembly.checkingReferences')
      : blocked
        ? t('editor.sched.assembly.deleteBlockedHeading', { count: blockers.length })
        : undefined;

  return (
    <Dialog
      title={title}
      className={`diag-delete-dialog${diffOpen && preview ? ' is-diff-open' : ''}`}
      onClose={onClose}
      notice={notice}
      busy={submitting ? t('activity.deleteAssemblyItem') : null}
      footer={
        <>
          {preview && !blocked && preview.files.length > 0 ? (
            <Button
              variant="secondary"
              className="diag-delete-diff-toggle"
              icon={<FileDiff size={iconSize.inline} aria-hidden="true" />}
              onClick={() => setDiffOpen((v) => !v)}
            >
              {diffOpen
                ? t('editor.sched.assembly.hideDiff')
                : t('editor.sched.assembly.previewDiff')}
            </Button>
          ) : null}
          <Button
            variant="secondary"
            disabled={submitting}
            disabledReason={submitting ? t('activity.deleteAssemblyItem') : undefined}
            onClick={onClose}
          >
            {t('action.cancel')}
          </Button>
          <Button
            variant="danger"
            disabled={loading || blocked || submitting || !preview}
            disabledReason={
              loading || blocked || submitting || !preview ? removeConfirmDisabledReason : undefined
            }
            onClick={() => void handleConfirm()}
            data-testid="assembly-remove-confirm-btn"
          >
            {target.kind === 'instance'
              ? t('editor.sched.assembly.confirmDeleteInstance')
              : t('editor.sched.assembly.confirmDisconnect')}
          </Button>
        </>
      }
    >
      <div className="diag-delete-body" data-testid="assembly-remove-dialog">
        <Card className="diag-delete-target">
          <Badge tone="neutral">
            {target.kind === 'instance'
              ? t('editor.sched.assembly.instanceTag')
              : target.connector.connector.delegation
                ? t('editor.sched.assembly.delegationTag')
                : t('editor.sched.assembly.assemblyTag')}
          </Badge>
          <span className="mono diag-delete-target-name">
            {target.kind === 'instance' ? target.instance.path : target.connector.connector.path}
          </span>
        </Card>

        <p className="diag-delete-desc">
          {target.kind === 'instance'
            ? t('editor.sched.assembly.deleteInstancePreservesType')
            : t('editor.sched.assembly.disconnectPreservesEndpoints')}
        </p>

        {loading ? (
          <p className="diag-delete-scanning">{t('editor.sched.assembly.checkingReferences')}</p>
        ) : blocked ? (
          <Banner
            tone="error"
            className="diag-delete-blocked"
            data-testid="assembly-remove-blocked"
          >
            <div className="diag-delete-blocked-head">
              <ShieldAlert size={15} aria-hidden="true" />
              <strong>
                {t('editor.sched.assembly.deleteBlockedHeading', { count: blockers.length })}
              </strong>
            </div>
            <ul className="diag-path-list is-blocked mono">
              {blockers.map((refPath) => {
                const objId = model.objectIdByPath.get(refPath);
                return (
                  <li key={refPath} className="asm-blocker-row">
                    <span>{refPath}</span>
                    {objId ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="gw-mini-btn"
                        icon={<MapPin size={11} aria-hidden="true" />}
                        onClick={() => {
                          onClose();
                          void c.selectObject(objId);
                        }}
                      >
                        {t('action.locate')}
                      </Button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </Banner>
        ) : preview ? (
          <div className="diag-delete-ready">
            <p className="diag-delete-desc">
              {t('editor.sched.assembly.exclusiveCleanupScope', { count: preview.removed.length })}
            </p>
            <ul className="diag-path-list mono">
              {preview.removed.map((remPath) => (
                <li key={remPath}>{remPath}</li>
              ))}
            </ul>
            {diffOpen && preview.files.length > 0 ? (
              <Section className="diag-diff-section">
                <GitDiffViewer
                  files={preview.files}
                  selectedPath={diffPath || preview.files[0].path}
                  onSelectPath={setDiffPath}
                />
              </Section>
            ) : null}
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}

export function ConnectionPreviewDialog({
  controller: c,
  request,
  preview,
  from,
  to,
  replaceConnector,
  disambiguationByPath,
  onClose,
  onApplied,
}: {
  controller: Workbench;
  request: AssemblyChange;
  preview: AssemblyPreview;
  from: PortEndpoint;
  to: PortEndpoint;
  replaceConnector: AssemblyConnectorView | null;
  disambiguationByPath?: ReadonlyMap<string, string | null> | null;
  onClose: () => void;
  onApplied: (createdPath: string) => void;
}) {
  const { t, text } = useLocale();
  const [diffPath, setDiffPath] = useState(preview.files[0]?.path ?? '');
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  const fromLabel = formatDisambiguatedEndpoint(from, disambiguationByPath);
  const toLabel = formatDisambiguatedEndpoint(to, disambiguationByPath);
  const hasDisambiguatedEndpoint = Boolean(
    disambiguationByPath?.get(from.context) || disambiguationByPath?.get(to.context),
  );
  const replaceOldLabel = replaceConnector
    ? `${formatDisambiguatedContext(replaceConnector.connector.from.context, replaceConnector.fromContextName, disambiguationByPath)}.${replaceConnector.fromPortName} → ${formatDisambiguatedContext(replaceConnector.connector.to.context, replaceConnector.toContextName, disambiguationByPath)}.${replaceConnector.toPortName}`
    : null;

  const handleConfirm = async () => {
    setSubmitting(true);
    setNotice(null);
    try {
      const outcome = await c.applyAssemblyChange(request, {
        revision: preview.revision,
        label: shortPathName(preview.path),
      });
      if (outcome) onApplied(outcome.result.path);
    } catch (error) {
      setNotice({ tone: 'error', text: errorText(error) });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      title={
        replaceConnector
          ? t('editor.sched.assembly.previewReplaceTitle')
          : t('editor.sched.assembly.previewConnectTitle')
      }
      className="diag-create-dialog is-diff-open"
      onClose={onClose}
      notice={notice}
      busy={submitting ? t('activity.applyAssemblyChange') : null}
      footer={
        <>
          <Button
            variant="secondary"
            disabled={submitting}
            disabledReason={submitting ? t('activity.applyAssemblyChange') : undefined}
            onClick={onClose}
          >
            {t('action.cancel')}
          </Button>
          <Button
            variant="primary"
            disabled={submitting}
            disabledReason={submitting ? t('activity.applyAssemblyChange') : undefined}
            onClick={() => void handleConfirm()}
            data-testid="connection-preview-apply-btn"
          >
            {replaceConnector
              ? t('editor.sched.assembly.confirmReplace')
              : t('editor.sched.assembly.confirmConnect')}
          </Button>
        </>
      }
    >
      <div className="diag-create-body" data-testid="connection-preview-dialog">
        <Card className="asm-summary-card">
          <div className="asm-summary-meta mono" data-testid="connection-preview-endpoints">
            <span>
              {fromLabel} → {toLabel}
            </span>
            <span>{preview.path}</span>
          </div>
          {hasDisambiguatedEndpoint ? (
            <div className="asm-summary-meta mono" data-testid="connection-preview-full-paths">
              <span>
                {from.context} → {to.context}
              </span>
            </div>
          ) : null}
          {replaceConnector && replaceOldLabel ? (
            <div className="cell-hint-warn mono">
              {t('editor.sched.assembly.replaceSummary', {
                old: replaceOldLabel,
                next: `${fromLabel} → ${toLabel}`,
              })}
            </div>
          ) : null}
        </Card>
        {preview.generationDiagnostics.length > 0 ? (
          <Banner tone="warning" className="asm-inline-banner is-warning">
            <AlertTriangle size={14} aria-hidden="true" />
            <span>
              {preview.generationDiagnostics
                .map((d) => `${d.code}: ${text(d.message)}`)
                .join(' · ')}
            </span>
          </Banner>
        ) : null}
        {preview.files.length > 0 ? (
          <Section className="diag-diff-section">
            <GitDiffViewer
              files={preview.files}
              selectedPath={diffPath || preview.files[0].path}
              onSelectPath={setDiffPath}
            />
          </Section>
        ) : null}
      </div>
    </Dialog>
  );
}

export function CompleteInstanceMappingDialog({
  controller: c,
  instance,
  model,
  onClose,
  onApplied,
}: {
  controller: Workbench;
  instance: SwcInstance;
  model: AssemblyViewModel;
  onClose: () => void;
  onApplied: (instancePath: string) => void;
}) {
  const { t, text } = useLocale();
  const [previewSeq, setPreviewSeq] = useState(1);
  const [previewState, setPreviewState] = useState<{
    seq: number;
    preview: AssemblyPreview | null;
    capturedRevision: string;
    error: Notice;
  } | null>(null);
  const [diffPath, setDiffPath] = useState('');
  const [submitNotice, setSubmitNotice] = useState<Notice>(null);
  const [applyMarkedStale, setApplyMarkedStale] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const mountedRef = useRef(true);
  const modelRevisionRef = useRef(model.revision);
  useEffect(() => {
    modelRevisionRef.current = model.revision;
  }, [model.revision]);

  const request: AssemblyChange = useMemo(
    () => ({
      completeInstanceMapping: {
        instancePath: instance.path,
      },
    }),
    [instance.path],
  );

  const loadMappingPreview = useEffectEvent(
    (seq: number, req: AssemblyChange, isActive: () => boolean) => {
      const startRev = modelRevisionRef.current;
      void c
        .previewAssemblyChange(req)
        .then((next) => {
          if (!isActive() || !mountedRef.current) return;
          setPreviewState({ seq, preview: next, capturedRevision: startRev, error: null });
          setDiffPath(next.files[0]?.path ?? '');
        })
        .catch((error) => {
          if (!isActive() || !mountedRef.current) return;
          setPreviewState({
            seq,
            preview: null,
            capturedRevision: startRev,
            error: { tone: 'error', text: errorText(error) },
          });
        });
    },
  );

  useEffect(() => {
    mountedRef.current = true;
    let active = true;
    loadMappingPreview(previewSeq, request, () => active);
    return () => {
      active = false;
      mountedRef.current = false;
    };
  }, [previewSeq, request]);

  const loading = previewState?.seq !== previewSeq;
  const preview = previewState?.seq === previewSeq ? previewState.preview : null;
  const previewError = previewState?.seq === previewSeq ? previewState.error : null;
  const notice = submitNotice ?? previewError;
  const workspaceChanged = Boolean(
    previewState &&
    previewState.seq === previewSeq &&
    previewState.preview &&
    previewState.capturedRevision &&
    model.revision &&
    model.revision !== previewState.capturedRevision,
  );
  const isStale = applyMarkedStale || workspaceChanged;
  const hasDraftChanges = c.changes.length > 0 || c.integrationUnapplied;
  const blockers = preview?.blockers ?? [];
  const hasFiles = Boolean(preview && preview.files.length > 0);
  const isAlreadyComplete = Boolean(preview && blockers.length === 0 && preview.files.length === 0);
  const newlyOwnedEvents = useMemo(
    () =>
      preview
        ? preview.after.filter((ev) => ev.instance === instance.path && ev.owner !== null)
        : [],
    [preview, instance.path],
  );

  const triggerRepreview = () => {
    setSubmitNotice(null);
    setApplyMarkedStale(false);
    setPreviewSeq((n) => n + 1);
  };

  const applyDisabledReason = submitting
    ? t('activity.applyAssemblyChange')
    : loading
      ? t('editor.sched.assembly.previewing')
      : hasDraftChanges
        ? t('editor.sched.events.writeBlockedDrafts')
        : isStale
          ? t('editor.sched.assembly.completeMappingStaleTitle')
          : !preview
            ? t('editor.sched.assembly.previewing')
            : blockers.length > 0
              ? t('editor.sched.assembly.completeMappingBlockedTitle', { count: blockers.length })
              : isAlreadyComplete
                ? t('editor.sched.assembly.completeMappingNoopReason')
                : undefined;

  const canApply = Boolean(preview && hasFiles && !applyDisabledReason);

  const handleConfirm = async () => {
    if (!canApply || !preview) return;
    setSubmitting(true);
    setSubmitNotice(null);
    try {
      const outcome = await c.applyAssemblyChange(request, {
        revision: preview.revision,
        label: shortPathName(instance.path),
      });
      if (outcome && mountedRef.current) onApplied(outcome.result.path);
    } catch (error) {
      if (!mountedRef.current) return;
      if (isRxChainStaleError(error)) {
        setApplyMarkedStale(true);
        setSubmitNotice({ tone: 'warning', text: errorText(error) });
      } else {
        setSubmitNotice({ tone: 'error', text: errorText(error) });
      }
    } finally {
      if (mountedRef.current) setSubmitting(false);
    }
  };

  return (
    <Dialog
      title={t('editor.sched.assembly.completeMappingTitle')}
      className={`diag-create-dialog${hasFiles ? ' is-diff-open' : ''}`}
      onClose={onClose}
      notice={isStale ? null : notice}
      busy={submitting ? t('activity.applyAssemblyChange') : null}
      footer={
        <>
          <Button
            variant="secondary"
            disabled={submitting}
            disabledReason={submitting ? t('activity.applyAssemblyChange') : undefined}
            onClick={onClose}
          >
            {t('action.cancel')}
          </Button>
          {isStale || (!loading && !preview) ? (
            <Button
              variant="secondary"
              icon={<RefreshCw size={iconSize.inline} aria-hidden="true" />}
              disabled={loading || submitting || hasDraftChanges}
              disabledReason={
                hasDraftChanges ? t('editor.sched.events.writeBlockedDrafts') : undefined
              }
              data-testid="complete-mapping-repreview-btn"
              onClick={triggerRepreview}
            >
              {t('editor.comm.rxChain.repreviewAction')}
            </Button>
          ) : null}
          <Button
            variant="primary"
            disabled={!canApply}
            disabledReason={!canApply ? applyDisabledReason : undefined}
            onClick={() => void handleConfirm()}
            data-testid="complete-mapping-apply-btn"
          >
            {t('editor.sched.assembly.confirmCompleteMapping')}
          </Button>
        </>
      }
    >
      <div className="diag-create-body" data-testid="complete-mapping-dialog">
        <Card className="asm-summary-card">
          <span className="diag-field-hint">{t('editor.sched.assembly.currentPathLabel')}</span>
          <span className="mono asm-summary-title">{instance.path}</span>
        </Card>

        {isStale ? (
          <Banner
            tone="warning"
            className="asm-inline-banner is-warning"
            data-testid="complete-mapping-stale-banner"
          >
            <AlertTriangle size={14} aria-hidden="true" />
            <span>
              {notice ? text(notice.text) : t('editor.sched.assembly.completeMappingStaleTitle')}
            </span>
          </Banner>
        ) : null}

        {loading ? (
          <p className="diag-delete-scanning">{t('editor.sched.assembly.previewing')}</p>
        ) : preview ? (
          <>
            {blockers.length > 0 ? (
              <Banner
                tone="error"
                className="diag-delete-blocked"
                data-testid="complete-mapping-blockers"
              >
                <div className="diag-delete-blocked-head">
                  <ShieldAlert size={15} aria-hidden="true" />
                  <strong>
                    {t('editor.sched.assembly.completeMappingBlockedTitle', {
                      count: blockers.length,
                    })}
                  </strong>
                </div>
                <ul className="diag-path-list is-blocked mono">
                  {blockers.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </Banner>
            ) : isAlreadyComplete ? (
              <Banner
                tone="info"
                className="asm-inline-banner is-info"
                data-testid="complete-mapping-noop"
              >
                <CircleCheck size={14} aria-hidden="true" />
                <span>{t('editor.sched.assembly.completeMappingAlreadyComplete')}</span>
              </Banner>
            ) : (
              <>
                {preview.affected.length > 0 ? (
                  <div className="diag-delete-ready">
                    <p className="diag-delete-desc">
                      {t('editor.sched.assembly.completeMappingAffectedScope', {
                        count: preview.affected.length,
                      })}
                    </p>
                    <ul className="diag-path-list mono">
                      {preview.affected.map((itemPath) => (
                        <li key={itemPath}>{itemPath}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                {newlyOwnedEvents.length > 0 ? (
                  <Banner tone="info" className="asm-inline-banner is-info">
                    <CircleCheck size={14} aria-hidden="true" />
                    <span>
                      {t('editor.sched.assembly.completeMappingEventsReady', {
                        count: newlyOwnedEvents.length,
                      })}
                    </span>
                  </Banner>
                ) : null}

                {preview.generationDiagnostics.length > 0 ? (
                  <Banner tone="warning" className="asm-inline-banner is-warning">
                    <AlertTriangle size={14} aria-hidden="true" />
                    <span>
                      {preview.generationDiagnostics
                        .map((d) => `${d.code}: ${text(d.message)}`)
                        .join(' · ')}
                    </span>
                  </Banner>
                ) : null}

                <Section className="diag-diff-section">
                  <div className="diag-diff-head">
                    <strong>{t('editor.sched.assembly.diffTitle')}</strong>
                    <span className="mono">{preview.path}</span>
                  </div>
                  <GitDiffViewer
                    files={preview.files}
                    selectedPath={diffPath || preview.files[0].path}
                    onSelectPath={setDiffPath}
                  />
                </Section>
              </>
            )}
          </>
        ) : null}
      </div>
    </Dialog>
  );
}
