import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { FocusEvent, KeyboardEvent, MutableRefObject, ReactNode } from 'react';
import { ChevronRight, CircleQuestionMark, CircleX, Lock, TriangleAlert } from 'lucide-react';
import { ContextMenu } from 'radix-ui';
import { useLocale, type I18nKey } from '../../i18n';
import { editorValueKindKeys } from '../../i18n/editors';
import type { Workbench } from '../../app/useWorkbench';
import type {
  ConfigurationChange,
  FieldDescriptor,
  ObjectProjection,
  ReferenceState,
  SourceProjection,
  ValueState,
} from '../../ipc/types';
import { Badge, Button, FilterBar, Section } from '../../shared/ui';
import { CollapsiblePanel, EmptyState } from '../../shared/ui/Primitives';
import { SelectField } from '../../shared/ui/SelectField';
import { iconSize } from '../../shared/ui/icons';
import { fieldName } from './batchEditing';
import {
  classifyReferenceState,
  resolveFieldReferenceCandidates,
  sameReferenceState,
} from './referenceLookup';
import { ReferenceTargetPeek, SmartReferenceCombobox } from './SmartReferenceCombobox';
import { areValueStatesEquivalent } from './valueEquivalence';
import { fieldState, multiplicity } from '../project/projectGroups';
import { indexProjection } from '../views/model';
import {
  alternateBase,
  classifyParameterGroup,
  describeValueProvenance,
  isLockReasonRedundantWithScope,
  isRequiredFieldMissing,
  outsideRange,
  resolveFieldEditLock,
  stagedField,
  type GroupedParameters,
  type ParameterGroup,
  type ParameterGroupContext,
} from './fieldMetadata';

type ConfigurationView = Workbench;
type ParameterFilter = 'all' | 'changed' | 'issues';

const LINKED_EDIT_KIND_KEY: Partial<Record<string, I18nKey>> = {
  'transport-policy': 'editor.container.linked.transport-policy',
  'transport-length': 'editor.container.linked.transport-length',
  'signal-setting': 'editor.container.linked.signal-setting',
  'can-id': 'editor.container.linked.can-id',
  'application-period': 'editor.container.linked.application-period',
  'application-com-period': 'editor.container.linked.application-com-period',
};

type AnalyzedField = {
  field: FieldDescriptor;
  object: ObjectProjection;
  source: SourceProjection | undefined;
  staged: Extract<ConfigurationChange, { op: 'set-value' | 'set-reference' }> | undefined;
  errorsCount: number;
  warningsCount: number;
  hasRejection: boolean;
  outOfRange: boolean;
  requiredMissing: boolean;
  changed: boolean;
  hasIssue: boolean;
  issuePinned: boolean;
  context: ParameterGroupContext;
  group: ParameterGroup;
};

type FocusedFieldSnapshot = {
  fieldId: string;
  selectionStart: number | null;
  selectionEnd: number | null;
};

type EquivalentDraft = {
  committed: string;
  typed: string;
};

function isInsideFieldReferencePortal(target: EventTarget | null, fieldId: string): boolean {
  const element =
    target instanceof Element ? target : target instanceof Node ? target.parentElement : null;
  const portal = element?.closest('[data-reference-popover]');
  return portal?.getAttribute('data-reference-popover') === fieldId;
}

