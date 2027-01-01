import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Popover } from 'radix-ui';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  CircleCheck,
  CircleX,
  FileCode2,
  FileDown,
  FileJson,
  FileText,
  Info,
  ListChecks,
  TriangleAlert,
  WandSparkles,
} from 'lucide-react';
import { message, useLocale } from '../i18n';
import { editorCategoryKeys, editorSeverityKeys } from '../i18n/editors';
import { displayPath } from '../pathDisplay';
import type { Workbench } from './useWorkbench';
import { Button } from '../shared/ui/Button';
import { Badge } from '../shared/ui';
import { CopyText, rememberDialogOpener } from '../shared/ui/Dialog';
import { EmptyState } from '../shared/ui/Primitives';
import { SelectField } from '../shared/ui/SelectField';
import { Tooltip } from '../shared/ui/Tooltip';
import { distinct } from '../shared/ui/forms';
import { fieldName } from '../features/editing/batchEditing';
import type { RejectedDiagnostic } from '../features/editing/batchEditing';
import {
  collectBatchAutoSafeSelections,
  formatRemediationCandidatePreview,
  summarizeDiagnosticRemediations,
  type DiagnosticRemediationSummary,
} from '../features/editing/remediationPreview';
import { iconSize } from '../shared/ui/icons';
import { moduleName } from '../features/project/projectGroups';
import { tabId } from '../features/project/Tabs';
import { CommandButton } from './CommandActions';
import { deriveProblemGuidance, resolveSmartFixRoute, type SmartFixRoute } from './problemGuidance';
import { buildCommunicationModel, buildDiagnosticsModel } from '../features/views/model';
import type { FieldDescriptor, ReportFormat } from '../ipc/types';

type ProblemsView = Workbench;

type Severity = 'error' | 'warning' | 'info';
const severities: Severity[] = ['error', 'warning', 'info'];
const severityIcons = { error: CircleX, warning: TriangleAlert, info: Info };

/** Where a problem can be located: an object or parameter, else its source file. */
export type LocateTarget = {
  objectId: string | null;
  fieldId: string | null;
  sourceId: string | null;
};

const LOCATE_WAIT_TIMEOUT_MS = 5000;

function findLocateElements(objectId: string, fieldId: string | null) {
  const field = fieldId
    ? (Array.from(document.querySelectorAll<HTMLElement>('[data-field-id]')).find(
        (element) => element.dataset.fieldId === fieldId,
      ) ?? null)
    : null;
  const title =
    Array.from(document.querySelectorAll<HTMLElement>('[data-object-title]')).find(
      (element) => element.dataset.objectTitle === objectId,
    ) ?? null;
  return { field, title };
}

function applyLocateFocus(field: HTMLElement | null, title: HTMLElement | null) {
  const focus = field ?? title;
  focus?.scrollIntoView({ block: 'nearest' });
  focus?.focus({ preventScroll: true });
  const row = field?.closest<HTMLElement>('[data-parameter-row]');
  if (row) {
    row.classList.remove('is-locate-highlight');
    void row.offsetWidth;
    row.classList.add('is-locate-highlight');
    window.setTimeout(() => row.classList.remove('is-locate-highlight'), 2200);
  }
}

/**
 * Waits across lazy ConfigurationDocument chunk resolution before focusing, scrolling,
 * and highlighting the located parameter cell or container title.
 */
function scheduleLocateFocus(objectId: string, fieldId: string | null): () => void {
  let cancelled = false;
  let rafId = 0;
  let observer: MutationObserver | null = null;
  let timeoutId = 0;

  const cleanup = () => {
    cancelled = true;
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    if (observer) {
      observer.disconnect();
      observer = null;
    }
    if (timeoutId) {
      window.clearTimeout(timeoutId);
      timeoutId = 0;
    }
  };

  const ensureObserver = () => {
    if (cancelled || observer) return;
    const root = document.querySelector('.document-content') ?? document.body;
    observer = new MutationObserver(() => {
      scheduleAttempt();
    });
    observer.observe(root, { childList: true, subtree: true });
    timeoutId = window.setTimeout(cleanup, LOCATE_WAIT_TIMEOUT_MS);
  };

  const attempt = () => {
    rafId = 0;
    if (cancelled) return;

    // Lazy ConfigurationDocument chunk is still resolving; stay armed until it mounts.
    if (document.querySelector('[data-testid="document-view-fallback"]')) {
      ensureObserver();
      return;
    }

    // Abort if the user navigated away from the configuration tab while waiting.
    const configDocTab = document.getElementById(tabId('documents', 'configuration-'));
    if (observer && configDocTab?.getAttribute('aria-selected') === 'false') {
      cleanup();
      return;
    }

    // The parameter cell exists only in the container view.
    const containerTab = document.getElementById(tabId('configuration-view', 'container'));
    if (containerTab?.getAttribute('aria-selected') === 'false') {
      containerTab.click();
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        if (cancelled) return;
        const { field, title } = findLocateElements(objectId, fieldId);
        applyLocateFocus(field, title);
        cleanup();
      });
      return;
    }

    const { field, title } = findLocateElements(objectId, fieldId);
    if (field || (!fieldId && title) || (containerTab && title)) {
      applyLocateFocus(field, title);
      cleanup();
      return;
    }

    ensureObserver();
  };

  const scheduleAttempt = () => {
    if (cancelled || rafId) return;
    rafId = requestAnimationFrame(attempt);
  };

  scheduleAttempt();
  return cleanup;
}

