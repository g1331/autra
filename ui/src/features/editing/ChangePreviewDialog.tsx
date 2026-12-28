import { Fragment } from 'react';
import type { useLocale } from '../../i18n';
import type { Workbench } from '../../app/useWorkbench';
import type { ConfigurationChange, FieldDescriptor } from '../../ipc/types';
import { Dialog } from '../../shared/ui/Dialog';
import { CopyInline, Disclosure, KeyValueList, KeyValueRow } from '../../shared/ui/Primitives';
import { Badge, Button } from '../../shared/ui';
import { editorScopeKeys } from '../../i18n/editors';
import { fieldName } from './batchEditing';
import { formatChangeImpactValue } from './changePreviewFormat';

/** Inserts line-break opportunities after `/` so long ARXML paths wrap cleanly without splitting identifiers mid-word. */
function renderBreakablePath(value: string) {
  if (!value.includes('/')) return value;
  const parts = value.split('/');
  return parts.map((part, index) => (
    <Fragment key={index}>
      {index > 0 ? (
        <>
          /<wbr />
        </>
      ) : null}
      {part}
    </Fragment>
  ));
}

export function renderChangePreview(
  c: Pick<
    Workbench,
    | 'applyChanges'
    | 'busy'
    | 'cancelChangePreview'
    | 'cancelOperation'
    | 'changePreview'
    | 'notice'
    | 'preparedChangeSet'
  > &
    Partial<Pick<Workbench, 'projection'>>,
  locale: ReturnType<typeof useLocale>,
) {
  const { t, text } = locale;
  const busy = { busy: c.busy, onCancelBusy: c.cancelOperation };
  if (c.changePreview) {
    const preview = c.changePreview;
    const fieldsById = new Map<string, FieldDescriptor>();
    for (const field of c.projection?.fields ?? []) {
      fieldsById.set(field.fieldId, field);
    }
    const changesById = new Map<string, ConfigurationChange>();
    for (const change of c.preparedChangeSet?.changes ?? []) {
      changesById.set(change.changeId, change);
    }

    const resolveImpactMeta = (impact: (typeof preview.impacts)[number]) => {
      const prepared = changesById.get(impact.changeId);
      let field = impact.fieldId ? fieldsById.get(impact.fieldId) : undefined;
      let paramDefinitionId: string | undefined = field?.definitionId;
      let paramLabel: string | null = field ? fieldName(field) : null;
      let isFieldImpact = impact.fieldId !== null;
      let isReferenceField = field?.kind === 'reference';

      if (!field && prepared && (prepared.op === 'set-value' || prepared.op === 'set-reference')) {
        isFieldImpact = true;
        isReferenceField = prepared.op === 'set-reference';
        if (prepared.field.kind === 'new') {
          paramDefinitionId = prepared.field.definitionId;
          paramLabel = fieldName({ definitionId: prepared.field.definitionId });
        } else {
          field = fieldsById.get(prepared.field.fieldId);
          if (field) {
            paramDefinitionId = field.definitionId;
            paramLabel = fieldName(field);
            isReferenceField = field.kind === 'reference';
          }
        }
      }

      return { field, paramDefinitionId, paramLabel, isFieldImpact, isReferenceField };
    };

    const changeIdEntries: { key: string; label: string; changeId: string }[] = [];
    const seenChangeIds = new Set<string>();
    for (const impact of preview.impacts) {
      const dedupeKey = `${impact.path}::${impact.changeId}`;
      if (seenChangeIds.has(dedupeKey)) continue;
      seenChangeIds.add(dedupeKey);
      const { paramLabel } = resolveImpactMeta(impact);
      changeIdEntries.push({
        key: dedupeKey,
        label: paramLabel ? `${impact.path} · ${paramLabel}` : impact.path,
        changeId: impact.changeId,
      });
    }

    return (
      <Dialog
        notice={c.notice}
        size="preview"
        className="change-preview-dialog"
        {...busy}
        title={t('workflow.batch.title')}
        onClose={() => c.cancelChangePreview()}
        footer={
          <>
            <span>{t('workflow.batch.count', { count: preview.impacts.length })}</span>
            <Button
              variant="secondary"
              disabled={Boolean(c.busy)}
              disabledReason={c.busy ? text(c.busy) : undefined}
              onClick={() => c.cancelChangePreview()}
            >
              {t('action.cancel')}
            </Button>
            <Button
              variant="primary"
              className="primary-button"
              disabled={Boolean(c.busy) || !c.preparedChangeSet}
              disabledReason={c.busy ? text(c.busy) : undefined}
              onClick={() => void c.applyChanges()}
            >
              {t('action.apply')}
            </Button>
          </>
        }
      >
        <div className="table-wrap">
          <table className="change-preview-table">
            <colgroup>
              <col className="col-change-object" />
              <col className="col-change-before" />
              <col className="col-change-after" />
              <col className="col-change-impact" />
            </colgroup>
            <thead>
              <tr>
                <th scope="col">{t('workflow.batch.objectChangeId')}</th>
                <th scope="col">{t('workflow.batch.before')}</th>
                <th scope="col">{t('workflow.batch.after')}</th>
                <th scope="col">{t('workflow.batch.impact')}</th>
              </tr>
            </thead>
            <tbody>
              {preview.impacts.map((impact, index) => {
                const { field, paramDefinitionId, paramLabel, isFieldImpact, isReferenceField } =
                  resolveImpactMeta(impact);
                const formatOptions = { isFieldImpact, isReferenceField };
                const before = formatChangeImpactValue(impact.before, field, t, formatOptions);
                const after = formatChangeImpactValue(impact.after, field, t, formatOptions);
                return (
                  <tr key={`${impact.changeId}-${index}`}>
                    <td className="change-impact-object-cell">
                      <span className="change-impact-path mono" title={impact.path}>
                        {renderBreakablePath(impact.path)}
                      </span>
                      {paramLabel ? (
                        <span className="change-impact-field" title={paramDefinitionId}>
                          {paramLabel}
                        </span>
                      ) : null}
                    </td>
                    <td>
                      <span
                        className={`change-impact-value mono${before.muted ? ' is-muted' : ''}${before.text.includes('/') ? ' is-path' : ''}`}
                        title={before.title ?? before.text}
                      >
                        {renderBreakablePath(before.text)}
                      </span>
                    </td>
                    <td>
                      <span
                        className={`change-impact-value mono${after.muted ? ' is-muted' : ''}${after.text.includes('/') ? ' is-path' : ''}`}
                        title={after.title ?? after.text}
                      >
                        {renderBreakablePath(after.text)}
                      </span>
                    </td>
                    <td className="change-impact-kind-cell">
                      <Badge
                        tone={impact.incoming ? 'warning' : 'neutral'}
                        className={`change-impact-badge${impact.incoming ? ' is-incoming' : ''}`}
                      >
                        {impact.incoming
                          ? t('workflow.batch.incoming')
                          : t('workflow.batch.explicit')}
                      </Badge>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {preview.diagnostics.map((issue, index) => (
          <p
            key={`${issue.code}-${index}`}
            className={issue.severity === 'error' ? 'error-text' : 'field-help'}
            data-copy-role="diagnostic"
          >
            {t(editorScopeKeys[issue.scope])} · {issue.code} · {text(issue.message)} ·{' '}
            {text(issue.remedy)}
          </p>
        ))}
        <div className="change-fingerprints" data-testid="change-preview-fingerprints">
          <Disclosure label={t('workflow.batch.technicalFingerprints')}>
            <KeyValueList>
              <KeyValueRow label={t('workflow.batch.inputFingerprintLabel')}>
                <CopyInline value={preview.inputFingerprint} />
              </KeyValueRow>
              <KeyValueRow label={t('workflow.batch.definitionFingerprintLabel')}>
                <CopyInline value={preview.definitionFingerprint} />
              </KeyValueRow>
              <KeyValueRow label={t('workflow.batch.confirmationRevisionLabel')}>
                <CopyInline value={preview.changeRevision} />
              </KeyValueRow>
            </KeyValueList>
            {changeIdEntries.length ? (
              <div className="change-fingerprint-ids">
                <p className="change-fingerprint-ids-title">
                  {t('workflow.batch.changeRecordIds')}
                </p>
                <KeyValueList>
                  {changeIdEntries.map((entry) => (
                    <KeyValueRow key={entry.key} label={renderBreakablePath(entry.label)}>
                      <CopyInline value={entry.changeId} />
                    </KeyValueRow>
                  ))}
                </KeyValueList>
              </div>
            ) : null}
          </Disclosure>
        </div>
      </Dialog>
    );
  }
  return null;
}
