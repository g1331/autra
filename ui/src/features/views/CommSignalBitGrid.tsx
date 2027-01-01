import { memo, useMemo, useState } from 'react';
import { AlertTriangle, ChevronLeft, ChevronRight, Grid3x3 } from 'lucide-react';
import { useLocale } from '../../i18n';
import { Badge, Banner, Button, Section } from '../../shared/ui';
import { iconSize } from '../../shared/ui/icons';
import { findNextFreeStartBit, formatBitRanges, groupByteConflicts } from './bitLayout';
import { disambiguateSignalLabels, formatLegendSignalName } from './signalLabelDisambiguation';
import type { CommBitByteSelection } from '../../app/viewNavigationMemory';
import type { CommFrameView, CommSignalView } from './model';

export { disambiguateSignalLabels, formatLegendSignalName };

const BITS_DESC = [7, 6, 5, 4, 3, 2, 1, 0] as const;
const COLS_PER_ROW = 8;
const COL_OFFSETS = [0, 1, 2, 3, 4, 5, 6, 7] as const;
const LEGEND_MAX_NAME_CHARS = 28;

export const CommSignalBitGrid = memo(function CommSignalBitGrid({
  frame,
  selectedSignal,
  hasExplicitSignalSelection = false,
  onSelectSignal,
  selectedBitByte,
  onSelectedBitByteChange,
  overlapIds,
  overflowIds,
  canMoveSelected,
  visible = true,
  editBlocked,
  onMoveSignalToBit,
}: {
  frame: CommFrameView;
  selectedSignal: CommSignalView | null;
  hasExplicitSignalSelection?: boolean;
  onSelectSignal: (signalId: string) => void;
  selectedBitByte?: CommBitByteSelection | null;
  onSelectedBitByteChange?: (selection: CommBitByteSelection | null) => void;
  overlapIds: ReadonlySet<string>;
  overflowIds: ReadonlySet<string>;
  canMoveSelected: boolean;
  visible?: boolean;
  editBlocked: boolean;
  onMoveSignalToBit: (signal: CommSignalView, absBit: number) => void;
}) {
  const { t } = useLocale();
  const analysis = frame.analysis;
  const selectedSignalId = selectedSignal?.id ?? null;

  const [localManualSelection, setLocalManualSelection] = useState<CommBitByteSelection | null>(
    null,
  );
  const manualSelection = selectedBitByte !== undefined ? selectedBitByte : localManualSelection;

  const firstConflictByte = useMemo(() => {
    let minBit = Number.POSITIVE_INFINITY;
    for (const ov of analysis.overlaps) {
      for (const bit of ov.bits) {
        if (bit < minBit) minBit = bit;
      }
    }
    return Number.isFinite(minBit)
      ? Math.min(Math.max(0, frame.dlc - 1), Math.floor(minBit / 8))
      : null;
  }, [analysis.overlaps, frame.dlc]);

  const defaultByte = useMemo(() => {
    const maxByte = Math.max(0, frame.dlc - 1);
    if (hasExplicitSignalSelection && selectedSignal) {
      const selectedOverlap = analysis.overlaps.find((ov) =>
        ov.signals.some((sig) => sig.id === selectedSignal.id),
      );
      if (selectedOverlap && selectedOverlap.bits.length > 0) {
        return Math.min(maxByte, Math.floor(selectedOverlap.bits[0]! / 8));
      }
      return Math.min(maxByte, Math.max(0, Math.floor(selectedSignal.startBit / 8)));
    }
    if (firstConflictByte !== null) {
      return firstConflictByte;
    }
    if (selectedSignal) {
      return Math.min(maxByte, Math.max(0, Math.floor(selectedSignal.startBit / 8)));
    }
    return 0;
  }, [analysis.overlaps, firstConflictByte, frame.dlc, hasExplicitSignalSelection, selectedSignal]);

  const activeByte =
    manualSelection &&
    manualSelection.frameId === frame.id &&
    manualSelection.signalId === selectedSignalId &&
    manualSelection.explicitSignal === hasExplicitSignalSelection
      ? Math.min(Math.max(0, frame.dlc - 1), Math.max(0, manualSelection.byteIndex))
      : defaultByte;

  const selectByte = (byteIndex: number) => {
    const clamped = Math.min(Math.max(0, frame.dlc - 1), Math.max(0, byteIndex));
    const nextSelection: CommBitByteSelection = {
      frameId: frame.id,
      signalId: selectedSignalId,
      explicitSignal: hasExplicitSignalSelection,
      byteIndex: clamped,
    };
    if (onSelectedBitByteChange) {
      onSelectedBitByteChange(nextSelection);
    } else {
      setLocalManualSelection(nextSelection);
    }
  };

  const rowBases = useMemo(() => {
    const bases: number[] = [];
    for (let base = 0; base < frame.dlc; base += COLS_PER_ROW) {
      bases.push(base);
    }
    return bases;
  }, [frame.dlc]);

  const activeByteSummary = useMemo(() => {
    const conflictGroups = groupByteConflicts(analysis.bitMap, activeByte);
    const signalBits = new Map<string, { name: string; bits: number[] }>();
    for (const bit of BITS_DESC) {
      const absBit = activeByte * 8 + bit;
      const owners = analysis.bitMap.get(absBit) ?? [];
      if (owners.length === 1) {
        const owner = owners[0]!;
        let entry = signalBits.get(owner.signal.id);
        if (!entry) {
          entry = { name: owner.signal.name, bits: [] };
          signalBits.set(owner.signal.id, entry);
        }
        entry.bits.push(absBit);
      }
    }
    return {
      conflictGroups,
      signals: [...signalBits.values()],
    };
  }, [activeByte, analysis.bitMap]);

  const primaryOverlap = useMemo(() => {
    if (analysis.overlaps.length === 0) return null;
    if (hasExplicitSignalSelection && selectedSignal) {
      const selOv = analysis.overlaps.find((ov) =>
        ov.signals.some((sig) => sig.id === selectedSignal.id),
      );
      if (selOv) return selOv;
    }
    const activeByteOv = analysis.overlaps.find((ov) =>
      ov.bits.some((bit) => Math.floor(bit / 8) === activeByte),
    );
    return activeByteOv ?? analysis.overlaps[0] ?? null;
  }, [activeByte, analysis.overlaps, hasExplicitSignalSelection, selectedSignal]);

  const primaryOverlapTarget = useMemo(() => {
    if (!primaryOverlap) return null;
    const candidates = [...primaryOverlap.signals.slice(1), primaryOverlap.signals[0]].filter(
      Boolean,
    );
    for (const candidate of candidates) {
      const view = frame.signals.find((s) => s.id === candidate!.id);
      if (view?.startBitField?.writable) return view;
    }
    return frame.signals.find((s) => s.id === primaryOverlap.signals[1]?.id) ?? null;
  }, [frame.signals, primaryOverlap]);

  const suggestedFreeBit =
    primaryOverlapTarget && primaryOverlapTarget.startBitField?.writable && !editBlocked
      ? findNextFreeStartBit(frame.dlc, frame.signals, primaryOverlapTarget.id)
      : null;

  const legendLabels = useMemo(
    () =>
      disambiguateSignalLabels(
        frame.signals.map((sig) => sig.name),
        LEGEND_MAX_NAME_CHARS,
      ),
    [frame.signals],
  );

  return (
    <Section
      className="bitgrid-section"
      data-testid="signal-bit-grid"
      aria-label={t('editor.comm.bitGridTitle', { dlc: frame.dlc })}
    >
      <div className="bitgrid-header">
        <div className="bitgrid-title">
          <Grid3x3 size={iconSize.inline} className="bitgrid-title-icon" aria-hidden="true" />
          <span>{t('editor.comm.bitGridTitle', { dlc: frame.dlc })}</span>
          <span className="mono secondary bitgrid-meta">
            ({frame.dlc * 8} bits · b7 MSB → b0 LSB)
          </span>
        </div>
        {visible && canMoveSelected ? (
          <span
            className="comm-subhead-hint"
            data-copy-role="standing"
            data-copy-key="editor.comm.placeBitHint"
          >
            {t('editor.comm.placeBitHint')}
          </span>
        ) : null}
        <div className="bitgrid-controls">
          <span className="mono secondary bitgrid-key-hint">
            L=LSB · M=MSB · ← LE · → BE · {t('editor.comm.opaqueOrder')}
          </span>
        </div>
      </div>

      {primaryOverlap ? (
        <Banner tone="error" className="bitgrid-alert" data-testid="bitgrid-overlap-alert">
          <div className="bitgrid-alert-copy">
            <strong>{t('editor.comm.overlapAlertTitle')}</strong>{' '}
            <span className="mono bitgrid-alert-names">
              {primaryOverlap.signals.map((s) => s.name).join(' × ')}
            </span>{' '}
            <Badge
              tone="error"
              emphasis="inline"
              icon={<AlertTriangle size={12} />}
              className="mono bitgrid-conflict-range"
              data-testid="bitgrid-overlap-range"
            >
              {formatBitRanges(primaryOverlap.bits)}
            </Badge>{' '}
            <span>
              {t('editor.comm.overlapAlertDetail', { count: primaryOverlap.bits.length })}
            </span>
          </div>
          {suggestedFreeBit !== null && primaryOverlapTarget ? (
            <Button
              variant="secondary"
              size="sm"
              className="bitgrid-quick-move-btn"
              data-testid="bitgrid-quick-move-btn"
              data-target-signal={primaryOverlapTarget.id}
              data-target-bit={suggestedFreeBit}
              title={t('editor.comm.quickMoveBit', {
                signal: primaryOverlapTarget.name,
                bit: suggestedFreeBit,
              })}
              onClick={() => onMoveSignalToBit(primaryOverlapTarget, suggestedFreeBit)}
            >
              {t('editor.comm.quickMoveBit', {
                signal: primaryOverlapTarget.name,
                bit: suggestedFreeBit,
              })}
            </Button>
          ) : null}
        </Banner>
      ) : analysis.overflows.length > 0 ? (
        <Banner tone="error" className="bitgrid-alert" data-testid="bitgrid-overflow-alert">
          <div className="bitgrid-alert-copy">
            <strong>{t('editor.comm.overflowAlertTitle')}</strong>{' '}
            <span className="mono bitgrid-alert-names">{analysis.overflows[0]!.signal.name}</span>{' '}
            <span>
              {t('editor.comm.overflowAlertDetail', {
                outCount: analysis.overflows[0]!.outCount,
                dlc: frame.dlc,
              })}
            </span>
          </div>
        </Banner>
      ) : null}

      {frame.signals.length > 0 ? (
        <div className="bitgrid-legend" data-testid="bitgrid-legend">
          {frame.signals.map((sig, idx) => {
            const paletteIdx = idx % 8;
            const isSel = selectedSignal?.id === sig.id;
            const isErr = overlapIds.has(sig.id) || overflowIds.has(sig.id);
            return (
              <Button
                key={sig.id}
                variant="ghost"
                size="sm"
                aria-pressed={isSel}
                icon={
                  <span className="legend-leading">
                    <span className={`sig-swatch sig-palette-${paletteIdx}`} />
                    {isErr ? <AlertTriangle size={11} className="legend-err-icon" /> : null}
                  </span>
                }
                className={`legend-item${isSel ? ' selected' : ''}${isErr ? ' has-err' : ''}`}
                title={sig.name}
                onClick={() => onSelectSignal(sig.id)}
              >
                <span className="mono legend-sig-name" title={sig.name} data-signal-name={sig.name}>
                  {legendLabels[idx] ?? sig.name}
                </span>
                {sig.signalGroupName ? (
                  <Badge
                    tone="teal"
                    className="legend-group-tag mono"
                    title={t('editor.comm.signalGroupMemberHint', {
                      group: sig.signalGroupName,
                    })}
                  >
                    {sig.signalGroupName}
                  </Badge>
                ) : null}
                <span className="mono secondary">
                  {sig.startBit}+{sig.bitLength}b{' '}
                  {sig.endian === 'Opaque' ? 'OPAQUE' : sig.endian === 'Intel' ? 'LE' : 'BE'}
                </span>
              </Button>
            );
          })}
        </div>
      ) : null}

      <div
        className={frame.dlc === 8 ? 'bitgrid-body is-classic-grid' : 'bitgrid-body'}
        data-testid="bitgrid-body"
      >
        {/* 8-Column Byte Overview: separated row base + column offset, 8 short ticks per byte */}
        <div
          className="bit-overview"
          role="region"
          aria-label={t('editor.comm.rulerOverviewAria', { dlc: frame.dlc })}
          data-testid="bit-byte-overview"
        >
          <div className="bit-overview-grid">
            <span className="bit-overview-corner mono" aria-hidden="true">
              Byte
            </span>
            {COL_OFFSETS.map((col) => (
              <span key={`col-${col}`} className="bit-overview-col-head mono" aria-hidden="true">
                +{col}
              </span>
            ))}

            {rowBases.map((rowBase) => (
              <div key={`row-${rowBase}`} className="bit-overview-row-fragment">
                <span className="bit-overview-row-base mono" aria-hidden="true">
                  {String(rowBase).padStart(2, '0')}
                </span>
                {COL_OFFSETS.map((col) => {
                  const b = rowBase + col;
                  if (b >= frame.dlc) {
                    return (
                      <span
                        key={`pad-${rowBase}-${col}`}
                        className="bit-overview-pad"
                        aria-hidden="true"
                      />
                    );
                  }

                  let occupiedCount = 0;
                  let hasConflict = false;
                  let hasSelectedSignal = false;
                  let hasGroupPeer = false;

                  const ticks = BITS_DESC.map((bit) => {
                    const absBit = b * 8 + bit;
                    const owners = analysis.bitMap.get(absBit) ?? [];
                    if (owners.length > 1) {
                      occupiedCount += 1;
                      hasConflict = true;
                      return {
                        absBit,
                        bit,
                        kind: 'overlap' as const,
                        paletteIdx: null,
                        signalId: null,
                        groupName: null,
                        isSel: owners.some((o) => o.signal.id === selectedSignalId),
                        isGroupPeer: false,
                      };
                    }
                    if (owners.length === 1) {
                      occupiedCount += 1;
                      const owner = owners[0]!;
                      const sigView = frame.signals[owner.signalIndex];
                      const isSel = selectedSignalId === owner.signal.id;
                      const isPeer = Boolean(
                        !isSel &&
                        selectedSignal?.signalGroupId &&
                        sigView?.signalGroupId === selectedSignal.signalGroupId,
                      );
                      if (isSel) hasSelectedSignal = true;
                      if (isPeer) hasGroupPeer = true;
                      return {
                        absBit,
                        bit,
                        kind: 'signal' as const,
                        paletteIdx: owner.signalIndex % 8,
                        signalId: owner.signal.id,
                        groupName: sigView?.signalGroupName ?? null,
                        isSel,
                        isGroupPeer: isPeer,
                      };
                    }
                    return {
                      absBit,
                      bit,
                      kind: 'empty' as const,
                      paletteIdx: null,
                      signalId: null,
                      groupName: null,
                      isSel: false,
                      isGroupPeer: false,
                    };
                  });

                  const isActiveByte = b === activeByte;
                  const byteConflictGroups = hasConflict
                    ? groupByteConflicts(analysis.bitMap, b)
                    : [];
                  const byteLabel =
                    byteConflictGroups.length > 0
                      ? t('editor.comm.rulerByteConflict', {
                          byte: b,
                          ranges: byteConflictGroups
                            .map(
                              (group) =>
                                `${formatBitRanges(group.bits)} (${group.signals.map((s) => s.name).join(' × ')})`,
                            )
                            .join('; '),
                        })
                      : occupiedCount > 0
                        ? t('editor.comm.rulerByteSummary', { byte: b, count: occupiedCount })
                        : `Byte ${b} · ${t('editor.comm.rulerByteEmpty')}`;

                  return (
                    <Button
                      key={`byte-${b}`}
                      variant="ghost"
                      size="sm"
                      aria-pressed={isActiveByte}
                      aria-label={byteLabel}
                      title={byteLabel}
                      data-testid={`bit-overview-byte-${b}`}
                      data-byte-index={b}
                      data-byte-occupied={occupiedCount}
                      data-byte-conflict={hasConflict ? 'true' : undefined}
                      className={[
                        'bit-overview-cell',
                        occupiedCount === 0 ? 'is-empty' : 'is-occupied',
                        hasConflict ? 'is-conflict' : '',
                        hasSelectedSignal ? 'is-signal-byte' : '',
                        !hasSelectedSignal && hasGroupPeer ? 'is-group-peer-byte' : '',
                        isActiveByte ? 'is-active-byte' : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                      onClick={() => selectByte(b)}
                    >
                      <span className="bit-overview-cell-head mono">
                        <span className="bit-overview-byte-id">B{b}</span>
                        {hasConflict ? (
                          <span className="bit-overview-conflict-mark" aria-hidden="true">
                            !
                          </span>
                        ) : null}
                      </span>
                      <span className="bit-overview-ticks" aria-hidden="true">
                        {ticks.map((tick) => (
                          <span
                            key={tick.absBit}
                            data-tick-bit={tick.absBit}
                            data-tick-signal={tick.signalId ?? undefined}
                            data-tick-group={tick.groupName ?? undefined}
                            data-tick-overlap={tick.kind === 'overlap' ? 'true' : undefined}
                            className={[
                              'bit-tick',
                              tick.kind === 'empty'
                                ? 'is-empty'
                                : tick.kind === 'overlap'
                                  ? 'is-overlap'
                                  : `is-occupied sig-palette-${tick.paletteIdx}`,
                              tick.isSel ? 'is-selected' : '',
                              tick.isGroupPeer ? 'is-group-peer' : '',
                            ]
                              .filter(Boolean)
                              .join(' ')}
                          />
                        ))}
                      </span>
                    </Button>
                  );
                })}
              </div>
            ))}
          </div>
        </div>

        {/* Selected-Byte Local Precision Ruler (b7..b0 absolute bit numbers) */}
        <div
          className="bit-local-ruler"
          role="region"
          aria-label={t('editor.comm.rulerLocalAria', { byte: activeByte })}
          data-testid="bit-local-ruler"
          data-selected-byte={activeByte}
        >
          <div className="bit-ruler-head">
            <div className="bit-ruler-nav">
              <Button
                variant="ghost"
                size="sm"
                icon={<ChevronLeft size={iconSize.inline} />}
                className="bit-ruler-step-btn"
                disabled={activeByte <= 0}
                title={t('editor.comm.rulerPrevByte')}
                aria-label={t('editor.comm.rulerPrevByte')}
                data-testid="bit-ruler-prev-byte"
                onClick={() => selectByte(activeByte - 1)}
              />
              <span className="bit-ruler-byte-title mono" data-testid="bit-ruler-byte-label">
                B{activeByte} · bits {activeByte * 8 + 7}–{activeByte * 8}
              </span>
              <Button
                variant="ghost"
                size="sm"
                icon={<ChevronRight size={iconSize.inline} />}
                className="bit-ruler-step-btn"
                disabled={activeByte >= frame.dlc - 1}
                title={t('editor.comm.rulerNextByte')}
                aria-label={t('editor.comm.rulerNextByte')}
                data-testid="bit-ruler-next-byte"
                onClick={() => selectByte(activeByte + 1)}
              />
            </div>

            <div className="bit-ruler-readout">
              {activeByteSummary.conflictGroups.length > 0 ? (
                <div className="bit-ruler-conflict-list" data-testid="bit-ruler-conflict-readout">
                  {activeByteSummary.conflictGroups.map((group) => (
                    <Badge
                      key={group.key}
                      tone="error"
                      emphasis="inline"
                      icon={<AlertTriangle size={12} />}
                      className="mono bit-ruler-conflict-badge"
                      data-testid="bit-ruler-conflict-group"
                      data-conflict-group={group.key}
                    >
                      {t('editor.comm.conflictBadge')} · {formatBitRanges(group.bits)} ·{' '}
                      {group.signals.map((s) => s.name).join(' × ')}
                    </Badge>
                  ))}
                </div>
              ) : activeByteSummary.signals.length > 0 ? (
                <span className="bit-ruler-signal-readout mono secondary">
                  {activeByteSummary.signals
                    .map((entry) => `${entry.name} [${formatBitRanges(entry.bits)}]`)
                    .join(' · ')}
                </span>
              ) : (
                <span className="secondary">{t('editor.comm.rulerByteEmpty')}</span>
              )}
            </div>
          </div>

          <div className="bit-ruler-grid" data-testid="bit-ruler-cells">
            {BITS_DESC.map((bit) => {
              const absBit = activeByte * 8 + bit;
              const owners = analysis.bitMap.get(absBit) ?? [];

              if (owners.length === 0) {
                return (
                  <div key={absBit} className="bit-ruler-col">
                    <span className="bit-ruler-col-label mono" aria-hidden="true">
                      b{bit}
                    </span>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="bit-cell empty"
                      data-bit-index={absBit}
                      data-ruler-bit={bit}
                      disabled={!canMoveSelected}
                      title={
                        canMoveSelected && selectedSignal
                          ? t('editor.comm.emptyBitPlaceTitle', {
                              byte: activeByte,
                              bit,
                              absBit: selectedSignal.isByteArray ? activeByte * 8 : absBit,
                              signal: selectedSignal.name,
                            })
                          : `${t('editor.comm.emptyBitTitle', { byte: activeByte, bit, absBit })} · ${t('editor.comm.bitCellReadonlyHint')}`
                      }
                      onClick={() => {
                        if (selectedSignal) onMoveSignalToBit(selectedSignal, absBit);
                      }}
                    >
                      <span className="mono">{absBit}</span>
                    </Button>
                  </div>
                );
              }

              if (owners.length > 1) {
                const orderedOwners = [...owners].sort((a, b) => a.signalIndex - b.signalIndex);
                const names = orderedOwners.map((o) => o.signal.name).join(' × ');
                return (
                  <div key={absBit} className="bit-ruler-col">
                    <span className="bit-ruler-col-label mono" aria-hidden="true">
                      b{bit}
                    </span>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="bit-cell overlap"
                      data-bit-index={absBit}
                      data-ruler-bit={bit}
                      data-bit-overlap="true"
                      aria-label={t('editor.comm.overlapBitTitle', {
                        byte: activeByte,
                        bit,
                        absBit,
                        names,
                      })}
                      title={t('editor.comm.overlapBitTitle', {
                        byte: activeByte,
                        bit,
                        absBit,
                        names,
                      })}
                      onClick={() => onSelectSignal(orderedOwners[1]!.signal.id)}
                    >
                      <span className="mono">! {absBit}</span>
                    </Button>
                  </div>
                );
              }

              const owner = owners[0]!;
              const sigView = frame.signals[owner.signalIndex];
              const paletteIdx = owner.signalIndex % 8;
              const isSel = selectedSignal?.id === owner.signal.id;
              const isGroupPeer = Boolean(
                !isSel &&
                selectedSignal?.signalGroupId &&
                sigView?.signalGroupId === selectedSignal.signalGroupId,
              );
              const marker = owner.meta.isMsb ? 'M' : owner.meta.isLsb ? 'L' : '';
              const dirChar =
                owner.signal.endian === 'Opaque'
                  ? '·'
                  : owner.signal.endian === 'Intel'
                    ? '←'
                    : '→';
              const widthDesc =
                sigView?.isByteArray && sigView.byteLength
                  ? `${sigView.byteLength} B / ${owner.signal.bitLength} bit`
                  : `${owner.signal.bitLength} bit`;
              const groupSuffix = sigView?.signalGroupName
                ? ` · Group: ${sigView.signalGroupName}`
                : '';

              return (
                <div key={absBit} className="bit-ruler-col">
                  <span className="bit-ruler-col-label mono" aria-hidden="true">
                    b{bit}
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    className={[
                      'bit-cell',
                      `sig-palette-${paletteIdx}`,
                      isSel ? 'sig-selected' : '',
                      isGroupPeer ? 'sig-group-peer' : '',
                      sigView?.signalGroupId ? 'sig-grouped' : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    data-bit-index={absBit}
                    data-ruler-bit={bit}
                    data-bit-signal={owner.signal.id}
                    data-bit-group={sigView?.signalGroupName ?? undefined}
                    title={`${owner.signal.name} (${owner.signal.endian}, ${widthDesc}${groupSuffix}) · Byte ${activeByte} Bit ${bit} (#${absBit})${owner.meta.isMsb ? ' [MSB]' : ''}${owner.meta.isLsb ? ' [LSB]' : ''}`}
                    onClick={() => onSelectSignal(owner.signal.id)}
                  >
                    <span className="mono">{absBit}</span>
                    {marker ? (
                      <span className="bit-marker mono">{marker}</span>
                    ) : (
                      <span className="bit-dir mono">{dirChar}</span>
                    )}
                  </Button>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </Section>
  );
});
