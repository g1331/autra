import { useMemo } from 'react';
import { ArrowLeft, ArrowRight, ChevronRight } from 'lucide-react';
import { useLocale } from '../i18n';
import type { Workbench } from './useWorkbench';
import { projectNeedsSave } from '../features/project/state';
import type { DocumentKind } from '../features/project/projectTypes';
import { labelFromPath } from '../shared/ui/forms';
import { workspaceTitle } from '../shared/ui/labels';
import { moduleLabel } from '../features/project/projectGroups';
import { iconSize } from '../shared/ui/icons';
import { Button } from '../shared/ui/Button';
import { Tooltip } from '../shared/ui/Tooltip';

const DOCUMENT_LABEL_KEYS: Record<DocumentKind, string> = {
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
 * Strict single-line topbar breadcrumb synchronized with the active document tab
 * and ECUC object hierarchy, with graceful middle-segment ellipsis.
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
      : undefined;
  const activeDocumentLabel =
    c.activeDocument.kind === 'source'
      ? labelFromPath(activeSource?.path ?? t(DOCUMENT_LABEL_KEYS.source))
      : t(DOCUMENT_LABEL_KEYS[c.activeDocument.kind]);
  const activeDocumentTitle =
    c.activeDocument.kind === 'source' && activeSource?.path
      ? activeSource.path
      : activeDocumentLabel;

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

      <ChevronRight
        size={iconSize.inline - 2}
        className="crumb-sep"
        aria-hidden="true"
        data-tauri-drag-region
      />

      {leafObject ? (
        <>
          <Button
            variant="ghost"
            size="sm"
            className="crumb-btn"
            title={t(DOCUMENT_LABEL_KEYS.configuration)}
            onClick={() => c.clearActiveObject()}
          >
            <span className="crumb-btn-text">{t(DOCUMENT_LABEL_KEYS.configuration)}</span>
          </Button>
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
      ) : (
        <span
          className="crumb-active"
          aria-current="location"
          title={activeDocumentTitle}
          data-tauri-drag-region
        >
          <span data-tauri-drag-region>{activeDocumentLabel}</span>
        </span>
      )}
    </nav>
  );
}
