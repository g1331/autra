import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  CircleCheck,
  GitFork,
  HelpCircle,
  Info,
  Layers,
  Link2,
  MessageSquareText,
  Play,
  RefreshCw,
  X,
} from 'lucide-react';
import { Popover } from 'radix-ui';
import { useLocale } from '../../i18n';
import type { Text } from '../../i18n';
import type { CommBitByteSelection } from '../../app/viewNavigationMemory';
import type { Workbench } from '../../app/useWorkbench';
import { Badge, Banner, Button, Tooltip, SelectField } from '../../shared/ui';
import { iconSize } from '../../shared/ui/icons';
import { formatIdentifier, parseNonNegativeInt } from './bitLayout';
import type { IdentifierRadix } from './bitLayout';
import {
  clearFieldToAbsent,
  effectiveFieldLexeme,
  findStagedChange,
  shortPathName,
  stageFieldLexeme,
} from './model';
import type { CommChannelInfo, CommFrameView, CommSignalView } from './model';
import { buildCanSignalHandoff } from './model/testbenchHandoff';
import type { useEquivalentFieldDrafts } from './useEquivalentFieldDrafts';
import { CommSignalBitGrid } from './CommSignalBitGrid';
import { RxSignalChainDialog } from './RxSignalChainDialog';
import { disambiguateSignalLabels } from './signalLabelDisambiguation';

const CLASSIC_DLC_OPTIONS = [1, 2, 3, 4, 5, 6, 7, 8];
const FD_DLC_OPTIONS = [1, 2, 4, 6, 8, 12, 16, 20, 24, 32, 48, 64];
const DEFAULT_SIGNAL_RATIO = 0.46;
const MIN_SIGNAL_RATIO = 0.22;
const MAX_SIGNAL_RATIO = 0.72;
const LONG_FRAME_COMMENT_LEN = 48;
const LONG_SIGNAL_COMMENT_LEN = 48;
const DEFAULT_VISIBLE_VAL_CHIPS = 4;
const COMPACT_DETAIL_MAX_WIDTH = 740;
const FIXED_COLS_WITH_FIRST_TIMEOUT_PX = 582;
const FIXED_COLS_BASE_PX = 560;
const NAME_CELL_CHROME_PX = 26;
const MONO_CHAR_WIDTH_PX = 7.6;

function endianOptionLabel(lexeme: string): string {
  const upper = lexeme.toUpperCase();
  if (upper === 'OPAQUE') return 'Opaque';
  if (upper.includes('LITTLE') || upper.includes('INTEL')) return 'Intel (LE)';
  if (upper.includes('BIG') || upper.includes('MOTOROLA')) return 'Motorola (BE)';
  return lexeme;
}

function signalTypeOptionLabel(lexeme: string): string {
  const map: Record<string, string> = {
    BOOLEAN: 'Boolean',
    FLOAT32: 'Float32',
    FLOAT64: 'Float64',
    UINT8: 'Uint8',
    UINT16: 'Uint16',
    UINT32: 'Uint32',
    UINT64: 'Uint64',
    UINT8_N: 'Uint8_N',
    UINT8_DYN: 'Uint8_DYN',
    SINT8: 'Sint8',
    SINT16: 'Sint16',
    SINT32: 'Sint32',
    SINT64: 'Sint64',
  };
  return map[lexeme.toUpperCase()] ?? lexeme;
}

