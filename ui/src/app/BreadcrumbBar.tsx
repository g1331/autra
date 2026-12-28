import { useMemo } from 'react';
import { ArrowLeft, ArrowRight, ChevronRight } from 'lucide-react';
import { useLocale } from '../i18n';
import type { Workbench } from './useWorkbench';
import { projectNeedsSave } from '../features/project/state';
import { workspaceTitle } from '../shared/ui/labels';
import { moduleLabel } from '../features/project/projectGroups';
import { iconSize } from '../shared/ui/icons';
import { Button } from '../shared/ui/Button';
import { Tooltip } from '../shared/ui/Tooltip';

/**
 * Strict single-line topbar breadcrumb with graceful middle-segment ellipsis.
 * Omits redundant document-level leaf labels that duplicate the active document
 * tab immediately below, while retaining clickable parent navigation and full
 * ECUC object path hierarchy when an object is selected.
 */
export function BreadcrumbBar({ controller: c }: { controller: Workbench }) {
  const { t } = useLocale();
  const dirty = c.unapplied || projectNeedsSave(c);
  const title = workspaceTitle(c);

  const chain = useMemo(() => {
    if (c.activeDocument.kind !== 'configuration' || !c.activeObjectId || !c.projection) return [];
    const byId = new Map(c.projection.objects.map((item) => [item.objectId, item]));
    const list = [];
    const seen = new Set<string>();
    let cursor = byId.get(c.activeObjectId);
    while (cursor && !seen.has(cursor.objectId)) {
      seen.add(cursor.objectId);
      list.unshift(cursor);
      cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
    }
    return list;
  }, [c.activeDocument.kind, c.activeObjectId, c.projection]);

  const showArchitectureParent =
    c.activeDocument.kind !== 'architecture' && c.activeDocument.kind !== 'project-entry';
  const rootObject = chain.length > 1 ? chain[0] : null;
  const hiddenMiddle = chain.length > 2 ? chain.slice(1, -1) : [];
  const leafObject = chain.length > 0 ? chain.at(-1)! : null;

  return (
    <nav
      className="breadcrumb-bar"
      aria-label={t('shell.app.breadcrumb')}
      data-testid="breadcrumb-bar"
      data-tauri-drag-region
    >
      <span className="toolbar-separator" aria-hidden="true" data-tauri-drag-region />
      <div className="nav-history-group" role="group" aria-label={t('shell.app.navHistory')}>
        <Tooltip label={t('shell.app.navBackShortcut')}>
          <Button
            variant="ghost"
            size="sm"
            className="nav-history-btn"
            data-testid="nav-back"
            aria-label={t('shell.app.navBackShortcut')}
            disabled={!c.canNavigateBack || Boolean(c.busy)}
            onClick={() => void c.navigateBack?.()}
            icon={<ArrowLeft size={iconSize.inline} aria-hidden="true" />}
          />
        </Tooltip>
        <Tooltip label={t('shell.app.navForwardShortcut')}>
          <Button
            variant="ghost"
            size="sm"
            className="nav-history-btn"
            data-testid="nav-forward"
            aria-label={t('shell.app.navForwardShortcut')}
            disabled={!c.canNavigateForward || Boolean(c.busy)}
            onClick={() => void c.navigateForward?.()}
            icon={<ArrowRight size={iconSize.inline} aria-hidden="true" />}
          />
        </Tooltip>
      </div>
      <Button
        variant="ghost"
        size="sm"
        className="project-chip"
        title={title}
        onClick={() => c.clearActiveObject()}
      >
        <strong className="workspace-name" data-testid="workspace-name">
          {title}
        </strong>
        {dirty ? (
          <span
            className="dirty-dot"
            aria-label={t('shell.app.unsaved')}
            title={t('shell.app.unsaved')}
          />
        ) : null}
      </Button>

      {showArchitectureParent ? (
        <>
          <ChevronRight
            size={iconSize.inline - 2}
            className="crumb-sep"
            aria-hidden="true"
            data-tauri-drag-region
          />
          <Button
            variant="ghost"
            size="sm"
            className="crumb-btn"
            title={t('shell.app.architectureShortcut')}
            onClick={() => c.openDocument({ kind: 'architecture' })}
          >
            <span className="crumb-btn-text">{t('shell.document.architecture')}</span>
          </Button>
        </>
      ) : null}

      {leafObject ? (
        <>
          {rootObject ? (
            <>
              <ChevronRight
                size={iconSize.inline - 2}
                className="crumb-sep"
                aria-hidden="true"
                data-tauri-drag-region
              />
              <Button
                variant="ghost"
                size="sm"
                className="crumb-btn"
                title={rootObject.path}
                onClick={() => void c.selectObject(rootObject.objectId)}
              >
                <span className="crumb-btn-text">{moduleLabel(rootObject)}</span>
              </Button>
            </>
          ) : null}
          {hiddenMiddle.length > 0 ? (
            <>
              <ChevronRight
                size={iconSize.inline - 2}
                className="crumb-sep"
                aria-hidden="true"
                data-tauri-drag-region
              />
              <Button
                variant="ghost"
                size="sm"
                className="crumb-btn crumb-ellipsis"
                title={hiddenMiddle.map((item) => moduleLabel(item)).join(' / ')}
                onClick={() => void c.selectObject(hiddenMiddle.at(-1)!.objectId)}
              >
                <span>…</span>
              </Button>
            </>
          ) : null}
          <ChevronRight
            size={iconSize.inline - 2}
            className="crumb-sep"
            aria-hidden="true"
            data-tauri-drag-region
          />
          <span
            className="crumb-active"
            aria-current="location"
            title={leafObject.path}
            data-tauri-drag-region
          >
            <span data-tauri-drag-region>{moduleLabel(leafObject)}</span>
          </span>
        </>
      ) : null}
    </nav>
  );
}
