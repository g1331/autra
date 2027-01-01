import { Suspense, lazy, useState } from 'react';
import { useLocale } from '../i18n';
import type { Workbench } from './useWorkbench';
import {
  renderDraftGuard,
  renderCatalogConfirmation,
  renderProjectPreview,
  renderDbcExportPreview,
} from '../features/project/ProjectDialogs';
import { renderChangePreview } from '../features/editing/ChangePreviewDialog';
import { renderRemediationPreview } from '../features/editing/RemediationPreviewDialog';
import {
  renderApplicationPreview,
  renderSavePreview,
  renderGenerationPreview,
  renderHandoffImport,
} from '../features/delivery/DeliveryDialogs';

const DbcDeltaDialog = lazy(() =>
  import('../features/project/DbcDeltaDialog').then((m) => ({
    default: m.DbcDeltaDialog,
  })),
);

const CanChannelRemovalDialog = lazy(() =>
  import('../features/project/CanChannelRemovalDialog').then((m) => ({
    default: m.CanChannelRemovalDialog,
  })),
);

const LdfImportDialog = lazy(() =>
  import('../features/project/LdfImportDialog').then((m) => ({
    default: m.LdfImportDialog,
  })),
);

export function PreviewDialogs({ controller: c }: { controller: Workbench }) {
  const locale = useLocale();
  const [projectFile, setProjectFile] = useState('');
  const [applicationFile, setApplicationFile] = useState('');
  const [dbcChannel, setDbcChannel] = useState('');
  return (
    renderDraftGuard(c, locale) ??
    renderCatalogConfirmation(c, locale) ??
    renderChangePreview(c, locale) ??
    renderRemediationPreview(c, locale) ??
    renderApplicationPreview(c, locale, applicationFile, setApplicationFile) ??
    renderProjectPreview(c, locale, projectFile, setProjectFile) ??
    renderDbcExportPreview(c, locale, dbcChannel, setDbcChannel) ??
    (c.dbcDeltaOpen ? (
      <Suspense
        fallback={
          <div
            className="modal-loading-shield"
            aria-busy="true"
            data-testid="modal-loading-shield"
          />
        }
      >
        <DbcDeltaDialog controller={c} locale={locale} />
      </Suspense>
    ) : null) ??
    (c.canChannelRemovalOpen ? (
      <Suspense
        fallback={
          <div
            className="modal-loading-shield"
            aria-busy="true"
            data-testid="modal-loading-shield"
          />
        }
      >
        <CanChannelRemovalDialog controller={c} locale={locale} />
      </Suspense>
    ) : null) ??
    (c.ldfImportOpen ? (
      <Suspense
        fallback={
          <div
            className="modal-loading-shield"
            aria-busy="true"
            data-testid="modal-loading-shield"
          />
        }
      >
        <LdfImportDialog controller={c} locale={locale} />
      </Suspense>
    ) : null) ??
    renderSavePreview(c, locale) ??
    renderGenerationPreview(c, locale) ??
    renderHandoffImport(c, locale)
  );
}
