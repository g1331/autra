import { Tooltip, Badge, Button, Banner, PageHeader, FilterBar, Section } from '../../shared/ui';
import { useCallback, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  ArrowRight,
  ChevronDown,
  CircleCheck,
  Download,
  FileUp,
  FolderTree,
  GitFork,
  X,
} from 'lucide-react';
import { ContextMenu } from 'radix-ui';
import { useLocale } from '../../i18n';
import type { SchedFocusRequest, SchedFocusTab } from '../../app/shellState';
import type { Workbench } from '../../app/useWorkbench';
import { groupedObjectTree } from '../project/projectGroups';
import { useObjectMarks } from '../editing/ObjectMarks';
import { Dialog } from '../../shared/ui/Dialog';
import { CollapsiblePanel, HelpHint } from '../../shared/ui/Primitives';
import { usePersistedCollapse } from '../../shared/ui/usePersistedCollapse';
import { workspaceTitle, targetLabel } from '../../shared/ui/labels';
import { labelFromPath } from '../../shared/ui/forms';
import { iconSize } from '../../shared/ui/icons';
import { BatchBar } from '../editing/ObjectEditor';
import { LinChannelPickerDialog } from './LinChannelPickerDialog';
import { MiddleEllipsisText } from './MiddleEllipsisText';
import { lastNonEmptyPathSegment } from './middleEllipsis';
import { ModuleObjectPickerDialog } from './ModuleObjectPickerDialog';
import type { ObjectProjection } from '../../ipc/types';
import {
  DELIVERED_ARCH_MODULES,
  LIN_ARCH_MODULES,
  buildArchitectureModel,
  buildCommunicationModel,
  buildDiagnosticsModel,
  buildNetworkManagementModel,
  buildSchedulingModel,
  detectInferredLsduR,
  executeModuleNavigation,
  findModuleRootObjects,
  resolveLinChannelTarget,
  resolveModuleNavigation,
  shortPathName,
} from './model';
import type { ArchModuleNode, ArchSwcCard, LinChannelChoice } from './model';

const ARCH_GUIDE_EXPANDED_KEY = 'autra.arch.guideExpanded';
const ARCH_MODULE_SCOPE_KEY = 'autra.arch.moduleScope';
type ArchModuleScope = 'all' | 'configured';

function readPersistedModuleScope(): ArchModuleScope {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return 'all';
    const saved = window.localStorage.getItem(ARCH_MODULE_SCOPE_KEY);
    return saved === 'configured' ? 'configured' : 'all';
  } catch {
    return 'all';
  }
}

function writePersistedModuleScope(scope: ArchModuleScope): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(ARCH_MODULE_SCOPE_KEY, scope);
  } catch {
    // Ignore storage quota or privacy mode errors.
  }
}

type SvgConnector = { id: string; d: string };

