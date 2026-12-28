import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent } from 'react';
import {
  ArrowDown,
  ArrowDownLeft,
  ArrowLeft,
  ArrowUp,
  ArrowUpRight,
  MapPin,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import { useLocale } from '../../i18n';
import type { Workbench } from '../../app/useWorkbench';
import type {
  LinChannelProjection,
  LinFrameProjection,
  LinScheduleEditAction,
  LinScheduleEntryProjection,
  LinScheduleTableProjection,
} from '../../ipc/types';
import {
  Badge,
  Banner,
  Button,
  Disclosure,
  EmptyState,
  FilterBar,
  Section,
  SelectField,
  Tooltip,
} from '../../shared/ui';
import { iconSize } from '../../shared/ui/icons';

function formatHexByte(val: number | null | undefined): string {
  if (val == null) return '—';
  return `0x${val.toString(16).toUpperCase().padStart(2, '0')}`;
}

export function parseIntegerDelayMs(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 255) return null;
  return parsed;
}

export function isEquivalentDelaySeconds(delaySecondsRaw: string | null, inputMs: number): boolean {
  if (!delaySecondsRaw) return false;
  const parsedSec = Number(delaySecondsRaw.trim());
  if (!Number.isFinite(parsedSec)) return false;
  return Math.abs(parsedSec * 1000 - inputMs) < 1e-6;
}

type DeferredBlurIntent =
  | { kind: 'deleteSlot'; entryPath: string }
  | { kind: 'moveSlot'; entryPath: string }
  | { kind: 'addSlot' };

type DeferredDelayCommit = {
  scheduleTablePath: string;
  entry: LinScheduleEntryProjection;
  delayMs: number;
};

