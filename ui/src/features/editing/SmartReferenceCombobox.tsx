import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type {
  FocusEvent,
  FocusEventHandler,
  KeyboardEvent,
  KeyboardEventHandler,
  MouseEvent,
  RefObject,
} from 'react';
import { Command } from 'cmdk';
import { ArrowUpRight, Check, ChevronDown, Eye, Lock, Search, Trash2 } from 'lucide-react';
import { Popover } from 'radix-ui';
import { useLocale } from '../../i18n';
import type {
  ConfigurationChange,
  FieldDescriptor,
  ProjectProjection,
  ReferenceState,
  ReferenceTarget,
} from '../../ipc/types';
import { Badge, Button } from '../../shared/ui';
import { iconSize } from '../../shared/ui/icons';
import { isLockReasonRedundantWithScope } from './fieldMetadata';
import {
  annotateReferenceCandidates,
  classifyReferenceState,
  extractObjectPeekSummary,
  filterReferenceCandidates,
  type AnnotatedReferenceCandidate,
  type ObjectPeekSummary,
} from './referenceLookup';

const PEEK_HOVER_OPEN_MS = 100;
const PEEK_HOVER_CLOSE_MS = 160;

function immediateParentSegment(path: string): string | null {
  const segments = path.split('/').filter(Boolean);
  return segments.length >= 2 ? segments[segments.length - 2] : null;
}

