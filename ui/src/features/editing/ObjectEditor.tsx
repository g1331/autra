import { editorChangeKeys, editorSeverityKeys, editorValueKindKeys } from '../../i18n/editors';
import { useLocale } from '../../i18n';
import { displayPath } from '../../pathDisplay';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { Lock, Search } from 'lucide-react';
import type { Workbench } from '../../app/useWorkbench';
import type { ConfigurationChange, FieldDescriptor } from '../../ipc/types';
import { Badge, Banner, Button, FilterBar, Section } from '../../shared/ui';
import { fieldName } from './batchEditing';
import {
  describeValueProvenance,
  formatSourceRoleHint,
  isLockReasonRedundantWithScope,
  LOCK_REASON_META,
  resolveFieldEditLock,
  resolveObjectEditLock,
  stagedField,
} from './fieldMetadata';
import { classifyReferenceState, resolveFieldReferenceCandidates } from './referenceLookup';
import { ReferenceTargetPeek } from './SmartReferenceCombobox';
import { multiplicity } from '../project/projectGroups';
import { StructureEditor } from './StructureEditor';
import {
  CopyInline,
  Disclosure,
  EmptyState,
  KeyValueList,
  KeyValueRow,
} from '../../shared/ui/Primitives';
import { labelFromPath } from '../../shared/ui/forms';
import { iconSize } from '../../shared/ui/icons';
import { CommandActions, CommandButton, CommandReasons } from '../../app/CommandActions';
import { commandById } from '../../app/commands';
import { objectRoleClass } from '../project/objectRole';
import { projectNeedsSave } from '../project/state';
import { fieldReferenceCandidates, indexProjection } from '../views/model';

type ObjectEditorView = Workbench;

const OBJECT_ROW_HEIGHT = 36;
const OBJECT_OVERSCAN = 10;
const OBJECT_VIRTUALIZE_THRESHOLD = 80;

