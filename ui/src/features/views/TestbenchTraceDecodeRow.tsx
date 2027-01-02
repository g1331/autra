import { AlertTriangle, ArrowUpRight, Info, Layers, X } from 'lucide-react';
import { useLocale } from '../../i18n';
import type { DecodedSignalValue, TestbenchTraceEntry } from '../../ipc/types';
import { Button } from '../../shared/ui/Button';
import { Badge } from '../../shared/ui/Surfaces';
import { iconSize } from '../../shared/ui/icons';
import {
  classifyTraceObservation,
  formatHistoricalTraceSignal,
  orderTraceDecodedSignals,
  type SameBuildSignalMetadata,
} from './model/testbenchHandoff';

const MAX_INLINE_VISIBLE_SIGNALS = 6;

export function TestbenchTraceDecodeRow({
  trace,
  detailId,
  targetSignalId = null,
  sameBuildMetadataBySignalId,
  onJumpToSignalDefinition,
  jumpErrorMessage = null,
  onDismissJumpError,
}: {
  trace: TestbenchTraceEntry;
  detailId: string;
  targetSignalId?: string | null;
  sameBuildMetadataBySignalId: ReadonlyMap<string, SameBuildSignalMetadata>;
  onJumpToSignalDefinition: (trace: TestbenchTraceEntry, sig: DecodedSignalValue) => void;
  jumpErrorMessage?: string | null;
  onDismissJumpError?: () => void;
}) {
  const { t } = useLocale();
  const observation = classifyTraceObservation(trace);
  // Historical single-source rule: read ONLY this trace entry's own `trace.signals`.
  const orderedSignals = orderTraceDecodedSignals(trace.signals, targetSignalId);
  const rawUnitLabel = t('editor.testbench.signalRawUnit');
  const scrollable = orderedSignals.length > MAX_INLINE_VISIBLE_SIGNALS;

  const evidenceLabel =
    observation.kind === 'bus-rx'
      ? t('editor.testbench.traceDecode.evidenceBusRxNoAppRead')
      : observation.kind === 'bus-tx'
        ? t('editor.testbench.traceDecode.evidenceBusTx')
        : observation.kind === 'gateway'
          ? t('editor.testbench.traceDecode.evidenceGateway')
          : null;

  const signalsHeading = observation.isRejected
    ? t('editor.testbench.traceDecode.submittedPayloadHeading')
    : t('editor.testbench.traceDecode.decodedSignalsHeading');

  return (
    <tr
      className={`tb-trace-decode-row is-${observation.kind}`}
      data-testid={`tb-trace-decode-row-${trace.id}`}
      data-observation-kind={observation.kind}
      onClick={(event) => event.stopPropagation()}
    >
      <td colSpan={7} className="tb-trace-decode-cell">
        <div id={detailId} className={`tb-trace-decode-panel is-${observation.kind}`}>
          <div className="tb-trace-decode-head">
            <div className="tb-trace-decode-evidence">
              {observation.isRejected ? (
                <>
                  <AlertTriangle
                    size={iconSize.inline - 1}
                    className="tb-trace-decode-icon is-reject"
                    aria-hidden="true"
                  />
                  <Badge
                    tone="error"
                    emphasis="inline"
                    data-testid={`tb-trace-reject-badge-${trace.id}`}
                  >
                    {t('editor.testbench.traceDecode.rejectedBadge')}
                  </Badge>
                  <span
                    className="tb-trace-decode-reason"
                    data-testid={`tb-trace-reject-reason-${trace.id}`}
                  >
                    {observation.reasonText ??
                      t('editor.testbench.traceDecode.rejectedDefaultReason')}
                  </span>
                </>
              ) : (
                <>
                  <Info
                    size={iconSize.inline - 1}
                    className="tb-trace-decode-icon"
                    aria-hidden="true"
                  />
                  <span
                    className="tb-trace-decode-evidence-text"
                    data-testid={`tb-trace-evidence-${trace.id}`}
                  >
                    {evidenceLabel}
                  </span>
                </>
              )}
            </div>
            <div className="tb-trace-decode-meta mono">
              <span>{trace.channelName}</span>
              <span aria-hidden="true">·</span>
              <span>{trace.epochMs} ms</span>
              {trace.frameName ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="tb-trace-decode-frame-name" title={trace.frameName}>
                    {trace.frameName}
                  </span>
                </>
              ) : null}
            </div>
          </div>

          <div className="tb-trace-decode-subhead">
            <span
              className="tb-trace-decode-heading"
              data-testid={`tb-trace-decode-heading-${trace.id}`}
            >
              {signalsHeading}
            </span>
            <span className="tb-trace-decode-count mono">
              {t('editor.testbench.traceDecode.signalCount', { count: orderedSignals.length })}
            </span>
          </div>

          {jumpErrorMessage ? (
            <div
              className="tb-trace-decode-jump-error"
              role="status"
              data-testid={`tb-trace-jump-error-${trace.id}`}
            >
              <AlertTriangle size={iconSize.inline - 2} aria-hidden="true" />
              <span className="tb-trace-decode-jump-error-text">{jumpErrorMessage}</span>
              {onDismissJumpError ? (
                <Button
                  variant="ghost"
                  size="sm"
                  className="tb-trace-decode-dismiss-btn"
                  icon={<X size={iconSize.inline - 2} aria-hidden="true" />}
                  aria-label={t('action.close')}
                  onClick={(event) => {
                    event.stopPropagation();
                    onDismissJumpError();
                  }}
                />
              ) : null}
            </div>
          ) : null}

          <div
            className={`tb-trace-decode-list${scrollable ? ' is-scrollable' : ''}`}
            data-testid={`tb-trace-decode-list-${trace.id}`}
            data-scrollable={scrollable ? 'true' : undefined}
          >
            {orderedSignals.map((sig) => {
              const formatted = formatHistoricalTraceSignal(sig, {
                metadata: sameBuildMetadataBySignalId.get(sig.signalId) ?? null,
                rawUnitLabel,
                targetSignalId,
              });
              return (
                <div
                  key={`${sig.signalId}:${sig.signalName}`}
                  className={`tb-trace-decode-item${formatted.isTarget ? ' is-target' : ''}`}
                  data-testid={`tb-trace-decode-sig-${trace.id}-${sig.signalName}`}
                  data-signal-id={sig.signalId}
                  data-target={formatted.isTarget ? 'true' : undefined}
                >
                  <div className="tb-trace-decode-sig-name">
                    <span
                      className="mono tb-trace-decode-sig-label"
                      title={sig.signalId || sig.signalName}
                    >
                      {formatted.signalName}
                    </span>
                    {formatted.isTarget ? (
                      <Badge
                        tone="info"
                        emphasis="inline"
                        data-testid={`tb-trace-decode-target-${trace.id}-${sig.signalName}`}
                      >
                        {t('editor.testbench.traceDecode.targetTag')}
                      </Badge>
                    ) : null}
                    {formatted.signalGroup ? (
                      <span
                        className="tb-sig-group-tag mono"
                        title={t('editor.testbench.signalGroupMemberHint', {
                          group: formatted.signalGroup,
                        })}
                      >
                        <Layers size={10} aria-hidden="true" />
                        <span className="tb-sig-group-label">{formatted.signalGroup}</span>
                      </span>
                    ) : null}
                  </div>

                  <div className="tb-trace-decode-sig-val mono">
                    <div className="tb-trace-decode-val-primary">
                      {formatted.kind === 'boolean' ? (
                        <span
                          className={`tb-bool-pill ${
                            formatted.primaryValue.startsWith('TRUE') ? 'is-true' : 'is-false'
                          }`}
                        >
                          {formatted.primaryValue}
                        </span>
                      ) : (
                        <strong className="tb-trace-decode-primary-text">
                          {formatted.primaryValue}
                        </strong>
                      )}
                      {formatted.isRawOnly ? (
                        <span
                          className="tb-trace-decode-raw-only"
                          data-testid={`tb-trace-decode-raw-only-${trace.id}-${sig.signalName}`}
                        >
                          {t('editor.testbench.traceDecode.rawValueOnly')}
                        </span>
                      ) : null}
                    </div>
                    <span className="tb-trace-decode-sig-raw">{formatted.rawValueText}</span>
                  </div>

                  <div className="tb-trace-decode-sig-action">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="tb-jump-btn tb-trace-decode-jump-btn"
                      icon={<ArrowUpRight size={iconSize.inline - 2} aria-hidden="true" />}
                      data-testid={`tb-trace-sig-goto-${trace.id}-${sig.signalName}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        onJumpToSignalDefinition(trace, sig);
                      }}
                    >
                      {t('editor.testbench.traceDecode.goToDefinition')}
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </td>
    </tr>
  );
}
