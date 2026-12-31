import { useId, useLayoutEffect, useMemo, useRef, useState, Fragment } from 'react';
import type { CSSProperties, KeyboardEvent } from 'react';
import { CircleQuestionMark, CircleX, TriangleAlert } from 'lucide-react';
import { ContextMenu } from 'radix-ui';
import { useLocale, type I18nKey } from '../../i18n';
import { editorValueKindKeys } from '../../i18n/editors';
import type { Workbench } from '../../app/useWorkbench';
import type {
  ConfigurationChange,
  FieldDescriptor,
  ObjectProjection,
  ReferenceState,
  ValueState,
} from '../../ipc/types';
import { Badge, Banner, Button, FilterBar, PageHeader, Section } from '../../shared/ui';
import { fieldName } from './batchEditing';
import { areValueStatesEquivalent, parseIntegerLexeme } from './valueEquivalence';
import { buildCanMatrix, buildStackNodes, type OverviewStackModule } from './canOverview';
import { iconSize } from '../../shared/ui/icons';
import { objectRoleClass } from '../project/objectRole';
import { fieldState, groupedObjectTree, moduleLabel, multiplicity } from '../project/projectGroups';
import type { ObjectMarks, TreeNode } from '../project/projectGroups';
import { MarkIcons, markLabels, useObjectMarks } from './ObjectMarks';
import {
  ObjectTreeContextMenu,
  addChild,
  addableDefinitions,
  childCount,
  definitionName,
} from './ObjectMenu';
import { BatchBar, ObjectEditor } from './ObjectEditor';
import { Tabs, tabPanelProps } from '../project/Tabs';
import { profileLabel } from '../../shared/ui/labels';
import { EmptyState } from '../../shared/ui/Primitives';
import { SelectField } from '../../shared/ui/SelectField';
import {
  fieldReferenceCandidates,
  findModuleRootObjects,
  indexProjection,
  LIN_ARCH_MODULES,
  parentInstanceDefinitionOptions,
} from '../views/model';

type ConfigurationView = Workbench;

const OVERVIEW_MODULE_ROLE_KEY: Record<OverviewStackModule, I18nKey> = {
  Can: 'editor.overview.role.Can',
  CanIf: 'editor.overview.role.CanIf',
  CanTp: 'editor.overview.role.CanTp',
  Com: 'editor.overview.role.Com',
  Dcm: 'editor.overview.role.Dcm',
  Dem: 'editor.overview.role.Dem',
  Os: 'editor.overview.role.Os',
  PduR: 'editor.overview.role.PduR',
  Rte: 'editor.overview.role.Rte',
};

const LINKED_EDIT_KIND_KEY: Partial<Record<string, I18nKey>> = {
  'transport-policy': 'editor.container.linked.transport-policy',
  'transport-length': 'editor.container.linked.transport-length',
  'signal-setting': 'editor.container.linked.signal-setting',
  'can-id': 'editor.container.linked.can-id',
  'application-period': 'editor.container.linked.application-period',
  'application-com-period': 'editor.container.linked.application-com-period',
};

/** Decimal or `0x` hexadecimal integer lexeme, as the backend accepts it; null otherwise. */
export function parseInteger(lexeme: string): bigint | null {
  return parseIntegerLexeme(lexeme);
}

/** The other base of an integer lexeme: hexadecimal for decimal input and the reverse. */
export function alternateBase(lexeme: string): string | null {
  const value = parseInteger(lexeme);
  if (value === null) return null;
  if (/0x/i.test(lexeme)) return value.toString();
  const magnitude = value < 0n ? -value : value;
  return `${value < 0n ? '-' : ''}0x${magnitude.toString(16).toUpperCase()}`;
}

/** Immediate hint only; the backend still validates on apply. Lexemes can exceed Number precision. */
export function outsideRange(
  lexeme: string,
  field: Pick<FieldDescriptor, 'minimum' | 'maximum'>,
): boolean {
  const value = parseInteger(lexeme);
  if (value === null) return false;
  try {
    return (
      (field.minimum !== null && value < BigInt(field.minimum)) ||
      (field.maximum !== null && value > BigInt(field.maximum))
    );
  } catch {
    return false;
  }
}

/** The staged value or reference change of an existing field. */
export function stagedField(changes: readonly ConfigurationChange[], fieldId: string) {
  return changes.find(
    (change): change is Extract<ConfigurationChange, { op: 'set-value' | 'set-reference' }> =>
      (change.op === 'set-value' || change.op === 'set-reference') &&
      change.field.kind === 'existing' &&
      change.field.fieldId === fieldId,
  );
}

type View = 'container' | 'objects';

/** The configuration document: the container view, or all objects for search and batch selection. */
export function ConfigurationDocument({ controller: c }: { controller: ConfigurationView }) {
  const { t } = useLocale();
  const [view, setView] = useState<View>('container');
  const viewRequestSeq = c.configurationViewSeq ?? 0;
  const [handledViewSeq, setHandledViewSeq] = useState(viewRequestSeq);
  if (viewRequestSeq !== handledViewSeq) {
    setHandledViewSeq(viewRequestSeq);
    if (view !== 'container') {
      setView('container');
    }
  }
  return (
    <div className="document-page stage-full configuration-document">
      <div className="document-heading">
        <Tabs<View>
          id="configuration-view"
          className="view-tabs"
          label={t('editor.container.views')}
          selected={view}
          onSelect={setView}
          items={[
            { key: 'container', label: t('editor.container.view') },
            { key: 'objects', label: t('editor.container.allObjects') },
          ]}
        />
        <span>
          {c.projection ? profileLabel(c.projection.profile) : null} · {c.projection?.release}
        </span>
      </div>
      <div {...tabPanelProps('configuration-view', view)}>
        {view === 'container' ? <ContainerView controller={c} /> : <ObjectEditor controller={c} />}
      </div>
      <BatchBar controller={c} />
    </div>
  );
}