export function ParameterCardList({
  controller: c,
  objects,
}: {
  controller: ConfigurationView;
  objects: ObjectProjection[];
}) {
  const { t } = useLocale();
  const [filter, setFilter] = useState<ParameterFilter>('all');
  const [pinnedIssueFieldId, setPinnedIssueFieldId] = useState<string | null>(null);
  const [openHelpIds, setOpenHelpIds] = useState<ReadonlySet<string>>(() => new Set());
  const [equivalentDrafts, setEquivalentDrafts] = useState<Record<string, EquivalentDraft>>({});
  const focusedFieldRef = useRef<FocusedFieldSnapshot | null>(null);

  const selectFilter = (next: ParameterFilter) => {
    setPinnedIssueFieldId(null);
    setFilter(next);
  };
  const pinIssueField = (fieldId: string) => {
    if (filter !== 'issues') return;
    setPinnedIssueFieldId((prev) => (prev === fieldId ? prev : fieldId));
  };
  const releaseIssuePin = (fieldId: string) => {
    setPinnedIssueFieldId((prev) => (prev === fieldId ? null : prev));
  };

  const toggleHelp = (fieldId: string) => {
    setOpenHelpIds((prev) => {
      const next = new Set(prev);
      if (next.has(fieldId)) next.delete(fieldId);
      else next.add(fieldId);
      return next;
    });
  };
  const setFieldEquivalentDraft = (fieldId: string, draft: EquivalentDraft | null) => {
    setEquivalentDrafts((prev) => {
      if (draft === null) {
        if (!(fieldId in prev)) return prev;
        const next = { ...prev };
        delete next[fieldId];
        return next;
      }
      if (prev[fieldId]?.committed === draft.committed && prev[fieldId]?.typed === draft.typed) {
        return prev;
      }
      return { ...prev, [fieldId]: draft };
    });
  };
  const lookup = indexProjection(c.projection);
  const sourcesById = new Map((c.projection?.sources ?? []).map((src) => [src.sourceId, src]));

  const analyzedSections = objects.map((object) => {
    const source = sourcesById.get(object.sourceId);
    const fields = lookup.byObjectIdList.get(object.objectId) ?? [];
    const analyzed: AnalyzedField[] = fields.map((field) => {
      const staged = stagedField(c.changes, field.fieldId);
      const value: ValueState = staged?.op === 'set-value' ? staged.value : field.current;
      const diagnostics = lookup.diagnosticsByFieldId.get(field.fieldId) ?? [];
      const errorsCount = diagnostics.filter((issue) => issue.severity === 'error').length;
      const warningsCount = diagnostics.filter((issue) => issue.severity === 'warning').length;
      const hasRejection = Boolean(c.fieldErrors[field.fieldId]);
      const outOfRange =
        field.kind === 'integer' &&
        value.state === 'explicit' &&
        outsideRange(value.value.lexeme, field);
      const requiredMissing = isRequiredFieldMissing(field, staged);
      const changed =
        Boolean(staged) ||
        (Boolean(c.savedValues) && c.savedValues?.[field.fieldId] !== fieldState(field));
      const hasIssue =
        hasRejection ||
        outOfRange ||
        requiredMissing ||
        diagnostics.some((issue) => issue.severity !== 'info');
      const context: ParameterGroupContext = {
        errorsCount,
        warningsCount,
        hasRejection,
        outOfRange,
        hasStaged: Boolean(staged),
      };
      const group = classifyParameterGroup(field, context);
      return {
        field,
        object,
        source,
        staged,
        errorsCount,
        warningsCount,
        hasRejection,
        outOfRange,
        requiredMissing,
        changed,
        hasIssue,
        issuePinned: filter === 'issues' && pinnedIssueFieldId === field.fieldId,
        context,
        group,
      };
    });
    return { object, source, analyzed };
  });

  const allEntries = analyzedSections.flatMap((section) => section.analyzed);
  const changedCount = allEntries.filter((entry) => entry.changed).length;
  const issueCount = allEntries.filter((entry) => entry.hasIssue).length;
  const hasPinnedEntry =
    pinnedIssueFieldId !== null &&
    allEntries.some((entry) => entry.field.fieldId === pinnedIssueFieldId);
  if (pinnedIssueFieldId !== null && (filter !== 'issues' || !hasPinnedEntry)) {
    setPinnedIssueFieldId(null);
  }

  const activeDefaultSection = c.activeFieldId
    ? analyzedSections.find((section) =>
        section.analyzed.some(
          (entry) => entry.group === 'default' && entry.field.fieldId === c.activeFieldId,
        ),
      )
    : undefined;
  const activeDefaultKey = activeDefaultSection
    ? `${activeDefaultSection.object.objectId}:${c.activeFieldId}`
    : '';
  const [lastActiveDefaultKey, setLastActiveDefaultKey] = useState(activeDefaultKey);
  const [manualDefaultOpen, setManualDefaultOpen] = useState<ReadonlyMap<string, boolean>>(() =>
    activeDefaultSection ? new Map([[activeDefaultSection.object.objectId, true]]) : new Map(),
  );

  if (activeDefaultKey !== lastActiveDefaultKey) {
    setLastActiveDefaultKey(activeDefaultKey);
    if (
      activeDefaultSection &&
      manualDefaultOpen.get(activeDefaultSection.object.objectId) !== true
    ) {
      setManualDefaultOpen((prev) => {
        const next = new Map(prev);
        next.set(activeDefaultSection.object.objectId, true);
        return next;
      });
    }
  }

  const toggleDefaultGroup = (objectId: string) => {
    setManualDefaultOpen((prev) => {
      const next = new Map(prev);
      next.set(objectId, prev.get(objectId) !== true);
      return next;
    });
  };

  const sections = analyzedSections.map(({ object, source, analyzed }) => {
    const visible =
      filter === 'changed'
        ? analyzed.filter((entry) => entry.changed)
        : filter === 'issues'
          ? analyzed.filter((entry) => entry.hasIssue || entry.issuePinned)
          : analyzed;
    const grouped: GroupedParameters<AnalyzedField> = {
      attention: [],
      core: [],
      default: [],
    };
    for (const entry of visible) {
      grouped[entry.group].push(entry);
    }
    return {
      object,
      source,
      entries: visible,
      grouped,
    };
  });

  const hasVisibleFields = sections.some((section) => section.entries.length > 0);

  return (
    <Section className="container-section">
      <div className="section-bar">
        <h3>{t('editor.container.parameters')}</h3>
        {allEntries.length ? (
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
              onClick={() => selectFilter('all')}
            >
              {t('editor.container.filterAll')} ({allEntries.length})
            </Button>
            {changedCount > 0 ? (
              <Button
                variant="ghost"
                size="sm"
                className={filter === 'changed' ? 'inline-filter active' : 'inline-filter'}
                aria-pressed={filter === 'changed'}
                onClick={() => selectFilter('changed')}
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
                onClick={() => selectFilter('issues')}
              >
                {t('editor.container.filterIssues')} ({issueCount})
              </Button>
            ) : null}
          </FilterBar>
        ) : null}
      </div>

      {hasVisibleFields ? (
        <div className="parameter-card-list" data-testid="parameter-card-list">
          {sections.map(({ object, entries, grouped }) =>
            entries.length ? (
              <div
                key={object.objectId}
                className="parameter-object-section"
                data-parameter-section={object.objectId}
              >
                {sections.length > 1 ? (
                  <h4 className="parameter-object-heading mono" title={object.path}>
                    {object.path}
                  </h4>
                ) : null}

                {grouped.attention.length > 0 ? (
                  <AttentionGroupSection entries={grouped.attention}>
                    {grouped.attention.map((entry) => (
                      <ParameterCard
                        key={entry.field.fieldId}
                        controller={c}
                        entry={entry}
                        group="attention"
                        helpOpen={openHelpIds.has(entry.field.fieldId)}
                        onToggleHelp={() => toggleHelp(entry.field.fieldId)}
                        equivalentDraft={equivalentDrafts[entry.field.fieldId] ?? null}
                        onEquivalentDraftChange={(draft) =>
                          setFieldEquivalentDraft(entry.field.fieldId, draft)
                        }
                        onPinIssueField={() => pinIssueField(entry.field.fieldId)}
                        onReleaseIssuePin={() => releaseIssuePin(entry.field.fieldId)}
                        focusedFieldRef={focusedFieldRef}
                      />
                    ))}
                  </AttentionGroupSection>
                ) : null}

                {grouped.core.length > 0 ? (
                  <div className="parameter-group parameter-group-core" data-parameter-group="core">
                    <div className="parameter-group-head">
                      <div className="parameter-group-title-row">
                        <h4 className="parameter-group-title">
                          {t('editor.container.group.core')}
                        </h4>
                        <span className="parameter-group-count mono">
                          {t('editor.container.group.count', { count: grouped.core.length })}
                        </span>
                      </div>
                    </div>
                    <div className="parameter-card-stack">
                      {grouped.core.map((entry) => (
                        <ParameterCard
                          key={entry.field.fieldId}
                          controller={c}
                          entry={entry}
                          group="core"
                          helpOpen={openHelpIds.has(entry.field.fieldId)}
                          onToggleHelp={() => toggleHelp(entry.field.fieldId)}
                          equivalentDraft={equivalentDrafts[entry.field.fieldId] ?? null}
                          onEquivalentDraftChange={(draft) =>
                            setFieldEquivalentDraft(entry.field.fieldId, draft)
                          }
                          onPinIssueField={() => pinIssueField(entry.field.fieldId)}
                          onReleaseIssuePin={() => releaseIssuePin(entry.field.fieldId)}
                          focusedFieldRef={focusedFieldRef}
                        />
                      ))}
                    </div>
                  </div>
                ) : null}

                {grouped.default.length > 0 ? (
                  <DefaultGroupSection
                    entries={grouped.default}
                    hasAttentionOrCore={grouped.attention.length > 0 || grouped.core.length > 0}
                    filter={filter}
                    manualOpen={manualDefaultOpen.get(object.objectId) === true}
                    onToggleOpen={() => toggleDefaultGroup(object.objectId)}
                  >
                    {grouped.default.map((entry) => (
                      <ParameterCard
                        key={entry.field.fieldId}
                        controller={c}
                        entry={entry}
                        group="default"
                        helpOpen={openHelpIds.has(entry.field.fieldId)}
                        onToggleHelp={() => toggleHelp(entry.field.fieldId)}
                        equivalentDraft={equivalentDrafts[entry.field.fieldId] ?? null}
                        onEquivalentDraftChange={(draft) =>
                          setFieldEquivalentDraft(entry.field.fieldId, draft)
                        }
                        onPinIssueField={() => pinIssueField(entry.field.fieldId)}
                        onReleaseIssuePin={() => releaseIssuePin(entry.field.fieldId)}
                        focusedFieldRef={focusedFieldRef}
                      />
                    ))}
                  </DefaultGroupSection>
                ) : null}
              </div>
            ) : null,
          )}
        </div>
      ) : (
        <EmptyState
          compact
          title={
            allEntries.length ? t('editor.container.noFilterMatch') : t('editor.objects.noFields')
          }
          action={
            allEntries.length
              ? {
                  label: t('editor.problems.resetFilters'),
                  variant: 'ghost',
                  onClick: () => selectFilter('all'),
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

function AttentionGroupSection({
  entries,
  children,
}: {
  entries: readonly AnalyzedField[];
  children: ReactNode;
}) {
  const { t } = useLocale();
  const errorCount = entries.filter(
    (item) => item.errorsCount > 0 || item.hasRejection || item.outOfRange,
  ).length;
  const warningCount = entries.filter((item) => item.warningsCount > 0).length;
  const stagedCount = entries.filter((item) => Boolean(item.staged)).length;
  const missingCount = entries.filter((item) => item.requiredMissing).length;

  return (
    <div className="parameter-group parameter-group-attention" data-parameter-group="attention">
      <div className="parameter-group-head">
        <div className="parameter-group-title-row">
          <h4 className="parameter-group-title">{t('editor.container.group.attention')}</h4>
          <span className="parameter-group-count mono">
            {t('editor.container.group.count', { count: entries.length })}
          </span>
        </div>
        <div className="parameter-group-summary">
          {errorCount > 0 ? (
            <Badge tone="error" emphasis="inline">
              {t('editor.container.summaryErrors', { count: errorCount })}
            </Badge>
          ) : null}
          {warningCount > 0 ? (
            <Badge tone="warning" emphasis="inline">
              {t('editor.container.summaryWarnings', { count: warningCount })}
            </Badge>
          ) : null}
          {stagedCount > 0 ? (
            <Badge tone="warning" emphasis="inline" icon={null}>
              {t('editor.container.summaryStaged', { count: stagedCount })}
            </Badge>
          ) : null}
          {missingCount > 0 ? (
            <Badge tone="warning" emphasis="inline" icon={null}>
              {t('editor.container.summaryMissing', { count: missingCount })}
            </Badge>
          ) : null}
        </div>
      </div>
      <div className="parameter-card-stack">{children}</div>
    </div>
  );
}

function DefaultGroupSection({
  entries,
  hasAttentionOrCore,
  filter,
  manualOpen,
  onToggleOpen,
  children,
}: {
  entries: readonly AnalyzedField[];
  hasAttentionOrCore: boolean;
  filter: ParameterFilter;
  manualOpen: boolean;
  onToggleOpen: () => void;
  children: ReactNode;
}) {
  const { t } = useLocale();
  const panelId = useId();
  const forceOpen = !hasAttentionOrCore || filter !== 'all';
  const expanded = forceOpen || manualOpen;

  return (
    <div
      className="parameter-group parameter-group-default"
      data-parameter-group="default"
      data-open={expanded ? 'true' : 'false'}
    >
      <div className="parameter-group-head">
        {forceOpen ? (
          <div className="parameter-group-title-row">
            <h4 className="parameter-group-title">{t('editor.container.group.default')}</h4>
            <span className="parameter-group-count mono">
              {t('editor.container.group.count', { count: entries.length })}
            </span>
          </div>
        ) : (
          <Button
            variant="ghost"
            size="sm"
            className="parameter-group-toggle"
            data-testid="parameter-default-group-toggle"
            aria-expanded={expanded}
            aria-controls={panelId}
            aria-label={t('editor.container.group.toggleDefault', { count: entries.length })}
            onClick={onToggleOpen}
            icon={
              <ChevronRight
                size={iconSize.inline}
                className="collapsible-chevron"
                data-open={expanded ? 'true' : 'false'}
                aria-hidden="true"
              />
            }
          >
            <span className="parameter-group-title">{t('editor.container.group.default')}</span>
            <span className="parameter-group-count mono">
              {expanded
                ? t('editor.container.group.count', { count: entries.length })
                : t('editor.container.group.defaultCollapsed', { count: entries.length })}
            </span>
          </Button>
        )}
      </div>
      <CollapsiblePanel open={expanded} id={panelId}>
        <div className="parameter-card-stack parameter-group-default-body">{children}</div>
      </CollapsiblePanel>
    </div>
  );
}

function ParameterCard({
  controller: c,
  entry,
  group,
  helpOpen,
  onToggleHelp,
  equivalentDraft,
  onEquivalentDraftChange,
  onPinIssueField,
  onReleaseIssuePin,
  focusedFieldRef,
}: {
  controller: ConfigurationView;
  entry: AnalyzedField;
  group: ParameterGroup;
  helpOpen: boolean;
  onToggleHelp: () => void;
  equivalentDraft: EquivalentDraft | null;
  onEquivalentDraftChange: (draft: EquivalentDraft | null) => void;
  onPinIssueField: () => void;
  onReleaseIssuePin: () => void;
  focusedFieldRef: MutableRefObject<FocusedFieldSnapshot | null>;
}) {
  const { field, object, source, staged, outOfRange, requiredMissing } = entry;
  const { t, text } = useLocale();
  const helpId = useId();
  const cardRef = useRef<HTMLElement>(null);
  const contextMenuRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const applyButtonRef = useRef<HTMLButtonElement>(null);
  const openReferenceOverlaysRef = useRef<Set<'combobox' | 'peek'>>(new Set());
  const onReleaseIssuePinRef = useRef(onReleaseIssuePin);
  useLayoutEffect(() => {
    onReleaseIssuePinRef.current = onReleaseIssuePin;
  }, [onReleaseIssuePin]);
  const cardPressRef = useRef<{
    active: boolean;
    target: HTMLElement | null;
    deferredBlur: boolean;
    cleanupListeners: (() => void) | null;
    fallbackTimer: number | null;
  }>({
    active: false,
    target: null,
    deferredBlur: false,
    cleanupListeners: null,
    fallbackTimer: null,
  });
  // A canceled press can finish before the hovered Peek's close timer fires.
  const pendingDeferredBlurRef = useRef(false);
  useLayoutEffect(() => {
    if (!entry.issuePinned) pendingDeferredBlurRef.current = false;
  }, [entry.issuePinned]);
  const isInsideCard = useCallback(
    (target: EventTarget | null) =>
      (target instanceof Node &&
        (cardRef.current?.contains(target) || contextMenuRef.current?.contains(target))) ||
      isInsideFieldReferencePortal(target, field.fieldId),
    [field.fieldId],
  );
  const setReferenceOverlayOpen = useCallback(
    (source: 'combobox' | 'peek', open: boolean) => {
      if (open) {
        openReferenceOverlaysRef.current.add(source);
      } else {
        openReferenceOverlaysRef.current.delete(source);
        if (
          pendingDeferredBlurRef.current &&
          !cardPressRef.current.active &&
          openReferenceOverlaysRef.current.size === 0
        ) {
          pendingDeferredBlurRef.current = false;
          if (!isInsideCard(document.activeElement)) onReleaseIssuePinRef.current();
        }
      }
    },
    [isInsideCard],
  );
  const handleComboboxOverlayOpenChange = useCallback(
    (open: boolean) => setReferenceOverlayOpen('combobox', open),
    [setReferenceOverlayOpen],
  );
  const handlePeekOverlayOpenChange = useCallback(
    (open: boolean) => setReferenceOverlayOpen('peek', open),
    [setReferenceOverlayOpen],
  );
  const clearCardPressGuard = useCallback(() => {
    const state = cardPressRef.current;
    if (state.fallbackTimer !== null) {
      window.clearTimeout(state.fallbackTimer);
      state.fallbackTimer = null;
    }
    if (state.cleanupListeners) {
      state.cleanupListeners();
      state.cleanupListeners = null;
    }
    state.active = false;
    state.target = null;
    state.deferredBlur = false;
  }, []);
  useEffect(() => clearCardPressGuard, [clearCardPressGuard]);

  // Preserve keyboard focus & caret when editing transitions a card across groups.
  useLayoutEffect(() => {
    const snapshot = focusedFieldRef.current;
    if (!snapshot || snapshot.fieldId !== field.fieldId) return;
    const target = inputRef.current ?? document.getElementById(`field-${field.fieldId}`);
    if (!target || document.activeElement === target || target.closest('[inert]')) return;
    target.focus({ preventScroll: true });
    if (
      target instanceof HTMLInputElement &&
      snapshot.selectionStart !== null &&
      snapshot.selectionEnd !== null
    ) {
      try {
        target.setSelectionRange(snapshot.selectionStart, snapshot.selectionEnd);
      } catch {
        // Non-text inputs ignore selection ranges.
      }
    }
  }, [field.fieldId, focusedFieldRef, group]);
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
  const invalid = errors.length > 0 || Boolean(rejection) || outOfRange;
  // Busy only pauses input (read-only keeps focus); other reasons make the card stream read-only.
  const blocked = Boolean(c.actionReason('prepare-change')) && !c.busy;
  const editable = field.writable && !blocked;
  const modified = Boolean(c.savedValues) && c.savedValues?.[field.fieldId] !== fieldState(field);
  const nonDefault =
    explicit && field.defaultValue !== null && lexeme !== field.defaultValue.lexeme;
  const provenance = describeValueProvenance(field.provenance, t);
  const lockInfo =
    !field.writable || field.lock ? resolveFieldEditLock(field, object, source) : null;
  const name = fieldName(field);
  const errorId = `field-error-${field.fieldId}`;
  const { candidates, annotatedCandidates, eligibleCandidates } = resolveFieldReferenceCandidates(
    c.projection,
    field,
  );
  const referenceStatus =
    field.kind === 'reference'
      ? classifyReferenceState(reference, c.projection, eligibleCandidates)
      : null;

  const stage = (change: ConfigurationChange) => {
    if (!c.busy) c.stageChange(change);
  };
  const stageValue = (next: ValueState, typedText?: string) => {
    if (c.busy) return;
    if (areValueStatesEquivalent(field.kind, field.current, next)) {
      if (typedText !== undefined && committedLexeme !== null && typedText !== committedLexeme) {
        onEquivalentDraftChange({ committed: committedLexeme, typed: typedText });
      } else {
        onEquivalentDraftChange(null);
      }
      c.discardChanges(field.fieldId);
      return;
    }
    onEquivalentDraftChange(null);
    stage({
      op: 'set-value',
      changeId: field.fieldId,
      field: { kind: 'existing', fieldId: field.fieldId },
      expected: field.current,
      value: next,
    });
  };
  const stageReference = (next: ReferenceState) => {
    if (c.busy) return;
    if (sameReferenceState(field.reference, next)) {
      c.discardChanges(field.fieldId);
      return;
    }
    stage({
      op: 'set-reference',
      changeId: field.fieldId,
      field: { kind: 'existing', fieldId: field.fieldId },
      expected: field.reference ?? { state: 'absent' },
      value: next,
    });
  };
  const beginCardPressGuard = useCallback(
    (button: number | undefined, target: HTMLElement | null) => {
      if (typeof button === 'number' && button !== 0) return;
      if (!target) return;
      const state = cardPressRef.current;
      if (state.fallbackTimer !== null) {
        window.clearTimeout(state.fallbackTimer);
        state.fallbackTimer = null;
      }
      if (state.active && state.target === target) return;
      if (state.active) {
        clearCardPressGuard();
      }

      const endPress = () => {
        const shouldRelease = state.deferredBlur || pendingDeferredBlurRef.current;
        clearCardPressGuard();
        if (!shouldRelease) return;
        pendingDeferredBlurRef.current = openReferenceOverlaysRef.current.size > 0;
        if (!pendingDeferredBlurRef.current) onReleaseIssuePinRef.current();
      };
      const finishPress = (immediate: boolean) => {
        if (immediate) {
          endPress();
        } else if (state.fallbackTimer === null) {
          state.fallbackTimer = window.setTimeout(endPress, 0);
        }
      };

      const handleGlobalRelease = (event: Event) => {
        const releaseTarget = event.target;
        const releasedOnTarget = Boolean(
          releaseTarget instanceof Node && state.target?.contains(releaseTarget),
        );
        finishPress(!releasedOnTarget);
      };
      const handleGlobalCancel = () => {
        finishPress(true);
      };
      const handleWindowBlur = (event: Event) => {
        if (event.target === event.currentTarget) {
          finishPress(true);
        }
      };

      window.addEventListener('pointerup', handleGlobalRelease, true);
      window.addEventListener('mouseup', handleGlobalRelease, true);
      window.addEventListener('pointercancel', handleGlobalCancel, true);
      window.addEventListener('blur', handleWindowBlur, false);

      state.active = true;
      state.target = target;
      state.deferredBlur = false;
      state.cleanupListeners = () => {
        window.removeEventListener('pointerup', handleGlobalRelease, true);
        window.removeEventListener('mouseup', handleGlobalRelease, true);
        window.removeEventListener('pointercancel', handleGlobalCancel, true);
        window.removeEventListener('blur', handleWindowBlur, false);
      };
    },
    [clearCardPressGuard],
  );
  const beginApplyPressGuard = (button: number | undefined) => {
    if (c.busy) return;
    beginCardPressGuard(button, applyButtonRef.current);
  };
  const apply = () => {
    clearCardPressGuard();
    onReleaseIssuePin();
    void c.applyField(field.fieldId);
  };
  const revert = () => {
    clearCardPressGuard();
    onEquivalentDraftChange(null);
    onReleaseIssuePin();
    if (staged) c.discardChanges(field.fieldId);
  };
  const pinIfIssueEditing = () => {
    if (editable && entry.hasIssue) {
      onPinIssueField();
    }
  };
  const handleCardFocus = () => {
    cardPressRef.current.deferredBlur = false;
    pendingDeferredBlurRef.current = false;
  };
  const handleCardBlur = (event: FocusEvent<HTMLElement>) => {
    const nextTarget = event.relatedTarget;
    if (isInsideCard(nextTarget)) return;
    if (
      nextTarget === null &&
      (cardPressRef.current.active || openReferenceOverlaysRef.current.size > 0)
    ) {
      if (cardPressRef.current.active) {
        cardPressRef.current.deferredBlur = true;
      }
      return;
    }
    if (focusedFieldRef.current?.fieldId === field.fieldId) {
      focusedFieldRef.current = null;
    }
    clearCardPressGuard();
    onReleaseIssuePin();
  };
  const hasEquivalentDraft =
    !staged &&
    equivalentDraft !== null &&
    committedLexeme !== null &&
    equivalentDraft.committed === committedLexeme;

  const keyDown = (event: KeyboardEvent<HTMLElement>) => {
    // Enter during IME composition commits the candidate, not the value.
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      clearCardPressGuard();
      onReleaseIssuePin();
      if (staged || hasEquivalentDraft) {
        // Escape reverts this cell only; it must not also close a tool window.
        event.preventDefault();
        event.stopPropagation();
        revert();
      }
      return;
    }
    if (!staged) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      apply();
    }
  };

  const rememberFocus = (selectionStart: number | null, selectionEnd: number | null) => {
    focusedFieldRef.current = {
      fieldId: field.fieldId,
      selectionStart,
      selectionEnd,
    };
  };

  const control = {
    id: `field-${field.fieldId}`,
    'data-field-id': field.fieldId,
    'aria-label': name,
    'aria-invalid': invalid,
    'aria-describedby': invalid ? errorId : undefined,
    onKeyDown: keyDown,
    onFocus: () => {
      rememberFocus(null, null);
      pinIfIssueEditing();
      c.setActiveFieldId(field.fieldId);
    },
  };

  const shownReference =
    reference?.state === 'explicit' ? `${reference.rawPath} · DEST=${reference.dest}` : null;

  let cell: ReactNode;
  if (!editable) {
    cell =
      field.kind === 'reference' ? (
        <span className="readonly-ref-cell">
          <span
            id={control.id}
            className="readonly-cell mono"
            tabIndex={-1}
            data-field-id={field.fieldId}
            aria-label={name}
            aria-invalid={invalid}
            aria-describedby={invalid ? errorId : undefined}
            onFocus={control.onFocus}
          >
            {shownReference ?? t('editor.common.unset')}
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
              fieldId={field.fieldId}
              onSelectObject={(targetId) => c.selectObject(targetId)}
              onOverlayOpenChange={handlePeekOverlayOpenChange}
              onPinIssueField={pinIfIssueEditing}
              onTriggerPressStart={beginCardPressGuard}
              onTriggerPressEnd={clearCardPressGuard}
              onInteractOutsideCard={() => {
                clearCardPressGuard();
                onReleaseIssuePin();
              }}
            />
          ) : null}
        </span>
      ) : (
        <span
          id={control.id}
          className="readonly-cell mono"
          tabIndex={-1}
          data-field-id={field.fieldId}
          aria-label={name}
          aria-invalid={invalid}
          aria-describedby={invalid ? errorId : undefined}
          onFocus={control.onFocus}
        >
          {shownReference ?? (explicit ? lexeme : t('editor.common.unset'))}
        </span>
      );
  } else if (field.kind === 'reference') {
    cell = (
      <>
        <SmartReferenceCombobox
          projection={c.projection}
          changes={c.changes}
          field={field}
          reference={reference}
          candidates={candidates}
          annotatedCandidates={annotatedCandidates}
          name={name}
          id={control.id}
          invalid={invalid}
          errorId={errorId}
          busy={Boolean(c.busy)}
          busyReason={c.busy ? text(c.busy) : undefined}
          onFocus={control.onFocus}
          onKeyDown={keyDown}
          onOverlayOpenChange={handleComboboxOverlayOpenChange}
          onPinIssueField={pinIfIssueEditing}
          onRememberFocus={() => rememberFocus(null, null)}
          onInteractOutsideCard={() => {
            clearCardPressGuard();
            onReleaseIssuePin();
          }}
          onSelectObject={(targetId) => c.selectObject(targetId)}
          onSelectCandidate={(candidate) => {
            pinIfIssueEditing();
            stageReference({
              state: 'explicit',
              rawPath: candidate.path,
              dest: candidate.dest,
              target: { kind: 'existing', objectId: candidate.targetId },
            });
          }}
          onRemoveReference={() => {
            stageReference({ state: 'absent' });
          }}
        />
        {referenceStatus?.status === 'resolved' ? (
          <ReferenceTargetPeek
            projection={c.projection}
            changes={c.changes}
            targetId={referenceStatus.targetId}
            fieldId={field.fieldId}
            onSelectObject={(targetId) => c.selectObject(targetId)}
            onOverlayOpenChange={handlePeekOverlayOpenChange}
            onPinIssueField={pinIfIssueEditing}
            onTriggerPressStart={beginCardPressGuard}
            onTriggerPressEnd={clearCardPressGuard}
            onInteractOutsideCard={() => {
              clearCardPressGuard();
              onReleaseIssuePin();
            }}
          />
        ) : null}
      </>
    );
  } else if (field.kind === 'boolean' || field.enumeration.length) {
    cell = (
      <SelectField
        id={control.id}
        dataFieldId={field.fieldId}
        ariaLabel={name}
        ariaInvalid={invalid}
        ariaDescribedBy={invalid ? errorId : undefined}
        onKeyDown={keyDown}
        onFocus={control.onFocus}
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
          ...(field.kind === 'boolean' ? ['true', 'false'] : field.enumeration).map((item) => ({
            value: item,
            label: item,
          })),
        ]}
      />
    );
  } else {
    cell = (
      <input
        {...control}
        ref={inputRef}
        className={field.kind === 'integer' || field.kind === 'float' ? 'mono' : undefined}
        value={shownInputText}
        placeholder={
          explicit ? undefined : (field.defaultValue?.lexeme ?? t('editor.common.unset'))
        }
        readOnly={Boolean(c.busy)}
        onFocus={(event) => {
          rememberFocus(event.currentTarget.selectionStart, event.currentTarget.selectionEnd);
          pinIfIssueEditing();
          c.setActiveFieldId(field.fieldId);
        }}
        onSelect={(event) => {
          if (document.activeElement === event.currentTarget) {
            rememberFocus(event.currentTarget.selectionStart, event.currentTarget.selectionEnd);
          }
        }}
        onBlur={(event) => {
          if (event.relatedTarget !== null) {
            if (focusedFieldRef.current?.fieldId === field.fieldId) {
              focusedFieldRef.current = null;
            }
          } else {
            const targetFieldId = field.fieldId;
            queueMicrotask(() => {
              if (
                document.activeElement?.getAttribute('data-field-id') !== targetFieldId &&
                focusedFieldRef.current?.fieldId === targetFieldId
              ) {
                focusedFieldRef.current = null;
              }
            });
          }
          onEquivalentDraftChange(null);
        }}
        onChange={(event) => {
          rememberFocus(event.currentTarget.selectionStart, event.currentTarget.selectionEnd);
          pinIfIssueEditing();
          stageValue(
            {
              state: 'explicit',
              value: { kind: field.kind!, lexeme: event.target.value },
            },
            event.target.value,
          );
        }}
      />
    );
  }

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
  const provenanceTooltip = provenance.detail
    ? `${provenance.label} · ${provenance.detail}`
    : provenance.label;
  const linkedKey = field.linkedEdit ? LINKED_EDIT_KIND_KEY[field.linkedEdit.kind] : undefined;
  const hasStatusBadges =
    problemText.length > 0 || warnings.length > 0 || requiredMissing || modified || nonDefault;

  const card = (
    <article
      ref={cardRef}
      data-parameter-row={field.fieldId}
      data-parameter-group={group}
      onFocus={handleCardFocus}
      onBlur={handleCardBlur}
      className={[
        'parameter-card',
        invalid ? 'row-err' : '',
        staged ? 'unapplied' : '',
        c.activeFieldId === field.fieldId ? 'current' : '',
        !editable ? 'is-readonly' : '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <div className="parameter-card-main">
        <div className="parameter-card-info">
          <div className="param-name-head">
            <span className="param-name" title={field.definitionId}>
              {name}
            </span>
            {field.description ? (
              <Button
                variant="ghost"
                size="sm"
                className="help-toggle"
                icon={<CircleQuestionMark size={iconSize.inline} />}
                aria-label={t('editor.container.help', { name })}
                aria-expanded={helpOpen}
                aria-controls={helpId}
                onClick={onToggleHelp}
              />
            ) : null}
          </div>

          <div className="param-sub-meta">
            <span className="param-kind">
              {field.kind ? t(editorValueKindKeys[field.kind]) : field.elementKind}
            </span>
            <Badge
              tone={provenance.tone}
              emphasis="inline"
              icon={null}
              className="param-provenance-badge"
              data-provenance={provenance.kind}
              data-derived-kind={provenance.derivedSourceKind ?? undefined}
              title={provenanceTooltip}
            >
              {provenance.label}
            </Badge>
            {provenance.detail ? (
              <span className="param-provenance-detail mono" title={provenance.detail}>
                {provenance.detail}
              </span>
            ) : null}
          </div>

          <div className="parameter-card-specs">
            {field.defaultValue ? (
              <span className="param-spec-item" data-spec="default">
                <span className="param-spec-label">{t('editor.container.default')}</span>
                <span
                  className="mono param-spec-val param-spec-val-wrap"
                  title={field.defaultValue.lexeme}
                >
                  {field.defaultValue.lexeme}
                </span>
              </span>
            ) : null}
            {field.unit ? (
              <span className="param-spec-item" data-spec="unit">
                <span className="param-spec-label">{t('editor.container.unit')}</span>
                <span className="mono param-spec-val" title={field.unit}>
                  {field.unit}
                </span>
              </span>
            ) : null}
            {rangeText ? (
              <span className="param-spec-item" data-spec="range">
                <span className="param-spec-label">{t('editor.container.range')}</span>
                <span className="mono param-spec-val" title={rangeText}>
                  {rangeText}
                </span>
              </span>
            ) : null}
            <span className="param-spec-item" data-spec="multiplicity">
              <span className="param-spec-label">{t('editor.container.multiplicity')}</span>
              <span className="mono param-spec-val" title={multiplicityText}>
                {multiplicityText}
              </span>
            </span>
          </div>

          {linkedKey ? (
            <p className="field-help" data-copy-role="standing" data-copy-key={linkedKey}>
              {t(linkedKey)}
            </p>
          ) : null}
          {field.description ? (
            <p id={helpId} className="field-help" data-copy-role="help-detail" hidden={!helpOpen}>
              {text(field.description)}
            </p>
          ) : null}
        </div>

        <div className="parameter-card-control">
          <div className="value-cell">
            {cell}
            {alternate ? (
              <small className="mono param-alt-base" title={alternate}>
                {alternate}
              </small>
            ) : null}
          </div>

          {staged || hasStatusBadges ? (
            <div className="parameter-status">
              <div className="parameter-status-stack">
                {staged ? (
                  <div className="parameter-status-primary">
                    <Button
                      ref={applyButtonRef}
                      variant="secondary"
                      size="sm"
                      className="param-apply-btn"
                      disabled={Boolean(c.busy)}
                      disabledReason={c.busy ? text(c.busy) : undefined}
                      onPointerDown={(event) => beginApplyPressGuard(event.button)}
                      onMouseDown={(event) => beginApplyPressGuard(event.button)}
                      onClick={apply}
                    >
                      {t('action.applyParameter')}
                    </Button>
                    <Badge
                      tone="warning"
                      emphasis="inline"
                      icon={null}
                      className="status-unapplied"
                    >
                      {t('editor.container.unapplied')}
                    </Badge>
                  </div>
                ) : null}
                {hasStatusBadges ? (
                  <div className="parameter-status-badges">
                    {problemText.length ? (
                      <Badge
                        tone="error"
                        emphasis="inline"
                        className="status-error"
                        icon={<CircleX size={12} />}
                        title={problemText.join('\n')}
                      >
                        {t('editor.severity.error')}
                      </Badge>
                    ) : null}
                    {warnings.length ? (
                      <Badge
                        tone="warning"
                        emphasis="inline"
                        className="status-warning"
                        icon={<TriangleAlert size={12} />}
                        title={warnings
                          .map((issue) => `${issue.code} · ${text(issue.message)}`)
                          .join('\n')}
                      >
                        {t('editor.severity.warning')}
                      </Badge>
                    ) : null}
                    {requiredMissing ? (
                      <Badge
                        tone="warning"
                        emphasis="inline"
                        icon={null}
                        className="status-missing"
                      >
                        {t('editor.container.requiredMissing')}
                      </Badge>
                    ) : null}
                    {modified ? (
                      <Badge tone="info" emphasis="inline" icon={null}>
                        {t('editor.container.modified')}
                      </Badge>
                    ) : null}
                    {nonDefault ? (
                      <Badge tone="neutral" emphasis="inline" icon={null}>
                        {t('editor.container.nonDefault')}
                      </Badge>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
      </div>

      {lockInfo ? (
        <div
          className="param-lock-strip"
          data-lock-scope={lockInfo.scope}
          data-lock-reason={lockInfo.reason ?? 'legacy'}
        >
          <span className="param-lock-scope">
            <Lock size={12} aria-hidden="true" />
            <span>{t(lockInfo.scopeLabelKey)}</span>
          </span>
          <span className="param-lock-reason">
            {lockInfo.reasonLabelKey && lockInfo.reasonDetailKey ? (
              isLockReasonRedundantWithScope(lockInfo) ? (
                t(lockInfo.reasonDetailKey)
              ) : (
                <>
                  <strong>{t(lockInfo.reasonLabelKey)}</strong>
                  {' · '}
                  {t(lockInfo.reasonDetailKey)}
                </>
              )
            ) : lockInfo.fallbackReason ? (
              text(lockInfo.fallbackReason)
            ) : (
              t('editor.objects.noCapability')
            )}
          </span>
          {lockInfo.editableHint ? (
            <span className="param-lock-hint" data-editable-hint={lockInfo.editableHint}>
              <span className="param-lock-hint-label">{t('editor.lock.editableWhere')}</span>
              <span className="mono param-lock-hint-path" title={lockInfo.editableHint}>
                {lockInfo.editableHint}
              </span>
            </span>
          ) : null}
        </div>
      ) : null}

      {invalid ? (
        <div id={errorId} className="field-error">
          {rejection ? <p>{text(rejection)}</p> : null}
          {!rejection && errors.length === 0 && outOfRange ? (
            <p>
              {t('editor.objects.outOfRange', {
                minimum: field.minimum ?? '−∞',
                maximum: field.maximum ?? '+∞',
              })}
            </p>
          ) : null}
          {errors.map((error, index) => (
            <p key={`${error.code}-${index}`}>
              <span className="mono">{error.code}</span> · {text(error.message)}
            </p>
          ))}
        </div>
      ) : null}

      {warnings.length > 0 ? (
        <div className="param-warning-list">
          {warnings.map((warning, index) => (
            <p key={`${warning.code}-${index}`}>
              <span className="mono">{warning.code}</span> · {text(warning.message)}
            </p>
          ))}
        </div>
      ) : null}
    </article>
  );

  if (!editable) return card;
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>{card}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content
          ref={contextMenuRef}
          className="menu-popup"
          loop
          onInteractOutside={onReleaseIssuePin}
        >
          {staged ? (
            <>
              <ContextMenu.Item className="menu-item" onSelect={apply}>
                <span>{t('action.applyParameter')}</span>
              </ContextMenu.Item>
              <ContextMenu.Item className="menu-item" onSelect={revert}>
                <span>{t('editor.container.revert')}</span>
              </ContextMenu.Item>
              <ContextMenu.Separator />
            </>
          ) : null}
          {field.kind === 'reference' ? (
            <ContextMenu.Item
              className="menu-item"
              onSelect={() => {
                onReleaseIssuePin();
                stageReference({ state: 'absent' });
              }}
            >
              <span>{t('editor.objects.removeReference')}</span>
            </ContextMenu.Item>
          ) : (
            <>
              {field.defaultValue ? (
                <ContextMenu.Item
                  className="menu-item"
                  onSelect={() => {
                    onReleaseIssuePin();
                    stageValue({ state: 'explicit', value: field.defaultValue! });
                  }}
                >
                  <span>{t('editor.objects.useDefault')}</span>
                </ContextMenu.Item>
              ) : null}
              <ContextMenu.Item
                className="menu-item"
                onSelect={() => {
                  onReleaseIssuePin();
                  stageValue({ state: 'absent' });
                }}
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
