import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CircleCheck,
  CircleDashed,
  Cpu,
  FolderTree,
  ShieldCheck,
} from 'lucide-react';
import { useLocale } from '../../i18n';
import type { Workbench } from '../../app/useWorkbench';
import { groupedObjectTree } from '../project/projectGroups';
import { useObjectMarks } from '../editing/ObjectMarks';
import { iconSize } from '../../shared/ui/icons';
import { workspaceTitle } from '../../shared/ui/labels';
import { BatchBar } from '../editing/ObjectEditor';
import {
  SYSTEM_IO_MODULE_SET,
  buildSystemIoModel,
  type SystemIoModuleId,
  type SystemIoModuleOverview,
} from './model/systemIo';

function resolveFocusedModule(raw: string | null | undefined): SystemIoModuleId {
  if (raw && SYSTEM_IO_MODULE_SET.has(raw)) {
    return raw as SystemIoModuleId;
  }
  return 'EcuM';
}

export function SystemIoOverviewView({ controller: c }: { controller: Workbench }) {
  const { t } = useLocale();
  const focusModuleFromShell = c.systemIoFocus?.moduleId ?? null;
  const focusRequestId = c.systemIoFocus?.requestId ?? 0;
  const [selectedMod, setSelectedMod] = useState<SystemIoModuleId>(() =>
    resolveFocusedModule(focusModuleFromShell),
  );
  const [appliedFocusKey, setAppliedFocusKey] = useState<string>(
    `${focusModuleFromShell ?? ''}:${focusRequestId}`,
  );
  const cardRefs = useRef<Partial<Record<SystemIoModuleId, HTMLElement | null>>>({});

  const incomingFocusKey = `${focusModuleFromShell ?? ''}:${focusRequestId}`;
  if (incomingFocusKey !== appliedFocusKey) {
    setAppliedFocusKey(incomingFocusKey);
    if (focusModuleFromShell && SYSTEM_IO_MODULE_SET.has(focusModuleFromShell)) {
      setSelectedMod(focusModuleFromShell as SystemIoModuleId);
    }
  }

  const tree = useMemo(() => groupedObjectTree(c.projection?.objects ?? []), [c.projection]);
  const marks = useObjectMarks(c, tree);
  const model = useMemo(
    () => buildSystemIoModel(c.projection, marks, c.integrationInspection, c.changes),
    [c.projection, marks, c.integrationInspection, c.changes],
  );

  useEffect(() => {
    const node = cardRefs.current[selectedMod];
    if (!node || typeof node.scrollIntoView !== 'function') return;
    const reduced =
      document.documentElement.dataset.reducedMotion === 'true' ||
      (typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    node.scrollIntoView({
      block: 'nearest',
      behavior: reduced ? 'auto' : 'smooth',
    });
  }, [selectedMod, focusRequestId]);

  const openModuleInEcucTree = (mod: SystemIoModuleOverview, targetObjectId?: string) => {
    c.setPlannedModuleHelp(null);
    const resolvedId = targetObjectId ?? mod.objectId;
    if (resolvedId) {
      c.setUnconfiguredModuleHint?.(null);
      if (c.treeFilter) c.setTreeFilter('');
      void c.selectObject(resolvedId);
      return;
    }
    if (c.clearActiveObject) {
      c.clearActiveObject();
    } else {
      c.openDocument({ kind: 'configuration' });
    }
    c.setUnconfiguredModuleHint?.({ moduleId: mod.id, reason: 'notConfigured' });
  };

  if (!c.projection) {
    return (
      <div className="document-page stage-fluid">
        <p className="empty-state">{t('editor.tree.loading')}</p>
      </div>
    );
  }

  const projectName = workspaceTitle(c);

  const renderGroupSection = (
    groupId: 'system-watchdog' | 'peripheral-io',
    titleKey: string,
    items: readonly SystemIoModuleOverview[],
  ) => {
    const configuredInGroup = items.filter((item) => item.configured).length;
    const GroupIcon = groupId === 'system-watchdog' ? ShieldCheck : Cpu;
    return (
      <section
        className="sysio-group"
        aria-label={t(titleKey)}
        data-testid={`sysio-group-${groupId}`}
      >
        <div className="sysio-group-head">
          <div className="sysio-group-title-wrap">
            <GroupIcon size={iconSize.control} aria-hidden="true" className="sysio-group-icon" />
            <h2>{t(titleKey)}</h2>
          </div>
          <span className="role-tag mono">
            {t('editor.sysio.groupCount', {
              configured: configuredInGroup,
              total: items.length,
            })}
          </span>
        </div>

        {/* Compact quick-jump module rail for this group */}
        <div className="sysio-pill-rail" role="tablist" aria-label={t(titleKey)}>
          {items.map((mod) => {
            const focused = selectedMod === mod.id;
            return (
              <button
                key={mod.id}
                type="button"
                role="tab"
                aria-selected={focused}
                className={`sysio-mod-pill${focused ? ' is-focused' : ''}${mod.configured ? ' is-configured' : ' is-unconfigured'}`}
                data-testid={`sysio-pill-${mod.id}`}
                onClick={() => setSelectedMod(mod.id)}
              >
                <span className="sysio-mod-pill-name mono">{mod.id}</span>
                <span className="sysio-mod-pill-metric mono">
                  {mod.configured ? mod.headlineMetric : t('editor.sysio.statusNotConfigured')}
                </span>
              </button>
            );
          })}
        </div>

        {/* Structured module cards */}
        <div className="sysio-card-grid">
          {items.map((mod) => {
            const focused = selectedMod === mod.id;
            return (
              <article
                key={mod.id}
                ref={(el) => {
                  cardRefs.current[mod.id] = el;
                }}
                className={`sysio-card${focused ? ' is-focused' : ''}${mod.configured ? ' is-configured' : ' is-unconfigured'}`}
                data-testid={`sysio-card-${mod.id}`}
                data-mod={mod.id}
                data-configured={mod.configured ? 'true' : 'false'}
                data-focused={focused ? 'true' : 'false'}
                onClick={() => setSelectedMod(mod.id)}
              >
                <header className="sysio-card-head">
                  <div className="sysio-card-title-row">
                    <span className="sysio-card-name mono">{mod.id}</span>
                    <span
                      className={`sysio-status-badge${mod.configured ? ' is-configured' : ' is-unconfigured'}`}
                      data-testid={`sysio-status-${mod.id}`}
                    >
                      {mod.configured ? (
                        <CircleCheck size={12} aria-hidden="true" />
                      ) : (
                        <CircleDashed size={12} aria-hidden="true" />
                      )}
                      <span>
                        {mod.configured
                          ? t('editor.sysio.statusConfigured')
                          : t('editor.sysio.statusNotConfigured')}
                      </span>
                    </span>
                    {mod.errors > 0 ? (
                      <span className="status-pill-err">
                        {t('editor.arch.errorsShort', { count: mod.errors })}
                      </span>
                    ) : mod.warnings > 0 ? (
                      <span className="status-pill-warn">
                        {t('editor.arch.warningsShort', { count: mod.warnings })}
                      </span>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    className="ghost-button sysio-ecuc-btn"
                    data-testid={`sysio-open-ecuc-${mod.id}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      openModuleInEcucTree(mod);
                    }}
                  >
                    <FolderTree size={iconSize.inline - 1} aria-hidden="true" />
                    <span>{t('editor.sysio.viewInEcucTree')}</span>
                  </button>
                </header>

                <p
                  className="sysio-card-role"
                  data-copy-role="standing"
                  data-copy-key={`editor.sysio.desc.${mod.id}`}
                >
                  {t(`editor.sysio.desc.${mod.id}`)}
                </p>

                {mod.configured ? (
                  <>
                    {mod.keyParams.length > 0 || mod.linkedModules.length > 0 ? (
                      <div className="sysio-meta-strip">
                        {mod.keyParams.map((param) => (
                          <span key={param.label} className="sysio-kv-chip mono">
                            <span className="sysio-kv-k">{param.label}</span>
                            <span className="sysio-kv-v">{param.value}</span>
                          </span>
                        ))}
                        {mod.linkedModules.map((linkedId) => (
                          <button
                            key={linkedId}
                            type="button"
                            className="sysio-link-chip mono"
                            onClick={(event) => {
                              event.stopPropagation();
                              setSelectedMod(linkedId);
                            }}
                          >
                            <ArrowRight size={11} aria-hidden="true" />
                            <span>{linkedId}</span>
                          </button>
                        ))}
                      </div>
                    ) : null}

                    {mod.rows.length > 0 ? (
                      <div className="sysio-table-wrap">
                        <table className="sysio-table">
                          <thead>
                            <tr>
                              <th scope="col">{t('editor.sysio.colEntity')}</th>
                              <th scope="col">{t('editor.sysio.colKind')}</th>
                              <th scope="col">{t('editor.sysio.colDetails')}</th>
                              <th scope="col">{t('editor.sysio.colLink')}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {mod.rows.map((row) => (
                              <tr
                                key={row.id}
                                className={
                                  row.errors > 0
                                    ? 'is-error'
                                    : row.modified
                                      ? 'is-modified'
                                      : undefined
                                }
                              >
                                <td className="sysio-cell-name">
                                  <button
                                    type="button"
                                    className="sysio-row-link mono"
                                    title={row.name}
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      openModuleInEcucTree(mod, row.objectId);
                                    }}
                                  >
                                    {row.name}
                                  </button>
                                </td>
                                <td className="sysio-cell-kind mono">{row.kind}</td>
                                <td className="sysio-cell-summary mono" title={row.summary}>
                                  {row.summary}
                                </td>
                                <td
                                  className="sysio-cell-ref mono"
                                  title={row.targetRef ?? undefined}
                                >
                                  {row.targetRef ?? '—'}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <p
                        className="sysio-empty-note"
                        data-copy-role="standing"
                        data-copy-key="editor.sysio.configuredNoContainers"
                      >
                        {t('editor.sysio.configuredNoContainers')}
                      </p>
                    )}
                  </>
                ) : (
                  <p
                    className="sysio-empty-note"
                    data-copy-role="standing"
                    data-copy-key="editor.sysio.notConfiguredHint"
                  >
                    {t('editor.sysio.notConfiguredHint')}
                  </p>
                )}
              </article>
            );
          })}
        </div>
      </section>
    );
  };

  return (
    <div className="document-page stage-fluid sysio-stage" data-testid="system-io-overview">
      <header className="stage-header">
        <div className="stage-title-group">
          <h1>
            <span className="stage-title-text">
              {projectName} · {t('editor.sysio.title')}
            </span>
            <span className="role-tag mono">
              {t('editor.sysio.configuredSummary', {
                configured: model.configuredCount,
                total: model.totalCount,
              })}
            </span>
          </h1>
        </div>
        <div className="stage-actions">
          <button
            type="button"
            onClick={() => c.openDocument({ kind: 'architecture' })}
            data-testid="sysio-back-arch"
          >
            <ArrowLeft size={iconSize.inline} aria-hidden="true" />
            <span>{t('shell.document.architecture')}</span>
          </button>
          <button
            type="button"
            onClick={() => c.openDocument({ kind: 'configuration' })}
            data-testid="sysio-open-ecuc-all"
          >
            <FolderTree size={iconSize.inline} aria-hidden="true" />
            <span>{t('editor.views.ecucTree')}</span>
          </button>
        </div>
      </header>

      <div className="sysio-groups">
        {renderGroupSection(
          'system-watchdog',
          'editor.sysio.groupSystemWatchdog',
          model.systemWatchdog,
        )}
        {renderGroupSection('peripheral-io', 'editor.sysio.groupPeripheralIo', model.peripheralIo)}
      </div>

      <BatchBar controller={c} />
    </div>
  );
}
