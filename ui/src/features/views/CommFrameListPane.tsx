import { startTransition, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  CircleCheck,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
} from 'lucide-react';
import { useLocale } from '../../i18n';
import type { Workbench } from '../../app/useWorkbench';
import { Badge, Button, Card, FilterBar } from '../../shared/ui';
import { iconSize } from '../../shared/ui/icons';
import { formatIdentifier } from './bitLayout';
import type { IdentifierRadix } from './bitLayout';
import type { CommFrameView } from './model';
import type { useEquivalentFieldDrafts } from './useEquivalentFieldDrafts';

const FRAME_ROW_HEIGHT = 48;
const FRAME_OVERSCAN = 3;
const FRAME_VIRTUALIZE_THRESHOLD = 20;
const MAX_SCROLL_CALIBRATION_ATTEMPTS = 8;

function computeVirtualWindow(
  totalCount: number,
  virtualized: boolean,
  viewportTop: number,
  viewportHeight: number,
) {
  const maxScroll = Math.max(0, totalCount * FRAME_ROW_HEIGHT - viewportHeight);
  const clampedTop = Math.min(Math.max(0, viewportTop), maxScroll);
  const start = virtualized
    ? Math.max(0, Math.floor(clampedTop / FRAME_ROW_HEIGHT) - FRAME_OVERSCAN)
    : 0;
  const end = virtualized
    ? Math.min(
        totalCount,
        Math.ceil((clampedTop + viewportHeight) / FRAME_ROW_HEIGHT) + FRAME_OVERSCAN,
      )
    : totalCount;
  return { start, end };
}

interface EffectiveScrollBounds {
  top: number;
  bottom: number;
  height: number;
  stickyTopInset: number;
}

export function getEffectiveScrollBounds(scroller: HTMLElement): EffectiveScrollBounds {
  const scrollerRect = scroller.getBoundingClientRect();
  const baseTop = scrollerRect.top + (scroller.clientTop || 0);
  const baseHeight = scroller.clientHeight > 0 ? scroller.clientHeight : scrollerRect.height;
  const baseBottom = Math.min(scrollerRect.bottom, baseTop + baseHeight);

  let stickyTopInset = 0;
  const stickyCandidates = scroller.querySelectorAll<HTMLElement>(
    'thead, thead th, [data-sticky-header="true"]',
  );
  for (const candidate of stickyCandidates) {
    const rect = candidate.getBoundingClientRect();
    if (rect.height <= 0) continue;
    const style = typeof window !== 'undefined' ? window.getComputedStyle?.(candidate) : null;
    const isSticky =
      candidate.tagName === 'THEAD' ||
      candidate.dataset.stickyHeader === 'true' ||
      style?.position === 'sticky';
    if (!isSticky) continue;
    if (rect.top <= baseTop + 1 && rect.bottom > baseTop) {
      const overlap = Math.min(rect.bottom, baseBottom) - baseTop;
      if (overlap > stickyTopInset) stickyTopInset = overlap;
    }
  }
  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    const scrollPaddingTop = Number.parseFloat(window.getComputedStyle(scroller).scrollPaddingTop);
    if (Number.isFinite(scrollPaddingTop) && scrollPaddingTop > stickyTopInset) {
      stickyTopInset = scrollPaddingTop;
    }
  }
  const clampedInset = Math.min(stickyTopInset, Math.max(0, baseHeight - 1));
  const top = baseTop + clampedInset;
  return {
    top,
    bottom: baseBottom,
    height: Math.max(0, baseBottom - top),
    stickyTopInset: clampedInset,
  };
}

export function isRectVisibleWithinBounds(
  bounds: Pick<EffectiveScrollBounds, 'top' | 'bottom' | 'height'>,
  rowRect: Pick<DOMRect, 'top' | 'bottom' | 'height'>,
): boolean {
  if (rowRect.height > bounds.height) {
    return (
      (rowRect.top <= bounds.top + 0.5 && rowRect.bottom >= bounds.bottom - 0.5) ||
      Math.abs(rowRect.top - bounds.top) <= 1
    );
  }
  return rowRect.top >= bounds.top - 0.5 && rowRect.bottom <= bounds.bottom + 0.5;
}

