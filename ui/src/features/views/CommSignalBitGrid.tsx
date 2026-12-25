import { Grid3x3 } from 'lucide-react';
import { useLocale } from '../../i18n';
import { iconSize } from '../../shared/ui/icons';
import { buildByteRows, findNextFreeStartBit } from './bitLayout';
import type { CommFrameView, CommSignalView } from './model';

export function CommSignalBitGrid({
  frame,
  selectedSignal,
  onSelectSignal,
  overlapIds,
  overflowIds,
  compactEmptyBytes,
  onToggleCompactEmpty,
  canMoveSelected,
  editBlocked,
  onMoveSignalToBit,
}: {
  frame: CommFrameView;
  selectedSignal: CommSignalView | null;
  onSelectSignal: (signalId: string) => void;
  overlapIds: ReadonlySet<string>;
  overflowIds: ReadonlySet<string>;
  compactEmptyBytes: boolean;
  onToggleCompactEmpty: () => void;
  canMoveSelected: boolean;
  editBlocked: boolean;
  onMoveSignalToBit: (signal: CommSignalView, absBit: number) => void;
}) {
  const { t } = useLocale();
  const analysis = frame.analysis;

  const canCompact = frame.dlc > 16 && analysis.emptyBytes.size >= 4;
  const compactActive = canCompact && compactEmptyBytes;
  const useTwoCols = frame.dlc > 16 && !compactActive;

  const renderChunk = (startByte: number, endByte: number, foldEmpty: boolean) => {
    const rows = buildByteRows(startByte, endByte, frame.dlc, analysis.emptyBytes, foldEmpty);
    return (
      <table className="bit-table">
        <thead>
          <tr>
            <th scope="col" className="byte-col">
              Byte
            </th>
            {([7, 6, 5, 4, 3, 2, 1, 0] as const).map((bit) => (
              <th scope="col" key={bit}>
                b{bit}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            if (row.kind === 'fold') {
              return (
                <tr
                  key={`fold-${row.startByte}-${row.endByte}`}
                  className="bit-empty-fold-row"
                  data-testid="bit-empty-fold-row"
                >
                  <td colSpan={9}>
                    <button
                      type="button"
                      className="bit-empty-fold-btn mono"
                      onClick={onToggleCompactEmpty}
                      title={t('editor.comm.expandAllBytes', { dlc: frame.dlc })}
                    >
                      {t(row.isTail ? 'editor.comm.emptyTailFold' : 'editor.comm.emptyRangeFold', {
                        start: row.startByte,
                        end: row.endByte,
                        span: row.span,
                        dlc: frame.dlc,
                      })}
                    </button>
                  </td>
                </tr>
              );
            }
            const b = row.byteIndex;
            return (
              <tr key={`byte-${b}`}>
                <td className="bit-byte-label">B{b}</td>
                {([7, 6, 5, 4, 3, 2, 1, 0] as const).map((bit) => {
                  const absBit = b * 8 + bit;
                  const owners = analysis.bitMap.get(absBit) ?? [];
                  if (owners.length === 0) {
                    return (
                      <td key={absBit} className="bit-td">
                        <button
                          type="button"
                          className="bit-cell empty"
                          data-bit-index={absBit}
                          disabled={!canMoveSelected}
                          title={
                            canMoveSelected && selectedSignal
                              ? t('editor.comm.emptyBitPlaceTitle', {
                                  byte: b,
                                  bit,
                                  absBit: selectedSignal.isByteArray ? b * 8 : absBit,
                                  signal: selectedSignal.name,
                                })
                              : `${t('editor.comm.emptyBitTitle', { byte: b, bit, absBit })} · ${t('editor.comm.bitCellReadonlyHint')}`
                          }
                          onClick={() => {
                            if (selectedSignal) onMoveSignalToBit(selectedSignal, absBit);
                          }}
                        >
                          {absBit}
                        </button>
                      </td>
                    );
                  }
                  if (owners.length > 1) {
                    const names = owners.map((o) => o.signal.name).join(' × ');
                    return (
                      <td key={absBit} className="bit-td">
                        <button
                          type="button"
                          className="bit-cell overlap"
                          data-bit-index={absBit}
                          data-bit-overlap="true"
                          title={t('editor.comm.overlapBitTitle', {
                            byte: b,
                            bit,
                            absBit,
                            names,
                          })}
                          onClick={() => onSelectSignal(owners[1].signal.id)}
                        >
                          ! {absBit}
                        </button>
                      </td>
                    );
                  }
                  const owner = owners[0];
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
                    <td key={absBit} className="bit-td">
                      <button
                        type="button"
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
                        data-bit-signal={owner.signal.id}
                        data-bit-group={sigView?.signalGroupName ?? undefined}
                        title={`${owner.signal.name} (${owner.signal.endian}, ${widthDesc}${groupSuffix}) · Byte ${b} Bit ${bit} (#${absBit})${owner.meta.isMsb ? ' [MSB]' : ''}${owner.meta.isLsb ? ' [LSB]' : ''}`}
                        onClick={() => onSelectSignal(owner.signal.id)}
                      >
                        <span>{absBit}</span>
                        {marker ? (
                          <span className="bit-marker">{marker}</span>
                        ) : (
                          <span className="bit-dir">{dirChar}</span>
                        )}
                      </button>
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    );
  };

  const primaryOverlap = analysis.overlaps[0] ?? null;
  const primaryOverlapTarget = primaryOverlap
    ? (frame.signals.find((s) => s.id === primaryOverlap.signals[1]?.id) ?? null)
    : null;
  const suggestedFreeBit =
    primaryOverlapTarget && primaryOverlapTarget.startBitField?.writable && !editBlocked
      ? findNextFreeStartBit(frame.dlc, frame.signals, primaryOverlapTarget.id)
      : null;

  return (
    <section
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
        <div className="bitgrid-controls">
          <span className="mono secondary">
            L = LSB · M = MSB · ← Intel · → Motorola · Opaque (·)
          </span>
          {canCompact ? (
            <button
              type="button"
              className="bitgrid-fold-toggle"
              data-testid="toggle-empty-bytes"
              onClick={onToggleCompactEmpty}
            >
              {compactActive
                ? t('editor.comm.expandAllBytes', { dlc: frame.dlc })
                : t('editor.comm.foldEmptyBytes')}
            </button>
          ) : null}
        </div>
      </div>

      {primaryOverlap ? (
        <div className="bitgrid-alert" role="alert" data-testid="bitgrid-overlap-alert">
          <span>
            <strong>{t('editor.comm.overlapAlertTitle')}</strong>{' '}
            <span className="mono">{primaryOverlap.signals.map((s) => s.name).join(' × ')}</span>{' '}
            {t('editor.comm.overlapAlertDetail', { count: primaryOverlap.bits.length })}
          </span>
          {suggestedFreeBit !== null && primaryOverlapTarget ? (
            <button
              type="button"
              className="danger-button"
              onClick={() => onMoveSignalToBit(primaryOverlapTarget, suggestedFreeBit)}
            >
              {t('editor.comm.quickMoveBit', { bit: suggestedFreeBit })}
            </button>
          ) : null}
        </div>
      ) : analysis.overflows.length > 0 ? (
        <div className="bitgrid-alert" role="alert" data-testid="bitgrid-overflow-alert">
          <span>
            <strong>{t('editor.comm.overflowAlertTitle')}</strong>{' '}
            <span className="mono">{analysis.overflows[0].signal.name}</span>{' '}
            {t('editor.comm.overflowAlertDetail', {
              outCount: analysis.overflows[0].outCount,
              dlc: frame.dlc,
            })}
          </span>
        </div>
      ) : null}

      {frame.signals.length > 0 ? (
        <div className="bitgrid-legend" data-allow-hscroll="true">
          {frame.signals.map((sig, idx) => {
            const paletteIdx = idx % 8;
            const isSel = selectedSignal?.id === sig.id;
            const isErr = overlapIds.has(sig.id) || overflowIds.has(sig.id);
            return (
              <button
                key={sig.id}
                type="button"
                className={`legend-item${isSel ? ' selected' : ''}${isErr ? ' has-err' : ''}`}
                onClick={() => onSelectSignal(sig.id)}
              >
                <span className={`sig-swatch sig-palette-${paletteIdx}`} aria-hidden="true" />
                <span className="mono">{sig.name}</span>
                {sig.signalGroupName ? (
                  <span
                    className="legend-group-tag mono"
                    title={t('editor.comm.signalGroupMemberHint', {
                      group: sig.signalGroupName,
                    })}
                  >
                    {sig.signalGroupName}
                  </span>
                ) : null}
                <span className="mono secondary">
                  {sig.startBit}+{sig.bitLength}b{' '}
                  {sig.endian === 'Opaque' ? 'OPAQUE' : sig.endian === 'Intel' ? 'LE' : 'BE'}
                </span>
              </button>
            );
          })}
        </div>
      ) : null}

      <div className="bitgrid-body">
        {useTwoCols ? (
          <div className="bitgrid-columns cols-2">
            {renderChunk(0, Math.ceil(frame.dlc / 2), false)}
            {renderChunk(Math.ceil(frame.dlc / 2), frame.dlc, false)}
          </div>
        ) : (
          <div className="bitgrid-columns">{renderChunk(0, frame.dlc, compactActive)}</div>
        )}
      </div>
    </section>
  );
}
