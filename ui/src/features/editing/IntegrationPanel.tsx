import { useState } from 'react';
import { VariantEditor } from './VariantEditor';
import type { Workbench } from '../../app/useWorkbench';
import { useLocale, type I18nKey } from '../../i18n';
import type { DiagnosticCategory } from '../../ipc/bindings';
import { displayPath } from '../../pathDisplay';
import { Disclosure, HelpHint } from '../../shared/ui/Primitives';
import { SelectField } from '../../shared/ui/SelectField';
import { Badge, Banner, Button, Card, PageHeader, Section } from '../../shared/ui';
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

const INTEGRATION_CATEGORY_KEY: Record<DiagnosticCategory, I18nKey> = {
  input: 'shell.integration.category.input',
  unsupported: 'shell.integration.category.unsupported',
  dependency: 'shell.integration.category.dependency',
  tool: 'shell.integration.category.tool',
};

type IntegrationSignalField =
  'extended' | 'fd' | 'dual' | 'bitLength' | 'startBit' | 'bigEndian' | 'frameLength' | 'pduLength';

const INTEGRATION_SIGNAL_FIELD_KEY: Record<IntegrationSignalField, I18nKey> = {
  extended: 'shell.integration.extended',
  fd: 'shell.integration.fd',
  dual: 'shell.integration.dual',
  bitLength: 'shell.integration.bitLength',
  startBit: 'shell.integration.startBit',
  bigEndian: 'shell.integration.bigEndian',
  frameLength: 'shell.integration.frameLength',
  pduLength: 'shell.integration.pduLength',
};

const INTEGRATION_CONNECTION_DEFINITION_KEY: Partial<Record<string, I18nKey>> = {
  frameFormat: 'shell.integration.frameFormat',
  wireLength: 'shell.integration.wireLength',
  minimumLength: 'shell.integration.minimumLength',
};