/**
 * The problem locate relay (interaction spec): handle drafts, reveal the tree node, show the
 * object in the container view, then focus the parameter cell, else the container title, else
 * open the source file.
 */
export function useLocate(c: ProblemsView) {
  const cancelLocateRef = useRef<(() => void) | null>(null);
  useEffect(
    () => () => {
      cancelLocateRef.current?.();
      cancelLocateRef.current = null;
    },
    [],
  );
  const targets = useMemo(
    () => ({
      objects: new Map(c.projection?.objects.map((object) => [object.objectId, object])),
      fields: new Map(c.projection?.fields.map((field) => [field.fieldId, field])),
      sources: new Set(c.projection?.sources.map((source) => source.sourceId)),
      objectsByPath: new Map(c.projection?.objects.map((object) => [object.path, object])),
      sourcesByPath: new Map(c.projection?.sources.map((source) => [source.path, source])),
    }),
    [c.projection],
  );
  /** Resolves what a problem names to a target, or null when nothing can be shown. */
  function resolve(issue: {
    objectId?: string | null;
    fieldId?: string | null;
    sourceId?: string | null;
    path?: string | null;
    file?: string | null;
  }): LocateTarget | null {
    const field = issue.fieldId ? targets.fields.get(issue.fieldId) : undefined;
    const objectId =
      (issue.objectId && targets.objects.has(issue.objectId) ? issue.objectId : null) ??
      field?.objectId ??
      (issue.path ? (targets.objectsByPath.get(issue.path)?.objectId ?? null) : null);
    const sourceId =
      (issue.sourceId && targets.sources.has(issue.sourceId) ? issue.sourceId : null) ??
      (issue.file ? (targets.sourcesByPath.get(issue.file)?.sourceId ?? null) : null);
    if (!objectId && !sourceId) return null;
    return { objectId, fieldId: field ? field.fieldId : null, sourceId };
  }
  async function locate(target: LocateTarget) {
    // Locating the current object keeps the drafts, e.g. the change just rejected on it.
    const current =
      target.objectId !== null &&
      c.activeObjectId === target.objectId &&
      c.objectSelection.length <= 1;
    const run = async () => {
      if (target.objectId) {
        c.setTreeFilter('');
        c.setObjectFilter('');
        const objectId = target.objectId;
        if (current) {
          c.openDocument({ kind: 'configuration' });
        } else {
          const selected = await c.selectObject(objectId);
          if (selected === false) return;
        }
        if (target.fieldId) c.setActiveFieldId(target.fieldId);
        c.revealInProjectTree?.('object', objectId, { openNarrowOverlay: false });
        cancelLocateRef.current?.();
        cancelLocateRef.current = scheduleLocateFocus(objectId, target.fieldId);
      } else if (target.sourceId) {
        const opened = await c.readSource(target.sourceId);
        if (opened === false) return;
        c.setTreeFilter('');
        c.setObjectFilter('');
        c.revealInProjectTree?.('source', target.sourceId, { openNarrowOverlay: false });
      }
    };
    if (current) await run();
    else await c.guardContext(message('activity.locate'), run);
  }
  return { resolve, locate, targets };
}

type Row = {
  key: string;
  severity: Severity;
  code: string;
  module: string;
  target: string;
  message: string;
  remedy: string;
  impact: string;
  hint: string | null;
  field?: FieldDescriptor;
  remediation: DiagnosticRemediationSummary;
  file: string;
  locate: LocateTarget | null;
  smartFix: SmartFixRoute | null;
  detail: unknown;
};
type SortKey = 'severity' | 'module' | 'target' | 'message' | 'file';

const EMPTY_REMEDIATION: DiagnosticRemediationSummary = {
  diagnosticId: null,
  autoSafe: [],
  guidedChoices: [],
  primaryAutoSafe: null,
  all: [],
  hasAny: false,
};

