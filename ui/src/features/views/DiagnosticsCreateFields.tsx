import { useLocale } from '../../i18n';
import { Badge, Button, Disclosure, SelectField } from '../../shared/ui';
import { formatDecIdentifier, formatHexIdentifier } from './bitLayout';
import type { DiagnosticsModel } from './model';
import {
  parseU16Id,
  type DemEventFormDraft,
  type DidFormDraft,
  type NvmBlockFormDraft,
  type RoutineActionDraft,
  type RoutineFormDraft,
  type SecurityFormDraft,
} from './DiagnosticsAuthoringHelpers';

function toggleSessionPath(current: readonly string[], path: string): string[] {
  return current.includes(path) ? current.filter((item) => item !== path) : [...current, path];
}

function idEquivalenceHint(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = parseU16Id(trimmed);
  if (parsed === null) return null;
  if (/^0x/i.test(trimmed)) return `DEC: ${formatDecIdentifier(parsed)}`;
  return `HEX: ${formatHexIdentifier(parsed, 4)}`;
}

export function DidCreateFields({
  draft,
  onChange,
  diag,
  bufferBytes,
  disabled,
}: {
  draft: DidFormDraft;
  onChange: (next: DidFormDraft) => void;
  diag: DiagnosticsModel;
  bufferBytes: number;
  disabled: boolean;
}) {
  const { t } = useLocale();
  const maxBytes = Math.max(1, bufferBytes - 3);
  const idHint = idEquivalenceHint(draft.id);
  const reusedData = diag.dspDataOptions.find((d) => d.path === draft.dataRef) ?? null;
  const securityOptions = [
    { value: '', label: t('editor.diag.crud.securityNone') },
    ...diag.securityRows.map((row) => ({
      value: row.path,
      label: `L${row.level} · ${row.name} (${row.seedSubFnHex}/${row.keySubFnHex})`,
    })),
  ];
  const dataRefOptions = [
    { value: '', label: t('editor.diag.crud.dataRefNew') },
    ...diag.dspDataOptions.map((opt) => ({
      value: opt.path,
      label: opt.byteSize !== null ? `${opt.name} (${opt.byteSize} B)` : opt.name,
    })),
  ];

  return (
    <div className="diag-form-stack">
      <div className="diag-form-grid">
        <label className="diag-field">
          <span className="diag-field-label">
            <span>{t('editor.diag.crud.didIdLabel')}</span>
            {idHint ? <span className="diag-field-hint mono">{idHint}</span> : null}
          </span>
          <input
            type="text"
            className="mono"
            data-testid="diag-create-did-id"
            value={draft.id}
            disabled={disabled}
            placeholder="0xF191"
            onChange={(e) => onChange({ ...draft, id: e.target.value })}
          />
        </label>

        <label className="diag-field">
          <span className="diag-field-label">{t('editor.diag.crud.nameLabel')}</span>
          <input
            type="text"
            className="mono"
            data-initial-focus
            data-testid="diag-create-did-name"
            value={draft.name}
            disabled={disabled}
            placeholder="DidEngineTemp"
            onChange={(e) => onChange({ ...draft, name: e.target.value })}
          />
        </label>

        <label className="diag-field">
          <span className="diag-field-label">
            <span>{t('editor.diag.crud.didLengthLabel')}</span>
            <span className="diag-field-hint mono">1–{maxBytes} B</span>
          </span>
          <input
            type="text"
            className="mono"
            data-testid="diag-create-did-length"
            value={
              reusedData?.byteSize !== null && reusedData
                ? String(reusedData.byteSize)
                : draft.length
            }
            disabled={disabled || Boolean(reusedData)}
            onChange={(e) => onChange({ ...draft, length: e.target.value })}
          />
        </label>

        <div className="diag-field">
          <span className="diag-field-label">{t('editor.diag.access')}</span>
          <div className="diag-seg-inline" role="group" aria-label={t('editor.diag.access')}>
            <Button
              variant="secondary"
              size="sm"
              className={`diag-toggle-chip${!draft.writable ? ' is-active' : ''}`}
              aria-pressed={!draft.writable}
              disabled={disabled}
              disabledReason={disabled ? t('editor.diag.crud.editUnavailable') : undefined}
              data-testid="diag-create-did-ro"
              onClick={() => onChange({ ...draft, writable: false })}
            >
              {t('editor.diag.accessReadOnly')}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              className={`diag-toggle-chip${draft.writable ? ' is-active' : ''}`}
              aria-pressed={draft.writable}
              disabled={disabled || Boolean(reusedData)}
              disabledReason={
                disabled || Boolean(reusedData) ? t('editor.diag.crud.dataRefLabel') : undefined
              }
              data-testid="diag-create-did-rw"
              onClick={() => onChange({ ...draft, writable: true })}
            >
              {t('editor.diag.accessReadWrite')}
            </Button>
          </div>
        </div>
      </div>

      <div className="diag-field">
        <span className="diag-field-label">{t('editor.diag.crud.didReadGateLabel')}</span>
        <p className="diag-inline-note">{t('editor.diag.crud.didReadGateAllSessions')}</p>
      </div>

      {draft.writable ? (
        <div className="diag-form-grid">
          <div className="diag-field">
            <span className="diag-field-label">{t('editor.diag.crud.didWriteSessionsLabel')}</span>
            <div
              className="diag-chip-group"
              role="group"
              aria-label={t('editor.diag.crud.didWriteSessionsLabel')}
            >
              {diag.sessions.map((sess) => {
                const active = draft.writeSessions.includes(sess.path);
                return (
                  <Button
                    key={sess.path}
                    variant="secondary"
                    size="sm"
                    className={`diag-toggle-chip${active ? ' is-active' : ''}`}
                    aria-pressed={active}
                    disabled={disabled}
                    disabledReason={disabled ? t('editor.diag.crud.editUnavailable') : undefined}
                    onClick={() =>
                      onChange({
                        ...draft,
                        writeSessions: toggleSessionPath(draft.writeSessions, sess.path),
                      })
                    }
                  >
                    {sess.shortLabel}
                  </Button>
                );
              })}
            </div>
          </div>

          <div className="diag-field">
            <span className="diag-field-label">{t('editor.diag.crud.writeSecurityLabel')}</span>
            <SelectField
              name="didWriteSecurity"
              ariaLabel={t('editor.diag.crud.writeSecurityLabel')}
              value={draft.writeSecurity}
              disabled={disabled}
              options={securityOptions}
              onValueChange={(next) => onChange({ ...draft, writeSecurity: next })}
            />
          </div>
        </div>
      ) : null}

      <Disclosure label={t('editor.diag.crud.advancedOptions')} className="diag-adv-disclosure">
        <div className="diag-form-grid">
          <div className="diag-field diag-field-full">
            <span className="diag-field-label">{t('editor.diag.crud.dataRefLabel')}</span>
            <SelectField
              name="didDataRef"
              ariaLabel={t('editor.diag.crud.dataRefLabel')}
              value={draft.dataRef}
              disabled={disabled}
              options={dataRefOptions}
              onValueChange={(next) => {
                const picked = diag.dspDataOptions.find((opt) => opt.path === next);
                onChange({
                  ...draft,
                  dataRef: next,
                  writable: next ? false : draft.writable,
                  length:
                    picked?.byteSize !== null && picked ? String(picked.byteSize) : draft.length,
                  readCallback: next ? '' : draft.readCallback,
                  writeCallback: next ? '' : draft.writeCallback,
                });
              }}
            />
          </div>

          <label className="diag-field">
            <span className="diag-field-label">{t('editor.diag.crud.readCallbackLabel')}</span>
            <input
              type="text"
              className="mono"
              value={draft.readCallback}
              disabled={disabled || Boolean(reusedData)}
              placeholder={t('editor.diag.crud.optionalAuto')}
              onChange={(e) => onChange({ ...draft, readCallback: e.target.value })}
            />
          </label>

          <label className="diag-field">
            <span className="diag-field-label">{t('editor.diag.crud.writeCallbackLabel')}</span>
            <input
              type="text"
              className="mono"
              value={draft.writeCallback}
              disabled={disabled || !draft.writable}
              placeholder={t('editor.diag.crud.optionalAuto')}
              onChange={(e) => onChange({ ...draft, writeCallback: e.target.value })}
            />
          </label>
        </div>
      </Disclosure>
    </div>
  );
}

