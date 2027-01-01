import { Badge, Button, Banner, PageHeader, FilterBar, Section, Card } from '../../shared/ui';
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
import { useLocale, type I18nKey } from '../../i18n';
import type { Workbench } from '../../app/useWorkbench';
import { groupedObjectTree } from '../project/projectGroups';
import { useObjectMarks } from '../editing/ObjectMarks';
import { iconSize } from '../../shared/ui/icons';
import { workspaceTitle } from '../../shared/ui/labels';
import { BatchBar } from '../editing/ObjectEditor';
import { executeModuleNavigation } from './model';
import {
  SYSTEM_IO_MODULE_SET,
  buildSystemIoModel,
  type SystemIoModuleId,
  type SystemIoModuleOverview,
} from './model/systemIo';

const SYSTEM_IO_DESC_KEY: Record<SystemIoModuleId, I18nKey> = {
  EcuM: 'editor.sysio.desc.EcuM',
  WdgM: 'editor.sysio.desc.WdgM',
  WdgIf: 'editor.sysio.desc.WdgIf',
  Wdg: 'editor.sysio.desc.Wdg',
  Gpt: 'editor.sysio.desc.Gpt',
  IoHwAb: 'editor.sysio.desc.IoHwAb',
  Dio: 'editor.sysio.desc.Dio',
  Adc: 'editor.sysio.desc.Adc',
  CanTrcv: 'editor.sysio.desc.CanTrcv',
  LinTrcv: 'editor.sysio.desc.LinTrcv',
  Pwm: 'editor.sysio.desc.Pwm',
};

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
    const resolvedId = targetObjectId ?? mod.objectId;
    if (resolvedId) {
      c.setPlannedModuleHelp(null);
      c.setUnconfiguredModuleHint?.(null);
      if (c.treeFilter) c.setTreeFilter('');
      void c.selectObject(resolvedId);
      return;
    }
    executeModuleNavigation(
      c,
      { kind: 'unconfigured', hint: { moduleId: mod.id, reason: 'notConfigured' } },
      { translate: (key) => t(key) },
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

  const renderGroupSection = (
    groupId: 'system-watchdog' | 'peripheral-io',
    titleKey: string,
    items: readonly SystemIoModuleOverview[],
  ) => {
    const configuredInGroup = items.filter((item) => item.configured).length;
    const GroupIcon = groupId === 'system-watchdog' ? ShieldCheck : Cpu;
    return (
      <Section
        className="sysio-group"
        aria-label={t(titleKey)}
        data-testid={`sysio-group-${groupId}`}
      >
        <div className="sysio-group-head">
          <div className="sysio-group-title-wrap">
            <GroupIcon size={iconSize.control} aria-hidden="true" className="sysio-group-icon" />
            <h2>{t(titleKey)}</h2>
          </div>
          <Badge tone="neutral">
            {t('editor.sysio.groupCount', {
              configured: configuredInGroup,
              total: items.length,
            })}
          </Badge>
        </div>

        {/* Compact quick-jump module rail for this group */}
        <FilterBar className="sysio-pill-rail" role="tablist" aria-label={t(titleKey)}>
          {items.map((mod) => {
            const focused = selectedMod === mod.id;
            return (
              <Button
                key={mod.id}
                variant="ghost"
                size="sm"
                role="tab"
                aria-selected={focused}
                className="sysio-mod-pill"
                data-testid={`sysio-pill-${mod.id}`}
                onClick={() => setSelectedMod(mod.id)}
              >
                <span className="sysio-mod-pill-name mono">{mod.id}</span>
                <span className="sysio-mod-pill-metric mono">
                  {mod.configured ? mod.headlineMetric : t('editor.sysio.statusNotConfigured')}
                </span>
              </Button>
            );
          })}
        </FilterBar>

        {/* Structured module cards */}
        <div className="sysio-card-grid">
          {items.map((mod) => {
            const focused = selectedMod === mod.id;
            return (
              <Card
                role="article"
                key={mod.id}
                ref={(el) => {
                  cardRefs.current[mod.id] = el;
                }}
                className={`sysio-card${focused ? ' is-focused' : ''}`}
                data-testid={`sysio-card-${mod.id}`}
                data-mod={mod.id}
                data-configured={mod.configured ? 'true' : 'false'}
                data-focused={focused ? 'true' : 'false'}
                onClick={() => setSelectedMod(mod.id)}
              >
                <header className="sysio-card-head">
                  <div className="sysio-card-title-row">
                    <span className="sysio-card-name mono">{mod.id}</span>
                    <Badge
                      tone={mod.configured ? 'success' : 'neutral'}
                      data-testid={`sysio-status-${mod.id}`}
                      icon={mod.configured ? <CircleCheck size={12} /> : <CircleDashed size={12} />}
                    >
                      {mod.configured
                        ? t('editor.sysio.statusConfigured')
                        : t('editor.sysio.statusNotConfigured')}
                    </Badge>
                    {mod.errors > 0 ? (
                      <Badge tone="error" emphasis="inline">
                        {t('editor.arch.errorsShort', { count: mod.errors })}
                      </Badge>
                    ) : mod.warnings > 0 ? (
                      <Badge tone="warning" emphasis="inline">
                        {t('editor.arch.warningsShort', { count: mod.warnings })}
                      </Badge>
                    ) : null}
                  </div>
                  <Button
                    icon={<FolderTree size={iconSize.inline - 1} aria-hidden="true" />}
                    variant="ghost"
                    size="sm"
                    data-testid={`sysio-open-ecuc-${mod.id}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      openModuleInEcucTree(mod);
                    }}
                  >
                    <span>{t('editor.sysio.viewInEcucTree')}</span>
                  </Button>
                </header>

                <p
                  className="sysio-card-role"
                  data-copy-role="standing"
                  data-copy-key={SYSTEM_IO_DESC_KEY[mod.id]}
                >
                  {t(SYSTEM_IO_DESC_KEY[mod.id])}
                </p>

                {mod.configured ? (
                  <>
                    {mod.keyParams.length > 0 || mod.linkedModules.length > 0 ? (
                      <div className="sysio-meta-strip">
                        {mod.keyParams.map((param) => (
                          <span key={param.label} className="sysio-kv-chip mono">
                            <span className="sysio-kv-k">{param.label}</span>
                            <span>{param.value}</span>
                          </span>
                        ))}
                        {mod.linkedModules.map((linkedId) => (
                          <Button
                            icon={<ArrowRight size={11} aria-hidden="true" />}
                            key={linkedId}
                            variant="ghost"
                            size="sm"
                            className="sysio-link-chip mono"
                            onClick={(event) => {
                              event.stopPropagation();
                              setSelectedMod(linkedId);
                            }}
                          >
                            <span>{linkedId}</span>
                          </Button>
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
                                <td>
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    className="sysio-row-link mono"
                                    title={row.name}
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      openModuleInEcucTree(mod, row.objectId);
                                    }}
                                  >
                                    {row.name}
                                  </Button>
                                </td>
                                <td className="sysio-cell-kind mono">{row.kind}</td>
                                <td className="mono" title={row.summary}>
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
              </Card>
            );
          })}
        </div>
      </Section>
    );
  };

  return (
    <div className="document-page stage-fluid sysio-stage" data-testid="system-io-overview">
      <PageHeader
        as="h1"
        title={`${projectName} · ${t('editor.sysio.title')}`}
        meta={
          <Badge className="mono">
            {t('editor.sysio.configuredSummary', {
              configured: model.configuredCount,
              total: model.totalCount,
            })}
          </Badge>
        }
        actions={
          <>
            <Button
              icon={<ArrowLeft size={iconSize.inline} aria-hidden="true" />}
              variant="ghost"
              size="sm"
              onClick={() => c.openDocument({ kind: 'architecture' })}
              data-testid="sysio-back-arch"
            >
              <span>{t('shell.document.architecture')}</span>
            </Button>
            <Button
              icon={<FolderTree size={iconSize.inline} aria-hidden="true" />}
              variant="ghost"
              size="sm"
              onClick={() => c.openDocument({ kind: 'configuration' })}
              data-testid="sysio-open-ecuc-all"
            >
              <span>{t('editor.views.ecucTree')}</span>
            </Button>
          </>
        }
      />

      {renderGroupSection(
        'system-watchdog',
        'editor.sysio.groupSystemWatchdog',
        model.systemWatchdog,
      )}
      {renderGroupSection('peripheral-io', 'editor.sysio.groupPeripheralIo', model.peripheralIo)}
      <BatchBar controller={c} />
    </div>
  );
}
