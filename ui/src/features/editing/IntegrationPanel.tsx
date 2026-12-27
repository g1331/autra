import { useState } from 'react';
import { VariantEditor } from './VariantEditor';
import type { Workbench } from '../../app/useWorkbench';
import { useLocale } from '../../i18n';
import { displayPath } from '../../pathDisplay';
import { Disclosure, HelpHint } from '../../shared/ui/Primitives';
import { SelectField } from '../../shared/ui/SelectField';
import { labelFromPath } from '../../shared/ui/forms';
import { formatHexIdentifier } from '../views/bitLayout';
import { applicationPeriodMs } from './applicationPeriod';

/**
 * Matches `forms.ts#intInRange` decimal-only syntax so non-decimal text (e.g. `0x100`)
 * that would fail submission is never silently treated as unchanged.
 */
function isEquivalentDecimalInt(input: string, baseline: number): boolean {
  const trimmed = input.trim();
  return /^\d+$/.test(trimmed) && BigInt(trimmed) === BigInt(baseline);
}

/**
 * Matches `forms.ts#canIdInRange` hex/decimal syntax so equivalent `0x320` / `800`
 * representations never trigger false dirty state while malformed values still mark dirty.
 */
function isEquivalentCanIdInt(input: string, baseline: number): boolean {
  const trimmed = input.trim();
  return /^(?:0x[0-9a-f]+|\d+)$/i.test(trimmed) && BigInt(trimmed) === BigInt(baseline);
}

type IntegrationView = Workbench;

const roleNames: Record<string, string> = {
  ecu_extract: 'shell.role.ecu_extract',
  application: 'shell.role.application',
  service_client: 'shell.role.service_client',
  types: 'shell.role.types',
  bsw_description: 'shell.role.bsw_description',
  bsw_implementation: 'shell.role.bsw_implementation',
  ecuc_values: 'shell.role.ecuc_values',
  retained: 'shell.role.retained',
};