function getMaxActualScroll(scroller: HTMLElement, viewHeight: number): number {
  const effectiveClientHeight = scroller.clientHeight > 0 ? scroller.clientHeight : viewHeight;
  return scroller.scrollHeight > effectiveClientHeight
    ? scroller.scrollHeight - effectiveClientHeight
    : 0;
}

function alignRowWithinScrollBounds(
  scroller: HTMLElement,
  row: HTMLElement,
  viewHeight: number,
): { prevScrollTop: number; appliedTop: number; visible: boolean } {
  const prevScrollTop = scroller.scrollTop;
  const bounds = getEffectiveScrollBounds(scroller);
  const rowRect = row.getBoundingClientRect();

  if (isRectVisibleWithinBounds(bounds, rowRect)) {
    return { prevScrollTop, appliedTop: prevScrollTop, visible: true };
  }

  const maxActualScroll =
    scroller.scrollHeight > 0 ? getMaxActualScroll(scroller, viewHeight) : Number.POSITIVE_INFINITY;
  const desiredDelta = rowRect.top - bounds.top - Math.max(0, (bounds.height - rowRect.height) / 2);
  const centeredTop = Math.max(
    0,
    Math.min(maxActualScroll, Math.round(prevScrollTop + desiredDelta)),
  );
  scroller.scrollTop = centeredTop;

  // Re-measure immediately after centering to correct any subpixel rounding, sticky header
  // overlap, or bottom-edge clipping without invoking outer-ancestor `scrollIntoView`.
  const postBounds = getEffectiveScrollBounds(scroller);
  const postRect = row.getBoundingClientRect();
  if (!isRectVisibleWithinBounds(postBounds, postRect)) {
    if (postRect.top < postBounds.top - 0.5) {
      const nudgeUp = Math.ceil(postBounds.top - postRect.top);
      scroller.scrollTop = Math.max(0, scroller.scrollTop - nudgeUp);
    } else if (postRect.bottom > postBounds.bottom + 0.5) {
      const nudgeDown = Math.ceil(postRect.bottom - postBounds.bottom);
      scroller.scrollTop = Math.min(maxActualScroll, scroller.scrollTop + nudgeDown);
    }
  }

  const finalBounds = getEffectiveScrollBounds(scroller);
  const finalRect = row.getBoundingClientRect();
  return {
    prevScrollTop,
    appliedTop: scroller.scrollTop,
    visible: isRectVisibleWithinBounds(finalBounds, finalRect),
  };
}

