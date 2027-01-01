import { useLayoutEffect, useMemo, useRef, useState, Fragment } from 'react';
import type { CSSProperties } from 'react';
import { Lock, TriangleAlert } from 'lucide-react';
import { useLocale, type I18nKey } from '../../i18n';
import type { Workbench } from '../../app/useWorkbench';
import type { ObjectProjection } from '../../ipc/types';
import { Badge, Banner, Button, FilterBar, PageHeader, Section } from '../../shared/ui';
import { buildCanMatrix, buildStackNodes, type OverviewStackModule } from './canOverview';
import { iconSize } from '../../shared/ui/icons';
import { objectRoleClass } from '../project/objectRole';
import { groupedObjectTree, moduleLabel, multiplicity } from '../project/projectGroups';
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
import { ParameterCardList } from './ParameterCardList';
import {
  alternateBase,
  formatSourceRoleHint,
  isLockReasonRedundantWithScope,
  outsideRange,
  parseInteger,
  resolveObjectEditLock,
  stagedField,
} from './fieldMetadata';
import { Tabs, tabPanelProps } from '../project/Tabs';
import { profileLabel } from '../../shared/ui/labels';
import { EmptyState } from '../../shared/ui/Primitives';
import {
  findModuleRootObjects,
  indexProjection,
  LIN_ARCH_MODULES,
  parentInstanceDefinitionOptions,
} from '../views/model';

export { alternateBase, outsideRange, parseInteger, stagedField };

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
  const { t, text } = useLocale();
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
  const objectSource = c.projection.sources?.find((entry) => entry.sourceId === object.sourceId);
  const objectLock = selected.length === 1 ? resolveObjectEditLock(object, objectSource) : null;
  const sourceRoleLabel = formatSourceRoleHint(objectSource?.roleHint, t);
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
      {objectLock ? (
        <div
          className="container-lock-notice"
          data-lock-scope={objectLock.scope}
          data-lock-reason={objectLock.reason ?? 'legacy'}
        >
          <span className="param-lock-scope">
            <Lock size={12} aria-hidden="true" />
            <span>{t(objectLock.scopeLabelKey)}</span>
          </span>
          <span className="param-lock-reason">
            {objectLock.reasonLabelKey && objectLock.reasonDetailKey ? (
              isLockReasonRedundantWithScope(objectLock) ? (
                t(objectLock.reasonDetailKey)
              ) : (
                <>
                  <strong>{t(objectLock.reasonLabelKey)}</strong>
                  {' · '}
                  {t(objectLock.reasonDetailKey)}
                </>
              )
            ) : objectLock.fallbackReason ? (
              text(objectLock.fallbackReason)
            ) : (
              t('editor.objects.noCapability')
            )}
          </span>
          {sourceRoleLabel && objectSource?.roleHint ? (
            <Badge
              tone="info"
              emphasis="inline"
              icon={null}
              className="container-source-role"
              data-source-role-hint={objectSource.roleHint}
              title={objectSource.roleHint}
            >
              {sourceRoleLabel}
            </Badge>
          ) : null}
          {objectLock.editableHint ? (
            <span className="param-lock-hint" data-editable-hint={objectLock.editableHint}>
              <span className="param-lock-hint-label">{t('editor.lock.editableWhere')}</span>
              <span className="mono param-lock-hint-path" title={objectLock.editableHint}>
                {objectLock.editableHint}
              </span>
            </span>
          ) : null}
        </div>
      ) : null}
      {selected.length === 1 ? (
        <ChildContainers controller={c} object={object} marks={marks} />
      ) : null}
      <ParameterCardList controller={c} objects={selected} />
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