function ProblemRemediationAction({
  remediation,
  field,
  disabledReason,
  onPlan,
}: {
  remediation: DiagnosticRemediationSummary;
  field?: FieldDescriptor;
  disabledReason: string;
  onPlan: (diagnosticId: string, actionId: string) => void;
}) {
  const { t, text } = useLocale();
  const [open, setOpen] = useState(false);
  if (!remediation.hasAny || !remediation.diagnosticId) return null;
  const diagnosticId = remediation.diagnosticId;
  const disabled = Boolean(disabledReason);

  // Pure autoSafe diagnostic: single low-noise inline button opening preview dialog.
  if (remediation.primaryAutoSafe && remediation.guidedChoices.length === 0) {
    const actionId = remediation.primaryAutoSafe.actionId;
    return (
      <Button
        variant="ghost"
        size="sm"
        className="problem-fix-btn"
        data-testid="problem-preview-fix-btn"
        disabled={disabled}
        disabledReason={disabled ? disabledReason : undefined}
        icon={<WandSparkles size={iconSize.inline} aria-hidden="true" />}
        onClick={(event) => {
          event.stopPropagation();
          rememberDialogOpener(event.currentTarget);
          onPlan(diagnosticId, actionId);
        }}
      >
        {t('editor.problems.previewFix')}
      </Button>
    );
  }

  // Guided choice diagnostic: present candidate actions with rationale and preferred mark;
  // never auto-apply without explicit user selection.
  const options = [...remediation.all].sort((left, right) =>
    left.preferred === right.preferred ? 0 : left.preferred ? -1 : 1,
  );
  const triggerButton = (
    <Button
      variant="ghost"
      size="sm"
      className="problem-fix-btn problem-guided-choice-btn"
      data-testid="problem-guided-choice-trigger"
      disabled={disabled}
      disabledReason={disabled ? disabledReason : undefined}
      aria-haspopup="dialog"
      aria-expanded={disabled ? false : open}
      icon={<WandSparkles size={iconSize.inline} aria-hidden="true" />}
      onClick={(event) => {
        event.stopPropagation();
      }}
    >
      <span>{t('editor.problems.chooseFix')}</span>
      <ChevronDown size={12} aria-hidden="true" />
    </Button>
  );

  if (disabled) return triggerButton;

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>{triggerButton}</Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          className="problem-guided-choice-popover"
          data-testid="problem-guided-choice-popover"
          role="dialog"
          aria-label={t('editor.problems.chooseFixTitle')}
          side="bottom"
          align="end"
          sideOffset={6}
          collisionPadding={12}
          onClick={(event) => event.stopPropagation()}
        >
          <header className="problem-guided-choice-head">
            <strong>{t('editor.problems.chooseFixTitle')}</strong>
          </header>
          <div
            className="problem-guided-choice-list"
            role="group"
            aria-label={t('editor.problems.chooseFixTitle')}
            tabIndex={0}
          >
            {options.map((option) => {
              const valuePreview = formatRemediationCandidatePreview(option, field, t);
              return (
                <Button
                  key={option.actionId}
                  variant="ghost"
                  size="sm"
                  className="problem-guided-choice-option"
                  data-testid="problem-guided-choice-option"
                  data-action-id={option.actionId}
                  data-preferred={option.preferred ? 'true' : undefined}
                  onClick={(event) => {
                    event.stopPropagation();
                    if (disabled) return;
                    setOpen(false);
                    rememberDialogOpener();
                    onPlan(diagnosticId, option.actionId);
                  }}
                >
                  <span className="problem-guided-choice-option-main">
                    <span className="problem-guided-choice-option-head">
                      <span className="problem-guided-choice-rationale">
                        {text(option.rationale)}
                      </span>
                      {option.preferred ? (
                        <Badge
                          tone="info"
                          className="problem-guided-preferred-badge"
                          data-testid="problem-guided-preferred-badge"
                        >
                          {t('editor.problems.recommendedFix')}
                        </Badge>
                      ) : null}
                    </span>
                    {valuePreview ? (
                      <span className="problem-guided-choice-value mono">{valuePreview}</span>
                    ) : null}
                  </span>
                </Button>
              );
            })}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/**
 * Automatic diagnostics, explicit validation findings and standard-input findings in one
 * table (ADR 0020 decision 5): sortable, filtered by severity, module and text.
 */
export function ProblemsTable({ controller: c }: { controller: ProblemsView }) {
  const { t, text } = useLocale();
  const { resolve, locate, targets } = useLocate(c);
  const [shown, setShown] = useState<Set<Severity>>(() => new Set(severities));
  const [module, setModule] = useState('');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<{ key: SortKey; ascending: boolean }>({
    key: 'severity',
    ascending: true,
  });
  const [current, setCurrent] = useState<string | null>(null);
  const canDomainRoute = Boolean(
    typeof c.focusCommunication === 'function' ||
    typeof c.focusDiagnostics === 'function' ||
    typeof c.focusScheduling === 'function' ||
    typeof c.focusSystemIo === 'function',
  );
  const commModel = useMemo(
    () =>
      canDomainRoute && c.projection
        ? buildCommunicationModel(
            c.projection,
            c.integrationInspection ?? null,
            c.changes ?? [],
            new Map(),
            c.savedValues ?? null,
          )
        : null,
    [canDomainRoute, c.projection, c.integrationInspection, c.changes, c.savedValues],
  );
  const diagModel = useMemo(
    () =>
      canDomainRoute && c.projection
        ? buildDiagnosticsModel(c.projection, c.integrationInspection ?? null, c.changes ?? [])
        : null,
    [canDomainRoute, c.projection, c.integrationInspection, c.changes],
  );
  const supportsRoute = (route: SmartFixRoute | null): SmartFixRoute | null => {
    if (!route) return null;
    if (route.domain === 'communication' && typeof c.focusCommunication === 'function')
      return route;
    if (route.domain === 'diagnostics' && typeof c.focusDiagnostics === 'function') return route;
    if (route.domain === 'scheduling' && typeof c.focusScheduling === 'function') return route;
    if (route.domain === 'system-io' && typeof c.focusSystemIo === 'function') return route;
    return null;
  };
  const navigateSmartFix = async (route: SmartFixRoute) => {
    await c.guardContext(message('activity.locate'), () => {
      if (route.domain === 'communication') {
        c.focusCommunication(route.focus);
      } else if (route.domain === 'diagnostics') {
        c.focusDiagnostics(route.focus);
      } else if (route.domain === 'system-io') {
        c.focusSystemIo(route.focus);
      } else {
        c.focusScheduling(route.focus);
      }
    });
  };
  const moduleOf = (objectId: string | null) =>
    (objectId ? moduleName(targets.objects.get(objectId) ?? { definitionId: null }) : null) ?? '';
  const editActionReason = c.actionReason ? text(c.actionReason('edit')) : '';
  const hasUnappliedDrafts = Boolean(
    c.unapplied || (c.changes?.length ?? 0) > 0 || c.integrationUnapplied,
  );
  const fixDisabledReason = c.busy
    ? t('shell.busy', { operation: text(c.busy) })
    : c.updateInstalling
      ? t('shell.app.updateInstallingShort')
      : editActionReason || (hasUnappliedDrafts ? t('shell.reason.draft') : '');
  const batchSafeSelections = useMemo(
    () => collectBatchAutoSafeSelections(c.diagnostics),
    [c.diagnostics],
  );
  const canPlanFixes = typeof c.planDiagnosticFixes === 'function';
  const rows: Row[] = [];
  c.diagnostics.forEach((issue, index) => {
    const located = resolve(issue);
    const field = issue.fieldId ? targets.fields.get(issue.fieldId) : undefined;
    const obj = located?.objectId ? targets.objects.get(located.objectId) : undefined;
    const path = issue.path ?? obj?.path ?? '';
    const mod = moduleOf(located?.objectId ?? null);
    const remedyText = text(issue.remedy);
    const guidance = deriveProblemGuidance({
      severity: issue.severity,
      scope: issue.scope,
      remedy: remedyText,
      field,
      t,
    });
    const remediation = summarizeDiagnosticRemediations(issue);
    const smartFix = supportsRoute(
      resolveSmartFixRoute({
        module: mod,
        object: obj,
        path,
        comm: commModel,
        diag: diagModel,
        linProjection: c.linProjection ?? null,
      }),
    );
    rows.push({
      key: `diagnostic-${index}`,
      severity: issue.severity,
      code: issue.code,
      module: mod,
      target: field ? `${path ?? ''} · ${fieldName(field)}` : (path ?? ''),
      message: text(issue.message),
      remedy: remedyText,
      impact: t(guidance.impactKey),
      hint: guidance.hint,
      field,
      remediation,
      file: displayPath(issue.file ?? ''),
      locate: located,
      smartFix,
      detail: issue,
    });
  });
  c.issues.forEach((issue, index) => {
    const located = resolve({ path: issue.path, file: issue.file });
    const obj = located?.objectId ? targets.objects.get(located.objectId) : undefined;
    const mod = moduleOf(located?.objectId ?? null);
    const guidance = deriveProblemGuidance({ severity: issue.severity, t });
    const smartFix = supportsRoute(
      resolveSmartFixRoute({
        module: mod,
        object: obj,
        path: issue.path,
        comm: commModel,
        diag: diagModel,
        linProjection: c.linProjection ?? null,
      }),
    );
    rows.push({
      key: `workspace-${index}`,
      severity: issue.severity,
      code: issue.code,
      module: mod,
      target: issue.path ?? '',
      message: text(issue.message),
      remedy: '',
      impact: t(guidance.impactKey),
      hint: guidance.hint,
      remediation: EMPTY_REMEDIATION,
      file: displayPath(issue.file ?? ''),
      locate: located,
      smartFix,
      detail: issue,
    });
  });
  distinct(c.integrationIssues).forEach((issue, index) => {
    const located = resolve({ path: issue.object, file: issue.file });
    const obj = located?.objectId ? targets.objects.get(located.objectId) : undefined;
    const mod = moduleOf(located?.objectId ?? null);
    const remedyText = text(issue.remedy);
    const guidance = deriveProblemGuidance({
      severity: 'error',
      scope: 'integration',
      remedy: remedyText,
      t,
    });
    const smartFix = supportsRoute(
      resolveSmartFixRoute({
        module: mod,
        object: obj,
        path: issue.object,
        comm: commModel,
        diag: diagModel,
        linProjection: c.linProjection ?? null,
      }),
    );
    rows.push({
      key: `standard-${index}`,
      severity: 'error',
      code: `${issue.code} · ${t(editorCategoryKeys[issue.category])}`,
      module: mod,
      target: issue.object ?? '',
      message: text(issue.message),
      remedy: remedyText,
      impact: t(guidance.impactKey),
      hint: guidance.hint,
      remediation: EMPTY_REMEDIATION,
      file: displayPath(issue.file ?? ''),
      locate: located,
      smartFix,
      detail: issue,
    });
  });
  const modules = [...new Set(rows.map((row) => row.module).filter(Boolean))].sort();
  const counts = Object.fromEntries(
    severities.map((severity) => [
      severity,
      rows.filter((row) => row.severity === severity).length,
    ]),
  ) as Record<Severity, number>;
  const needle = query.trim().toLocaleLowerCase();
  const order = (row: Row): string | number =>
    sort.key === 'severity' ? severities.indexOf(row.severity) : row[sort.key];
  const visible = rows
    .filter(
      (row) =>
        shown.has(row.severity) &&
        (!module || row.module === module) &&
        (!needle ||
          [row.code, row.module, row.target, row.message, row.file]
            .join(' ')
            .toLocaleLowerCase()
            .includes(needle)),
    )
    .sort((left, right) => {
      const a = order(left);
      const b = order(right);
      const primary =
        typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b));
      // Ties keep severity, then module, so the default reads errors first per module.
      return (
        (sort.ascending ? primary : -primary) ||
        severities.indexOf(left.severity) - severities.indexOf(right.severity) ||
        left.module.localeCompare(right.module)
      );
    });
  const header = (key: SortKey, label: string) => {
    const active = sort.key === key;
    const Arrow = sort.ascending ? ArrowUp : ArrowDown;
    return (
      <th scope="col" aria-sort={active ? (sort.ascending ? 'ascending' : 'descending') : 'none'}>
        <Button
          variant="ghost"
          size="sm"
          className="sort-button"
          icon={active ? <Arrow size={iconSize.inline} aria-hidden="true" /> : undefined}
          onClick={() => setSort({ key, ascending: active ? !sort.ascending : true })}
        >
          {label}
        </Button>
      </th>
    );
  };
  return (
    <>
      <div className="problem-filters" role="group" aria-label={t('editor.problems.filters')}>
        {severities.map((severity) => {
          const Icon = severityIcons[severity];
          return (
            <Button
              key={severity}
              variant="ghost"
              size="sm"
              className={`problem-severity-btn severity-${severity}`}
              aria-pressed={shown.has(severity)}
              icon={<Icon size={iconSize.inline} aria-hidden="true" />}
              onClick={() =>
                setShown((previous) => {
                  const next = new Set(previous);
                  if (next.has(severity)) next.delete(severity);
                  else next.add(severity);
                  return next;
                })
              }
            >
              {t(editorSeverityKeys[severity])}
              <small>{counts[severity]}</small>
            </Button>
          );
        })}
        <SelectField
          ariaLabel={t('editor.problems.module')}
          variant="compact"
          value={module}
          onValueChange={setModule}
          options={[
            { value: '', label: t('editor.problems.allModules') },
            ...modules.map((name) => ({ value: name, label: name })),
          ]}
        />
        <input
          aria-label={t('editor.problems.search')}
          placeholder={t('editor.problems.search')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        {canPlanFixes && batchSafeSelections.length >= 1 ? (
          <Button
            variant="secondary"
            size="sm"
            className="problems-batch-safe-fix-btn"
            data-testid="problems-batch-safe-fix-btn"
            disabled={Boolean(fixDisabledReason)}
            disabledReason={fixDisabledReason || undefined}
            icon={<WandSparkles size={iconSize.inline} aria-hidden="true" />}
            onClick={(event) => {
              rememberDialogOpener(event.currentTarget);
              void c.planDiagnosticFixes(batchSafeSelections, 'batch');
            }}
          >
            {t('editor.problems.previewSafeFixes', { count: batchSafeSelections.length })}
          </Button>
        ) : null}
      </div>
      {rows.length ? (
        <div className="table-wrap" data-allow-hscroll="true">
          <table className="data-table problems-table">
            <colgroup>
              <col className="col-severity" />
              <col className="col-module" />
              <col className="col-target" />
              <col />
              <col className="col-file" />
              <col className="col-actions" />
            </colgroup>
            <thead>
              <tr>
                {header('severity', t('editor.problems.severity'))}
                {header('module', t('editor.container.module'))}
                {header('target', t('editor.problems.target'))}
                {header('message', t('editor.problems.message'))}
                {header('file', t('editor.problems.file'))}
                <th scope="col">
                  <span className="visually-hidden">{t('editor.problems.actions')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => {
                const Icon = severityIcons[row.severity];
                const goTree = () => {
                  setCurrent(row.key);
                  if (row.locate) void locate(row.locate);
                };
                const goPrimary = () => {
                  setCurrent(row.key);
                  if (row.smartFix) {
                    void navigateSmartFix(row.smartFix);
                  } else if (row.locate) {
                    void locate(row.locate);
                  }
                };
                return (
                  <tr
                    key={row.key}
                    data-problem-code={row.code}
                    className={row.severity}
                    tabIndex={0}
                    aria-current={current === row.key ? 'true' : undefined}
                    onClick={() => setCurrent(row.key)}
                    onDoubleClick={goPrimary}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' && event.target === event.currentTarget) {
                        event.preventDefault();
                        goPrimary();
                      }
                    }}
                  >
                    <td className={`severity-${row.severity}`}>
                      <Icon size={iconSize.inline} aria-hidden="true" />
                      {t(editorSeverityKeys[row.severity])}
                    </td>
                    <td>{row.module}</td>
                    <td className="mono" title={row.target}>
                      {row.target}
                    </td>
                    <td
                      className="problem-message-cell"
                      title={[row.message, row.impact, row.hint].filter(Boolean).join('\n')}
                    >
                      <div className="problem-main-line">
                        <span className="mono secondary problem-code">{row.code}</span>{' '}
                        <span className="problem-message">{row.message}</span>
                      </div>
                      <div className="problem-guidance-line">
                        <span className={`problem-impact severity-${row.severity}`}>
                          {row.impact}
                        </span>
                        {row.remediation.hasAny &&
                        !row.remediation.primaryAutoSafe &&
                        row.remediation.guidedChoices.length > 0 ? (
                          <Badge
                            tone="warning"
                            emphasis="inline"
                            className="problem-choice-required-badge"
                            data-testid="problem-choice-required-badge"
                          >
                            {t('editor.problems.choiceRequiredBadge')}
                          </Badge>
                        ) : null}
                        {row.hint ? <span className="problem-hint">{row.hint}</span> : null}
                      </div>
                    </td>
                    <td className="mono" title={row.file}>
                      {row.file}
                    </td>
                    <td className="problem-actions">
                      {row.smartFix ? (
                        <>
                          <Button
                            variant="secondary"
                            size="sm"
                            data-testid="problem-smart-fix-btn"
                            onClick={(event) => {
                              event.stopPropagation();
                              goPrimary();
                            }}
                          >
                            {t(row.smartFix.labelKey)}
                          </Button>
                          {row.locate ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              data-testid="problem-ecuc-tree-btn"
                              title={t('editor.problems.viewInEcucTree')}
                              onClick={(event) => {
                                event.stopPropagation();
                                goTree();
                              }}
                            >
                              {t('editor.problems.inEcucTree')}
                            </Button>
                          ) : null}
                        </>
                      ) : row.locate ? (
                        <Button variant="secondary" size="sm" onClick={goTree}>
                          {row.locate.objectId ? t('action.locate') : t('editor.common.viewSource')}
                        </Button>
                      ) : (
                        <small>{t('editor.tools.unqualifiedTarget')}</small>
                      )}
                      {canPlanFixes ? (
                        <ProblemRemediationAction
                          remediation={row.remediation}
                          field={row.field}
                          disabledReason={fixDisabledReason}
                          onPlan={(diagnosticId, actionId) => {
                            void c.planDiagnosticFixes([{ diagnosticId, actionId }], 'single');
                          }}
                        />
                      ) : null}
                      <CopyText
                        text={JSON.stringify(row.detail, null, 2)}
                        label={t('action.copyDetails')}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!visible.length ? (
            <EmptyState
              compact
              title={t('editor.problems.noMatch')}
              action={{
                label: t('editor.problems.resetFilters'),
                variant: 'ghost',
                onClick: () => {
                  setShown(new Set(severities));
                  setModule('');
                  setQuery('');
                },
              }}
            />
          ) : null}
        </div>
      ) : null}
    </>
  );
}

