import { Button, PageHeader } from '../../shared/ui';
import type { CSSProperties } from 'react';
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
  ChevronsUpDown,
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
const stickyRowHeight = 26;
const maxStickyLevels = 3;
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

function collectSubtreeCollapsibleKeys(root: TreeNode | undefined): string[] {
  if (!root || root.children.length === 0) return [];
  const keys: string[] = [];
  const stack: TreeNode[] = [root];
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (node.children.length > 0) {
      keys.push(node.key);
      for (let i = node.children.length - 1; i >= 0; i -= 1) {
        stack.push(node.children[i]);
      }
    }
  }
  return keys;
}

function hasSubtreeMatch(root: TreeNode | undefined, predicate: (key: string) => boolean): boolean {
  if (!root || root.children.length === 0) return false;
  const stack: TreeNode[] = [root];
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (node.children.length > 0) {
      if (predicate(node.key)) return true;
      for (let i = 0; i < node.children.length; i += 1) {
        stack.push(node.children[i]);
      }
    }
  }
  return false;
}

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
      if (
        event.target === node &&
        (event.propertyName === 'width' || event.propertyName === 'transform')
      ) {
        finish();
      }
    };
    node?.addEventListener('transitionend', onTransitionEnd);
    const timer = window.setTimeout(finish, 180);
    return () => {
      node?.removeEventListener('transitionend', onTransitionEnd);
      window.clearTimeout(timer);
    };
  }, [treePhase]);
  const scroller = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef<{ key: string; remainingRenders: number } | null>(null);
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  const [viewport, setViewport] = useState({
    top: 0,
    height: window.innerHeight,
    scrollbarWidth: 0,
  });
  const treeCollapsed = treePhase !== 'open';
  const treeHidden = treePhase === 'hidden';
  useLayoutEffect(() => {
    if (treeHidden) return;
    const tree = scroller.current;
    if (!tree) return;
    const syncViewport = () => {
      const nextTop = tree.scrollTop;
      const nextHeight = tree.clientHeight || window.innerHeight;
      const nextScrollbarWidth = Math.max(0, tree.offsetWidth - tree.clientWidth);
      setViewport((previous) =>
        previous.top === nextTop &&
        previous.height === nextHeight &&
        previous.scrollbarWidth === nextScrollbarWidth
          ? previous
          : {
              top: nextTop,
              height: nextHeight,
              scrollbarWidth: nextScrollbarWidth,
            },
      );
    };
    syncViewport();
    const observer =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(syncViewport) : null;
    observer?.observe(tree);
    window.addEventListener('resize', syncViewport);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', syncViewport);
    };
  }, [treeHidden]);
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
  const activeProjection = treeHidden ? null : c.projection;
  const index = useMemo(() => {
    const objects = activeProjection?.objects ?? [];
    if (objects.length === 0) {
      return {
        tree: [] as TreeNode[],
        paths: new Map<string, string>(),
        parents: new Map<string, string>(),
        collapsibleKeys: [] as string[],
        nodeByKey: new Map<string, TreeNode>(),
        byId: new Map<string, (typeof objects)[number]>(),
      };
    }
    const tree = groupedObjectTree(objects);
    const paths = new Map<string, string>();
    const byId = new Map<string, (typeof objects)[number]>();
    for (const object of objects) {
      paths.set(object.objectId, object.path);
      byId.set(object.objectId, object);
    }
    const parents = new Map<string, string>();
    const collapsibleKeys: string[] = [];
    const nodeByKey = new Map<string, TreeNode>();
    const link = (node: TreeNode) => {
      nodeByKey.set(node.key, node);
      if (node.children.length > 0) {
        collapsibleKeys.push(node.key);
        for (let i = 0; i < node.children.length; i += 1) {
          const child = node.children[i];
          parents.set(child.key, node.key);
          link(child);
        }
      }
    };
    for (let i = 0; i < tree.length; i += 1) link(tree[i]);
    return { tree, paths, parents, collapsibleKeys, nodeByKey, byId };
  }, [activeProjection]);
  const hasTreeFilter = c.treeFilter.trim().length > 0;
  // Build lower-case field search haystacks lazily only when the user actively filters the tree.
  const searchText = useMemo(() => {
    if (!hasTreeFilter || !activeProjection) return null;
    const objects = activeProjection.objects ?? [];
    const fieldText = new Map<string, string[]>();
    for (const field of activeProjection.fields ?? []) {
      let values = fieldText.get(field.objectId);
      if (!values) {
        values = [];
        fieldText.set(field.objectId, values);
      }
      values.push(
        field.definitionId,
        field.current.state === 'explicit'
          ? field.current.value.lexeme
          : (field.defaultValue?.lexeme ?? ''),
        field.reference?.state === 'explicit' ? field.reference.rawPath : '',
      );
    }
    const map = new Map<string, string>();
    for (const object of objects) {
      const fieldsForObj = fieldText.get(object.objectId);
      map.set(
        object.objectId,
        [object.shortName, object.path, object.definitionId, ...(fieldsForObj ?? [])]
          .join(' ')
          .toLowerCase(),
      );
    }
    return map;
  }, [hasTreeFilter, activeProjection]);
  const markSource = useMemo(
    () =>
      treeHidden
        ? {
            projection: null,
            integrationIssues: c.integrationIssues,
            savedValues: null,
            changes: c.changes,
          }
        : c,
    [treeHidden, c],
  );
  const marks = useObjectMarks(markSource, index.tree);
  const objectRevealRequest = c.treeRevealRequest?.kind === 'object' ? c.treeRevealRequest : null;
  const sourceRevealRequest = c.treeRevealRequest?.kind === 'source' ? c.treeRevealRequest : null;
  const effectiveObjectRevealId = objectRevealRequest ? objectRevealRequest.id : c.treeRevealId;
  const [highlightedSource, setHighlightedSource] = useState<{
    sourceId: string;
    docKey: string;
  } | null>(null);
  const currentDocKey = `${c.activeDocument?.kind ?? ''}:${c.activeDocument?.sourceId ?? ''}`;
  const incomingRevealedSourceId = sourceRevealRequest?.id ?? null;
  if (
    incomingRevealedSourceId &&
    (highlightedSource?.sourceId !== incomingRevealedSourceId ||
      highlightedSource?.docKey !== currentDocKey)
  ) {
    setHighlightedSource({ sourceId: incomingRevealedSourceId, docKey: currentDocKey });
  } else if (
    !incomingRevealedSourceId &&
    highlightedSource !== null &&
    (!c.treeVisible || c.treeMode !== 'files' || highlightedSource.docKey !== currentDocKey)
  ) {
    setHighlightedSource(null);
  }
  const revealedSourceId =
    incomingRevealedSourceId ??
    (highlightedSource?.docKey === currentDocKey ? highlightedSource.sourceId : null);
  const model = useMemo(() => {
    const query = c.treeFilter.trim().toLowerCase();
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
    const lastDescendantByKey = new Map<string, number>();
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
          lastDescendantByKey.set(node.key, rows.length - 1);
        }
      };
      visitAll(index.tree, 1, null);
    } else {
      // Single O(N) bottom-up pass: a node matches when it or any descendant matches the query.
      const matched = new Set<string>();
      const markMatches = (node: TreeNode): boolean => {
        let hit = node.type === 'object' && Boolean(searchText?.get(node.key)?.includes(query));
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
          lastDescendantByKey.set(node.key, rows.length - 1);
        }
      };
      visitFiltered(index.tree, 1, null);
    }
    return { rows, rowIndexByKey, lastDescendantByKey, hasExpandedCollapsible };
  }, [index, searchText, c.treeFilter, effectiveObjectRevealId, collapsed]);
  const isFiltered = c.treeFilter.trim().length > 0;
  const activeInRows = c.activeObjectId ? model.rowIndexByKey.has(c.activeObjectId) : false;
  const canCollapseAll = c.treeMode === 'objects' && !isFiltered && model.hasExpandedCollapsible;
  const selectionSet = useMemo(() => new Set(c.objectSelection), [c.objectSelection]);
  const expandSubtree = useCallback(
    (key: string) => {
      const keys = collectSubtreeCollapsibleKeys(index.nodeByKey.get(key));
      if (!keys.length) return;
      actions.current.setTreeRevealId(null);
      markExpandedParent(key);
      setCollapsed((previous) => {
        const next = new Set(previous);
        for (const entry of keys) next.delete(entry);
        return next;
      });
    },
    [index.nodeByKey, markExpandedParent],
  );
  const collapseSubtree = useCallback(
    (key: string) => {
      const keys = collectSubtreeCollapsibleKeys(index.nodeByKey.get(key));
      if (!keys.length) return;
      actions.current.setTreeRevealId(null);
      clearJustExpanded();
      setCollapsed((previous) => {
        const next = new Set(previous);
        for (const entry of keys) next.add(entry);
        return next;
      });
    },
    [index.nodeByKey, clearJustExpanded],
  );
  const toggleSingle = useCallback(
    (key: string, expanded: boolean) => {
      actions.current.setTreeRevealId(null);
      if (expanded) clearJustExpanded();
      else markExpandedParent(key);
      setCollapsed((previous) => {
        const next = new Set(previous);
        if (expanded) next.add(key);
        else next.delete(key);
        return next;
      });
    },
    [clearJustExpanded, markExpandedParent],
  );
  const subtreeContextActions = useMemo(
    () =>
      c.treeMode !== 'objects' || isFiltered
        ? null
        : {
            canExpand: (treeKey: string) =>
              hasSubtreeMatch(index.nodeByKey.get(treeKey), (entry) => collapsed.has(entry)),
            canCollapse: (treeKey: string) =>
              hasSubtreeMatch(index.nodeByKey.get(treeKey), (entry) => !collapsed.has(entry)),
            expandSubtree,
            collapseSubtree,
          },
    [c.treeMode, isFiltered, index.nodeByKey, collapsed, expandSubtree, collapseSubtree],
  );
  function collapseAll() {
    if (!canCollapseAll) return;
    c.setTreeRevealId(null);
    setCollapsed(new Set(index.collapsibleKeys));
  }
  const scrollTop = Math.min(
    viewport.top,
    Math.max(0, model.rows.length * rowHeight - viewport.height),
  );
  const stickyRows = useMemo(() => {
    if (c.treeMode !== 'objects' || scrollTop <= 0 || model.rows.length === 0) return [];
    const baseIdx = Math.min(model.rows.length - 1, Math.floor(scrollTop / rowHeight));
    const baseRow = model.rows[baseIdx];
    const chain: number[] = [];
    let parentKey = baseRow.parent;
    while (parentKey) {
      const parentIdx = model.rowIndexByKey.get(parentKey);
      if (parentIdx === undefined) break;
      chain.push(parentIdx);
      parentKey = model.rows[parentIdx].parent;
    }
    chain.reverse();
    if (baseIdx * rowHeight < scrollTop && baseRow.node.children.length > 0 && baseRow.expanded) {
      chain.push(baseIdx);
    }
    const kept: { rowIndex: number; row: (typeof model.rows)[number] }[] = [];
    for (const candidateIdx of chain) {
      if (kept.length >= maxStickyLevels) break;
      const row = model.rows[candidateIdx];
      const lastDescIdx = model.lastDescendantByKey.get(row.node.key) ?? candidateIdx;
      const topCovered = candidateIdx * rowHeight < scrollTop + kept.length * stickyRowHeight;
      const hasVisibleContentBelow =
        (lastDescIdx + 1) * rowHeight > scrollTop + (kept.length + 1) * stickyRowHeight;
      if (topCovered && hasVisibleContentBelow) {
        kept.push({ rowIndex: candidateIdx, row });
      }
    }
    return kept;
  }, [c.treeMode, scrollTop, model]);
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
    const row = model.rows[position];
    let ancestors = 0;
    let cursor = row?.parent ?? null;
    while (cursor && ancestors < maxStickyLevels) {
      ancestors += 1;
      const parentIdx = model.rowIndexByKey.get(cursor);
      cursor = parentIdx !== undefined ? model.rows[parentIdx].parent : null;
    }
    const stickyOffset = top > 0 ? ancestors * stickyRowHeight : 0;
    const next =
      top - stickyOffset < tree.scrollTop
        ? Math.max(0, top - stickyOffset)
        : top + rowHeight > tree.scrollTop + height
          ? top + rowHeight - height
          : tree.scrollTop;
    tree.scrollTop = next;
    setViewport((prev) => ({ ...prev, top: next, height }));
  }
  function scrollToStickyAncestor(rowIndex: number, stickyIndex: number) {
    const tree = scroller.current;
    const targetRow = model.rows[rowIndex];
    if (!tree || !targetRow) return;
    const nextTop = Math.max(0, rowIndex * rowHeight - stickyIndex * stickyRowHeight);
    tree.scrollTop = nextTop;
    setViewport((prev) => ({
      ...prev,
      top: nextTop,
      height: tree.clientHeight || prev.height,
    }));
    pendingFocus.current = { key: targetRow.node.key, remainingRenders: 1 };
    if (targetRow.node.type === 'object') {
      void actions.current.selectObject(targetRow.node.object.objectId, false);
    }
  }
  function focusRow(position: number) {
    const row = model.rows[position];
    if (!row || !scroller.current) return;
    pendingFocus.current = { key: row.node.key, remainingRenders: 1 };
    revealRow(position);
  }
  useLayoutEffect(() => {
    const pending = pendingFocus.current;
    if (!pending) return;
    if (c.treeMode !== 'objects' || !c.treeVisible) {
      pendingFocus.current = null;
      return;
    }
    const targetPosition = model.rowIndexByKey.get(pending.key);
    if (targetPosition === undefined) {
      pendingFocus.current = null;
      return;
    }
    const row = [
      ...(scroller.current?.querySelectorAll<HTMLElement>('[data-tree-key]') ?? []),
    ].find((entry) => entry.dataset.treeKey === pending.key);
    if (row) {
      pendingFocus.current = null;
      row.focus();
      return;
    }
    if (!scroller.current || mounted.includes(targetPosition) || pending.remainingRenders <= 0) {
      pendingFocus.current = null;
      return;
    }
    pendingFocus.current = { key: pending.key, remainingRenders: pending.remainingRenders - 1 };
  });
  const revealPosition = effectiveObjectRevealId
    ? (model.rowIndexByKey.get(effectiveObjectRevealId) ?? -1)
    : -1;
  const objectRevealSeq = objectRevealRequest?.seq ?? 0;
  const lastScrolledObjectReveal = useRef<{ id: string; seq: number } | null>(null);
  useLayoutEffect(() => {
    if (!effectiveObjectRevealId) {
      lastScrolledObjectReveal.current = null;
      return;
    }
    if (!c.treeVisible || revealPosition < 0 || c.treeMode !== 'objects') return;
    const last = lastScrolledObjectReveal.current;
    if (
      objectRevealSeq > 0
        ? last?.id === effectiveObjectRevealId && last.seq === objectRevealSeq
        : last?.id === effectiveObjectRevealId
    ) {
      return;
    }
    const tree = scroller.current;
    if (!tree) return;
    const height = tree.clientHeight || window.innerHeight;
    tree.scrollTop = Math.max(0, revealPosition * rowHeight - height / 2);
    // Dispatch the same scroll event as user scrolling; measurement belongs to the viewport.
    tree.dispatchEvent(new Event('scroll'));
    lastScrolledObjectReveal.current = { id: effectiveObjectRevealId, seq: objectRevealSeq };
    if (objectRevealRequest) {
      actions.current.consumeTreeRevealRequest?.(objectRevealRequest.seq);
    }
  }, [
    effectiveObjectRevealId,
    revealPosition,
    c.treeMode,
    c.treeVisible,
    objectRevealSeq,
    objectRevealRequest,
  ]);
  const objectRows = useMemo(() => {
    if (treeHidden || c.treeMode !== 'objects') return null;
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
          : toggleSingle(node.key, expanded);
      const canExpandSubtree = Boolean(
        !isFiltered &&
        node.children.length > 0 &&
        hasSubtreeMatch(node, (entry) => collapsed.has(entry)),
      );
      const canCollapseSubtree = Boolean(!isFiltered && node.children.length > 0 && expanded);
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
          style={
            {
              '--tree-indent': `${depth * 12}px`,
              '--tree-row-top': `${position * rowHeight}px`,
              '--tree-row-height': `${rowHeight}px`,
            } as CSSProperties
          }
          onClick={(event) => select(event.ctrlKey || event.metaKey)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              select(event.ctrlKey || event.metaKey);
            }
          }}
        >
          {node.children.length ? (
            <Button
              icon={
                <ChevronRight size={iconSize.inline} className="tree-chevron" aria-hidden="true" />
              }
              type="button"
              variant="ghost"
              className="tree-toggle-btn"
              tabIndex={-1}
              aria-label={t(expanded ? 'editor.tree.collapseObject' : 'editor.tree.expandObject', {
                name,
                lng: language,
              })}
              onClick={(event) => {
                event.stopPropagation();
                if (event.altKey) {
                  if (expanded) collapseSubtree(node.key);
                  else expandSubtree(node.key);
                } else {
                  toggleSingle(node.key, expanded);
                }
              }}
            />
          ) : (
            <span className="tree-spacer" />
          )}
          {Icon && object ? (
            <Icon size={iconSize.inline} aria-hidden="true" className={objectRoleClass(object)} />
          ) : null}
          <span className="tree-name">{name}</span>
          {canExpandSubtree || canCollapseSubtree ? (
            <span className="tree-subtree-actions">
              {canExpandSubtree ? (
                <Tooltip label={t('editor.tree.expandSubtree', { lng: language })}>
                  <Button
                    icon={<ChevronsUpDown size={iconSize.inline - 1} aria-hidden="true" />}
                    type="button"
                    variant="ghost"
                    className="tree-subtree-btn"
                    tabIndex={-1}
                    data-testid={`tree-expand-subtree-${node.key}`}
                    aria-label={t('editor.tree.expandSubtree', { lng: language })}
                    onClick={(event) => {
                      event.stopPropagation();
                      expandSubtree(node.key);
                    }}
                  />
                </Tooltip>
              ) : null}
              {canCollapseSubtree ? (
                <Tooltip label={t('editor.tree.collapseSubtree', { lng: language })}>
                  <Button
                    icon={<ChevronsDownUp size={iconSize.inline - 1} aria-hidden="true" />}
                    type="button"
                    variant="ghost"
                    className="tree-subtree-btn"
                    tabIndex={-1}
                    data-testid={`tree-collapse-subtree-${node.key}`}
                    aria-label={t('editor.tree.collapseSubtree', { lng: language })}
                    onClick={(event) => {
                      event.stopPropagation();
                      collapseSubtree(node.key);
                    }}
                  />
                </Tooltip>
              ) : null}
            </span>
          ) : null}
          {node.type === 'group' ? <small>{node.children.length}</small> : null}
          <MarkIcons mark={mark} />
        </div>
      );
      return row;
    });
  }, [
    treeHidden,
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
    isFiltered,
    collapsed,
    toggleSingle,
    expandSubtree,
    collapseSubtree,
  ]);
  const sourceQuery = c.treeFilter.trim().toLocaleLowerCase();
  const sources =
    c.projection?.sources.filter(
      (source) => !sourceQuery || source.path.toLocaleLowerCase().includes(sourceQuery),
    ) ?? [];
  const activeSourceInRows = sources.some((source) => source.sourceId === c.activeSourceId);
  const incomingRevealedSourceIndex = incomingRevealedSourceId
    ? sources.findIndex((source) => source.sourceId === incomingRevealedSourceId)
    : -1;
  const sourceRevealSeq = sourceRevealRequest?.seq ?? 0;
  useLayoutEffect(() => {
    if (
      !c.treeVisible ||
      c.treeMode !== 'files' ||
      incomingRevealedSourceIndex < 0 ||
      !incomingRevealedSourceId
    )
      return;
    const tree = scroller.current;
    if (!tree) return;
    const height = tree.clientHeight || window.innerHeight;
    tree.scrollTop = Math.max(0, incomingRevealedSourceIndex * rowHeight - height / 2);
    const targetRow = Array.from(tree.querySelectorAll<HTMLElement>('[data-source-id]')).find(
      (row) => row.dataset.sourceId === incomingRevealedSourceId,
    );
    targetRow?.scrollIntoView?.({ block: 'nearest' });
    if (sourceRevealRequest) {
      actions.current.consumeTreeRevealRequest?.(sourceRevealRequest.seq);
    }
  }, [
    c.treeMode,
    c.treeVisible,
    incomingRevealedSourceId,
    incomingRevealedSourceIndex,
    sourceRevealSeq,
    sourceRevealRequest,
  ]);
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
  const collapseButton = (
    <Button
      icon={<ChevronsDownUp size={iconSize.inline} aria-hidden="true" />}
      type="button"
      variant="ghost"
      size="sm"
      data-testid="tree-collapse-all"
      aria-label={t('shell.tree.collapseAll')}
      disabled={!canCollapseAll}
      disabledReason={t('shell.tree.alreadyCollapsed')}
      onClick={collapseAll}
    />
  );
  if (treeHidden) {
    const hasLoadedObjects = (c.projection?.objects?.length ?? 0) > 0;
    const sources = c.projection?.sources ?? [];
    return (
      <aside
        ref={asideRef}
        className="project-tree is-collapsed"
        data-tree-overlay={c.treeNarrowViewport ? 'true' : undefined}
        aria-label={t('editor.tree.heading')}
        hidden
        aria-hidden="true"
        inert
      >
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
        {c.treeMode === 'files' ? (
          sources.map((source) => (
            <Button
              key={source.sourceId}
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => void c.readSource(source.sourceId)}
            >
              {labelFromPath(source.path)}
            </Button>
          ))
        ) : hasLoadedObjects ? (
          <div role="treeitem" aria-hidden="true" />
        ) : null}
      </aside>
    );
  }
  return (
    <aside
      ref={asideRef}
      className={`project-tree${treeCollapsed ? ' is-collapsed' : ''}`}
      data-tree-overlay={c.treeNarrowViewport ? 'true' : undefined}
      aria-label={t('editor.tree.heading')}
      hidden={treeHidden}
      aria-hidden={!c.treeVisible || undefined}
      inert={!c.treeVisible || undefined}
    >
      <div className="project-tree-inner">
        <PageHeader
          className="project-tree-header"
          title={
            <strong className="workspace-name" title={c.workspace ? workspaceTitle(c) : undefined}>
              {c.workspace ? workspaceTitle(c) : t('editor.tree.project')}
            </strong>
          }
          actions={
            <div className="tree-header-actions">
              {c.native && c.capabilities?.projectPaths?.projectRoot ? (
                <Tooltip label={t('editor.tree.openProjectFolder')}>
                  <Button
                    icon={<ExternalLink size={iconSize.inline} aria-hidden="true" />}
                    type="button"
                    variant="ghost"
                    size="sm"
                    data-testid="tree-open-project-folder"
                    aria-label={t('editor.tree.openProjectFolder')}
                    onClick={() =>
                      void c.openInFileManager(c.capabilities!.projectPaths!.projectRoot)
                    }
                  />
                </Tooltip>
              ) : null}
              {c.treeMode === 'objects' ? (
                canCollapseAll ? (
                  <Tooltip label={t('shell.tree.collapseAll')}>{collapseButton}</Tooltip>
                ) : (
                  collapseButton
                )
              ) : null}
              <Tooltip label={t('editor.tree.collapse')}>
                <Button
                  icon={<ChevronLeft size={iconSize.control} aria-hidden="true" />}
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={t('editor.tree.collapse')}
                  onClick={() => c.setTreeVisible(false)}
                />
              </Tooltip>
            </div>
          }
        />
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
            subtreeActions={subtreeContextActions}
          >
            <div className="tree-scroll-host">
              {stickyRows.length > 0 ? (
                <div
                  className="tree-sticky-headers"
                  data-testid="tree-sticky-headers"
                  role="region"
                  aria-label={t('editor.tree.stickyHeaders')}
                  style={
                    { '--tree-scrollbar-width': `${viewport.scrollbarWidth}px` } as CSSProperties
                  }
                >
                  {stickyRows.map(({ rowIndex, row }, stickyIdx) => {
                    const { node, depth } = row;
                    const name =
                      node.type === 'group'
                        ? t(groupLabelKeys[node.group], { lng: language })
                        : moduleLabel(node.object);
                    const object = node.type === 'object' ? node.object : null;
                    const Icon = object
                      ? ((object.kind === 'ECUC-MODULE-CONFIGURATION-VALUES'
                          ? moduleIcons.get(name)
                          : undefined) ??
                        objectIcons.get(object.kind) ??
                        FileCode2)
                      : null;
                    const mark = marks.get(node.key);
                    return (
                      <div
                        key={node.key}
                        className={`tree-sticky-row${node.type === 'group' ? ' is-group' : ''}`}
                        data-testid={`tree-sticky-row-${node.key}`}
                        data-tree-key={node.key}
                        data-object-id={object?.objectId}
                        style={
                          {
                            '--tree-indent': `${depth * 12}px`,
                            '--tree-row-height': `${stickyRowHeight}px`,
                          } as CSSProperties
                        }
                      >
                        <Button
                          icon={
                            <ChevronRight
                              size={iconSize.inline}
                              className="tree-chevron is-expanded"
                              aria-hidden="true"
                            />
                          }
                          type="button"
                          variant="ghost"
                          className="tree-sticky-chevron-btn"
                          tabIndex={-1}
                          aria-label={t('editor.tree.collapseObject', { name, lng: language })}
                          onClick={(event) => {
                            event.stopPropagation();
                            scrollToStickyAncestor(rowIndex, stickyIdx);
                            if (event.altKey) collapseSubtree(node.key);
                            else toggleSingle(node.key, true);
                          }}
                        />
                        <Button
                          icon={
                            Icon && object ? (
                              <Icon
                                size={iconSize.inline}
                                aria-hidden="true"
                                className={objectRoleClass(object)}
                              />
                            ) : null
                          }
                          type="button"
                          variant="ghost"
                          className="tree-sticky-jump-btn"
                          title={t('editor.tree.jumpToParent', { name, lng: language })}
                          onClick={() => scrollToStickyAncestor(rowIndex, stickyIdx)}
                        >
                          <span className="tree-name">{name}</span>
                          {node.type === 'group' ? <small>{node.children.length}</small> : null}
                          <MarkIcons mark={mark} />
                        </Button>
                      </div>
                    );
                  })}
                </div>
              ) : null}
              <div
                ref={scroller}
                className="tree-content"
                onScroll={(event) => {
                  if (justExpandedParentKey !== null) clearJustExpanded();
                  setViewport({
                    top: event.currentTarget.scrollTop,
                    height: event.currentTarget.clientHeight || window.innerHeight,
                    scrollbarWidth: Math.max(
                      0,
                      event.currentTarget.offsetWidth - event.currentTarget.clientWidth,
                    ),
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
                    className="project-tree-spacer"
                    style={
                      {
                        '--tree-spacer-height': `${model.rows.length * rowHeight}px`,
                      } as CSSProperties
                    }
                  >
                    {objectRows}
                  </div>
                ) : (
                  sources.map((source, index) => {
                    const fileName = labelFromPath(source.path);
                    const isRevealed = revealedSourceId === source.sourceId;
                    return (
                      <div key={source.sourceId} className="tree-file-entry">
                        <Button
                          icon={<FileCode2 size={iconSize.inline} aria-hidden="true" />}
                          type="button"
                          variant="ghost"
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
                          className={isRevealed ? 'tree-row is-revealed' : 'tree-row'}
                          onClick={() => {
                            setHighlightedSource(null);
                            c.setTreeRevealId(null);
                            void c.readSource(source.sourceId);
                          }}
                        >
                          <span className="tree-name" title={displayPath(source.path)}>
                            {fileName}
                          </span>
                          <small>
                            {source.readonly
                              ? t('editor.common.readonly')
                              : t('editor.tree.source')}
                          </small>
                        </Button>
                        {c.native ? (
                          <Tooltip label={t('editor.tree.revealFile', { name: fileName })}>
                            <Button
                              icon={<ExternalLink size={iconSize.inline - 1} aria-hidden="true" />}
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="tree-file-reveal"
                              tabIndex={-1}
                              aria-label={t('editor.tree.revealFile', { name: fileName })}
                              onClick={() => void c.openInFileManager(source.path)}
                            />
                          </Tooltip>
                        ) : null}
                      </div>
                    );
                  })
                )}
                {!c.projection ? <p className="empty-state">{t('editor.tree.loading')}</p> : null}
              </div>
            </div>
          </ObjectTreeContextMenu>
        </div>
        {c.activeObjectId && c.treeMode === 'objects' && !activeInRows ? (
          <p className="filter-retained">
            {t('editor.tree.retained')}
            <Button
              type="button"
              onClick={() => {
                lastScrolledObjectReveal.current = null;
                c.setTreeFilter('');
                c.setTreeRevealId(c.activeObjectId);
              }}
            >
              {t('editor.tree.reveal')}
            </Button>
          </p>
        ) : null}
      </div>
    </aside>
  );
}
