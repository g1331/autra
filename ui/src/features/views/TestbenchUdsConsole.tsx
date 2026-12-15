import { useMemo, useState } from 'react';
import { Check, Copy, RotateCcw, Send, StepForward } from 'lucide-react';
import { useLocale } from '../../i18n';
import type {
  TestbenchDiagnosticInfo,
  TestbenchSessionSnapshot,
  UdsResponseView,
} from '../../ipc/types';
import { SelectField } from '../../shared/ui/SelectField';
import { iconSize } from '../../shared/ui/icons';
import { formatHexIdentifier } from './bitLayout';
import { parseHexPayload } from './TestbenchView';
import {
  buildUds1904RequestHex,
  decodePrintableAsciiFromHex,
  isAllZeroHex,
} from './TestbenchDtcDecoder';

export type UdsConsoleTab = 'session' | 'did' | 'routine' | 'dtc' | 'raw';

const QUICK_RAW_PRESETS = ['22 F1 86', '27 01', '19 02 FF', '14 FF FF FF', '85 02'];

function formatCanIdLabel(canId: number, extended: boolean): string {
  return formatHexIdentifier(canId, extended ? 8 : 3);
}

function sessionShortLabel(sessionId: number): string {
  if (sessionId === 0x01) return 'Default (0x01)';
  if (sessionId === 0x03) return 'Extended (0x03)';
  return `0x${sessionId.toString(16).toUpperCase().padStart(2, '0')}`;
}

function formatDidOptionLabel(did: TestbenchDiagnosticInfo['dids'][number]): string {
  const lenPart = did.byteLength != null ? `${did.byteLength} B` : '? B';
  const accessPart = did.builtIn
    ? 'Built-in RO'
    : did.writable
      ? `R/W${did.writeSecurityLevels.length ? ` (Ext + L${did.writeSecurityLevels.join('/L')})` : ' (Ext)'}`
      : 'RO (22)';
  return `${did.hex} · ${did.name} · ${lenPart} · ${accessPart}`;
}

