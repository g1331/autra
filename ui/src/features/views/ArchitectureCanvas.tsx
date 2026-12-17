import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, CircleCheck, GitFork } from 'lucide-react';
import { ContextMenu } from 'radix-ui';
import { useLocale } from '../../i18n';
import type { SchedFocusRequest, SchedFocusTab } from '../../app/shellState';
import type { Workbench } from '../../app/useWorkbench';
import { groupedObjectTree } from '../project/projectGroups';
import { useObjectMarks } from '../editing/ObjectMarks';
import { Dialog } from '../../shared/ui/Dialog';
import { workspaceTitle, targetLabel } from '../../shared/ui/labels';
import { iconSize } from '../../shared/ui/icons';
import { BatchBar } from '../editing/ObjectEditor';
import {
  buildArchitectureModel,
  buildCommunicationModel,
  buildDiagnosticsModel,
  buildNetworkManagementModel,
  buildSchedulingModel,
  shortPathName,
} from './model';
import type { ArchModuleNode, ArchSwcCard } from './model';

type SvgConnector = { id: string; d: string };

export function ArchitectureCanvas({ controller: c }: { controller: Workbench }) {
  const { t } = useLocale();
  const [hoveredMod, setHoveredMod] = useState<string | null>(null);
  const [selectedSwcId, setSelectedSwcId] = useState<string | null>(null);
  const [instancePicker, setInstancePicker] = useState<{
    swc: ArchSwcCard;
    targetTab: SchedFocusTab;
    instances: { path: string; composition: string }[];
  } | null>(null);
  const [connectors, setConnectors] = useState<SvgConnector[]>([]);
  const [svgSize, setSvgSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });
  const canvasRef = useRef<HTMLDivElement | null>(null);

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
    ],
  );

  const activePath = hoveredMod ? (arch.paths[hoveredMod] ?? null) : null;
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
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', recomputeConnectors);
    };
  }, [recomputeConnectors, hasProjection]);

  const openModuleInTree = (objectId: string | null) => {
    c.setPlannedModuleHelp(null);
    if (objectId) {
      void c.selectObject(objectId);
    } else {
      c.openDocument({ kind: 'configuration' });
    }
  };

  const openModuleReferences = (objectId: string | null) => {
    c.setPlannedModuleHelp(null);
    if (objectId) {
      void c.selectObject(objectId);
    }
    c.setInspectorTab('references');
    c.setInspectorVisible(true);
  };

  const openPlannedHelp = (name: string, descKey: string) => {
    c.setPlannedModuleHelp({ name, description: t(descKey) });
    c.setInspectorTab('help');
    c.setInspectorVisible(true);
  };

  const navigateToScheduling = (focus: SchedFocusRequest) => {
    c.setPlannedModuleHelp(null);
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
    if (mod.targetView === 'planned') {
      openPlannedHelp(mod.label, mod.plannedDescKey ?? 'editor.arch.planned.generic');
      return;
    }
    c.setPlannedModuleHelp(null);
    if (mod.targetView === 'communication') {
      if (mod.targetChannel || mod.targetCommSubTab) {
        c.setCommFocus({
          channel: mod.targetChannel,
          subTab: mod.targetCommSubTab,
        });
      }
      c.openDocument({ kind: 'communication' });
    } else if (mod.targetView === 'diagnostics') {
      c.setDiagFocus(mod.targetDiagTab ? { tab: mod.targetDiagTab } : null);
      c.openDocument({ kind: 'diagnostics' });
    } else if (mod.targetView === 'scheduling') {
      c.openDocument({ kind: 'scheduling' });
    } else if (mod.targetView === 'testbench') {
      c.openDocument({ kind: 'testbench' });
    } else if (mod.targetView === 'delivery') {
      c.openDocument({ kind: 'delivery' });
    } else {
      openModuleInTree(mod.objectId);
    }
  };

  const hoverClass = (modId: string) => {
    if (!activePath) return '';
    if (hoveredMod === modId) return ' path-origin';
    if (activeNodes.has(modId)) return ' path-active';
    return '';
  };

  const renderStatus = (mod: ArchModuleNode) => {
    if (mod.planned) {
      if (!mod.plannedTag) return null;
      const badgeLabel =
        mod.plannedTag === 'planned' ? t('editor.arch.plannedShortTag') : mod.plannedTag;
      return <span className="m2-tag">{badgeLabel}</span>;
    }
    if (mod.errors > 0) {
      return (
        <span className="status-pill-err">
          {t('editor.arch.errorsShort', { count: mod.errors })}
        </span>
      );
    }
    if (mod.warnings > 0) {
      return (
        <span className="status-pill-warn">
          {t('editor.arch.warningsShort', { count: mod.warnings })}
        </span>
      );
    }
    if (!mod.present && mod.id !== 'CDD') {
      return <span className="status-dot muted" title={t('editor.arch.notConfigured')} />;
    }
    return (
      <span className="status-icon-ok" title={t('editor.arch.statusOk')}>
        <CircleCheck size={13} aria-hidden="true" />
      </span>
    );
  };

  const renderModuleCard = (
    modId: string,
    options?: { metricOverride?: string; wide?: boolean; flexFill?: boolean },
  ) => {
    const mod = arch.modules[modId];
    if (!mod) return null;
    const metric = options?.metricOverride ?? mod.metric;
    const canHover = !mod.planned && Boolean(arch.paths[modId]);
    const cardClass = [
      'mod-card',
      mod.planned ? 'planned' : '',
      !mod.planned && !mod.present && mod.id !== 'CDD' ? 'is-unconfigured' : '',
      options?.wide ? 'wide-bar' : '',
      options?.flexFill ? 'is-flex-fill' : '',
      hoverClass(modId),
    ]
      .filter(Boolean)
      .join(' ');

    const button = (
      <button
        type="button"
        className={cardClass}
        data-mod={modId}
        data-present={mod.present ? 'true' : 'false'}
        data-role={mod.planned || (!mod.present && mod.id !== 'CDD') ? undefined : mod.role}
        onMouseEnter={canHover ? () => setHoveredMod(modId) : undefined}
        onMouseLeave={canHover ? () => setHoveredMod(null) : undefined}
        onFocus={canHover ? () => setHoveredMod(modId) : undefined}
        onBlur={canHover ? () => setHoveredMod(null) : undefined}
        onClick={() => activateModule(mod)}
      >
        {options?.wide ? (
          <>
            <div className="mod-wide-group">
              <span className="mod-name" title={mod.label}>
                {mod.label}
              </span>
              {metric ? (
                <span className="mod-metric mono" title={metric}>
                  {metric}
                </span>
              ) : null}
            </div>
            {renderStatus(mod)}
          </>
        ) : (
          <>
            <div className="mod-head">
              <span className="mod-name" title={mod.label}>
                {mod.label}
              </span>
              {renderStatus(mod)}
            </div>
            <div className="mod-metric mono" title={metric}>
              {metric}
            </div>
          </>
        )}
      </button>
    );

    if (mod.planned) return button;

    return (
      <ContextMenu.Root key={modId}>
        <ContextMenu.Trigger asChild>{button}</ContextMenu.Trigger>
        <ContextMenu.Portal>
          <ContextMenu.Content className="menu-popup">
            <ContextMenu.Item className="menu-item" onSelect={() => activateModule(mod)}>
              <span>{t('editor.arch.openBusinessView')}</span>
            </ContextMenu.Item>
            <ContextMenu.Item className="menu-item" onSelect={() => openModuleInTree(mod.objectId)}>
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
          </ContextMenu.Content>
        </ContextMenu.Portal>
      </ContextMenu.Root>
    );
  };

  if (!c.projection) {
    return (
      <div className="document-page stage-fluid">
        <p className="empty-state">{t('editor.tree.loading')}</p>
      </div>
    );
  }

  const projectName = workspaceTitle(c);
  const canExportDbc = !c.disabled && Boolean(c.workspace);
  const canImportDbc = !c.actionReason('create');
  const hoveredSwc = arch.swcs.find((s) => s.id === hoveredMod);
  const flowLabel = activePath
    ? t(activePath.labelKey, { name: hoveredSwc?.name ?? hoveredMod ?? '' })
    : t('editor.arch.flowHint');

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

  return (
    <div className="document-page stage-fluid arch-stage" data-testid="architecture-canvas">
      <header className="stage-header">
        <div className="stage-title-group">
          <h1>
            <span className="stage-title-text" title={`${projectName} · ${t('editor.arch.title')}`}>
              {projectName} · {t('editor.arch.title')}
            </span>
            <span className="role-tag mono">{c.projection.release}</span>
          </h1>
          <p className="stage-subtitle mono">
            {t('editor.arch.summary', {
              channels: arch.summary.channels,
              frames: t('editor.arch.unitFrame', { count: arch.summary.frames }),
              signals: t('editor.arch.unitSignal', { count: arch.summary.signals }),
              services: t('editor.arch.unitUdsService', { count: arch.summary.udsServices }),
              dids: t('editor.arch.unitDid', { count: arch.summary.dids }),
              tasks: t('editor.arch.unitSlot', { count: arch.summary.tasks }),
            })}
          </p>
        </div>
        <div className="stage-actions">
          <button type="button" disabled={!canImportDbc} onClick={() => c.openProjectEntry('dbc')}>
            {t('action.importDbc')}
          </button>
          <button type="button" disabled={!canExportDbc} onClick={() => void c.previewExportDbc()}>
            {t('action.exportDbc')}
          </button>
          <button type="button" onClick={() => c.openDocument({ kind: 'configuration' })}>
            {t('editor.views.ecucTree')}
          </button>
        </div>
      </header>

      <div
        className="arch-quick-strip"
        role="group"
        aria-label={t('editor.arch.quickActionsLabel')}
        data-testid="arch-quick-strip"
      >
        <button
          type="button"
          className="arch-quick-chip"
          data-testid="arch-quick-comm"
          onClick={() => {
            c.setPlannedModuleHelp(null);
            c.openDocument({ kind: 'communication' });
          }}
        >
          <span>{t('editor.arch.quickComm')}</span>
          <span className="arch-quick-chip-arrow" aria-hidden="true">
            →
          </span>
        </button>
        <button
          type="button"
          className="arch-quick-chip"
          data-testid="arch-quick-diag"
          onClick={() => {
            c.setPlannedModuleHelp(null);
            c.setDiagFocus({ tab: 'did' });
            c.openDocument({ kind: 'diagnostics' });
          }}
        >
          <span>{t('editor.arch.quickDiag')}</span>
          <span className="arch-quick-chip-arrow" aria-hidden="true">
            →
          </span>
        </button>
        <button
          type="button"
          className="arch-quick-chip"
          data-testid="arch-quick-testbench"
          onClick={() => {
            c.setPlannedModuleHelp(null);
            c.openDocument({ kind: 'testbench' });
          }}
        >
          <span>{t('editor.arch.quickTestbench')}</span>
          <span className="arch-quick-chip-arrow" aria-hidden="true">
            →
          </span>
        </button>
      </div>

      <div
        className={`arch-flow-strip${activePath ? ' active' : ''}`}
        data-testid="arch-flow-strip"
      >
        <div className="arch-flow-chain" title={flowLabel}>
          <ArrowRight
            size={iconSize.inline}
            className={activePath ? 'arch-flow-icon is-active' : 'arch-flow-icon'}
            aria-hidden="true"
          />
          <span className={activePath ? 'arch-flow-text is-active' : 'arch-flow-text'}>
            {flowLabel}
          </span>
        </div>
        <span className="arch-flow-legend mono">{t('editor.arch.legend')}</span>
      </div>

      <div
        ref={canvasRef}
        className={`arch-canvas-wrap${activePath ? ' has-hover' : ''}`}
        data-testid="arch-canvas-wrap"
      >
        <svg
          className="arch-svg-overlay"
          style={
            svgSize.width > 0 && svgSize.height > 0
              ? { width: `${svgSize.width}px`, height: `${svgSize.height}px` }
              : undefined
          }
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
              stroke="var(--primary)"
              strokeWidth="2"
              strokeOpacity="0.65"
              strokeLinejoin="round"
            />
          ))}
        </svg>

        {/* LAYER 1: Application Layer (SWCs) */}
        <section className="arch-layer" aria-label={t('editor.arch.layer.application')}>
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
                    <button
                      type="button"
                      className="ghost-button arch-swc-ctx-btn"
                      data-testid="arch-swc-ctx-tasks"
                      onClick={() => openSwcTarget(selectedSwc, 'tasks')}
                    >
                      <span>{t('editor.sched.tab.tasks')}</span>
                    </button>
                  </>
                ) : (
                  <span className="arch-app-head-summary mono">
                    {t('editor.arch.appLayerSummary', {
                      instances: c.assemblyProjection?.instances.length ?? arch.swcs.length,
                      connectors: c.assemblyProjection?.connectors.length ?? 0,
                    })}
                  </span>
                )}
              </div>
              <button
                type="button"
                className="ghost-button arch-layer-assembly-btn"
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
                <GitFork size={12} aria-hidden="true" />
                <span>{t('editor.arch.portAssembly')}</span>
              </button>
            </div>
            <div
              className="arch-row-cards"
              style={{
                gridTemplateColumns: `repeat(${Math.max(1, Math.min(3, arch.swcs.length || 1))}, minmax(0, 1fr))`,
              }}
            >
              {arch.swcs.length ? (
                arch.swcs.map((swc) => {
                  const isSelected = selectedSwcId === swc.id;
                  const cardBtn = (
                    <button
                      type="button"
                      className={`mod-card${hoverClass(swc.id)}${isSelected ? ' is-selected' : ''}`}
                      data-mod={swc.id}
                      data-swc-instance={swc.instancePath ?? undefined}
                      data-role="purple"
                      onMouseEnter={() => setHoveredMod(swc.id)}
                      onMouseLeave={() => setHoveredMod(null)}
                      onFocus={() => {
                        setHoveredMod(swc.id);
                        setSelectedSwcId(swc.id);
                      }}
                      onBlur={() => setHoveredMod(null)}
                      onClick={() => openSwcTarget(swc, 'tasks')}
                    >
                      <div className="mod-head">
                        <span className="mod-name" title={swc.instancePath ?? swc.name}>
                          {swc.name}
                        </span>
                        {swc.errors > 0 ? (
                          <span className="status-pill-err">
                            {t('editor.arch.errorsShort', { count: swc.errors })}
                          </span>
                        ) : (
                          <span className="status-icon-ok" title={t('editor.arch.statusOk')}>
                            <CircleCheck size={13} aria-hidden="true" />
                          </span>
                        )}
                      </div>
                      <div
                        className="mod-metric mono"
                        title={
                          swc.periodMs
                            ? t('editor.arch.swcMetricPeriodic', {
                                count: swc.portCount,
                                periodMs: swc.periodMs,
                              })
                            : t('editor.arch.swcMetricPorts', { count: swc.portCount })
                        }
                      >
                        {swc.periodMs
                          ? t('editor.arch.swcMetricPeriodic', {
                              count: swc.portCount,
                              periodMs: swc.periodMs,
                            })
                          : t('editor.arch.swcMetricPorts', { count: swc.portCount })}
                      </div>
                    </button>
                  );
                  return (
                    <ContextMenu.Root key={swc.id}>
                      <ContextMenu.Trigger asChild>{cardBtn}</ContextMenu.Trigger>
                      <ContextMenu.Portal>
                        <ContextMenu.Content className="menu-popup">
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
                              onSelect={() => openModuleInTree(swc.objectId)}
                            >
                              <span>{t('editor.arch.openInEcucTree')}</span>
                            </ContextMenu.Item>
                          ) : null}
                        </ContextMenu.Content>
                      </ContextMenu.Portal>
                    </ContextMenu.Root>
                  );
                })
              ) : (
                <button
                  type="button"
                  className="mod-card planned"
                  onClick={() => navigateToScheduling({ tab: 'assembly' })}
                >
                  <div className="mod-head">
                    <span className="mod-name">{t('editor.arch.noSwc')}</span>
                    <span className="m2-tag">{t('editor.arch.portAssembly')}</span>
                  </div>
                  <div className="mod-metric">{t('editor.arch.noSwcHint')}</div>
                </button>
              )}
            </div>
          </div>
        </section>

        {/* LAYER 2: RTE + BSW Scheduler */}
        <section className="arch-layer" aria-label={t('editor.arch.layer.rte')}>
          <div className="layer-label">
            <span className="layer-label-title">RTE</span>
            <span className="layer-label-sub">{t('editor.arch.layer.rte')}</span>
          </div>
          <div>
            <button
              type="button"
              className={`mod-card wide-bar${hoverClass('RTE')}`}
              data-mod="RTE"
              data-role="teal"
              onMouseEnter={() => setHoveredMod('RTE')}
              onMouseLeave={() => setHoveredMod(null)}
              onFocus={() => setHoveredMod('RTE')}
              onBlur={() => setHoveredMod(null)}
              onClick={() => activateModule(arch.modules.RTE)}
            >
              <div className="mod-wide-group">
                <span className="mod-name">RTE + BSW Scheduler</span>
                <span className="role-tag role-teal">{t('editor.arch.rteTag')}</span>
              </div>
              <div className="mod-wide-right">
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
              </div>
            </button>
          </div>
        </section>

        {/* LAYER 3: Classic BSW Stack (System | Memory | Communication & Diag | I/O & CDD) */}
        <section className="arch-layer arch-layer-bsw" aria-label={t('editor.arch.layer.bsw')}>
          <div className="layer-label">
            <span className="layer-label-title">BSW Stack</span>
            <span className="layer-label-sub">{t('editor.arch.layer.bsw')}</span>
          </div>
          <div className="bsw-grid">
            {/* Col 1: System Services */}
            <div className="bsw-column">
              <div className="bsw-col-head">
                <span className="bsw-col-title">System Services</span>
                <span className="role-tag role-teal">{t('editor.arch.col.system')}</span>
              </div>
              {renderModuleCard('Os', {
                metricOverride: t('editor.arch.osMetric', { count: arch.summary.tasks }),
              })}
              {renderModuleCard('EcuM', {
                metricOverride:
                  arch.modules.Dem.present || arch.modules.NvM.present || arch.modules.CanNm.present
                    ? t('editor.arch.ecumMetricGoDown')
                    : t('editor.arch.ecumMetric'),
              })}
              {renderModuleCard('BswM', {
                metricOverride: t('editor.arch.bswmMetric', {
                  count: c.integrationInspection?.description?.modeRuntime?.rules.length ?? 0,
                }),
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
            </div>

            {/* Col 2: Memory Services */}
            <div className="bsw-column">
              <div className="bsw-col-head">
                <span className="bsw-col-title">Memory</span>
                <span
                  className={
                    arch.modules.NvM.present || arch.modules.Fee.present || arch.modules.Fls.present
                      ? 'role-tag role-teal'
                      : 'role-tag'
                  }
                >
                  {t('editor.arch.col.memory')}
                </span>
              </div>
              {renderModuleCard('NvM', {
                metricOverride: arch.modules.NvM.present
                  ? t('editor.arch.nvmMetric', { count: diag.nvm.blocks.length })
                  : t('editor.arch.notConfigured'),
              })}
              {renderModuleCard('Fee', {
                metricOverride: arch.modules.Fee.present
                  ? arch.modules.Fee.metric
                  : t('editor.arch.notConfigured'),
              })}
              {renderModuleCard('MemIf', {
                metricOverride: t('editor.arch.plannedShort.MemIf'),
              })}
              {renderModuleCard('Fls', {
                metricOverride: arch.modules.Fls.present
                  ? arch.modules.Fls.metric
                  : t('editor.arch.notConfigured'),
              })}
              {renderModuleCard('Crc', { metricOverride: t('editor.arch.crcMetric') })}
            </div>

            {/* Col 3: Communication & Diagnostics Stack */}
            <div className="bsw-column">
              <div className="bsw-col-head">
                <span className="bsw-col-title">Communication &amp; Diagnostics</span>
                <span className="role-tag role-blue">{t('editor.arch.col.comm')}</span>
              </div>

              <div className="bsw-sublayer-label">{t('editor.arch.sub.services')}</div>
              <div className="comm-subrow cols-3-main">
                {renderModuleCard('Com', {
                  metricOverride: t('editor.arch.comMetric', {
                    frames: t('editor.arch.unitFrame', { count: arch.summary.frames }),
                    signals: t('editor.arch.unitSignal', { count: arch.summary.signals }),
                  }),
                })}
                {renderModuleCard('Dcm', {
                  metricOverride: t('editor.arch.dcmMetric', {
                    services: diag.enabledServiceCount,
                    count: arch.summary.dids,
                  }),
                })}
                {renderModuleCard('CanSM', {
                  metricOverride: nm.hasCanSm
                    ? t('editor.arch.cansmMetricFull', {
                        count: nm.canSmCount || comm.channels.length || 1,
                      })
                    : arch.modules.CanSM.present
                      ? t('editor.arch.cansmMetricCdd')
                      : t('editor.arch.notConfigured'),
                })}
              </div>
              <div className="comm-subrow cols-3-main comm-subrow-planned">
                {renderModuleCard('ComM', {
                  metricOverride: arch.modules.ComM.present
                    ? t('editor.arch.commMetric', {
                        count: nm.comMCount || 1,
                        bus: nm.hasCanSm ? 'CAN' : 'CDD',
                      })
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
                {renderModuleCard('Nm', { metricOverride: t('editor.arch.nmMetric') })}
              </div>

              <div className="bsw-sublayer-label">{t('editor.arch.sub.router')}</div>
              <div className="comm-subrow cols-3">
                {renderModuleCard('PduR', {
                  metricOverride: t('editor.arch.pdurMetric', {
                    count: comm.routes.length,
                    gateways: comm.gatewayCount,
                  }),
                })}
                {renderModuleCard('CanTp')}
                {renderModuleCard('LSduR', {
                  metricOverride: arch.modules.LSduR.present
                    ? arch.modules.LSduR.metric
                    : t('editor.arch.notConfigured'),
                })}
              </div>

              <div className="bsw-sublayer-label">{t('editor.arch.sub.abstraction')}</div>
              <div className="comm-subrow cols-2">
                {renderModuleCard('CanIf', {
                  metricOverride: t('editor.arch.canifMetric', {
                    channels: Math.max(1, arch.summary.channels),
                    count: arch.summary.frames,
                  }),
                })}
                {renderModuleCard('CanTrcv', {
                  metricOverride: arch.modules.CanTrcv.present
                    ? t('editor.arch.cantrcvMetric')
                    : t('editor.arch.plannedShort.CanTrcv'),
                })}
              </div>

              <div className="bsw-sublayer-label">{t('editor.arch.sub.mcal')}</div>
              <div className="comm-subrow cols-1">
                {renderModuleCard('Can', {
                  wide: true,
                  metricOverride: comm.channels.length
                    ? t('editor.arch.canMetric', {
                        count: comm.channels.length,
                        detail: comm.channels
                          .map(
                            (ch) => `${ch.id} ${ch.fdEnabled ? 'FD' : 'Classic'} (${ch.maxDlc}B)`,
                          )
                          .join(' · '),
                      })
                    : t('editor.arch.canMetricEmpty'),
                })}
              </div>
            </div>

            {/* Col 4: I/O & Complex Drivers */}
            <div className="bsw-column">
              <div className="bsw-col-head">
                <span className="bsw-col-title">I/O &amp; CDD</span>
              </div>
              {renderModuleCard('IoHwAb', {
                flexFill: true,
                metricOverride: arch.modules.IoHwAb.present
                  ? arch.modules.IoHwAb.metric
                  : t('editor.arch.plannedShort.IoHwAb'),
              })}
              {renderModuleCard('CDD', {
                flexFill: true,
                metricOverride: t('editor.arch.cddMetric'),
              })}
            </div>
          </div>
        </section>

        {/* LAYER 4: Virtual Host Runtime Base */}
        <section className="arch-layer" aria-label={t('editor.arch.layer.host')}>
          <div className="layer-label">
            <span className="layer-label-title">Virtual Host</span>
            <span className="layer-label-sub">{t('editor.arch.layer.host')}</span>
          </div>
          <div>
            <button
              type="button"
              className={`mod-card host-bar${hoverClass('VHOST')}`}
              data-mod="VHOST"
              onMouseEnter={() => setHoveredMod('VHOST')}
              onMouseLeave={() => setHoveredMod(null)}
              onFocus={() => setHoveredMod('VHOST')}
              onBlur={() => setHoveredMod(null)}
              onClick={() => {
                c.setPlannedModuleHelp(null);
                c.openDocument({ kind: 'testbench' });
              }}
            >
              <div className="mod-wide-group">
                <span className="mod-name">Virtual Host Runtime · C99 + FreeRTOS SC1</span>
                <span className="role-tag mono">{targetLabel(c.buildTarget)}</span>
              </div>
              <div className="mod-wide-right">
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
                  <span className="status-icon-ok" title={hostStatusText}>
                    <CircleCheck size={14} aria-hidden="true" />
                  </span>
                ) : (
                  <span className="status-dot muted" title={hostStatusText} />
                )}
              </div>
            </button>
          </div>
        </section>
      </div>

      {instancePicker ? (
        <Dialog
          title={t('editor.arch.pickInstanceTitle', { name: instancePicker.swc.name })}
          size="confirm"
          onClose={() => setInstancePicker(null)}
          footer={
            <button type="button" onClick={() => setInstancePicker(null)}>
              {t('action.cancel')}
            </button>
          }
        >
          <p className="field-help">{t('editor.arch.pickInstanceHint')}</p>
          <div className="arch-instance-picker-list" data-testid="arch-instance-picker-list">
            {instancePicker.instances.map((inst) => (
              <button
                key={inst.path}
                type="button"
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
                <span className="mono arch-instance-picker-name">{shortPathName(inst.path)}</span>
                <span className="mono arch-instance-picker-path" title={inst.path}>
                  {inst.path}
                </span>
              </button>
            ))}
          </div>
        </Dialog>
      ) : null}

      <BatchBar controller={c} />
    </div>
  );
}