export function IntegrationPanel({ controller }: { controller: IntegrationView }) {
  const { t, text } = useLocale();
  const [numericSettingDrafts, setNumericSettingDrafts] = useState<
    Record<string, { baseline: string; typed: string }>
  >({});
  const clearNumericSettingDraft = (key: string) => {
    setNumericSettingDrafts((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };
  const {
    workspace,
    native,
    integrationUnapplied: changed,
    integrationIds: ids,
    integrationPeriod: period,
    integrationNotice: notice,
    integrationIssues: issues,
    integrationInspection: inspection,
    inspectIntegration: inspect,
    reopenIntegration: reopen,
    applyIntegration: apply,
    previewIntegrationSave: showPreview,
    restoreIntegrationDraft,
    setIntegrationIds: setIds,
    setIntegrationPeriod: setPeriod,
    setIntegrationPreview: setPreview,
    setIntegrationUnapplied: onDraftChange,
  } = controller;
  if (!workspace) return null;
  const busy = Boolean(controller.busy);
  const locked = busy || controller.updateInstalling;
  const plan = inspection?.description;
  const planned = applicationPeriodMs(plan);
  function updateDirty({
    numericIds = ids,
    periodText = period,
    settings = controller.signalDrafts,
    connections = controller.connectionDrafts,
  }: {
    numericIds?: typeof ids;
    periodText?: string;
    settings?: typeof controller.signalDrafts;
    connections?: typeof controller.connectionDrafts;
  }) {
    onDraftChange(
      connections.length > 0 ||
        Object.keys(settings).length > 0 ||
        (planned !== null ? !isEquivalentDecimalInt(periodText, planned) : periodText !== '') ||
        Boolean(
          plan?.signals.some(
            (item) => !isEquivalentCanIdInt(numericIds[item.port] ?? '', item.canId),
          ),
        ),
    );
    setPreview(null);
  }
  const connections =
    inspection?.connections?.filter((binding) => binding.options.length > 1) ?? [];
  const choices = {
    extended: [t('shell.integration.standardId'), t('shell.integration.extendedId')],
    fd: ['Classical CAN', 'CAN FD'],
    dual: [t('shell.integration.singleFormat'), t('shell.integration.bothFormats')],
    bigEndian: ['Intel', 'Motorola'],
  };
  return (
    <div
      className="workflow-page stage-wide integration-view"
      aria-label={t('shell.integration.workspace')}
    >
      <div className="section-header">
        <div>
          <p className="eyebrow">{t('shell.integration.eyebrow')}</p>
          <div className="kv-label-row">
            <h2>{t('shell.document.integration')}</h2>
            <HelpHint
              label={t('shell.integration.requiredHelpLabel')}
              content={t('shell.integration.required')}
              testId="integration-required-help"
            />
          </div>
          <p role="status">
            {busy ? t('shell.busy', { operation: text(controller.busy) }) : text(notice)}
          </p>
        </div>
        <div className="section-actions">
          <button onClick={inspect} disabled={busy || locked || !native || changed}>
            {t('action.validate')}
          </button>
          <button onClick={reopen} disabled={busy || locked || !native}>
            {t('shell.integration.reopen')}
          </button>
        </div>
      </div>
      {issues.length > 0 && (
        <div className="inspector-block" role="alert">
          <h3>{t('shell.integration.blockers')}</h3>
          {issues.map((issue, index) => (
            <div key={`${issue.code}-${index}`}>
              <strong>
                {issue.code} · {t(`shell.integration.category.${issue.category}`)}
              </strong>
              <p>{text(issue.message)}</p>
              <p className="mono path-text">
                {displayPath(issue.file ?? '')} {issue.object}
              </p>
              <p>{text(issue.remedy)}</p>
            </div>
          ))}
        </div>
      )}
      {inspection?.layers && (
        <>
          <VariantEditor
            key={JSON.stringify([workspace.name, inspection.layers.base])}
            preview={controller.previewVariantSelection}
            layers={inspection.layers}
            draft={controller.variantSelection}
            disabled={locked}
            update={(next) => {
              controller.setVariantSelection(next);
              onDraftChange(next !== null);
              setPreview(null);
            }}
          />
          <div className="section-actions">
            <button onClick={apply} disabled={locked || !changed}>
              {t('action.apply')}
            </button>
            <button
              onClick={() => {
                setNumericSettingDrafts({});
                restoreIntegrationDraft();
              }}
              disabled={locked || !changed}
            >
              {t('action.revert')}
            </button>
            <button
              onClick={() => void controller.saveDirect?.()}
              disabled={
                locked || changed || (!workspace.dirty && !controller.integrationSavePending)
              }
            >
              {t('action.save')}
            </button>
            <button
              onClick={showPreview}
              disabled={
                locked || changed || (!workspace.dirty && !controller.integrationSavePending)
              }
            >
              {t('action.previewSave')}
            </button>
          </div>
        </>
      )}
      {plan && (
        <>
          <div className="inspector-block">
            <h3>{t('shell.integration.roles')}</h3>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>{t('shell.integration.source')}</th>
                    <th>{t('shell.integration.actualRoles')}</th>
                  </tr>
                </thead>
                <tbody>
                  {plan.sources.map((source) => (
                    <tr key={source.logicalPath}>
                      <td className="mono">{source.logicalPath}</td>
                      <td>
                        {source.roles
                          .map((role) => (roleNames[role] ? t(roleNames[role]) : role))
                          .join(t('shell.listSeparator'))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          {plan.composition && (
            <div className="inspector-block">
              <p>{t('shell.integration.compositionReadOnly')}</p>
              {plan.composition.components.map((item) => (
                <p className="mono path-text" key={item.instance}>
                  {item.component} · {item.instance}
                </p>
              ))}
            </div>
          )}
          {planned !== null && !inspection?.layers && (
            <div className="inspector-block integration-params">
              <h3>{t('shell.integration.parameters')}</h3>
              <div className="integration-signal-list">
                {plan.signals.map((signal) => {
                  const shortName = labelFromPath(signal.port);
                  const canIdLabel = signal.receive
                    ? t('shell.integration.receiveId')
                    : t('shell.integration.transmitId');
                  const values = {
                    extended: signal.extended,
                    fd: signal.fd,
                    ...(signal.receive ? { dual: signal.acceptsFd } : {}),
                    bitLength: signal.bitLength,
                    startBit: signal.startBit,
                    bigEndian: signal.bigEndian,
                    frameLength: signal.dlc,
                    pduLength: signal.pduLength,
                  };
                  return (
                    <section
                      className="integration-signal-card"
                      key={signal.port}
                      aria-label={signal.port}
                    >
                      <header className="integration-signal-head">
                        <span className={`dir-badge ${signal.receive ? 'rx' : 'tx'}`}>
                          {signal.receive ? 'RX' : 'TX'}
                        </span>
                        <strong className="integration-signal-name" title={shortName}>
                          {shortName}
                        </strong>
                        {signal.port !== shortName && (
                          <span className="integration-signal-path mono" title={signal.port}>
                            {signal.port}
                          </span>
                        )}
                      </header>
                      <div className="integration-fields integration-signal-fields">
                        <label className="field">
                          <span className="integration-field-title" title={canIdLabel}>
                            {canIdLabel}
                          </span>
                          <input
                            className="mono"
                            value={ids[signal.port] ?? ''}
                            onChange={(event) => {
                              const next = { ...ids, [signal.port]: event.target.value };
                              setIds(next);
                              updateDirty({ numericIds: next });
                            }}
                            disabled={busy || locked}
                          />
                        </label>
                        {(Object.keys(values) as (keyof typeof values)[]).map((field) => {
                          const settingKey = `${signal.port}::${field}`;
                          const baselineText = String(values[field]);
                          const committedDraft = controller.signalDrafts[signal.port]?.[field];
                          const transient =
                            committedDraft === undefined
                              ? numericSettingDrafts[settingKey]
                              : undefined;
                          const value =
                            committedDraft ??
                            (transient && transient.baseline === baselineText
                              ? transient.typed
                              : baselineText);
                          const fieldLabel = t(`shell.integration.${field}`);
                          const update = (next: string) => {
                            const drafts = { ...controller.signalDrafts };
                            const row = { ...drafts[signal.port] };
                            const isNumericSetting =
                              field === 'bitLength' ||
                              field === 'startBit' ||
                              field === 'frameLength' ||
                              field === 'pduLength';
                            const unchanged = isNumericSetting
                              ? isEquivalentDecimalInt(next, Number(values[field]))
                              : next === baselineText;
                            if (unchanged) {
                              delete row[field];
                              if (isNumericSetting && next !== baselineText) {
                                setNumericSettingDrafts((prev) => ({
                                  ...prev,
                                  [settingKey]: { baseline: baselineText, typed: next },
                                }));
                              } else {
                                clearNumericSettingDraft(settingKey);
                              }
                            } else {
                              clearNumericSettingDraft(settingKey);
                              row[field] = next;
                            }
                            if (Object.keys(row).length) drafts[signal.port] = row;
                            else delete drafts[signal.port];
                            controller.setSignalDrafts(drafts);
                            updateDirty({ settings: drafts });
                          };
                          return (
                            <label className="field" key={field}>
                              <span className="integration-field-title" title={fieldLabel}>
                                {fieldLabel}
                              </span>
                              {field === 'extended' ||
                              field === 'fd' ||
                              field === 'dual' ||
                              field === 'bigEndian' ? (
                                <SelectField
                                  ariaLabel={fieldLabel}
                                  disabled={locked}
                                  value={value}
                                  onValueChange={update}
                                  options={[
                                    { value: 'false', label: choices[field][0] },
                                    { value: 'true', label: choices[field][1] },
                                  ]}
                                />
                              ) : (
                                <input
                                  className="mono"
                                  disabled={locked}
                                  inputMode="numeric"
                                  value={value}
                                  onBlur={() => clearNumericSettingDraft(settingKey)}
                                  onKeyDown={(event) => {
                                    if (
                                      event.key === 'Escape' &&
                                      !event.nativeEvent.isComposing &&
                                      settingKey in numericSettingDrafts
                                    ) {
                                      event.preventDefault();
                                      event.stopPropagation();
                                      clearNumericSettingDraft(settingKey);
                                    }
                                  }}
                                  onChange={(event) => update(event.target.value)}
                                />
                              )}
                            </label>
                          );
                        })}
                      </div>
                    </section>
                  );
                })}
              </div>
              <div className="integration-period-row">
                <label className="field">
                  <span className="integration-field-title" title={t('shell.integration.period')}>
                    {t('shell.integration.period')}
                  </span>
                  <input
                    className="mono"
                    value={period}
                    onChange={(event) => {
                      setPeriod(event.target.value);
                      updateDirty({ periodText: event.target.value });
                    }}
                    disabled={busy || locked}
                    inputMode="numeric"
                  />
                </label>
              </div>
              {connections.length > 0 && (
                <Disclosure
                  variant="inline"
                  className="integration-connections"
                  label={t('shell.integration.connections')}
                >
                  <div className="integration-fields integration-connection-fields">
                    {connections.map((binding) => {
                      const same = (item: { object: string; definition: string }) =>
                        item.object === binding.object && item.definition === binding.definition;
                      const value =
                        controller.connectionDrafts.find(same)?.target ?? binding.current;
                      const definitionLabel = binding.definition.startsWith('/')
                        ? (binding.definition.split('/').at(-1) ?? binding.definition)
                        : t(`shell.integration.${binding.definition}`);
                      return (
                        <label
                          className="field"
                          key={JSON.stringify([binding.object, binding.definition])}
                        >
                          <span className="integration-field-title" title={definitionLabel}>
                            {definitionLabel}
                          </span>{' '}
                          <span className="integration-field-sub mono" title={binding.object}>
                            {binding.object}
                          </span>
                          <SelectField
                            ariaLabel={`${definitionLabel} ${binding.object}`}
                            disabled={locked}
                            value={value}
                            onValueChange={(next) => {
                              const drafts = controller.connectionDrafts.filter(
                                (item) => !same(item),
                              );
                              if (next !== binding.current)
                                drafts.push({
                                  object: binding.object,
                                  definition: binding.definition,
                                  target: next,
                                });
                              controller.setConnectionDrafts(drafts);
                              updateDirty({ connections: drafts });
                            }}
                            options={binding.options.map((option) => ({
                              value: option,
                              label: option,
                            }))}
                          />
                        </label>
                      );
                    })}
                  </div>
                </Disclosure>
              )}
              {plan.diagnostic && (
                <p className="integration-diagnostic-summary mono">
                  {t('shell.integration.diagnostic', {
                    request: formatHexIdentifier(
                      plan.diagnostic.requestCanId,
                      plan.diagnostic.requestExtended ? 8 : 3,
                    ),
                    response: formatHexIdentifier(
                      plan.diagnostic.responseCanId,
                      plan.diagnostic.responseExtended ? 8 : 3,
                    ),
                    did: plan.diagnostic.did.toString(16).toUpperCase().padStart(4, '0'),
                  })}
                </p>
              )}
              <div className="section-actions">
                <button
                  className="primary-button"
                  onClick={apply}
                  disabled={busy || locked || !changed}
                >
                  {t('action.apply')}
                </button>
                <button
                  onClick={() => {
                    setNumericSettingDrafts({});
                    restoreIntegrationDraft();
                  }}
                  disabled={busy || locked || !changed}
                >
                  {t('action.revert')}
                </button>
                <button
                  onClick={() => void controller.saveDirect?.()}
                  disabled={
                    busy ||
                    locked ||
                    changed ||
                    (!workspace.dirty && !controller.integrationSavePending)
                  }
                >
                  {t('action.save')}
                </button>
                <button
                  onClick={showPreview}
                  disabled={
                    busy ||
                    locked ||
                    changed ||
                    (!workspace.dirty && !controller.integrationSavePending)
                  }
                >
                  {t('action.previewSave')}
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
