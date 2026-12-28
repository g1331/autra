import { Button } from '../../shared/ui/Button';
import { useLocale } from '../../i18n';
import type { TestbenchTraceEntry } from '../../ipc/types';
import { formatHexIdentifier } from './bitLayout';

export function traceIdentifier(trace: TestbenchTraceEntry) {
  if (trace.kind === 'lin' && trace.lin) return formatHexIdentifier(trace.lin.frameId, 2);
  return formatHexIdentifier(trace.canId, trace.extended ? 8 : 3);
}

export function traceDirection(trace: TestbenchTraceEntry) {
  switch (trace.direction.toUpperCase()) {
    case 'TX':
      return 'Tx';
    case 'RX':
      return 'Rx';
    default:
      return trace.direction;
  }
}

export function TraceInstrument({
  locked,
  onResume,
  traces,
  current,
  reference,
}: {
  traces: readonly TestbenchTraceEntry[];
  current?: TestbenchTraceEntry;
  locked: boolean;
  onResume: () => void;
  reference?: TestbenchTraceEntry;
}) {
  const { t } = useLocale();
  const delta = current && reference ? current.epochMs - reference.epochMs : null;
  let min = Infinity,
    max = -Infinity;
  for (const { epochMs } of traces) {
    min = Math.min(min, epochMs);
    max = Math.max(max, epochMs);
  }
  // Preserve coincident events and idle time, even if the visible list is newest first.
  const x = ({ epochMs }: TestbenchTraceEntry) =>
    min === max ? '50%' : `${(100 * (epochMs - min)) / (max - min)}%`;
  return (
    <div className="tb-instrument">
      <div className="tb-follow">
        <span role="status">
          {locked ? t('editor.testbench.locked') : t('editor.testbench.following')}
        </span>
        {!current && <span>{t('editor.testbench.lockedHidden')}</span>}
        {locked && (
          <Button size="sm" onClick={onResume}>
            {t('editor.testbench.resume')}
          </Button>
        )}
      </div>
      <div className="tb-readings">
        <div>
          {t('editor.testbench.currentFrame')} {current && <>· #{current.id}</>}
          <strong>{current ? traceIdentifier(current) : '—'}</strong>
        </div>
        <div>
          {t('editor.testbench.colEpoch')}
          <strong>{current ? `${current.epochMs} ms` : '—'}</strong>
        </div>
        <div>
          Δt {reference && <>· {t('editor.testbench.reference', { id: reference.id })}</>}
          <strong>{delta === null ? '—' : `${delta >= 0 ? '+' : ''}${delta} ms`}</strong>
        </div>
      </div>
      <svg width="100%" height="36" aria-hidden="true">
        {traces.map((tr) => (
          <line key={tr.id} data-event={traceDirection(tr)} x1={x(tr)} x2={x(tr)} y1="13" y2="23" />
        ))}
        {current && <line className="tb-current" x1={x(current)} x2={x(current)} y1="0" y2="36" />}
        {reference && (
          <line className="tb-reference" x1={x(reference)} x2={x(reference)} y1="0" y2="36" />
        )}
      </svg>
    </div>
  );
}