function RoutineActionRow({
  title,
  action,
  onChange,
  maxBytes,
  disabled,
}: {
  title: string;
  action: RoutineActionDraft;
  onChange: (next: RoutineActionDraft) => void;
  maxBytes: number;
  disabled: boolean;
}) {
  const { t } = useLocale();
  return (
    <div className="diag-routine-action-row">
      <span className="diag-routine-action-title mono">{title}</span>
      <label className="diag-field">
        <span className="diag-field-label">{t('editor.diag.crud.routineInBytes')}</span>
        <input
          type="text"
          className="mono"
          value={action.inputBytes}
          disabled={disabled}
          placeholder={`0–${maxBytes}`}
          onChange={(e) => onChange({ ...action, inputBytes: e.target.value })}
        />
      </label>
      <label className="diag-field">
        <span className="diag-field-label">{t('editor.diag.crud.routineOutBytes')}</span>
        <input
          type="text"
          className="mono"
          value={action.outputBytes}
          disabled={disabled}
          placeholder={`0–${maxBytes}`}
          onChange={(e) => onChange({ ...action, outputBytes: e.target.value })}
        />
      </label>
      <label className="diag-field">
        <span className="diag-field-label">{t('editor.diag.crud.callbackLabel')}</span>
        <input
          type="text"
          className="mono"
          value={action.callback}
          disabled={disabled}
          placeholder={t('editor.diag.crud.optionalAuto')}
          onChange={(e) => onChange({ ...action, callback: e.target.value })}
        />
      </label>
    </div>
  );
}

