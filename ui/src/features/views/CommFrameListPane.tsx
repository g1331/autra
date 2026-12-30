import { useLayoutEffect, useRef, useState } from 'react';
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

const FRAME_ROW_HEIGHT = 35;
const FRAME_OVERSCAN = 8;
const FRAME_VIRTUALIZE_THRESHOLD = 40;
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

function isRectVisibleWithin(scrollerRect: DOMRect, rowRect: DOMRect): boolean {
  if (rowRect.height > scrollerRect.height) {
    return (
      (rowRect.top <= scrollerRect.top + 1 && rowRect.bottom >= scrollerRect.bottom - 1) ||
      Math.abs(rowRect.top - scrollerRect.top) <= 2
    );
  }
  return rowRect.top >= scrollerRect.top - 1 && rowRect.bottom <= scrollerRect.bottom + 1;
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
    const sync = () => setFrameViewport({ top: el.scrollTop, height: el.clientHeight || 480 });
    sync();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(sync);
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
  const visibleFrames = framesVirtualized
    ? filteredFrames.slice(frameStart, frameEnd)
    : filteredFrames;
  const frameTopSpacer = framesVirtualized ? frameStart * FRAME_ROW_HEIGHT : 0;
  const frameBottomSpacer = framesVirtualized
    ? (filteredFrames.length - frameEnd) * FRAME_ROW_HEIGHT
    : 0;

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
        if (isRectVisibleWithin(scrollerRect, rowRect)) {
          row.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
          finishRequest();
          return;
        }
        const prevScrollTop = el.scrollTop;
        const desiredDelta =
          rowRect.top - scrollerRect.top - Math.max(0, (scrollerRect.height - rowRect.height) / 2);
        const maxActualScroll =
          el.scrollHeight > viewHeight ? el.scrollHeight - viewHeight : Number.POSITIVE_INFINITY;
        const nextTop = Math.max(
          0,
          Math.min(maxActualScroll, Math.round(prevScrollTop + desiredDelta)),
        );
        el.scrollTop = nextTop;
        const appliedTop = el.scrollTop;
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
          const postRect = row.getBoundingClientRect();
          if (
            !converged &&
            viewportWillUpdate &&
            !isRectVisibleWithin(el.getBoundingClientRect(), postRect)
          ) {
            pending.attempts += 1;
            syncViewport(appliedTop);
            return;
          }
        } else if (!converged) {
          const postRect = row.getBoundingClientRect();
          if (!isRectVisibleWithin(el.getBoundingClientRect(), postRect)) {
            pending.attempts += 1;
            row.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
          }
        }

        row.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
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
            {visibleFrames.length ? (
              visibleFrames.map((frame) => {
                const hasOverlap = frame.analysis.overlaps.length > 0;
                const hasOverflow = frame.analysis.overflows.length > 0;
                const hasErr = hasOverlap || hasOverflow || frame.ecucErrors > 0;
                const isSel = activeFrame?.id === frame.id;
                const canEditId = Boolean(frame.canIdField?.writable && !editBlocked);
                const minHexDigits = frame.idType === '29-bit' ? 8 : 3;
                const altRadix: IdentifierRadix = idRadix === 'hex' ? 'dec' : 'hex';
                const altDisplay = formatIdentifier(frame.canIdRaw, altRadix, minHexDigits);
                const radixTitle =
                  altDisplay && altDisplay !== '—'
                    ? `${altRadix.toUpperCase()}: ${altDisplay}`
                    : undefined;
                const dirTone = frame.direction === 'RX' ? 'rx' : 'tx';
                const dirIcon =
                  frame.direction === 'RX' ? (
                    <ArrowDownLeft size={11} />
                  ) : (
                    <ArrowUpRight size={11} />
                  );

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
                    onClick={() => onChooseFrame(frame)}
                  >
                    <td className="comm-master-cell">
                      <div className="comm-master-row-top">
                        <span
                          className="mono cell-strong cell-ellipsis"
                          title={frame.comment ? `${frame.name} — ${frame.comment}` : frame.name}
                        >
                          {frame.name}
                        </span>
                        <div
                          className="comm-master-row-right"
                          onClick={(event) => event.stopPropagation()}
                        >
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
                              readOnly={Boolean(c.busy)}
                              onFocus={() => {
                                onChooseFrame(frame);
                                c.setActiveFieldId(frame.canIdField!.fieldId);
                              }}
                              onBlur={() => equivDrafts.clear(frame.canIdField!.fieldId)}
                              onKeyDown={handleFieldKeyDown(frame.canIdField.fieldId)}
                              onChange={(event) =>
                                equivDrafts.stageIdentifier(
                                  c,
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
                          <span>
                            {' '}
                            · {t('editor.comm.signalsCountTag', { count: frame.signals.length })}
                          </span>
                        </span>
                        <span className="comm-master-meta-status">
                          {hasOverlap ? (
                            <Badge tone="error">{t('editor.comm.statusOverlap')}</Badge>
                          ) : hasOverflow ? (
                            <Badge tone="error">{t('editor.comm.statusOverflow')}</Badge>
                          ) : frame.ecucErrors > 0 ? (
                            <Badge tone="error">
                              {t('editor.arch.errorsShort', { count: frame.ecucErrors })}
                            </Badge>
                          ) : frame.staged || frame.modified ? (
                            <span className="comm-edit-state">
                              {t(
                                frame.staged
                                  ? 'editor.container.unapplied'
                                  : 'editor.container.modified',
                              )}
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
              })
            ) : (
              <tr>
                <td className="empty-table-cell">{t('editor.comm.noFrames')}</td>
              </tr>
            )}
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