export function ObjectEditor({ controller: c }: { controller: ObjectEditorView }) {
  const { t, text } = useLocale();
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState({ top: 0, height: 640 });
  useLayoutEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const sync = () => setViewport({ top: el.scrollTop, height: el.clientHeight || 640 });
    sync();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(sync);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const searchIndex = useMemo(() => {
    const objects = c.projection?.objects ?? [];
    const fieldsByObject = new Map<string, string[]>();
    for (const field of c.projection?.fields ?? []) {
      let list = fieldsByObject.get(field.objectId);
      if (!list) fieldsByObject.set(field.objectId, (list = []));
      list.push(
        field.current.state === 'explicit'
          ? field.current.value.lexeme
          : (field.defaultValue?.lexeme ?? ''),
        field.definitionId,
      );
    }
    return objects.map((object) => ({
      object,
      haystack: [
        object.shortName,
        object.path,
        object.definitionId,
        ...(fieldsByObject.get(object.objectId) ?? []),
      ]
        .join(' ')
        .toLocaleLowerCase(),
    }));
  }, [c.projection]);

  const rows = useMemo(() => {
    const query = c.objectFilter.toLocaleLowerCase();
    if (!query) return searchIndex.map((entry) => entry.object);
    return searchIndex
      .filter((entry) => entry.haystack.includes(query))
      .map((entry) => entry.object);
  }, [searchIndex, c.objectFilter]);

  const rowIds = useMemo(() => new Set(rows.map((object) => object.objectId)), [rows]);
  const selectionSet = useMemo(() => new Set(c.objectSelection), [c.objectSelection]);
  const virtualized = rows.length > OBJECT_VIRTUALIZE_THRESHOLD;
  const maxScrollTop = Math.max(0, rows.length * OBJECT_ROW_HEIGHT - viewport.height);
  const scrollTop = Math.min(viewport.top, maxScrollTop);
  const start = virtualized
    ? Math.max(0, Math.floor(scrollTop / OBJECT_ROW_HEIGHT) - OBJECT_OVERSCAN)
    : 0;
  const end = virtualized
    ? Math.min(
        rows.length,
        Math.ceil((scrollTop + viewport.height) / OBJECT_ROW_HEIGHT) + OBJECT_OVERSCAN,
      )
    : rows.length;
  const visibleRows = virtualized ? rows.slice(start, end) : rows;
  const topSpacerHeight = virtualized ? start * OBJECT_ROW_HEIGHT : 0;
  const bottomSpacerHeight = virtualized ? (rows.length - end) * OBJECT_ROW_HEIGHT : 0;

  // A checkbox shows batch selection only; the current object alone is not a batch (D8).
  const batch = c.objectSelection.length > 1;
  return (
    <>
      <FilterBar className="object-filter-bar">
        <label className="search-field">
          <Search size={iconSize.inline} aria-hidden="true" />
          <input
            aria-label={t('editor.objects.searchLabel')}
            value={c.objectFilter}
            onChange={(event) => c.setObjectFilter(event.target.value)}
            placeholder={t('editor.objects.searchPlaceholder')}
          />
        </label>
        <p className="field-help object-selected-count" data-copy-role="data">
          {t('editor.objects.selectedCount', { count: c.objectSelection.length })}
        </p>
      </FilterBar>
      {c.activeObjectId && !rowIds.has(c.activeObjectId) ? (
        <Banner tone="info" className="filter-retained">
          <span>{t('editor.objects.filterRetained')}</span>
          <Button variant="secondary" size="sm" onClick={() => c.setObjectFilter('')}>
            {t('editor.objects.clearFilter')}
          </Button>
        </Banner>
      ) : null}
      <div
        ref={scrollerRef}
        className={virtualized ? 'table-wrap object-table-virtual' : 'table-wrap'}
        onScroll={
          virtualized
            ? (event) =>
                setViewport({
                  top: event.currentTarget.scrollTop,
                  height: event.currentTarget.clientHeight || 640,
                })
            : undefined
        }
      >
        {/* Fixed columns keep rows to one line; full paths and reasons stay in titles and the inspector. */}
        <table className="object-table">
          <caption>{t('editor.objects.caption')}</caption>
          <colgroup>
            <col className="col-select" />
            <col className="col-name" />
            <col className="col-type" />
            <col />
            <col className="col-access" />
          </colgroup>
          <thead>
            <tr>
              <th scope="col">{t('editor.common.select')}</th>
              <th scope="col">{t('editor.common.name')}</th>
              <th scope="col">{t('editor.common.type')}</th>
              <th scope="col">{t('editor.objects.definition')}</th>
              <th scope="col">{t('editor.common.access')}</th>
            </tr>
          </thead>
          <tbody>
            {topSpacerHeight > 0 ? (
              <tr aria-hidden="true" className="editor-virtual-spacer-row">
                <td
                  colSpan={5}
                  style={{ '--editor-spacer-height': `${topSpacerHeight}px` } as CSSProperties}
                />
              </tr>
            ) : null}
            {visibleRows.map((object) => {
              // Non-ECUC elements report their kind as the definition; the type column shows it.
              const definition =
                object.definitionId && object.definitionId !== object.kind
                  ? object.definitionId
                  : null;
              const access = object.writable
                ? t('editor.common.configurable')
                : t('editor.common.readonly');
              const accessDetail = object.lock
                ? t(LOCK_REASON_META[object.lock.reason].labelKey)
                : object.reason
                  ? text(object.reason)
                  : null;
              return (
                <tr
                  key={object.objectId}
                  data-object-row={object.objectId}
                  aria-current={object.objectId === c.activeObjectId ? 'true' : undefined}
                >
                  <td>
                    <input
                      type="checkbox"
                      aria-label={t('editor.objects.batchSelect', { path: object.path })}
                      checked={batch && selectionSet.has(object.objectId)}
                      onChange={() => void c.selectObject(object.objectId, true)}
                    />
                  </td>
                  <td title={object.path}>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="table-link"
                      onClick={() =>
                        void c.selectObject(object.objectId, false, {
                          preserveConfigurationView: true,
                        })
                      }
                    >
                      {object.shortName}
                    </Button>
                  </td>
                  <td title={object.kind}>{object.kind}</td>
                  <td
                    className="mono"
                    title={`${definition ?? t('editor.objects.noDefinition')}\n${object.path}`}
                  >
                    {definition ?? '—'}
                  </td>
                  <td title={accessDetail ? `${access} · ${accessDetail}` : access}>{access}</td>
                </tr>
              );
            })}
            {bottomSpacerHeight > 0 ? (
              <tr aria-hidden="true" className="editor-virtual-spacer-row">
                <td
                  colSpan={5}
                  style={{ '--editor-spacer-height': `${bottomSpacerHeight}px` } as CSSProperties}
                />
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </>
  );
}

function summarizePendingChange(change: ConfigurationChange, c: ObjectEditorView): string {
  const lookup = indexProjection(c.projection);
  if (change.op === 'set-value') {
    const fieldId = change.field.kind === 'existing' ? change.field.fieldId : null;
    const field = fieldId ? lookup.byFieldId.get(fieldId) : undefined;
    const target = field ? fieldName(field) : change.changeId;
    const next = change.value.state === 'explicit' ? change.value.value.lexeme : '—';
    return `${target} → ${next}`;
  }
  if (change.op === 'set-reference') {
    const fieldId = change.field.kind === 'existing' ? change.field.fieldId : null;
    const field = fieldId ? lookup.byFieldId.get(fieldId) : undefined;
    const target = field ? fieldName(field) : change.changeId;
    const next = change.value.state === 'explicit' ? change.value.rawPath : '—';
    return `${target} → ${next}`;
  }
  if (change.op === 'rename-instance') {
    return `${change.expectedShortName} → ${change.shortName}`;
  }
  if (change.op === 'remove-instance') {
    return change.expectedShortName;
  }
  return change.shortName || change.definitionId.split('/').at(-1) || change.changeId;
}

/** Pending drafts of the configuration document, shown only when edits exist. */
export function BatchBar({ controller: c }: { controller: ObjectEditorView }) {
  const { t } = useLocale();
  if (!c.changes.length) return null;
  return (
    <>
      <div className="batch-bar">
        <span>{t('editor.objects.pendingCount', { count: c.changes.length })}</span>
        <CommandActions
          className="batch-actions"
          actions={[
            { command: commandById(c, 'preview-changes') },
            { command: commandById(c, 'discard-changes') },
          ]}
        />
      </div>
      <Disclosure label={t('editor.objects.inspectPending')} meta={String(c.changes.length)}>
        <div className="pending-change-list">
          {c.changes.map((change) => (
            <div className="pending-change" key={change.changeId}>
              <div className="pending-change-copy">
                <span className="pending-change-op">{t(editorChangeKeys[change.op])}</span>
                <span className="mono path-text">{summarizePendingChange(change, c)}</span>
              </div>
              <Button variant="ghost" size="sm" onClick={() => c.discardChanges(change.changeId)}>
                {t('editor.objects.removeOperation')}
              </Button>
            </div>
          ))}
        </div>
      </Disclosure>
    </>
  );
}

export function ObjectInspector({
  controller: c,
  inspectorReady = true,
}: {
  controller: ObjectEditorView;
  inspectorReady?: boolean;
}) {
  const { t, text } = useLocale();
  const reasonsId = useId();
  const inspectorRootRef = useRef<HTMLDivElement>(null);
  const previewChanges = commandById(c, 'preview-changes');
  const lookup = indexProjection(c.projection);
  const object = c.activeObjectId ? lookup.objectById.get(c.activeObjectId) : undefined;
  // The focused grid row, while it belongs to the shown object or batch selection.
  const rawField = c.activeFieldId ? lookup.byFieldId.get(c.activeFieldId) : undefined;
  const field =
    rawField &&
    (c.objectSelection.length > 1
      ? c.objectSelection.includes(rawField.objectId)
      : rawField.objectId === c.activeObjectId)
      ? rawField
      : undefined;
  const references = c.activeObjectId
    ? (lookup.referencesByNodeId.get(c.activeObjectId) ?? [])
    : [];
  const rename = c.changes.find(
    (change) =>
      change.op === 'rename-instance' &&
      change.object.kind === 'existing' &&
      change.object.objectId === object?.objectId,
  );
  const source = object
    ? c.projection?.sources?.find((entry) => entry.sourceId === object.sourceId)
    : undefined;
  const sourcePath = displayPath(source?.path ?? '');
  const sourceRoleLabel = formatSourceRoleHint(source?.roleHint, t);
  const objectLock = resolveObjectEditLock(object, source);
  const showStructuredObjectLock = Boolean(
    objectLock && (object?.lock || (!object?.reason && source?.readonly)),
  );
  const compactObjectPath =
    object && object.path.length > 16
      ? `…/${object.path.split('/').filter(Boolean).slice(-2).join('/')}`
      : (object?.path ?? '');
  const hasPendingCreations = c.changes.some((change) => change.op === 'create-instance');
  const activeTab = c.inspectorTab === 'properties' ? 'help' : c.inspectorTab;
  const [actionsOpen, setActionsOpen] = useState(() => hasPendingCreations || Boolean(rename));
  const [handledFocusSeq, setHandledFocusSeq] = useState(0);
  const focusReq = c.inspectorFocusRequest ?? null;
  const objectWritable = Boolean(object?.writable);
  const focusMatchesObject = Boolean(focusReq && object && focusReq.objectId === object.objectId);
  if (focusReq && focusMatchesObject && objectWritable && focusReq.seq !== handledFocusSeq) {
    setHandledFocusSeq(focusReq.seq);
    if (!actionsOpen) {
      setActionsOpen(true);
    }
  }
  const hasRequestedCreation =
    focusReq?.kind === 'creation'
      ? c.changes.some(
          (change) => change.op === 'create-instance' && change.changeId === focusReq.changeId,
        )
      : false;
  const prepareBlocked = Boolean(c.actionReason('prepare-change'));
  const hasActionsDisclosure = Boolean(objectWritable && !prepareBlocked);

  useEffect(() => {
    if (!focusReq) return;
    if (!focusMatchesObject || !objectWritable) {
      c.consumeInspectorFocus?.(focusReq.seq);
      return;
    }
    if (focusReq.kind === 'creation' && !hasRequestedCreation) {
      c.consumeInspectorFocus?.(focusReq.seq);
      return;
    }
    if (!inspectorReady || activeTab !== 'help') return;
    if (hasActionsDisclosure && !actionsOpen) return;

    const root = inspectorRootRef.current;
    if (!root) return;

    const findTarget = (): HTMLInputElement | null =>
      focusReq.kind === 'creation'
        ? (Array.from(root.querySelectorAll<HTMLInputElement>('[data-creation-id]')).find(
            (el) => el.dataset.creationId === focusReq.changeId,
          ) ?? null)
        : root.querySelector<HTMLInputElement>('[data-rename-input]');

    const tryFocus = (): boolean => {
      if (root.closest('[inert]')) return false;
      const target = findTarget();
      if (!target || target.disabled || target.closest('[inert]')) return false;
      target.scrollIntoView?.({ block: 'nearest' });
      target.focus({ preventScroll: true });
      if (focusReq.kind === 'rename') {
        target.select?.();
      }
      return document.activeElement === target;
    };

    if (tryFocus()) {
      c.consumeInspectorFocus?.(focusReq.seq);
      return;
    }
    const raf = requestAnimationFrame(() => {
      if (tryFocus()) {
        c.consumeInspectorFocus?.(focusReq.seq);
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [
    focusReq,
    hasRequestedCreation,
    inspectorReady,
    activeTab,
    focusMatchesObject,
    objectWritable,
    hasActionsDisclosure,
    actionsOpen,
    c,
  ]);

  if (activeTab === 'changes') {
    const dirty = projectNeedsSave(c);
    const saveCommand = commandById(c, 'save');
    return (
      <div className="object-inspector">
        {c.changes.length > 0 ? (
          <>
            <p className="field-help" data-copy-role="data">
              {t('editor.objects.pendingCount', { count: c.changes.length })}
            </p>
            <div className="drawer-diff-list">
              {c.changes.map((change) => (
                <div className="drawer-diff-item" key={change.changeId}>
                  <div className="drawer-diff-head">
                    <span
                      className="drawer-diff-target mono"
                      title={summarizePendingChange(change, c)}
                    >
                      {summarizePendingChange(change, c)}
                    </span>
                    <Badge tone="neutral">{t(editorChangeKeys[change.op])}</Badge>
                  </div>
                  <div className="drawer-diff-actions">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="drawer-diff-remove"
                      onClick={() => c.discardChanges(change.changeId)}
                    >
                      {t('editor.objects.removeOperation')}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
            <div className="inspector-actions">
              <CommandButton command={previewChanges} reasonId={`${reasonsId}-0`} />
              <CommandButton command={commandById(c, 'discard-changes')} />
            </div>
            <CommandReasons commands={[previewChanges]} id={reasonsId} />
          </>
        ) : (
          <EmptyState
            compact
            title={t('shell.app.noPendingChanges')}
            action={{
              label: t('shell.document.architecture'),
              variant: 'ghost',
              onClick: () => c.openDocument({ kind: 'architecture' }),
            }}
          />
        )}
        {dirty ? (
          <div className="drawer-unsaved-box">
            <p
              className="field-help"
              data-copy-role="standing"
              data-copy-key="shell.app.unsavedProjectHint"
            >
              {t('shell.app.unsavedProjectHint')}
            </p>
            <CommandButton command={saveCommand} className="primary-button" />
          </div>
        ) : null}
      </div>
    );
  }

  if (activeTab === 'help' && c.plannedModuleHelp) {
    return (
      <div className="object-inspector">
        <div className="inspector-head">
          <div className="inspector-title">
            <h2>{c.plannedModuleHelp.name}</h2>
            <span className="mono inspector-kind">{t('editor.arch.plannedShortTag')}</span>
          </div>
          <Badge tone="neutral">{t('editor.arch.plannedTag')}</Badge>
        </div>
        <p className="field-description">{c.plannedModuleHelp.description}</p>
        <div className="inspector-actions">
          <Button variant="ghost" size="sm" onClick={() => c.setPlannedModuleHelp(null)}>
            {t('action.close')}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div ref={inspectorRootRef} className="object-inspector">
      {object ? (
        <>
          <div className="inspector-head">
            <div className="inspector-title">
              <h2 tabIndex={-1} data-object-title={object.objectId}>
                {object.shortName}
              </h2>
              <span className="mono inspector-kind" title={object.kind}>
                {object.kind}
              </span>
            </div>
            <Badge tone={object.writable ? 'info' : 'neutral'} className={objectRoleClass(object)}>
              {object.writable ? t('editor.common.configurable') : t('editor.common.readonly')}
            </Badge>
          </div>
          {showStructuredObjectLock && objectLock ? (
            <div
              className="inspector-lock-box"
              data-lock-scope={objectLock.scope}
              data-lock-reason={objectLock.reason ?? 'legacy'}
            >
              <div className="inspector-lock-head">
                <Lock size={12} aria-hidden="true" />
                <span className="inspector-lock-scope">{t(objectLock.scopeLabelKey)}</span>
                {objectLock.reasonLabelKey && !isLockReasonRedundantWithScope(objectLock) ? (
                  <strong className="inspector-lock-reason-label">
                    {t(objectLock.reasonLabelKey)}
                  </strong>
                ) : null}
              </div>
              {objectLock.reasonDetailKey ? (
                <p className="inspector-lock-detail" data-copy-role="diagnostic">
                  {t(objectLock.reasonDetailKey)}
                </p>
              ) : objectLock.fallbackReason ? (
                <p className="inspector-lock-detail" data-copy-role="diagnostic">
                  {text(objectLock.fallbackReason)}
                </p>
              ) : null}
              {objectLock.editableHint ? (
                <p className="inspector-lock-hint" data-editable-hint={objectLock.editableHint}>
                  <span className="inspector-lock-hint-label">
                    {t('editor.lock.editableWhere')}
                  </span>{' '}
                  <span className="mono inspector-lock-hint-path" title={objectLock.editableHint}>
                    {objectLock.editableHint}
                  </span>
                </p>
              ) : null}
            </div>
          ) : object.reason ? (
            <p className="field-help" data-copy-role="diagnostic">
              {text(object.reason ?? '')}
            </p>
          ) : null}
          {activeTab === 'help' ? (
            <>
              {field ? <FieldDetails controller={c} field={field} /> : null}
              <KeyValueList className="inspector-meta">
                <KeyValueRow label={t('editor.problems.objectPath')}>
                  <CopyInline
                    value={object.path}
                    display={compactObjectPath}
                    label={t('action.copyPath')}
                    title={object.path}
                  />
                </KeyValueRow>
                {sourcePath ? (
                  <KeyValueRow
                    label={t('editor.problems.sourceFile')}
                    className="inspector-source-row"
                  >
                    <div className="inspector-source-meta">
                      <span className="mono inspector-meta-val" title={sourcePath}>
                        {labelFromPath(sourcePath)}
                      </span>
                      {source?.readonly || (sourceRoleLabel && source?.roleHint) ? (
                        <div className="inspector-source-tags">
                          {source?.readonly ? (
                            <Badge
                              tone="neutral"
                              emphasis="inline"
                              icon={null}
                              className="inspector-source-readonly"
                              data-source-readonly="true"
                            >
                              {t('editor.common.readonly')}
                            </Badge>
                          ) : null}
                          {sourceRoleLabel && source?.roleHint ? (
                            <Badge
                              tone="info"
                              emphasis="inline"
                              icon={null}
                              className="inspector-source-role"
                              data-source-role-hint={source.roleHint}
                              title={source.roleHint}
                            >
                              {sourceRoleLabel}
                            </Badge>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  </KeyValueRow>
                ) : null}
              </KeyValueList>
              {c.changes.length > 0 ? (
                <>
                  <div className="inspector-actions">
                    <CommandButton command={previewChanges} reasonId={`${reasonsId}-0`} />
                  </div>
                  <CommandReasons commands={[previewChanges]} id={reasonsId} />
                </>
              ) : null}
              {hasActionsDisclosure ? (
                <Disclosure
                  label={t('editor.problems.actions')}
                  open={actionsOpen}
                  onOpenChange={setActionsOpen}
                  testId="inspector-actions-disclosure"
                >
                  <label className="descriptor-field">
                    {t('editor.objects.instanceName')}
                    <input
                      data-rename-input
                      aria-label={t('editor.objects.instanceName')}
                      value={rename?.op === 'rename-instance' ? rename.shortName : object.shortName}
                      disabled={Boolean(c.busy)}
                      onChange={(event) =>
                        c.stageChange({
                          op: 'rename-instance',
                          changeId: object.objectId,
                          object: { kind: 'existing', objectId: object.objectId },
                          expectedShortName: object.shortName,
                          shortName: event.target.value,
                        })
                      }
                    />
                  </label>
                  <StructureEditor controller={c} object={object} />
                  <div className="inspector-actions">
                    <Button
                      variant="secondary"
                      size="sm"
                      className="editor-danger-btn"
                      onClick={() =>
                        c.stageChange({
                          op: 'remove-instance',
                          changeId: object.objectId,
                          object: { kind: 'existing', objectId: object.objectId },
                          expectedShortName: object.shortName,
                        })
                      }
                    >
                      {t('editor.objects.removeInstance')}
                    </Button>
                  </div>
                </Disclosure>
              ) : (
                <StructureEditor controller={c} object={object} />
              )}
            </>
          ) : (
            <div className="reference-list">
              {references.map((edge, index) => {
                const incoming = edge.targetId === object.objectId;
                const targetId = incoming ? edge.objectId : edge.targetId;
                const target = targetId ? lookup.objectById.get(targetId) : undefined;
                return (
                  <section key={`${edge.fieldId}-${index}`} className="ref-chain-item">
                    <div className="ref-chain-head">
                      <strong className="ref-chain-title" title={edge.dest}>
                        {edge.dest}
                      </strong>
                      <Badge tone={incoming ? 'warning' : 'info'}>
                        {incoming ? t('editor.objects.incoming') : t('editor.objects.outgoing')}
                      </Badge>
                    </div>
                    <p className="mono ref-chain-sub" title={edge.rawPath}>
                      {edge.rawPath}
                    </p>
                    {target ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => void c.selectObject(target.objectId)}
                      >
                        {t('editor.objects.locateTarget', { name: target.shortName })}
                      </Button>
                    ) : (
                      <p className="field-help" data-copy-role="diagnostic">
                        {edge.reason ? text(edge.reason) : t('editor.objects.unresolved')}
                      </p>
                    )}
                  </section>
                );
              })}
              {!references.length ? (
                <EmptyState
                  compact
                  title={t('editor.objects.noReferences')}
                  action={{
                    label: t('shell.document.architecture'),
                    variant: 'ghost',
                    onClick: () => c.openDocument({ kind: 'architecture' }),
                  }}
                />
              ) : null}
            </div>
          )}
        </>
      ) : (
        <div className="drawer-empty-state">
          <EmptyState
            compact
            title={
              activeTab === 'references' ? t('editor.objects.empty') : t('shell.app.helpEmpty')
            }
            action={{
              label: t('shell.command.tree'),
              variant: 'ghost',
              onClick: () => c.setTreeVisible(true),
            }}
          />
          {activeTab === 'help' ? (
            <KeyValueList className="inspector-meta">
              <KeyValueRow label="Ctrl+P">
                <span>{t('action.quickOpen')}</span>
              </KeyValueRow>
              <KeyValueRow label="Ctrl+K">
                <span>{t('shell.app.commandSearch')}</span>
              </KeyValueRow>
              <KeyValueRow label="Ctrl+S">
                <span>{t('action.save')}</span>
              </KeyValueRow>
              <KeyValueRow label="Ctrl+Shift+S">
                <span>{t('action.previewSave')}</span>
              </KeyValueRow>
              <KeyValueRow label="Ctrl+W">
                <span>{t('action.closeTab')}</span>
              </KeyValueRow>
              <KeyValueRow label="Ctrl+Tab">
                <span>{t('action.nextTab')}</span>
              </KeyValueRow>
              <KeyValueRow label="Ctrl+,">
                <span>{t('action.settings')}</span>
              </KeyValueRow>
              <KeyValueRow label="Alt+1">
                <span>{t('shell.command.tree')}</span>
              </KeyValueRow>
              <KeyValueRow label="Esc">
                <span>{t('shell.app.collapseInspector')}</span>
              </KeyValueRow>
            </KeyValueList>
          ) : null}
        </div>
      )}
    </div>
  );
}

/** Read-only facts of the current parameter; its value is edited in the grid (ADR 0020). */
function FieldDetails({
  controller: c,
  field,
}: {
  controller: ObjectEditorView;
  field: FieldDescriptor;
}) {
  const { t, text } = useLocale();
  const lookup = indexProjection(c.projection);
  const diagnostics = (lookup.diagnosticsByFieldId.get(field.fieldId) ?? []).filter(
    (issue) => issue.severity !== 'info',
  );
  const rejection = c.fieldErrors[field.fieldId];
  const candidates = fieldReferenceCandidates(c.projection, field);
  const { eligibleCandidates } = resolveFieldReferenceCandidates(c.projection, field);
  const staged = stagedField(c.changes, field.fieldId);
  const reference = staged?.op === 'set-reference' ? staged.value : field.reference;
  const referenceStatus =
    field.kind === 'reference'
      ? classifyReferenceState(reference, c.projection, eligibleCandidates)
      : null;
  const ownerObject = lookup.objectById.get(field.objectId);
  const ownerSource = ownerObject
    ? c.projection?.sources?.find((entry) => entry.sourceId === ownerObject.sourceId)
    : undefined;
  const provenance = describeValueProvenance(field.provenance, t);
  const fieldLock = resolveFieldEditLock(field, ownerObject, ownerSource);
  const rows: [string, ReactNode][] = [
    [t('editor.objects.definition'), <span className="mono path-text">{field.definitionId}</span>],
    [t('editor.common.type'), field.kind ? t(editorValueKindKeys[field.kind]) : field.elementKind],
    [
      t('editor.container.provenance'),
      <div
        className="field-details-stack"
        data-provenance={provenance.kind}
        data-derived-kind={provenance.derivedSourceKind ?? undefined}
      >
        <Badge tone={provenance.tone} emphasis="inline" icon={null}>
          {provenance.label}
        </Badge>
        {provenance.detail && provenance.kind !== 'unknown' ? (
          <span className="field-details-sub mono" title={provenance.detail}>
            {provenance.detail}
          </span>
        ) : null}
      </div>,
    ],
    [
      t('editor.container.multiplicity'),
      <span className="mono">
        {multiplicity(field.lowerMultiplicity, field.upperMultiplicity)}
      </span>,
    ],
  ];
  if (field.minimum !== null || field.maximum !== null)
    rows.push([
      t('editor.container.range'),
      <span className="mono">{`${field.minimum ?? '−∞'}..${field.maximum ?? '+∞'}`}</span>,
    ]);
  if (field.defaultValue)
    rows.push([
      t('editor.container.default'),
      <span className="mono">{field.defaultValue.lexeme}</span>,
    ]);
  if (field.unit) rows.push([t('editor.container.unit'), field.unit]);
  if (field.enumeration.length)
    rows.push([
      t('editor.container.choices'),
      <span className="mono path-text">{field.enumeration.join(', ')}</span>,
    ]);
  if (field.kind === 'reference')
    rows.push([
      t('editor.container.target'),
      <div className="field-details-ref-target">
        <span className="mono path-text">
          {reference?.state === 'explicit'
            ? `${reference.rawPath} · DEST=${reference.dest}`
            : t('editor.objects.unsetReference')}
        </span>
        {referenceStatus?.status === 'unresolved' ? (
          <Badge tone="warning" emphasis="inline" icon={null} data-reference-unresolved="true">
            {t('editor.reference.unresolvedBadge')}
          </Badge>
        ) : null}
        {referenceStatus?.status === 'resolved' ? (
          <ReferenceTargetPeek
            projection={c.projection}
            changes={c.changes}
            targetId={referenceStatus.targetId}
            onSelectObject={(targetId) => c.selectObject(targetId)}
            side="left"
          />
        ) : null}
      </div>,
    ]);
  rows.push([
    t('editor.container.accessControl'),
    fieldLock ? (
      <div
        className="field-details-stack field-details-lock"
        data-lock-scope={fieldLock.scope}
        data-lock-reason={fieldLock.reason ?? 'legacy'}
      >
        <span className="field-details-lock-head">
          <Lock size={12} aria-hidden="true" />
          <span>{t(fieldLock.scopeLabelKey)}</span>
          {fieldLock.reasonLabelKey && !isLockReasonRedundantWithScope(fieldLock) ? (
            <>
              {' · '}
              <strong>{t(fieldLock.reasonLabelKey)}</strong>
            </>
          ) : null}
        </span>
        {fieldLock.reasonDetailKey ? (
          <span className="field-details-sub">{t(fieldLock.reasonDetailKey)}</span>
        ) : fieldLock.fallbackReason ? (
          <span className="field-details-sub">{text(fieldLock.fallbackReason)}</span>
        ) : (
          <span className="field-details-sub">{t('editor.objects.noCapability')}</span>
        )}
        {fieldLock.editableHint ? (
          <span
            className="field-details-sub field-details-editable-hint"
            data-editable-hint={fieldLock.editableHint}
          >
            <span>{t('editor.lock.editableWhere')}</span>{' '}
            <span className="mono" title={fieldLock.editableHint}>
              {fieldLock.editableHint}
            </span>
          </span>
        ) : null}
      </div>
    ) : (
      <span>{t('editor.common.configurable')}</span>
    ),
  ]);
  return (
    <Section className="field-details" aria-label={fieldName(field)}>
      <h3>{fieldName(field)}</h3>
      {field.description ? <p className="field-description">{text(field.description)}</p> : null}
      <KeyValueList>
        {rows.map(([label, value]) => (
          <KeyValueRow key={label} label={label}>
            {value}
          </KeyValueRow>
        ))}
      </KeyValueList>
      {field.kind === 'reference' && candidates.length ? (
        <Disclosure label={t('editor.container.candidates', { count: candidates.length })}>
          <ul className="candidate-list">
            {candidates.map((candidate) => (
              <li key={`${candidate.targetId}:${candidate.dest}`} className="mono path-text">
                {candidate.path} · {candidate.dest}
              </li>
            ))}
          </ul>
        </Disclosure>
      ) : null}
      {rejection || diagnostics.length ? (
        <div className="field-error">
          {rejection ? <p>{text(rejection)}</p> : null}
          {diagnostics.map((issue, index) => (
            <div key={`${issue.code}-${index}`}>
              <p>
                {t(editorSeverityKeys[issue.severity])} · {issue.code} · {text(issue.message)}
              </p>
              {text(issue.remedy) ? (
                <p className="field-help" data-copy-role="diagnostic">
                  {text(issue.remedy)}
                </p>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
    </Section>
  );
}
