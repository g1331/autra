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
  onScrollTopChange,
  scrollTargetRequest = null,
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
  onScrollTopChange?: (scrollTop: number) => void;
  scrollTargetRequest?: { frameId: string; seq: number } | null;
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
  const initialScrollTopRef = useRef(initialScrollTop);
  const onScrollTopChangeRef = useRef(onScrollTopChange);
  const lastHandledScrollSeqRef = useRef(0);
  const pendingScrollFrameIdRef = useRef<string | null>(null);

  useLayoutEffect(() => {
    onScrollTopChangeRef.current = onScrollTopChange;
  }, [onScrollTopChange]);

  useLayoutEffect(() => {
    const el = frameScrollerRef.current;
    if (!el) return;
    if (!didRestoreScrollRef.current) {
      didRestoreScrollRef.current = true;
      if (!scrollTargetRequest && initialScrollTopRef.current > 0) {
        el.scrollTop = initialScrollTopRef.current;
      }
    }
    const sync = () => setFrameViewport({ top: el.scrollTop, height: el.clientHeight || 480 });
    sync();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(sync);
    observer.observe(el);
    return () => observer.disconnect();
  }, [activeChannelTab, framesCollapsed, scrollTargetRequest]);

  const framesVirtualized = filteredFrames.length > FRAME_VIRTUALIZE_THRESHOLD;

  useLayoutEffect(() => {
    const el = frameScrollerRef.current;
    if (!el || framesCollapsed) return;
    if (scrollTargetRequest && scrollTargetRequest.seq !== lastHandledScrollSeqRef.current) {
      lastHandledScrollSeqRef.current = scrollTargetRequest.seq;
      pendingScrollFrameIdRef.current = scrollTargetRequest.frameId;
    }
    const targetFrameId = pendingScrollFrameIdRef.current;
    if (!targetFrameId) return;

    const targetIndex = filteredFrames.findIndex((f) => f.id === targetFrameId);
    if (targetIndex < 0) return;

    const viewHeight = el.clientHeight || 480;
    const estimatedTop = targetIndex * FRAME_ROW_HEIGHT;
    const estimatedBottom = estimatedTop + FRAME_ROW_HEIGHT;
    const syncViewport = (nextTop: number) =>
      setFrameViewport({ top: nextTop, height: viewHeight });

    const row = Array.from(el.querySelectorAll<HTMLTableRowElement>('tr[data-frame-row]')).find(
      (candidate) => candidate.dataset.frameRow === targetFrameId,
    );

    if (!row && framesVirtualized) {
      const maxScroll = Math.max(0, filteredFrames.length * FRAME_ROW_HEIGHT - viewHeight);
      const nextTop = Math.max(
        0,
        Math.min(maxScroll, Math.round(estimatedTop - (viewHeight - FRAME_ROW_HEIGHT) / 2)),
      );
      el.scrollTop = nextTop;
      syncViewport(nextTop);
      onScrollTopChangeRef.current?.(el.scrollTop);
      return;
    }

    if (row) {
      const scrollerRect = el.getBoundingClientRect();
      const rowRect = row.getBoundingClientRect();
      if (scrollerRect.height > 0 && rowRect.height > 0) {
        if (rowRect.top < scrollerRect.top) {
          el.scrollTop = Math.max(0, el.scrollTop - (scrollerRect.top - rowRect.top) - 4);
        } else if (rowRect.bottom > scrollerRect.bottom) {
          el.scrollTop += rowRect.bottom - scrollerRect.bottom + 4;
        }
      } else if (estimatedTop < el.scrollTop || estimatedBottom > el.scrollTop + viewHeight) {
        el.scrollTop = Math.max(0, Math.round(estimatedTop - (viewHeight - FRAME_ROW_HEIGHT) / 2));
      }
      row.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
      pendingScrollFrameIdRef.current = null;
      if (framesVirtualized) {
        syncViewport(el.scrollTop);
      }
      onScrollTopChangeRef.current?.(el.scrollTop);
    }
  }, [scrollTargetRequest, filteredFrames, framesCollapsed, framesVirtualized]);
  const frameMaxScroll = Math.max(
    0,
    filteredFrames.length * FRAME_ROW_HEIGHT - frameViewport.height,
  );
  const frameScrollTop = Math.min(frameViewport.top, frameMaxScroll);
  const frameStart = framesVirtualized
    ? Math.max(0, Math.floor(frameScrollTop / FRAME_ROW_HEIGHT) - FRAME_OVERSCAN)
    : 0;
  const frameEnd = framesVirtualized
    ? Math.min(
        filteredFrames.length,
        Math.ceil((frameScrollTop + frameViewport.height) / FRAME_ROW_HEIGHT) + FRAME_OVERSCAN,
      )
    : filteredFrames.length;
  const visibleFrames = framesVirtualized
    ? filteredFrames.slice(frameStart, frameEnd)
    : filteredFrames;
  const frameTopSpacer = framesVirtualized ? frameStart * FRAME_ROW_HEIGHT : 0;
  const frameBottomSpacer = framesVirtualized
    ? (filteredFrames.length - frameEnd) * FRAME_ROW_HEIGHT
    : 0;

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