const roleNames: Partial<Record<string, I18nKey>> = {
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
  const lockedReason = busy
    ? t('shell.busy', { operation: text(controller.busy) })
    : controller.updateInstalling
      ? t('activity.installUpdate')
      : undefined;
  const validateDisabledReason =
    lockedReason ??
    (!native ? t('shell.reason.desktop') : changed ? t('editor.container.unapplied') : undefined);
  const reopenDisabledReason = lockedReason ?? (!native ? t('shell.reason.desktop') : undefined);
  const draftActionReason =
    lockedReason ?? (!changed ? t('shell.app.noPendingChanges') : undefined);
  const saveActionReason =
    lockedReason ??
    (changed
      ? t('editor.container.unapplied')
      : !workspace.dirty && !controller.integrationSavePending
        ? t('shell.app.noPendingChanges')
        : undefined);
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
      <PageHeader
        as="h2"
        className="section-header"
        title={t('shell.document.integration')}
        meta={
          <HelpHint
            label={t('shell.integration.requiredHelpLabel')}
            content={t('shell.integration.required')}
            testId="integration-required-help"
          />
        }
        actions={
          <div className="section-actions">
            <Button
              variant="secondary"
              size="sm"
              onClick={inspect}
              disabled={busy || locked || !native || changed}
              disabledReason={validateDisabledReason}
            >
              {t('action.validate')}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={reopen}
              disabled={busy || locked || !native}
              disabledReason={reopenDisabledReason}
            >
              {t('shell.integration.reopen')}
            </Button>
          </div>
        }
      />
      <p role="status">
        {busy ? t('shell.busy', { operation: text(controller.busy) }) : text(notice)}
      </p>
      {issues.length > 0 && (
        <Banner tone="error" className="inspector-block">
          <h3>{t('shell.integration.blockers')}</h3>
          {issues.map((issue, index) => (
            <div key={`${issue.code}-${index}`}>
              <strong>
                {issue.code} · {t(INTEGRATION_CATEGORY_KEY[issue.category])}
              </strong>
              <p>{text(issue.message)}</p>
              <p className="mono path-text">
                {displayPath(issue.file ?? '')} {issue.object}
              </p>
              <p>{text(issue.remedy)}</p>
            </div>
          ))}
        </Banner>
      )}
      {inspection?.layers && (
        <>
          <VariantEditor
            key={JSON.stringify([workspace.name, inspection.layers.base])}
            preview={controller.previewVariantSelection}
            layers={inspection.layers}
            draft={controller.variantSelection}
            disabled={locked}
            disabledReason={lockedReason}
            update={(next) => {
              controller.setVariantSelection(next);
              onDraftChange(next !== null);
              setPreview(null);
            }}
          />
          <div className="section-actions">
            <Button
              variant="primary"
              className="primary-button"
              onClick={apply}
              disabled={locked || !changed}
              disabledReason={draftActionReason}
            >
              {t('action.apply')}
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                setNumericSettingDrafts({});
                restoreIntegrationDraft();
              }}
              disabled={locked || !changed}
              disabledReason={draftActionReason}
            >
              {t('action.revert')}
            </Button>
            <Button
              variant="secondary"
              onClick={() => void controller.saveDirect?.()}
              disabled={
                locked || changed || (!workspace.dirty && !controller.integrationSavePending)
              }
              disabledReason={saveActionReason}
            >
              {t('action.save')}
            </Button>
            <Button
              variant="secondary"
              onClick={showPreview}
              disabled={
                locked || changed || (!workspace.dirty && !controller.integrationSavePending)
              }
              disabledReason={saveActionReason}
            >
              {t('action.previewSave')}
            </Button>
          </div>
        </>
      )}
      {plan && (
        <>
          <Section className="inspector-block">
            <h3>{t('shell.integration.roles')}</h3>
            <div className="table-wrap" data-allow-hscroll="true">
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
          </Section>
          {plan.composition && (
            <Section className="inspector-block">
              <p>{t('shell.integration.compositionReadOnly')}</p>
              {plan.composition.components.map((item) => (
                <p className="mono path-text" key={item.instance}>
                  {item.component} · {item.instance}
                </p>
              ))}
            </Section>
          )}
          {planned !== null && !inspection?.layers && (
            <Section className="inspector-block integration-params">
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
                    <Card
                      className="integration-signal-card"
                      key={signal.port}
                      role="region"
                      aria-label={signal.port}
                    >
                      <header className="integration-signal-head">
                        <Badge
                          tone={signal.receive ? 'rx' : 'tx'}
                          className={`dir-badge ${signal.receive ? 'rx' : 'tx'}`}
                          data-direction={signal.receive ? 'rx' : 'tx'}
                        >
                          {signal.receive ? 'RX' : 'TX'}
                        </Badge>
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
                          const fieldLabel = t(INTEGRATION_SIGNAL_FIELD_KEY[field]);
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
                    </Card>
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
                      const definitionKey =
                        INTEGRATION_CONNECTION_DEFINITION_KEY[binding.definition];
                      const definitionLabel = binding.definition.startsWith('/')
                        ? (binding.definition.split('/').at(-1) ?? binding.definition)
                        : definitionKey
                          ? t(definitionKey)
                          : binding.definition;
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
                <Button
                  variant="primary"
                  className="primary-button"
                  onClick={apply}
                  disabled={busy || locked || !changed}
                  disabledReason={draftActionReason}
                >
                  {t('action.apply')}
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => {
                    setNumericSettingDrafts({});
                    restoreIntegrationDraft();
                  }}
                  disabled={busy || locked || !changed}
                  disabledReason={draftActionReason}
                >
                  {t('action.revert')}
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => void controller.saveDirect?.()}
                  disabled={
                    busy ||
                    locked ||
                    changed ||
                    (!workspace.dirty && !controller.integrationSavePending)
                  }
                  disabledReason={saveActionReason}
                >
                  {t('action.save')}
                </Button>
                <Button
                  variant="secondary"
                  onClick={showPreview}
                  disabled={
                    busy ||
                    locked ||
                    changed ||
                    (!workspace.dirty && !controller.integrationSavePending)
                  }
                  disabledReason={saveActionReason}
                >
                  {t('action.previewSave')}
                </Button>
              </div>
            </Section>
          )}
        </>
      )}
    </div>
  );
}
