import { useMemo } from 'react';
import { ArrowLeft, ArrowRight, ChevronRight } from 'lucide-react';
import { useLocale } from '../i18n';
import type { Workbench } from './useWorkbench';
import { projectNeedsSave } from '../features/project/state';
import { labelFromPath } from '../shared/ui/forms';
import { workspaceTitle } from '../shared/ui/labels';
import { moduleLabel } from '../features/project/projectGroups';
import { iconSize } from '../shared/ui/icons';
import { Tooltip } from '../shared/ui/Tooltip';

const documentLabels = {
  architecture: 'shell.document.architecture',
  communication: 'shell.document.communication',
  diagnostics: 'shell.document.diagnostics',
  scheduling: 'shell.document.scheduling',
  'system-io': 'shell.document.system-io',
  testbench: 'shell.document.testbench',
  configuration: 'shell.document.configuration',
  integration: 'shell.document.integration',
  delivery: 'shell.document.delivery',
  source: 'shell.document.source',
  'project-entry': 'shell.document.project-entry',
};

/**
 * Strict single-line topbar breadcrumb with graceful middle-segment ellipsis.
 * Never wraps onto two lines even at minimum window widths.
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

  const activeSource =
    c.activeDocument.kind === 'source'
      ? c.projection?.sources.find((item) => item.sourceId === c.activeDocument.sourceId)
      : null;

  const currentDocName =
    c.activeDocument.kind === 'source'
      ? labelFromPath(activeSource?.path ?? t(documentLabels.source))
      : t(documentLabels[c.activeDocument.kind]);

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
          <button
            type="button"
            className="ghost-button nav-history-btn"
            data-testid="nav-back"
            aria-label={t('shell.app.navBackShortcut')}
            disabled={!c.canNavigateBack || Boolean(c.busy)}
            onClick={() => void c.navigateBack?.()}
          >
            <ArrowLeft size={iconSize.inline} aria-hidden="true" />
          </button>
        </Tooltip>
        <Tooltip label={t('shell.app.navForwardShortcut')}>
          <button
            type="button"
            className="ghost-button nav-history-btn"
            data-testid="nav-forward"
            aria-label={t('shell.app.navForwardShortcut')}
            disabled={!c.canNavigateForward || Boolean(c.busy)}
            onClick={() => void c.navigateForward?.()}
          >
            <ArrowRight size={iconSize.inline} aria-hidden="true" />
          </button>
        </Tooltip>
      </div>
      <button
        type="button"
        className="ghost-button project-chip"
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
      </button>

      {c.activeDocument.kind !== 'architecture' && c.activeDocument.kind !== 'project-entry' ? (
        <>
          <ChevronRight
            size={iconSize.inline - 2}
            className="crumb-sep"
            aria-hidden="true"
            data-tauri-drag-region
          />
          <button
            type="button"
            className="ghost-button crumb-btn"
            title={t('shell.app.architectureShortcut')}
            onClick={() => c.openDocument({ kind: 'architecture' })}
          >
            <span>{t('shell.document.architecture')}</span>
          </button>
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
              <button
                type="button"
                className="ghost-button crumb-btn"
                title={rootObject.path}
                onClick={() => void c.selectObject(rootObject.objectId)}
              >
                <span>{moduleLabel(rootObject)}</span>
              </button>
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
              <button
                type="button"
                className="ghost-button crumb-btn crumb-ellipsis"
                title={hiddenMiddle.map((item) => moduleLabel(item)).join(' / ')}
                onClick={() => void c.selectObject(hiddenMiddle.at(-1)!.objectId)}
              >
                <span>…</span>
              </button>
            </>
          ) : null}
          <ChevronRight
            size={iconSize.inline - 2}
            className="crumb-sep"
            aria-hidden="true"
            data-tauri-drag-region
          />
          <span className="crumb-active" title={leafObject.path} data-tauri-drag-region>
            <span data-tauri-drag-region>{moduleLabel(leafObject)}</span>
          </span>
        </>
      ) : (
        <>
          <ChevronRight
            size={iconSize.inline - 2}
            className="crumb-sep"
            aria-hidden="true"
            data-tauri-drag-region
          />
          <span className="crumb-active" title={currentDocName} data-tauri-drag-region>
            <span data-tauri-drag-region>{currentDocName}</span>
          </span>
        </>
      )}
    </nav>
  );
}
