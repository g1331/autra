import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { AlertTriangle, FileDiff, MapPin, ShieldAlert } from 'lucide-react';
import { useLocale } from '../../i18n';
import type { Workbench } from '../../app/useWorkbench';
import type { AssemblyChange, AssemblyPreview, PortEndpoint, SwcInstance } from '../../ipc/types';
import { Disclosure } from '../../shared/ui/Collapsible';
import { Dialog } from '../../shared/ui/Dialog';
import { SelectField } from '../../shared/ui/SelectField';
import { errorText, type Notice } from '../../shared/ui/forms';
import { iconSize } from '../../shared/ui/icons';
import { GitDiffViewer } from '../delivery/GitDiffViewer';
import {
  shortPathName,
  suggestUniqueShortName,
  type AssemblyConnectorView,
  type AssemblyViewModel,
} from './model/assembly';

const VALID_SHORT_NAME_RE = /^[A-Za-z][A-Za-z0-9_]*$/;

export function AddInstanceDialog({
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
  const composition = model.selectedComposition ?? model.compositions[0] ?? '';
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
  const [preview, setPreview] = useState<AssemblyPreview | null>(null);
  const [diffOpen, setDiffOpen] = useState(false);
  const [diffPath, setDiffPath] = useState('');
  const [previewing, setPreviewing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const seqRef = useRef(0);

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

  const invalidate = () => {
    seqRef.current += 1;
    if (preview) {
      setPreview(null);
      setDiffOpen(false);
      setDiffPath('');
    }
    if (notice?.tone === 'error') setNotice(null);
  };

  const buildRequest = (): AssemblyChange | null => {
    if (!composition || !typePath || !nameValid || multiBlocked) return null;
    return {
      addInstance: {
        composition,
        name: trimmedName,
        typePath,
      },
    };
  };

  const canSubmit = Boolean(buildRequest()) && !hasDraftChanges && !model.readOnlyReason;

  const handlePreview = async () => {
    const req = buildRequest();
    if (!req) return;
    const seq = ++seqRef.current;
    setPreviewing(true);
    setNotice(null);
    try {
      const next = await c.previewAssemblyChange(req);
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
      onClose={onClose}
      notice={notice}
      busy={submitting ? t('activity.applyAssemblyChange') : null}
      footer={
        <>
          <button
            type="button"
            disabled={!canSubmit || previewing || submitting}
            onClick={() => void handlePreview()}
            data-testid="add-instance-preview-btn"
          >
            <FileDiff size={iconSize.inline} aria-hidden="true" />
            <span>{t('editor.sched.assembly.previewDiff')}</span>
          </button>
          <button type="button" disabled={submitting} onClick={onClose}>
            {t('action.cancel')}
          </button>
          <button
            type="button"
            className="primary-button"
            disabled={!canSubmit || previewing || submitting}
            onClick={() => void handleApply()}
            data-testid="add-instance-apply-btn"
          >
            {t('editor.sched.assembly.confirmAddInstance')}
          </button>
        </>
      }
    >
      <div className="diag-create-body" data-testid="add-instance-dialog">
        <p className="diag-inline-note">{t('editor.sched.assembly.addInstanceSharedHint')}</p>
        <div className="diag-form-stack">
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
            <div className="asm-inline-banner is-error" data-testid="add-instance-multi-blocked">
              <ShieldAlert size={14} aria-hidden="true" />
              <span>
                {t('editor.sched.assembly.multipleNotSupported', {
                  type: shortPathName(typePath),
                })}
              </span>
            </div>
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
            <div className="asm-summary-card">
              <span className="diag-field-hint">
                {t('editor.sched.assembly.generatedPathLabel')}
              </span>
              <span className="mono asm-summary-title">{generatedPath}</span>
            </div>
          ) : null}

          {preview && preview.generationDiagnostics.length > 0 ? (
            <div className="asm-inline-banner is-warning">
              <AlertTriangle size={14} aria-hidden="true" />
              <span>
                {preview.generationDiagnostics
                  .map((d) => `${d.code}: ${text(d.message)}`)
                  .join(' · ')}
              </span>
            </div>
          ) : null}

          {diffOpen && preview && preview.files.length > 0 ? (
            <div className="diag-diff-section">
              <div className="diag-diff-head">
                <strong>{t('editor.sched.assembly.diffTitle')}</strong>
                <span className="mono">{preview.path}</span>
              </div>
              <GitDiffViewer
                files={preview.files}
                selectedPath={diffPath || preview.files[0].path}
                onSelectPath={setDiffPath}
              />
            </div>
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
  const [preview, setPreview] = useState<AssemblyPreview | null>(null);
  const [diffOpen, setDiffOpen] = useState(false);
  const [diffPath, setDiffPath] = useState('');
  const [previewing, setPreviewing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const seqRef = useRef(0);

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

  const invalidate = () => {
    seqRef.current += 1;
    if (preview) {
      setPreview(null);
      setDiffOpen(false);
      setDiffPath('');
    }
    if (notice?.tone === 'error') setNotice(null);
  };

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

  const handlePreview = async () => {
    const req = buildRequest();
    if (!req) return;
    const seq = ++seqRef.current;
    setPreviewing(true);
    setNotice(null);
    try {
      const next = await c.previewAssemblyChange(req);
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
      onClose={onClose}
      notice={notice}
      busy={submitting ? t('activity.applyAssemblyChange') : null}
      footer={
        <>
          <button
            type="button"
            disabled={!canSubmit || previewing || submitting}
            onClick={() => void handlePreview()}
            data-testid="add-port-preview-btn"
          >
            <FileDiff size={iconSize.inline} aria-hidden="true" />
            <span>{t('editor.sched.assembly.previewDiff')}</span>
          </button>
          <button type="button" disabled={submitting} onClick={onClose}>
            {t('action.cancel')}
          </button>
          <button
            type="button"
            className="primary-button"
            disabled={!canSubmit || previewing || submitting}
            onClick={() => void handleApply()}
            data-testid="add-port-apply-btn"
          >
            {t('editor.sched.assembly.confirmAddPort')}
          </button>
        </>
      }
    >
      <div className="diag-create-body" data-testid="add-port-dialog">
        {model.interfaces.length === 0 ? (
          <div className="asm-inline-banner is-warning">
            <AlertTriangle size={14} aria-hidden="true" />
            <span>{t('editor.sched.assembly.noInterfacesHint')}</span>
            <button
              type="button"
              className="ghost-button gw-mini-btn"
              onClick={() => {
                onClose();
                c.openDocument({ kind: 'configuration' });
              }}
            >
              {t('editor.sched.assembly.locateTypeDefs')}
            </button>
          </div>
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
            <div className="asm-shared-impact-box" data-testid="add-port-shared-impact">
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
            </div>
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
                <button
                  type="button"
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
                </button>
                <button
                  type="button"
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
                </button>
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
            <div className="asm-interface-members" data-testid="add-port-interface-members">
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
                        <span className={`gw-pill ${member.queued ? 'blue' : 'neutral'}`}>
                          {member.queued
                            ? t('editor.sched.assembly.queuedBadge')
                            : t('editor.sched.assembly.nonQueuedBadge')}
                        </span>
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
            </div>
          ) : null}

          {preview && preview.generationDiagnostics.length > 0 ? (
            <div className="asm-inline-banner is-warning">
              <AlertTriangle size={14} aria-hidden="true" />
              <span>
                {preview.generationDiagnostics
                  .map((d) => `${d.code}: ${text(d.message)}`)
                  .join(' · ')}
              </span>
            </div>
          ) : null}

          {diffOpen && preview && preview.files.length > 0 ? (
            <div className="diag-diff-section">
              <div className="diag-diff-head">
                <strong>{t('editor.sched.assembly.diffTitle')}</strong>
                <span className="mono">{preview.path}</span>
              </div>
              <GitDiffViewer
                files={preview.files}
                selectedPath={diffPath || preview.files[0].path}
                onSelectPath={setDiffPath}
              />
            </div>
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
  const [preview, setPreview] = useState<AssemblyPreview | null>(null);
  const [diffOpen, setDiffOpen] = useState(false);
  const [diffPath, setDiffPath] = useState('');
  const [previewing, setPreviewing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const seqRef = useRef(0);

  const trimmed = name.trim();
  const valid =
    VALID_SHORT_NAME_RE.test(trimmed) && trimmed !== currentShort && !existingNames.has(trimmed);

  const request: AssemblyChange = {
    renameInstance: {
      path: instance.path,
      name: trimmed,
    },
  };

  const handlePreview = async () => {
    if (!valid) return;
    const seq = ++seqRef.current;
    setPreviewing(true);
    setNotice(null);
    try {
      const next = await c.previewAssemblyChange(request);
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

  return (
    <Dialog
      title={t('editor.sched.assembly.renameInstanceTitle')}
      className={`diag-create-dialog${diffOpen && preview ? ' is-diff-open' : ''}`}
      onClose={onClose}
      notice={notice}
      busy={submitting ? t('activity.applyAssemblyChange') : null}
      footer={
        <>
          <button
            type="button"
            disabled={!valid || previewing || submitting}
            onClick={() => void handlePreview()}
          >
            <FileDiff size={iconSize.inline} aria-hidden="true" />
            <span>{t('editor.sched.assembly.previewDiff')}</span>
          </button>
          <button type="button" disabled={submitting} onClick={onClose}>
            {t('action.cancel')}
          </button>
          <button
            type="button"
            className="primary-button"
            disabled={!valid || previewing || submitting}
            onClick={() => void handleApply()}
            data-testid="rename-instance-apply-btn"
          >
            {t('editor.sched.assembly.confirmRename')}
          </button>
        </>
      }
    >
      <div className="diag-create-body">
        <div className="asm-summary-card">
          <span className="diag-field-hint">{t('editor.sched.assembly.currentPathLabel')}</span>
          <span className="mono asm-summary-title">{instance.path}</span>
        </div>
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
              seqRef.current += 1;
              setName(e.target.value);
              setPreview(null);
              setDiffOpen(false);
              setNotice(null);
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
          <div className="diag-diff-section">
            <GitDiffViewer
              files={preview.files}
              selectedPath={diffPath || preview.files[0].path}
              onSelectPath={setDiffPath}
            />
          </div>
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
            <button
              type="button"
              className="diag-delete-diff-toggle"
              onClick={() => setDiffOpen((v) => !v)}
            >
              <FileDiff size={iconSize.inline} aria-hidden="true" />
              <span>
                {diffOpen
                  ? t('editor.sched.assembly.hideDiff')
                  : t('editor.sched.assembly.previewDiff')}
              </span>
            </button>
          ) : null}
          <button type="button" disabled={submitting} onClick={onClose}>
            {t('action.cancel')}
          </button>
          <button
            type="button"
            className="danger-button"
            disabled={loading || blocked || submitting || !preview}
            onClick={() => void handleConfirm()}
            data-testid="assembly-remove-confirm-btn"
          >
            {target.kind === 'instance'
              ? t('editor.sched.assembly.confirmDeleteInstance')
              : t('editor.sched.assembly.confirmDisconnect')}
          </button>
        </>
      }
    >
      <div className="diag-delete-body" data-testid="assembly-remove-dialog">
        <div className="diag-delete-target">
          <span className="role-tag role-purple">
            {target.kind === 'instance'
              ? t('editor.sched.assembly.instanceTag')
              : target.connector.connector.delegation
                ? t('editor.sched.assembly.delegationTag')
                : t('editor.sched.assembly.assemblyTag')}
          </span>
          <span className="mono diag-delete-target-name">
            {target.kind === 'instance' ? target.instance.path : target.connector.connector.path}
          </span>
        </div>

        <p className="diag-delete-desc">
          {target.kind === 'instance'
            ? t('editor.sched.assembly.deleteInstancePreservesType')
            : t('editor.sched.assembly.disconnectPreservesEndpoints')}
        </p>

        {loading ? (
          <p className="diag-delete-scanning">{t('editor.sched.assembly.checkingReferences')}</p>
        ) : blocked ? (
          <div className="diag-delete-blocked" data-testid="assembly-remove-blocked">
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
                      <button
                        type="button"
                        className="ghost-button gw-mini-btn"
                        onClick={() => {
                          onClose();
                          void c.selectObject(objId);
                        }}
                      >
                        <MapPin size={11} aria-hidden="true" />
                        <span>{t('action.locate')}</span>
                      </button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </div>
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
              <div className="diag-diff-section">
                <GitDiffViewer
                  files={preview.files}
                  selectedPath={diffPath || preview.files[0].path}
                  onSelectPath={setDiffPath}
                />
              </div>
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
  onClose,
  onApplied,
}: {
  controller: Workbench;
  request: AssemblyChange;
  preview: AssemblyPreview;
  from: PortEndpoint;
  to: PortEndpoint;
  replaceConnector: AssemblyConnectorView | null;
  onClose: () => void;
  onApplied: (createdPath: string) => void;
}) {
  const { t, text } = useLocale();
  const [diffPath, setDiffPath] = useState(preview.files[0]?.path ?? '');
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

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
          <button type="button" disabled={submitting} onClick={onClose}>
            {t('action.cancel')}
          </button>
          <button
            type="button"
            className="primary-button"
            disabled={submitting}
            onClick={() => void handleConfirm()}
            data-testid="connection-preview-apply-btn"
          >
            {replaceConnector
              ? t('editor.sched.assembly.confirmReplace')
              : t('editor.sched.assembly.confirmConnect')}
          </button>
        </>
      }
    >
      <div className="diag-create-body" data-testid="connection-preview-dialog">
        <div className="asm-summary-card">
          <div className="asm-summary-meta mono">
            <span>
              {shortPathName(from.context)}.{shortPathName(from.port)} → {shortPathName(to.context)}
              .{shortPathName(to.port)}
            </span>
            <span>{preview.path}</span>
          </div>
          {replaceConnector ? (
            <div className="cell-hint-warn mono">
              {t('editor.sched.assembly.replaceSummary', {
                old: `${replaceConnector.fromContextName}.${replaceConnector.fromPortName} → ${replaceConnector.toContextName}.${replaceConnector.toPortName}`,
                next: `${shortPathName(from.context)}.${shortPathName(from.port)} → ${shortPathName(to.context)}.${shortPathName(to.port)}`,
              })}
            </div>
          ) : null}
        </div>
        {preview.generationDiagnostics.length > 0 ? (
          <div className="asm-inline-banner is-warning">
            <AlertTriangle size={14} aria-hidden="true" />
            <span>
              {preview.generationDiagnostics
                .map((d) => `${d.code}: ${text(d.message)}`)
                .join(' · ')}
            </span>
          </div>
        ) : null}
        {preview.files.length > 0 ? (
          <div className="diag-diff-section">
            <GitDiffViewer
              files={preview.files}
              selectedPath={diffPath || preview.files[0].path}
              onSelectPath={setDiffPath}
            />
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}