export function RoutineCreateFields({
  draft,
  onChange,
  diag,
  bufferBytes,
  disabled,
}: {
  draft: RoutineFormDraft;
  onChange: (next: RoutineFormDraft) => void;
  diag: DiagnosticsModel;
  bufferBytes: number;
  disabled: boolean;
}) {
  const { t } = useLocale();
  const maxBytes = Math.max(0, bufferBytes - 4);
  const idHint = idEquivalenceHint(draft.id);
  const securityOptions = [
    { value: '', label: t('editor.diag.crud.securityNone') },
    ...diag.securityRows.map((row) => ({
      value: row.path,
      label: `L${row.level} · ${row.name} (${row.seedSubFnHex}/${row.keySubFnHex})`,
    })),
  ];

  return (
    <div className="diag-form-stack">
      <div className="diag-form-grid">
        <label className="diag-field">
          <span className="diag-field-label">
            <span>{t('editor.diag.routineColId')}</span>
            {idHint ? <span className="diag-field-hint mono">{idHint}</span> : null}
          </span>
          <input
            type="text"
            className="mono"
            data-testid="diag-create-routine-id"
            value={draft.id}
            disabled={disabled}
            placeholder="0x0201"
            onChange={(e) => onChange({ ...draft, id: e.target.value })}
          />
        </label>

        <label className="diag-field">
          <span className="diag-field-label">{t('editor.diag.routineColName')}</span>
          <input
            type="text"
            className="mono"
            data-initial-focus
            data-testid="diag-create-routine-name"
            value={draft.name}
            disabled={disabled}
            placeholder="RoutineCalibration"
            onChange={(e) => onChange({ ...draft, name: e.target.value })}
          />
        </label>
      </div>

      <div className="diag-field">
        <span className="diag-field-label">{t('editor.diag.routineColSubfn')}</span>
        <div className="diag-chip-group" role="group" aria-label={t('editor.diag.routineColSubfn')}>
          <Badge tone="info" className="diag-locked-chip mono">
            Start (0x01)
          </Badge>
          <Button
            variant="secondary"
            size="sm"
            className={`diag-toggle-chip${draft.includeStop ? ' is-active' : ''}`}
            aria-pressed={draft.includeStop}
            disabled={disabled}
            disabledReason={disabled ? t('editor.diag.crud.editUnavailable') : undefined}
            data-testid="diag-create-routine-stop"
            onClick={() => onChange({ ...draft, includeStop: !draft.includeStop })}
          >
            Stop (0x02)
          </Button>
          <Button
            variant="secondary"
            size="sm"
            className={`diag-toggle-chip${draft.includeResult ? ' is-active' : ''}`}
            aria-pressed={draft.includeResult}
            disabled={disabled}
            disabledReason={disabled ? t('editor.diag.crud.editUnavailable') : undefined}
            data-testid="diag-create-routine-result"
            onClick={() => onChange({ ...draft, includeResult: !draft.includeResult })}
          >
            Result (0x03)
          </Button>
        </div>
      </div>

      <div className="diag-form-grid">
        <div className="diag-field">
          <span className="diag-field-label">{t('editor.diag.crud.allowedSessionsLabel')}</span>
          <div
            className="diag-chip-group"
            role="group"
            aria-label={t('editor.diag.crud.allowedSessionsLabel')}
          >
            {diag.sessions.map((sess) => {
              const active = draft.sessions.includes(sess.path);
              return (
                <Button
                  key={sess.path}
                  variant="secondary"
                  size="sm"
                  className={`diag-toggle-chip${active ? ' is-active' : ''}`}
                  aria-pressed={active}
                  disabled={disabled}
                  disabledReason={disabled ? t('editor.diag.crud.editUnavailable') : undefined}
                  onClick={() =>
                    onChange({
                      ...draft,
                      sessions: toggleSessionPath(draft.sessions, sess.path),
                    })
                  }
                >
                  {sess.shortLabel}
                </Button>
              );
            })}
          </div>
        </div>

        <div className="diag-field">
          <span className="diag-field-label">{t('editor.diag.crud.securityGateLabel')}</span>
          <SelectField
            name="routineSecurity"
            ariaLabel={t('editor.diag.crud.securityGateLabel')}
            value={draft.security}
            disabled={disabled}
            options={securityOptions}
            onValueChange={(next) => onChange({ ...draft, security: next })}
          />
        </div>
      </div>

      <Disclosure
        label={t('editor.diag.crud.advancedOptions')}
        meta={<span className="mono">{t('editor.diag.crud.maxBytesMeta', { max: maxBytes })}</span>}
        className="diag-adv-disclosure"
      >
        <div className="diag-form-stack">
          <RoutineActionRow
            title="Start (0x01)"
            action={draft.start}
            onChange={(start) => onChange({ ...draft, start })}
            maxBytes={maxBytes}
            disabled={disabled}
          />
          {draft.includeStop ? (
            <RoutineActionRow
              title="Stop (0x02)"
              action={draft.stop}
              onChange={(stop) => onChange({ ...draft, stop })}
              maxBytes={maxBytes}
              disabled={disabled}
            />
          ) : null}
          {draft.includeResult ? (
            <RoutineActionRow
              title="Result (0x03)"
              action={draft.result}
              onChange={(result) => onChange({ ...draft, result })}
              maxBytes={maxBytes}
              disabled={disabled}
            />
          ) : null}
        </div>
      </Disclosure>
    </div>
  );
}