/** Compact 1-click re-validation button rendered in the Problems drawer header. */
export function ProblemsValidateAction({ controller: c }: { controller: ProblemsView }) {
  const { text } = useLocale();
  const reasonId = useId();
  const validateCommand = c.commands?.find((entry) => entry.id === 'validate');
  if (!validateCommand) return null;
  const reason = text(validateCommand.reason);
  const tooltipLabel = reason
    ? `${text(validateCommand.label)} · ${reason}`
    : text(validateCommand.label);
  return (
    <>
      <Tooltip label={tooltipLabel}>
        <CommandButton
          command={validateCommand}
          variant="ghost"
          size="sm"
          className="tool-header-validate"
          data-testid="problems-validate-btn"
          reasonId={reason ? reasonId : undefined}
          icon={<ListChecks size={iconSize.inline} aria-hidden="true" />}
        >
          <span className="tool-header-validate-label">{text(validateCommand.label)}</span>
        </CommandButton>
      </Tooltip>
      {reason ? (
        <span id={reasonId} className="visually-hidden">
          {reason}
        </span>
      ) : null}
    </>
  );
}

const REPORT_FORMAT_OPTIONS: ReadonlyArray<{
  format: ReportFormat;
  ext: string;
  titleKey: string;
  descKey: string;
  Icon: typeof FileText;
}> = [
  {
    format: 'html',
    ext: '.html',
    titleKey: 'editor.problems.exportFormatHtml',
    descKey: 'editor.problems.exportFormatHtmlDesc',
    Icon: FileText,
  },
  {
    format: 'sarif',
    ext: '.sarif',
    titleKey: 'editor.problems.exportFormatSarif',
    descKey: 'editor.problems.exportFormatSarifDesc',
    Icon: FileCode2,
  },
  {
    format: 'json',
    ext: '.json',
    titleKey: 'editor.problems.exportFormatJson',
    descKey: 'editor.problems.exportFormatJsonDesc',
    Icon: FileJson,
  },
];