export function ContainerView({ controller: c }: { controller: ConfigurationView }) {
  const { t } = useLocale();
  const lookup = indexProjection(c.projection);
  const tree = useMemo(() => groupedObjectTree(c.projection?.objects ?? []), [c.projection]);
  const marks = useObjectMarks(c, tree);
  const object = c.activeObjectId ? lookup.objectById.get(c.activeObjectId) : undefined;
  if (!c.projection) return <p className="empty-state">{t('editor.tree.loading')}</p>;
  if (!object) return <ModuleOverview controller={c} tree={tree} marks={marks} />;
  const selected =
    c.objectSelection.length > 1
      ? c.objectSelection
          .map((id) => lookup.objectById.get(id))
          .filter((item): item is ObjectProjection => Boolean(item))
      : [object];
  const definition =
    object.definitionId && object.definitionId !== object.kind ? object.definitionId : null;
  return (
    <>
      <PageHeader
        as="h2"
        className="container-heading"
        title={
          <span tabIndex={-1} data-object-title={object.objectId}>
            {moduleLabel(object)}
          </span>
        }
        meta={
          <Badge tone={object.writable ? 'info' : 'neutral'} className={objectRoleClass(object)}>
            {object.kind} ·{' '}
            {object.writable ? t('editor.common.configurable') : t('editor.common.readonly')}
          </Badge>
        }
        subtitle={object.path}
      />
      {definition ? <p className="mono path-text container-definition">{definition}</p> : null}
      {selected.length === 1 ? (
        <ChildContainers controller={c} object={object} marks={marks} />
      ) : null}
      <ParameterGrid controller={c} objects={selected} />
    </>
  );
}