export function SecurityCreateFields({
  draft,
  onChange,
  bufferBytes,
  disabled,
}: {
  draft: SecurityFormDraft;
  onChange: (next: SecurityFormDraft) => void;
  bufferBytes: number;
  disabled: boolean;
}) {
  const { t } = useLocale();
  const maxBytes = Math.max(1, bufferBytes - 2);
  const parsedLevel = Number.parseInt(draft.level.trim(), 10);
  const subfnHint =
    Number.isInteger(parsedLevel) && parsedLevel >= 1 && parsedLevel <= 63
      ? `0x${(parsedLevel * 2 - 1).toString(16).toUpperCase().padStart(2, '0')} / 0x${(parsedLevel * 2).toString(16).toUpperCase().padStart(2, '0')}`
      : null;

  return (
    <div className="diag-form-stack">
      <div className="diag-form-grid">
        <label className="diag-field">
          <span className="diag-field-label">
            <span>{t('editor.diag.secColLevel')}</span>
            {subfnHint ? <span className="diag-field-hint mono">{subfnHint}</span> : null}
          </span>
          <input
            type="text"
            className="mono"
            data-testid="diag-create-sec-level"
            value={draft.level}
            disabled={disabled}
            placeholder="1–63"
            onChange={(e) => onChange({ ...draft, level: e.target.value })}
          />
        </label>

        <label className="diag-field">
          <span className="diag-field-label">{t('editor.diag.secColName')}</span>
          <input
            type="text"
            className="mono"
            data-initial-focus
            data-testid="diag-create-sec-name"
            value={draft.name}
            disabled={disabled}
            placeholder="Level2"
            onChange={(e) => onChange({ ...draft, name: e.target.value })}
          />
        </label>

        <label className="diag-field">
          <span className="diag-field-label">
            <span>{t('editor.diag.crud.seedBytesLabel')}</span>
            <span className="diag-field-hint mono">1–{maxBytes} B</span>
          </span>
          <input
            type="text"
            className="mono"
            data-testid="diag-create-sec-seed"
            value={draft.seedBytes}
            disabled={disabled}
            onChange={(e) => onChange({ ...draft, seedBytes: e.target.value })}
          />
        </label>

        <label className="diag-field">
          <span className="diag-field-label">
            <span>{t('editor.diag.crud.keyBytesLabel')}</span>
            <span className="diag-field-hint mono">1–{maxBytes} B</span>
          </span>
          <input
            type="text"
            className="mono"
            data-testid="diag-create-sec-key"
            value={draft.keyBytes}
            disabled={disabled}
            onChange={(e) => onChange({ ...draft, keyBytes: e.target.value })}
          />
        </label>

        <label className="diag-field">
          <span className="diag-field-label">{t('editor.diag.secColAttempts')}</span>
          <input
            type="text"
            className="mono"
            data-testid="diag-create-sec-attempts"
            value={draft.attempts}
            disabled={disabled}
            onChange={(e) => onChange({ ...draft, attempts: e.target.value })}
          />
        </label>

        <label className="diag-field">
          <span className="diag-field-label">{t('editor.diag.crud.cooldownLabel')}</span>
          <input
            type="text"
            className="mono"
            data-testid="diag-create-sec-cooldown"
            value={draft.cooldownSeconds}
            disabled={disabled}
            onChange={(e) => onChange({ ...draft, cooldownSeconds: e.target.value })}
          />
        </label>
      </div>

      <Disclosure label={t('editor.diag.crud.advancedOptions')} className="diag-adv-disclosure">
        <div className="diag-form-grid">
          <label className="diag-field">
            <span className="diag-field-label">{t('editor.diag.crud.getSeedCallbackLabel')}</span>
            <input
              type="text"
              className="mono"
              value={draft.getSeed}
              disabled={disabled}
              placeholder={t('editor.diag.crud.optionalAuto')}
              onChange={(e) => onChange({ ...draft, getSeed: e.target.value })}
            />
          </label>

          <label className="diag-field">
            <span className="diag-field-label">
              {t('editor.diag.crud.compareKeyCallbackLabel')}
            </span>
            <input
              type="text"
              className="mono"
              value={draft.compareKey}
              disabled={disabled}
              placeholder={t('editor.diag.crud.optionalAuto')}
              onChange={(e) => onChange({ ...draft, compareKey: e.target.value })}
            />
          </label>
        </div>
      </Disclosure>
    </div>
  );
}