export function LinChannelPane({
  controller: c,
  channel,
  initialSubTab,
  initialFramePath,
  initialSchedulePath,
  focusRequestId,
}: {
  controller: Workbench;
  channel: LinChannelProjection;
  initialSubTab?: 'frames' | 'schedules';
  initialFramePath?: string | null;
  initialSchedulePath?: string | null;
  focusRequestId?: number | null;
}) {
  const { t, text } = useLocale();
  const selectableSchedules = useMemo(() => {
    const nonNull = channel.schedules.filter((s) => !s.isNullSchedule);
    return nonNull.length > 0 ? nonNull : channel.schedules;
  }, [channel.schedules]);

  const initialFrameValid = Boolean(
    initialFramePath && channel.frames.some((f) => f.path === initialFramePath),
  );
  const initialScheduleValid = Boolean(
    initialSchedulePath && channel.schedules.some((s) => s.path === initialSchedulePath),
  );
  const initialNeedsChoice = Boolean(
    initialSubTab === 'schedules' && !initialSchedulePath && selectableSchedules.length > 1,
  );
  const initialStaleSchedule =
    initialSchedulePath && !initialScheduleValid ? initialSchedulePath : null;

  const [subTab, setSubTab] = useState<'frames' | 'schedules'>(
    initialSubTab ?? (initialSchedulePath ? 'schedules' : 'frames'),
  );
  const [frameSearch, setFrameSearch] = useState('');
  const [publisherFilter, setPublisherFilter] = useState('ALL');
  const [selectedFramePath, setSelectedFramePath] = useState<string | null>(() => {
    if (initialFrameValid && initialFramePath) return initialFramePath;
    return channel.frames[0]?.path ?? null;
  });
  const [frameFocusSeq, setFrameFocusSeq] = useState<number>(() => (initialFrameValid ? 1 : 0));
  const framesTableRef = useRef<HTMLTableElement>(null);
  const [selectedSchedulePath, setSelectedSchedulePath] = useState<string>(() => {
    if (initialScheduleValid && initialSchedulePath) return initialSchedulePath;
    if (initialNeedsChoice || initialStaleSchedule) return '';
    return selectableSchedules[0]?.path ?? '';
  });
  const [scheduleChoiceRequired, setScheduleChoiceRequired] = useState<boolean>(initialNeedsChoice);
  const [schedulePickerQuery, setSchedulePickerQuery] = useState<string>('');
  const [staleSchedulePath, setStaleSchedulePath] = useState<string | null>(initialStaleSchedule);
  const [guardBlockedNotice, setGuardBlockedNotice] = useState<boolean>(false);
  const focusKey = `${focusRequestId ?? ''}|${initialSubTab ?? ''}|${initialFramePath ?? ''}|${initialSchedulePath ?? ''}`;
  const [appliedFocusKey, setAppliedFocusKey] = useState<string>(focusKey);
  const [selectedEntryPath, setSelectedEntryPath] = useState<string | null>(null);
  const [returnFrameContext, setReturnFrameContext] = useState<{
    path: string;
    name: string;
  } | null>(null);
  const [delayDrafts, setDelayDrafts] = useState<Record<string, string>>({});
  const [delayErrors, setDelayErrors] = useState<Record<string, string>>({});
  const [delayEquivNotes, setDelayEquivNotes] = useState<Record<string, boolean>>({});
  const [newSlotFramePath, setNewSlotFramePath] = useState<string>(channel.frames[0]?.path ?? '');
  const [newSlotDelayText, setNewSlotDelayText] = useState<string>('10');
  const [newSlotDelayError, setNewSlotDelayError] = useState<string | null>(null);

  const activeSchedule: LinScheduleTableProjection | null =
    scheduleChoiceRequired || staleSchedulePath
      ? (channel.schedules.find((s) => s.path === selectedSchedulePath) ?? null)
      : (channel.schedules.find((s) => s.path === selectedSchedulePath) ??
        channel.schedules.find((s) => !s.isNullSchedule) ??
        channel.schedules[0] ??
        null);
  const activeSchedulePath = activeSchedule?.path ?? '';
  const activeSchedulePathRef = useRef(activeSchedulePath);
  useLayoutEffect(() => {
    activeSchedulePathRef.current = activeSchedulePath;
  }, [activeSchedulePath]);
  const deferredBlurIntentRef = useRef<DeferredBlurIntent | null>(null);
  const deferredBlurCommitRef = useRef<DeferredDelayCommit | null>(null);
  const deferredCleanupRef = useRef<(() => void) | null>(null);
  const flushAbortedRef = useRef<(() => void) | null>(null);
  const mountedRef = useRef(true);
  const [trackedSchedulePath, setTrackedSchedulePath] = useState<string>(activeSchedulePath);
  const activeEntryPaths = useMemo(
    () => new Set((activeSchedule?.entries ?? []).map((entry) => entry.path)),
    [activeSchedule],
  );

  // Clear local delay drafts when the active schedule switches, or prune orphaned entry keys
  // after slot deletion / reorder / projection refresh.
  if (activeSchedulePath !== trackedSchedulePath) {
    setTrackedSchedulePath(activeSchedulePath);
    if (Object.keys(delayDrafts).length) setDelayDrafts({});
    if (Object.keys(delayErrors).length) setDelayErrors({});
    if (Object.keys(delayEquivNotes).length) setDelayEquivNotes({});
  } else if (
    Object.keys(delayDrafts).some((path) => !activeEntryPaths.has(path)) ||
    Object.keys(delayErrors).some((path) => !activeEntryPaths.has(path)) ||
    Object.keys(delayEquivNotes).some((path) => !activeEntryPaths.has(path))
  ) {
    setDelayDrafts((prev) =>
      Object.fromEntries(Object.entries(prev).filter(([path]) => activeEntryPaths.has(path))),
    );
    setDelayErrors((prev) =>
      Object.fromEntries(Object.entries(prev).filter(([path]) => activeEntryPaths.has(path))),
    );
    setDelayEquivNotes((prev) =>
      Object.fromEntries(Object.entries(prev).filter(([path]) => activeEntryPaths.has(path))),
    );
  }

  const hasStagedDrafts = c.unapplied || c.changes.length > 0 || c.integrationUnapplied;
  const hasLocalDrafts =
    subTab === 'schedules' &&
    activeSchedulePath === trackedSchedulePath &&
    Object.keys(delayDrafts).some((path) => activeEntryPaths.has(path));

  // Respond to repeated focus requests on the same mounted LIN channel (e.g., frames -> schedules, frame A -> B, table A -> B).
  if (focusKey !== appliedFocusKey) {
    setAppliedFocusKey(focusKey);
    const hasExplicitTarget = Boolean(initialSubTab || initialFramePath || initialSchedulePath);
    if (hasExplicitTarget) {
      const requestedTab: 'frames' | 'schedules' =
        initialSubTab ?? (initialSchedulePath ? 'schedules' : initialFramePath ? 'frames' : subTab);
      const isChangingView =
        requestedTab !== subTab ||
        Boolean(initialSchedulePath && initialSchedulePath !== selectedSchedulePath) ||
        Boolean(initialFramePath && initialFramePath !== selectedFramePath);
      if ((hasStagedDrafts || hasLocalDrafts) && isChangingView) {
        setGuardBlockedNotice(true);
      } else {
        setGuardBlockedNotice(false);
        setStaleSchedulePath(null);
        setSubTab(requestedTab);
        if (requestedTab === 'frames') {
          setScheduleChoiceRequired(false);
          if (initialFramePath && channel.frames.some((f) => f.path === initialFramePath)) {
            setSelectedFramePath(initialFramePath);
            setFrameSearch('');
            setPublisherFilter('ALL');
            setReturnFrameContext(null);
            setFrameFocusSeq((seq) => seq + 1);
          }
        } else if (initialSchedulePath) {
          if (channel.schedules.some((s) => s.path === initialSchedulePath)) {
            setSelectedSchedulePath(initialSchedulePath);
            setSelectedEntryPath(null);
            setScheduleChoiceRequired(false);
          } else {
            setStaleSchedulePath(initialSchedulePath);
            setScheduleChoiceRequired(selectableSchedules.length > 1);
          }
        } else if (selectableSchedules.length > 1) {
          setSelectedSchedulePath('');
          setSelectedEntryPath(null);
          setScheduleChoiceRequired(true);
          setSchedulePickerQuery('');
        } else {
          setSelectedSchedulePath(selectableSchedules[0]?.path ?? '');
          setSelectedEntryPath(null);
          setScheduleChoiceRequired(false);
        }
      }
    }
  }

  useEffect(() => {
    if (frameFocusSeq <= 0 || subTab !== 'frames' || !selectedFramePath) return;
    const rows = framesTableRef.current?.querySelectorAll<HTMLElement>('tbody tr[data-frame-path]');
    if (!rows) return;
    const targetRow = Array.from(rows).find((row) => row.dataset.framePath === selectedFramePath);
    if (!targetRow) return;
    const reducedMotion =
      document.documentElement.dataset.reducedMotion === 'true' ||
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    targetRow.scrollIntoView?.({
      block: 'nearest',
      behavior: reducedMotion ? 'auto' : 'smooth',
    });
  }, [frameFocusSeq, subTab, selectedFramePath]);

  const objectIdByPath = useMemo(() => {
    const map = new Map<string, string>();
    for (const obj of c.projection?.objects ?? []) {
      map.set(obj.path, obj.objectId);
    }
    return map;
  }, [c.projection?.objects]);

  const jumpToObjectPath = (path: string | null | undefined) => {
    if (!path) return;
    const objId = objectIdByPath.get(path);
    if (objId) {
      void c.selectObject(objId);
    } else {
      c.openDocument({ kind: 'configuration' });
    }
  };

  const publisherNodes = useMemo(() => {
    const nodes = new Set<string>();
    for (const f of channel.frames) {
      if (f.publisherNode && f.publisherNode.trim()) {
        nodes.add(f.publisherNode.trim());
      }
    }
    return Array.from(nodes).sort();
  }, [channel.frames]);

  const filteredFrames = useMemo(() => {
    const q = frameSearch.trim().toLowerCase();
    return channel.frames.filter((frame) => {
      if (publisherFilter !== 'ALL' && frame.publisherNode !== publisherFilter) {
        return false;
      }
      if (!q) return true;
      const haystack = [
        frame.shortName,
        formatHexByte(frame.frameId),
        frame.frameId != null ? String(frame.frameId) : '',
        formatHexByte(frame.pid),
        frame.pduRef ?? '',
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [channel.frames, frameSearch, publisherFilter]);

  const activeFrame: LinFrameProjection | null =
    filteredFrames.find((f) => f.path === selectedFramePath) ?? filteredFrames[0] ?? null;

  const cancelDeferredFallback = useCallback(() => {
    deferredCleanupRef.current?.();
    deferredCleanupRef.current = null;
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cancelDeferredFallback();
      deferredBlurIntentRef.current = null;
      deferredBlurCommitRef.current = null;
    };
  }, [cancelDeferredFallback]);

  const clearAllDelayDrafts = () => {
    cancelDeferredFallback();
    deferredBlurIntentRef.current = null;
    deferredBlurCommitRef.current = null;
    setDelayDrafts((prev) => (Object.keys(prev).length ? {} : prev));
    setDelayErrors((prev) => (Object.keys(prev).length ? {} : prev));
    setDelayEquivNotes((prev) => (Object.keys(prev).length ? {} : prev));
  };

  const clearEntryDelayDraft = (entryPath: string) => {
    if (deferredBlurCommitRef.current?.entry.path === entryPath) {
      deferredBlurCommitRef.current = null;
    }
    setDelayDrafts((prev) => {
      if (!(entryPath in prev)) return prev;
      const next = { ...prev };
      delete next[entryPath];
      return next;
    });
    setDelayErrors((prev) => {
      if (!(entryPath in prev)) return prev;
      const next = { ...prev };
      delete next[entryPath];
      return next;
    });
    setDelayEquivNotes((prev) => {
      if (!(entryPath in prev)) return prev;
      const next = { ...prev };
      delete next[entryPath];
      return next;
    });
  };

  const filteredPickerSchedules = useMemo(() => {
    const q = schedulePickerQuery.trim().toLocaleLowerCase();
    if (!q) return selectableSchedules;
    return selectableSchedules.filter((s) =>
      `${s.shortName} ${s.path} ${s.handle ?? ''}`.toLocaleLowerCase().includes(q),
    );
  }, [selectableSchedules, schedulePickerQuery]);

  const activeEntry: LinScheduleEntryProjection | null =
    activeSchedule?.entries.find((e) => e.path === selectedEntryPath) ??
    activeSchedule?.entries[0] ??
    null;

  const canEditSchedule = Boolean(
    activeSchedule?.editable && channel.editable && !c.busy && !hasStagedDrafts,
  );

  const runScheduleEdit = async (action: LinScheduleEditAction) => {
    if (!activeSchedule || !canEditSchedule) return;
    const scheduleTablePath = activeSchedule.path;
    if (action.kind === 'deleteSlot' || action.kind === 'moveSlot') {
      clearAllDelayDrafts();
    }
    try {
      const outcome = await c.applyLinScheduleEdit({
        channelPath: channel.linIfChannelPath,
        scheduleTablePath,
        action,
      });
      if (
        mountedRef.current &&
        outcome?.focusEntryPath &&
        activeSchedulePathRef.current === scheduleTablePath
      ) {
        setSelectedEntryPath(outcome.focusEntryPath);
      }
    } catch {
      // Notice already surfaced by controller.
    }
  };

  const commitSlotDelay = (entry: LinScheduleEntryProjection, rawText: string) => {
    const parsed = parseIntegerDelayMs(rawText);
    if (parsed === null) {
      setDelayErrors((prev) => ({
        ...prev,
        [entry.path]: t('editor.comm.lin.delayRangeError'),
      }));
      setDelayEquivNotes((prev) => ({ ...prev, [entry.path]: false }));
      return;
    }
    setDelayErrors((prev) => {
      const next = { ...prev };
      delete next[entry.path];
      return next;
    });
    if (entry.delayMs === parsed || isEquivalentDelaySeconds(entry.delaySecondsRaw, parsed)) {
      setDelayEquivNotes((prev) => ({ ...prev, [entry.path]: true }));
      setDelayDrafts((prev) => {
        const next = { ...prev };
        delete next[entry.path];
        return next;
      });
      return;
    }
    setDelayEquivNotes((prev) => ({ ...prev, [entry.path]: false }));
    setDelayDrafts((prev) => {
      const next = { ...prev };
      delete next[entry.path];
      return next;
    });
    void runScheduleEdit({
      kind: 'setSlotDelay',
      entry_path: entry.path,
      delay_ms: parsed,
    });
  };

  const flushAbortedDeferredBlur = () => {
    if (!mountedRef.current) return;
    const pending = deferredBlurCommitRef.current;
    deferredBlurIntentRef.current = null;
    deferredBlurCommitRef.current = null;
    if (!pending) return;
    if (!canEditSchedule || activeSchedule?.path !== pending.scheduleTablePath) {
      clearEntryDelayDraft(pending.entry.path);
      return;
    }
    commitSlotDelay(pending.entry, String(pending.delayMs));
  };
  useLayoutEffect(() => {
    flushAbortedRef.current = flushAbortedDeferredBlur;
  });

  const armDeferredBlurIntent = (intent: DeferredBlurIntent) => {
    cancelDeferredFallback();
    deferredBlurIntentRef.current = intent;
    let timerId: number | null = null;
    const onPointerEnd = () => {
      window.removeEventListener('pointerup', onPointerEnd, true);
      window.removeEventListener('mouseup', onPointerEnd, true);
      window.removeEventListener('pointercancel', onPointerEnd, true);
      // Run after any synchronous click handler; if the user dragged off and cancelled the click,
      // flush the deferred blur commit so no delay draft is stranded.
      timerId = window.setTimeout(() => {
        timerId = null;
        deferredCleanupRef.current = null;
        if (deferredBlurIntentRef.current === intent) {
          flushAbortedRef.current?.();
        }
      }, 0);
    };
    window.addEventListener('pointerup', onPointerEnd, true);
    window.addEventListener('mouseup', onPointerEnd, true);
    window.addEventListener('pointercancel', onPointerEnd, true);
    deferredCleanupRef.current = () => {
      window.removeEventListener('pointerup', onPointerEnd, true);
      window.removeEventListener('mouseup', onPointerEnd, true);
      window.removeEventListener('pointercancel', onPointerEnd, true);
      if (timerId !== null) {
        window.clearTimeout(timerId);
        timerId = null;
      }
    };
  };

  const runStructuralScheduleEdit = async (action: LinScheduleEditAction) => {
    cancelDeferredFallback();
    const pendingCommit = deferredBlurCommitRef.current;
    deferredBlurIntentRef.current = null;
    deferredBlurCommitRef.current = null;

    if (!activeSchedule || !canEditSchedule) {
      clearAllDelayDrafts();
      return;
    }

    const scheduleTablePath = activeSchedule.path;
    const supersedesPending =
      pendingCommit !== null &&
      action.kind === 'deleteSlot' &&
      action.entry_path === pendingCommit.entry.path;

    clearAllDelayDrafts();

    let nextAction = action;
    if (
      pendingCommit &&
      !supersedesPending &&
      pendingCommit.scheduleTablePath === scheduleTablePath
    ) {
      try {
        const delayOutcome = await c.applyLinScheduleEdit({
          channelPath: channel.linIfChannelPath,
          scheduleTablePath,
          action: {
            kind: 'setSlotDelay',
            entry_path: pendingCommit.entry.path,
            delay_ms: pendingCommit.delayMs,
          },
        });
        if (!mountedRef.current || activeSchedulePathRef.current !== scheduleTablePath) return;
        if (
          delayOutcome?.focusEntryPath &&
          (nextAction.kind === 'moveSlot' || nextAction.kind === 'deleteSlot') &&
          nextAction.entry_path === pendingCommit.entry.path
        ) {
          nextAction = { ...nextAction, entry_path: delayOutcome.focusEntryPath };
        }
      } catch {
        // Notice already surfaced by controller; do not proceed with structural edit on failed save.
        return;
      }
    }

    try {
      const outcome = await c.applyLinScheduleEdit({
        channelPath: channel.linIfChannelPath,
        scheduleTablePath,
        action: nextAction,
      });
      if (
        mountedRef.current &&
        outcome?.focusEntryPath &&
        activeSchedulePathRef.current === scheduleTablePath
      ) {
        setSelectedEntryPath(outcome.focusEntryPath);
      }
    } catch {
      // Notice already surfaced by controller.
    }
  };

  const handleDelayBlur = (entry: LinScheduleEntryProjection) => () => {
    const raw = delayDrafts[entry.path];
    if (raw === undefined) return;
    if (!canEditSchedule || !entry.editable) {
      clearEntryDelayDraft(entry.path);
      return;
    }
    const parsed = parseIntegerDelayMs(raw);
    if (parsed === null) {
      clearEntryDelayDraft(entry.path);
      return;
    }
    if (entry.delayMs === parsed || isEquivalentDelaySeconds(entry.delaySecondsRaw, parsed)) {
      setDelayErrors((prev) => {
        if (!(entry.path in prev)) return prev;
        const next = { ...prev };
        delete next[entry.path];
        return next;
      });
      setDelayEquivNotes((prev) => ({ ...prev, [entry.path]: true }));
      setDelayDrafts((prev) => {
        if (!(entry.path in prev)) return prev;
        const next = { ...prev };
        delete next[entry.path];
        return next;
      });
      return;
    }
    if (deferredBlurIntentRef.current && activeSchedule) {
      // Defer blur-triggered IPC until the pressed structural button's click runs so `busy`
      // never disables/unmounts the button or swallows the intended Delete / Move / Add click.
      deferredBlurCommitRef.current = {
        scheduleTablePath: activeSchedule.path,
        entry,
        delayMs: parsed,
      };
      return;
    }
    commitSlotDelay(entry, raw);
  };

  const handleDelayKeyDown =
    (entry: LinScheduleEntryProjection) => (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.nativeEvent.isComposing) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        clearEntryDelayDraft(entry.path);
        return;
      }
      if (event.key === 'Enter') {
        event.preventDefault();
        const raw = delayDrafts[entry.path] ?? String(entry.delayMs ?? '');
        commitSlotDelay(entry, raw);
      }
    };

  const handleAddSlot = (insertBeforeEntryPath: string | null) => {
    const framePath =
      channel.frames.find((f) => f.path === newSlotFramePath)?.path ??
      channel.frames[0]?.path ??
      '';
    if (!framePath) return;
    const parsed = parseIntegerDelayMs(newSlotDelayText);
    if (parsed === null) {
      setNewSlotDelayError(t('editor.comm.lin.delayRangeError'));
      return;
    }
    setNewSlotDelayError(null);
    void runStructuralScheduleEdit({
      kind: 'addSlot',
      frame_path: framePath,
      delay_ms: parsed,
      insert_before_entry_path: insertBeforeEntryPath,
    });
  };

  const roleLabel =
    channel.role === 'MASTER'
      ? t('editor.comm.lin.roleMaster')
      : channel.role === 'SLAVE'
        ? t('editor.comm.lin.roleSlave')
        : t('editor.comm.lin.roleUnknown');

  const refItems = [
    { label: t('editor.comm.lin.refComM'), path: channel.commChannelPath },
    { label: t('editor.comm.lin.refLinIf'), path: channel.linIfChannelPath },
    { label: t('editor.comm.lin.refLin'), path: channel.linChannelPath },
    { label: t('editor.comm.lin.refLinTrcv'), path: channel.linTrcvChannelPath },
    { label: t('editor.comm.lin.refLinSm'), path: channel.linSmChannelPath },
  ].filter((item) => Boolean(item.path));

  const readonlyReason = activeSchedule?.readonlyReason ?? channel.readonlyReason;

  return (
    <div className="lin-pane" data-testid={`lin-channel-pane-${channel.shortName}`}>
      {/* Channel summary header */}
      <div className="lin-header-bar">
        <div className="lin-header-meta">
          <span className="lin-header-name">{channel.shortName}</span>
          <Badge tone="teal" data-testid="lin-channel-role">
            {roleLabel}
          </Badge>
          {channel.baudrate != null ? (
            <Badge tone="neutral" className="lin-meta-chip mono">
              {t('editor.comm.lin.baudrate', { bps: channel.baudrate })}
            </Badge>
          ) : null}
          {channel.mainFunctionPeriodMs != null ? (
            <Badge tone="neutral" className="lin-meta-chip mono">
              {t('editor.comm.lin.mainPeriod', { ms: channel.mainFunctionPeriodMs })}
            </Badge>
          ) : null}
          {channel.linChannelId != null ? (
            <Badge tone="neutral" className="lin-meta-chip mono">
              LinChannelId {channel.linChannelId}
            </Badge>
          ) : null}
        </div>
        <div
          className="seg-group"
          role="tablist"
          aria-label={t('editor.comm.lin.subTabAria')}
          data-testid="lin-subtab-switcher"
        >
          <Button
            variant="ghost"
            size="sm"
            role="tab"
            aria-selected={subTab === 'frames'}
            className={`seg-btn${subTab === 'frames' ? ' active' : ''}`}
            onClick={() => {
              setGuardBlockedNotice(false);
              setSubTab('frames');
            }}
            data-testid="lin-subtab-frames"
          >
            {t('editor.comm.lin.tabFrames', { count: channel.frames.length })}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            role="tab"
            aria-selected={subTab === 'schedules'}
            className={`seg-btn${subTab === 'schedules' ? ' active' : ''}`}
            onClick={() => {
              setGuardBlockedNotice(false);
              setStaleSchedulePath(null);
              setScheduleChoiceRequired(false);
              if (!selectedSchedulePath && selectableSchedules[0]) {
                setSelectedSchedulePath(selectableSchedules[0].path);
              }
              setSubTab('schedules');
            }}
            data-testid="lin-subtab-schedules"
          >
            {t('editor.comm.lin.tabSchedules', { count: channel.schedules.length })}
          </Button>
        </div>
      </div>

      {guardBlockedNotice ? (
        <Banner tone="info" className="lin-guard-notice" data-testid="lin-schedule-guard-notice">
          <span>{t('editor.comm.lin.scheduleGuardBlocked')}</span>
          <Button variant="ghost" size="sm" onClick={() => setGuardBlockedNotice(false)}>
            {t('action.close')}
          </Button>
        </Banner>
      ) : null}

      {/* Expandable Reference Chain */}
      <Disclosure label={t('editor.comm.lin.refsTitle')} defaultOpen={false}>
        <div className="lin-ref-chain-grid" data-testid="lin-ref-chain">
          {refItems.map((item) => (
            <div key={item.label} className="lin-ref-item">
              <div className="lin-ref-copy">
                <span className="lin-ref-label">{item.label}</span>
                <span className="lin-ref-path mono" title={item.path ?? ''}>
                  {item.path}
                </span>
              </div>
              <Button
                variant="ghost"
                size="sm"
                icon={<MapPin size={iconSize.inline} />}
                onClick={() => jumpToObjectPath(item.path)}
              >
                {t('editor.comm.lin.jumpTree')}
              </Button>
            </div>
          ))}
        </div>
      </Disclosure>

      {subTab === 'frames' ? (
        <Section className="lin-tab-stack" data-testid="lin-frames-tab">
          <FilterBar className="lin-toolbar">
            <div className="lin-toolbar-group">
              <div className="lin-search-box">
                <Search size={iconSize.inline} className="lin-search-icon" aria-hidden="true" />
                <input
                  type="text"
                  value={frameSearch}
                  placeholder={t('editor.comm.lin.frameSearchPlaceholder')}
                  aria-label={t('editor.comm.lin.frameSearchPlaceholder')}
                  onChange={(e) => setFrameSearch(e.target.value)}
                  data-testid="lin-frame-search"
                />
              </div>
              {publisherNodes.length > 0 ? (
                <SelectField
                  ariaLabel={t('editor.comm.lin.nodeFilterLabel')}
                  value={publisherFilter}
                  onValueChange={setPublisherFilter}
                  options={[
                    { value: 'ALL', label: t('editor.comm.lin.nodeFilterAll') },
                    ...publisherNodes.map((node) => ({ value: node, label: node })),
                  ]}
                />
              ) : (
                <Badge
                  tone="neutral"
                  className="lin-meta-chip"
                  data-testid="lin-publisher-unrecorded"
                >
                  {t('editor.comm.lin.publisherUnrecorded')}
                </Badge>
              )}
            </div>
          </FilterBar>

          <div className="lin-table-card">
            {filteredFrames.length > 0 ? (
              <table ref={framesTableRef} className="lin-table" data-testid="lin-frames-table">
                <thead>
                  <tr>
                    <th>{t('editor.comm.lin.colFrameName')}</th>
                    <th>{t('editor.comm.lin.colFrameId')}</th>
                    <th>{t('editor.comm.lin.colPid')}</th>
                    <th>{t('editor.comm.lin.colDirection')}</th>
                    <th>{t('editor.comm.lin.colLength')}</th>
                    <th>{t('editor.comm.lin.colChecksum')}</th>
                    <th>{t('editor.comm.lin.colScheduleRefs')}</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredFrames.map((frame) => {
                    const selected = activeFrame?.path === frame.path;
                    const dirTooltip = frame.isDiagnostic
                      ? t('editor.comm.lin.dirDiagTooltip')
                      : frame.direction === 'TX'
                        ? t('editor.comm.lin.dirTxTooltip')
                        : t('editor.comm.lin.dirRxTooltip');
                    const dirTone = frame.direction === 'TX' ? 'tx' : 'rx';
                    const dirIcon =
                      frame.direction === 'TX' ? (
                        <ArrowUpRight size={11} />
                      ) : (
                        <ArrowDownLeft size={11} />
                      );
                    return (
                      <tr
                        key={frame.path}
                        className={selected ? 'is-selected' : undefined}
                        onClick={() => setSelectedFramePath(frame.path)}
                        data-testid={`lin-frame-row-${frame.shortName}`}
                        data-frame-path={frame.path}
                      >
                        <td className="mono">
                          <strong>{frame.shortName}</strong>
                          {frame.frameId === 0x3c ? (
                            <Badge tone="neutral" className="lin-meta-chip lin-diag-chip mono">
                              {t('editor.comm.lin.diagMrfBadge')}
                            </Badge>
                          ) : frame.frameId === 0x3d ? (
                            <Badge tone="neutral" className="lin-meta-chip lin-diag-chip mono">
                              {t('editor.comm.lin.diagSrfBadge')}
                            </Badge>
                          ) : null}
                        </td>
                        <td className="mono">{formatHexByte(frame.frameId)}</td>
                        <td className="mono">{formatHexByte(frame.pid)}</td>
                        <td>
                          <Tooltip label={dirTooltip}>
                            <Badge
                              tone={dirTone}
                              icon={dirIcon}
                              className={`dir-badge ${dirTone}`}
                              data-direction={dirTone}
                            >
                              {frame.direction}
                            </Badge>
                          </Tooltip>
                        </td>
                        <td className="mono">{frame.length != null ? `${frame.length} B` : '—'}</td>
                        <td>
                          {frame.checksumModel.toUpperCase().includes('ENHANCED')
                            ? t('editor.comm.lin.checksumEnhanced')
                            : t('editor.comm.lin.checksumClassic')}
                        </td>
                        <td className="mono">{frame.referencingSlots.length}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : (
              <EmptyState
                compact
                title={
                  channel.frames.length === 0
                    ? t('editor.comm.lin.emptyFrames')
                    : t('editor.comm.lin.emptyFilteredFrames')
                }
                action={
                  channel.frames.length === 0
                    ? c.openLdfImport
                      ? {
                          label: t('action.importLdf'),
                          variant: 'ghost',
                          onClick: () => c.openLdfImport?.(),
                        }
                      : undefined
                    : {
                        label: t('editor.problems.resetFilters'),
                        variant: 'ghost',
                        onClick: () => {
                          setFrameSearch('');
                          setPublisherFilter('ALL');
                        },
                      }
                }
              />
            )}

            {activeFrame ? (
              <div className="lin-frame-detail" data-testid="lin-frame-detail">
                <div className="lin-toolbar">
                  <span className="mono">
                    <strong>{t('editor.comm.lin.frameDetailPdu')}:</strong>{' '}
                    {activeFrame.pduRef ?? '—'}
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    icon={<MapPin size={iconSize.inline} />}
                    onClick={() => jumpToObjectPath(activeFrame.path)}
                  >
                    {t('editor.comm.lin.jumpTree')}
                  </Button>
                </div>
                <div>
                  <span className="ldf-field-label">{t('editor.comm.lin.frameDetailSlots')}</span>
                  {activeFrame.referencingSlots.length > 0 ? (
                    <div className="lin-slot-ref-chips">
                      {activeFrame.referencingSlots.map((ref) => (
                        <Button
                          key={ref.entryPath}
                          variant="ghost"
                          size="sm"
                          className="mono"
                          data-testid={`lin-jump-slot-${ref.entryPath}`}
                          onClick={() => {
                            setReturnFrameContext({
                              path: activeFrame.path,
                              name: activeFrame.shortName,
                            });
                            setSelectedSchedulePath(ref.scheduleTablePath);
                            setSelectedEntryPath(ref.entryPath);
                            setSubTab('schedules');
                          }}
                        >
                          {ref.scheduleName} · #{ref.slotNumber}
                        </Button>
                      ))}
                    </div>
                  ) : (
                    <p className="secondary lin-empty-slot-note">
                      {t('editor.comm.lin.frameNoSlotRefs')}
                    </p>
                  )}
                </div>
              </div>
            ) : null}
          </div>
        </Section>
      ) : (
        <Section className="lin-tab-stack" data-testid="lin-schedules-tab">
          {returnFrameContext ? (
            <Banner tone="info" className="lin-return-strip" data-testid="lin-return-frame-strip">
              <span>{t('editor.comm.lin.returnToFrame', { frame: returnFrameContext.name })}</span>
              <Button
                variant="ghost"
                size="sm"
                icon={<ArrowLeft size={iconSize.inline} />}
                onClick={() => {
                  setSelectedFramePath(returnFrameContext.path);
                  setSubTab('frames');
                  setReturnFrameContext(null);
                }}
              >
                {t('editor.comm.lin.returnToFrame', { frame: returnFrameContext.name })}
              </Button>
            </Banner>
          ) : null}

          {staleSchedulePath ? (
            <Banner
              tone="warning"
              className="lin-guard-notice"
              data-testid="lin-stale-schedule-notice"
            >
              <span>{t('editor.comm.lin.staleScheduleNotice', { path: staleSchedulePath })}</span>
            </Banner>
          ) : null}

          {scheduleChoiceRequired && !activeSchedule ? (
            <div className="lin-table-card" data-testid="lin-schedule-picker">
              <div className="lin-schedule-picker-body">
                <p
                  className="field-help"
                  data-copy-role="standing"
                  data-copy-key="editor.comm.lin.multiSchedulePrompt"
                >
                  {t('editor.comm.lin.multiSchedulePrompt')}
                </p>
                <label className="search-field">
                  <Search size={iconSize.inline} aria-hidden="true" />
                  <input
                    type="search"
                    value={schedulePickerQuery}
                    onChange={(event) => setSchedulePickerQuery(event.target.value)}
                    placeholder={t('editor.arch.pickLinScheduleSearchPlaceholder')}
                    aria-label={t('editor.arch.pickLinScheduleSearchPlaceholder')}
                    data-testid="lin-schedule-picker-search"
                  />
                </label>
                <div className="arch-instance-picker-list">
                  {filteredPickerSchedules.length > 0 ? (
                    filteredPickerSchedules.map((sch) => (
                      <Button
                        key={sch.path}
                        variant="ghost"
                        className="arch-instance-picker-item lin-picker-item"
                        data-lin-schedule-path={sch.path}
                        onClick={() => {
                          clearAllDelayDrafts();
                          setSelectedSchedulePath(sch.path);
                          setSelectedEntryPath(null);
                          setScheduleChoiceRequired(false);
                          setStaleSchedulePath(null);
                        }}
                      >
                        <span className="arch-picker-item-head">
                          <span className="mono arch-instance-picker-name">{sch.shortName}</span>
                          {sch.handle != null ? (
                            <Badge tone="info" className="mono">
                              #{sch.handle}
                            </Badge>
                          ) : null}
                        </span>
                        <span className="mono arch-instance-picker-path" title={sch.path}>
                          {sch.path}
                        </span>
                      </Button>
                    ))
                  ) : (
                    <EmptyState
                      compact
                      title={t('editor.arch.pickLinScheduleEmpty')}
                      action={{
                        label: t('editor.problems.resetFilters'),
                        variant: 'ghost',
                        onClick: () => setSchedulePickerQuery(''),
                      }}
                    />
                  )}
                </div>
              </div>
            </div>
          ) : activeSchedule ? (
            <>
              {/* Schedule bar */}
              <div className="lin-schedule-bar">
                <div className="lin-toolbar-group">
                  <span className="ldf-field-label">
                    {t('editor.comm.lin.scheduleSelectLabel')}
                  </span>
                  <SelectField
                    ariaLabel={t('editor.comm.lin.scheduleSelectLabel')}
                    value={activeSchedule.path}
                    onValueChange={(nextPath) => {
                      clearAllDelayDrafts();
                      setSelectedSchedulePath(nextPath);
                      setSelectedEntryPath(null);
                    }}
                    options={channel.schedules.map((sch) => ({
                      value: sch.path,
                      label: `${sch.shortName}${sch.handle != null ? ` (#${sch.handle})` : ''}`,
                    }))}
                  />
                  {canEditSchedule ? (
                    <SelectField
                      ariaLabel={t('editor.comm.lin.runModeLabel')}
                      value={activeSchedule.runMode}
                      onValueChange={(nextMode) => {
                        if (nextMode !== activeSchedule.runMode) {
                          void runScheduleEdit({
                            kind: 'setRunMode',
                            run_mode: nextMode,
                          });
                        }
                      }}
                      options={[
                        {
                          value: 'RUN_CONTINUOUS',
                          label: t('editor.comm.lin.runModeContinuous'),
                        },
                        { value: 'RUN_ONCE', label: t('editor.comm.lin.runModeOnce') },
                      ]}
                    />
                  ) : (
                    <Badge tone="neutral" className="lin-meta-chip mono">
                      {activeSchedule.runMode}
                    </Badge>
                  )}
                </div>
                <Badge
                  tone="neutral"
                  className="lin-meta-chip mono"
                  data-testid="lin-schedule-cycle-summary"
                >
                  {t('editor.comm.lin.cycleSummary', {
                    slots: activeSchedule.entries.length,
                    configured: activeSchedule.configuredDurationMs ?? '—',
                    effective: activeSchedule.quantizedDurationMs ?? '—',
                  })}
                </Badge>
              </div>

              {/* Read-only banner */}
              {!activeSchedule.editable ? (
                <Banner
                  tone="warning"
                  className="lin-readonly-banner"
                  data-testid="lin-schedule-readonly-banner"
                >
                  <div>
                    <strong>{t('editor.comm.lin.readonlyBannerTitle')}</strong>
                    {' — '}
                    <span>
                      {readonlyReason
                        ? text(readonlyReason)
                        : activeSchedule.isNullSchedule
                          ? t('editor.comm.lin.readonlyNullSchedule')
                          : channel.role === 'SLAVE'
                            ? t('editor.comm.lin.readonlySlave')
                            : t('editor.comm.lin.readonlyUnknownRole')}
                    </span>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    icon={<MapPin size={iconSize.inline} />}
                    onClick={() => jumpToObjectPath(activeSchedule.path)}
                  >
                    {t('editor.comm.lin.jumpTree')}
                  </Button>
                </Banner>
              ) : null}

              {/* Proportional timeline bar (strictly no fake playhead) */}
              <div className="lin-timeline-wrap">
                {activeSchedule.entries.length > 0 ? (
                  <div
                    className="lin-timeline-track"
                    role="list"
                    aria-label={t('editor.comm.lin.timelineAria')}
                    data-testid="lin-schedule-timeline"
                  >
                    {activeSchedule.entries.map((entry) => {
                      const selected = activeEntry?.path === entry.path;
                      const weight = Math.max(1, entry.delayMs ?? 10);
                      return (
                        <Button
                          key={entry.path}
                          variant="ghost"
                          role="listitem"
                          className={`lin-timeline-slot${selected ? ' is-selected' : ''}`}
                          style={{ '--lin-slot-weight': String(weight) } as CSSProperties}
                          onClick={() => setSelectedEntryPath(entry.path)}
                          data-testid={`lin-timeline-slot-${entry.displayOrder}`}
                          data-entry-path={entry.path}
                        >
                          <span className="lin-timeline-slot-name mono">
                            #{entry.entryIndex ?? entry.displayOrder}{' '}
                            {entry.frameName ?? entry.shortName}
                          </span>
                          <span className="lin-timeline-slot-delay mono">
                            {entry.delayMs != null ? `${entry.delayMs} ms` : '—'}
                            {entry.isQuantized && entry.effectiveDelayMs != null
                              ? ` → ${entry.effectiveDelayMs} ms`
                              : ''}
                          </span>
                        </Button>
                      );
                    })}
                  </div>
                ) : (
                  <p className="secondary lin-timeline-empty-note">
                    {t('editor.comm.lin.timelineEmpty')}
                  </p>
                )}
              </div>

              {/* Add / Insert slot controls (editable non-zero master tables only) */}
              {canEditSchedule && channel.frames.length > 0 ? (
                <div className="lin-toolbar" data-testid="lin-schedule-add-bar">
                  <div className="lin-toolbar-group">
                    <SelectField
                      ariaLabel={t('editor.comm.lin.colSlotFrame')}
                      value={
                        channel.frames.some((f) => f.path === newSlotFramePath)
                          ? newSlotFramePath
                          : channel.frames[0]!.path
                      }
                      onValueChange={setNewSlotFramePath}
                      options={channel.frames.map((frame) => ({
                        value: frame.path,
                        label: `${frame.shortName} (${formatHexByte(frame.frameId)})`,
                      }))}
                    />
                    <input
                      type="text"
                      inputMode="numeric"
                      className={`lin-delay-input mono${newSlotDelayError ? ' is-invalid' : ''}`}
                      value={newSlotDelayText}
                      aria-label={t('editor.comm.lin.colSlotDelay')}
                      onChange={(e) => {
                        setNewSlotDelayText(e.target.value);
                        setNewSlotDelayError(null);
                      }}
                      data-testid="lin-new-slot-delay-input"
                    />
                    <Button
                      variant="primary"
                      size="md"
                      icon={<Plus size={iconSize.inline} />}
                      onPointerDown={() => armDeferredBlurIntent({ kind: 'addSlot' })}
                      onMouseDown={() => armDeferredBlurIntent({ kind: 'addSlot' })}
                      onClick={() => handleAddSlot(null)}
                      data-testid="lin-add-slot-btn"
                    >
                      {t('editor.comm.lin.addSlotEnd')}
                    </Button>
                    {activeEntry ? (
                      <Button
                        variant="secondary"
                        size="md"
                        onPointerDown={() => armDeferredBlurIntent({ kind: 'addSlot' })}
                        onMouseDown={() => armDeferredBlurIntent({ kind: 'addSlot' })}
                        onClick={() => handleAddSlot(activeEntry.path)}
                        data-testid="lin-insert-before-btn"
                      >
                        {t('editor.comm.lin.insertBefore')}
                      </Button>
                    ) : null}
                  </div>
                  {newSlotDelayError ? (
                    <span className="lin-delay-error" role="alert">
                      {newSlotDelayError}
                    </span>
                  ) : null}
                </div>
              ) : null}

              {/* Ordered Slot Table */}
              <div className="lin-table-card">
                <table className="lin-table" data-testid="lin-schedule-table">
                  <thead>
                    <tr>
                      <th>{t('editor.comm.lin.colSlotIndex')}</th>
                      <th>{t('editor.comm.lin.colSlotFrame')}</th>
                      <th>{t('editor.comm.lin.colSlotId')}</th>
                      <th>{t('editor.comm.lin.colSlotDelay')}</th>
                      <th>{t('editor.comm.lin.colSlotEffective')}</th>
                      {canEditSchedule ? <th>{t('editor.comm.lin.colSlotActions')}</th> : null}
                    </tr>
                  </thead>
                  <tbody>
                    {activeSchedule.entries.map((entry, idx) => {
                      const selected = activeEntry?.path === entry.path;
                      const delayVal =
                        delayDrafts[entry.path] ??
                        (entry.delayMs != null ? String(entry.delayMs) : '');
                      const delayErr = delayErrors[entry.path] ?? null;
                      const isFirst = idx === 0;
                      const isLast = idx === activeSchedule.entries.length - 1;
                      const isSole = activeSchedule.entries.length <= 1;
                      return (
                        <tr
                          key={entry.path}
                          className={selected ? 'is-selected' : undefined}
                          onClick={() => setSelectedEntryPath(entry.path)}
                          data-testid={`lin-slot-row-${idx}`}
                          data-entry-path={entry.path}
                        >
                          <td className="mono">#{entry.entryIndex ?? entry.displayOrder}</td>
                          <td>
                            {canEditSchedule && entry.editable ? (
                              <SelectField
                                variant="cell"
                                ariaLabel={`${entry.shortName} frame`}
                                value={entry.frameRef ?? ''}
                                onValueChange={(nextFramePath) => {
                                  if (nextFramePath && nextFramePath !== entry.frameRef) {
                                    void runScheduleEdit({
                                      kind: 'setSlotFrame',
                                      entry_path: entry.path,
                                      frame_path: nextFramePath,
                                    });
                                  }
                                }}
                                options={channel.frames.map((frame) => ({
                                  value: frame.path,
                                  label: `${frame.shortName} (${formatHexByte(frame.frameId)})`,
                                }))}
                              />
                            ) : (
                              <span className="mono">
                                {entry.frameName ?? entry.frameRef ?? '—'}
                              </span>
                            )}
                          </td>
                          <td className="mono">{formatHexByte(entry.frameId)}</td>
                          <td>
                            <div className="lin-delay-cell">
                              {canEditSchedule && entry.editable ? (
                                <div className="lin-delay-input-row">
                                  <input
                                    type="text"
                                    inputMode="numeric"
                                    className={`lin-delay-input mono${delayErr ? ' is-invalid' : ''}`}
                                    aria-label={`${entry.shortName} delay ms`}
                                    aria-invalid={delayErr ? true : undefined}
                                    value={delayVal}
                                    onChange={(e) => {
                                      setDelayDrafts((prev) => ({
                                        ...prev,
                                        [entry.path]: e.target.value,
                                      }));
                                      setDelayErrors((prev) => {
                                        const next = { ...prev };
                                        delete next[entry.path];
                                        return next;
                                      });
                                      setDelayEquivNotes((prev) => ({
                                        ...prev,
                                        [entry.path]: false,
                                      }));
                                    }}
                                    onBlur={handleDelayBlur(entry)}
                                    onKeyDown={handleDelayKeyDown(entry)}
                                    data-testid={`lin-slot-delay-input-${idx}`}
                                  />
                                  <span className="secondary">ms</span>
                                </div>
                              ) : (
                                <span className="mono">
                                  {entry.delayMs != null ? `${entry.delayMs} ms` : '—'}
                                </span>
                              )}
                              {delayErr ? (
                                <span
                                  className="lin-delay-error"
                                  role="alert"
                                  data-testid={`lin-slot-delay-error-${idx}`}
                                >
                                  {delayErr}
                                </span>
                              ) : delayEquivNotes[entry.path] ? (
                                <span
                                  className="lin-delay-hint"
                                  data-testid={`lin-slot-delay-equiv-${idx}`}
                                >
                                  {t('editor.comm.lin.delayEquivalentNote')}
                                </span>
                              ) : null}
                            </div>
                          </td>
                          <td className="mono">
                            {entry.isQuantized &&
                            entry.delayMs != null &&
                            entry.effectiveDelayMs != null ? (
                              <span
                                className="lin-delay-hint"
                                data-testid={`lin-slot-quant-${idx}`}
                              >
                                {t('editor.comm.lin.delayQuantizedHint', {
                                  configured: entry.delayMs,
                                  effective: entry.effectiveDelayMs,
                                })}
                              </span>
                            ) : entry.effectiveDelayMs != null ? (
                              `${entry.effectiveDelayMs} ms`
                            ) : (
                              '—'
                            )}
                          </td>
                          {canEditSchedule ? (
                            <td>
                              <div className="lin-slot-actions">
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  icon={<ArrowUp size={iconSize.inline} />}
                                  disabled={isFirst}
                                  title={t('editor.comm.lin.moveUp')}
                                  aria-label={t('editor.comm.lin.moveUp')}
                                  data-testid={`lin-slot-up-${idx}`}
                                  onPointerDown={() =>
                                    armDeferredBlurIntent({
                                      kind: 'moveSlot',
                                      entryPath: entry.path,
                                    })
                                  }
                                  onMouseDown={() =>
                                    armDeferredBlurIntent({
                                      kind: 'moveSlot',
                                      entryPath: entry.path,
                                    })
                                  }
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void runStructuralScheduleEdit({
                                      kind: 'moveSlot',
                                      entry_path: entry.path,
                                      target_position: idx - 1,
                                    });
                                  }}
                                />
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  icon={<ArrowDown size={iconSize.inline} />}
                                  disabled={isLast}
                                  title={t('editor.comm.lin.moveDown')}
                                  aria-label={t('editor.comm.lin.moveDown')}
                                  data-testid={`lin-slot-down-${idx}`}
                                  onPointerDown={() =>
                                    armDeferredBlurIntent({
                                      kind: 'moveSlot',
                                      entryPath: entry.path,
                                    })
                                  }
                                  onMouseDown={() =>
                                    armDeferredBlurIntent({
                                      kind: 'moveSlot',
                                      entryPath: entry.path,
                                    })
                                  }
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void runStructuralScheduleEdit({
                                      kind: 'moveSlot',
                                      entry_path: entry.path,
                                      target_position: idx + 1,
                                    });
                                  }}
                                />
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  icon={<Trash2 size={iconSize.inline} />}
                                  disabled={isSole}
                                  title={t('editor.comm.lin.deleteSlot')}
                                  aria-label={t('editor.comm.lin.deleteSlot')}
                                  data-testid={`lin-slot-delete-${idx}`}
                                  onPointerDown={() =>
                                    armDeferredBlurIntent({
                                      kind: 'deleteSlot',
                                      entryPath: entry.path,
                                    })
                                  }
                                  onMouseDown={() =>
                                    armDeferredBlurIntent({
                                      kind: 'deleteSlot',
                                      entryPath: entry.path,
                                    })
                                  }
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void runStructuralScheduleEdit({
                                      kind: 'deleteSlot',
                                      entry_path: entry.path,
                                    });
                                  }}
                                />
                              </div>
                            </td>
                          ) : null}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <EmptyState
              compact
              title={t('editor.comm.lin.noSchedules')}
              action={
                c.openLdfImport
                  ? {
                      label: t('action.importLdf'),
                      variant: 'ghost',
                      onClick: () => c.openLdfImport?.(),
                    }
                  : undefined
              }
            />
          )}
        </Section>
      )}
    </div>
  );
}