/** Compact validation-report export popover (HTML / SARIF 2.1.0 / JSON) in the Problems drawer header. */
export function ProblemsExportReportAction({ controller: c }: { controller: ProblemsView }) {
  const { t, text } = useLocale();
  const [open, setOpen] = useState(false);
  const reasonId = useId();
  const exportCommand = c.commands?.find((entry) => entry.id === 'export-validation-report');
  if (!exportCommand) return null;

  const reason = text(exportCommand.reason);
  const disabled = Boolean(reason);
  const tooltipLabel = reason
    ? `${text(exportCommand.label)} · ${reason}`
    : text(exportCommand.label);

  const errorCount =
    c.diagnostics.filter((item) => item.severity === 'error').length +
    c.issues.filter((item) => item.severity === 'error').length +
    distinct(c.integrationIssues).length;
  const warningCount =
    c.diagnostics.filter((item) => item.severity === 'warning').length +
    c.issues.filter((item) => item.severity === 'warning').length;
  const passed = errorCount === 0;

  const handleSelectFormat = (format: ReportFormat) => {
    setOpen(false);
    void c.exportValidationReport?.(format);
  };

  return (
    <>
      <Popover.Root
        open={disabled ? false : open}
        onOpenChange={(next) => {
          if (!disabled) setOpen(next);
        }}
      >
        <Tooltip label={tooltipLabel}>
          <Popover.Trigger asChild>
            <Button
              variant="ghost"
              size="sm"
              className="tool-header-validate tool-header-export-report"
              data-testid="problems-export-report-btn"
              aria-disabled={disabled ? 'true' : undefined}
              aria-describedby={reason ? reasonId : undefined}
              aria-haspopup="dialog"
              aria-expanded={disabled ? false : open}
              icon={<FileDown size={iconSize.inline} aria-hidden="true" />}
              onClick={(event) => {
                if (disabled) {
                  event.preventDefault();
                }
              }}
            >
              <span className="tool-header-validate-label">{text(exportCommand.label)}</span>
              <ChevronDown size={12} className="tool-header-export-caret" aria-hidden="true" />
            </Button>
          </Popover.Trigger>
        </Tooltip>
        <Popover.Portal>
          <Popover.Content
            className="problems-export-popover"
            data-testid="problems-export-report-popover"
            role="dialog"
            aria-label={text(exportCommand.label)}
            side="top"
            align="end"
            sideOffset={6}
            collisionPadding={12}
          >
            <header className="problems-export-head">
              <strong className="problems-export-title">{text(exportCommand.label)}</strong>
              <span
                className={`problems-export-verdict ${passed ? 'is-pass' : 'is-fail'}`}
                data-testid="problems-export-verdict"
              >
                {passed ? (
                  <CircleCheck size={12} aria-hidden="true" />
                ) : (
                  <CircleX size={12} aria-hidden="true" />
                )}
                <span>
                  {passed
                    ? t('editor.problems.exportSummaryPass', { warnings: warningCount })
                    : t('editor.problems.exportSummaryFail', {
                        errors: errorCount,
                        warnings: warningCount,
                      })}
                </span>
              </span>
            </header>
            <div
              className="problems-export-options"
              role="group"
              aria-label={text(exportCommand.label)}
            >
              {REPORT_FORMAT_OPTIONS.map(({ format, ext, titleKey, descKey, Icon }) => (
                <Button
                  key={format}
                  variant="ghost"
                  size="md"
                  className="problems-export-option"
                  data-testid={`problems-export-option-${format}`}
                  icon={
                    <span className="problems-export-option-icon" aria-hidden="true">
                      <Icon size={15} />
                    </span>
                  }
                  onClick={() => handleSelectFormat(format)}
                >
                  <span className="problems-export-option-copy">
                    <span className="problems-export-option-head">
                      <span className="problems-export-option-title">{t(titleKey)}</span>
                      <span className="problems-export-option-ext mono">{ext}</span>
                    </span>
                    <span className="problems-export-option-desc">{t(descKey)}</span>
                  </span>
                </Button>
              ))}
            </div>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      {reason ? (
        <span id={reasonId} className="visually-hidden">
          {reason}
        </span>
      ) : null}
    </>
  );
}

