import { useRef } from 'react';
import { editorValueKindKeys } from '../../i18n/editors';
import { useLocale } from '../../i18n';
import type { Workbench } from '../../app/useWorkbench';
import { SelectField } from '../../shared/ui/SelectField';
import { Button, Section } from '../../shared/ui';
import {
  creationExistingTargets,
  indexProjection,
  parentInstanceDefinitionOptions,
  resolveCreationTemplate,
} from '../views/model';
import type {
  ConfigurationChange,
  DefinitionDescriptor,
  InstanceDefinitionOption,
  ObjectProjection,
  ObjectRef,
  ReferenceState,
  ValueState,
} from '../../ipc/types';

type StructureEditorView = Workbench;

type Creation = Extract<ConfigurationChange, { op: 'create-instance' }>;

export function StructureEditor({
  controller: c,
  object,
}: {
  controller: StructureEditorView;
  object: ObjectProjection;
}) {
  const { t, text } = useLocale();
  const suppressCloseFocusKeyRef = useRef<string | null>(null);
  const lookup = indexProjection(c.projection);
  const options = parentInstanceDefinitionOptions(c.projection, object.objectId);
  const creations = c.changes.filter(
    (change): change is Creation => change.op === 'create-instance',
  );
  const blockedReason = text(c.actionReason('prepare-change'));
  const blocked = Boolean(blockedReason);
  function rootOption(
    creation: Creation,
    seen = new Set<string>(),
  ): InstanceDefinitionOption | undefined {
    if (seen.has(creation.changeId)) return undefined;
    seen.add(creation.changeId);
    const parent = creation.parent;
    if (parent.kind === 'existing')
      return parentInstanceDefinitionOptions(c.projection, parent.objectId).find(
        (item) => item.definition.definitionId === creation.definitionId,
      );
    const owner = creations.find((item) => item.changeId === parent.changeId);
    return owner ? rootOption(owner, seen) : undefined;
  }
  function proposedPath(target: ObjectRef, seen = new Set<string>()): string | null {
    if (target.kind === 'existing') return lookup.objectById.get(target.objectId)?.path ?? null;
    if (seen.has(target.changeId)) return null;
    seen.add(target.changeId);
    const creation = creations.find((item) => item.changeId === target.changeId);
    if (!creation?.shortName) return null;
    const parent = proposedPath(creation.parent, seen);
    return parent ? `${parent}/${creation.shortName}` : null;
  }
  function addCreation(definitionId: string, parent: ObjectRef, sourceId: string): boolean {
    const changeId = crypto.randomUUID();
    const staged = c.stageChange({
      op: 'create-instance',
      changeId,
      parent,
      sourceId,
      definitionId,
      shortName: '',
    });
    if (staged !== false) {
      c.requestInspectorFocus?.({ kind: 'creation', changeId, objectId: object.objectId });
      return true;
    }
    return false;
  }
  function stageField(
    creation: Creation,
    descriptor: DefinitionDescriptor,
    value: ValueState | ReferenceState,
  ) {
    const previous = c.changes.find(
      (change) =>
        (change.op === 'set-value' || change.op === 'set-reference') &&
        change.field.kind === 'new' &&
        change.field.object.kind === 'created' &&
        change.field.object.changeId === creation.changeId &&
        change.field.definitionId === descriptor.definitionId,
    );
    const entryKey =
      previous &&
      (previous.op === 'set-value' || previous.op === 'set-reference') &&
      previous.field.kind === 'new'
        ? previous.field.entryKey
        : crypto.randomUUID();
    const field = {
      kind: 'new' as const,
      object: { kind: 'created' as const, changeId: creation.changeId },
      definitionId: descriptor.definitionId,
      entryKey,
    };
    if (descriptor.kind === 'reference')
      c.stageChange({
        op: 'set-reference',
        changeId: previous?.changeId ?? crypto.randomUUID(),
        field,
        expected: { state: 'absent' },
        value: value as ReferenceState,
      });
    else
      c.stageChange({
        op: 'set-value',
        changeId: previous?.changeId ?? crypto.randomUUID(),
        field,
        expected: { state: 'absent' },
        value: value as ValueState,
      });
  }
  if (!options.length && !creations.length) return null;
  return (
    <section className="structure-editor">
      {options.length ? (
        <label>
          {t('editor.structure.create')}
          <SelectField
            ariaLabel={t('editor.structure.create')}
            value=""
            disabled={blocked || !object.writable}
            onValueChange={(next) => {
              if (
                next &&
                addCreation(next, { kind: 'existing', objectId: object.objectId }, object.sourceId)
              ) {
                suppressCloseFocusKeyRef.current = 'root';
              }
            }}
            onCloseAutoFocus={(event) => {
              if (suppressCloseFocusKeyRef.current === 'root') {
                suppressCloseFocusKeyRef.current = null;
                event.preventDefault();
              }
            }}
            options={[
              { value: '', label: t('editor.structure.chooseDefinition') },
              ...options.map((option) => ({
                value: option.definition.definitionId,
                disabled: !option.definition.writable,
                label: `${option.definition.definitionId} · ${option.definition.lowerMultiplicity}–${
                  option.definition.upperMultiplicity ?? t('editor.common.unlimited')
                }${option.definition.reason ? ` · ${text(option.definition.reason)}` : ''}`,
              })),
            ]}
          />
        </label>
      ) : null}
      {creations.map((creation) => {
        const root = rootOption(creation);
        const option = resolveCreationTemplate(c.projection, creation.definitionId, root);
        return (
          <Section key={creation.changeId} className="pending-creation">
            <h3>
              {t('editor.structure.pendingCreation', {
                name: creation.definitionId.split('/').pop() ?? creation.definitionId,
              })}
            </h3>
            <label>
              SHORT-NAME
              <input
                data-creation-id={creation.changeId}
                value={creation.shortName}
                disabled={blocked}
                onChange={(event) => c.stageChange({ ...creation, shortName: event.target.value })}
              />
            </label>
            <p className="mono path-text">
              {t('editor.structure.pendingPath')}{' '}
              {proposedPath({ kind: 'created', changeId: creation.changeId }) ??
                t('editor.structure.needName')}
            </p>
            {option?.fields.map((descriptor) => {
              const change = c.changes.find(
                (item) =>
                  (item.op === 'set-value' || item.op === 'set-reference') &&
                  item.field.kind === 'new' &&
                  item.field.object.kind === 'created' &&
                  item.field.object.changeId === creation.changeId &&
                  item.field.definitionId === descriptor.definitionId,
              );
              const state =
                change?.op === 'set-value' ? change.value : { state: 'absent' as const };
              const lexeme = state.state === 'explicit' ? state.value.lexeme : '';
              const references = option.referenceOptions.find(
                (item) => item.fieldDefinitionId === descriptor.definitionId,
              );
              const existingTargets = creationExistingTargets(
                c.projection,
                option,
                descriptor.definitionId,
              );
              const candidates: {
                key: string;
                value: Extract<ReferenceState, { state: 'explicit' }>;
                label: string;
              }[] = [];
              for (const target of existingTargets)
                candidates.push({
                  key: `existing:${target.targetId}:${target.dest}`,
                  value: {
                    state: 'explicit',
                    rawPath: target.path,
                    dest: target.dest,
                    target: { kind: 'existing', objectId: target.targetId },
                  },
                  label: `${target.path} · ${target.dest}`,
                });
              for (const target of creations) {
                const rawPath = proposedPath({ kind: 'created', changeId: target.changeId });
                if (!rawPath) continue;
                for (const permitted of references?.createdTargets ?? []) {
                  if (permitted.definitionId !== target.definitionId) continue;
                  candidates.push({
                    key: `created:${target.changeId}:${permitted.dest}`,
                    value: {
                      state: 'explicit',
                      rawPath,
                      dest: permitted.dest,
                      target: { kind: 'created', changeId: target.changeId },
                    },
                    label: t('editor.structure.createdTarget', {
                      path: rawPath,
                      dest: permitted.dest,
                    }),
                  });
                }
              }
              const selectedReference =
                change?.op === 'set-reference' && change.value.state === 'explicit'
                  ? change.value
                  : null;
              let selectedKey = '';
              if (selectedReference?.target?.kind === 'existing')
                selectedKey = `existing:${selectedReference.target.objectId}:${selectedReference.dest}`;
              else if (selectedReference?.target?.kind === 'created')
                selectedKey = `created:${selectedReference.target.changeId}:${selectedReference.dest}`;
              const selectedCandidate = candidates.find(
                (candidate) => candidate.key === selectedKey,
              );
              return (
                <div className="descriptor-field" key={descriptor.definitionId}>
                  <label htmlFor={`new-field-${creation.changeId}-${descriptor.definitionId}`}>
                    {descriptor.definitionId.split('#').pop()?.split('/').pop()}{' '}
                    <small>
                      {t('editor.structure.requiredField', {
                        kind: descriptor.kind
                          ? t(editorValueKindKeys[descriptor.kind])
                          : descriptor.elementKind,
                        count: descriptor.lowerMultiplicity,
                        unit: descriptor.unit,
                      })}
                    </small>
                  </label>
                  {!descriptor.writable ? (
                    <p>{text(descriptor.reason ?? '')}</p>
                  ) : descriptor.kind === 'reference' ? (
                    <>
                      <SelectField
                        id={`new-field-${creation.changeId}-${descriptor.definitionId}`}
                        ariaLabel={
                          descriptor.definitionId.split('#').pop()?.split('/').pop() ??
                          t('editor.structure.chooseReference')
                        }
                        value={selectedKey}
                        disabled={blocked || !references}
                        onValueChange={(next) => {
                          const candidate = candidates.find((item) => item.key === next);
                          if (candidate) stageField(creation, descriptor, candidate.value);
                        }}
                        options={[
                          { value: '', label: t('editor.structure.chooseReference') },
                          ...candidates.map((candidate) => ({
                            value: candidate.key,
                            label: candidate.label,
                          })),
                        ]}
                      />
                      {selectedReference ? (
                        <p className="mono path-text">
                          {t('editor.structure.draftReference', {
                            path: selectedReference.rawPath,
                            dest: selectedReference.dest,
                          })}
                        </p>
                      ) : null}
                      {selectedCandidate &&
                      selectedReference &&
                      selectedCandidate.value.rawPath !== selectedReference.rawPath ? (
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={blocked}
                          disabledReason={blockedReason || undefined}
                          onClick={() => stageField(creation, descriptor, selectedCandidate.value)}
                        >
                          {t('editor.structure.updatePath')}
                        </Button>
                      ) : null}
                      <p className="field-help" data-copy-role="help-detail">
                        {t('editor.structure.referenceHelp')}
                      </p>
                    </>
                  ) : descriptor.kind === 'boolean' || descriptor.enumeration.length ? (
                    <SelectField
                      id={`new-field-${creation.changeId}-${descriptor.definitionId}`}
                      ariaLabel={
                        descriptor.definitionId.split('#').pop()?.split('/').pop() ??
                        t('editor.common.unset')
                      }
                      value={lexeme}
                      disabled={blocked}
                      onValueChange={(next) =>
                        stageField(
                          creation,
                          descriptor,
                          next
                            ? {
                                state: 'explicit',
                                value: { kind: descriptor.kind!, lexeme: next },
                              }
                            : { state: 'absent' },
                        )
                      }
                      options={[
                        { value: '', label: t('editor.common.unset') },
                        ...(descriptor.kind === 'boolean'
                          ? ['true', 'false']
                          : descriptor.enumeration
                        ).map((entry) => ({ value: entry, label: entry })),
                      ]}
                    />
                  ) : (
                    <input
                      id={`new-field-${creation.changeId}-${descriptor.definitionId}`}
                      className={
                        descriptor.kind === 'integer' || descriptor.kind === 'float'
                          ? 'mono'
                          : undefined
                      }
                      value={lexeme}
                      disabled={blocked}
                      onChange={(event) =>
                        stageField(creation, descriptor, {
                          state: 'explicit',
                          value: { kind: descriptor.kind!, lexeme: event.target.value },
                        })
                      }
                    />
                  )}
                  <p className="field-help" data-copy-role="data">
                    {descriptor.minimum !== null || descriptor.maximum !== null
                      ? t('editor.structure.range', {
                          minimum: descriptor.minimum ?? t('editor.common.unlimited'),
                          maximum: descriptor.maximum ?? t('editor.common.unlimited'),
                        })
                      : ''}
                    {descriptor.defaultValue
                      ? t('editor.structure.default', {
                          value: descriptor.defaultValue.lexeme,
                        })
                      : t('editor.structure.noDefault')}
                  </p>
                  {descriptor.defaultValue && descriptor.writable ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={blocked}
                      disabledReason={blockedReason || undefined}
                      onClick={() =>
                        stageField(creation, descriptor, {
                          state: 'explicit',
                          value: descriptor.defaultValue!,
                        })
                      }
                    >
                      {t('editor.objects.useDefault')}
                    </Button>
                  ) : null}
                  {change ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={blocked}
                      disabledReason={blockedReason || undefined}
                      onClick={() => stageField(creation, descriptor, { state: 'absent' })}
                    >
                      {t('editor.structure.cancelValue')}
                    </Button>
                  ) : null}
                </div>
              );
            })}
            {option?.children.length ? (
              <label>
                {t('editor.structure.children')}
                <SelectField
                  ariaLabel={t('editor.structure.children')}
                  value=""
                  disabled={blocked}
                  onValueChange={(next) => {
                    if (
                      next &&
                      addCreation(
                        next,
                        { kind: 'created', changeId: creation.changeId },
                        creation.sourceId,
                      )
                    ) {
                      suppressCloseFocusKeyRef.current = creation.changeId;
                    }
                  }}
                  onCloseAutoFocus={(event) => {
                    if (suppressCloseFocusKeyRef.current === creation.changeId) {
                      suppressCloseFocusKeyRef.current = null;
                      event.preventDefault();
                    }
                  }}
                  options={[
                    { value: '', label: t('editor.structure.chooseChild') },
                    ...option.children.map((child) => ({
                      value: child.definitionId,
                      disabled: !child.writable,
                      label: t('editor.structure.childRequired', {
                        definition: child.definitionId,
                        count: child.lowerMultiplicity,
                      }),
                    })),
                  ]}
                />
              </label>
            ) : null}
            {!option ? <p className="error-text">{t('editor.structure.missingOption')}</p> : null}
          </Section>
        );
      })}
    </section>
  );
}
