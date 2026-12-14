import { useLocale } from '../../i18n';
import { displayPath } from '../../pathDisplay';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Box,
  Braces,
  ChevronLeft,
  ChevronRight,
  ChevronsDownUp,
  Clock,
  Cpu,
  ExternalLink,
  FileCode2,
  FolderTree,
  GitBranch,
  Network,
  Search,
  Settings2,
  SlidersHorizontal,
  Terminal,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { KeyboardEvent } from 'react';
import type { Workbench } from '../../app/useWorkbench';
import { labelFromPath } from '../../shared/ui/forms';
import { PanelResizeHandle } from '../../shared/ui/PanelResizeHandle';
import { workspaceTitle } from '../../shared/ui/labels';
import { Tabs, tabPanelProps } from './Tabs';
import { iconSize } from '../../shared/ui/icons';
import { objectRoleClass } from './objectRole';
import { groupedObjectTree, moduleLabel } from './projectGroups';
import { MarkIcons, markLabels, useObjectMarks } from '../editing/ObjectMarks';
import { ObjectTreeContextMenu } from '../editing/ObjectMenu';
import type { ObjectGroup, TreeNode } from './projectGroups';
import { Tooltip } from '../../shared/ui/Tooltip';

type ProjectTreeView = Workbench;

const rowHeight = 30;
const overscan = 8;

const moduleIcons = new Map<string, LucideIcon>([
  ['Com', SlidersHorizontal],
  ['PduR', GitBranch],
  ['CanIf', Network],
  ['Can', Activity],
  ['Dcm', Terminal],
  ['CanTp', Terminal],
  ['Os', Clock],
  ['Rte', Cpu],
]);

const objectIcons = new Map<string, LucideIcon>([
  ['AR-PACKAGE', FolderTree],
  ['ECUC-MODULE-CONFIGURATION-VALUES', Settings2],
  ['ECUC-CONTAINER-VALUE', Box],
  ['SW-BASE-TYPE', Braces],
  ['IMPLEMENTATION-DATA-TYPE', Braces],
  ['APPLICATION-PRIMITIVE-DATA-TYPE', Braces],
]);

const groupLabelKeys: Record<ObjectGroup, string> = {
  modules: 'editor.tree.group.modules',
  application: 'editor.tree.group.application',
  communication: 'editor.tree.group.communication',
  types: 'editor.tree.group.types',
  bsw: 'editor.tree.group.bsw',
  other: 'editor.tree.group.other',
};