/** The last rejected change, one field per line, locatable when it names an existing object. */
export function RejectionDetails({ controller: c }: { controller: ProblemsView }) {
  const { t, text } = useLocale();
  const { resolve, locate } = useLocate(c);
  if (!c.rejection) return null;
  const item = (diagnostic: RejectedDiagnostic, index: number) => {
    const target = resolve(diagnostic);
    const Icon = severityIcons[diagnostic.severity];
    const rows: [string, ReactNode][] = [
      [
        t('editor.problems.severity'),
        <span className={`severity-${diagnostic.severity}`}>
          <Icon size={iconSize.inline} aria-hidden="true" />
          {t(editorSeverityKeys[diagnostic.severity])}
        </span>,
      ],
      [t('editor.problems.code'), <span className="mono">{diagnostic.code || '—'}</span>],
      [
        t('editor.problems.message'),
        <>
          {text(diagnostic.message)}
          {text(diagnostic.remedy) ? <small>{text(diagnostic.remedy)}</small> : null}
        </>,
      ],
      [
        t('editor.problems.objectPath'),
        <span className="mono path-text">{diagnostic.path || '—'}</span>,
      ],
      [
        t('editor.problems.sourceFile'),
        <span className="mono path-text">
          {diagnostic.file ? displayPath(diagnostic.file) : '—'}
        </span>,
      ],
    ];
    return (
      <div key={index} className="rejection-item">
        <dl className="property-list">
          {rows.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        {target ? (
          <Button variant="secondary" size="sm" onClick={() => void locate(target)}>
            {target.objectId ? t('action.locate') : t('editor.common.viewSource')}
          </Button>
        ) : null}
      </div>
    );
  };
  return (
    <section
      id="rejection-details"
      className="rejection-details"
      tabIndex={-1}
      aria-labelledby="rejection-details-title"
    >
      <header>
        <h3 id="rejection-details-title">{t('editor.problems.rejected')}</h3>
        <CopyText
          text={JSON.stringify(c.rejection.detail, null, 2)}
          label={t('action.copyDetails')}
        />
      </header>
      {c.rejection.items.map(item)}
    </section>
  );
}