function ArchModuleCard({
  mod,
  metric,
  wide,
  companionTag,
  canHover,
  isUnconfigured,
  cardClass,
  accessibleTitle,
  tooltipLabel,
  statusNode,
  remeasureKey,
  onHoverEnter,
  onHoverMove,
  onHoverLeave,
  onFocus,
  onBlur,
  onActivate,
  menuItems,
}: {
  mod: ArchModuleNode;
  metric: string;
  wide?: boolean;
  companionTag?: string;
  canHover: boolean;
  isUnconfigured: boolean;
  cardClass: string;
  accessibleTitle: string;
  tooltipLabel: string;
  statusNode: ReactNode;
  remeasureKey: string;
  onHoverEnter?: () => void;
  onHoverMove?: () => void;
  onHoverLeave?: () => void;
  onFocus?: () => void;
  onBlur?: () => void;
  onActivate: () => void;
  menuItems: ReactNode | null;
}) {
  const [nameTruncated, setNameTruncated] = useState(false);

  const button = (
    <Button
      variant="ghost"
      size="sm"
      className={cardClass}
      data-mod={mod.id}
      data-present={mod.present ? 'true' : 'false'}
      data-config-state={mod.configState}
      data-companion={companionTag ? 'true' : undefined}
      data-role={mod.planned || isUnconfigured ? undefined : mod.role}
      aria-label={accessibleTitle}
      title={nameTruncated ? undefined : accessibleTitle}
      // A stationary pointer can enter a card as the workspace replaces the welcome screen.
      onMouseEnter={canHover && !isUnconfigured ? onHoverEnter : undefined}
      onMouseMove={canHover && isUnconfigured ? onHoverMove : undefined}
      onMouseLeave={canHover ? onHoverLeave : undefined}
      onFocus={canHover ? onFocus : undefined}
      onBlur={canHover ? onBlur : undefined}
      onClick={onActivate}
    >
      {wide ? (
        <>
          <span className="mod-wide-group">
            <MiddleEllipsisText
              text={mod.label}
              className="mod-name"
              remeasureKey={remeasureKey}
              onTruncatedChange={setNameTruncated}
            />
            {metric ? (
              <span className="mod-metric mono" title={metric}>
                {metric}
              </span>
            ) : null}
          </span>
          {statusNode}
        </>
      ) : (
        <>
          <span className="mod-head">
            <MiddleEllipsisText
              text={mod.label}
              className="mod-name"
              remeasureKey={remeasureKey}
              onTruncatedChange={setNameTruncated}
            />
            <span className="mod-head-right">{statusNode}</span>
          </span>
          {companionTag ? (
            <span className="mod-companion-row">
              <span className="companion-tag mono" title={companionTag}>
                {companionTag}
              </span>
            </span>
          ) : null}
          <span className="mod-metric mono" title={metric}>
            {metric}
          </span>
        </>
      )}
    </Button>
  );

  if (mod.planned || !menuItems) {
    return (
      <Tooltip label={tooltipLabel} disabled={!nameTruncated}>
        {button}
      </Tooltip>
    );
  }

  return (
    <ContextMenu.Root>
      <Tooltip label={tooltipLabel} disabled={!nameTruncated}>
        <ContextMenu.Trigger asChild>{button}</ContextMenu.Trigger>
      </Tooltip>
      <ContextMenu.Portal>
        <ContextMenu.Content className="menu-popup">{menuItems}</ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}

function ArchSwcCardButton({
  swc,
  isSelected,
  hoverClass,
  metricText,
  errorText,
  statusOkText,
  remeasureKey,
  onHoverEnter,
  onHoverLeave,
  onFocus,
  onBlur,
  onClick,
  menuItems,
}: {
  swc: ArchSwcCard;
  isSelected: boolean;
  hoverClass: string;
  metricText: string;
  errorText: string | null;
  statusOkText: string;
  remeasureKey: string;
  onHoverEnter: () => void;
  onHoverLeave: () => void;
  onFocus: () => void;
  onBlur: () => void;
  onClick: () => void;
  menuItems: ReactNode;
}) {
  const [nameTruncated, setNameTruncated] = useState(false);
  const [typeTruncated, setTypeTruncated] = useState(false);
  const primaryName = lastNonEmptyPathSegment(swc.instancePath) ?? swc.name;
  const rawTypePath = swc.typePath?.trim() || null;
  const secondaryPath = rawTypePath && rawTypePath !== primaryName ? rawTypePath : null;
  const isTruncated = nameTruncated || typeTruncated;

  const accessibleLabel = [primaryName, secondaryPath, errorText, metricText]
    .filter(Boolean)
    .join(' · ');
  const tooltipLabel = [swc.instancePath ?? primaryName, secondaryPath, errorText, metricText]
    .filter(Boolean)
    .join('\n');

  const cardBtn = (
    <Button
      variant="ghost"
      size="sm"
      aria-pressed={isSelected}
      aria-label={accessibleLabel}
      title={isTruncated ? undefined : accessibleLabel}
      className={`mod-card${secondaryPath ? ' has-type-line' : ''}${hoverClass}${isSelected ? ' is-selected' : ''}`}
      data-mod={swc.id}
      data-swc-instance={swc.instancePath ?? undefined}
      data-role="purple"
      onMouseEnter={onHoverEnter}
      onMouseLeave={onHoverLeave}
      onFocus={onFocus}
      onBlur={onBlur}
      onClick={onClick}
    >
      <span className="mod-head">
        <MiddleEllipsisText
          text={primaryName}
          className="mod-name"
          remeasureKey={remeasureKey}
          onTruncatedChange={setNameTruncated}
        />
        <span className="mod-head-right">
          {errorText ? (
            <Badge tone="error" emphasis="inline" title={errorText} aria-label={errorText}>
              {errorText}
            </Badge>
          ) : (
            <Badge
              tone="success"
              className="status-icon-ok"
              title={statusOkText}
              aria-label={statusOkText}
              icon={<CircleCheck size={13} />}
            />
          )}
        </span>
      </span>
      {secondaryPath ? (
        <MiddleEllipsisText
          text={secondaryPath}
          className="mod-type-path mono"
          remeasureKey={remeasureKey}
          onTruncatedChange={setTypeTruncated}
        />
      ) : null}
      <span className="mod-metric mono" title={metricText}>
        {metricText}
      </span>
    </Button>
  );

  return (
    <ContextMenu.Root>
      <Tooltip label={tooltipLabel} disabled={!isTruncated}>
        <ContextMenu.Trigger asChild>{cardBtn}</ContextMenu.Trigger>
      </Tooltip>
      <ContextMenu.Portal>
        <ContextMenu.Content className="menu-popup">{menuItems}</ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}

export function ArchitectureCanvas({ controller: c }: { controller: Workbench }) {
  const { t, text } = useLocale();
  const guidePanelId = useId();
  const guide = usePersistedCollapse(ARCH_GUIDE_EXPANDED_KEY, true);
  const [moduleScope, setModuleScopeState] = useState<ArchModuleScope>(readPersistedModuleScope);
  const setModuleScope = (next: ArchModuleScope) => {
    setModuleScopeState(next);
    writePersistedModuleScope(next);
  };
  const [hoveredMod, setHoveredMod] = useState<string | null>(null);
  const [focusedMod, setFocusedMod] = useState<string | null>(null);
  const [selectedSwcId, setSelectedSwcId] = useState<string | null>(null);
  const [instancePicker, setInstancePicker] = useState<{
    swc: ArchSwcCard;
    targetTab: SchedFocusTab;
    instances: { path: string; composition: string }[];
  } | null>(null);
  const [linChannelPicker, setLinChannelPicker] = useState<{
    moduleId: string;
    targetSubTab: 'frames' | 'schedules';
    channels: LinChannelChoice[];
  } | null>(null);
  const [moduleObjectPicker, setModuleObjectPicker] = useState<{
    moduleId: string;
    candidates: ObjectProjection[];
  } | null>(null);
  const [connectors, setConnectors] = useState<SvgConnector[]>([]);
  const [svgSize, setSvgSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });
  const canvasRef = useRef<HTMLDivElement | null>(null);

  const fingerprint = c.projection?.inputFingerprint ?? null;
  const [appliedFingerprint, setAppliedFingerprint] = useState<string | null>(fingerprint);
  if (fingerprint !== appliedFingerprint) {
    setAppliedFingerprint(fingerprint);
    setHoveredMod(null);
    setFocusedMod(null);
    setSelectedSwcId(null);
    setInstancePicker(null);
    setLinChannelPicker(null);
    setModuleObjectPicker(null);
    setConnectors([]);
  }

  const tree = useMemo(() => groupedObjectTree(c.projection?.objects ?? []), [c.projection]);
  const marks = useObjectMarks(c, tree);

  const comm = useMemo(
    () =>
      buildCommunicationModel(
        c.projection,
        c.integrationInspection,
        c.changes,
        marks,
        c.savedValues,
      ),
    [c.projection, c.integrationInspection, c.changes, marks, c.savedValues],
  );
  const diag = useMemo(
    () => buildDiagnosticsModel(c.projection, c.integrationInspection, c.changes),
    [c.projection, c.integrationInspection, c.changes],
  );
  const sched = useMemo(
    () => buildSchedulingModel(c.projection, c.integrationInspection, c.changes, comm, diag),
    [c.projection, c.integrationInspection, c.changes, comm, diag],
  );
  const nm = useMemo(
    () => buildNetworkManagementModel(c.projection, c.integrationInspection, c.changes, comm, diag),
    [c.projection, c.integrationInspection, c.changes, comm, diag],
  );
  const arch = useMemo(
    () =>
      buildArchitectureModel(
        c.projection,
        tree,
        marks,
        c.integrationInspection,
        comm,
        diag,
        sched,
        c.changes,
        nm,
        c.assemblyProjection,
        c.linProjection,
        c.linProjectionStatus,
      ),
    [
      c.projection,
      tree,
      marks,
      c.integrationInspection,
      comm,
      diag,
      sched,
      c.changes,
      nm,
      c.assemblyProjection,
      c.linProjection,
      c.linProjectionStatus,
    ],
  );

  const activeMod = hoveredMod ?? focusedMod;
  const activePath = activeMod ? (arch.paths[activeMod] ?? null) : null;
  const activeNodes = useMemo(() => new Set(activePath?.nodes ?? []), [activePath]);

  const recomputeConnectors = useCallback(() => {
    const wrap = canvasRef.current;
    if (!wrap) return;
    const rect = wrap.getBoundingClientRect();
    const width = Math.max(rect.width, wrap.scrollWidth);
    const height = Math.max(rect.height, wrap.scrollHeight);
    setSvgSize({ width, height });
    if (!activePath?.edges.length) {
      setConnectors([]);
      return;
    }
    const next: SvgConnector[] = [];
    for (const [fromId, toId] of activePath.edges) {
      const a = wrap.querySelector<HTMLElement>(`.mod-card[data-mod="${CSS.escape(fromId)}"]`);
      const b = wrap.querySelector<HTMLElement>(`.mod-card[data-mod="${CSS.escape(toId)}"]`);
      if (!a || !b) continue;
      const ra = a.getBoundingClientRect();
      const rb = b.getBoundingClientRect();
      const sameRow = Math.abs(ra.top - rb.top) < Math.min(ra.height, rb.height) * 0.6;
      let d: string;
      if (sameRow) {
        const leftToRight = ra.left <= rb.left;
        const x1 = (leftToRight ? ra.right : ra.left) - rect.left;
        const x2 = (leftToRight ? rb.left : rb.right) - rect.left;
        const y1 = ra.top + ra.height / 2 - rect.top;
        const y2 = rb.top + rb.height / 2 - rect.top;
        d = `M ${x1.toFixed(1)} ${y1.toFixed(1)} L ${x2.toFixed(1)} ${y2.toFixed(1)}`;
      } else {
        const downward = ra.top < rb.top;
        const x1 = ra.left + ra.width / 2 - rect.left;
        const y1 = (downward ? ra.bottom : ra.top) - rect.top;
        const x2 = rb.left + rb.width / 2 - rect.left;
        const y2 = (downward ? rb.top : rb.bottom) - rect.top;
        const midY = (y1 + y2) / 2;
        d = `M ${x1.toFixed(1)} ${y1.toFixed(1)} L ${x1.toFixed(1)} ${midY.toFixed(1)} L ${x2.toFixed(1)} ${midY.toFixed(1)} L ${x2.toFixed(1)} ${y2.toFixed(1)}`;
      }
      next.push({ id: `${fromId}->${toId}`, d });
    }
    setConnectors(next);
  }, [activePath]);

  const hasProjection = Boolean(c.projection);

  const localeKey = t('editor.arch.title');

  useLayoutEffect(() => {
    recomputeConnectors();
    const wrap = canvasRef.current;
    if (!wrap) return;
    const ro =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => recomputeConnectors())
        : null;
    ro?.observe(wrap);
    if (wrap.parentElement) ro?.observe(wrap.parentElement);
    window.addEventListener('resize', recomputeConnectors);
    let cancelled = false;
    const fonts = typeof document !== 'undefined' ? document.fonts : undefined;
    const handleFonts = () => {
      if (!cancelled) recomputeConnectors();
    };
    fonts?.ready?.then(handleFonts).catch(() => {});
    fonts?.addEventListener?.('loadingdone', handleFonts);
    return () => {
      cancelled = true;
      ro?.disconnect();
      window.removeEventListener('resize', recomputeConnectors);
      fonts?.removeEventListener?.('loadingdone', handleFonts);
    };
  }, [
    recomputeConnectors,
    hasProjection,
    c.treeVisible,
    c.inspectorVisible,
    moduleScope,
    guide.expanded,
    localeKey,
  ]);

  const sourceNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const src of c.projection?.sources ?? []) {
      map.set(src.sourceId, labelFromPath(src.path));
    }
    return map;
  }, [c.projection]);

  const openModuleInTree = (mod: ArchModuleNode | { objectId: string | null; id?: string }) => {
    if ('id' in mod && mod.id) {
      const roots = findModuleRootObjects(c.projection, mod.id);
      if (roots.length > 1) {
        c.setPlannedModuleHelp(null);
        setModuleObjectPicker({ moduleId: mod.id, candidates: roots });
        return;
      }
      if (roots.length === 1) {
        c.setPlannedModuleHelp(null);
        c.setUnconfiguredModuleHint?.(null);
        if (c.treeFilter) c.setTreeFilter('');
        void c.selectObject(roots[0].objectId);
        return;
      }
      if (mod.id === 'LSduR') {
        const inferred = detectInferredLsduR(
          c.projection,
          c.integrationInspection,
          comm.channels[0]?.id,
        );
        if (inferred.inferred) {
          executeModuleNavigation(
            c,
            {
              kind: 'unconfigured',
              hint: {
                moduleId: 'LSduR',
                reason: 'inferred',
                inferredFrom: inferred.evidence,
                suggestedTargets: inferred.upstreams,
              },
            },
            { translate: (key) => t(key) },
          );
          return;
        }
      }
    }
    if (mod.objectId) {
      c.setPlannedModuleHelp(null);
      c.setUnconfiguredModuleHint?.(null);
      if (c.treeFilter) c.setTreeFilter('');
      void c.selectObject(mod.objectId);
    } else if ('id' in mod && mod.id) {
      executeModuleNavigation(
        c,
        {
          kind: 'unconfigured',
          hint: { moduleId: mod.id, reason: 'notConfigured' },
        },
        { translate: (key) => t(key) },
      );
    } else {
      c.setPlannedModuleHelp(null);
      c.openDocument({ kind: 'configuration' });
    }
  };

  const openModuleReferences = (objectId: string | null) => {
    c.setPlannedModuleHelp(null);
    if (objectId) {
      c.setUnconfiguredModuleHint?.(null);
      if (c.treeFilter) c.setTreeFilter('');
      void c.selectObject(objectId);
    }
    c.setInspectorTab('references');
    c.setInspectorVisible(true);
  };

  const navigateToScheduling = (focus: SchedFocusRequest) => {
    c.setPlannedModuleHelp(null);
    c.setUnconfiguredModuleHint?.(null);
    const enriched: SchedFocusRequest = {
      ...focus,
      revision: focus.revision ?? c.projection?.inputFingerprint,
    };
    if (typeof c.focusScheduling === 'function') {
      c.focusScheduling(enriched);
    } else {
      c.setSchedFocus?.(enriched);
      c.openDocument({ kind: 'scheduling' });
    }
  };

  const resolveInstancesForSwc = (swc: ArchSwcCard): { path: string; composition: string }[] => {
    if (swc.instancePath) {
      const match = c.assemblyProjection?.instances.find((i) => i.path === swc.instancePath);
      return [
        {
          path: swc.instancePath,
          composition:
            match?.composition ??
            swc.compositionPath ??
            (swc.instancePath.includes('/')
              ? swc.instancePath.slice(0, swc.instancePath.lastIndexOf('/'))
              : ''),
        },
      ];
    }
    if (swc.typePath && c.assemblyProjection) {
      return c.assemblyProjection.instances
        .filter((i) => i.typePath === swc.typePath)
        .map((i) => ({ path: i.path, composition: i.composition }));
    }
    return (swc.instancePaths ?? []).map((p) => ({
      path: p,
      composition: p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '',
    }));
  };

  const openSwcTarget = (swc: ArchSwcCard, targetTab: SchedFocusTab) => {
    setSelectedSwcId(swc.id);
    const instances = resolveInstancesForSwc(swc);
    if (swc.instancePath) {
      navigateToScheduling({
        tab: targetTab,
        instancePath: swc.instancePath,
        composition: instances[0]?.composition || undefined,
      });
      return;
    }
    // Type-only card with multiple instances: never pick the first silently.
    if (instances.length > 1) {
      setInstancePicker({ swc, targetTab, instances });
      return;
    }
    if (instances.length === 1) {
      navigateToScheduling({
        tab: targetTab,
        instancePath: instances[0].path,
        composition: instances[0].composition || undefined,
      });
      return;
    }
    navigateToScheduling({
      tab: targetTab,
      typePath: swc.typePath ?? undefined,
    });
  };

  const selectedSwc = useMemo(
    () => arch.swcs.find((s) => s.id === selectedSwcId) ?? null,
    [arch.swcs, selectedSwcId],
  );

  const activateModule = (mod: ArchModuleNode) => {
    const target = resolveModuleNavigation(
      {
        moduleId: mod.id,
        targetView: mod.targetView,
        targetChannel: mod.targetChannel,
        targetCommSubTab: mod.targetCommSubTab,
        targetDiagTab: mod.targetDiagTab,
        plannedDescKey: mod.plannedDescKey,
      },
      {
        projection: c.projection,
        inspection: c.integrationInspection,
        linProjection: c.linProjection,
        linProjectionStatus: c.linProjectionStatus,
        firstCanChannelId: comm.channels[0]?.id,
      },
    );
    executeModuleNavigation(c, target, {
      translate: (key) => t(key),
      onPickLinChannel: (picker) => {
        setLinChannelPicker({
          moduleId: picker.moduleId,
          targetSubTab: picker.targetSubTab,
          channels: picker.channels,
        });
      },
      onPickModuleObject: (picker) => {
        setModuleObjectPicker({
          moduleId: picker.moduleId,
          candidates: picker.candidates,
        });
      },
    });
  };

  const hoverClass = (modId: string) => {
    if (!activePath) return '';
    if (activeMod === modId) return ' path-origin';
    if (activeNodes.has(modId)) return ' path-active';
    return '';
  };

  const renderStatus = (mod: ArchModuleNode) => {
    if (mod.planned) {
      if (!mod.plannedTag) return null;
      const badgeLabel =
        mod.plannedTag === 'planned' ? t('editor.arch.plannedShortTag') : mod.plannedTag;
      return <Badge tone="neutral">{badgeLabel}</Badge>;
    }
    if (mod.errors > 0) {
      const fullTooltip =
        mod.warnings > 0
          ? `${t('editor.arch.errorsShort', { count: mod.errors })} · ${t('editor.arch.warningsShort', { count: mod.warnings })}`
          : t('editor.arch.errorsShort', { count: mod.errors });
      return (
        <Badge tone="error" emphasis="inline" title={fullTooltip} aria-label={fullTooltip}>
          {t('editor.arch.errorsShort', { count: mod.errors })}
        </Badge>
      );
    }
    if (mod.warnings > 0) {
      const warnText = t('editor.arch.warningsShort', { count: mod.warnings });
      return (
        <Badge tone="warning" emphasis="inline" title={warnText} aria-label={warnText}>
          {warnText}
        </Badge>
      );
    }
    if (mod.configState === 'loading') {
      const label = t('editor.arch.loadingState');
      return <span className="status-dot muted" title={label} aria-label={label} />;
    }
    if (mod.configState === 'error') {
      const label = t('editor.arch.loadErrorState');
      return <span className="status-dot warning" title={label} aria-label={label} />;
    }
    if (mod.configState === 'inferred') {
      const label = t('editor.arch.inferredState');
      return <span className="status-dot muted" title={label} aria-label={label} />;
    }
    if (!mod.present && mod.id !== 'CDD') {
      const label = t('editor.arch.notConfigured');
      return <span className="status-dot muted" title={label} aria-label={label} />;
    }
    return (
      <Badge
        tone="success"
        className="status-icon-ok"
        title={t('editor.arch.statusOk')}
        aria-label={t('editor.arch.statusOk')}
        icon={<CircleCheck size={13} />}
      />
    );
  };

  const statusFallbackMetric = (mod: ArchModuleNode): string => {
    if (mod.configState === 'loading') return t('editor.arch.loadingState');
    if (mod.configState === 'error') return t('editor.arch.loadErrorState');
    return t('editor.arch.notConfigured');
  };

  const isModVisible = (modId: string): boolean => {
    const mod = arch.modules[modId];
    if (!mod) return false;
    if (moduleScope === 'all') return true;
    return (mod.present && mod.configState !== 'inferred') || mod.id === 'CDD';
  };
  const hasVisibleMod = (ids: readonly string[]) => ids.some((id) => isModVisible(id));

  const renderModuleCard = (
    modId: string,
    options?: { metricOverride?: string; wide?: boolean; companionTag?: string },
  ) => {
    const mod = arch.modules[modId];
    if (!mod || !isModVisible(modId)) return null;
    const metric = options?.metricOverride ?? mod.metric;
    const canHover = !mod.planned && Boolean(arch.paths[modId]);
    const isUnconfigured = !mod.planned && !mod.present && mod.id !== 'CDD';
    const isUnconfiguredLin = isUnconfigured && LIN_ARCH_MODULES.has(mod.id);
    const cardClass = [
      'mod-card',
      mod.planned ? 'planned' : '',
      isUnconfigured ? 'is-unconfigured' : '',
      options?.wide ? 'wide-bar' : '',
      hoverClass(modId),
    ]
      .filter(Boolean)
      .join(' ');

    const accessibleTitle = isUnconfigured
      ? `${mod.label}${options?.companionTag ? ` (${options.companionTag})` : ''} · ${statusFallbackMetric(mod)}`
      : metric
        ? `${mod.label}${options?.companionTag ? ` (${options.companionTag})` : ''} · ${metric}`
        : mod.label;

    const issueSummary =
      mod.errors > 0
        ? mod.warnings > 0
          ? `${t('editor.arch.errorsShort', { count: mod.errors })} · ${t('editor.arch.warningsShort', { count: mod.warnings })}`
          : t('editor.arch.errorsShort', { count: mod.errors })
        : mod.warnings > 0
          ? t('editor.arch.warningsShort', { count: mod.warnings })
          : null;

    const tooltipLabel = [
      options?.companionTag ? `${mod.label} (${options.companionTag})` : mod.label,
      issueSummary,
      isUnconfigured ? statusFallbackMetric(mod) : metric,
    ]
      .filter(Boolean)
      .join('\n');

    const menuItems = mod.planned ? null : (
      <>
        <ContextMenu.Item className="menu-item" onSelect={() => activateModule(mod)}>
          <span>{t('editor.arch.openBusinessView')}</span>
        </ContextMenu.Item>
        {isUnconfiguredLin && c.openLdfImport ? (
          <ContextMenu.Item className="menu-item" onSelect={() => c.openLdfImport?.()}>
            <span>{t('action.importLdf')}</span>
          </ContextMenu.Item>
        ) : null}
        <ContextMenu.Item className="menu-item" onSelect={() => openModuleInTree(mod)}>
          <span>{t('editor.arch.openInEcucTree')}</span>
        </ContextMenu.Item>
        {mod.objectId ? (
          <ContextMenu.Item
            className="menu-item"
            onSelect={() => openModuleReferences(mod.objectId)}
          >
            <span>{t('editor.arch.inspectReferences')}</span>
          </ContextMenu.Item>
        ) : null}
      </>
    );

    return (
      <ArchModuleCard
        key={modId}
        mod={mod}
        metric={metric}
        wide={options?.wide}
        companionTag={options?.companionTag}
        canHover={canHover}
        isUnconfigured={isUnconfigured}
        cardClass={cardClass}
        accessibleTitle={accessibleTitle}
        tooltipLabel={tooltipLabel}
        statusNode={renderStatus(mod)}
        remeasureKey={localeKey}
        onHoverEnter={() => setHoveredMod(modId)}
        onHoverMove={() => setHoveredMod(modId)}
        onHoverLeave={() => setHoveredMod((prev) => (prev === modId ? null : prev))}
        onFocus={() => setFocusedMod(modId)}
        onBlur={() => setFocusedMod((prev) => (prev === modId ? null : prev))}
        onActivate={() => activateModule(mod)}
        menuItems={menuItems}
      />
    );
  };

  if (!c.projection) {
    return (
      <div className="document-page stage-fluid">
        <Banner>{t('editor.tree.loading')}</Banner>
      </div>
    );
  }

  const projectName = workspaceTitle(c);
  const canExportDbc = !c.disabled && Boolean(c.workspace);
  const importReason = c.actionReason('create');
  const hoveredSwc = arch.swcs.find((s) => s.id === activeMod);
  const flowLabel = activePath
    ? t(activePath.labelKey, { name: hoveredSwc?.name ?? activeMod ?? '' })
    : t('editor.arch.flowIdle');

  const tb = c.testbenchSnapshot;
  const hostStatusText =
    tb?.freshness === 'stale'
      ? t('editor.arch.hostStale')
      : tb?.state === 'running'
        ? t('editor.arch.hostRunning')
        : tb?.freshness === 'fresh' || c.stages.build.state === 'done'
          ? t('editor.arch.hostBuilt')
          : c.stages.virtual.state === 'done'
            ? t('editor.arch.hostVerified')
            : c.stages.generate.state === 'done'
              ? t('editor.arch.hostGenerated')
              : t('editor.arch.hostReady');

  const commBusText =
    nm.hasCanSm && arch.modules.LinSM.present
      ? 'CAN / LIN'
      : arch.modules.LinSM.present && !nm.hasCanSm
        ? 'LIN'
        : nm.hasCanSm
          ? 'CAN'
          : 'CDD';

  const ioHwAbMetricText = arch.modules.IoHwAb.present
    ? arch.counts.ioLinkedDrivers.length > 0
      ? arch.counts.ioLinkedDrivers.join(' · ')
      : arch.counts.ioSignalCount > 0
        ? t('editor.arch.iohwabMetricSignals', { count: arch.counts.ioSignalCount })
        : t('editor.arch.iohwabMetricEmpty')
    : t('editor.arch.notConfigured');

  const totalDeliveredCount = DELIVERED_ARCH_MODULES.length;
  const configuredDeliveredCount = DELIVERED_ARCH_MODULES.filter((id) => {
    const mod = arch.modules[id];
    return Boolean(mod?.present && mod.configState !== 'inferred');
  }).length;

  const guideSteps = [
    {
      id: 'bus' as const,
      testId: 'arch-quick-comm',
      title: t('editor.arch.guideStepBus'),
      done: arch.summary.channels > 0 || arch.counts.hasLin,
      summary:
        arch.summary.channels > 0 || arch.counts.hasLin
          ? t('editor.arch.guideBusSummary', {
              channels: arch.summary.channels + arch.counts.linChannels,
              frames: arch.summary.frames + arch.counts.linFrames,
            })
          : t('editor.arch.guideBusEmpty'),
      onClick: () => {
        c.setPlannedModuleHelp(null);
        c.openDocument({ kind: 'communication' });
      },
    },
    {
      id: 'diag' as const,
      testId: 'arch-quick-diag',
      title: t('editor.arch.guideStepDiag'),
      done: arch.summary.dids > 0 || diag.dem.events.length > 0 || diag.nvm.blocks.length > 0,
      summary:
        arch.summary.dids > 0 || diag.dem.events.length > 0 || diag.nvm.blocks.length > 0
          ? t('editor.arch.guideDiagSummary', {
              dids: arch.summary.dids,
              dtcs: diag.dem.dtcCount,
            })
          : t('editor.arch.guideDiagEmpty'),
      onClick: () => {
        c.setPlannedModuleHelp(null);
        c.setDiagFocus({ tab: 'did' });
        c.openDocument({ kind: 'diagnostics' });
      },
    },
    {
      id: 'sched' as const,
      testId: 'arch-quick-sched',
      title: t('editor.arch.guideStepSched'),
      done: arch.swcs.length > 0 && arch.summary.tasks > 0,
      summary:
        arch.swcs.length > 0 || arch.summary.tasks > 0
          ? t('editor.arch.guideSchedSummary', {
              swcs: arch.swcs.length,
              tasks: arch.summary.tasks,
            })
          : t('editor.arch.guideSchedEmpty'),
      onClick: () => {
        navigateToScheduling({ tab: 'assembly' });
      },
    },
    {
      id: 'run' as const,
      testId: 'arch-quick-testbench',
      title: t('editor.arch.guideStepRun'),
      done:
        tb?.state === 'running' ||
        tb?.freshness === 'fresh' ||
        c.stages.build.state === 'done' ||
        c.stages.virtual.state === 'done',
      summary: hostStatusText,
      onClick: () => {
        c.setPlannedModuleHelp(null);
        c.openDocument({ kind: 'testbench' });
      },
    },
  ];
  const recommendedStep = guideSteps.find((step) => !step.done) ?? null;

  const systemIds = ['Os', 'EcuM', 'BswM', 'Det', 'Dem', 'FiM', 'Xcp', 'WdgM', 'WdgIf'] as const;
  const memoryIds = ['NvM', 'MemIf', 'Fee', 'MemAcc', 'Crc'] as const;
  const commCommonIds = ['Com', 'E2E', 'Dcm', 'PduR', 'LSduR', 'ComM', 'Nm'] as const;
  const commCanIds = ['CanSM', 'CanNm', 'OsekNm', 'CanTp', 'CanIf', 'CanTrcv'] as const;
  const commLinIds = ['LinSM', 'LinIf', 'LinTrcv'] as const;
  const mcalIds = ['Wdg', 'Gpt', 'Fls', 'Can', 'Lin', 'Dio', 'Adc', 'Pwm'] as const;
  const showCommCommon = hasVisibleMod(commCommonIds);
  const showCommCan = hasVisibleMod(commCanIds);
  const showCommLin = hasVisibleMod(commLinIds);
  const showMcal = hasVisibleMod(mcalIds);

  return (
    <div className="document-page stage-fluid arch-stage" data-testid="architecture-canvas">
      <PageHeader
        as="h1"
        title={`${projectName} · ${t('editor.arch.title')}`}
        meta={<Badge className="mono">{c.projection.release}</Badge>}
        subtitle={t('editor.arch.summary', {
          channels: arch.summary.channels,
          frames: t('editor.arch.unitFrame', { count: arch.summary.frames }),
          signals: t('editor.arch.unitSignal', { count: arch.summary.signals }),
          services: t('editor.arch.unitUdsService', { count: arch.summary.udsServices }),
          dids: t('editor.arch.unitDid', { count: arch.summary.dids }),
          tasks: t('editor.arch.unitSlot', { count: arch.summary.tasks }),
        })}
        actions={
          <>
            <Button
              icon={<FileUp size={iconSize.inline} aria-hidden="true" />}
              variant="ghost"
              size="sm"
              disabled={Boolean(importReason)}
              disabledReason={text(importReason)}
              onClick={() => c.openProjectEntry('dbc')}
            >
              <span>{t('action.importDbc')}</span>
            </Button>
            <Button
              icon={<Download size={iconSize.inline} aria-hidden="true" />}
              variant="ghost"
              size="sm"
              disabled={!canExportDbc}
              disabledReason={t(c.workspace ? 'shell.reason.backend' : 'shell.reason.noProject')}
              onClick={() => void c.previewExportDbc()}
            >
              <span>{t('action.exportDbc')}</span>
            </Button>
            <Button
              icon={<FolderTree size={iconSize.inline} aria-hidden="true" />}
              variant="ghost"
              size="sm"
              onClick={() => c.openDocument({ kind: 'configuration' })}
            >
              <span>{t('editor.views.ecucTree')}</span>
            </Button>
          </>
        }
      />

      {c.dbcPostCreateHandoff?.kind === 'no-rx-selected' ? (
        <Banner
          tone="info"
          className="arch-dbc-handoff-banner"
          data-testid="arch-dbc-handoff-banner"
        >
          <span>{t('editor.arch.dbcCreatedNotice')}</span>
          <span className="arch-dbc-handoff-actions">
            <Button
              variant="secondary"
              size="sm"
              data-testid="arch-dbc-open-comm-btn"
              icon={<ArrowRight size={iconSize.inline - 1} aria-hidden="true" />}
              onClick={() => {
                c.setDbcPostCreateHandoff?.(null);
                c.focusCommunication({ subTab: 'matrix' });
              }}
            >
              {c.dbcPostCreateHandoff.hasRxSignals
                ? t('editor.arch.selectRxSignal')
                : t('editor.arch.viewCommSignals')}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              icon={<X size={iconSize.inline - 2} aria-hidden="true" />}
              aria-label={t('action.close')}
              onClick={() => c.setDbcPostCreateHandoff?.(null)}
            />
          </span>
        </Banner>
      ) : null}

      <Section
        className="arch-guide-panel"
        aria-label={t('editor.arch.guideHeading')}
        data-testid="arch-quick-strip"
        data-collapsed={guide.collapsed ? 'true' : undefined}
      >
        <div className="arch-guide-head">
          <div className="arch-guide-head-left">
            <Button
              icon={
                <ChevronDown
                  size={iconSize.inline}
                  className="collapsible-chevron is-flip"
                  data-open={guide.expanded ? 'true' : 'false'}
                  aria-hidden="true"
                />
              }
              variant="ghost"
              size="sm"
              className="arch-guide-toggle"
              aria-expanded={guide.expanded}
              aria-controls={guidePanelId}
              data-testid="arch-guide-toggle"
              onClick={guide.toggle}
            >
              <span>{t('editor.arch.guideHeading')}</span>
            </Button>
            {guide.collapsed && recommendedStep ? (
              <Button
                icon={<ArrowRight size={12} aria-hidden="true" />}
                variant="ghost"
                size="sm"
                className="arch-guide-collapsed-next"
                onClick={recommendedStep.onClick}
              >
                <Badge tone="info">{t('editor.arch.guideNextBadge')}</Badge>
                <span>{recommendedStep.title}</span>
              </Button>
            ) : null}
          </div>
          <FilterBar
            className="arch-scope-toggle"
            role="group"
            aria-label={t('editor.arch.scopeLabel')}
            data-testid="arch-module-scope-toggle"
          >
            <Button
              variant="ghost"
              size="sm"
              aria-pressed={moduleScope === 'configured'}
              data-testid="arch-scope-configured"
              onClick={() => setModuleScope('configured')}
            >
              {t('editor.arch.scopeConfigured', {
                configured: configuredDeliveredCount,
                total: totalDeliveredCount,
              })}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              aria-pressed={moduleScope === 'all'}
              data-testid="arch-scope-all"
              onClick={() => setModuleScope('all')}
            >
              {t('editor.arch.scopeAll', { total: totalDeliveredCount })}
            </Button>
          </FilterBar>
        </div>
        <CollapsiblePanel open={guide.expanded} id={guidePanelId}>
          <div className="arch-guide-steps">
            {guideSteps.map((step, index) => {
              const isRecommended = recommendedStep?.id === step.id;
              return (
                <Button
                  key={step.id}
                  variant="ghost"
                  size="sm"
                  icon={
                    step.done ? (
                      <CircleCheck size={14} />
                    ) : (
                      <span className="mono">{index + 1}</span>
                    )
                  }
                  className={`arch-guide-step${step.done ? ' is-done' : ''}${isRecommended ? ' is-recommended' : ''}`}
                  data-testid={step.testId}
                  data-step-id={step.id}
                  data-recommended={isRecommended ? 'true' : 'false'}
                  data-done={step.done ? 'true' : 'false'}
                  onClick={step.onClick}
                >
                  <span className="arch-guide-step-head">
                    <span className="arch-guide-step-title" title={step.title}>
                      {step.title}
                    </span>
                    {isRecommended ? (
                      <Badge tone="info" data-testid="arch-guide-next-badge">
                        {t('editor.arch.guideNextBadge')}
                      </Badge>
                    ) : null}
                  </span>
                  <span className="arch-guide-step-sub mono" title={step.summary}>
                    {step.summary}
                  </span>
                </Button>
              );
            })}
          </div>
        </CollapsiblePanel>
      </Section>

      <Banner
        tone={activePath ? 'info' : 'neutral'}
        className="arch-flow-strip"
        data-testid="arch-flow-strip"
      >
        <div className="arch-flow-chain">
          <ArrowRight
            size={iconSize.inline}
            className={activePath ? 'arch-flow-icon is-active' : 'arch-flow-icon'}
            aria-hidden="true"
          />
          {activePath ? (
            <Tooltip label={flowLabel} openOnOverflow>
              <span
                className="arch-flow-text is-active"
                data-copy-role="data"
                data-copy-key={activePath.labelKey}
              >
                {flowLabel}
              </span>
            </Tooltip>
          ) : (
            <span
              className="arch-flow-text"
              data-copy-role="standing"
              data-copy-key="editor.arch.flowIdle"
            >
              {flowLabel}
            </span>
          )}
          {!activePath ? (
            <HelpHint
              label={t('editor.arch.flowHelpLabel')}
              content={t('editor.arch.flowHint')}
              testId="arch-flow-help"
            />
          ) : null}
        </div>
        <span
          className="arch-flow-legend mono"
          data-copy-role="standing"
          data-copy-key="editor.arch.legend"
        >
          {t('editor.arch.legend')}
        </span>
      </Banner>

      <div
        ref={canvasRef}
        className={`arch-canvas-wrap${activePath ? ' has-hover' : ''}`}
        data-testid="arch-canvas-wrap"
      >
        <svg
          className="arch-svg-overlay"
          width={svgSize.width || '100%'}
          height={svgSize.height || '100%'}
          viewBox={
            svgSize.width > 0 && svgSize.height > 0
              ? `0 0 ${svgSize.width} ${svgSize.height}`
              : undefined
          }
          aria-hidden="true"
        >
          {connectors.map((conn) => (
            <path
              key={conn.id}
              data-edge={conn.id}
              d={conn.d}
              fill="none"
              stroke="var(--accent-fg)"
              strokeWidth="2"
              strokeOpacity="0.65"
              strokeLinejoin="round"
            />
          ))}
        </svg>

        {/* LAYER 1: Application Layer (SWCs) */}
        <Section className="arch-layer" aria-label={t('editor.arch.layer.application')}>
          <div className="layer-label">
            <span className="layer-label-title">Application</span>
            <span className="layer-label-sub">{t('editor.arch.layer.application')}</span>
          </div>
          <div className="arch-app-body">
            <div className="arch-app-head" data-testid="arch-app-head">
              <div className="arch-app-head-left">
                {selectedSwc ? (
                  <>
                    <span
                      className="arch-swc-selection-label mono"
                      title={selectedSwc.instancePath ?? selectedSwc.name}
                    >
                      {selectedSwc.name}
                    </span>
                    <Button
                      variant="ghost"
                      size="sm"
                      data-testid="arch-swc-ctx-tasks"
                      onClick={() => openSwcTarget(selectedSwc, 'tasks')}
                    >
                      <span>{t('editor.sched.tab.tasks')}</span>
                    </Button>
                  </>
                ) : (
                  <span className="arch-app-head-summary mono">
                    {t('editor.arch.appLayerSummary', {
                      instances: arch.summary.swcs,
                      connectors: arch.summary.connectors,
                    })}
                  </span>
                )}
              </div>
              <Button
                icon={<GitFork size={12} aria-hidden="true" />}
                variant="ghost"
                size="sm"
                data-testid="arch-app-assembly-btn"
                onClick={() =>
                  selectedSwc
                    ? openSwcTarget(selectedSwc, 'assembly')
                    : navigateToScheduling({ tab: 'assembly' })
                }
                title={
                  selectedSwc
                    ? t('editor.arch.portAssemblyForSwc', { name: selectedSwc.name })
                    : t('editor.arch.portAssembly')
                }
              >
                <span>{t('editor.arch.portAssembly')}</span>
              </Button>
            </div>
            <div className="arch-row-cards">
              {arch.swcs.length ? (
                arch.swcs.map((swc) => {
                  const isSelected = selectedSwcId === swc.id;
                  const metricText = swc.periodMs
                    ? t('editor.arch.swcMetricPeriodic', {
                        count: swc.portCount,
                        periodMs: swc.periodMs,
                      })
                    : t('editor.arch.swcMetricPorts', { count: swc.portCount });
                  const swcErrorText =
                    swc.errors > 0 ? t('editor.arch.errorsShort', { count: swc.errors }) : null;
                  return (
                    <ArchSwcCardButton
                      key={swc.id}
                      swc={swc}
                      isSelected={isSelected}
                      hoverClass={hoverClass(swc.id)}
                      metricText={metricText}
                      errorText={swcErrorText}
                      statusOkText={t('editor.arch.statusOk')}
                      remeasureKey={localeKey}
                      onHoverEnter={() => setHoveredMod(swc.id)}
                      onHoverLeave={() => setHoveredMod((prev) => (prev === swc.id ? null : prev))}
                      onFocus={() => {
                        setFocusedMod(swc.id);
                        setSelectedSwcId(swc.id);
                      }}
                      onBlur={() => setFocusedMod((prev) => (prev === swc.id ? null : prev))}
                      onClick={() => openSwcTarget(swc, 'tasks')}
                      menuItems={
                        <>
                          <ContextMenu.Item
                            className="menu-item"
                            onSelect={() => openSwcTarget(swc, 'tasks')}
                          >
                            <span>{t('editor.sched.tab.tasks')}</span>
                          </ContextMenu.Item>
                          <ContextMenu.Item
                            className="menu-item"
                            onSelect={() => openSwcTarget(swc, 'assembly')}
                          >
                            <span>{t('editor.arch.portAssembly')}</span>
                          </ContextMenu.Item>
                          {swc.objectId ? (
                            <ContextMenu.Item
                              className="menu-item"
                              onSelect={() => openModuleInTree({ objectId: swc.objectId })}
                            >
                              <span>{t('editor.arch.openInEcucTree')}</span>
                            </ContextMenu.Item>
                          ) : null}
                        </>
                      }
                    />
                  );
                })
              ) : (
                <Button
                  variant="ghost"
                  size="sm"
                  className="mod-card planned"
                  onClick={() => navigateToScheduling({ tab: 'assembly' })}
                >
                  <span className="mod-head">
                    <span className="mod-name">{t('editor.arch.noSwc')}</span>
                    <Badge tone="neutral">{t('editor.arch.portAssembly')}</Badge>
                  </span>
                  <span className="mod-metric">{t('editor.arch.noSwcHint')}</span>
                </Button>
              )}
            </div>
          </div>
        </Section>

        {/* LAYER 2: RTE + BSW Scheduler */}
        <Section className="arch-layer" aria-label={t('editor.arch.layer.rte')}>
          <div className="layer-label">
            <span className="layer-label-title">RTE</span>
            <span className="layer-label-sub">{t('editor.arch.layer.rte')}</span>
          </div>
          <div>
            <Button
              variant="ghost"
              size="sm"
              className={`mod-card wide-bar${hoverClass('RTE')}`}
              data-mod="RTE"
              data-role="teal"
              onMouseEnter={() => setHoveredMod('RTE')}
              onMouseLeave={() => setHoveredMod((prev) => (prev === 'RTE' ? null : prev))}
              onFocus={() => setFocusedMod('RTE')}
              onBlur={() => setFocusedMod((prev) => (prev === 'RTE' ? null : prev))}
              onClick={() => activateModule(arch.modules.RTE)}
            >
              <span className="mod-wide-group">
                <span className="mod-name">RTE + BSW Scheduler</span>
                <Badge tone="teal">{t('editor.arch.rteTag')}</Badge>
              </span>
              <span className="mod-wide-right">
                <span className="mod-metric mono" title={arch.modules.RTE.metric}>
                  {t('editor.arch.rteMetric', {
                    runnables: t('editor.arch.unitRunnable', {
                      count: arch.summary.runnables || arch.summary.tasks,
                    }),
                    ports: t('editor.arch.unitPort', { count: arch.summary.ports }),
                    tasks: t('editor.arch.unitSlot', { count: arch.summary.tasks }),
                  })}
                </span>
                {renderStatus(arch.modules.RTE)}
              </span>
            </Button>
          </div>
        </Section>

        {/* LAYER 3: Classic BSW Stack (System & Watchdog | Memory | Communication & Diag | I/O) */}
        <Section className="arch-layer arch-layer-bsw" aria-label={t('editor.arch.layer.bsw')}>
          <div className="layer-label">
            <span className="layer-label-title">BSW Stack</span>
            <span className="layer-label-sub">{t('editor.arch.layer.bsw')}</span>
          </div>
          <div className="bsw-grid">
            {/* Group 1: System & Watchdog */}
            {hasVisibleMod(systemIds) ? (
              <div className="bsw-column bsw-col-system">
                <div className="bsw-col-head">
                  <span className="bsw-col-title">System</span>
                  <Badge tone="teal">{t('editor.arch.col.system')}</Badge>
                </div>
                <div className="bsw-col-body bsw-system-cards">
                  {renderModuleCard('Os', {
                    metricOverride: t('editor.arch.osMetric', { count: arch.summary.tasks }),
                  })}
                  {renderModuleCard('EcuM', {
                    metricOverride: arch.modules.EcuM.present
                      ? arch.modules.Dem.present ||
                        arch.modules.NvM.present ||
                        arch.modules.CanNm.present ||
                        arch.modules.OsekNm.present
                        ? t('editor.arch.ecumMetricGoDown')
                        : t('editor.arch.ecumMetric')
                      : t('editor.arch.notConfigured'),
                  })}
                  {renderModuleCard('BswM', {
                    metricOverride: arch.modules.BswM.present
                      ? t('editor.arch.bswmMetric', {
                          count:
                            c.integrationInspection?.description?.modeRuntime?.rules.length ?? 0,
                        })
                      : t('editor.arch.notConfigured'),
                  })}
                  {renderModuleCard('Det', {
                    metricOverride: t('editor.arch.detMetric'),
                  })}
                  {renderModuleCard('Dem', {
                    metricOverride: arch.modules.Dem.present
                      ? t('editor.arch.demMetric', {
                          events: diag.dem.events.length,
                          dtcs: diag.dem.dtcCount,
                        })
                      : t('editor.arch.notConfigured'),
                  })}
                  {renderModuleCard('FiM', {
                    metricOverride: arch.modules.FiM.present
                      ? arch.modules.FiM.metric
                      : t('editor.arch.notConfigured'),
                  })}
                  {renderModuleCard('Xcp', {
                    metricOverride: arch.modules.Xcp.present
                      ? arch.counts.xcpRegions > 0
                        ? t('editor.arch.xcpMetricFull', {
                            pdus: arch.counts.xcpPdus,
                            count: arch.counts.xcpRegions,
                          })
                        : t('editor.arch.xcpMetric', { count: arch.counts.xcpPdus })
                      : t('editor.arch.notConfigured'),
                  })}
                  {renderModuleCard('WdgM', {
                    metricOverride: arch.modules.WdgM.present
                      ? t('editor.arch.wdgmMetric', { count: arch.counts.wdgEntities })
                      : t('editor.arch.notConfigured'),
                  })}
                  {renderModuleCard('WdgIf', {
                    metricOverride: arch.modules.WdgIf.present
                      ? t('editor.arch.wdgifMetric', { count: arch.counts.wdgDevices })
                      : t('editor.arch.notConfigured'),
                  })}
                </div>
              </div>
            ) : null}

            {/* Group 2: Memory Services (R24-11 NvM -> MemIf -> Fee -> MemAcc + Crc) */}
            {hasVisibleMod(memoryIds) ? (
              <div className="bsw-column bsw-col-memory">
                <div className="bsw-col-head">
                  <span className="bsw-col-title">Memory</span>
                  <Badge
                    tone={
                      arch.modules.NvM.present ||
                      arch.modules.MemIf.present ||
                      arch.modules.Fee.present ||
                      arch.modules.MemAcc.present
                        ? 'teal'
                        : 'neutral'
                    }
                  >
                    {t('editor.arch.col.memory')}
                  </Badge>
                </div>
                <div className="bsw-col-body bsw-memory-cards">
                  {renderModuleCard('NvM', {
                    metricOverride: arch.modules.NvM.present
                      ? t('editor.arch.nvmMetric', { count: diag.nvm.blocks.length })
                      : t('editor.arch.notConfigured'),
                  })}
                  {renderModuleCard('MemIf', {
                    metricOverride: arch.modules.MemIf.present
                      ? arch.modules.MemIf.metric
                      : t('editor.arch.notConfigured'),
                  })}
                  {renderModuleCard('Fee', {
                    metricOverride: arch.modules.Fee.present
                      ? arch.modules.Fee.metric
                      : t('editor.arch.notConfigured'),
                  })}
                  {renderModuleCard('MemAcc', {
                    metricOverride: arch.modules.MemAcc.present
                      ? arch.counts.memAccSubAreas > 0
                        ? t('editor.arch.memaccMetricFull', {
                            areas: arch.counts.memAccAreas,
                            subAreas: arch.counts.memAccSubAreas,
                          })
                        : t('editor.arch.memaccMetric', { count: arch.counts.memAccAreas })
                      : t('editor.arch.notConfigured'),
                  })}
                  {renderModuleCard('Crc', {
                    metricOverride: arch.modules.Crc.present
                      ? t('editor.arch.crcMetric')
                      : t('editor.arch.notConfigured'),
                  })}
                </div>
              </div>
            ) : null}

            {/* Group 3: Communication & Diagnostics */}
            <div className="bsw-column bsw-col-comm">
              <div className="bsw-col-head">
                <span className="bsw-col-title">Communication &amp; Diagnostics</span>
                <Badge tone="info">{t('editor.arch.col.comm')}</Badge>
              </div>
              <div className="bsw-col-body bsw-comm-body">
                {showCommCommon ? (
                  <>
                    <div className="bsw-sublayer-label">{t('editor.arch.sub.common')}</div>
                    <div className="comm-subrow">
                      {renderModuleCard('Com', {
                        metricOverride: t('editor.arch.comMetric', {
                          frames: t('editor.arch.unitFrame', { count: arch.summary.frames }),
                          signals: t('editor.arch.unitSignal', { count: arch.summary.signals }),
                        }),
                      })}
                      {renderModuleCard('E2E', {
                        metricOverride: arch.modules.E2E.present
                          ? arch.modules.E2E.metric
                          : t('editor.arch.notConfigured'),
                      })}
                      {renderModuleCard('Dcm', {
                        metricOverride: t('editor.arch.dcmMetric', {
                          services: diag.enabledServiceCount,
                          count: arch.summary.dids,
                        }),
                      })}
                      {renderModuleCard('PduR', {
                        metricOverride: t('editor.arch.pdurMetric', {
                          count: comm.routes.length,
                          gateways: comm.gatewayCount,
                        }),
                      })}
                      {renderModuleCard('LSduR', {
                        metricOverride: arch.modules.LSduR.present
                          ? arch.modules.LSduR.metric
                          : t('editor.arch.notConfigured'),
                      })}
                      {renderModuleCard('ComM', {
                        metricOverride: arch.modules.ComM.present
                          ? t('editor.arch.commMetric', {
                              count: nm.comMCount || arch.counts.linSmChannels || 1,
                              bus: commBusText,
                            })
                          : t('editor.arch.notConfigured'),
                      })}
                      {renderModuleCard('Nm', {
                        metricOverride: arch.modules.Nm.present
                          ? t('editor.arch.nmMetric')
                          : t('editor.arch.notConfigured'),
                      })}
                    </div>
                  </>
                ) : null}

                {showCommCan ? (
                  <>
                    <div className="bsw-sublayer-label">{t('editor.arch.sub.can')}</div>
                    <div className="comm-subrow">
                      {renderModuleCard('CanSM', {
                        metricOverride: nm.hasCanSm
                          ? t('editor.arch.cansmMetricFull', {
                              count: nm.canSmCount || comm.channels.length || 1,
                            })
                          : arch.modules.CanSM.present
                            ? t('editor.arch.cansmMetricCdd')
                            : t('editor.arch.notConfigured'),
                      })}
                      {renderModuleCard('CanNm', {
                        metricOverride: arch.modules.CanNm.present
                          ? t('editor.arch.cannmMetric', {
                              count: nm.canNmCount || 1,
                              variant: nm.globalPassiveMode ? 'PASSIVE' : 'FULL',
                            })
                          : t('editor.arch.notConfigured'),
                      })}
                      {renderModuleCard('OsekNm', {
                        companionTag: t('editor.arch.oseknmTag'),
                        metricOverride: arch.modules.OsekNm.present
                          ? t('editor.arch.oseknmMetric', {
                              count: nm.osekNmCount,
                              variant: nm.osekGlobalPassiveMode ? 'PASSIVE' : 'FULL',
                            })
                          : t('editor.arch.notConfigured'),
                      })}
                      {renderModuleCard('CanTp')}
                      {renderModuleCard('CanIf', {
                        metricOverride: t('editor.arch.canifMetric', {
                          channels: Math.max(1, arch.summary.channels),
                          count: arch.summary.frames,
                        }),
                      })}
                      {renderModuleCard('CanTrcv', {
                        metricOverride: arch.modules.CanTrcv.present
                          ? t('editor.arch.cantrcvMetric')
                          : t('editor.arch.notConfigured'),
                      })}
                    </div>
                  </>
                ) : null}

                {showCommLin ? (
                  <>
                    <div className="bsw-sublayer-label">{t('editor.arch.sub.lin')}</div>
                    <div className="comm-subrow">
                      {renderModuleCard('LinSM', {
                        metricOverride: arch.modules.LinSM.present
                          ? t('editor.arch.linsmMetric', {
                              channels: arch.counts.linSmChannels,
                              schedules: arch.counts.linSchedules,
                              count: arch.counts.linSchedules,
                            })
                          : statusFallbackMetric(arch.modules.LinSM),
                      })}
                      {renderModuleCard('LinIf', {
                        metricOverride: arch.modules.LinIf.present
                          ? t('editor.arch.linifMetric', {
                              channels: Math.max(
                                arch.counts.linChannels,
                                c.linProjection?.channels.length ?? 0,
                              ),
                              frames: arch.counts.linFrames,
                              count: arch.counts.linFrames,
                            })
                          : statusFallbackMetric(arch.modules.LinIf),
                      })}
                      {renderModuleCard('LinTrcv', {
                        metricOverride: arch.modules.LinTrcv.present
                          ? t('editor.arch.lintrcvMetric', { count: arch.counts.linTrcvChannels })
                          : statusFallbackMetric(arch.modules.LinTrcv),
                      })}
                    </div>
                  </>
                ) : null}
              </div>
            </div>

            {/* Group 4: I/O Abstraction & Complex Drivers */}
            <div className="bsw-column bsw-col-io">
              <div className="bsw-col-head">
                <span className="bsw-col-title">I/O</span>
                <Badge tone="teal">{t('editor.arch.col.io')}</Badge>
              </div>
              <div className="bsw-col-body bsw-io-cards">
                {renderModuleCard('IoHwAb', {
                  metricOverride: ioHwAbMetricText,
                })}
                {renderModuleCard('CDD', {
                  metricOverride: t('editor.arch.cddMetric'),
                })}
              </div>
            </div>
          </div>
        </Section>

        {/* LAYER 4: Shared MCAL Bottom Row (8 drivers: Wdg, Gpt, Fls, Can, Lin, Dio, Adc, Pwm) */}
        {showMcal ? (
          <Section
            className="arch-layer arch-layer-mcal"
            aria-label={t('editor.arch.layer.mcal')}
            data-testid="arch-layer-mcal"
          >
            <div className="layer-label">
              <span className="layer-label-title">MCAL</span>
              <span className="layer-label-sub">{t('editor.arch.layer.mcal')}</span>
            </div>
            <div className="mcal-grid" data-testid="arch-mcal-grid">
              {renderModuleCard('Wdg', {
                metricOverride: arch.modules.Wdg.present
                  ? t('editor.arch.wdgMetric', { count: Math.max(1, arch.counts.wdgSettings) })
                  : t('editor.arch.notConfigured'),
              })}
              {renderModuleCard('Gpt', {
                metricOverride: arch.modules.Gpt.present
                  ? t('editor.arch.gptMetric', { count: arch.counts.gptChannels })
                  : t('editor.arch.notConfigured'),
              })}
              {renderModuleCard('Fls', {
                metricOverride: arch.modules.Fls.present
                  ? arch.modules.Fls.metric
                  : t('editor.arch.notConfigured'),
              })}
              {renderModuleCard('Can', {
                metricOverride: comm.channels.length
                  ? t('editor.arch.canMetric', {
                      count: comm.channels.length,
                      detail: comm.channels
                        .map((ch) => `${ch.id} ${ch.fdEnabled ? 'FD' : 'Classic'} (${ch.maxDlc}B)`)
                        .join(' · '),
                    })
                  : arch.modules.Can.present
                    ? t('editor.arch.canMetricEmpty')
                    : t('editor.arch.notConfigured'),
              })}
              {renderModuleCard('Lin', {
                metricOverride: arch.modules.Lin.present
                  ? t('editor.arch.linMetric', { count: arch.counts.linChannels })
                  : statusFallbackMetric(arch.modules.Lin),
              })}
              {renderModuleCard('Dio', {
                metricOverride: arch.modules.Dio.present
                  ? t('editor.arch.dioMetric', { count: arch.counts.dioChannels })
                  : t('editor.arch.notConfigured'),
              })}
              {renderModuleCard('Adc', {
                metricOverride: arch.modules.Adc.present
                  ? t('editor.arch.adcMetric', { count: arch.counts.adcGroups })
                  : t('editor.arch.notConfigured'),
              })}
              {renderModuleCard('Pwm', {
                metricOverride: arch.modules.Pwm.present
                  ? t('editor.arch.pwmMetric', { count: arch.counts.pwmChannels })
                  : t('editor.arch.notConfigured'),
              })}
            </div>
          </Section>
        ) : null}

        {/* LAYER 5: Virtual Host Runtime Base */}
        <Section className="arch-layer" aria-label={t('editor.arch.layer.host')}>
          <div className="layer-label">
            <span className="layer-label-title">Virtual Host</span>
            <span className="layer-label-sub">{t('editor.arch.layer.host')}</span>
          </div>
          <div>
            <Button
              variant="ghost"
              size="sm"
              className={`mod-card host-bar${hoverClass('VHOST')}`}
              data-mod="VHOST"
              onMouseEnter={() => setHoveredMod('VHOST')}
              onMouseLeave={() => setHoveredMod((prev) => (prev === 'VHOST' ? null : prev))}
              onFocus={() => setFocusedMod('VHOST')}
              onBlur={() => setFocusedMod((prev) => (prev === 'VHOST' ? null : prev))}
              onClick={() => {
                c.setPlannedModuleHelp(null);
                c.openDocument({ kind: 'testbench' });
              }}
            >
              <span className="mod-wide-group">
                <span className="mod-name">Virtual Host Runtime · C99 + FreeRTOS SC1</span>
                <Badge tone="neutral">{targetLabel(c.buildTarget)}</Badge>
              </span>
              <span className="mod-wide-right">
                <span className="mod-metric mono" title={hostStatusText}>
                  {hostStatusText}
                </span>
                {tb?.freshness === 'stale' ? (
                  <span className="status-dot warning" title={hostStatusText} />
                ) : tb?.state === 'running' ? (
                  <span className="status-dot running" title={hostStatusText} />
                ) : c.stages.virtual.state === 'done' ||
                  c.stages.build.state === 'done' ||
                  tb?.freshness === 'fresh' ? (
                  <Badge
                    tone="success"
                    className="status-icon-ok"
                    title={hostStatusText}
                    aria-label={hostStatusText}
                    icon={<CircleCheck size={14} />}
                  />
                ) : (
                  <span className="status-dot muted" title={hostStatusText} />
                )}
              </span>
            </Button>
          </div>
        </Section>
      </div>

      {instancePicker ? (
        <Dialog
          title={t('editor.arch.pickInstanceTitle', { name: instancePicker.swc.name })}
          size="confirm"
          onClose={() => setInstancePicker(null)}
          footer={
            <Button variant="secondary" size="sm" onClick={() => setInstancePicker(null)}>
              {t('action.cancel')}
            </Button>
          }
        >
          <p
            className="field-help"
            data-copy-role="standing"
            data-copy-key="editor.arch.pickInstanceHint"
          >
            {t('editor.arch.pickInstanceHint')}
          </p>
          <div className="arch-instance-picker-list" data-testid="arch-instance-picker-list">
            {instancePicker.instances.map((inst) => (
              <Button
                key={inst.path}
                variant="ghost"
                size="sm"
                className="arch-instance-picker-item"
                data-instance-path={inst.path}
                onClick={() => {
                  const tab = instancePicker.targetTab;
                  setInstancePicker(null);
                  navigateToScheduling({
                    tab,
                    instancePath: inst.path,
                    composition: inst.composition || undefined,
                  });
                }}
              >
                <span className="mono arch-instance-picker-name" title={shortPathName(inst.path)}>
                  {shortPathName(inst.path)}
                </span>
                <span className="mono arch-instance-picker-path" title={inst.path}>
                  {inst.path}
                </span>
              </Button>
            ))}
          </div>
        </Dialog>
      ) : null}

      {linChannelPicker ? (
        <LinChannelPickerDialog
          moduleId={linChannelPicker.moduleId}
          channels={linChannelPicker.channels}
          onClose={() => setLinChannelPicker(null)}
          onSelect={(choice) => {
            const subTab = linChannelPicker.targetSubTab;
            const modId = linChannelPicker.moduleId;
            setLinChannelPicker(null);
            const resolved = resolveLinChannelTarget(
              choice.channel.linIfChannelPath,
              null,
              subTab,
              {
                projection: c.projection,
                linProjection: c.linProjection,
                linProjectionStatus: c.linProjectionStatus,
              },
              modId,
            );
            executeModuleNavigation(c, resolved, { translate: (key) => t(key) });
          }}
        />
      ) : null}

      {moduleObjectPicker ? (
        <ModuleObjectPickerDialog
          moduleId={moduleObjectPicker.moduleId}
          candidates={moduleObjectPicker.candidates}
          sourceNameById={sourceNameById}
          onClose={() => setModuleObjectPicker(null)}
          onSelect={(candidate) => {
            const modId = moduleObjectPicker.moduleId;
            setModuleObjectPicker(null);
            const resolved = resolveModuleNavigation(
              { moduleId: modId, objectId: candidate.objectId },
              {
                projection: c.projection,
                inspection: c.integrationInspection,
                linProjection: c.linProjection,
                linProjectionStatus: c.linProjectionStatus,
              },
            );
            executeModuleNavigation(c, resolved, { translate: (key) => t(key) });
          }}
        />
      ) : null}

      <BatchBar controller={c} />
    </div>
  );
}