function FirstTimeoutHelp() {
  const { t } = useLocale();
  const label = t('editor.comm.firstTimeoutHelpLabel');
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="help-hint-btn comm-timeout-trigger"
          aria-label={label}
          data-testid="comm-first-timeout-help"
          icon={<HelpCircle size={iconSize.inline} aria-hidden="true" />}
        />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          className="comm-timeout-popover"
          aria-label={label}
          side="top"
          sideOffset={4}
          collisionPadding={8}
          onOpenAutoFocus={(event) => event.preventDefault()}
        >
          {t('editor.comm.firstTimeoutHelp')}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

export function CommFrameDetailPane({
  controller: c,
  channel = null,
  frame,
  selectedSignal,
  hasExplicitSignalSelection = false,
  onSelectSignal,
  detailTab,
  onDetailTabChange,
  selectedBitByte,
  onSelectedBitByteChange,
  editBlocked,
  handleFieldKeyDown,
  equivDrafts,
  idRadix,
  narrowDetail,
  scalingMetaLoading = false,
  scalingMetaError = null,
  onRetryScalingMeta,
  onOpenGatewayForRxFrame,
}: {
  controller: Workbench;
  channel?:
    | (Pick<CommChannelInfo, 'id' | 'name' | 'physicalChannelPath'> & {
        controllerId?: number | null;
      })
    | null;
  frame: CommFrameView;
  selectedSignal: CommSignalView | null;
  hasExplicitSignalSelection?: boolean;
  onSelectSignal: (signalId: string) => void;
  detailTab?: 'signals' | 'bitgrid';
  onDetailTabChange?: (tab: 'signals' | 'bitgrid') => void;
  selectedBitByte?: CommBitByteSelection | null;
  onSelectedBitByteChange?: (selection: CommBitByteSelection | null) => void;
  editBlocked: boolean;
  handleFieldKeyDown: (fieldId: string) => (event: KeyboardEvent<HTMLElement>) => void;
  equivDrafts: ReturnType<typeof useEquivalentFieldDrafts>;
  idRadix: IdentifierRadix;
  narrowDetail: boolean;
  scalingMetaLoading?: boolean;
  scalingMetaError?: Text | null;
  onRetryScalingMeta?: () => void;
  onOpenGatewayForRxFrame: (frame: CommFrameView) => void;
}) {
  const { t, text } = useLocale();
  const analysis = frame.analysis;
  const detailPaneRef = useRef<HTMLElement>(null);
  const splitBodyRef = useRef<HTMLDivElement>(null);
  const tableWrapRef = useRef<HTMLDivElement>(null);
  const [detailWidth, setDetailWidth] = useState<number | null>(null);
  const compactTable = detailWidth !== null && detailWidth <= COMPACT_DETAIL_MAX_WIDTH;
  const [nameColWidth, setNameColWidth] = useState<number | null>(null);
  const [signalRatio, setSignalRatio] = useState(DEFAULT_SIGNAL_RATIO);
  const [resizingSplit, setResizingSplit] = useState(false);
  const [localNarrowTab, setLocalNarrowTab] = useState<'signals' | 'bitgrid'>('signals');
  const narrowTab = detailTab ?? localNarrowTab;
  const setNarrowTab = (next: 'signals' | 'bitgrid') => {
    if (onDetailTabChange) onDetailTabChange(next);
    else setLocalNarrowTab(next);
  };
  const [expandedFrameCommentId, setExpandedFrameCommentId] = useState<string | null>(null);
  const [expandedSignalMetaId, setExpandedSignalMetaId] = useState<string | null>(null);
  const [rxChainContext, setRxChainContext] = useState<{
    comSignalPath: string;
    signal: CommSignalView;
    frame: CommFrameView;
    channel:
      | (Pick<CommChannelInfo, 'id' | 'name' | 'physicalChannelPath'> & {
          controllerId?: number | null;
        })
      | null;
  } | null>(null);
  const [appliedChainFeedback, setAppliedChainFeedback] = useState<{
    signalName: string;
    comSignalPath: string;
    frameName: string;
    instancePath: string;
    instanceName: string;
    composition?: string;
  } | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startY: number;
    startRatio: number;
    height: number;
  } | null>(null);

  const frameCommentExpanded = expandedFrameCommentId === frame.id;
  const selectedSignalId = selectedSignal?.id ?? null;
  const signalMetaExpanded = selectedSignalId !== null && expandedSignalMetaId === selectedSignalId;
  const frameCommentExpandable = Boolean(
    frame.comment &&
    (frame.comment.length > LONG_FRAME_COMMENT_LEN || frame.comment.includes('\n')),
  );
  const selectedSignalValCount = selectedSignal?.valueDescriptions.length ?? 0;
  const signalMetaExpandable = Boolean(
    selectedSignal &&
    ((selectedSignal.comment &&
      (selectedSignal.comment.length > LONG_SIGNAL_COMMENT_LEN ||
        selectedSignal.comment.includes('\n'))) ||
      selectedSignalValCount > DEFAULT_VISIBLE_VAL_CHIPS),
  );
  const visibleSignalValueDescriptions = useMemo(() => {
    if (!selectedSignal) return [];
    if (
      signalMetaExpanded ||
      selectedSignal.valueDescriptions.length <= DEFAULT_VISIBLE_VAL_CHIPS
    ) {
      return selectedSignal.valueDescriptions;
    }
    return selectedSignal.valueDescriptions.slice(0, DEFAULT_VISIBLE_VAL_CHIPS);
  }, [selectedSignal, signalMetaExpanded]);
  const hiddenValCount = Math.max(
    0,
    selectedSignalValCount - visibleSignalValueDescriptions.length,
  );

  useEffect(() => {
    if (!selectedSignalId || (narrowDetail && narrowTab !== 'signals')) return;
    const ensureSelectedRowVisible = () => {
      const wrap = tableWrapRef.current;
      if (!wrap) return;
      const rows = wrap.querySelectorAll<HTMLTableRowElement>('tbody tr[data-signal-row]');
      const row = Array.from(rows).find((el) => el.dataset.signalRow === selectedSignalId);
      if (!row) return;
      const wrapRect = wrap.getBoundingClientRect();
      const rowRect = row.getBoundingClientRect();
      if (wrapRect.height <= 0 || rowRect.height <= 0) return;
      const theadHeight = compactTable
        ? 0
        : (wrap.querySelector('thead')?.getBoundingClientRect().height ?? 0);
      const visibleTop = wrapRect.top + theadHeight;
      if (rowRect.top < visibleTop) {
        wrap.scrollTop = Math.max(0, wrap.scrollTop - (visibleTop - rowRect.top) - 2);
      } else if (rowRect.bottom > wrapRect.bottom) {
        wrap.scrollTop += rowRect.bottom - wrapRect.bottom + 2;
      }
    };
    ensureSelectedRowVisible();
    const rafId = window.requestAnimationFrame(ensureSelectedRowVisible);
    return () => window.cancelAnimationFrame(rafId);
  }, [
    frame.id,
    selectedSignalId,
    compactTable,
    frameCommentExpanded,
    signalMetaExpanded,
    narrowDetail,
    narrowTab,
  ]);

  // Keep the editor above the sticky batch actions when the log drawer resizes the document.
  const hasDraft = c.changes.length > 0;
  useLayoutEffect(() => {
    const wrap = tableWrapRef.current;
    const viewport = wrap?.closest('.document-content');
    if (!wrap || !viewport || !hasDraft || !narrowDetail || narrowTab !== 'signals') return;
    const reveal = () => {
      if (document.activeElement?.closest('.comm-master-pane')) return;
      const bar = viewport.querySelector('.batch-bar');
      if (!bar || viewport.clientHeight === 0) return;
      const bottom = viewport.getBoundingClientRect().bottom - bar.getBoundingClientRect().height;
      const delta = wrap.getBoundingClientRect().bottom - bottom;
      if (delta > 0) viewport.scrollTop += Math.ceil(delta);
    };
    reveal();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(reveal);
    observer.observe(viewport);
    observer.observe(wrap);
    return () => observer.disconnect();
  }, [hasDraft, narrowDetail, narrowTab]);

  const overlapIds = useMemo(() => {
    const ids = new Set<string>();
    for (const ov of analysis.overlaps) {
      for (const sig of ov.signals) ids.add(sig.id);
    }
    return ids;
  }, [analysis.overlaps]);

  const overflowIds = useMemo(
    () => new Set(analysis.overflows.map((of) => of.signal.id)),
    [analysis.overflows],
  );

  const hasOverlap = analysis.overlaps.length > 0;
  const hasOverflow = analysis.overflows.length > 0;
  const canEditDlc = Boolean(frame.dlcField?.writable && !editBlocked);
  const dlcChoices = (frame.isFd ? FD_DLC_OPTIONS : CLASSIC_DLC_OPTIONS).includes(frame.dlc)
    ? frame.isFd
      ? FD_DLC_OPTIONS
      : CLASSIC_DLC_OPTIONS
    : [...(frame.isFd ? FD_DLC_OPTIONS : CLASSIC_DLC_OPTIONS), frame.dlc].sort((a, b) => a - b);

  const canMoveSelected = Boolean(selectedSignal?.startBitField?.writable && !editBlocked);
  const hasScalingMeta = frame.signals.some((sig) => Boolean(sig.scalingMeta));
  const isRxFrame = frame.direction === 'RX';
  const showFirstTimeoutColumn =
    isRxFrame &&
    frame.signals.some((sig) => Boolean(sig.firstTimeoutField) || sig.firstTimeoutMs !== null);

  useLayoutEffect(() => {
    const pane = detailPaneRef.current;
    if (!pane) return;
    const measure = (entryWidth?: number) => {
      const nextWidth = entryWidth ?? pane.clientWidth;
      if (nextWidth > 0) setDetailWidth(nextWidth);
      const th = tableWrapRef.current?.querySelector<HTMLElement>('th.col-sig-name');
      const nextNameCol = th ? th.clientWidth : 0;
      setNameColWidth(nextNameCol > 0 ? nextNameCol : null);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect?.width;
      measure(width && width > 0 ? width : undefined);
    });
    observer.observe(pane);
    return () => observer.disconnect();
  }, [frame.id, showFirstTimeoutColumn, narrowTab]);

  const signalNameLabels = useMemo(() => {
    const rawNames = frame.signals.map((sig) => sig.name);
    if (detailWidth === null || detailWidth <= 0) return rawNames;
    const availableNamePx = compactTable
      ? detailWidth * 0.72 - NAME_CELL_CHROME_PX
      : (nameColWidth ??
          detailWidth -
            (showFirstTimeoutColumn ? FIXED_COLS_WITH_FIRST_TIMEOUT_PX : FIXED_COLS_BASE_PX)) -
        NAME_CELL_CHROME_PX;
    if (availableNamePx <= 0) return rawNames;
    const maxChars = Math.max(7, Math.floor(availableNamePx / MONO_CHAR_WIDTH_PX));
    return disambiguateSignalLabels(rawNames, maxChars);
  }, [compactTable, detailWidth, frame.signals, nameColWidth, showFirstTimeoutColumn]);

  const moveSignalToBit = (signal: CommSignalView, absBit: number) => {
    if (!signal.startBitField || !signal.startBitField.writable || editBlocked) return;
    const targetBit = signal.isByteArray ? Math.floor(absBit / 8) * 8 : absBit;
    stageFieldLexeme(c, signal.startBitField, String(targetBit));
    onSelectSignal(signal.id);
  };

  const handleSignalTypeChange = (sig: CommSignalView, nextType: string) => {
    if (!sig.signalTypeField) return;
    stageFieldLexeme(c, sig.signalTypeField, nextType);
    const nextUpper = nextType.toUpperCase();
    const nextIsByteArray = nextUpper === 'UINT8_N' || nextUpper === 'UINT8_DYN';

    if (nextIsByteArray) {
      if (
        sig.endianField?.writable &&
        sig.endianField.enumeration.some((choice) => choice.toUpperCase() === 'OPAQUE')
      ) {
        stageFieldLexeme(c, sig.endianField, 'OPAQUE');
      }
      if (sig.startBitField?.writable && sig.startBit % 8 !== 0) {
        stageFieldLexeme(c, sig.startBitField, String(Math.floor(sig.startBit / 8) * 8));
      }
      if (
        sig.signalLengthField?.writable &&
        !effectiveFieldLexeme(sig.signalLengthField, c.changes)
      ) {
        stageFieldLexeme(
          c,
          sig.signalLengthField,
          String(Math.max(1, Math.ceil(sig.bitLength / 8))),
        );
      }
      if (sig.bitLengthField?.writable && sig.bitLengthField.lowerMultiplicity === 0) {
        clearFieldToAbsent(c, sig.bitLengthField);
      }
    } else {
      if (
        sig.endianField?.writable &&
        effectiveFieldLexeme(sig.endianField, c.changes).toUpperCase() === 'OPAQUE'
      ) {
        const fallbackEndian =
          sig.endianField.enumeration.find((choice) => choice.toUpperCase() === 'LITTLE_ENDIAN') ??
          sig.endianField.enumeration.find((choice) => choice.toUpperCase() !== 'OPAQUE');
        if (fallbackEndian) stageFieldLexeme(c, sig.endianField, fallbackEndian);
      }
      if (sig.signalLengthField?.writable && sig.signalLengthField.lowerMultiplicity === 0) {
        clearFieldToAbsent(c, sig.signalLengthField);
      }
      if (sig.bitLengthField?.writable) {
        const defaultScalarBits: Record<string, string> = {
          BOOLEAN: '1',
          UINT8: '8',
          SINT8: '8',
          UINT16: '16',
          SINT16: '16',
          UINT32: '32',
          SINT32: '32',
          FLOAT32: '32',
          UINT64: '64',
          SINT64: '64',
          FLOAT64: '64',
        };
        const currentBits = effectiveFieldLexeme(sig.bitLengthField, c.changes);
        if (nextUpper === 'FLOAT32' || nextUpper === 'FLOAT64') {
          const fixedBits = defaultScalarBits[nextUpper];
          if (currentBits !== fixedBits) {
            stageFieldLexeme(c, sig.bitLengthField, fixedBits);
          }
        } else if (!currentBits && defaultScalarBits[nextUpper]) {
          stageFieldLexeme(c, sig.bitLengthField, defaultScalarBits[nextUpper]);
        }
      }
    }
  };

  const handleTestRxInVirtualEcu = () => {
    if (frame.direction !== 'RX' || !selectedSignal) return;
    const canSignal = buildCanSignalHandoff({
      source: c,
      projection: c.projection,
      frame,
      signal: selectedSignal,
      channel,
    });
    if (typeof c.focusTestbench === 'function') {
      c.focusTestbench({
        monitorTab: 'traces',
        canSignal,
      });
    } else {
      c.setTestbenchFocus({
        monitorTab: 'traces',
        canSignal,
      });
      c.openDocument({ kind: 'testbench' });
    }
  };

  const canonicalComSignalPath = selectedSignal?.comSignalPath?.trim() || null;
  const hasUnappliedDrafts = c.changes.length > 0 || c.integrationUnapplied;
  const editCapabilityReason = c.actionReason?.('edit');
  const rxConnectDisabledReason = !c.native
    ? t('controller.error.desktopRequired')
    : !c.workspace
      ? t('shell.reason.noProject')
      : c.busy
        ? t('shell.busy', { operation: text(c.busy) })
        : hasUnappliedDrafts
          ? t('editor.sched.events.writeBlockedDrafts')
          : editBlocked
            ? text(c.actionReason('prepare-change'))
            : editCapabilityReason
              ? text(editCapabilityReason)
              : c.assemblyProjection?.readOnlyReason
                ? text(c.assemblyProjection.readOnlyReason)
                : c.disabled
                  ? t('editor.sched.events.writeBlockedBackend')
                  : !canonicalComSignalPath
                    ? t('editor.comm.rxChain.missingCanonicalSignal')
                    : undefined;

  const handleOpenRxSignalChain = () => {
    if (!selectedSignal || !canonicalComSignalPath || rxConnectDisabledReason) return;
    const assemblyNeedsLoad =
      !c.assemblyProjection ||
      Boolean(
        c.projection?.inputFingerprint &&
        c.assemblyProjectionFingerprint &&
        c.assemblyProjectionFingerprint !== c.projection.inputFingerprint,
      );
    if (
      assemblyNeedsLoad &&
      c.assemblyProjectionStatus !== 'loading' &&
      typeof c.loadAssemblyProjection === 'function'
    ) {
      void c.loadAssemblyProjection();
    }
    setRxChainContext({
      comSignalPath: canonicalComSignalPath,
      signal: selectedSignal,
      frame,
      channel,
    });
  };

  const visibleChainFeedback =
    appliedChainFeedback && appliedChainFeedback.frameName === frame.name
      ? appliedChainFeedback
      : null;

  const clampRatio = (r: number) => Math.max(MIN_SIGNAL_RATIO, Math.min(MAX_SIGNAL_RATIO, r));
  const dirTone = frame.direction === 'RX' ? 'rx' : 'tx';
  const dirIcon =
    frame.direction === 'RX' ? <ArrowDownLeft size={11} /> : <ArrowUpRight size={11} />;

  return (
    <section
      ref={detailPaneRef}
      className={`comm-detail-pane${resizingSplit ? ' is-resizing' : ''}${narrowDetail ? ' is-narrow' : ''}`}
      data-testid="comm-detail-pane"
    >
      {/* Selected Frame Header Bar */}
      <div className="comm-detail-head">
        <div className="comm-detail-head-left">
          <span className="mono cell-strong comm-detail-frame-name" title={frame.name}>
            {frame.name}
          </span>
          <Badge
            tone={dirTone}
            icon={dirIcon}
            className={`dir-badge ${dirTone}`}
            data-direction={dirTone}
          >
            {frame.direction}
          </Badge>
          <Badge tone="neutral" className="mono">
            {formatIdentifier(frame.canIdRaw, idRadix, frame.idType === '29-bit' ? 8 : 3)}
          </Badge>
          <Badge
            tone="neutral"
            className="mono"
            title={!frame.isFd && frame.acceptsFd ? t('editor.comm.rxAcceptsFdHint') : undefined}
          >
            {frame.isFd ? 'FD' : 'Classic'} · {frame.idType}
          </Badge>
          <div className="comm-detail-dlc">
            <span className="comm-detail-meta-label">DLC</span>
            {canEditDlc && frame.dlcField ? (
              <SelectField
                variant="cell"
                className="comm-select-dlc"
                ariaLabel={`${frame.name} DLC`}
                value={String(frame.dlc)}
                disabled={Boolean(c.busy)}
                onFocus={() => c.setActiveFieldId(frame.dlcField!.fieldId)}
                onKeyDown={handleFieldKeyDown(frame.dlcField.fieldId)}
                onValueChange={(next) => stageFieldLexeme(c, frame.dlcField!, next)}
                options={dlcChoices.map((bytes) => ({
                  value: String(bytes),
                  label: `${bytes} B`,
                }))}
              />
            ) : (
              <span className="mono">{frame.dlc} B</span>
            )}
          </div>
          {frame.periodText && frame.periodText !== '—' ? (
            <span className="mono secondary comm-detail-period">{frame.periodText}</span>
          ) : null}
          {frame.signalGroups.length > 0 ? (
            <Badge
              tone="teal"
              icon={<Layers size={11} />}
              className="comm-group-summary-tag"
              data-testid="comm-frame-groups-badge"
              title={frame.signalGroups.map((g) => g.name).join(', ')}
            >
              {frame.signalGroups.length === 1
                ? t('editor.comm.signalGroupSummarySingle', {
                    name: frame.signalGroups[0]!.name,
                  })
                : t('editor.comm.signalGroupSummaryMulti', {
                    count: frame.signalGroups.length,
                  })}
            </Badge>
          ) : null}
        </div>

        <div className="comm-detail-head-right">
          {hasOverlap ? (
            <Badge tone="error" emphasis="inline">
              {t('editor.comm.statusOverlap')}
            </Badge>
          ) : hasOverflow ? (
            <Badge tone="error" emphasis="inline">
              {t('editor.comm.statusOverflow')}
            </Badge>
          ) : frame.ecucErrors > 0 ? (
            <Badge tone="error" emphasis="inline">
              {t('editor.arch.errorsShort', { count: frame.ecucErrors })}
            </Badge>
          ) : (
            <span className="status-ok-inline">
              <CircleCheck size={iconSize.inline - 1} aria-hidden="true" />
              <span>{t('editor.comm.statusNormal')}</span>
            </span>
          )}
          {frame.direction === 'RX' ? (
            <Button
              variant="ghost"
              size="sm"
              icon={<GitFork size={iconSize.inline - 2} />}
              className="comm-rx-gw-btn"
              data-testid={`comm-rx-view-gw-${frame.name}`}
              onClick={() => onOpenGatewayForRxFrame(frame)}
            >
              {t('editor.comm.viewGateway')}
            </Button>
          ) : null}
          {narrowDetail ? (
            <div
              className="seg-group comm-detail-tabs"
              role="tablist"
              aria-label={t('editor.comm.detailTabsAria')}
              data-testid="comm-detail-tabs"
            >
              <Button
                variant="ghost"
                size="sm"
                role="tab"
                className={`seg-btn${narrowTab === 'signals' ? ' active' : ''}`}
                aria-selected={narrowTab === 'signals'}
                data-testid="comm-detail-tab-signals"
                onClick={() => setNarrowTab('signals')}
              >
                {t('editor.comm.detailTabSignals', { count: frame.signals.length })}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                role="tab"
                className={`seg-btn${narrowTab === 'bitgrid' ? ' active' : ''}`}
                aria-selected={narrowTab === 'bitgrid'}
                data-testid="comm-detail-tab-bitgrid"
                onClick={() => setNarrowTab('bitgrid')}
              >
                {t('editor.comm.detailTabBitgrid', { dlc: frame.dlc })}
              </Button>
            </div>
          ) : null}
        </div>
      </div>

      {frame.comment ? (
        <div
          className={`comm-frame-comment${frameCommentExpanded ? ' is-expanded' : ''}`}
          data-testid="comm-frame-comment"
          title={frame.comment}
        >
          <MessageSquareText
            size={iconSize.inline - 1}
            className="comm-frame-comment-icon"
            aria-hidden="true"
          />
          <span className="comm-frame-comment-label">{t('editor.comm.frameCommentLabel')}</span>
          <span
            className={`comm-frame-comment-text${frameCommentExpanded ? ' is-expanded' : ' is-clamped'}`}
          >
            {frame.comment}
          </span>
          {frameCommentExpandable ? (
            <Button
              variant="ghost"
              size="sm"
              className="comm-meta-toggle-btn"
              data-testid="comm-frame-comment-toggle"
              aria-expanded={frameCommentExpanded}
              onClick={() =>
                setExpandedFrameCommentId((prev) => (prev === frame.id ? null : frame.id))
              }
            >
              {frameCommentExpanded
                ? t('editor.comm.commentCollapse')
                : t('editor.comm.commentExpand')}
            </Button>
          ) : null}
        </div>
      ) : null}

      {scalingMetaError ? (
        <Banner
          tone="error"
          className="gw-notice-strip is-error"
          data-testid="comm-extract-error-banner"
        >
          <div className="gw-notice-main">
            <AlertTriangle size={iconSize.inline} className="gw-notice-icon" aria-hidden="true" />
            <div className="gw-notice-copy">
              <span className="gw-notice-title">{t('editor.comm.extractMetaLoadFailed')}</span>
              <span className="gw-notice-desc" data-copy-role="diagnostic">
                {text(scalingMetaError)}
              </span>
            </div>
          </div>
          {onRetryScalingMeta ? (
            <div className="gw-notice-actions">
              <Button
                variant="secondary"
                size="sm"
                icon={<RefreshCw size={iconSize.inline - 2} />}
                disabled={Boolean(c.busy)}
                data-testid="comm-extract-retry-btn"
                onClick={onRetryScalingMeta}
              >
                {t('action.retryRead')}
              </Button>
            </div>
          ) : null}
        </Banner>
      ) : null}

      {hasScalingMeta || showFirstTimeoutColumn ? (
        <div className="comm-detail-notes">
          {hasScalingMeta ? (
            <div className="comm-scale-note" data-testid="comm-scale-readonly-note">
              <Info size={iconSize.inline - 1} aria-hidden="true" />
              <span data-copy-role="standing" data-copy-key="editor.comm.scaleReadonlyHint">
                {t('editor.comm.scaleReadonlyHint')}
              </span>
            </div>
          ) : null}
          {showFirstTimeoutColumn ? (
            <div className="comm-scale-note" data-testid="comm-first-timeout-guidance">
              <Info size={iconSize.inline - 1} aria-hidden="true" />
              <span data-copy-role="standing" data-copy-key="editor.comm.firstTimeoutGuidance">
                {t('editor.comm.firstTimeoutGuidance')}
              </span>
              {compactTable ? <FirstTimeoutHelp /> : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {visibleChainFeedback ? (
        <Banner
          tone="success"
          className="comm-rx-chain-applied-banner"
          data-testid="comm-rx-chain-applied-banner"
        >
          <div className="comm-rx-chain-applied-main">
            <CircleCheck size={iconSize.inline} aria-hidden="true" />
            <div className="comm-rx-chain-applied-copy">
              <span className="comm-rx-chain-applied-title">
                {t('editor.comm.rxChain.appliedBannerTitle', {
                  signal: visibleChainFeedback.signalName,
                  instance: visibleChainFeedback.instanceName,
                })}
              </span>
              <span className="comm-rx-chain-applied-meta" data-copy-role="detail">
                {t('editor.comm.rxChain.appliedBannerUndoSummary')}
              </span>
            </div>
          </div>
          <div className="comm-rx-chain-applied-actions">
            <Button
              variant="secondary"
              size="sm"
              data-testid="comm-rx-chain-view-topology"
              icon={<GitFork size={iconSize.inline - 1} aria-hidden="true" />}
              onClick={() =>
                c.focusScheduling({
                  tab: 'assembly',
                  composition: visibleChainFeedback.composition,
                  instancePath: visibleChainFeedback.instancePath,
                  delegation: false,
                })
              }
            >
              {t('editor.comm.rxChain.viewTopologyAction')}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              data-testid="comm-rx-chain-test-virtual-ecu"
              icon={<Play size={iconSize.inline - 1} aria-hidden="true" />}
              onClick={handleTestRxInVirtualEcu}
            >
              {t('editor.comm.testInVirtualEcu')}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              aria-label={t('action.close')}
              icon={<X size={iconSize.inline - 1} aria-hidden="true" />}
              onClick={() => setAppliedChainFeedback(null)}
            />
          </div>
        </Banner>
      ) : null}

      <div
        ref={splitBodyRef}
        className="comm-detail-split-body"
        style={
          {
            '--comm-signals-ratio': `${(signalRatio * 100).toFixed(2)}%`,
          } as CSSProperties
        }
      >
        {/* Top Split: Signals Table */}
        <div
          className={`comm-signals-pane${narrowDetail && narrowTab !== 'signals' ? ' is-tab-hidden' : ''}`}
          data-testid="comm-signals-pane"
        >
          <div className="comm-subhead">
            <span
              className="secondary"
              data-copy-role="standing"
              data-copy-key="editor.comm.signalsSubtitle"
            >
              {t('editor.comm.signalsSubtitle')}
            </span>
            {frame.direction === 'RX' &&
            selectedSignal &&
            c.dbcPostCreateHandoff?.kind !== 'ambiguous-rx' ? (
              <div className="comm-subhead-actions">
                <Button
                  variant="secondary"
                  size="sm"
                  className="comm-rx-connect-btn"
                  data-testid="comm-rx-connect-to-swc"
                  icon={<Link2 size={iconSize.inline - 1} aria-hidden="true" />}
                  disabled={Boolean(rxConnectDisabledReason)}
                  disabledReason={rxConnectDisabledReason}
                  onClick={handleOpenRxSignalChain}
                >
                  {t('editor.comm.connectToSwc')}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="comm-subhead-action"
                  data-testid="comm-rx-view-port-assembly"
                  icon={<ArrowRight size={iconSize.inline - 1} aria-hidden="true" />}
                  onClick={() => c.focusScheduling({ tab: 'assembly' })}
                >
                  {t('editor.comm.viewPortAssembly')}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="comm-subhead-action"
                  data-testid="comm-rx-test-in-virtual-ecu"
                  icon={<Play size={iconSize.inline - 1} aria-hidden="true" />}
                  onClick={handleTestRxInVirtualEcu}
                >
                  {t('editor.comm.testInVirtualEcu')}
                </Button>
              </div>
            ) : null}
          </div>
          <div ref={tableWrapRef} className="eng-table-wrap comm-signals-table-wrap">
            <table
              className={`eng-table comm-signals-table${showFirstTimeoutColumn ? ' has-first-timeout' : ''}`}
            >
              <thead>
                <tr>
                  <th scope="col" className="col-sig-name">
                    {t('editor.comm.signalName')}
                  </th>
                  <th scope="col" className="col-sig-bit">
                    {t('editor.comm.startBit')}
                  </th>
                  <th scope="col" className="col-sig-len">
                    {t('editor.comm.bitLength')}
                  </th>
                  <th scope="col" className="col-sig-endian">
                    {t('editor.comm.endianness')}
                  </th>
                  <th scope="col" className="col-sig-type">
                    {t('editor.comm.signalType')}
                  </th>
                  <th scope="col" className="col-sig-init">
                    {t('editor.comm.initValue')}
                  </th>
                  {showFirstTimeoutColumn ? (
                    <th scope="col" className="col-sig-first-timeout">
                      {compactTable ? (
                        t('editor.comm.firstTimeout')
                      ) : (
                        <span className="comm-th-with-help">
                          <span>{t('editor.comm.firstTimeout')}</span>
                          <FirstTimeoutHelp />
                        </span>
                      )}
                    </th>
                  ) : null}
                  <th
                    scope="col"
                    className="col-sig-scale"
                    title={t('editor.comm.scaleReadonlyHint')}
                  >
                    {t('editor.comm.scaleUnit')}
                  </th>
                  <th scope="col" className="col-sig-pos">
                    {t('editor.comm.posStatus')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {frame.signals.length ? (
                  frame.signals.map((sig, idx) => {
                    const paletteIdx = idx % 8;
                    const isOverlap = overlapIds.has(sig.id);
                    const isOverflow = overflowIds.has(sig.id);
                    const isUnaligned = sig.isByteArray && sig.startBit % 8 !== 0;
                    const isEndianMismatch =
                      (sig.isByteArray && sig.endian !== 'Opaque') ||
                      (!sig.isByteArray && sig.endian === 'Opaque');
                    const isErr = isOverlap || isOverflow || isUnaligned || isEndianMismatch;
                    const isSel = selectedSignal?.id === sig.id;
                    const sigTypeUpper = sig.signalTypeLexeme.toUpperCase();
                    const isFixedFloat = sigTypeUpper === 'FLOAT32' || sigTypeUpper === 'FLOAT64';

                    const canEditStartBit = Boolean(sig.startBitField?.writable && !editBlocked);
                    const canEditBitLength = Boolean(sig.bitLengthField?.writable && !editBlocked);
                    const canEditByteLength = Boolean(
                      sig.signalLengthField?.writable && !editBlocked,
                    );
                    const canEditEndian = Boolean(
                      sig.endianField?.writable &&
                      sig.endianField.enumeration.length &&
                      !editBlocked,
                    );
                    const canEditType = Boolean(
                      sig.signalTypeField?.writable &&
                      sig.signalTypeField.enumeration.length &&
                      !editBlocked,
                    );
                    const canEditInit = Boolean(sig.initValueField?.writable && !editBlocked);
                    const canEditFirstTimeout = Boolean(
                      sig.firstTimeoutField?.writable && !editBlocked,
                    );

                    const currentEndianLex = sig.endianField
                      ? effectiveFieldLexeme(sig.endianField, c.changes)
                      : '';
                    const endianChoices = sig.endianField
                      ? sig.endianField.enumeration.filter((choice) => {
                          const upper = choice.toUpperCase();
                          if (sig.isByteArray) {
                            return upper === 'OPAQUE' || choice === currentEndianLex;
                          }
                          return upper !== 'OPAQUE' || choice === currentEndianLex;
                        })
                      : [];
                    const endianLockedOpaque =
                      sig.isByteArray &&
                      endianChoices.length === 1 &&
                      currentEndianLex.toUpperCase() === 'OPAQUE';

                    const hasExplicitBitSize = Boolean(
                      sig.bitLengthField &&
                      (Boolean(findStagedChange(c.changes, sig.bitLengthField.fieldId)) ||
                        sig.bitLengthField.current.state === 'explicit'),
                    );
                    const byteCount = sig.byteLength ?? Math.max(1, Math.ceil(sig.bitLength / 8));

                    return (
                      <tr
                        key={sig.id}
                        data-signal-row={sig.id}
                        data-signal-group={sig.signalGroupName ?? undefined}
                        className={[
                          isSel ? 'selected' : '',
                          isErr ? 'row-error' : sig.staged || sig.modified ? 'row-modified' : '',
                        ]
                          .filter(Boolean)
                          .join(' ')}
                        onClick={() => onSelectSignal(sig.id)}
                      >
                        <td
                          className="comm-sig-name-td"
                          title={[
                            sig.comSignalPath ?? sig.name,
                            sig.signalGroupName
                              ? t('editor.comm.signalGroupMemberHint', {
                                  group: sig.signalGroupName,
                                })
                              : null,
                            sig.comment,
                            sig.valueDescriptions.length > 0
                              ? sig.valueDescriptions
                                  .map((vd) => `${vd.value}=${vd.description}`)
                                  .join(' · ')
                              : null,
                          ]
                            .filter(Boolean)
                            .join(' — ')}
                        >
                          <div className="sig-name-cell">
                            <span
                              className={`sig-swatch sig-palette-${paletteIdx}`}
                              aria-hidden="true"
                            />
                            <div className="sig-name-stack">
                              <div className="sig-name-primary-row">
                                <Tooltip label={sig.name}>
                                  <span
                                    tabIndex={0}
                                    aria-label={sig.name}
                                    className="mono cell-ellipsis"
                                    title={sig.name}
                                    data-signal-name={sig.name}
                                  >
                                    {signalNameLabels[idx] ?? sig.name}
                                  </span>
                                </Tooltip>
                                {sig.valueDescriptions.length > 0 ? (
                                  <Badge
                                    tone="neutral"
                                    className="comm-sig-val-tag mono"
                                    data-testid={`comm-signal-val-badge-${sig.name}`}
                                    title={sig.valueDescriptions
                                      .map((vd) => `${vd.value}: ${vd.description}`)
                                      .join('\n')}
                                  >
                                    {t('editor.comm.valueTableCount', {
                                      count: sig.valueDescriptions.length,
                                    })}
                                  </Badge>
                                ) : null}
                              </div>
                              {sig.comment ? (
                                <span
                                  className="comm-sig-comment"
                                  data-testid={`comm-signal-comment-${sig.name}`}
                                  title={sig.comment}
                                >
                                  {sig.comment}
                                </span>
                              ) : null}
                              {sig.signalGroupName ? (
                                <Badge
                                  tone="teal"
                                  icon={<Layers size={10} />}
                                  className="comm-sig-group-tag mono"
                                  data-signal-group-badge={sig.signalGroupName}
                                  title={t('editor.comm.signalGroupMemberHint', {
                                    group: sig.signalGroupName,
                                  })}
                                >
                                  <span className="cell-ellipsis">{sig.signalGroupName}</span>
                                </Badge>
                              ) : null}
                            </div>
                          </div>
                        </td>
                        <td
                          className="comm-sig-param-td"
                          data-col-label={t('editor.comm.startBit')}
                          onClick={(event) => event.stopPropagation()}
                        >
                          {canEditStartBit && sig.startBitField ? (
                            <input
                              type="number"
                              min={0}
                              max={
                                sig.isByteArray
                                  ? Math.max(0, (frame.dlc - 1) * 8)
                                  : frame.dlc * 8 - 1
                              }
                              step={sig.isByteArray ? 8 : 1}
                              className={`cell-input cell-num${isOverlap || isOverflow || isUnaligned ? ' is-error' : ''}`}
                              aria-label={`${sig.name} ${t('editor.comm.startBit')}`}
                              data-field-id={sig.startBitField.fieldId}
                              value={equivDrafts.displayValue(sig.startBitField, c.changes)}
                              readOnly={Boolean(c.busy)}
                              onFocus={() => {
                                onSelectSignal(sig.id);
                                c.setActiveFieldId(sig.startBitField!.fieldId);
                              }}
                              onBlur={() => equivDrafts.clear(sig.startBitField!.fieldId)}
                              onKeyDown={handleFieldKeyDown(sig.startBitField.fieldId)}
                              onChange={(event) => {
                                const val = event.target.value;
                                if (val === '' || parseNonNegativeInt(val) !== null) {
                                  equivDrafts.stage(c, sig.startBitField!, val);
                                }
                              }}
                            />
                          ) : (
                            <span
                              className={`mono${isOverlap || isOverflow || isUnaligned ? ' status-error' : ''}`}
                            >
                              {sig.startBit}
                            </span>
                          )}
                        </td>
                        <td
                          className="comm-sig-param-td"
                          data-col-label={t('editor.comm.bitLength')}
                          onClick={(event) => event.stopPropagation()}
                        >
                          {sig.isByteArray ? (
                            canEditByteLength && sig.signalLengthField ? (
                              <div
                                className="comm-byte-len-cell"
                                title={t('editor.comm.byteLengthHint', {
                                  bytes: byteCount,
                                  bits: sig.bitLength,
                                })}
                              >
                                <input
                                  type="number"
                                  min={1}
                                  max={64}
                                  className={`cell-input cell-num comm-byte-len-input${isOverflow ? ' is-error' : ''}`}
                                  aria-label={`${sig.name} ${t('editor.comm.byteLength')}`}
                                  data-field-id={sig.signalLengthField.fieldId}
                                  value={equivDrafts.displayValue(sig.signalLengthField, c.changes)}
                                  readOnly={Boolean(c.busy)}
                                  onFocus={() => {
                                    onSelectSignal(sig.id);
                                    c.setActiveFieldId(sig.signalLengthField!.fieldId);
                                  }}
                                  onBlur={() => equivDrafts.clear(sig.signalLengthField!.fieldId)}
                                  onKeyDown={handleFieldKeyDown(sig.signalLengthField.fieldId)}
                                  onChange={(event) => {
                                    const val = event.target.value;
                                    if (val === '' || parseNonNegativeInt(val) !== null) {
                                      equivDrafts.stage(c, sig.signalLengthField!, val);
                                    }
                                  }}
                                />
                                <span className="mono secondary comm-byte-len-unit">B</span>
                              </div>
                            ) : (
                              <span
                                className="mono"
                                title={t('editor.comm.byteLengthHint', {
                                  bytes: byteCount,
                                  bits: sig.bitLength,
                                })}
                              >
                                {byteCount} B
                              </span>
                            )
                          ) : isFixedFloat && !hasExplicitBitSize ? (
                            <span
                              className="mono comm-fixed-num"
                              title={t('editor.comm.floatFixedWidthHint', {
                                type: sigTypeUpper,
                                bits: sig.bitLength,
                              })}
                            >
                              {sig.bitLength}
                            </span>
                          ) : canEditBitLength && sig.bitLengthField ? (
                            <input
                              type="number"
                              min={1}
                              max={64}
                              className={`cell-input cell-num${isOverflow ? ' is-error' : ''}`}
                              aria-label={`${sig.name} ${t('editor.comm.bitLength')}`}
                              data-field-id={sig.bitLengthField.fieldId}
                              value={equivDrafts.displayValue(sig.bitLengthField, c.changes)}
                              readOnly={Boolean(c.busy)}
                              onFocus={() => {
                                onSelectSignal(sig.id);
                                c.setActiveFieldId(sig.bitLengthField!.fieldId);
                              }}
                              onBlur={() => equivDrafts.clear(sig.bitLengthField!.fieldId)}
                              onKeyDown={handleFieldKeyDown(sig.bitLengthField.fieldId)}
                              onChange={(event) => {
                                const val = event.target.value;
                                if (val === '' || parseNonNegativeInt(val) !== null) {
                                  equivDrafts.stage(c, sig.bitLengthField!, val);
                                }
                              }}
                            />
                          ) : (
                            <span className="mono">{sig.bitLength}</span>
                          )}
                        </td>
                        <td
                          className="comm-sig-param-td"
                          data-col-label={t('editor.comm.endianness')}
                          onClick={(event) => event.stopPropagation()}
                          title={
                            endianLockedOpaque ? t('editor.comm.uint8nOpaqueOnlyHint') : undefined
                          }
                        >
                          {canEditEndian && sig.endianField && endianChoices.length > 0 ? (
                            <SelectField
                              variant="cell"
                              className="comm-select-endian"
                              ariaLabel={`${sig.name} ${t('editor.comm.endianness')}`}
                              dataFieldId={sig.endianField.fieldId}
                              value={currentEndianLex}
                              disabled={Boolean(c.busy) || endianLockedOpaque}
                              onFocus={() => c.setActiveFieldId(sig.endianField!.fieldId)}
                              onKeyDown={handleFieldKeyDown(sig.endianField.fieldId)}
                              onValueChange={(next) => stageFieldLexeme(c, sig.endianField!, next)}
                              options={endianChoices.map((choice) => ({
                                value: choice,
                                label: endianOptionLabel(choice),
                              }))}
                            />
                          ) : (
                            <span className="mono secondary">
                              {sig.endian === 'Opaque'
                                ? 'Opaque'
                                : sig.endian === 'Intel'
                                  ? 'Intel (LE)'
                                  : 'Motorola (BE)'}
                            </span>
                          )}
                        </td>
                        <td
                          className="comm-sig-param-td"
                          data-col-label={t('editor.comm.signalType')}
                          onClick={(event) => event.stopPropagation()}
                        >
                          {canEditType && sig.signalTypeField ? (
                            <SelectField
                              variant="cell"
                              className="comm-select-type"
                              ariaLabel={`${sig.name} ${t('editor.comm.signalType')}`}
                              dataFieldId={sig.signalTypeField.fieldId}
                              value={effectiveFieldLexeme(sig.signalTypeField, c.changes)}
                              disabled={Boolean(c.busy)}
                              onFocus={() => c.setActiveFieldId(sig.signalTypeField!.fieldId)}
                              onKeyDown={handleFieldKeyDown(sig.signalTypeField.fieldId)}
                              onValueChange={(next) => handleSignalTypeChange(sig, next)}
                              options={sig.signalTypeField.enumeration.map((choice) => ({
                                value: choice,
                                label: signalTypeOptionLabel(choice),
                              }))}
                            />
                          ) : (
                            <span className="mono secondary">
                              {signalTypeOptionLabel(sig.signalTypeLexeme)}
                            </span>
                          )}
                        </td>
                        <td
                          className="comm-sig-param-td"
                          data-col-label={t('editor.comm.initValue')}
                          onClick={(event) => event.stopPropagation()}
                        >
                          {canEditInit && sig.initValueField ? (
                            <input
                              type="text"
                              className="cell-input cell-num"
                              aria-label={`${sig.name} ${t('editor.comm.initValue')}`}
                              data-field-id={sig.initValueField.fieldId}
                              value={equivDrafts.displayValue(sig.initValueField, c.changes)}
                              readOnly={Boolean(c.busy)}
                              onFocus={() => c.setActiveFieldId(sig.initValueField!.fieldId)}
                              onBlur={() => equivDrafts.clear(sig.initValueField!.fieldId)}
                              onKeyDown={handleFieldKeyDown(sig.initValueField.fieldId)}
                              onChange={(event) =>
                                equivDrafts.stage(c, sig.initValueField!, event.target.value)
                              }
                            />
                          ) : (
                            <span className="mono">{sig.initValue}</span>
                          )}
                        </td>
                        {showFirstTimeoutColumn ? (
                          <td
                            className="comm-sig-param-td comm-first-timeout-td"
                            data-col-label={t('editor.comm.firstTimeout')}
                            onClick={(event) => event.stopPropagation()}
                          >
                            {canEditFirstTimeout && sig.firstTimeoutField ? (
                              <input
                                type="text"
                                inputMode="decimal"
                                className="cell-input cell-num comm-first-timeout-input"
                                aria-label={t('editor.comm.firstTimeoutAria', {
                                  name: sig.name,
                                })}
                                placeholder="0"
                                data-testid={`comm-first-timeout-${sig.name}`}
                                data-field-id={sig.firstTimeoutField.fieldId}
                                value={equivDrafts.displayValue(sig.firstTimeoutField, c.changes)}
                                readOnly={Boolean(c.busy)}
                                onFocus={() => {
                                  onSelectSignal(sig.id);
                                  c.setActiveFieldId(sig.firstTimeoutField!.fieldId);
                                }}
                                onBlur={() => equivDrafts.clear(sig.firstTimeoutField!.fieldId)}
                                onKeyDown={handleFieldKeyDown(sig.firstTimeoutField.fieldId)}
                                onChange={(event) => {
                                  const raw = event.target.value;
                                  if (raw === '') {
                                    if (sig.firstTimeoutField!.lowerMultiplicity === 0) {
                                      equivDrafts.clear(sig.firstTimeoutField!.fieldId);
                                      clearFieldToAbsent(c, sig.firstTimeoutField!);
                                    } else {
                                      equivDrafts.stage(c, sig.firstTimeoutField!, '');
                                    }
                                    return;
                                  }
                                  if (/^\d*(?:\.\d*)?$/.test(raw)) {
                                    equivDrafts.stage(c, sig.firstTimeoutField!, raw);
                                  }
                                }}
                              />
                            ) : (
                              <span className="mono secondary comm-first-timeout-readonly">
                                {sig.firstTimeoutMs === 0
                                  ? '0'
                                  : sig.firstTimeoutMs !== null
                                    ? String(Number((sig.firstTimeoutMs / 1000).toFixed(3)))
                                    : '—'}
                              </span>
                            )}
                          </td>
                        ) : null}
                        <td
                          className="mono secondary comm-sig-scale-cell comm-sig-param-td"
                          data-col-label={t('editor.comm.scaleUnit')}
                          data-signal-scale={sig.id}
                          title={
                            sig.scalingMeta
                              ? `${sig.scaleText}${
                                  sig.scalingMeta.min || sig.scalingMeta.max
                                    ? ` [${sig.scalingMeta.min ?? '—'}..${sig.scalingMeta.max ?? '—'}]`
                                    : ''
                                } — ${t('editor.comm.scaleReadonlyHint')}`
                              : t('editor.comm.scaleReadonlyHint')
                          }
                        >
                          <span className="comm-sig-scale-text">
                            {!sig.scalingMeta && (scalingMetaLoading || Boolean(scalingMetaError))
                              ? '—'
                              : sig.scaleText}
                          </span>
                        </td>
                        <td className="comm-sig-pos-cell">
                          {!isErr && (sig.staged || sig.modified) ? (
                            <span className="comm-edit-state">
                              {t(
                                sig.staged
                                  ? 'editor.container.unapplied'
                                  : 'editor.container.modified',
                              )}
                            </span>
                          ) : null}
                          {isOverlap ? (
                            <Badge tone="error" emphasis="inline">
                              {t('editor.comm.statusOverlap')}
                            </Badge>
                          ) : isOverflow ? (
                            <Badge tone="error" emphasis="inline">
                              {t('editor.comm.statusOverflow')}
                            </Badge>
                          ) : isUnaligned ? (
                            <Badge tone="error" emphasis="inline">
                              {t('editor.comm.statusUnaligned')}
                            </Badge>
                          ) : isEndianMismatch ? (
                            <Badge tone="error" emphasis="inline">
                              {sig.isByteArray
                                ? t('editor.comm.statusOpaqueRequired')
                                : t('editor.comm.statusEndianConflict')}
                            </Badge>
                          ) : sig.isByteArray && byteCount > 1 ? (
                            <span className="mono secondary">
                              Byte {Math.floor(sig.startBit / 8)}–
                              {Math.floor(sig.startBit / 8) + byteCount - 1}
                            </span>
                          ) : (
                            <span className="mono secondary">
                              Byte {Math.floor(sig.startBit / 8)}.{sig.startBit % 8}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                ) : (
                  <tr>
                    <td colSpan={showFirstTimeoutColumn ? 9 : 8} className="empty-table-cell">
                      {t('editor.comm.noSignals')}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {selectedSignal &&
          (selectedSignal.comment || selectedSignal.valueDescriptions.length > 0) ? (
            <div
              className={`comm-selected-signal-meta${signalMetaExpanded ? ' is-expanded' : ''}`}
              data-testid="comm-selected-signal-meta"
            >
              <div className="comm-selected-signal-head">
                <span className="mono cell-strong comm-selected-signal-name">
                  {selectedSignal.name}
                </span>
                {selectedSignal.comment ? (
                  <span
                    className={`comm-selected-signal-comment${signalMetaExpanded ? ' is-expanded' : ' is-clamped'}`}
                    title={selectedSignal.comment}
                  >
                    {selectedSignal.comment}
                  </span>
                ) : null}
                {signalMetaExpandable ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="comm-meta-toggle-btn"
                    data-testid="comm-selected-meta-toggle"
                    aria-expanded={signalMetaExpanded}
                    onClick={() =>
                      setExpandedSignalMetaId((prev) =>
                        prev === selectedSignal.id ? null : selectedSignal.id,
                      )
                    }
                  >
                    {signalMetaExpanded
                      ? t('editor.comm.commentCollapse')
                      : hiddenValCount > 0
                        ? t('editor.comm.valueTableMore', { count: hiddenValCount })
                        : t('editor.comm.commentExpand')}
                  </Button>
                ) : null}
              </div>
              {selectedSignal.valueDescriptions.length > 0 ? (
                <div
                  className="comm-val-chip-list"
                  data-testid="comm-signal-val-list"
                  aria-label={t('editor.comm.valueTableLabel')}
                >
                  <span className="comm-val-list-label">{t('editor.comm.valueTableLabel')}</span>
                  {visibleSignalValueDescriptions.map((vd) => (
                    <span
                      key={`${vd.value}:${vd.description}`}
                      className="comm-val-chip"
                      title={`${vd.value} = ${vd.description}`}
                    >
                      <span className="mono comm-val-chip-key">{vd.value}</span>
                      <span className="comm-val-chip-sep">=</span>
                      <span className="comm-val-chip-desc">{vd.description}</span>
                    </span>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>

        {/* Draggable Horizontal Splitter (Desktop >= 1200px) */}
        {!narrowDetail ? (
          <div
            role="separator"
            tabIndex={0}
            aria-orientation="horizontal"
            aria-label={t('editor.comm.resizeDetailSplit')}
            aria-valuemin={Math.round(MIN_SIGNAL_RATIO * 100)}
            aria-valuemax={Math.round(MAX_SIGNAL_RATIO * 100)}
            aria-valuenow={Math.round(signalRatio * 100)}
            title={t('editor.comm.resizeDetailSplit')}
            data-testid="comm-detail-split-handle"
            className={`comm-split-handle is-horizontal${resizingSplit ? ' is-dragging' : ''}`}
            onPointerDown={(event) => {
              if (event.button !== 0 || !event.isPrimary) return;
              const container = splitBodyRef.current;
              if (!container) return;
              const height = container.getBoundingClientRect().height;
              if (height <= 0) return;
              event.preventDefault();
              event.currentTarget.setPointerCapture(event.pointerId);
              dragRef.current = {
                pointerId: event.pointerId,
                startY: event.clientY,
                startRatio: signalRatio,
                height,
              };
              setResizingSplit(true);
            }}
            onPointerMove={(event) => {
              const active = dragRef.current;
              if (!active || active.pointerId !== event.pointerId) return;
              const deltaRatio = (event.clientY - active.startY) / active.height;
              setSignalRatio(clampRatio(active.startRatio + deltaRatio));
            }}
            onPointerUp={(event) => {
              if (dragRef.current?.pointerId === event.pointerId) {
                if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                  event.currentTarget.releasePointerCapture(event.pointerId);
                }
                dragRef.current = null;
                setResizingSplit(false);
              }
            }}
            onPointerCancel={(event) => {
              if (dragRef.current?.pointerId === event.pointerId) {
                setSignalRatio(dragRef.current.startRatio);
                dragRef.current = null;
                setResizingSplit(false);
              }
            }}
            onDoubleClick={() => setSignalRatio(DEFAULT_SIGNAL_RATIO)}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown') {
                event.preventDefault();
                setSignalRatio((r) => clampRatio(r + 0.05));
              } else if (event.key === 'ArrowUp') {
                event.preventDefault();
                setSignalRatio((r) => clampRatio(r - 0.05));
              } else if (event.key === 'Home') {
                event.preventDefault();
                setSignalRatio(MIN_SIGNAL_RATIO);
              } else if (event.key === 'End') {
                event.preventDefault();
                setSignalRatio(MAX_SIGNAL_RATIO);
              } else if (event.key === 'Enter') {
                event.preventDefault();
                setSignalRatio(DEFAULT_SIGNAL_RATIO);
              }
            }}
          />
        ) : null}

        {/* Bottom Split: 8 / 64-Byte Colored Signal Bit Grid */}
        <div
          className={`comm-bitgrid-pane${narrowDetail && narrowTab !== 'bitgrid' ? ' is-tab-hidden' : ''}`}
          data-testid="comm-bitgrid-pane"
        >
          <CommSignalBitGrid
            frame={frame}
            selectedSignal={selectedSignal}
            hasExplicitSignalSelection={hasExplicitSignalSelection}
            onSelectSignal={onSelectSignal}
            selectedBitByte={selectedBitByte}
            onSelectedBitByteChange={onSelectedBitByteChange}
            overlapIds={overlapIds}
            overflowIds={overflowIds}
            canMoveSelected={canMoveSelected}
            visible={!narrowDetail || narrowTab === 'bitgrid'}
            editBlocked={editBlocked}
            onMoveSignalToBit={moveSignalToBit}
          />
        </div>
      </div>

      {rxChainContext ? (
        <RxSignalChainDialog
          controller={c}
          signal={rxChainContext.signal}
          frame={rxChainContext.frame}
          channel={rxChainContext.channel}
          comSignalPath={rxChainContext.comSignalPath}
          onClose={() => setRxChainContext(null)}
          onApplied={({ instancePath, composition }) => {
            const ctx = rxChainContext;
            setRxChainContext(null);
            setAppliedChainFeedback({
              signalName: ctx.signal.name,
              comSignalPath: ctx.comSignalPath,
              frameName: ctx.frame.name,
              instancePath,
              instanceName: shortPathName(instancePath) || instancePath,
              composition,
            });
          }}
        />
      ) : null}
    </section>
  );
}
