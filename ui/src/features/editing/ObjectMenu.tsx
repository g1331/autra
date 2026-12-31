import { ContextMenu } from 'radix-ui';
import { ChevronsDownUp, ChevronsUpDown } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import type { ReactNode, SyntheticEvent } from 'react';
import { message, useLocale } from '../../i18n';
import type { Workbench } from '../../app/useWorkbench';
import { commandById } from '../../app/commands';
import type { InstanceDefinitionOption, ObjectProjection } from '../../ipc/types';
import { rememberDialogOpener, yieldDialogFocusReturn } from '../../shared/ui/Dialog';
import { iconSize } from '../../shared/ui/icons';
import { indexProjection, parentInstanceDefinitionOptions } from '../views/model';

type MenuController = Pick<
  Workbench,
  | 'projection'
  | 'changes'
  | 'activeObjectId'
  | 'objectSelection'
  | 'actionReason'
  | 'stageChange'
  | 'guardContext'
  | 'selectObject'
  | 'setInspectorTab'
  | 'commands'
> &
  Partial<Pick<Workbench, 'setInspectorVisible' | 'requestInspectorFocus' | 'updateInstalling'>>;

/** Atomic software components, whose user application code the workbench initializes. */
const isAtomicComponent = (object: ObjectProjection) =>
  /SW-COMPONENT-TYPE$/.test(object.kind) && object.kind !== 'COMPOSITION-SW-COMPONENT-TYPE';

export const definitionName = (definitionId: string) =>
  definitionId.split('/').pop() ?? definitionId;

/** Instances of a child definition under a parent, counting staged creations. */
export function childCount(
  c: Pick<Workbench, 'projection' | 'changes'>,
  parentId: string,
  definitionId: string,
) {
  const children = indexProjection(c.projection).childrenByParent.get(parentId) ?? [];
  let existing = 0;
  for (const child of children) {
    if (child.definitionId === definitionId) existing += 1;
  }
  let staged = 0;
  for (const change of c.changes) {
    if (
      change.op === 'create-instance' &&
      change.parent.kind === 'existing' &&
      change.parent.objectId === parentId &&
      change.definitionId === definitionId
    ) {
      staged += 1;
    }
  }
  return existing + staged;
}

/** Child definitions the definition allows under the object and whose multiplicity is not yet full. */
export function addableDefinitions(
  c: Pick<Workbench, 'projection' | 'changes'>,
  object: ObjectProjection,
): InstanceDefinitionOption[] {
  if (!object.writable) return [];
  return parentInstanceDefinitionOptions(c.projection, object.objectId).filter(
    (option) =>
      option.definition.writable &&
      (option.definition.upperMultiplicity === null ||
        childCount(c, object.objectId, option.definition.definitionId) <
          option.definition.upperMultiplicity),
  );
}

function openInspectorForTarget(
  c: MenuController,
  target:
    { kind: 'creation'; changeId: string; objectId: string } | { kind: 'rename'; objectId: string },
) {
  yieldDialogFocusReturn();
  if (typeof c.requestInspectorFocus === 'function') {
    c.requestInspectorFocus(target);
    return;
  }
  c.setInspectorTab('properties');
  c.setInspectorVisible?.(true);
}

/** Runs an action with the object current, through the draft guard when it is not. */
function onObject(c: MenuController, object: ObjectProjection, action: () => void) {
  if (c.activeObjectId === object.objectId && c.objectSelection.length <= 1) {
    action();
    return;
  }
  void c.guardContext(message('activity.chooseConfiguration'), async () => {
    const selected = await c.selectObject(object.objectId);
    if (selected === false) return;
    action();
  });
}

/** Stages a new child instance; its name is entered in the inspector's structure editor. */
export function addChild(
  c: MenuController,
  object: ObjectProjection,
  definitionId: string,
  options?: { onTransferFocus?: () => void },
) {
  if (c.actionReason('prepare-change') || c.updateInstalling) return;
  const changeId = crypto.randomUUID();
  const isCurrentSingle = c.activeObjectId === object.objectId && c.objectSelection.length <= 1;
  if (!isCurrentSingle) {
    options?.onTransferFocus?.();
  }
  onObject(c, object, () => {
    if (c.actionReason('prepare-change') || c.updateInstalling) return;
    const staged = c.stageChange({
      op: 'create-instance',
      changeId,
      parent: { kind: 'existing', objectId: object.objectId },
      sourceId: object.sourceId,
      definitionId,
      shortName: '',
    });
    if (staged === false) return;
    if (isCurrentSingle) {
      options?.onTransferFocus?.();
    }
    openInspectorForTarget(c, { kind: 'creation', changeId, objectId: object.objectId });
  });
}