export function DemCreateFields({
  draft,
  onChange,
  diag,
  suggestedEventId,
  disabled,
}: {
  draft: DemEventFormDraft;
  onChange: (next: DemEventFormDraft) => void;
  diag: DiagnosticsModel;
  suggestedEventId: number | null;
  disabled: boolean;
}) {
  const { t } = useLocale();
  const nextEventCount = diag.dem.events.length + 1;
  const expectedPrimaryBytes = nextEventCount * 2;
  const cycleOptions = [
    { value: '', label: t('editor.diag.crud.defaultCycle0') },
    ...diag.dem.cycles.map((cycle) => ({ value: cycle.path, label: cycle.label })),
  ];
  const enableGroupOptions = [
    { value: '', label: t('editor.diag.crud.enableGroupNone') },
    ...diag.dem.enableGroups.map((grp) => ({ value: grp.path, label: grp.label })),
  ];
  const matchingNvmBlocks = diag.nvm.blocks.filter((blk) => blk.length === expectedPrimaryBytes);
  const nvmBlockOptions = [
    { value: '', label: t('editor.diag.crud.demAutoNvmBlock', { bytes: expectedPrimaryBytes }) },
    ...matchingNvmBlocks.map((blk) => ({
      value: blk.path,
      label: `#${blk.blockId ?? '?'} · ${blk.name} (${blk.length ?? 0} B)`,
    })),
  ];

  return (
    <div className="diag-form-stack">
      <div className="diag-form-grid">
        <label className="diag-field">
          <span className="diag-field-label">
            <span>{t('editor.diag.demColName')}</span>
            {suggestedEventId !== null ? (
              <span className="diag-field-hint mono">Event #{suggestedEventId}</span>
            ) : null}
          </span>
          <input
            type="text"
            className="mono"
            data-initial-focus
            data-testid="diag-create-dem-name"
            value={draft.name}
            disabled={disabled}
            placeholder="EvSensorTimeout"
            onChange={(e) => onChange({ ...draft, name: e.target.value })}
          />
        </label>

        <label className="diag-field">
          <span className="diag-field-label">
            <span>{t('editor.diag.demColDtc')}</span>
            <span className="diag-field-hint mono">0x000100–0xFFFFFE</span>
          </span>
          <input
            type="text"
            className="mono"
            data-testid="diag-create-dem-dtc"
            value={draft.dtc}
            disabled={disabled}
            placeholder="0x010100"
            onChange={(e) => onChange({ ...draft, dtc: e.target.value })}
          />
        </label>

        <div className="diag-field">
          <span className="diag-field-label">{t('editor.diag.demColStorage')}</span>
          <SelectField
            name="demStorageStrategy"
            ariaLabel={t('editor.diag.demColStorage')}
            value={draft.immediate ? 'immediate' : 'shutdown'}
            disabled={disabled}
            options={[
              { value: 'shutdown', label: t('editor.diag.demStorageShutdown') },
              { value: 'immediate', label: t('editor.diag.demStorageImmediate') },
            ]}
            onValueChange={(next) => onChange({ ...draft, immediate: next === 'immediate' })}
          />
        </div>

        <label className="diag-field">
          <span className="diag-field-label">{t('editor.diag.demColConfirm')}</span>
          <input
            type="text"
            className="mono"
            data-testid="diag-create-dem-confirm"
            value={draft.confirmation}
            disabled={disabled}
            onChange={(e) => onChange({ ...draft, confirmation: e.target.value })}
          />
        </label>
      </div>

      <Disclosure label={t('editor.diag.crud.advancedOptions')} className="diag-adv-disclosure">
        <div className="diag-form-stack">
          <div className="diag-form-grid">
            <div className="diag-field">
              <span className="diag-field-label">{t('editor.diag.demColDebounce')}</span>
              <SelectField
                name="demDebounceMode"
                ariaLabel={t('editor.diag.demColDebounce')}
                value={draft.debounceMode}
                disabled={disabled}
                options={[
                  { value: 'counter', label: t('editor.diag.crud.debounceCounter') },
                  { value: 'monitor', label: t('editor.diag.demMonitorInternal') },
                ]}
                onValueChange={(next) =>
                  onChange({ ...draft, debounceMode: next === 'monitor' ? 'monitor' : 'counter' })
                }
              />
            </div>

            <div className="diag-field">
              <span className="diag-field-label">{t('editor.diag.demCycleLabel')}</span>
              <SelectField
                name="demOperationCycle"
                ariaLabel={t('editor.diag.demCycleLabel')}
                value={draft.cycle}
                disabled={disabled}
                options={cycleOptions}
                onValueChange={(next) => onChange({ ...draft, cycle: next })}
              />
            </div>
          </div>

          {draft.debounceMode === 'counter' ? (
            <div className="diag-form-grid diag-form-grid-4">
              <label className="diag-field">
                <span className="diag-field-label">{t('editor.diag.crud.debounceFailed')}</span>
                <input
                  type="text"
                  className="mono"
                  value={draft.failed}
                  disabled={disabled}
                  onChange={(e) => onChange({ ...draft, failed: e.target.value })}
                />
              </label>
              <label className="diag-field">
                <span className="diag-field-label">{t('editor.diag.crud.debouncePassed')}</span>
                <input
                  type="text"
                  className="mono"
                  value={draft.passed}
                  disabled={disabled}
                  onChange={(e) => onChange({ ...draft, passed: e.target.value })}
                />
              </label>
              <label className="diag-field">
                <span className="diag-field-label">{t('editor.diag.crud.debounceInc')}</span>
                <input
                  type="text"
                  className="mono"
                  value={draft.increment}
                  disabled={disabled}
                  onChange={(e) => onChange({ ...draft, increment: e.target.value })}
                />
              </label>
              <label className="diag-field">
                <span className="diag-field-label">{t('editor.diag.crud.debounceDec')}</span>
                <input
                  type="text"
                  className="mono"
                  value={draft.decrement}
                  disabled={disabled}
                  onChange={(e) => onChange({ ...draft, decrement: e.target.value })}
                />
              </label>
            </div>
          ) : null}

          <div className="diag-form-grid">
            {diag.dem.enableGroups.length > 0 ? (
              <div className="diag-field">
                <span className="diag-field-label">{t('editor.diag.demCondLabel')}</span>
                <SelectField
                  name="demEnableGroup"
                  ariaLabel={t('editor.diag.demCondLabel')}
                  value={draft.enableGroup}
                  disabled={disabled}
                  options={enableGroupOptions}
                  onValueChange={(next) => onChange({ ...draft, enableGroup: next })}
                />
              </div>
            ) : null}

            {!diag.dem.nvmBlockObjectId ? (
              <div className="diag-field diag-field-full">
                <span className="diag-field-label">{t('editor.diag.demNvmLinkLabel')}</span>
                <SelectField
                  name="demNvmBlock"
                  ariaLabel={t('editor.diag.demNvmLinkLabel')}
                  value={draft.nvmBlock}
                  disabled={disabled}
                  options={nvmBlockOptions}
                  onValueChange={(next) => onChange({ ...draft, nvmBlock: next })}
                />
              </div>
            ) : (
              <p className="diag-inline-note diag-field-full">
                {t('editor.diag.crud.demPrimaryResizeHint', {
                  block: diag.dem.nvmBlockName ?? `#${diag.dem.nvmBlockId ?? ''}`,
                  bytes: expectedPrimaryBytes,
                })}
              </p>
            )}
          </div>
        </div>
      </Disclosure>
    </div>
  );
}