export function TestbenchUdsConsole({
  diag,
  snapshot,
  udsHistory,
  canInteract,
  activeTab,
  onTabChange,
  onSendUds,
  onStepMs,
}: {
  diag: TestbenchDiagnosticInfo | null;
  snapshot: TestbenchSessionSnapshot | null;
  udsHistory: UdsResponseView[];
  canInteract: boolean;
  activeTab: UdsConsoleTab;
  onTabChange: (tab: UdsConsoleTab) => void;
  onSendUds: (hex: string, label?: string) => void;
  onStepMs: (ms: number) => void;
}) {
  const { t } = useLocale();
  const [sprmib, setSprmib] = useState(false);
  const [selectedSecLevel, setSelectedSecLevel] = useState<string>('');
  const [keyHexInput, setKeyHexInput] = useState<string>('');
  const [lastSentKeyHex, setLastSentKeyHex] = useState<string>('');
  const [seedCopied, setSeedCopied] = useState(false);

  const [selectedDidHex, setSelectedDidHex] = useState<string>('');
  const [didWriteHex, setDidWriteHex] = useState<string>('');

  const [selectedRoutineHex, setSelectedRoutineHex] = useState<string>('');
  const [routineSubFn, setRoutineSubFn] = useState<'01' | '02' | '03'>('01');
  const [routineOptionHex, setRoutineOptionHex] = useState<string>('');

  const [dtcSubFn, setDtcSubFn] = useState<'02' | '01' | '04'>('02');
  const [dtcMaskHex, setDtcMaskHex] = useState<string>('FF');
  const [dtcGroupHex, setDtcGroupHex] = useState<string>('FF FF FF');
  const [selectedSnapshotDtc, setSelectedSnapshotDtc] = useState<string>('');
  const [selectedSnapshotRecord, setSelectedSnapshotRecord] = useState<string>('');

  const [rawUdsText, setRawUdsText] = useState<string>('');
  const [recentRawUds, setRecentRawUds] = useState<string[]>([]);

  const bufferBytes = diag?.bufferBytes ?? 64;
  const activeSession = snapshot?.activeSession ?? 0x01;
  const activeSecurityLevel = snapshot?.activeSecurityLevel ?? 0;
  const securityAttemptCount = snapshot?.securityAttemptCount ?? 0;
  const securityDelayRemainingMs = snapshot?.securityDelayRemainingMs ?? 0;
  const dtcSettingEnabled = snapshot?.dtcSettingEnabled ?? true;

  // Derived active selections
  const securityLevels = useMemo(() => diag?.securityLevels ?? [], [diag]);
  const activeSec = useMemo(() => {
    if (!securityLevels.length) return null;
    return (
      securityLevels.find((lvl) => String(lvl.level) === selectedSecLevel) ?? securityLevels[0]!
    );
  }, [securityLevels, selectedSecLevel]);

  const dids = useMemo(() => diag?.dids ?? [], [diag]);
  const activeDid = useMemo(() => {
    if (!dids.length) return null;
    return dids.find((d) => d.hex === selectedDidHex) ?? dids[0]!;
  }, [dids, selectedDidHex]);

  const routines = useMemo(() => diag?.routines ?? [], [diag]);
  const activeRoutine = useMemo(() => {
    if (!routines.length) return null;
    return routines.find((r) => r.hex === selectedRoutineHex) ?? routines[0]!;
  }, [routines, selectedRoutineHex]);

  // Per-level security state (avoid bleeding L1 attempts/cooldown/seed into L2)
  const activeSecState = useMemo(() => {
    if (!activeSec) return null;
    return snapshot?.securityLevelStates?.find((item) => item.level === activeSec.level) ?? null;
  }, [snapshot, activeSec]);
  const levelAttemptCount = activeSecState
    ? activeSecState.failedAttempts
    : securityLevels.length <= 1
      ? securityAttemptCount
      : 0;
  const levelCooldownMs = activeSecState
    ? activeSecState.cooldownRemainingMs
    : securityLevels.length <= 1
      ? securityDelayRemainingMs
      : 0;

  // Latest Seed / Read DID / Routine Status from UDS history (boot- & level-scoped)
  const latestSeedHex = useMemo(() => {
    if (!activeSec) return null;
    if (activeSecState?.latestSeedHex) return activeSecState.latestSeedHex;
    const fromHistory = udsHistory.find(
      (item) =>
        item.status === 'positive' &&
        item.responseSid === 0x67 &&
        item.securitySeedHex != null &&
        (item.securitySeedLevel === activeSec.level ||
          (item.securitySeedLevel == null && securityLevels.length <= 1)),
    );
    return fromHistory?.securitySeedHex ?? null;
  }, [activeSec, activeSecState, udsHistory, securityLevels.length]);
  const seedIsAllZero = isAllZeroHex(latestSeedHex);

  const latestDidRead = useMemo(() => {
    if (!activeDid) return null;
    return (
      udsHistory.find((item) => {
        if (
          item.status !== 'positive' ||
          item.responseSid !== 0x62 ||
          item.did !== activeDid.did ||
          item.didDataHex == null
        ) {
          return false;
        }
        // Only treat confirmed single-DID 0x22 responses (`22 HH LL` = 3 bytes) as autofill sources.
        const reqParsed = parseHexPayload(item.requestHex);
        return reqParsed.ok && reqParsed.bytes.length === 3;
      }) ?? null
    );
  }, [udsHistory, activeDid]);
  const canFillLastDidRead = useMemo(() => {
    if (!latestDidRead?.didDataHex || activeDid?.byteLength == null) return false;
    const parsed = parseHexPayload(latestDidRead.didDataHex);
    return parsed.ok && parsed.bytes.length === activeDid.byteLength;
  }, [latestDidRead, activeDid]);

  const latestRoutineResult = useMemo(() => {
    if (!activeRoutine) return null;
    return (
      udsHistory.find(
        (item) =>
          item.status === 'positive' &&
          item.responseSid === 0x71 &&
          item.routineIdHex === activeRoutine.hex,
      ) ?? null
    );
  }, [udsHistory, activeRoutine]);

  // 0x27 Key parsing
  const parsedKey = useMemo(() => parseHexPayload(keyHexInput), [keyHexInput]);
  const keyMaxPayload = Math.max(0, bufferBytes - 2);
  const canSendKey =
    canInteract &&
    Boolean(activeSec) &&
    parsedKey.ok &&
    parsedKey.bytes.length > 0 &&
    parsedKey.bytes.length <= keyMaxPayload;

  // 0x2E Write DID parsing
  const parsedDidWrite = useMemo(() => parseHexPayload(didWriteHex), [didWriteHex]);
  const writeMaxBytes = Math.max(0, bufferBytes - 3);
  const didWriteExceedsBuffer = parsedDidWrite.ok && parsedDidWrite.bytes.length > writeMaxBytes;
  const didWriteLengthMismatch =
    parsedDidWrite.ok &&
    parsedDidWrite.bytes.length > 0 &&
    activeDid?.byteLength != null &&
    parsedDidWrite.bytes.length !== activeDid.byteLength;
  const canSendWriteDid =
    canInteract &&
    Boolean(activeDid?.writable) &&
    parsedDidWrite.ok &&
    parsedDidWrite.bytes.length > 0 &&
    !didWriteExceedsBuffer;

  const didWritePrecondUnmet = Boolean(
    activeDid?.writable &&
    ((activeDid.writeSessions.length > 0 && !activeDid.writeSessions.includes(activeSession)) ||
      (activeDid.writeSecurityLevels.length > 0 &&
        !activeDid.writeSecurityLevels.includes(activeSecurityLevel))),
  );

  // 0x31 Routine parsing (per-subfunction access & expected input length)
  const parsedRoutineOpt = useMemo(() => parseHexPayload(routineOptionHex), [routineOptionHex]);
  const routineMaxBytes = Math.max(0, bufferBytes - 4);
  const routineExceedsBuffer =
    parsedRoutineOpt.ok && parsedRoutineOpt.bytes.length > routineMaxBytes;
  const routineSubCode = Number.parseInt(routineSubFn, 16);
  const activeRoutineSubCfg = useMemo(() => {
    if (!activeRoutine) return null;
    return activeRoutine.subfunctions?.find((sf) => sf.subfunction === routineSubCode) ?? null;
  }, [activeRoutine, routineSubCode]);
  const routineExpectedInBytes = activeRoutineSubCfg?.inBytes ?? null;
  const routineLengthMismatch =
    parsedRoutineOpt.ok &&
    routineExpectedInBytes != null &&
    routineExpectedInBytes > 0 &&
    parsedRoutineOpt.bytes.length !== routineExpectedInBytes;
  const canSendRoutine =
    canInteract && Boolean(activeRoutine) && parsedRoutineOpt.ok && !routineExceedsBuffer;
  const routineEffectiveSessions = activeRoutineSubCfg
    ? activeRoutineSubCfg.sessions
    : (activeRoutine?.sessions ?? []);
  const routineEffectiveSecurity = activeRoutineSubCfg
    ? activeRoutineSubCfg.securityLevels
    : (activeRoutine?.securityLevels ?? []);
  const routinePrecondUnmet = Boolean(
    activeRoutine &&
    ((routineEffectiveSessions.length > 0 && !routineEffectiveSessions.includes(activeSession)) ||
      (routineEffectiveSecurity.length > 0 &&
        !routineEffectiveSecurity.includes(activeSecurityLevel))),
  );

  // 0x19 / 0x14 parsing
  const parsedMask = useMemo(() => parseHexPayload(dtcMaskHex), [dtcMaskHex]);
  const maskByteHex =
    parsedMask.ok && parsedMask.bytes.length === 1
      ? parsedMask.bytes[0]!.toString(16).toUpperCase().padStart(2, '0')
      : null;
  const parsedGroup = useMemo(() => parseHexPayload(dtcGroupHex), [dtcGroupHex]);
  const groupHexNormalized =
    parsedGroup.ok && parsedGroup.bytes.length === 3 ? parsedGroup.hex : null;

  const snapshotSupported = Boolean(diag?.dem?.snapshotSupported);
  const configuredDtcEvents = useMemo(
    () => (diag?.dem?.events ?? []).filter((ev) => ev.dtc > 0),
    [diag],
  );
  const activeSnapshotEvent = useMemo(() => {
    if (!configuredDtcEvents.length) return null;
    if (selectedSnapshotDtc) {
      const explicit = configuredDtcEvents.find((ev) => ev.dtcHex === selectedSnapshotDtc);
      if (explicit) return explicit;
    }
    return (
      configuredDtcEvents.find((ev) => (ev.freezeFrameRecords?.length ?? 0) > 0) ??
      configuredDtcEvents[0]!
    );
  }, [configuredDtcEvents, selectedSnapshotDtc]);

  const snapshotRecordOptions = useMemo(() => {
    const records = activeSnapshotEvent?.freezeFrameRecords ?? [];
    const items = records.map((rec) => {
      const hex = `0x${rec.toString(16).toUpperCase().padStart(2, '0')}`;
      return {
        value: String(rec),
        label: t('editor.testbench.dtcSnapshotRecordItem', { hex, num: rec }),
      };
    });
    items.push({
      value: 'FF',
      label: t('editor.testbench.dtcSnapshotRecordAll'),
    });
    return items;
  }, [activeSnapshotEvent, t]);

  const activeSnapshotRecordValue = useMemo(() => {
    if (selectedSnapshotRecord === 'FF') return 'FF';
    const records = activeSnapshotEvent?.freezeFrameRecords ?? [];
    if (selectedSnapshotRecord && records.includes(Number(selectedSnapshotRecord))) {
      return selectedSnapshotRecord;
    }
    return records.length > 0 ? String(records[0]!) : 'FF';
  }, [activeSnapshotEvent, selectedSnapshotRecord]);

  const activeSnapshotRecordNum =
    activeSnapshotRecordValue === 'FF' ? 0xff : Number(activeSnapshotRecordValue);
  const snapshotRequestHex = activeSnapshotEvent
    ? buildUds1904RequestHex(activeSnapshotEvent.dtc, activeSnapshotRecordNum)
    : null;
  const canSendSnapshot =
    canInteract && snapshotSupported && Boolean(activeSnapshotEvent) && Boolean(snapshotRequestHex);

  // Raw UDS parsing
  const parsedRawUds = useMemo(() => parseHexPayload(rawUdsText), [rawUdsText]);
  const rawUdsExceedsBuffer = parsedRawUds.ok && parsedRawUds.bytes.length > bufferBytes;
  const canSendRawUds =
    canInteract && parsedRawUds.ok && parsedRawUds.bytes.length > 0 && !rawUdsExceedsBuffer;

  const sendSessionCmd = (sid: string, baseSub: number, label: string) => {
    const sub = sprmib ? baseSub | 0x80 : baseSub;
    const subHex = sub.toString(16).toUpperCase().padStart(2, '0');
    onSendUds(`${sid} ${subHex}`, label);
  };

  const handleCopySeed = () => {
    if (!latestSeedHex) return;
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(latestSeedHex).catch(() => {});
    }
    setSeedCopied(true);
    window.setTimeout(() => setSeedCopied(false), 1500);
  };

  const handleSendRawUds = () => {
    if (!canSendRawUds || !parsedRawUds.ok) return;
    const normalized = parsedRawUds.hex;
    setRecentRawUds((prev) =>
      [normalized, ...prev.filter((item) => item !== normalized)].slice(0, 6),
    );
    onSendUds(normalized, 'Custom UDS');
  };

  const secStateSummary =
    activeSecurityLevel > 0
      ? t('editor.testbench.statusSecUnlocked', { level: activeSecurityLevel })
      : t('editor.testbench.statusSecLocked');

  return (
    <section className="tb-pane" aria-label={t('editor.testbench.udsPaneTitle')}>
      <div className="tb-pane-head">
        <span className="tb-pane-title">{t('editor.testbench.udsPaneTitle')}</span>
        {diag ? (
          <span className="tb-pane-meta mono">
            {diag.channelName} · {formatCanIdLabel(diag.requestCanId, diag.requestExtended)} →{' '}
            {formatCanIdLabel(diag.responseCanId, diag.responseExtended)} · {bufferBytes} B
          </span>
        ) : null}
      </div>

      <div className="tb-pane-body">
        {diag ? (
          <>
            {/* 5-Tab UDS Console Segmented Switcher */}
            <div className="tb-uds-tab-row">
              <div
                className="seg-group"
                role="tablist"
                aria-label={t('editor.testbench.udsPaneTitle')}
              >
                {(
                  [
                    ['session', t('editor.testbench.udsTabSession')],
                    ['did', t('editor.testbench.udsTabDid')],
                    ['routine', t('editor.testbench.udsTabRoutine')],
                    ['dtc', t('editor.testbench.udsTabDtc')],
                    ['raw', t('editor.testbench.udsTabRaw')],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={activeTab === key}
                    className={`seg-btn${activeTab === key ? ' active' : ''}`}
                    data-testid={`tb-uds-tab-${key}`}
                    onClick={() => onTabChange(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {/* TAB 1: Session (0x10/0x3E) & Security (0x27) */}
            {activeTab === 'session' ? (
              <div className="tb-col" data-testid="tb-uds-panel-session">
                <div className="tb-uds-btn-row-3">
                  <button
                    type="button"
                    className={`tb-uds-btn${activeSession === 0x01 ? ' is-active' : ''}`}
                    disabled={!canInteract}
                    onClick={() => sendSessionCmd('10', 0x01, 'Default Session')}
                    data-testid="tb-uds-10-01"
                  >
                    <span className="tb-uds-btn-hex mono">{sprmib ? '10 81' : '10 01'}</span>
                    <span className="tb-uds-btn-desc">
                      {t('editor.testbench.udsDefaultSession')}
                    </span>
                  </button>
                  <button
                    type="button"
                    className={`tb-uds-btn${activeSession === 0x03 ? ' is-active' : ''}`}
                    disabled={!canInteract}
                    onClick={() => sendSessionCmd('10', 0x03, 'Extended Session')}
                    data-testid="tb-uds-10-03"
                  >
                    <span className="tb-uds-btn-hex mono">{sprmib ? '10 83' : '10 03'}</span>
                    <span className="tb-uds-btn-desc">
                      {t('editor.testbench.udsExtendedSession')}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="tb-uds-btn"
                    disabled={!canInteract}
                    onClick={() => sendSessionCmd('3E', 0x00, 'TesterPresent')}
                    data-testid="tb-uds-3e-00"
                  >
                    <span className="tb-uds-btn-hex mono">{sprmib ? '3E 80' : '3E 00'}</span>
                    <span className="tb-uds-btn-desc">
                      {t('editor.testbench.udsTesterPresent')}
                    </span>
                  </button>
                </div>

                <div className="tb-uds-row-between">
                  <label className="tb-check-inline">
                    <input
                      type="checkbox"
                      checked={sprmib}
                      onChange={(e) => setSprmib(e.target.checked)}
                      data-testid="tb-uds-sprmib"
                    />
                    <span>{t('editor.testbench.udsSprmib')}</span>
                  </label>
                  <div className="tb-uds-inline">
                    <button
                      type="button"
                      className="mono"
                      disabled={!canInteract}
                      onClick={() => onStepMs(10)}
                    >
                      <StepForward size={iconSize.inline} aria-hidden="true" />
                      +10 ms
                    </button>
                    <button
                      type="button"
                      className="mono"
                      disabled={!canInteract}
                      onClick={() => onStepMs(1000)}
                    >
                      +1000 ms
                    </button>
                    <button
                      type="button"
                      className="mono"
                      disabled={!canInteract}
                      onClick={() => onStepMs(5000)}
                      data-testid="tb-uds-step-5000"
                    >
                      +5000 ms
                    </button>
                  </div>
                </div>

                <div className="tb-uds-subbox">
                  <div className="tb-uds-row-between">
                    <span className="tb-pane-title">{t('editor.testbench.secTitle')}</span>
                    {activeSec ? (
                      <span
                        className={`mono ${
                          activeSecurityLevel === activeSec.level
                            ? 'tb-meta-ok'
                            : levelCooldownMs > 0
                              ? 'tb-meta-err'
                              : 'secondary'
                        }`}
                        data-testid="tb-sec-status-text"
                      >
                        {activeSecurityLevel === activeSec.level
                          ? t('editor.testbench.statusSecUnlocked', { level: activeSec.level })
                          : levelCooldownMs > 0
                            ? t('editor.testbench.statusSecCooldown', {
                                ms: levelCooldownMs,
                                attempts: levelAttemptCount,
                                max: activeSec.maxAttempts ?? 3,
                              })
                            : `${t('editor.testbench.statusSecLocked')} · ${levelAttemptCount} / ${activeSec.maxAttempts ?? 3}`}
                      </span>
                    ) : null}
                  </div>

                  {activeSec ? (
                    <>
                      <div className="tb-field-row">
                        <span className="tb-field-label">
                          {t('editor.testbench.secLevelLabel')}
                        </span>
                        <SelectField
                          className="tb-uds-select-flex"
                          ariaLabel={t('editor.testbench.secLevelLabel')}
                          value={String(activeSec.level)}
                          onValueChange={setSelectedSecLevel}
                          options={securityLevels.map((lvl) => {
                            const odd = (lvl.level * 2 - 1)
                              .toString(16)
                              .toUpperCase()
                              .padStart(2, '0');
                            const even = (lvl.level * 2)
                              .toString(16)
                              .toUpperCase()
                              .padStart(2, '0');
                            return {
                              value: String(lvl.level),
                              label: `L${lvl.level} · ${lvl.name} (0x${odd}/0x${even} · ${lvl.seedSize}B/${lvl.keySize}B · ${lvl.maxAttempts ?? '—'}×/${Math.round(lvl.delayMs / 1000)}s)`,
                            };
                          })}
                        />
                      </div>

                      {(() => {
                        const seedSub = (activeSec.level * 2 - 1)
                          .toString(16)
                          .toUpperCase()
                          .padStart(2, '0');
                        const keySub = (activeSec.level * 2)
                          .toString(16)
                          .toUpperCase()
                          .padStart(2, '0');
                        const seedReq = `27 ${seedSub}`;
                        const keyByteCount = parsedKey.ok ? parsedKey.bytes.length : null;
                        const keyLenBad =
                          !parsedKey.ok ||
                          (keyByteCount !== null &&
                            keyByteCount > 0 &&
                            keyByteCount !== activeSec.keySize);
                        return (
                          <>
                            <div className="tb-seed-strip mono">
                              <span className="tb-seed-text" title={latestSeedHex ?? undefined}>
                                {t('editor.testbench.secLatestSeed')}{' '}
                                <strong data-testid="tb-sec-seed-value">
                                  {latestSeedHex ?? t('editor.testbench.secNoSeedYet')}
                                </strong>
                              </span>
                              <div className="tb-uds-inline">
                                {latestSeedHex ? (
                                  <button
                                    type="button"
                                    className="ghost-button tb-jump-btn"
                                    aria-label={t('editor.testbench.copySeedAria')}
                                    title={t('editor.testbench.copySeedAria')}
                                    onClick={handleCopySeed}
                                    data-testid="tb-sec-copy-seed"
                                  >
                                    {seedCopied ? (
                                      <Check size={iconSize.inline} aria-hidden="true" />
                                    ) : (
                                      <Copy size={iconSize.inline} aria-hidden="true" />
                                    )}
                                  </button>
                                ) : null}
                                <button
                                  type="button"
                                  disabled={!canInteract}
                                  onClick={() =>
                                    onSendUds(seedReq, `Request Seed L${activeSec.level}`)
                                  }
                                  data-testid="tb-uds-27-seed"
                                >
                                  {t('editor.testbench.secRequestSeed', { hex: seedReq })}
                                </button>
                              </div>
                            </div>
                            {seedIsAllZero ? (
                              <p className="tb-precond-hint">
                                {t('editor.testbench.secAllZeroSeedHint')}
                              </p>
                            ) : null}

                            <div className="tb-uds-inline">
                              <input
                                type="text"
                                className={`tb-uds-flex-input mono${!parsedKey.ok ? ' is-invalid' : ''}`}
                                aria-label={t('editor.testbench.secSendKey', {
                                  hex: `27 ${keySub}`,
                                })}
                                placeholder={t('editor.testbench.secKeyPlaceholder', {
                                  bytes: activeSec.keySize,
                                })}
                                value={keyHexInput}
                                onChange={(e) => setKeyHexInput(e.target.value)}
                                data-testid="tb-uds-27-key-input"
                              />
                              <span
                                className={`tb-byte-badge mono${!parsedKey.ok ? ' is-error' : keyLenBad ? ' is-warn' : ''}`}
                              >
                                {keyByteCount !== null ? `${keyByteCount}` : '—'} /{' '}
                                {activeSec.keySize} B
                              </span>
                              {lastSentKeyHex ? (
                                <button
                                  type="button"
                                  className="ghost-button tb-jump-btn"
                                  aria-label={t('editor.testbench.secRecallKey')}
                                  title={t('editor.testbench.secRecallKey')}
                                  onClick={() => setKeyHexInput(lastSentKeyHex)}
                                >
                                  <RotateCcw size={iconSize.inline} aria-hidden="true" />
                                </button>
                              ) : null}
                              <button
                                type="button"
                                className="primary-button"
                                disabled={!canSendKey}
                                onClick={() => {
                                  if (!parsedKey.ok) return;
                                  setLastSentKeyHex(parsedKey.hex);
                                  onSendUds(
                                    `27 ${keySub} ${parsedKey.hex}`,
                                    `Send Key L${activeSec.level}`,
                                  );
                                }}
                                data-testid="tb-uds-27-send-key"
                              >
                                {t('editor.testbench.secSendKey', { hex: `27 ${keySub}` })}
                              </button>
                            </div>
                            <p className="tb-precond-hint">
                              {t('editor.testbench.secNoFakeKeygenHint')}
                            </p>
                          </>
                        );
                      })()}
                    </>
                  ) : (
                    <p className="field-help" data-testid="tb-sec-not-configured">
                      {t('editor.testbench.secNotConfigured')}
                    </p>
                  )}
                </div>
              </div>
            ) : null}

            {/* TAB 2: DID Read (0x22) / Write (0x2E) */}
            {activeTab === 'did' ? (
              <div className="tb-col" data-testid="tb-uds-panel-did">
                {activeDid ? (
                  <>
                    <div className="tb-field-row">
                      <span className="tb-field-label">{t('editor.testbench.didSelectLabel')}</span>
                      <SelectField
                        className="tb-uds-select-flex"
                        ariaLabel={t('editor.testbench.didSelectLabel')}
                        value={activeDid.hex}
                        onValueChange={(nextHex) => {
                          setSelectedDidHex(nextHex);
                          setDidWriteHex('');
                        }}
                        options={dids.map((d) => ({
                          value: d.hex,
                          label: formatDidOptionLabel(d),
                        }))}
                      />
                    </div>

                    {(() => {
                      const hi = ((activeDid.did >> 8) & 0xff)
                        .toString(16)
                        .toUpperCase()
                        .padStart(2, '0');
                      const lo = (activeDid.did & 0xff).toString(16).toUpperCase().padStart(2, '0');
                      const readReq = `22 ${hi} ${lo}`;
                      const writePrefix = `2E ${hi} ${lo}`;
                      const asciiRead = decodePrintableAsciiFromHex(latestDidRead?.didDataHex);
                      return (
                        <>
                          <div className="tb-seed-strip mono">
                            <span
                              className="tb-seed-text"
                              title={latestDidRead?.didDataHex ?? undefined}
                            >
                              {t('editor.testbench.didLastRead')}{' '}
                              <strong data-testid="tb-did-last-read">
                                {latestDidRead?.didDataHex ?? '—'}
                              </strong>
                              {latestDidRead?.didDecodedU32 != null
                                ? ` (${latestDidRead.didDecodedU32})`
                                : ''}
                              {asciiRead ? ` "${asciiRead}"` : ''}
                            </span>
                            <button
                              type="button"
                              disabled={!canInteract}
                              onClick={() => onSendUds(readReq, `Read ${activeDid.name}`)}
                              data-testid={`tb-uds-22-${hi}${lo}`}
                            >
                              {t('editor.testbench.didReadBtn', { hex: readReq })}
                            </button>
                          </div>

                          {activeDid.writable ? (
                            <div className="tb-uds-subbox">
                              <div className="tb-uds-row-between">
                                <span className="tb-field-label">
                                  {t('editor.testbench.didWriteLabel')}
                                </span>
                                <div className="tb-uds-inline">
                                  {canFillLastDidRead && latestDidRead?.didDataHex ? (
                                    <button
                                      type="button"
                                      className="ghost-button tb-jump-btn"
                                      onClick={() => setDidWriteHex(latestDidRead.didDataHex ?? '')}
                                      data-testid="tb-did-fill-last-read"
                                    >
                                      {t('editor.testbench.didFillLastRead')}
                                    </button>
                                  ) : null}
                                  <span
                                    className={`tb-byte-badge mono${
                                      !parsedDidWrite.ok || didWriteExceedsBuffer
                                        ? ' is-error'
                                        : didWriteLengthMismatch
                                          ? ' is-warn'
                                          : ''
                                    }`}
                                    data-testid="tb-did-write-budget"
                                  >
                                    {t('editor.testbench.didWriteBudget', {
                                      count: parsedDidWrite.ok ? parsedDidWrite.bytes.length : '—',
                                      expected: activeDid.byteLength ?? '?',
                                      max: writeMaxBytes,
                                    })}
                                  </span>
                                </div>
                              </div>

                              <div className="tb-uds-inline">
                                <input
                                  type="text"
                                  className={`tb-uds-flex-input mono${!parsedDidWrite.ok || didWriteExceedsBuffer ? ' is-invalid' : ''}`}
                                  aria-label={t('editor.testbench.didWriteLabel')}
                                  value={didWriteHex}
                                  placeholder="00 00 01 90"
                                  onChange={(e) => setDidWriteHex(e.target.value)}
                                  data-testid="tb-did-write-input"
                                />
                                <button
                                  type="button"
                                  className="primary-button"
                                  disabled={!canSendWriteDid}
                                  onClick={() => {
                                    if (!parsedDidWrite.ok) return;
                                    onSendUds(
                                      `${writePrefix} ${parsedDidWrite.hex}`,
                                      `Write ${activeDid.name}`,
                                    );
                                  }}
                                  data-testid="tb-did-write-send"
                                >
                                  <Send size={iconSize.inline} aria-hidden="true" />
                                  {t('editor.testbench.didWriteBtn', { hex: writePrefix })}
                                </button>
                              </div>

                              {didWriteExceedsBuffer && parsedDidWrite.ok ? (
                                <p className="tb-field-error" role="alert">
                                  {t('editor.testbench.rawUdsExceedsBuffer', {
                                    count: parsedDidWrite.bytes.length + 3,
                                    max: bufferBytes,
                                  })}
                                </p>
                              ) : null}
                              {didWriteLengthMismatch &&
                              parsedDidWrite.ok &&
                              activeDid.byteLength != null ? (
                                <p className="tb-field-warn" role="status">
                                  {t('editor.testbench.didWriteLengthWarn', {
                                    count: parsedDidWrite.bytes.length,
                                    expected: activeDid.byteLength,
                                  })}
                                </p>
                              ) : null}
                              {didWritePrecondUnmet ? (
                                <p className="tb-precond-hint" data-testid="tb-did-precond-hint">
                                  {t('editor.testbench.precondHint', {
                                    session: sessionShortLabel(activeSession),
                                    security: secStateSummary,
                                  })}
                                </p>
                              ) : null}
                            </div>
                          ) : (
                            <p className="tb-precond-hint">
                              {t('editor.testbench.didReadOnlyHint')}
                            </p>
                          )}
                        </>
                      );
                    })()}
                  </>
                ) : null}
              </div>
            ) : null}

            {/* TAB 3: Routine Control (0x31) */}
            {activeTab === 'routine' ? (
              <div className="tb-col" data-testid="tb-uds-panel-routine">
                {activeRoutine ? (
                  <>
                    <div className="tb-field-row">
                      <span className="tb-field-label">
                        {t('editor.testbench.routineSelectLabel')}
                      </span>
                      <SelectField
                        className="tb-uds-select-flex"
                        ariaLabel={t('editor.testbench.routineSelectLabel')}
                        value={activeRoutine.hex}
                        onValueChange={setSelectedRoutineHex}
                        options={routines.map((r) => ({
                          value: r.hex,
                          label: `${r.hex} · ${r.name}${r.securityLevels.length ? ` · L${r.securityLevels.join('/L')}` : ''}`,
                        }))}
                      />
                    </div>

                    <div className="tb-field-row">
                      <span className="tb-field-label">
                        {t('editor.testbench.routineSubfnLabel')}
                      </span>
                      <div className="seg-group">
                        {(
                          [
                            ['01', '01 Start', activeRoutine.supportsStart],
                            ['02', '02 Stop', activeRoutine.supportsStop],
                            ['03', '03 Result', activeRoutine.supportsResults],
                          ] as const
                        ).map(([code, lbl, configured]) => (
                          <button
                            key={code}
                            type="button"
                            className={`seg-btn mono${routineSubFn === code ? ' active' : ''}${configured ? '' : ' tb-subfn-unconfigured'}`}
                            title={
                              configured
                                ? undefined
                                : t('editor.testbench.routineUnconfiguredSubTip')
                            }
                            onClick={() => setRoutineSubFn(code)}
                            data-testid={`tb-routine-sub-${code}`}
                          >
                            {lbl}
                          </button>
                        ))}
                      </div>
                    </div>

                    {(() => {
                      const hi = ((activeRoutine.routineId >> 8) & 0xff)
                        .toString(16)
                        .toUpperCase()
                        .padStart(2, '0');
                      const lo = (activeRoutine.routineId & 0xff)
                        .toString(16)
                        .toUpperCase()
                        .padStart(2, '0');
                      const prefix = `31 ${routineSubFn} ${hi} ${lo}`;
                      return (
                        <>
                          <div className="tb-uds-inline">
                            <input
                              type="text"
                              className={`tb-uds-flex-input mono${!parsedRoutineOpt.ok || routineExceedsBuffer ? ' is-invalid' : ''}`}
                              aria-label={t('editor.testbench.routineOptionPlaceholder', {
                                max: routineMaxBytes,
                              })}
                              placeholder={t('editor.testbench.routineOptionPlaceholder', {
                                max: routineMaxBytes,
                              })}
                              value={routineOptionHex}
                              onChange={(e) => setRoutineOptionHex(e.target.value)}
                              data-testid="tb-routine-opt-input"
                            />
                            <span
                              className={`tb-byte-badge mono${
                                !parsedRoutineOpt.ok || routineExceedsBuffer
                                  ? ' is-error'
                                  : routineLengthMismatch
                                    ? ' is-warn'
                                    : ''
                              }`}
                              data-testid="tb-routine-byte-badge"
                            >
                              {parsedRoutineOpt.ok ? parsedRoutineOpt.bytes.length : '—'} /{' '}
                              {routineExpectedInBytes != null && routineExpectedInBytes > 0
                                ? `${routineExpectedInBytes} B (≤ ${routineMaxBytes} B)`
                                : `${routineMaxBytes} B`}
                            </span>
                            <button
                              type="button"
                              className="primary-button"
                              disabled={!canSendRoutine}
                              onClick={() => {
                                if (!parsedRoutineOpt.ok) return;
                                const payload = parsedRoutineOpt.hex
                                  ? `${prefix} ${parsedRoutineOpt.hex}`
                                  : prefix;
                                onSendUds(payload, `Routine ${activeRoutine.name}`);
                              }}
                              data-testid="tb-routine-run-btn"
                            >
                              {t('editor.testbench.routineRunBtn', { hex: prefix })}
                            </button>
                          </div>

                          {activeRoutineSubCfg ? (
                            <p className="tb-precond-hint" data-testid="tb-routine-in-hint">
                              {routineExpectedInBytes != null && routineExpectedInBytes > 0
                                ? t('editor.testbench.routineExpectedInBytes', {
                                    bytes: routineExpectedInBytes,
                                  })
                                : t('editor.testbench.routineOptionalInBytes')}
                            </p>
                          ) : null}
                          {routineExceedsBuffer && parsedRoutineOpt.ok ? (
                            <p className="tb-field-error" role="alert">
                              {t('editor.testbench.rawUdsExceedsBuffer', {
                                count: parsedRoutineOpt.bytes.length + 4,
                                max: bufferBytes,
                              })}
                            </p>
                          ) : null}
                          {!routineExceedsBuffer &&
                          routineLengthMismatch &&
                          parsedRoutineOpt.ok &&
                          routineExpectedInBytes != null ? (
                            <p
                              className="tb-field-warn"
                              role="status"
                              data-testid="tb-routine-len-warn"
                            >
                              {t('editor.testbench.routineInLengthWarn', {
                                count: parsedRoutineOpt.bytes.length,
                                expected: routineExpectedInBytes,
                              })}
                            </p>
                          ) : null}
                          {routinePrecondUnmet ? (
                            <p className="tb-precond-hint" data-testid="tb-routine-precond-hint">
                              {t('editor.testbench.precondHint', {
                                session: sessionShortLabel(activeSession),
                                security: secStateSummary,
                              })}
                            </p>
                          ) : null}
                          {latestRoutineResult?.routineStatusHex ? (
                            <div className="tb-seed-strip mono">
                              <span>
                                {t('editor.testbench.routineLastStatus')}{' '}
                                <strong>{latestRoutineResult.routineStatusHex}</strong>
                              </span>
                            </div>
                          ) : null}
                        </>
                      );
                    })()}
                  </>
                ) : (
                  <p className="field-help" data-testid="tb-routine-not-configured">
                    {t('editor.testbench.routineNotConfigured')}
                  </p>
                )}
              </div>
            ) : null}

            {/* TAB 4: DTC (0x19 / 0x14 / 0x85) */}
            {activeTab === 'dtc' ? (
              <div className="tb-col" data-testid="tb-uds-panel-dtc">
                {!diag.dem ? (
                  <p className="tb-field-warn" role="status" data-testid="tb-dtc-dem-missing">
                    {t('editor.testbench.dtcDemMissingHint')}
                  </p>
                ) : null}

                <div className="tb-field-row">
                  <span className="tb-field-label">{t('editor.testbench.dtcSubfnLabel')}</span>
                  <SelectField
                    className="tb-uds-select-flex"
                    ariaLabel={t('editor.testbench.dtcSubfnLabel')}
                    value={dtcSubFn}
                    onValueChange={(next) => setDtcSubFn(next as '02' | '01' | '04')}
                    options={[
                      { value: '02', label: t('editor.testbench.dtcSub02') },
                      { value: '01', label: t('editor.testbench.dtcSub01') },
                      {
                        value: '04',
                        label: snapshotSupported
                          ? t('editor.testbench.dtcSub04')
                          : t('editor.testbench.dtcSub04Disabled'),
                      },
                    ]}
                  />
                </div>

                {dtcSubFn === '04' ? (
                  <div className="tb-col" data-testid="tb-dtc-snapshot-controls">
                    {!snapshotSupported ? (
                      <p
                        className="tb-field-warn"
                        role="status"
                        data-testid="tb-dtc-snapshot-disabled"
                      >
                        {t('editor.testbench.dtcSnapshotDisabledHint')}
                      </p>
                    ) : null}

                    {activeSnapshotEvent ? (
                      <>
                        <div className="tb-field-row">
                          <span className="tb-field-label">
                            {t('editor.testbench.dtcSnapshotDtcLabel')}
                          </span>
                          <SelectField
                            className="tb-uds-select-flex"
                            ariaLabel={t('editor.testbench.dtcSnapshotDtcLabel')}
                            value={activeSnapshotEvent.dtcHex}
                            onValueChange={(nextDtc) => {
                              setSelectedSnapshotDtc(nextDtc);
                              setSelectedSnapshotRecord('');
                            }}
                            options={configuredDtcEvents.map((ev) => {
                              const recs = ev.freezeFrameRecords ?? [];
                              const recSuffix = recs.length ? ` · Rec #${recs.join('/#')}` : '';
                              return {
                                value: ev.dtcHex,
                                label: `${ev.dtcHex} · ${ev.name}${recSuffix}`,
                              };
                            })}
                          />
                        </div>

                        <div className="tb-field-row">
                          <span className="tb-field-label">
                            {t('editor.testbench.dtcSnapshotRecordLabel')}
                          </span>
                          <SelectField
                            className="tb-uds-select-flex"
                            ariaLabel={t('editor.testbench.dtcSnapshotRecordLabel')}
                            value={activeSnapshotRecordValue}
                            onValueChange={setSelectedSnapshotRecord}
                            options={snapshotRecordOptions}
                          />
                        </div>

                        {(activeSnapshotEvent.freezeFrameDids?.length ?? 0) > 0 ||
                        activeSnapshotEvent.agingThreshold != null ? (
                          <div className="tb-ff-meta-strip" data-testid="tb-dtc-snapshot-meta">
                            <span className="tb-field-label">
                              {t('editor.testbench.dtcSnapshotBoundDidsLabel')}
                            </span>
                            <div className="tb-chip-row">
                              {(activeSnapshotEvent.freezeFrameDids ?? []).map((did) => (
                                <span
                                  key={did.did}
                                  className="svc-chip mono tb-ff-did-pill"
                                  title={`${did.hex} · ${did.name} (${did.byteLength} B)`}
                                >
                                  {did.hex} {did.name} · {did.byteLength}B
                                </span>
                              ))}
                              {activeSnapshotEvent.agingThreshold != null ? (
                                <span className="role-tag mono">
                                  {t('editor.testbench.dtcSnapshotAgingTag', {
                                    count: activeSnapshotEvent.agingThreshold,
                                  })}
                                </span>
                              ) : null}
                            </div>
                          </div>
                        ) : snapshotSupported ? (
                          <p
                            className="tb-precond-hint"
                            data-testid="tb-dtc-snapshot-no-records-hint"
                          >
                            {t('editor.testbench.dtcSnapshotNoRecordsConfigured')}
                          </p>
                        ) : null}
                      </>
                    ) : (
                      <p className="tb-precond-hint" data-testid="tb-dtc-snapshot-no-dtc">
                        {t('editor.testbench.dtcSnapshotNoConfiguredDtc')}
                      </p>
                    )}

                    <div className="tb-action-bar">
                      <button
                        type="button"
                        className="primary-button"
                        disabled={!canSendSnapshot}
                        onClick={() => {
                          if (!snapshotRequestHex || !activeSnapshotEvent) return;
                          onSendUds(
                            snapshotRequestHex,
                            `Read Freeze-Frame ${activeSnapshotEvent.dtcHex}`,
                          );
                        }}
                        data-testid="tb-dtc-snapshot-read-btn"
                      >
                        {t('editor.testbench.dtcSnapshotReadBtn', {
                          hex: snapshotRequestHex ?? '19 04 ??',
                        })}
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="tb-uds-inline">
                      <span className="tb-field-label">{t('editor.testbench.dtcMaskLabel')}</span>
                      <input
                        type="text"
                        className={`tb-uds-mask-input mono${!maskByteHex ? ' is-invalid' : ''}`}
                        aria-label={t('editor.testbench.dtcMaskLabel')}
                        value={dtcMaskHex}
                        onChange={(e) => setDtcMaskHex(e.target.value)}
                        data-testid="tb-dtc-mask-input"
                      />
                      <div className="tb-chip-row">
                        {(
                          [
                            ['FF', t('editor.testbench.dtcMaskAll')],
                            ['08', t('editor.testbench.dtcMaskConfirmed')],
                            ['09', t('editor.testbench.dtcMaskFailedConfirmed')],
                            ['04', t('editor.testbench.dtcMaskPending')],
                          ] as const
                        ).map(([code, lbl]) => (
                          <button
                            key={code}
                            type="button"
                            className={`tb-mini-chip mono${maskByteHex === code ? ' active' : ''}`}
                            onClick={() => setDtcMaskHex(code)}
                          >
                            {lbl}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="tb-action-bar">
                      <button
                        type="button"
                        className="primary-button"
                        disabled={!canInteract || !maskByteHex}
                        onClick={() => {
                          if (!maskByteHex) return;
                          onSendUds(`19 ${dtcSubFn} ${maskByteHex}`, `Read DTC 0x${dtcSubFn}`);
                        }}
                        data-testid="tb-dtc-read-btn"
                      >
                        {t('editor.testbench.dtcReadBtn', {
                          hex: `19 ${dtcSubFn} ${maskByteHex ?? '??'}`,
                        })}
                      </button>
                    </div>
                  </>
                )}

                <div className="tb-uds-subbox">
                  <div className="tb-dtc-ctrl-row">
                    <span className="tb-field-label">{t('editor.testbench.dtcClearLabel')}</span>
                    <div className="tb-uds-inline">
                      <input
                        type="text"
                        className={`tb-uds-group-input mono${!groupHexNormalized ? ' is-invalid' : ''}`}
                        aria-label={t('editor.testbench.dtcClearLabel')}
                        value={dtcGroupHex}
                        onChange={(e) => setDtcGroupHex(e.target.value)}
                        data-testid="tb-dtc-group-input"
                      />
                      <button
                        type="button"
                        className="danger-button"
                        disabled={!canInteract || !groupHexNormalized}
                        onClick={() => {
                          if (!groupHexNormalized) return;
                          onSendUds(`14 ${groupHexNormalized}`, 'Clear DTC');
                        }}
                        data-testid="tb-dtc-clear-btn"
                      >
                        {t('editor.testbench.dtcClearBtn', {
                          hex: `14 ${groupHexNormalized ?? '??'}`,
                        })}
                      </button>
                    </div>
                  </div>

                  <div className="tb-dtc-ctrl-row">
                    <span className="tb-field-label">{t('editor.testbench.dtcSettingLabel')}</span>
                    <div className="tb-uds-inline">
                      <button
                        type="button"
                        className={`tb-dtc-toggle-btn${dtcSettingEnabled ? ' is-active' : ''}`}
                        disabled={!canInteract}
                        onClick={() => onSendUds('85 01', 'ControlDTCSetting ON')}
                        data-testid="tb-dtc-85-01"
                      >
                        {t('editor.testbench.dtcSettingOnBtn')}
                      </button>
                      <button
                        type="button"
                        className={`tb-dtc-toggle-btn${!dtcSettingEnabled ? ' is-active' : ''}`}
                        disabled={!canInteract}
                        onClick={() => onSendUds('85 02', 'ControlDTCSetting OFF')}
                        data-testid="tb-dtc-85-02"
                      >
                        {t('editor.testbench.dtcSettingOffBtn')}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ) : null}

            {/* TAB 5: Raw UDS */}
            {activeTab === 'raw' ? (
              <div className="tb-col" data-testid="tb-uds-panel-raw">
                <div className="tb-uds-row-between">
                  <span className="tb-field-label">{t('editor.testbench.rawUdsLabel')}</span>
                  <span
                    className={`tb-byte-badge mono${!parsedRawUds.ok || rawUdsExceedsBuffer ? ' is-error' : ''}`}
                    data-testid="tb-raw-uds-byte-badge"
                  >
                    {parsedRawUds.ok ? parsedRawUds.bytes.length : '—'} / {bufferBytes} B
                  </span>
                </div>

                <div className="tb-uds-custom">
                  <input
                    type="text"
                    className={`mono${!parsedRawUds.ok || rawUdsExceedsBuffer ? ' is-invalid' : ''}`}
                    aria-label={t('editor.testbench.sendUds')}
                    placeholder={t('editor.testbench.udsCustomPlaceholder')}
                    value={rawUdsText}
                    onChange={(e) => setRawUdsText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleSendRawUds();
                    }}
                    data-testid="tb-custom-uds-input"
                  />
                  <button
                    type="button"
                    className="primary-button"
                    disabled={!canSendRawUds}
                    onClick={handleSendRawUds}
                    data-testid="tb-custom-uds-send"
                  >
                    {t('editor.testbench.sendUds')}
                  </button>
                </div>

                {rawUdsExceedsBuffer && parsedRawUds.ok ? (
                  <p className="tb-field-error" role="alert" data-testid="tb-raw-uds-overflow-err">
                    {t('editor.testbench.rawUdsExceedsBuffer', {
                      count: parsedRawUds.bytes.length,
                      max: bufferBytes,
                    })}
                  </p>
                ) : null}

                <div className="tb-chip-row">
                  <span className="tb-field-label">{t('editor.testbench.rawUdsQuick')}</span>
                  {QUICK_RAW_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      className="tb-mini-chip mono"
                      onClick={() => setRawUdsText(preset)}
                    >
                      {preset}
                    </button>
                  ))}
                </div>

                {recentRawUds.length > 0 ? (
                  <div className="tb-chip-row" data-testid="tb-raw-uds-recent">
                    <span className="tb-field-label">{t('editor.testbench.rawUdsRecent')}</span>
                    {recentRawUds.map((item) => (
                      <button
                        key={item}
                        type="button"
                        className="tb-mini-chip mono"
                        onClick={() => setRawUdsText(item)}
                      >
                        {item}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
          </>
        ) : (
          <p className="field-help">{t('editor.testbench.udsNotConfigured')}</p>
        )}
      </div>
    </section>
  );
}