export function removeObject(c: MenuController, object: ObjectProjection) {
  c.stageChange({
    op: 'remove-instance',
    changeId: object.objectId,
    object: { kind: 'existing', objectId: object.objectId },
    expectedShortName: object.shortName,
  });
}

export type TreeSubtreeContextActions = {
  canExpand: (treeKey: string) => boolean;
  canCollapse: (treeKey: string) => boolean;
  expandSubtree: (treeKey: string) => void;
  collapseSubtree: (treeKey: string) => void;
};

/** One menu owner for a tree, rather than global keyboard listeners per row. */
export function ObjectTreeContextMenu({
  controller,
  objects,
  subtreeActions,
  children,
}: {
  controller: MenuController | (() => MenuController);
  objects: ReadonlyMap<string, ObjectProjection> | null;
  subtreeActions?: TreeSubtreeContextActions | null;
  children: ReactNode;
}) {
  const { t } = useLocale();
  const suppressCloseFocusRef = useRef(false);
  const menuOpenRef = useRef(false);
  const [target, setTarget] = useState<{ objectId: string | null; treeKey: string | null }>({
    objectId: null,
    treeKey: null,
  });
  const [open, setOpen] = useState(false);
  function handleOpenChange(nextOpen: boolean) {
    menuOpenRef.current = nextOpen;
    if (nextOpen) {
      suppressCloseFocusRef.current = false;
    }
    setOpen(nextOpen);
  }
  const current = target.objectId ? (objects?.get(target.objectId) ?? null) : null;
  const hasObjectActions = Boolean(current && (current.writable || isAtomicComponent(current)));
  const canExpandBranch = Boolean(
    target.treeKey && objects !== null && subtreeActions?.canExpand(target.treeKey),
  );
  const canCollapseBranch = Boolean(
    target.treeKey && objects !== null && subtreeActions?.canCollapse(target.treeKey),
  );
  const hasBranchActions = canExpandBranch || canCollapseBranch;
  const available = hasObjectActions || hasBranchActions;
  if ((target.objectId !== null || target.treeKey !== null) && !available) {
    setTarget({ objectId: null, treeKey: null });
    setOpen(false);
  }
  function selectTarget(event: SyntheticEvent<HTMLElement>) {
    const row =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>('[data-tree-key], [data-object-id]')
        : null;
    const treeKey = row?.dataset.treeKey ?? null;
    const objectId = row?.dataset.objectId ?? null;
    const candidate = objectId ? (objects?.get(objectId) ?? null) : null;
    const nextObjectOk = Boolean(candidate && (candidate.writable || isAtomicComponent(candidate)));
    const nextBranchOk = Boolean(
      treeKey &&
      objects !== null &&
      subtreeActions &&
      (subtreeActions.canExpand(treeKey) || subtreeActions.canCollapse(treeKey)),
    );
    if (!nextObjectOk && !nextBranchOk) {
      event.preventDefault();
      menuOpenRef.current = false;
      suppressCloseFocusRef.current = false;
      setTarget({ objectId: null, treeKey: null });
      setOpen(false);
      return;
    }
    suppressCloseFocusRef.current = false;
    if (row) rememberDialogOpener(row);
    setTarget({
      objectId: nextObjectOk && candidate ? candidate.objectId : null,
      treeKey: nextBranchOk ? treeKey : null,
    });
  }
  return (
    <ContextMenu.Root open={open && available} onOpenChange={handleOpenChange}>
      <ContextMenu.Trigger
        asChild
        onContextMenuCapture={selectTarget}
        onPointerDownCapture={(event) => {
          if (event.pointerType !== 'mouse') selectTarget(event);
        }}
      >
        {children}
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content
          className="menu-popup"
          loop
          onCloseAutoFocus={(event) => {
            if (suppressCloseFocusRef.current) {
              suppressCloseFocusRef.current = false;
              event.preventDefault();
            }
          }}
        >
          {hasObjectActions && current ? (
            <ObjectMenuItems
              controller={controller}
              object={current}
              onTransferFocus={() => {
                if (menuOpenRef.current) {
                  suppressCloseFocusRef.current = true;
                }
              }}
            />
          ) : null}
          {hasObjectActions && hasBranchActions ? <ContextMenu.Separator /> : null}
          {hasBranchActions && target.treeKey && subtreeActions ? (
            <>
              {canExpandBranch ? (
                <ContextMenu.Item
                  className="menu-item"
                  data-testid="tree-menu-expand-branch"
                  onSelect={() => subtreeActions.expandSubtree(target.treeKey!)}
                >
                  <span className="menu-item-label">
                    <ChevronsUpDown size={iconSize.inline} aria-hidden="true" />
                    <span>{t('editor.tree.expandBranchAll')}</span>
                  </span>
                </ContextMenu.Item>
              ) : null}
              {canCollapseBranch ? (
                <ContextMenu.Item
                  className="menu-item"
                  data-testid="tree-menu-collapse-branch"
                  onSelect={() => subtreeActions.collapseSubtree(target.treeKey!)}
                >
                  <span className="menu-item-label">
                    <ChevronsDownUp size={iconSize.inline} aria-hidden="true" />
                    <span>{t('editor.tree.collapseBranchAll')}</span>
                  </span>
                </ContextMenu.Item>
              ) : null}
            </>
          ) : null}
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}

/** Unavailable items stay focusable with `aria-disabled` and the shared reason, as in the menubar. */
function ObjectMenuItems({
  controller,
  object,
  onTransferFocus,
}: {
  controller: MenuController | (() => MenuController);
  object: ObjectProjection;
  onTransferFocus?: () => void;
}) {
  // Mounted only while open, so a getter is read at opening time.
  const c = typeof controller === 'function' ? controller() : controller;
  const { t, text } = useLocale();
  const reasonId = useId();
  const reason = text(c.actionReason('prepare-change'));
  const item = (
    key: string,
    label: string,
    run: () => void,
    blocked = reason,
    describedBy = reasonId,
  ) => (
    <ContextMenu.Item
      key={key}
      className="menu-item"
      aria-disabled={blocked ? true : undefined}
      aria-describedby={blocked ? describedBy : undefined}
      onSelect={(event) => {
        if (blocked) event.preventDefault();
        else run();
      }}
    >
      <span>{label}</span>
    </ContextMenu.Item>
  );
  // ADR 0020 D7: user application initialization starts from the component node.
  const initialize = isAtomicComponent(object) ? commandById(c, 'initialize-application') : null;
  const initializeReason = initialize ? text(initialize.reason) : '';
  const initializeItem = initialize ? (
    <>
      {item(
        'initialize',
        text(initialize.label),
        () => void initialize.run(),
        initializeReason,
        `${reasonId}-initialize`,
      )}
      {initializeReason ? <small id={`${reasonId}-initialize`}>{initializeReason}</small> : null}
    </>
  ) : null;
  if (!object.writable) return initializeItem;
  const options = addableDefinitions(c, object);
  return (
    <>
      {initializeItem}
      {initializeItem ? <ContextMenu.Separator /> : null}
      {options.map((option) =>
        item(
          option.definition.definitionId,
          t('editor.container.add', { name: definitionName(option.definition.definitionId) }),
          () => {
            addChild(c, object, option.definition.definitionId, { onTransferFocus });
          },
        ),
      )}
      {options.length ? <ContextMenu.Separator /> : null}
      {item('rename', t('editor.container.rename'), () => {
        onTransferFocus?.();
        onObject(c, object, () =>
          openInspectorForTarget(c, { kind: 'rename', objectId: object.objectId }),
        );
      })}
      {item('remove', t('editor.objects.removeInstance'), () => removeObject(c, object))}
      {reason ? <small id={reasonId}>{reason}</small> : null}
    </>
  );
}