export function NvmCreateFields({
  draft,
  onChange,
  datasetSelectionBits,
  disabled,
}: {
  draft: NvmBlockFormDraft;
  onChange: (next: NvmBlockFormDraft) => void;
  datasetSelectionBits: number;
  disabled: boolean;
}) {
  const { t } = useLocale();
  const parsedLen = Number.parseInt(draft.length.trim(), 10);
  const expectedDigits = Number.isInteger(parsedLen) && parsedLen > 0 ? parsedLen * 2 : 16;
  const redundantAllowed = datasetSelectionBits > 0;

  return (
    <div className="diag-form-stack">
      <div className="diag-form-grid">
        <label className="diag-field">
          <span className="diag-field-label">{t('editor.diag.crud.nvmNameLabel')}</span>
          <input
            type="text"
            className="mono"
            data-initial-focus
            data-testid="diag-create-nvm-name"
            value={draft.name}
            disabled={disabled}
            placeholder="AppConfigBlock"
            onChange={(e) => onChange({ ...draft, name: e.target.value })}
          />
        </label>

        <label className="diag-field">
          <span className="diag-field-label">
            <span>{t('editor.diag.nvmColBlockId')}</span>
            <span className="diag-field-hint mono">≥ 2</span>
          </span>
          <input
            type="text"
            className="mono"
            data-testid="diag-create-nvm-id"
            value={draft.blockId}
            disabled={disabled}
            onChange={(e) => onChange({ ...draft, blockId: e.target.value })}
          />
        </label>

        <label className="diag-field">
          <span className="diag-field-label">{t('editor.diag.crud.nvmLengthLabel')}</span>
          <input
            type="text"
            className="mono"
            data-testid="diag-create-nvm-length"
            value={draft.length}
            disabled={disabled}
            onChange={(e) => onChange({ ...draft, length: e.target.value })}
          />
        </label>

        <div className="diag-field">
          <span className="diag-field-label">{t('editor.diag.nvmColCrc')}</span>
          <SelectField
            name="nvmCrc"
            ariaLabel={t('editor.diag.nvmColCrc')}
            value={draft.crc}
            disabled={disabled}
            options={[
              { value: 'NVM_CRC8', label: 'NVM_CRC8 (1 B)' },
              { value: 'NVM_CRC16', label: 'NVM_CRC16 (2 B)' },
              { value: 'NVM_CRC32', label: 'NVM_CRC32 (4 B)' },
            ]}
            onValueChange={(next) => onChange({ ...draft, crc: next as NvmBlockFormDraft['crc'] })}
          />
        </div>

        <div className="diag-field diag-field-full">
          <span className="diag-field-label">{t('editor.diag.nvmColMgmt')}</span>
          <SelectField
            name="nvmManagement"
            ariaLabel={t('editor.diag.nvmColMgmt')}
            value={draft.redundant ? 'NVM_BLOCK_REDUNDANT' : 'NVM_BLOCK_NATIVE'}
            disabled={disabled}
            options={[
              { value: 'NVM_BLOCK_NATIVE', label: t('editor.diag.nvmMgmtNative') },
              {
                value: 'NVM_BLOCK_REDUNDANT',
                label: t('editor.diag.nvmMgmtRedundant'),
                disabled: !redundantAllowed,
              },
            ]}
            onValueChange={(next) =>
              onChange({ ...draft, redundant: next === 'NVM_BLOCK_REDUNDANT' })
            }
          />
          {!redundantAllowed ? (
            <p className="diag-inline-note">{t('editor.diag.nvmRedundantConflict')}</p>
          ) : null}
        </div>
      </div>

      <Disclosure label={t('editor.diag.crud.advancedOptions')} className="diag-adv-disclosure">
        <label className="diag-field">
          <span className="diag-field-label">
            <span>{t('editor.diag.nvmColRom')}</span>
            <span className="diag-field-hint mono">
              {t('editor.diag.crud.romDigitsHint', { digits: expectedDigits })}
            </span>
          </span>
          <input
            type="text"
            className="mono"
            data-testid="diag-create-nvm-rom"
            value={draft.romHex}
            disabled={disabled}
            placeholder={t('editor.diag.crud.romZeroDefault')}
            onChange={(e) => onChange({ ...draft, romHex: e.target.value.toUpperCase() })}
          />
        </label>
      </Disclosure>
    </div>
  );
}