export function CommFrameListPane({
  controller: c,
  activeChannelTab,
  filteredFrames,
  activeFrame,
  search,
  onSearchChange,
  dirFilter,
  onDirFilterChange,
  idRadix,
  onIdRadixChange,
  framesCollapsed,
  onToggleFramesCollapsed,
  onChooseFrame,
  initialScrollTop = 0,
  getInitialScrollTop,
  onScrollTopChange,
  scrollTargetRequest = null,
  onScrollTargetConsumed,
  layoutReady = true,
  editBlocked,
  handleFieldKeyDown,
  equivDrafts,
}: {
  controller: Workbench;
  activeChannelTab: string;
  filteredFrames: readonly CommFrameView[];
  activeFrame: CommFrameView | null;
  search: string;
  onSearchChange: (value: string) => void;
  dirFilter: 'ALL' | 'TX' | 'RX';
  onDirFilterChange: (dir: 'ALL' | 'TX' | 'RX') => void;
  idRadix: IdentifierRadix;
  onIdRadixChange: (radix: IdentifierRadix) => void;
  framesCollapsed: boolean;
  onToggleFramesCollapsed: () => void;
  onChooseFrame: (frame: CommFrameView) => void;
  initialScrollTop?: number;
  getInitialScrollTop?: () => number;
  onScrollTopChange?: (scrollTop: number) => void;
  scrollTargetRequest?: { frameId: string; seq: number } | null;
  onScrollTargetConsumed?: (seq: number) => void;
  layoutReady?: boolean;
  editBlocked: boolean;
  handleFieldKeyDown: (fieldId: string) => (event: KeyboardEvent<HTMLElement>) => void;
  equivDrafts: ReturnType<typeof useEquivalentFieldDrafts>;
}) {
  const { t } = useLocale();
  const controllerRef = useRef(c);
  const onChooseFrameRef = useRef(onChooseFrame);
  const handleFieldKeyDownRef = useRef(handleFieldKeyDown);
  useLayoutEffect(() => {
    controllerRef.current = c;
    onChooseFrameRef.current = onChooseFrame;
    handleFieldKeyDownRef.current = handleFieldKeyDown;
  }, [c, onChooseFrame, handleFieldKeyDown]);
  const frameScrollerRef = useRef<HTMLDivElement>(null);
  const [frameViewport, setFrameViewport] = useState(() => ({
    top: initialScrollTop > 0 ? initialScrollTop : 0,
    height: 480,
  }));
  const didRestoreScrollRef = useRef(false);
  const prevChannelTabRef = useRef(activeChannelTab);
  const initialScrollTopRef = useRef(initialScrollTop);
  const getInitialScrollTopRef = useRef(getInitialScrollTop);
  const onScrollTopChangeRef = useRef(onScrollTopChange);
  const onScrollTargetConsumedRef = useRef(onScrollTargetConsumed);
  const lastHandledScrollSeqRef = useRef(0);
  const pendingScrollRequestRef = useRef<{
    frameId: string;
    seq: number;
    attempts: number;
  } | null>(null);

  useLayoutEffect(() => {
    initialScrollTopRef.current = initialScrollTop;
    getInitialScrollTopRef.current = getInitialScrollTop;
    onScrollTopChangeRef.current = onScrollTopChange;
    onScrollTargetConsumedRef.current = onScrollTargetConsumed;
  }, [initialScrollTop, getInitialScrollTop, onScrollTopChange, onScrollTargetConsumed]);

  useLayoutEffect(() => {
    const el = frameScrollerRef.current;
    if (!el) return;
    const channelChanged = prevChannelTabRef.current !== activeChannelTab;
    prevChannelTabRef.current = activeChannelTab;
    if (!didRestoreScrollRef.current || channelChanged) {
      didRestoreScrollRef.current = true;
      if (!scrollTargetRequest) {
        const rawRestoreTop = getInitialScrollTopRef.current
          ? getInitialScrollTopRef.current()
          : initialScrollTopRef.current;
        const restoreTop = Number.isFinite(rawRestoreTop) && rawRestoreTop > 0 ? rawRestoreTop : 0;
        if (restoreTop > 0 || channelChanged) {
          el.scrollTop = restoreTop;
        }
      }
    }
    const sync = () => {
      const nextTop = el.scrollTop;
      const nextHeight = el.clientHeight || 480;
      setFrameViewport((prev) =>
        prev.top === nextTop && prev.height === nextHeight
          ? prev
          : { top: nextTop, height: nextHeight },
      );
    };
    sync();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      startTransition(sync);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [activeChannelTab, framesCollapsed, scrollTargetRequest, layoutReady]);

  const framesVirtualized = filteredFrames.length > FRAME_VIRTUALIZE_THRESHOLD;
  const { start: frameStart, end: frameEnd } = computeVirtualWindow(
    filteredFrames.length,
    framesVirtualized,
    frameViewport.top,
    frameViewport.height,
  );
  const visibleFrames = useMemo(
    () => (framesVirtualized ? filteredFrames.slice(frameStart, frameEnd) : filteredFrames),
    [framesVirtualized, filteredFrames, frameStart, frameEnd],
  );
  const frameTopSpacer = framesVirtualized ? frameStart * FRAME_ROW_HEIGHT : 0;
  const frameBottomSpacer = framesVirtualized
    ? (filteredFrames.length - frameEnd) * FRAME_ROW_HEIGHT
    : 0;
  const isBusy = Boolean(c.busy);
  const activeFrameId = activeFrame?.id ?? null;
  const renderedRows = useMemo(() => {
    if (!visibleFrames.length) {
      return (
        <tr>
          <td className="empty-table-cell">{t('editor.comm.noFrames')}</td>
        </tr>
      );
    }
    return visibleFrames.map((frame) => {
      const hasOverlap = frame.analysis.overlaps.length > 0;
      const hasOverflow = frame.analysis.overflows.length > 0;
      const hasErr = hasOverlap || hasOverflow || frame.ecucErrors > 0;
      const isSel = activeFrameId === frame.id;
      const canEditId = Boolean(frame.canIdField?.writable && !editBlocked);
      const minHexDigits = frame.idType === '29-bit' ? 8 : 3;
      const altRadix: IdentifierRadix = idRadix === 'hex' ? 'dec' : 'hex';
      const altDisplay = formatIdentifier(frame.canIdRaw, altRadix, minHexDigits);
      const radixTitle =
        altDisplay && altDisplay !== '—' ? `${altRadix.toUpperCase()}: ${altDisplay}` : undefined;
      const dirTone = frame.direction === 'RX' ? 'rx' : 'tx';
      const dirIcon =
        frame.direction === 'RX' ? <ArrowDownLeft size={11} /> : <ArrowUpRight size={11} />;

      return (
        <tr
          key={frame.id}
          data-frame-row={frame.id}
          className={[
            'comm-master-row',
            isSel ? 'selected' : '',
            hasErr ? 'row-error' : frame.staged || frame.modified ? 'row-modified' : '',
          ]
            .filter(Boolean)
            .join(' ')}
          onClick={() => onChooseFrameRef.current(frame)}
        >
          <td className="comm-master-cell">
            <div className="comm-master-row-top">
              <span
                className="mono cell-strong cell-ellipsis"
                title={frame.comment ? `${frame.name} — ${frame.comment}` : frame.name}
              >
                {frame.name}
              </span>
              <div className="comm-master-row-right" onClick={(event) => event.stopPropagation()}>
                {canEditId && frame.canIdField ? (
                  <input
                    type="text"
                    className={`cell-input comm-master-id-input${frame.idType === '29-bit' ? ' is-ext' : ''}`}
                    aria-label={`${frame.name} CAN ID`}
                    data-field-id={frame.canIdField.fieldId}
                    title={radixTitle}
                    value={equivDrafts.displayIdentifierValue(
                      frame.canIdField,
                      c.changes,
                      idRadix,
                      minHexDigits,
                    )}
                    readOnly={isBusy}
                    onFocus={() => {
                      onChooseFrameRef.current(frame);
                      controllerRef.current.setActiveFieldId(frame.canIdField!.fieldId);
                    }}
                    onBlur={() => equivDrafts.clear(frame.canIdField!.fieldId)}
                    onKeyDown={(event) =>
                      handleFieldKeyDownRef.current(frame.canIdField!.fieldId)(event)
                    }
                    onChange={(event) =>
                      equivDrafts.stageIdentifier(
                        controllerRef.current,
                        frame.canIdField!,
                        event.target.value,
                        minHexDigits,
                      )
                    }
                  />
                ) : (
                  <span className="mono comm-master-id-static" title={radixTitle}>
                    {formatIdentifier(frame.canIdRaw, idRadix, minHexDigits)}
                  </span>
                )}
                <Badge
                  tone={dirTone}
                  icon={dirIcon}
                  className={`dir-badge ${dirTone}`}
                  data-direction={dirTone}
                >
                  {frame.direction}
                </Badge>
              </div>
            </div>
            <div className="comm-master-row-meta mono">
              <span className="comm-master-meta-main cell-ellipsis">
                <span>
                  {frame.isFd ? 'FD' : 'Classic'} · {frame.idType}
                </span>
                <span> · {frame.dlc} B</span>
                {frame.periodText && frame.periodText !== '—' ? (
                  <span> · {frame.periodText}</span>
                ) : null}
                <span> · {t('editor.comm.signalsCountTag', { count: frame.signals.length })}</span>
              </span>
              <span className="comm-master-meta-status">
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
                ) : frame.staged || frame.modified ? (
                  <span className="comm-edit-state">
                    {t(frame.staged ? 'editor.container.unapplied' : 'editor.container.modified')}
                  </span>
                ) : (
                  <CircleCheck
                    size={12}
                    className="comm-master-ok-icon"
                    aria-label={t('editor.comm.statusNormal')}
                  />
                )}
              </span>
            </div>
          </td>
        </tr>
      );
    });
  }, [visibleFrames, activeFrameId, idRadix, editBlocked, isBusy, c.changes, equivDrafts, t]);

  useLayoutEffect(() => {
    const el = frameScrollerRef.current;
    if (!scrollTargetRequest) {
      pendingScrollRequestRef.current = null;
      return;
    }
    if (!el || framesCollapsed || !layoutReady) return;
    if (scrollTargetRequest.seq !== lastHandledScrollSeqRef.current) {
      lastHandledScrollSeqRef.current = scrollTargetRequest.seq;
      pendingScrollRequestRef.current = {
        frameId: scrollTargetRequest.frameId,
        seq: scrollTargetRequest.seq,
        attempts: 0,
      };
    }
    const pending = pendingScrollRequestRef.current;
    if (!pending) return;

    const targetIndex = filteredFrames.findIndex((f) => f.id === pending.frameId);
    if (targetIndex < 0) return;

    const viewHeight = el.clientHeight || 480;
    const estimatedTop = targetIndex * FRAME_ROW_HEIGHT;
    const estimatedBottom = estimatedTop + FRAME_ROW_HEIGHT;
    const syncViewport = (nextTop: number) =>
      setFrameViewport((prev) =>
        prev.top === nextTop && prev.height === viewHeight
          ? prev
          : { top: nextTop, height: viewHeight },
      );
    const finishRequest = () => {
      const consumedSeq = pending.seq;
      pendingScrollRequestRef.current = null;
      if (framesVirtualized) {
        syncViewport(el.scrollTop);
      }
      onScrollTopChangeRef.current?.(el.scrollTop);
      onScrollTargetConsumedRef.current?.(consumedSeq);
    };

    const row = Array.from(el.querySelectorAll<HTMLTableRowElement>('tr[data-frame-row]')).find(
      (candidate) => candidate.dataset.frameRow === pending.frameId,
    );

    if (!row && framesVirtualized) {
      if (pending.attempts >= MAX_SCROLL_CALIBRATION_ATTEMPTS) {
        finishRequest();
        return;
      }
      const estimatedMaxScroll = Math.max(0, filteredFrames.length * FRAME_ROW_HEIGHT - viewHeight);
      const nextTop = Math.max(
        0,
        Math.min(
          estimatedMaxScroll,
          Math.round(estimatedTop - (viewHeight - FRAME_ROW_HEIGHT) / 2),
        ),
      );
      el.scrollTop = nextTop;
      onScrollTopChangeRef.current?.(el.scrollTop);
      if (frameViewport.top === nextTop && frameViewport.height === viewHeight) {
        finishRequest();
        return;
      }
      pending.attempts += 1;
      syncViewport(nextTop);
      return;
    }

    if (row) {
      const scrollerRect = el.getBoundingClientRect();
      const rowRect = row.getBoundingClientRect();
      if (scrollerRect.height > 0 && rowRect.height > 0) {
        const { prevScrollTop, appliedTop, visible } = alignRowWithinScrollBounds(
          el,
          row,
          viewHeight,
        );
        onScrollTopChangeRef.current?.(appliedTop);

        const converged =
          Math.abs(appliedTop - prevScrollTop) < 1 ||
          pending.attempts >= MAX_SCROLL_CALIBRATION_ATTEMPTS;

        if (framesVirtualized) {
          const nextWindow = computeVirtualWindow(
            filteredFrames.length,
            true,
            appliedTop,
            viewHeight,
          );
          const sliceChanged = nextWindow.start !== frameStart || nextWindow.end !== frameEnd;
          const viewportWillUpdate =
            frameViewport.top !== appliedTop || frameViewport.height !== viewHeight;
          if (!converged && sliceChanged && viewportWillUpdate) {
            pending.attempts += 1;
            syncViewport(appliedTop);
            return;
          }
          if (!converged && viewportWillUpdate && !visible) {
            pending.attempts += 1;
            syncViewport(appliedTop);
            return;
          }
        }

        finishRequest();
        return;
      }

      if (estimatedTop < el.scrollTop || estimatedBottom > el.scrollTop + viewHeight) {
        el.scrollTop = Math.max(0, Math.round(estimatedTop - (viewHeight - FRAME_ROW_HEIGHT) / 2));
      }
      row.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
      finishRequest();
    }
  }, [
    scrollTargetRequest,
    filteredFrames,
    framesCollapsed,
    layoutReady,
    framesVirtualized,
    frameStart,
    frameEnd,
    frameViewport.top,
    frameViewport.height,
  ]);

  if (framesCollapsed && activeFrame) {
    const dirTone = activeFrame.direction === 'RX' ? 'rx' : 'tx';
    const dirIcon =
      activeFrame.direction === 'RX' ? <ArrowDownLeft size={11} /> : <ArrowUpRight size={11} />;
    return (
      <Card className="collapsed-frame-strip" data-testid="collapsed-frame-strip">
        <div className="collapsed-frame-info">
          <span className="secondary">{t('editor.comm.currentFrame')}</span>
          <span className="mono cell-strong" title={activeFrame.name}>
            {activeFrame.name}
          </span>
          <Badge tone="neutral" className="mono">
            {formatIdentifier(
              activeFrame.canIdRaw,
              idRadix,
              activeFrame.idType === '29-bit' ? 8 : 3,
            )}{' '}
            · {activeFrame.isFd ? 'FD' : 'Classic'} {activeFrame.dlc} B
          </Badge>
          <Badge
            tone={dirTone}
            icon={dirIcon}
            className={`dir-badge ${dirTone}`}
            data-direction={dirTone}
          >
            {activeFrame.direction}
          </Badge>
        </div>
        <Button
          variant="ghost"
          size="sm"
          icon={<PanelLeftOpen size={iconSize.inline} />}
          className="comm-locate-btn"
          data-testid="toggle-frame-list"
          onClick={onToggleFramesCollapsed}
        >
          {t('editor.comm.expandAllFrames', { count: filteredFrames.length })}
        </Button>
      </Card>
    );
  }

  return (
    <aside className="comm-master-pane" data-testid="comm-master-pane">
      <FilterBar className="comm-master-toolbar">
        <div className="comm-master-search-row">
          <label className="comm-search-wrap comm-master-search">
            <Search size={iconSize.inline} aria-hidden="true" />
            <input
              type="text"
              className="comm-search-input"
              aria-label={t('editor.comm.searchPlaceholder')}
              value={search}
              onChange={(event) => onSearchChange(event.target.value)}
              placeholder={t('editor.comm.searchPlaceholder')}
            />
          </label>
          <Button
            variant="ghost"
            size="sm"
            icon={<PanelLeftClose size={iconSize.inline} />}
            className="comm-master-collapse-btn"
            onClick={onToggleFramesCollapsed}
            data-testid="toggle-frame-list"
            title={t('editor.comm.collapseFrames')}
            aria-label={t('editor.comm.collapseFrames')}
          />
        </div>

        <div className="comm-master-filter-row">
          <div className="seg-group" role="group" aria-label={t('editor.overview.direction')}>
            {(['ALL', 'TX', 'RX'] as const).map((dir) => (
              <Button
                key={dir}
                variant="ghost"
                size="sm"
                className={`seg-btn${dirFilter === dir ? ' active' : ''}`}
                aria-pressed={dirFilter === dir}
                onClick={() => onDirFilterChange(dir)}
              >
                {dir === 'ALL' ? t('editor.comm.allDirections') : dir}
              </Button>
            ))}
          </div>
          <div
            className="seg-group"
            role="group"
            aria-label={t('editor.comm.canIdFormat')}
            data-testid="can-id-radix-toggle"
          >
            {(['hex', 'dec'] as const).map((radix) => (
              <Button
                key={radix}
                variant="ghost"
                size="sm"
                className={`seg-btn mono${idRadix === radix ? ' active' : ''}`}
                aria-pressed={idRadix === radix}
                onClick={() => onIdRadixChange(radix)}
              >
                {radix.toUpperCase()}
              </Button>
            ))}
          </div>
          <span className="comm-master-count mono">
            {t('editor.comm.frameListCount', { count: filteredFrames.length })}
          </span>
        </div>
      </FilterBar>

      <div
        ref={frameScrollerRef}
        className="comm-frame-table-wrap"
        onScroll={(event) => {
          const nextTop = event.currentTarget.scrollTop;
          onScrollTopChange?.(nextTop);
          if (framesVirtualized) {
            setFrameViewport({
              top: nextTop,
              height: event.currentTarget.clientHeight || 480,
            });
          }
        }}
      >
        <table className="comm-master-table">
          <tbody>
            {frameTopSpacer > 0 ? (
              <tr aria-hidden="true" className="virtual-spacer-row">
                <td style={{ '--comm-spacer-height': `${frameTopSpacer}px` } as CSSProperties} />
              </tr>
            ) : null}
            {renderedRows}
            {frameBottomSpacer > 0 ? (
              <tr aria-hidden="true" className="virtual-spacer-row">
                <td style={{ '--comm-spacer-height': `${frameBottomSpacer}px` } as CSSProperties} />
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </aside>
  );
}