export function ReferencePeekContent({
  summary,
  onJump,
  compact = false,
  jumpButtonRef,
}: {
  summary: ObjectPeekSummary;
  onJump?: (objectId: string) => void;
  compact?: boolean;
  jumpButtonRef?: RefObject<HTMLButtonElement | null>;
}) {
  const { t, text } = useLocale();
  const showSourceStrip = Boolean(
    summary.sourceFileName || summary.sourceReadonly || summary.sourceRoleLabel,
  );
  const lock = summary.lock;

  return (
    <div
      className={compact ? 'ref-peek-card is-compact' : 'ref-peek-card'}
      data-testid="reference-peek-card"
      data-peek-object-id={summary.objectId}
    >
      <div className="ref-peek-head">
        <strong className="ref-peek-name" title={summary.shortName}>
          {summary.shortName}
        </strong>
        <span className="ref-peek-kind mono" title={summary.kind}>
          {summary.kind}
        </span>
      </div>

      <div className="ref-peek-body" data-testid="reference-peek-body">
        <div className="ref-peek-path mono" title={summary.path}>
          {summary.path}
        </div>

        {showSourceStrip ? (
          <div className="ref-peek-source">
            {summary.sourceFileName ? (
              <span
                className="ref-peek-source-file mono"
                title={summary.sourcePath ?? summary.sourceFileName}
              >
                {summary.sourceFileName}
              </span>
            ) : null}
            {summary.sourceReadonly ? (
              <Badge tone="neutral" emphasis="inline" icon={null} data-source-readonly="true">
                {t('editor.common.readonly')}
              </Badge>
            ) : null}
            {summary.sourceRoleLabel && summary.sourceRoleHint ? (
              <Badge
                tone="info"
                emphasis="inline"
                icon={null}
                data-source-role-hint={summary.sourceRoleHint}
                title={summary.sourceRoleHint}
              >
                {summary.sourceRoleLabel}
              </Badge>
            ) : null}
          </div>
        ) : null}

        {lock ? (
          <div
            className="ref-peek-lock"
            data-lock-scope={lock.scope}
            data-lock-reason={lock.reason ?? 'legacy'}
          >
            <div className="ref-peek-lock-head">
              <span className="ref-peek-lock-scope">
                <Lock size={12} aria-hidden="true" />
                <span>{t(lock.scopeLabelKey)}</span>
              </span>
              {lock.reasonLabelKey && !isLockReasonRedundantWithScope(lock) ? (
                <span className="ref-peek-lock-reason">{t(lock.reasonLabelKey)}</span>
              ) : lock.reasonDetailKey ? (
                <span className="ref-peek-lock-reason">{t(lock.reasonDetailKey)}</span>
              ) : lock.fallbackReason ? (
                <span className="ref-peek-lock-reason">{text(lock.fallbackReason)}</span>
              ) : null}
            </div>
            {lock.editableHint ? (
              <span
                className="ref-peek-lock-hint mono"
                data-editable-hint={lock.editableHint}
                title={lock.editableHint}
              >
                {lock.editableHint}
              </span>
            ) : null}
          </div>
        ) : null}

        <div className="ref-peek-props-section">
          {summary.keyProperties.length > 0 ? (
            <ul className="ref-peek-props" aria-label={t('editor.reference.peekKeyParams')}>
              {summary.keyProperties.map((prop) => (
                <li
                  key={prop.fieldId}
                  className="ref-peek-prop-row"
                  data-peek-prop={prop.fieldId}
                  title={prop.formatted}
                >
                  <span className="ref-peek-prop-name">{prop.name}</span>
                  <span className="ref-peek-prop-sep" aria-hidden="true">
                    {' = '}
                  </span>
                  <span className="ref-peek-prop-val mono">{prop.valueDisplay}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="ref-peek-empty">{t('editor.reference.peekNoParams')}</p>
          )}
        </div>
      </div>

      <div className="ref-peek-footer" data-testid="reference-peek-footer">
        <span
          className="ref-peek-refs mono"
          data-peek-refs-in={summary.incomingCount}
          data-peek-refs-out={summary.outgoingCount}
        >
          {t('editor.reference.peekReferences', {
            incoming: summary.incomingCount,
            outgoing: summary.outgoingCount,
          })}
        </span>
        {onJump ? (
          <Button
            ref={jumpButtonRef}
            variant="ghost"
            size="sm"
            className="ref-peek-jump-btn"
            data-testid="reference-peek-jump"
            icon={<ArrowUpRight size={iconSize.inline} />}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing && !event.repeat) {
                event.preventDefault();
                event.stopPropagation();
                onJump(summary.objectId);
              }
            }}
            onClick={() => onJump(summary.objectId)}
          >
            {t('editor.reference.jumpToTarget')}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

export type ReferenceTargetPeekProps = {
  projection: ProjectProjection | null | undefined;
  changes?: readonly ConfigurationChange[];
  targetId: string;
  fieldId?: string;
  onSelectObject: (objectId: string) => unknown;
  onOverlayOpenChange?: (open: boolean) => void;
  onPinIssueField?: () => void;
  onTriggerPressStart?: (button: number | undefined, target: HTMLButtonElement | null) => void;
  onTriggerPressEnd?: () => void;
  onInteractOutsideCard?: () => void;
  side?: 'top' | 'right' | 'bottom' | 'left';
};

type PeekOpenMode = 'closed' | 'hover' | 'focus' | 'pinned';
type PeekCloseReason = 'hover-leave' | 'escape' | 'outside' | 'jump' | null;

/**
 * Lightweight inline Peek trigger + Radix Popover for resolved reference targets.
 * Supports hover intent, keyboard focus, click pinning, Escape dismiss, and one-click jump.
 */
export function ReferenceTargetPeek({
  projection,
  changes,
  targetId,
  fieldId,
  onSelectObject,
  onOverlayOpenChange,
  onPinIssueField,
  onTriggerPressStart,
  onTriggerPressEnd,
  onInteractOutsideCard,
  side = 'bottom',
}: ReferenceTargetPeekProps) {
  const { t } = useLocale();
  const [openState, setOpenState] = useState({ open: false, generation: 0 });
  const { open, generation } = openState;
  const openModeRef = useRef<PeekOpenMode>('closed');
  const openGenerationRef = useRef(0);
  const closeReasonRef = useRef<PeekCloseReason>(null);
  const closeReasonByGenRef = useRef<Map<number, PeekCloseReason>>(new Map());
  const pendingClickPinRef = useRef(false);
  const suppressNextFocusOpenRef = useRef(false);
  const openTimerRef = useRef<number | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const jumpButtonRef = useRef<HTMLButtonElement>(null);

  const summary = useMemo(
    () => extractObjectPeekSummary(projection, targetId, t, changes),
    [projection, targetId, t, changes],
  );

  const clearTimers = useCallback(() => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const recordCloseReason = useCallback((reason: Exclude<PeekCloseReason, null>) => {
    closeReasonRef.current = reason;
    closeReasonByGenRef.current.set(openGenerationRef.current, reason);
  }, []);

  const updateOpen = useCallback((next: boolean, mode: PeekOpenMode) => {
    openModeRef.current = next ? mode : 'closed';
    if (next) {
      openGenerationRef.current += 1;
      closeReasonRef.current = null;
      const nextGeneration = openGenerationRef.current;
      setOpenState({ open: true, generation: nextGeneration });
      return;
    }
    setOpenState((prev) => (prev.open ? { ...prev, open: false } : prev));
  }, []);

  const effectiveOpen = open && Boolean(summary);
  useLayoutEffect(() => {
    if (!effectiveOpen) return;
    onOverlayOpenChange?.(true);
    return () => {
      onOverlayOpenChange?.(false);
    };
  }, [effectiveOpen, onOverlayOpenChange]);

  useEffect(() => clearTimers, [clearTimers]);

  if (!summary) return null;

  const scheduleHoverOpen = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    if (open || openTimerRef.current !== null) return;
    openTimerRef.current = window.setTimeout(() => {
      openTimerRef.current = null;
      if (openModeRef.current === 'closed') {
        updateOpen(true, 'hover');
      }
    }, PEEK_HOVER_OPEN_MS);
  };

  const scheduleHoverClose = () => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (openModeRef.current !== 'hover') return;
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
    }
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      if (openModeRef.current === 'hover') {
        recordCloseReason('hover-leave');
        updateOpen(false, 'closed');
      }
    }, PEEK_HOVER_CLOSE_MS);
  };

  const dismissPeek = (reason: Exclude<PeekCloseReason, null>) => {
    clearTimers();
    recordCloseReason(reason);
    if (reason === 'escape') {
      suppressNextFocusOpenRef.current = true;
    }
    updateOpen(false, 'closed');
    if (reason === 'escape') {
      triggerRef.current?.focus({ preventScroll: true });
      queueMicrotask(() => {
        suppressNextFocusOpenRef.current = false;
      });
    }
  };

  const handleOpenChange = (next: boolean) => {
    clearTimers();
    if (next) {
      const mode: PeekOpenMode = pendingClickPinRef.current ? 'pinned' : 'pinned';
      pendingClickPinRef.current = false;
      if (mode === 'pinned') onPinIssueField?.();
      updateOpen(true, mode);
    } else {
      updateOpen(false, 'closed');
    }
  };

  const handleTriggerClick = (event: MouseEvent<HTMLButtonElement>) => {
    clearTimers();
    onTriggerPressEnd?.();
    if (open && openModeRef.current !== 'pinned') {
      // Upgrade hover/focus preview to pinned instead of immediately closing on click.
      event.preventDefault();
      onPinIssueField?.();
      openModeRef.current = 'pinned';
      return;
    }
    if (!open) {
      pendingClickPinRef.current = true;
    }
  };

  const handleTriggerFocus = () => {
    if (suppressNextFocusOpenRef.current) {
      suppressNextFocusOpenRef.current = false;
      return;
    }
    clearTimers();
    if (!open) {
      updateOpen(true, 'focus');
    }
  };

  const handleTriggerBlur = (event: FocusEvent<HTMLButtonElement>) => {
    if (openModeRef.current !== 'focus') return;
    const next = event.relatedTarget;
    if (next instanceof Node && contentRef.current?.contains(next)) {
      return;
    }
    dismissPeek('outside');
  };

  const handleTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (open && event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      event.nativeEvent.stopPropagation();
      dismissPeek('escape');
      return;
    }
    if (open && openModeRef.current !== 'pinned' && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      onPinIssueField?.();
      openModeRef.current = 'pinned';
      jumpButtonRef.current?.focus({ preventScroll: true });
    }
  };

  const handleContentKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      event.nativeEvent.stopPropagation();
      dismissPeek('escape');
    }
  };

  const handleJump = (objectId: string) => {
    dismissPeek('jump');
    void onSelectObject(objectId);
  };

  const peekLabel = t('editor.reference.peekTarget', { name: summary.shortName });

  return (
    <Popover.Root open={open} onOpenChange={handleOpenChange} modal={false}>
      <Popover.Trigger asChild>
        <Button
          ref={triggerRef}
          variant="ghost"
          size="sm"
          className="ref-peek-trigger"
          data-testid={fieldId ? `ref-peek-trigger-${fieldId}` : 'ref-peek-trigger'}
          data-peek-target-id={summary.objectId}
          icon={<Eye size={iconSize.inline} />}
          aria-label={peekLabel}
          title={peekLabel}
          onPointerDown={(event) => onTriggerPressStart?.(event.button, triggerRef.current)}
          onMouseDown={(event) => onTriggerPressStart?.(event.button, triggerRef.current)}
          onClick={handleTriggerClick}
          onMouseEnter={scheduleHoverOpen}
          onMouseLeave={scheduleHoverClose}
          onFocus={handleTriggerFocus}
          onBlur={handleTriggerBlur}
          onKeyDown={handleTriggerKeyDown}
        />
      </Popover.Trigger>
      {open ? (
        <Popover.Portal>
          <Popover.Content
            ref={contentRef}
            className="ref-peek-popover"
            data-testid="reference-peek-popover"
            data-reference-popover={fieldId}
            side={side}
            align="end"
            sideOffset={6}
            collisionPadding={12}
            aria-label={t('editor.reference.peekHeading')}
            onMouseEnter={() => {
              if (closeTimerRef.current !== null) {
                window.clearTimeout(closeTimerRef.current);
                closeTimerRef.current = null;
              }
            }}
            onMouseLeave={scheduleHoverClose}
            onOpenAutoFocus={(event) => {
              if (openModeRef.current !== 'pinned') {
                event.preventDefault();
              }
            }}
            onInteractOutside={(event) => {
              const target = event.target;
              const targetEl =
                target instanceof Element
                  ? target
                  : target instanceof Node
                    ? target.parentElement
                    : null;
              if (targetEl && triggerRef.current?.contains(targetEl)) {
                return;
              }
              recordCloseReason('outside');
              const cardEl = triggerRef.current?.closest('[data-parameter-row]');
              const insideOwningCard = Boolean(cardEl && targetEl && cardEl.contains(targetEl));
              if (!insideOwningCard) {
                onInteractOutsideCard?.();
              }
            }}
            onCloseAutoFocus={(event) => {
              const isStaleGeneration = generation !== openGenerationRef.current;
              const reason = closeReasonByGenRef.current.get(generation) ?? closeReasonRef.current;
              closeReasonByGenRef.current.delete(generation);
              if (!isStaleGeneration) {
                closeReasonRef.current = null;
              }
              if (isStaleGeneration || openModeRef.current !== 'closed') {
                event.preventDefault();
                return;
              }
              if (reason === 'hover-leave' || reason === 'outside' || reason === 'jump') {
                event.preventDefault();
                return;
              }
              if (reason === 'escape') {
                event.preventDefault();
                if (triggerRef.current?.isConnected && document.activeElement === document.body) {
                  suppressNextFocusOpenRef.current = true;
                  triggerRef.current.focus({ preventScroll: true });
                  queueMicrotask(() => {
                    suppressNextFocusOpenRef.current = false;
                  });
                }
                return;
              }
              suppressNextFocusOpenRef.current = true;
              queueMicrotask(() => {
                suppressNextFocusOpenRef.current = false;
              });
            }}
            onEscapeKeyDown={(event) => {
              event.preventDefault();
              event.stopPropagation();
              dismissPeek('escape');
            }}
            onKeyDown={handleContentKeyDown}
          >
            <ReferencePeekContent
              summary={summary}
              onJump={handleJump}
              jumpButtonRef={jumpButtonRef}
            />
          </Popover.Content>
        </Popover.Portal>
      ) : null}
    </Popover.Root>
  );
}