export function ProjectTree({ controller: c }: { controller: ProjectTreeView }) {
  const { t, language } = useLocale();
  const actions = useRef(c);
  useLayoutEffect(() => {
    actions.current = c;
  }, [c]);
  const asideRef = useRef<HTMLElement>(null);
  const [treePhase, setTreePhase] = useState<'hidden' | 'entering' | 'open' | 'closing'>(() =>
    c.treeVisible ? 'open' : 'hidden',
  );
  if (c.treeVisible && treePhase === 'hidden') {
    setTreePhase('entering');
  } else if (c.treeVisible && treePhase === 'closing') {
    setTreePhase('open');
  } else if (!c.treeVisible && (treePhase === 'open' || treePhase === 'entering')) {
    setTreePhase('closing');
  }
  useEffect(() => {
    if (treePhase !== 'entering') return;
    const node = asideRef.current;
    const reduced =
      document.documentElement.dataset.reducedMotion === 'true' ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const hasTransition =
      !reduced &&
      Boolean(
        node &&
        window
          .getComputedStyle(node)
          .transitionDuration.split(',')
          .some((value) => Number.parseFloat(value) > 0),
      );
    if (!hasTransition) {
      const timer = window.setTimeout(() => setTreePhase('open'), 0);
      return () => window.clearTimeout(timer);
    }
    const raf = requestAnimationFrame(() => {
      void node?.offsetWidth;
      setTreePhase('open');
    });
    return () => cancelAnimationFrame(raf);
  }, [treePhase]);
  useEffect(() => {
    if (treePhase !== 'closing') return;
    const node = asideRef.current;
    const reduced =
      document.documentElement.dataset.reducedMotion === 'true' ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const hasTransition =
      !reduced &&
      Boolean(
        node &&
        window
          .getComputedStyle(node)
          .transitionDuration.split(',')
          .some((value) => Number.parseFloat(value) > 0),
      );
    const finish = () => setTreePhase('hidden');
    if (!hasTransition) {
      const timer = window.setTimeout(finish, 0);
      return () => window.clearTimeout(timer);
    }
    const onTransitionEnd = (event: TransitionEvent) => {
      if (event.target === node && event.propertyName === 'width') finish();
    };
    node?.addEventListener('transitionend', onTransitionEnd);
    const timer = window.setTimeout(finish, 180);
    return () => {
      node?.removeEventListener('transitionend', onTransitionEnd);
      window.clearTimeout(timer);
    };
  }, [treePhase]);
  const scroller = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef<string | null>(null);
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  const [viewport, setViewport] = useState({ top: 0, height: window.innerHeight });
  useLayoutEffect(() => {
    const tree = scroller.current;
    if (!tree) return;
    const observer = new ResizeObserver(() =>
      setViewport({ top: tree.scrollTop, height: tree.clientHeight || window.innerHeight }),
    );
    observer.observe(tree);
    return () => observer.disconnect();
  }, []);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set(['group:bsw']));
  const [justExpandedParentKey, setJustExpandedParentKey] = useState<string | null>(null);
  const justExpandedTimer = useRef<number | null>(null);
  const clearJustExpanded = useCallback(() => {
    if (justExpandedTimer.current !== null) {
      window.clearTimeout(justExpandedTimer.current);
      justExpandedTimer.current = null;
    }
    setJustExpandedParentKey(null);
  }, []);
  const markExpandedParent = useCallback((key: string) => {
    if (justExpandedTimer.current !== null) {
      window.clearTimeout(justExpandedTimer.current);
    }
    setJustExpandedParentKey(key);
    justExpandedTimer.current = window.setTimeout(() => {
      justExpandedTimer.current = null;
      setJustExpandedParentKey(null);
    }, 120);
  }, []);
  useEffect(
    () => () => {
      if (justExpandedTimer.current !== null) {
        window.clearTimeout(justExpandedTimer.current);
      }
    },
    [],
  );
  const index = useMemo(() => {
    const projection = c.projection;
    const objects = projection?.objects ?? [];
    const tree = groupedObjectTree(objects);
    const fieldText = new Map<string, string[]>();
    for (const field of projection?.fields ?? []) {
      const values = fieldText.get(field.objectId) ?? [];
      values.push(
        field.definitionId,
        field.current.state === 'explicit'
          ? field.current.value.lexeme
          : (field.defaultValue?.lexeme ?? ''),
        field.reference?.state === 'explicit' ? field.reference.rawPath : '',
      );
      fieldText.set(field.objectId, values);
    }
    const searchText = new Map<string, string>();
    const paths = new Map<string, string>();
    for (const object of objects) {
      paths.set(object.objectId, object.path);
      searchText.set(
        object.objectId,
        [
          object.shortName,
          object.path,
          object.definitionId,
          ...(fieldText.get(object.objectId) ?? []),
        ]
          .join(' ')
          .toLocaleLowerCase(),
      );
    }
    const parents = new Map<string, string>();
    const collapsibleKeys: string[] = [];
    const link = (node: TreeNode) => {
      if (node.children.length > 0) collapsibleKeys.push(node.key);
      node.children.forEach((child) => {
        parents.set(child.key, node.key);
        link(child);
      });
    };
    tree.forEach(link);
    const byId = new Map(objects.map((object) => [object.objectId, object]));
    return { tree, searchText, paths, parents, collapsibleKeys, byId };
  }, [c.projection]);
  const marks = useObjectMarks(c, index.tree);
  const effectiveObjectRevealId =
    c.treeRevealRequest?.kind === 'object' ? c.treeRevealRequest.id : c.treeRevealId;
  const revealedSourceId = c.treeRevealRequest?.kind === 'source' ? c.treeRevealRequest.id : null;
  const model = useMemo(() => {
    const query = c.treeFilter.trim().toLocaleLowerCase();
    const revealed = new Set<string>();
    let ancestor = effectiveObjectRevealId ? index.parents.get(effectiveObjectRevealId) : undefined;
    while (ancestor && !revealed.has(ancestor)) {
      revealed.add(ancestor);
      ancestor = index.parents.get(ancestor);
    }
    const rows: {
      node: TreeNode;
      depth: number;
      parent: string | null;
      expanded: boolean;
      position: number;
      siblings: number;
    }[] = [];
    const rowIndexByKey = new Map<string, number>();
    let hasExpandedCollapsible = false;

    if (!query) {
      const visitAll = (nodes: TreeNode[], depth: number, parent: string | null) => {
        const siblings = nodes.length;
        for (let i = 0; i < siblings; i += 1) {
          const node = nodes[i];
          const hasChildren = node.children.length > 0;
          const expanded = !collapsed.has(node.key) || revealed.has(node.key);
          if (hasChildren && expanded) hasExpandedCollapsible = true;
          rowIndexByKey.set(node.key, rows.length);
          rows.push({
            node,
            depth,
            parent,
            expanded,
            position: i + 1,
            siblings,
          });
          if (hasChildren && expanded) visitAll(node.children, depth + 1, node.key);
        }
      };
      visitAll(index.tree, 1, null);
    } else {
      // Single O(N) bottom-up pass: a node matches when it or any descendant matches the query.
      const matched = new Set<string>();
      const markMatches = (node: TreeNode): boolean => {
        let hit =
          node.type === 'object' && Boolean(index.searchText.get(node.key)?.includes(query));
        for (const child of node.children) {
          if (markMatches(child)) hit = true;
        }
        if (hit) matched.add(node.key);
        return hit;
      };
      for (const root of index.tree) markMatches(root);
      const visitFiltered = (nodes: TreeNode[], depth: number, parent: string | null) => {
        const visible = nodes.filter((node) => matched.has(node.key));
        const siblings = visible.length;
        for (let i = 0; i < siblings; i += 1) {
          const node = visible[i];
          rowIndexByKey.set(node.key, rows.length);
          rows.push({
            node,
            depth,
            parent,
            expanded: true,
            position: i + 1,
            siblings,
          });
          if (node.children.length > 0) visitFiltered(node.children, depth + 1, node.key);
        }
      };
      visitFiltered(index.tree, 1, null);
    }
    return { rows, rowIndexByKey, hasExpandedCollapsible };
  }, [index, c.treeFilter, effectiveObjectRevealId, collapsed]);
  const activeInRows = c.activeObjectId ? model.rowIndexByKey.has(c.activeObjectId) : false;
  const canCollapseAll =
    c.treeMode === 'objects' && !c.treeFilter.trim() && model.hasExpandedCollapsible;
  const selectionSet = useMemo(() => new Set(c.objectSelection), [c.objectSelection]);
  function collapseAll() {
    if (!canCollapseAll) return;
    c.setTreeRevealId(null);
    setCollapsed(new Set(index.collapsibleKeys));
  }
  const scrollTop = Math.min(
    viewport.top,
    Math.max(0, model.rows.length * rowHeight - viewport.height),
  );
  const start = Math.max(0, Math.floor(scrollTop / rowHeight) - overscan);
  const end = Math.min(
    model.rows.length,
    Math.ceil((scrollTop + viewport.height) / rowHeight) + overscan,
  );
  const mounted = useMemo(() => {
    const positions = new Set(
      Array.from({ length: Math.max(0, end - start) }, (_, i) => start + i),
    );
    // Retain a focused row if the user scrolls it out of view.
    const focused = focusedKey ? (model.rowIndexByKey.get(focusedKey) ?? -1) : -1;
    if (focused >= 0) positions.add(focused);
    return [...positions].sort((a, b) => a - b);
  }, [model, start, end, focusedKey]);
  const activeMounted = mounted.some((i) => model.rows[i].node.key === c.activeObjectId);
  function revealRow(position: number) {
    const tree = scroller.current;
    if (!tree || position < 0) return;
    const top = position * rowHeight;
    const height = tree.clientHeight || viewport.height;
    const next =
      top < tree.scrollTop
        ? top
        : top + rowHeight > tree.scrollTop + height
          ? top + rowHeight - height
          : tree.scrollTop;
    tree.scrollTop = next;
    setViewport({ top: next, height });
  }
  function focusRow(position: number) {
    const row = model.rows[position];
    if (!row) return;
    pendingFocus.current = row.node.key;
    revealRow(position);
  }
  useLayoutEffect(() => {
    const key = pendingFocus.current;
    if (!key) return;
    const row = [
      ...(scroller.current?.querySelectorAll<HTMLElement>('[data-tree-key]') ?? []),
    ].find((row) => row.dataset.treeKey === key);
    if (row) {
      pendingFocus.current = null;
      row.focus();
    }
  });
  const revealPosition = effectiveObjectRevealId
    ? (model.rowIndexByKey.get(effectiveObjectRevealId) ?? -1)
    : -1;
  const revealSeq = c.treeRevealRequest?.seq ?? 0;
  useLayoutEffect(() => {
    if (!c.treeVisible || revealPosition < 0 || c.treeMode !== 'objects') return;
    const tree = scroller.current;
    if (!tree) return;
    const height = tree.clientHeight || window.innerHeight;
    tree.scrollTop = Math.max(0, revealPosition * rowHeight - height / 2);
    // Dispatch the same scroll event as user scrolling; measurement belongs to the viewport.
    tree.dispatchEvent(new Event('scroll'));
  }, [revealPosition, c.treeMode, c.treeVisible, revealSeq]);
  const objectRows = useMemo(() => {
    if (c.treeMode !== 'objects') return null;
    const toggle = (key: string, expanded: boolean) => {
      actions.current.setTreeRevealId(null);
      if (expanded) clearJustExpanded();
      else markExpandedParent(key);
      setCollapsed((previous) => {
        const next = new Set(previous);
        if (expanded) next.add(key);
        else next.delete(key);
        return next;
      });
    };
    return mounted.map((position) => {
      const {
        node,
        depth,
        parent,
        expanded,
        position: siblingPosition,
        siblings,
      } = model.rows[position];
      const name =
        node.type === 'group'
          ? t(groupLabelKeys[node.group], { lng: language })
          : moduleLabel(node.object);
      const mark = marks.get(node.key);
      const markText = markLabels(mark);
      const object = node.type === 'object' ? node.object : null;
      const path = object ? index.paths.get(object.objectId) : undefined;
      const Icon = object
        ? ((object.kind === 'ECUC-MODULE-CONFIGURATION-VALUES'
            ? moduleIcons.get(name)
            : undefined) ??
          objectIcons.get(object.kind) ??
          FileCode2)
        : null;
      const select = (multiple: boolean) =>
        object
          ? void actions.current.selectObject(object.objectId, multiple)
          : toggle(node.key, expanded);
      const row = (
        <div
          key={node.key}
          role="treeitem"
          tabIndex={
            c.activeObjectId === node.key || (!activeMounted && position === mounted[0]) ? 0 : -1
          }
          aria-level={depth}
          aria-posinset={siblingPosition}
          aria-setsize={siblings}
          aria-selected={object ? selectionSet.has(object.objectId) : undefined}
          aria-label={name}
          aria-description={[object?.kind, ...markText].filter(Boolean).join(' · ') || undefined}
          title={
            object
              ? [name !== object.shortName ? object.shortName : '', object.kind, path, ...markText]
                  .filter(Boolean)
                  .join('\n')
              : undefined
          }
          aria-expanded={node.children.length ? expanded : undefined}
          data-tree-key={node.key}
          data-parent-key={parent ?? undefined}
          data-object-id={object?.objectId}
          className={[
            'tree-row',
            node.type === 'group' ? 'tree-group' : '',
            justExpandedParentKey !== null && parent === justExpandedParentKey
              ? 'is-just-expanded'
              : '',
          ]
            .filter(Boolean)
            .join(' ')}
          style={{
            paddingLeft: `${depth * 12}px`,
            position: 'absolute',
            top: position * rowHeight,
            height: rowHeight,
          }}
          onClick={(event) => select(event.ctrlKey || event.metaKey)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              select(event.ctrlKey || event.metaKey);
            }
          }}
        >
          {node.children.length ? (
            <button
              type="button"
              className="ghost-button"
              tabIndex={-1}
              aria-label={t(expanded ? 'editor.tree.collapseObject' : 'editor.tree.expandObject', {
                name,
                lng: language,
              })}
              onClick={(event) => {
                event.stopPropagation();
                toggle(node.key, expanded);
              }}
            >
              <ChevronRight size={iconSize.inline} className="tree-chevron" aria-hidden="true" />
            </button>
          ) : (
            <span className="tree-spacer" />
          )}
          {Icon && object ? (
            <Icon size={iconSize.inline} aria-hidden="true" className={objectRoleClass(object)} />
          ) : null}
          <span className="tree-name">{name}</span>
          {node.type === 'group' ? <small>{node.children.length}</small> : null}
          <MarkIcons mark={mark} />
        </div>
      );
      return row;
    });
  }, [
    model,
    marks,
    index,
    c.treeMode,
    selectionSet,
    c.activeObjectId,
    activeMounted,
    mounted,
    language,
    t,
    justExpandedParentKey,
    clearJustExpanded,
    markExpandedParent,
  ]);
  const sourceQuery = c.treeFilter.trim().toLocaleLowerCase();
  const sources =
    c.projection?.sources.filter(
      (source) => !sourceQuery || source.path.toLocaleLowerCase().includes(sourceQuery),
    ) ?? [];
  const activeSourceInRows = sources.some((source) => source.sourceId === c.activeSourceId);
  const revealedSourceIndex = revealedSourceId
    ? sources.findIndex((source) => source.sourceId === revealedSourceId)
    : -1;
  useLayoutEffect(() => {
    if (!c.treeVisible || c.treeMode !== 'files' || revealedSourceIndex < 0 || !revealedSourceId)
      return;
    const tree = scroller.current;
    if (!tree) return;
    const height = tree.clientHeight || window.innerHeight;
    tree.scrollTop = Math.max(0, revealedSourceIndex * rowHeight - height / 2);
    const targetRow = Array.from(tree.querySelectorAll<HTMLElement>('[data-source-id]')).find(
      (row) => row.dataset.sourceId === revealedSourceId,
    );
    targetRow?.scrollIntoView?.({ block: 'nearest' });
  }, [c.treeMode, c.treeVisible, revealedSourceId, revealedSourceIndex, revealSeq]);
  function keyboard(event: KeyboardEvent<HTMLElement>) {
    const tree = event.currentTarget;
    const rows = Array.from(tree.querySelectorAll<HTMLElement>('[role="treeitem"]'));
    const active =
      document.activeElement instanceof HTMLElement
        ? document.activeElement.closest<HTMLElement>('[role="treeitem"]')
        : null;
    const objectMode = c.treeMode === 'objects';
    const index = objectMode
      ? active?.dataset.treeKey
        ? (model.rowIndexByKey.get(active.dataset.treeKey) ?? -1)
        : -1
      : active
        ? rows.indexOf(active)
        : -1;
    const length = objectMode ? model.rows.length : rows.length;
    const focus = (position: number) => (objectMode ? focusRow(position) : rows[position]?.focus());
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      const next =
        event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? length - 1
            : Math.max(0, Math.min(length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)));
      focus(next);
    } else if (active && ['ArrowLeft', 'ArrowRight'].includes(event.key)) {
      event.preventDefault();
      const id = active.dataset.treeKey;
      if (!id) return;
      c.setTreeRevealId(null);
      if (event.key === 'ArrowRight' && active.getAttribute('aria-expanded') === 'false') {
        markExpandedParent(id);
      } else if (event.key === 'ArrowLeft') {
        clearJustExpanded();
      }
      setCollapsed((previous) => {
        const next = new Set(previous);
        if (event.key === 'ArrowLeft') next.add(id);
        else next.delete(id);
        return next;
      });
      if (event.key === 'ArrowRight' && active.getAttribute('aria-expanded') === 'true')
        focus(index + 1);
      if (event.key === 'ArrowLeft' && active.getAttribute('aria-expanded') !== 'true')
        focus(
          objectMode
            ? active.dataset.parentKey
              ? (model.rowIndexByKey.get(active.dataset.parentKey) ?? -1)
              : -1
            : rows.findIndex((row) => row.dataset.treeKey === active.dataset.parentKey),
        );
    }
  }
  const treeCollapsed = treePhase !== 'open';
  const treeHidden = treePhase === 'hidden';
  return (
    <aside
      ref={asideRef}
      className={`project-tree${treeCollapsed ? ' is-collapsed' : ''}`}
      aria-label={t('editor.tree.heading')}
      hidden={treeHidden}
      aria-hidden={!c.treeVisible || undefined}
      inert={!c.treeVisible || undefined}
    >
      {c.treeVisible ? <PanelResizeHandle kind="tree" /> : null}
      <div className="project-tree-inner">
        <header>
          <strong className="workspace-name" title={c.workspace ? workspaceTitle(c) : undefined}>
            {c.workspace ? workspaceTitle(c) : t('editor.tree.project')}
          </strong>
          <div className="tree-header-actions">
            {c.native && c.capabilities?.projectPaths?.projectRoot ? (
              <Tooltip label={t('editor.tree.openProjectFolder')}>
                <button
                  type="button"
                  className="icon-button"
                  data-testid="tree-open-project-folder"
                  aria-label={t('editor.tree.openProjectFolder')}
                  onClick={() =>
                    void c.openInFileManager(c.capabilities!.projectPaths!.projectRoot)
                  }
                >
                  <ExternalLink size={iconSize.inline} aria-hidden="true" />
                </button>
              </Tooltip>
            ) : null}
            {c.treeMode === 'objects' ? (
              <Tooltip label={t('shell.tree.collapseAll')}>
                <button
                  type="button"
                  className="icon-button"
                  data-testid="tree-collapse-all"
                  aria-label={t('shell.tree.collapseAll')}
                  disabled={!canCollapseAll}
                  onClick={collapseAll}
                >
                  <ChevronsDownUp size={iconSize.inline} aria-hidden="true" />
                </button>
              </Tooltip>
            ) : null}
            <Tooltip label={t('editor.tree.collapse')}>
              <button
                type="button"
                className="icon-button"
                aria-label={t('editor.tree.collapse')}
                onClick={() => c.setTreeVisible(false)}
              >
                <ChevronLeft size={iconSize.control} aria-hidden="true" />
              </button>
            </Tooltip>
          </div>
        </header>
        <div className="panel-tabs">
          <Tabs
            id="tree"
            label={t('editor.tree.views')}
            selected={c.treeMode}
            onSelect={c.setTreeMode}
            items={[
              { key: 'objects', label: t('editor.tree.objects') },
              { key: 'files', label: t('editor.tree.files') },
            ]}
          />
        </div>
        <div className="tree-panel" {...tabPanelProps('tree', c.treeMode)}>
          <label className="search-field">
            <Search size={iconSize.inline} aria-hidden="true" />
            <input
              aria-label={t('editor.tree.search')}
              value={c.treeFilter}
              onChange={(event) => c.setTreeFilter(event.target.value)}
              placeholder={t('editor.tree.placeholder')}
            />
          </label>
          <ObjectTreeContextMenu
            controller={() => actions.current}
            objects={c.treeMode === 'objects' ? index.byId : null}
          >
            <div
              ref={scroller}
              className="tree-content"
              onScroll={(event) => {
                if (justExpandedParentKey !== null) clearJustExpanded();
                setViewport({
                  top: event.currentTarget.scrollTop,
                  height: event.currentTarget.clientHeight || window.innerHeight,
                });
              }}
              onFocusCapture={(event) =>
                setFocusedKey(
                  event.target.closest<HTMLElement>('[data-tree-key]')?.dataset.treeKey ?? null,
                )
              }
              role="tree"
              aria-label={
                c.treeMode === 'objects'
                  ? t('editor.objects.heading')
                  : t('editor.tree.sourceFiles')
              }
              aria-multiselectable
              onKeyDown={keyboard}
            >
              {c.treeMode === 'objects' ? (
                <div
                  role="presentation"
                  style={{ position: 'relative', height: model.rows.length * rowHeight }}
                >
                  {objectRows}
                </div>
              ) : (
                sources.map((source, index) => {
                  const fileName = labelFromPath(source.path);
                  const isRevealed = revealedSourceId === source.sourceId;
                  return (
                    <div key={source.sourceId} className="tree-file-entry">
                      <button
                        type="button"
                        role="treeitem"
                        data-source-id={source.sourceId}
                        data-revealed={isRevealed ? 'true' : undefined}
                        tabIndex={
                          c.activeSourceId === source.sourceId ||
                          (!activeSourceInRows && index === 0)
                            ? 0
                            : -1
                        }
                        aria-level={1}
                        aria-selected={c.activeSourceId === source.sourceId}
                        className={
                          isRevealed ? 'tree-row ghost-button is-revealed' : 'tree-row ghost-button'
                        }
                        onClick={() => {
                          c.setTreeRevealId(null);
                          void c.readSource(source.sourceId);
                        }}
                      >
                        <FileCode2 size={iconSize.inline} aria-hidden="true" />
                        <span className="tree-name" title={displayPath(source.path)}>
                          {fileName}
                        </span>
                        <small>
                          {source.readonly ? t('editor.common.readonly') : t('editor.tree.source')}
                        </small>
                      </button>
                      {c.native ? (
                        <Tooltip label={t('editor.tree.revealFile', { name: fileName })}>
                          <button
                            type="button"
                            className="ghost-button icon-button tree-file-reveal"
                            tabIndex={-1}
                            aria-label={t('editor.tree.revealFile', { name: fileName })}
                            onClick={() => void c.openInFileManager(source.path)}
                          >
                            <ExternalLink size={iconSize.inline - 1} aria-hidden="true" />
                          </button>
                        </Tooltip>
                      ) : null}
                    </div>
                  );
                })
              )}
              {!c.projection ? <p className="empty-state">{t('editor.tree.loading')}</p> : null}
            </div>
          </ObjectTreeContextMenu>
        </div>
        {c.activeObjectId && c.treeMode === 'objects' && !activeInRows ? (
          <p className="filter-retained">
            {t('editor.tree.retained')}
            <button
              type="button"
              onClick={() => {
                c.setTreeFilter('');
                c.setTreeRevealId(c.activeObjectId);
              }}
            >
              {t('editor.tree.reveal')}
            </button>
          </p>
        ) : null}
      </div>
    </aside>
  );
}