function ModuleOverview({
  controller: c,
  tree,
  marks,
}: {
  controller: ConfigurationView;
  tree: TreeNode[];
  marks: Map<string, ObjectMarks>;
}) {
  const { t, text } = useLocale();
  const [frameFilter, setFrameFilter] = useState<'all' | 'issues'>('all');
  const modules = tree.find((node) => node.key === 'group:modules')?.children ?? [];
  const stack = useMemo(() => buildStackNodes(tree, marks), [tree, marks]);
  const frames = useMemo(
    () => buildCanMatrix(c.projection, marks, c.integrationInspection),
    [c.projection, marks, c.integrationInspection],
  );
  const visibleFrames = frameFilter === 'issues' ? frames.filter((row) => row.errors > 0) : frames;
  const issueFrameCount = frames.filter((row) => row.errors > 0).length;
  const descendants = (node: TreeNode): number =>
    node.children.reduce((sum, child) => sum + 1 + descendants(child), 0);
  const unconfiguredHint = c.unconfiguredModuleHint ?? null;
  const isUnconfiguredLin = Boolean(
    unconfiguredHint && LIN_ARCH_MODULES.has(unconfiguredHint.moduleId),
  );
  const isInferredHint = unconfiguredHint?.reason === 'inferred';
  const isUnconfiguredBswM = Boolean(
    unconfiguredHint &&
    unconfiguredHint.moduleId === 'BswM' &&
    unconfiguredHint.reason === 'notConfigured',
  );
  const inferredEvidence =
    isInferredHint && unconfiguredHint?.inferredFrom?.length
      ? unconfiguredHint.inferredFrom
      : isInferredHint
        ? (['PduR', 'CanIf'] as const)
        : [];
  const inferredTargets =
    isInferredHint && unconfiguredHint?.suggestedTargets?.length
      ? unconfiguredHint.suggestedTargets
      : inferredEvidence;
  const openUpstreamModule = (upstreamId: string) => {
    c.setUnconfiguredModuleHint?.(null);
    const roots = findModuleRootObjects(c.projection, upstreamId);
    if (roots.length > 0) {
      if (c.treeFilter) c.setTreeFilter?.('');
      void c.selectObject(roots[0].objectId);
      return;
    }
    if (upstreamId === 'PduR' && typeof c.focusCommunication === 'function') {
      c.focusCommunication({ channel: 'GW', subTab: 'matrix' });
      return;
    }
    if (
      (upstreamId === 'CanIf' || upstreamId === 'Can' || upstreamId === 'Com') &&
      typeof c.focusCommunication === 'function'
    ) {
      c.focusCommunication({ subTab: 'matrix' });
      return;
    }
    if (
      (upstreamId === 'CanTp' || upstreamId === 'Dcm') &&
      typeof c.focusDiagnostics === 'function'
    ) {
      c.focusDiagnostics({ tab: 'did' });
    }
  };
  const unconfiguredTitle = !unconfiguredHint
    ? ''
    : isUnconfiguredLin
      ? t('editor.arch.unconfiguredLinTitle', { name: unconfiguredHint.moduleId })
      : isInferredHint
        ? t('editor.arch.inferredModuleBannerTitle', { name: unconfiguredHint.moduleId })
        : isUnconfiguredBswM
          ? t('editor.arch.unconfiguredBswMTitle')
          : t('editor.arch.unconfiguredBannerTitle', { name: unconfiguredHint.moduleId });
  const unconfiguredCopy = !unconfiguredHint
    ? null
    : isUnconfiguredLin
      ? {
          role: 'standing' as const,
          key: 'editor.arch.unconfiguredLinBody',
          text: t('editor.arch.unconfiguredLinBody', { name: unconfiguredHint.moduleId }),
        }
      : isInferredHint
        ? {
            role: 'diagnostic' as const,
            key: 'editor.arch.inferredLsduRBody',
            text: t('editor.arch.inferredLsduRBody', {
              name: unconfiguredHint.moduleId,
              sources: inferredEvidence.join(' / '),
            }),
          }
        : isUnconfiguredBswM
          ? {
              role: 'diagnostic' as const,
              key: 'editor.arch.unconfiguredBswMBody',
              text: t('editor.arch.unconfiguredBswMBody'),
            }
          : unconfiguredHint.reason === 'linError'
            ? {
                role: 'diagnostic' as const,
                key: 'editor.arch.unconfiguredBannerLinError',
                text: t('editor.arch.unconfiguredBannerLinError', {
                  name: unconfiguredHint.moduleId,
                }),
              }
            : {
                role: 'standing' as const,
                key: 'editor.arch.unconfiguredBannerBody',
                text: t('editor.arch.unconfiguredBannerBody', { name: unconfiguredHint.moduleId }),
              };
  const unconfiguredImportDisabled = Boolean(c.disabled || c.unapplied);
  const unconfiguredImportReason = c.disabled
    ? c.busy
      ? text(c.busy)
      : t('shell.reason.desktop')
    : c.unapplied
      ? t('editor.container.unapplied')
      : undefined;
  const unconfiguredBanner =
    unconfiguredHint && unconfiguredCopy ? (
      <Banner
        tone="info"
        className="page-guidance unconfigured-module-guidance"
        data-testid="unconfigured-module-banner"
        data-unconfigured-module={unconfiguredHint.moduleId}
        data-unconfigured-reason={unconfiguredHint.reason}
      >
        <div className="unconfigured-module-copy">
          <strong>{unconfiguredTitle}</strong>
          <p
            className="field-help"
            data-copy-role={unconfiguredCopy.role}
            data-copy-key={unconfiguredCopy.key}
          >
            {unconfiguredCopy.text}
          </p>
        </div>
        <div className="unconfigured-module-actions">
          {isUnconfiguredLin && c.openLdfImport ? (
            <Button
              variant="primary"
              size="sm"
              className="primary-button"
              data-testid="unconfigured-lin-import-ldf"
              disabled={unconfiguredImportDisabled}
              disabledReason={unconfiguredImportDisabled ? unconfiguredImportReason : undefined}
              onClick={() => c.openLdfImport?.()}
            >
              {t('action.importLdf')}
            </Button>
          ) : null}
          {isInferredHint
            ? inferredTargets.map((upstreamId) => (
                <Button
                  key={upstreamId}
                  variant="secondary"
                  size="sm"
                  data-testid={`unconfigured-upstream-${upstreamId}`}
                  onClick={() => openUpstreamModule(upstreamId)}
                >
                  {t('editor.arch.openUpstreamModule', { name: upstreamId })}
                </Button>
              ))
            : null}
          <Button variant="ghost" size="sm" onClick={() => c.setUnconfiguredModuleHint?.(null)}>
            {t('action.close')}
          </Button>
        </div>
      </Banner>
    ) : null;
  if (!modules.length) {
    return (
      <div className="overview-stack">
        {unconfiguredBanner}
        <EmptyState
          title={t('editor.objects.empty')}
          action={
            c.openProjectEntry
              ? {
                  label: t('action.importDbc'),
                  variant: 'primary',
                  onClick: () => c.openProjectEntry('dbc'),
                }
              : undefined
          }
        />
      </div>
    );
  }
  return (
    <div className="overview-stack">
      {unconfiguredBanner}
      {stack.comm.length || stack.aux.length ? (
        <Section className="schematic-band" aria-label={t('editor.overview.signalPath')}>
          <div className="band-head">
            <span className="band-label">{t('editor.overview.signalPath')}</span>
          </div>
          {stack.comm.length ? (
            <div className="bus-line">
              {stack.comm.map((node, index) => (
                <Fragment key={node.objectId}>
                  {index > 0 ? <span className="bus-wire" aria-hidden="true" /> : null}
                  <Button
                    variant="ghost"
                    size="md"
                    className={node.errors > 0 ? 'bus-node is-error' : 'bus-node'}
                    onClick={() => void c.selectObject(node.objectId)}
                  >
                    <span className="bus-node-head">
                      <strong>{node.module}</strong>
                      <span className={node.errors > 0 ? 'mono status-error' : 'mono secondary'}>
                        {node.errors > 0 ? `${node.errors}` : node.containerCount}
                      </span>
                    </span>
                    <span className="bus-node-role">
                      {t(OVERVIEW_MODULE_ROLE_KEY[node.module])}
                    </span>
                  </Button>
                </Fragment>
              ))}
            </div>
          ) : null}
          {stack.aux.length ? (
            <div className="aux-strip">
              {stack.aux.map((node) => (
                <Button
                  key={node.objectId}
                  variant="ghost"
                  size="sm"
                  className={node.errors > 0 ? 'aux-node is-error' : 'aux-node'}
                  onClick={() => void c.selectObject(node.objectId)}
                >
                  <strong>{node.module}</strong>
                  <span className="secondary">{t(OVERVIEW_MODULE_ROLE_KEY[node.module])}</span>
                  {node.errors > 0 ? (
                    <span className="mono status-error">{node.errors}</span>
                  ) : null}
                </Button>
              ))}
            </div>
          ) : null}
        </Section>
      ) : null}

      {frames.length ? (
        <Section className="container-section" aria-label={t('editor.overview.canMatrix')}>
          <div className="section-bar">
            <h2>{t('editor.overview.canMatrix')}</h2>
            <FilterBar
              className="inline-filters"
              role="group"
              aria-label={t('editor.overview.canMatrix')}
            >
              <Button
                variant="ghost"
                size="sm"
                className={frameFilter === 'all' ? 'inline-filter active' : 'inline-filter'}
                aria-pressed={frameFilter === 'all'}
                onClick={() => setFrameFilter('all')}
              >
                {t('editor.overview.allFrames')} ({frames.length})
              </Button>
              {issueFrameCount > 0 ? (
                <Button
                  variant="ghost"
                  size="sm"
                  className={frameFilter === 'issues' ? 'inline-filter active' : 'inline-filter'}
                  aria-pressed={frameFilter === 'issues'}
                  onClick={() => setFrameFilter('issues')}
                >
                  {t('editor.overview.issueFrames')} ({issueFrameCount})
                </Button>
              ) : null}
            </FilterBar>
          </div>
          <div className="table-wrap" data-allow-hscroll="true">
            <table className="data-table can-matrix-table">
              <thead>
                <tr>
                  <th scope="col">{t('editor.common.name')}</th>
                  <th scope="col">CAN ID</th>
                  <th scope="col">{t('editor.overview.direction')}</th>
                  <th scope="col">{t('editor.overview.payload')}</th>
                  <th scope="col">{t('editor.overview.period')}</th>
                  <th scope="col">{t('editor.container.status')}</th>
                </tr>
              </thead>
              <tbody>
                {visibleFrames.map((row) => (
                  <tr
                    key={row.id}
                    className={row.errors > 0 ? 'row-err' : row.modified ? 'row-mod' : undefined}
                  >
                    <td className="mono">
                      {row.objectId ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="table-link mono"
                          onClick={() => void c.selectObject(row.objectId!)}
                        >
                          {row.name}
                        </Button>
                      ) : (
                        row.name
                      )}
                    </td>
                    <td className={row.errors > 0 ? 'mono status-error' : 'mono'}>{row.canId}</td>
                    <td className="mono secondary">{row.direction || '—'}</td>
                    <td className="mono secondary">{row.payload}</td>
                    <td className="mono secondary">{row.period}</td>
                    <td className="secondary">
                      {row.errors > 0 ? (
                        <Badge tone="error">{t('editor.severity.error')}</Badge>
                      ) : row.modified ? (
                        <Badge tone="warning">{t('editor.container.modified')}</Badge>
                      ) : (
                        '—'
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      ) : null}

      <Section className="container-section">
        <h2>{t('editor.tree.group.modules')}</h2>
        <p
          className="field-help"
          data-copy-role="standing"
          data-copy-key="editor.container.overviewHint"
        >
          {t('editor.container.overviewHint')}
        </p>
        <div className="table-wrap" data-allow-hscroll="true">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">{t('editor.container.module')}</th>
                <th scope="col">{t('editor.common.name')}</th>
                <th scope="col">{t('editor.container.containerCount')}</th>
                <th scope="col">{t('editor.container.status')}</th>
              </tr>
            </thead>
            <tbody>
              {modules.map((node) =>
                node.type === 'object' ? (
                  <tr key={node.key} data-object-row={node.key}>
                    <td>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="table-link"
                        onClick={() => void c.selectObject(node.key)}
                      >
                        {moduleLabel(node.object)}
                      </Button>
                    </td>
                    <td>{node.object.shortName}</td>
                    <td className="numeric">{descendants(node)}</td>
                    <td>
                      <MarkCell mark={marks.get(node.key)} />
                    </td>
                  </tr>
                ) : null,
              )}
            </tbody>
          </table>
        </div>
      </Section>
    </div>
  );
}

function MarkCell({ mark }: { mark: ObjectMarks | undefined }) {
  const labels = markLabels(mark);
  return (
    <span title={labels.join('\n') || undefined}>
      <MarkIcons mark={mark} />
      <span className="visually-hidden">{labels.join(' · ')}</span>
    </span>
  );
}

const CHILD_ROW_HEIGHT = 36;
const CHILD_OVERSCAN = 10;
const CHILD_VIRTUALIZE_THRESHOLD = 100;

type FlatChildRow =
  | {
      kind: 'group';
      key: string;
      definitionId: string;
      name: string;
      lower: number | null;
      upper: number | null;
      count: number;
    }
  | { kind: 'member'; key: string; child: ObjectProjection }
  | { kind: 'missing'; key: string; missing: number; name: string };

function ChildContainers({
  controller: c,
  object,
  marks,
}: {
  controller: ConfigurationView;
  object: ObjectProjection;
  marks: Map<string, ObjectMarks>;
}) {
  const { t } = useLocale();
  const lookup = indexProjection(c.projection);
  const actionsRef = useRef(c);
  useLayoutEffect(() => {
    actionsRef.current = c;
  }, [c]);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState({ top: 0, height: 480 });
  useLayoutEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const sync = () => setViewport({ top: el.scrollTop, height: el.clientHeight || 480 });
    sync();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(sync);
    observer.observe(el);
    return () => observer.disconnect();
  }, [object.objectId]);

  const groups = new Map<
    string,
    {
      definitionId: string;
      lower: number | null;
      upper: number | null;
      members: ObjectProjection[];
    }
  >();
  for (const option of parentInstanceDefinitionOptions(c.projection, object.objectId))
    groups.set(option.definition.definitionId, {
      definitionId: option.definition.definitionId,
      lower: option.definition.lowerMultiplicity,
      upper: option.definition.upperMultiplicity,
      members: [],
    });
  for (const child of lookup.childrenByParent.get(object.objectId) ?? []) {
    const key = child.definitionId ?? child.kind;
    let group = groups.get(key);
    if (!group) {
      group = { definitionId: key, lower: null, upper: null, members: [] };
      groups.set(key, group);
    }
    group.members.push(child);
  }
  if (!groups.size) return null;
  const addable = new Set(
    addableDefinitions(c, object).map((option) => option.definition.definitionId),
  );
  const blocked = Boolean(c.actionReason('prepare-change'));
  const groupList = [...groups.values()];
  const totalMembers = groupList.reduce((sum, g) => sum + g.members.length, 0);
  const virtualized = totalMembers > CHILD_VIRTUALIZE_THRESHOLD;

  const flatRows: FlatChildRow[] = [];
  if (virtualized) {
    for (const group of groupList) {
      const name = definitionName(group.definitionId);
      const count =
        group.lower === null
          ? group.members.length
          : childCount(c, object.objectId, group.definitionId);
      const missing = group.lower === null ? 0 : group.lower - count;
      flatRows.push({
        kind: 'group',
        key: `group:${group.definitionId}`,
        definitionId: group.definitionId,
        name,
        lower: group.lower,
        upper: group.upper,
        count,
      });
      for (const child of group.members) {
        flatRows.push({ kind: 'member', key: child.objectId, child });
      }
      if (missing > 0) {
        flatRows.push({ kind: 'missing', key: `missing:${group.definitionId}`, missing, name });
      }
    }
  }
  const maxScrollTop = Math.max(0, flatRows.length * CHILD_ROW_HEIGHT - viewport.height);
  const scrollTop = Math.min(viewport.top, maxScrollTop);
  const start = virtualized
    ? Math.max(0, Math.floor(scrollTop / CHILD_ROW_HEIGHT) - CHILD_OVERSCAN)
    : 0;
  const end = virtualized
    ? Math.min(
        flatRows.length,
        Math.ceil((scrollTop + viewport.height) / CHILD_ROW_HEIGHT) + CHILD_OVERSCAN,
      )
    : flatRows.length;

  const renderGroupHeaderRow = (
    definitionId: string,
    name: string,
    lower: number | null,
    upper: number | null,
    count: number,
  ) => (
    <tr className="row-group" key={`group:${definitionId}`}>
      <th scope="rowgroup" colSpan={3}>
        <span>{name}</span>
        <small>
          {lower === null
            ? t('editor.container.count', { count })
            : t('editor.container.countOf', {
                count,
                multiplicity: multiplicity(lower, upper),
              })}
        </small>
        {addable.has(definitionId) && !blocked ? (
          <Button
            variant="ghost"
            size="sm"
            className="row-group-add"
            onClick={() => addChild(c, object, definitionId)}
          >
            {t('editor.container.add', { name })}
          </Button>
        ) : null}
      </th>
    </tr>
  );

  const renderChildRow = (child: ObjectProjection) => (
    <tr key={child.objectId} data-object-row={child.objectId} data-object-id={child.objectId}>
      <td title={child.path}>
        <Button
          variant="ghost"
          size="sm"
          className="table-link"
          onClick={() => void c.selectObject(child.objectId)}
        >
          {child.shortName}
        </Button>
      </td>
      <td className="mono secondary" title={child.definitionId ?? child.kind}>
        {child.definitionId ?? child.kind}
      </td>
      <td>
        <MarkCell mark={marks.get(child.objectId)} />
      </td>
    </tr>
  );

  return (
    <Section className="container-section">
      <h3>{t('editor.container.children')}</h3>
      <ObjectTreeContextMenu controller={() => actionsRef.current} objects={lookup.objectById}>
        <div
          ref={scrollerRef}
          className={virtualized ? 'table-wrap object-table-virtual' : 'table-wrap'}
          data-allow-hscroll="true"
          onScroll={
            virtualized
              ? (event) =>
                  setViewport({
                    top: event.currentTarget.scrollTop,
                    height: event.currentTarget.clientHeight || 480,
                  })
              : undefined
          }
        >
          <table className="data-table child-table">
            <colgroup>
              <col className="col-name" />
              <col />
              <col className="col-status" />
            </colgroup>
            <thead>
              <tr>
                <th scope="col">{t('editor.common.name')}</th>
                <th scope="col">{t('editor.objects.definition')}</th>
                <th scope="col">{t('editor.container.status')}</th>
              </tr>
            </thead>
            {virtualized ? (
              <tbody>
                {start > 0 ? (
                  <tr aria-hidden="true" className="editor-virtual-spacer-row">
                    <td
                      colSpan={3}
                      style={
                        {
                          '--editor-spacer-height': `${start * CHILD_ROW_HEIGHT}px`,
                        } as CSSProperties
                      }
                    />
                  </tr>
                ) : null}
                {flatRows.slice(start, end).map((row) => {
                  if (row.kind === 'group') {
                    return renderGroupHeaderRow(
                      row.definitionId,
                      row.name,
                      row.lower,
                      row.upper,
                      row.count,
                    );
                  }
                  if (row.kind === 'member') return renderChildRow(row.child);
                  return (
                    <tr key={row.key} className="row-missing">
                      <td colSpan={3}>
                        <TriangleAlert size={iconSize.inline} aria-hidden="true" />
                        {t('editor.container.missing', { count: row.missing, name: row.name })}
                      </td>
                    </tr>
                  );
                })}
                {end < flatRows.length ? (
                  <tr aria-hidden="true" className="editor-virtual-spacer-row">
                    <td
                      colSpan={3}
                      style={
                        {
                          '--editor-spacer-height': `${(flatRows.length - end) * CHILD_ROW_HEIGHT}px`,
                        } as CSSProperties
                      }
                    />
                  </tr>
                ) : null}
              </tbody>
            ) : (
              groupList.map((group) => {
                const name = definitionName(group.definitionId);
                const count =
                  group.lower === null
                    ? group.members.length
                    : childCount(c, object.objectId, group.definitionId);
                const missing = group.lower === null ? 0 : group.lower - count;
                return (
                  <tbody key={group.definitionId}>
                    {renderGroupHeaderRow(
                      group.definitionId,
                      name,
                      group.lower,
                      group.upper,
                      count,
                    )}
                    {group.members.map(renderChildRow)}
                    {missing > 0 ? (
                      <tr className="row-missing">
                        <td colSpan={3}>
                          <TriangleAlert size={iconSize.inline} aria-hidden="true" />
                          {t('editor.container.missing', { count: missing, name })}
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                );
              })
            )}
          </table>
        </div>
      </ObjectTreeContextMenu>
    </Section>
  );
}

function ParameterGrid({
  controller: c,
  objects,
}: {
  controller: ConfigurationView;
  objects: ObjectProjection[];
}) {
  const { t } = useLocale();
  const [filter, setFilter] = useState<'all' | 'changed' | 'issues'>('all');
  const lookup = indexProjection(c.projection);
  const allSections = objects.map((object) => ({
    object,
    fields: lookup.byObjectIdList.get(object.objectId) ?? [],
  }));
  const allFields = allSections.flatMap((section) => section.fields);
  const isChanged = (field: FieldDescriptor) =>
    Boolean(stagedField(c.changes, field.fieldId)) ||
    (Boolean(c.savedValues) && c.savedValues?.[field.fieldId] !== fieldState(field));
  const hasIssue = (field: FieldDescriptor) =>
    Boolean(c.fieldErrors[field.fieldId]) ||
    (lookup.diagnosticsByFieldId.get(field.fieldId)?.some((issue) => issue.severity !== 'info') ??
      false);
  const changedCount = allFields.filter(isChanged).length;
  const issueCount = allFields.filter(hasIssue).length;
  const sections = allSections.map(({ object, fields }) => ({
    object,
    fields:
      filter === 'changed'
        ? fields.filter(isChanged)
        : filter === 'issues'
          ? fields.filter(hasIssue)
          : fields,
  }));
  return (
    <Section className="container-section">
      <div className="section-bar">
        <h3>{t('editor.container.parameters')}</h3>
        {allFields.length ? (
          <FilterBar
            className="inline-filters"
            role="group"
            aria-label={t('editor.container.parameters')}
          >
            <Button
              variant="ghost"
              size="sm"
              className={filter === 'all' ? 'inline-filter active' : 'inline-filter'}
              aria-pressed={filter === 'all'}
              onClick={() => setFilter('all')}
            >
              {t('editor.container.filterAll')} ({allFields.length})
            </Button>
            {changedCount > 0 ? (
              <Button
                variant="ghost"
                size="sm"
                className={filter === 'changed' ? 'inline-filter active' : 'inline-filter'}
                aria-pressed={filter === 'changed'}
                onClick={() => setFilter('changed')}
              >
                {t('editor.container.filterChanged')} ({changedCount})
              </Button>
            ) : null}
            {issueCount > 0 ? (
              <Button
                variant="ghost"
                size="sm"
                className={filter === 'issues' ? 'inline-filter active' : 'inline-filter'}
                aria-pressed={filter === 'issues'}
                onClick={() => setFilter('issues')}
              >
                {t('editor.container.filterIssues')} ({issueCount})
              </Button>
            ) : null}
          </FilterBar>
        ) : null}
      </div>
      {sections.some((section) => section.fields.length) ? (
        <div className="table-wrap parameter-table-wrap" data-allow-hscroll="true">
          <table className="data-table parameter-grid">
            <colgroup>
              <col className="col-name" />
              <col className="col-value" />
              <col className="col-unit" />
              <col className="col-default" />
              <col className="col-range" />
              <col className="col-multiplicity" />
              <col className="col-status" />
            </colgroup>
            <thead>
              <tr>
                <th scope="col">{t('editor.container.parameter')}</th>
                <th scope="col">{t('editor.container.value')}</th>
                <th scope="col">{t('editor.container.unit')}</th>
                <th scope="col">{t('editor.container.default')}</th>
                <th scope="col">{t('editor.container.range')}</th>
                <th scope="col">{t('editor.container.multiplicity')}</th>
                <th scope="col">{t('editor.container.status')}</th>
              </tr>
            </thead>
            {sections.map(({ object, fields }) =>
              fields.length ? (
                <tbody key={object.objectId}>
                  {sections.length > 1 ? (
                    <tr className="row-group">
                      <th scope="rowgroup" colSpan={7} className="mono">
                        {object.path}
                      </th>
                    </tr>
                  ) : null}
                  {fields.map((field) => (
                    <ParameterRow key={field.fieldId} controller={c} field={field} />
                  ))}
                </tbody>
              ) : null,
            )}
          </table>
        </div>
      ) : (
        <EmptyState
          compact
          title={
            allFields.length ? t('editor.container.noFilterMatch') : t('editor.objects.noFields')
          }
          action={
            allFields.length
              ? {
                  label: t('editor.problems.resetFilters'),
                  variant: 'ghost',
                  onClick: () => setFilter('all'),
                }
              : {
                  label: t('shell.document.architecture'),
                  variant: 'ghost',
                  onClick: () => c.openDocument({ kind: 'architecture' }),
                }
          }
        />
      )}
    </Section>
  );
}

function ParameterRow({
  controller: c,
  field,
}: {
  controller: ConfigurationView;
  field: FieldDescriptor;
}) {
  const { t, text } = useLocale();
  const [helpOpen, setHelpOpen] = useState(false);
  const [equivalentDraft, setEquivalentDraft] = useState<{
    committed: string;
    typed: string;
  } | null>(null);
  const helpId = useId();
  const staged = stagedField(c.changes, field.fieldId);
  const value: ValueState = staged?.op === 'set-value' ? staged.value : field.current;
  const explicit = value.state === 'explicit';
  const lexeme = explicit ? value.value.lexeme : '';
  const committedLexeme = field.current.state === 'explicit' ? field.current.value.lexeme : null;
  const shownInputText =
    !staged &&
    equivalentDraft !== null &&
    committedLexeme !== null &&
    equivalentDraft.committed === committedLexeme
      ? equivalentDraft.typed
      : lexeme;
  const reference = staged?.op === 'set-reference' ? staged.value : field.reference;
  const lookup = indexProjection(c.projection);
  const diagnostics = lookup.diagnosticsByFieldId.get(field.fieldId) ?? [];
  const errors = diagnostics.filter((issue) => issue.severity === 'error');
  const warnings = diagnostics.filter((issue) => issue.severity === 'warning');
  const rejection = c.fieldErrors[field.fieldId];
  const outOfRange = field.kind === 'integer' && explicit && outsideRange(lexeme, field);
  const invalid = errors.length > 0 || Boolean(rejection) || outOfRange;
  // Busy only pauses input (read-only keeps focus); other reasons make the whole grid read-only.
  const blocked = Boolean(c.actionReason('prepare-change')) && !c.busy;
  const editable = field.writable && !blocked;
  const modified = Boolean(c.savedValues) && c.savedValues?.[field.fieldId] !== fieldState(field);
  const nonDefault =
    explicit && field.defaultValue !== null && lexeme !== field.defaultValue.lexeme;
  const name = fieldName(field);
  const errorId = `field-error-${field.fieldId}`;
  const candidates = fieldReferenceCandidates(c.projection, field);
  const stage = (change: ConfigurationChange) => {
    if (!c.busy) c.stageChange(change);
  };
  const stageValue = (next: ValueState, typedText?: string) => {
    if (c.busy) return;
    if (areValueStatesEquivalent(field.kind, field.current, next)) {
      if (typedText !== undefined && committedLexeme !== null && typedText !== committedLexeme) {
        setEquivalentDraft({ committed: committedLexeme, typed: typedText });
      } else {
        setEquivalentDraft(null);
      }
      c.discardChanges(field.fieldId);
      return;
    }
    setEquivalentDraft(null);
    stage({
      op: 'set-value',
      changeId: field.fieldId,
      field: { kind: 'existing', fieldId: field.fieldId },
      expected: field.current,
      value: next,
    });
  };
  const stageReference = (next: ReferenceState) =>
    stage({
      op: 'set-reference',
      changeId: field.fieldId,
      field: { kind: 'existing', fieldId: field.fieldId },
      expected: field.reference ?? { state: 'absent' },
      value: next,
    });
  const apply = () => void c.applyField(field.fieldId);
  const hasEquivalentDraft =
    !staged &&
    equivalentDraft !== null &&
    committedLexeme !== null &&
    equivalentDraft.committed === committedLexeme;
  const keyDown = (event: KeyboardEvent<HTMLElement>) => {
    // Enter during IME composition commits the candidate, not the value.
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape' && (staged || hasEquivalentDraft)) {
      // Escape reverts this cell only; it must not also close a tool window.
      event.preventDefault();
      event.stopPropagation();
      setEquivalentDraft(null);
      if (staged) c.discardChanges(field.fieldId);
      return;
    }
    if (!staged) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      apply();
    }
  };
  const control = {
    id: `field-${field.fieldId}`,
    'data-field-id': field.fieldId,
    'aria-label': name,
    'aria-invalid': invalid,
    'aria-describedby': invalid ? errorId : undefined,
    onKeyDown: keyDown,
    onFocus: () => c.setActiveFieldId(field.fieldId),
  };
  const shownReference =
    reference?.state === 'explicit' ? `${reference.rawPath} · DEST=${reference.dest}` : null;
  let cell;
  if (!editable)
    cell = (
      <span
        className="readonly-cell mono"
        tabIndex={-1}
        data-field-id={field.fieldId}
        onFocus={control.onFocus}
      >
        {shownReference ?? (explicit ? lexeme : t('editor.common.unset'))}
        {field.writable ? null : (
          <small>{field.reason ? text(field.reason) : t('editor.objects.noCapability')}</small>
        )}
      </span>
    );
  else if (field.kind === 'reference')
    cell = (
      <SelectField
        id={control.id}
        dataFieldId={field.fieldId}
        ariaLabel={name}
        ariaInvalid={invalid}
        ariaDescribedBy={invalid ? errorId : undefined}
        onKeyDown={keyDown}
        onFocus={control.onFocus}
        variant="cell"
        value={
          reference?.state === 'explicit' && reference.target?.kind === 'existing'
            ? `${reference.target.objectId}:${reference.dest}`
            : ''
        }
        title={shownReference ?? undefined}
        onValueChange={(next) => {
          const candidate = candidates.find((item) => `${item.targetId}:${item.dest}` === next);
          if (candidate)
            stageReference({
              state: 'explicit',
              rawPath: candidate.path,
              dest: candidate.dest,
              target: { kind: 'existing', objectId: candidate.targetId },
            });
        }}
        options={[
          {
            value: '',
            label:
              reference?.state === 'explicit' && reference.target?.kind !== 'existing'
                ? reference.rawPath
                : t('editor.objects.chooseTarget'),
          },
          ...candidates.map((candidate) => ({
            value: `${candidate.targetId}:${candidate.dest}`,
            label: `${candidate.shortName} · ${candidate.path} · ${candidate.dest}`,
          })),
        ]}
      />
    );
  else if (field.kind === 'boolean' || field.enumeration.length)
    cell = (
      <SelectField
        id={control.id}
        dataFieldId={field.fieldId}
        ariaLabel={name}
        ariaInvalid={invalid}
        ariaDescribedBy={invalid ? errorId : undefined}
        onKeyDown={keyDown}
        onFocus={control.onFocus}
        variant="cell"
        value={lexeme}
        onValueChange={(next) =>
          stageValue({
            state: 'explicit',
            value: { kind: field.kind!, lexeme: next },
          })
        }
        options={[
          {
            value: '',
            label: explicit ? t('editor.objects.emptyExplicit') : t('editor.common.unset'),
          },
          ...(field.kind === 'boolean' ? ['true', 'false'] : field.enumeration).map((entry) => ({
            value: entry,
            label: entry,
          })),
        ]}
      />
    );
  else
    cell = (
      <input
        {...control}
        className={field.kind === 'integer' || field.kind === 'float' ? 'mono' : undefined}
        value={shownInputText}
        placeholder={
          explicit ? undefined : (field.defaultValue?.lexeme ?? t('editor.common.unset'))
        }
        readOnly={Boolean(c.busy)}
        onBlur={() => setEquivalentDraft(null)}
        onChange={(event) =>
          stageValue(
            {
              state: 'explicit',
              value: { kind: field.kind!, lexeme: event.target.value },
            },
            event.target.value,
          )
        }
      />
    );
  const alternate = field.kind === 'integer' && explicit ? alternateBase(lexeme) : null;
  const problemText = [
    ...(rejection ? [text(rejection)] : []),
    ...errors.map((error) => `${error.code} · ${text(error.message)}`),
  ];
  const rangeText =
    field.minimum !== null || field.maximum !== null
      ? `${field.minimum ?? '−∞'}..${field.maximum ?? '+∞'}`
      : '';
  const multiplicityText = multiplicity(field.lowerMultiplicity, field.upperMultiplicity);
  const row = (
    <tr
      data-parameter-row={field.fieldId}
      className={
        [
          invalid ? 'row-err' : '',
          staged ? 'unapplied' : '',
          c.activeFieldId === field.fieldId ? 'current' : '',
        ]
          .filter(Boolean)
          .join(' ') || undefined
      }
    >
      <th scope="row" title={field.definitionId}>
        <div className="param-name-head">
          <span>{name}</span>
          {field.description ? (
            <Button
              variant="ghost"
              size="sm"
              className="help-toggle"
              icon={<CircleQuestionMark size={iconSize.inline} />}
              aria-label={t('editor.container.help', { name })}
              aria-expanded={helpOpen}
              aria-controls={helpId}
              onClick={() => setHelpOpen(!helpOpen)}
            />
          ) : null}
        </div>
        <small>{field.kind ? t(editorValueKindKeys[field.kind]) : field.elementKind}</small>
        {field.linkedEdit
          ? (() => {
              const linkedKey = LINKED_EDIT_KIND_KEY[field.linkedEdit.kind];
              return linkedKey ? (
                <p className="field-help" data-copy-role="standing" data-copy-key={linkedKey}>
                  {t(linkedKey)}
                </p>
              ) : null;
            })()
          : null}
        {field.description ? (
          <p id={helpId} className="field-help" data-copy-role="help-detail" hidden={!helpOpen}>
            {text(field.description)}
          </p>
        ) : null}
      </th>
      <td className="param-value-cell">
        <div className="value-cell">
          {cell}
          {alternate ? (
            <small className="mono" title={alternate}>
              {alternate}
            </small>
          ) : null}
        </div>
        {invalid ? (
          <div id={errorId} className="field-error">
            {rejection ? <p>{text(rejection)}</p> : null}
            {!rejection && outOfRange ? (
              <p>
                {t('editor.objects.outOfRange', {
                  minimum: field.minimum ?? '−∞',
                  maximum: field.maximum ?? '+∞',
                })}
              </p>
            ) : null}
            {errors.map((error, index) => (
              <p key={`${error.code}-${index}`}>
                {error.code} · {text(error.message)}
              </p>
            ))}
          </div>
        ) : null}
      </td>
      <td className="mono secondary param-cell-nowrap" title={field.unit ?? undefined}>
        {field.unit ?? ''}
      </td>
      <td
        className="mono secondary param-default-cell"
        title={field.defaultValue?.lexeme ?? undefined}
      >
        {field.defaultValue?.lexeme ?? ''}
      </td>
      <td className="mono secondary param-cell-nowrap" title={rangeText || undefined}>
        {rangeText}
      </td>
      <td className="mono secondary param-cell-nowrap" title={multiplicityText}>
        {multiplicityText}
      </td>
      <td className="parameter-status">
        {staged || problemText.length > 0 || warnings.length > 0 || modified || nonDefault ? (
          <div className="parameter-status-stack">
            {staged ? (
              <div className="parameter-status-primary">
                <Button
                  variant="secondary"
                  size="sm"
                  className="param-apply-btn"
                  disabled={Boolean(c.busy)}
                  disabledReason={c.busy ? text(c.busy) : undefined}
                  onClick={apply}
                >
                  {t('action.applyParameter')}
                </Button>
                <Badge tone="warning" className="status-unapplied">
                  {t('editor.container.unapplied')}
                </Badge>
              </div>
            ) : null}
            {problemText.length > 0 || warnings.length > 0 || modified || nonDefault ? (
              <div className="parameter-status-badges">
                {problemText.length ? (
                  <Badge
                    tone="error"
                    className="status-error"
                    icon={<CircleX size={iconSize.inline} />}
                    title={problemText.join('\n')}
                  >
                    {t('editor.severity.error')}
                  </Badge>
                ) : null}
                {warnings.length ? (
                  <Badge
                    tone="warning"
                    className="status-warning"
                    icon={<TriangleAlert size={iconSize.inline} />}
                    title={warnings
                      .map((issue) => `${issue.code} · ${text(issue.message)}`)
                      .join('\n')}
                  >
                    {t('editor.severity.warning')}
                  </Badge>
                ) : null}
                {modified ? <Badge tone="info">{t('editor.container.modified')}</Badge> : null}
                {nonDefault ? (
                  <Badge tone="neutral">{t('editor.container.nonDefault')}</Badge>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
      </td>
    </tr>
  );
  if (!editable) return row;
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>{row}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content className="menu-popup" loop>
          {staged ? (
            <>
              <ContextMenu.Item className="menu-item" onSelect={apply}>
                <span>{t('action.applyParameter')}</span>
              </ContextMenu.Item>
              <ContextMenu.Item
                className="menu-item"
                onSelect={() => c.discardChanges(field.fieldId)}
              >
                <span>{t('editor.container.revert')}</span>
              </ContextMenu.Item>
              <ContextMenu.Separator />
            </>
          ) : null}
          {field.kind === 'reference' ? (
            <ContextMenu.Item
              className="menu-item"
              onSelect={() => stageReference({ state: 'absent' })}
            >
              <span>{t('editor.objects.removeReference')}</span>
            </ContextMenu.Item>
          ) : (
            <>
              {field.defaultValue ? (
                <ContextMenu.Item
                  className="menu-item"
                  onSelect={() => stageValue({ state: 'explicit', value: field.defaultValue! })}
                >
                  <span>{t('editor.objects.useDefault')}</span>
                </ContextMenu.Item>
              ) : null}
              <ContextMenu.Item
                className="menu-item"
                onSelect={() => stageValue({ state: 'absent' })}
              >
                <span>{t('editor.objects.removeValue')}</span>
              </ContextMenu.Item>
            </>
          )}
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}