export type SmartReferenceComboboxProps = {
  projection: ProjectProjection | null | undefined;
  changes?: readonly ConfigurationChange[];
  field: FieldDescriptor;
  reference: ReferenceState | null | undefined;
  candidates: readonly ReferenceTarget[];
  /** Optional pre-annotated candidates (reused from parent to avoid duplicate disambiguation). */
  annotatedCandidates?: readonly AnnotatedReferenceCandidate[];
  name: string;
  id: string;
  invalid: boolean;
  errorId?: string;
  busy?: boolean;
  onSelectCandidate: (candidate: ReferenceTarget) => void;
  onRemoveReference: () => void;
  onSelectObject: (objectId: string) => unknown;
  onFocus?: FocusEventHandler<HTMLButtonElement>;
  onKeyDown?: KeyboardEventHandler<HTMLButtonElement>;
  onOverlayOpenChange?: (open: boolean) => void;
  onPinIssueField?: () => void;
  onRememberFocus?: () => void;
  onInteractOutsideCard?: () => void;
};

/**
 * Searchable reference combobox built on Radix Popover + cmdk Command with
 * same-shortName disambiguation, DEST key preservation, broken-reference preservation,
 * and live inline target Peek preview.
 */
export function SmartReferenceCombobox({
  projection,
  changes,
  field,
  reference,
  candidates,
  annotatedCandidates,
  name,
  id,
  invalid,
  errorId,
  busy = false,
  onSelectCandidate,
  onRemoveReference,
  onSelectObject,
  onFocus,
  onKeyDown,
  onOverlayOpenChange,
  onPinIssueField,
  onRememberFocus,
  onInteractOutsideCard,
}: SmartReferenceComboboxProps) {
  const { t } = useLocale();
  const popupId = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlightedKey, setHighlightedKey] = useState('');
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const openStateRef = useRef(false);
  const skipCloseAutoFocusRef = useRef(false);
  const dismissedByOutsideRef = useRef(false);

  const annotated = useMemo(
    () => annotatedCandidates ?? annotateReferenceCandidates(candidates),
    [annotatedCandidates, candidates],
  );
  const status = useMemo(
    () => classifyReferenceState(reference, projection, annotated),
    [reference, projection, annotated],
  );
  const filtered = useMemo(() => filterReferenceCandidates(annotated, query), [annotated, query]);

  const selectedKey =
    status.status === 'resolved' && status.candidate ? status.candidate.key : null;
  const effectiveHighlighted = useMemo(() => {
    if (filtered.length === 0) return null;
    return filtered.find((item) => item.key === highlightedKey) ?? filtered[0];
  }, [filtered, highlightedKey]);
  const effectiveHighlightedKey = effectiveHighlighted?.key ?? '';

  const highlightedSummary = useMemo(
    () =>
      open && effectiveHighlighted
        ? extractObjectPeekSummary(projection, effectiveHighlighted.candidate.targetId, t, changes)
        : null,
    [open, effectiveHighlighted, projection, t, changes],
  );

  useLayoutEffect(() => {
    if (!open) return;
    onOverlayOpenChange?.(true);
    return () => {
      onOverlayOpenChange?.(false);
    };
  }, [open, onOverlayOpenChange]);

  const setOpenState = useCallback(
    (next: boolean, restoreFocus = false) => {
      openStateRef.current = next;
      if (next) {
        setQuery('');
        setHighlightedKey(selectedKey ?? annotated[0]?.key ?? '');
        onPinIssueField?.();
      } else {
        setQuery('');
      }
      setOpen(next);
      if (!next && restoreFocus) {
        triggerRef.current?.focus({ preventScroll: true });
      }
    },
    [annotated, onPinIssueField, selectedKey],
  );

  const handleOpenChange = (next: boolean) => {
    setOpenState(next, false);
  };

  const handleTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (open && event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      event.nativeEvent.stopPropagation();
      setOpenState(false, true);
      return;
    }
    if (!open) {
      onKeyDown?.(event);
      if (event.defaultPrevented) return;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        setOpenState(true, false);
      }
    }
  };

  const handlePopoverKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      event.nativeEvent.stopPropagation();
      setOpenState(false, true);
    }
  };

  const handleSelectCandidate = (candidate: ReferenceTarget) => {
    if (!busy) {
      onRememberFocus?.();
      onSelectCandidate(candidate);
    }
    setOpenState(false, true);
  };

  const handleRemoveReference = () => {
    if (!busy) {
      onRememberFocus?.();
      onRemoveReference();
    }
    setOpenState(false, true);
  };

  const handleJumpFromPeek = (objectId: string) => {
    skipCloseAutoFocusRef.current = true;
    setOpenState(false, false);
    void onSelectObject(objectId);
  };

  const triggerTitle =
    reference?.state === 'explicit' ? `${reference.rawPath} · DEST=${reference.dest}` : undefined;
  const resolvedParent =
    status.status === 'resolved' && !status.candidate?.disambiguationParent
      ? immediateParentSegment(status.rawPath)
      : null;

  return (
    <Popover.Root open={open} onOpenChange={handleOpenChange} modal={false}>
      <Popover.Trigger
        ref={triggerRef}
        type="button"
        id={id}
        className="ref-combo-trigger"
        role="combobox"
        aria-label={name}
        aria-invalid={invalid}
        aria-describedby={invalid ? errorId : undefined}
        aria-expanded={open}
        aria-controls={popupId}
        aria-haspopup="listbox"
        data-field-id={field.fieldId}
        data-reference-status={status.status}
        title={triggerTitle}
        onFocus={onFocus}
        onKeyDown={handleTriggerKeyDown}
      >
        <span className="ref-combo-trigger-content">
          {status.status === 'resolved' ? (
            <>
              <span className="ref-combo-trigger-primary">
                {status.candidate?.disambiguationParent ? (
                  <span className="ref-combo-trigger-prefix mono">
                    {status.candidate.disambiguationParent === '/'
                      ? '/'
                      : `${status.candidate.disambiguationParent}/`}
                  </span>
                ) : null}
                <span className="ref-combo-trigger-name">{status.object.shortName}</span>
              </span>
              <span className="ref-combo-trigger-meta mono">
                {resolvedParent ? `${resolvedParent} · ${status.dest}` : status.dest}
              </span>
            </>
          ) : status.status === 'unresolved' ? (
            <span className="ref-combo-trigger-unresolved" data-reference-unresolved="true">
              <Badge
                tone="warning"
                emphasis="inline"
                icon={null}
                className="ref-combo-unresolved-badge"
              >
                {t('editor.reference.unresolvedBadge')}
              </Badge>
              <span className="ref-combo-trigger-raw mono">{status.rawPath}</span>
              <span className="ref-combo-trigger-meta mono">{status.dest}</span>
            </span>
          ) : (
            <span className="ref-combo-trigger-placeholder" data-placeholder="">
              {t('editor.objects.chooseTarget')}
            </span>
          )}
        </span>
        <span className="ref-combo-chevron" aria-hidden="true">
          <ChevronDown size={iconSize.inline} />
        </span>
      </Popover.Trigger>
      {open ? (
        <Popover.Portal>
          <Popover.Content
            id={popupId}
            className={highlightedSummary ? 'ref-combo-popover has-peek' : 'ref-combo-popover'}
            data-reference-popover={field.fieldId}
            data-testid={`ref-combo-popover-${field.fieldId}`}
            align="start"
            side="bottom"
            sideOffset={4}
            collisionPadding={12}
            onOpenAutoFocus={(event) => {
              dismissedByOutsideRef.current = false;
              event.preventDefault();
              searchInputRef.current?.focus({ preventScroll: true });
            }}
            onInteractOutside={(event) => {
              const target = event.target;
              const targetEl =
                target instanceof Element
                  ? target
                  : target instanceof Node
                    ? target.parentElement
                    : null;
              const cardEl = triggerRef.current?.closest('[data-parameter-row]');
              const insideOwningCard = Boolean(cardEl && targetEl && cardEl.contains(targetEl));
              dismissedByOutsideRef.current = true;
              if (!insideOwningCard) {
                onInteractOutsideCard?.();
              }
            }}
            onCloseAutoFocus={(event) => {
              if (openStateRef.current) {
                event.preventDefault();
                return;
              }
              if (skipCloseAutoFocusRef.current) {
                skipCloseAutoFocusRef.current = false;
                dismissedByOutsideRef.current = false;
                event.preventDefault();
                return;
              }
              if (dismissedByOutsideRef.current) {
                dismissedByOutsideRef.current = false;
                event.preventDefault();
                return;
              }
              event.preventDefault();
              if (triggerRef.current?.isConnected && document.activeElement === document.body) {
                triggerRef.current.focus({ preventScroll: true });
              }
            }}
            onEscapeKeyDown={(event) => {
              event.preventDefault();
              event.stopPropagation();
              setOpenState(false, true);
            }}
            onKeyDown={handlePopoverKeyDown}
          >
            {status.status === 'unresolved' ? (
              <div className="ref-combo-unresolved-bar" data-testid="ref-combo-unresolved-bar">
                <div className="ref-combo-unresolved-head">
                  <Badge tone="warning" emphasis="inline" icon={null}>
                    {t('editor.reference.unresolvedBadge')}
                  </Badge>
                  <span className="ref-combo-unresolved-dest mono">{status.dest}</span>
                </div>
                <div className="ref-combo-unresolved-path mono" title={status.rawPath}>
                  {status.rawPath}
                </div>
                <p
                  className="ref-combo-unresolved-note"
                  data-copy-role="diagnostic"
                  data-copy-key="editor.reference.unresolvedBarHint"
                >
                  {t('editor.reference.unresolvedBarHint')}
                </p>
              </div>
            ) : null}

            <div className="ref-combo-body">
              <Command
                className="ref-combo-command"
                label={name}
                shouldFilter={false}
                loop
                vimBindings={false}
                value={effectiveHighlightedKey}
                onValueChange={setHighlightedKey}
              >
                <div className="ref-combo-search">
                  <Search size={iconSize.inline} aria-hidden="true" />
                  <Command.Input
                    ref={searchInputRef}
                    className="ref-combo-search-input"
                    value={query}
                    onValueChange={setQuery}
                    aria-label={t('editor.reference.searchLabel', { name })}
                    placeholder={t('editor.reference.searchPlaceholder')}
                  />
                  {annotated.length > 0 ? (
                    <span className="ref-combo-count mono">
                      {t('editor.reference.candidateCount', {
                        shown: filtered.length,
                        total: annotated.length,
                      })}
                    </span>
                  ) : null}
                </div>

                <Command.List className="ref-combo-list" label={name}>
                  <Command.Empty className="ref-combo-empty">
                    {annotated.length === 0
                      ? t('editor.reference.noCandidates')
                      : t('editor.reference.noMatches')}
                  </Command.Empty>
                  {filtered.map((item) => {
                    const isCurrent = selectedKey === item.key;
                    return (
                      <Command.Item
                        key={item.key}
                        value={item.key}
                        className="ref-combo-item"
                        data-candidate-key={item.key}
                        data-target-id={item.candidate.targetId}
                        data-candidate-dest={item.candidate.dest}
                        data-current-selection={isCurrent ? 'true' : undefined}
                        onMouseEnter={() => setHighlightedKey(item.key)}
                        onSelect={() => handleSelectCandidate(item.candidate)}
                      >
                        <div className="ref-combo-item-top">
                          <span className="ref-combo-item-title">
                            {item.disambiguationParent ? (
                              <span className="ref-combo-item-disambig mono">
                                {item.disambiguationParent === '/'
                                  ? '/'
                                  : `${item.disambiguationParent}/`}
                              </span>
                            ) : null}
                            <span className="ref-combo-item-name">{item.candidate.shortName}</span>
                          </span>
                          {isCurrent ? (
                            <span className="ref-combo-item-check" aria-hidden="true">
                              <Check size={iconSize.inline} />
                            </span>
                          ) : null}
                        </div>
                        <div className="ref-combo-item-sub">
                          <span className="ref-combo-item-path mono" title={item.candidate.path}>
                            {item.candidate.path}
                          </span>
                          <span className="ref-combo-item-dest mono" title={item.candidate.dest}>
                            {item.candidate.dest}
                          </span>
                        </div>
                      </Command.Item>
                    );
                  })}
                </Command.List>
              </Command>

              {highlightedSummary ? (
                <aside
                  className="ref-combo-peek-pane"
                  data-testid="ref-combo-inline-peek"
                  aria-label={t('editor.reference.peekHeading')}
                >
                  <ReferencePeekContent
                    summary={highlightedSummary}
                    onJump={handleJumpFromPeek}
                    compact
                  />
                </aside>
              ) : null}
            </div>

            {reference?.state === 'explicit' ? (
              <div className="ref-combo-footer">
                <Button
                  variant="ghost"
                  size="sm"
                  className="ref-combo-clear-btn"
                  data-testid="ref-combo-remove-btn"
                  icon={<Trash2 size={iconSize.inline} />}
                  disabled={busy}
                  disabledReason={busy ? t('editor.container.unapplied') : undefined}
                  onClick={handleRemoveReference}
                >
                  {t('editor.objects.removeReference')}
                </Button>
              </div>
            ) : null}
          </Popover.Content>
        </Popover.Portal>
      ) : null}
    </Popover.Root>
  );
}
